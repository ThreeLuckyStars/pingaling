// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Network sources, the part they share: one node model for every
// source, the write rule each API source keeps for its doc
// `src:nodes`, the merge of that doc with the helper's report into the
// one node map the cron, the page and /devices read, the public
// "where it broke" line, and the problems only the watcher can see.
//
// One writer per KV doc: `src:nodes` is the cron's alone, `boxnodes` the
// helper route's (receiveReport in index.js), `state` the cron's, `places`
// POST /api/v1/geo's (the phone's lookups, appapi.js).
import { clockText } from "../time.js";
import { idCmp } from "../ids.js";
import { boxConf } from "../config.js";

export const SOURCE_KEY = "source";      // the network's secrets, sealed, and the endpoint salt
export const SRC_NODES_KEY = "src:nodes";
export const PLACES_KEY = "places";      // where each endpoint is, as the phone looked it up, by its digest
const HOUR = 60 * 60 * 1000;
// The box report's own timings (index.js BOX_REWRITE_MS, BOX_MINOR_MS,
// BOX_STALE_MS, BOX_SILENT_MS, BOX_FAIL_TICKS), the same rule for every
// source. The 20-minute rewrite now moves the read stamp (nodesWrite,
// listSeenAt), and src:nodes is kept every SRC_KEEP_MS.
export const SRC_REWRITE_MS = 20 * 60 * 1000;
export const SRC_KEEP_MS = 6 * HOUR;
export const SRC_MINOR_MS = 10 * 60 * 1000;
export const SRC_FRESH_MS = HOUR;
export const HELPER_STALE_MS = HOUR;
const HELPER_SILENT_MS = 4 * 60 * 1000;
const FAIL_TICKS = 12;
// A plain WireGuard server (1.2.1): its helper's report is stored at least this often (receiveReport), and a
// stored report older than WG_SILENT_MS (that, the minute between reports and room for a slow one) is silence.
export const WG_REWRITE_MS = 10 * 60 * 1000;
export const WG_SILENT_MS = 13 * 60 * 1000;
export const KEY_WARN_MS = 14 * 24 * HOUR;

async function readJson(env, key) {
  try {
    const raw = await env.STATE.get(key, "json");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  } catch (err) {
    console.error(`${key} read failed: ${err.message || err}`);
    return null;
  }
}
export const loadSource = (env) => readJson(env, SOURCE_KEY);
export async function loadPlaces(env) {
  const d = await readJson(env, PLACES_KEY);
  return d && d.places && typeof d.places === "object" ? d : null;
}
export async function loadSrcNodes(env) {
  const d = await readJson(env, SRC_NODES_KEY);
  return d && d.nodes && typeof d.nodes === "object" ? d : null;
}

// The endpoint salt: 16 random bytes, made on first need and kept in
// the `source` doc (one write, ever). The helper is handed the same salt at
// enrollment, so its digests and the watcher's match.
export async function epSaltOf(env, src) {
  if (src && typeof src.epSalt === "string" && /^[0-9a-f]{32}$/.test(src.epSalt)) return src.epSalt;
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const next = { v: 1, ...(src || {}), epSalt: salt };
  await env.STATE.put(SOURCE_KEY, JSON.stringify(next));
  if (src) src.epSalt = salt;
  return salt;
}

// sha256(salt|key) cut to 16 hex: an endpoint's digest, never the address.
export async function digest16(salt, key) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${key}`));
  return [...new Uint8Array(d).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/* -------------------------------------------------------- the write rule */

// What a node is, as an API source read it this tick, against the doc kept:
// the receiveReport rule (index.js), for the fields an API source has. At
// once on an online flip, an exit change or a changed set; a rename, a moved
// network, a new address or version waits SRC_MINOR_MS; otherwise every
// SRC_REWRITE_MS. lastSeen moves on every read and rides along, as the box's
// memory figure does. `since` carries over while `online` is unchanged.
// `seen`: Map id → {online, name, user?, exit (true|false|null), ips?,
// expires?, lastSeen?, os?, client?, update?, net?, ep?, u?, h?, dn?}.
//
// Since the keep rule (SRC_KEEP_MS), the moments this rule rewrote the doc at move the
// read stamp `read` = {at, h, sig} instead (it rides in `recent`, which the
// cron writes every tick anyway; `h` is the minor fields' fingerprint then,
// what the 10-minute rule compares with). The doc itself is written at
// such a moment only when something it shows changed (every minor field
// but `dn`, the preferred relay region, which nothing shows; a geo answer
// that is new, changed or renewed) or every SRC_KEEP_MS, so it shows what
// the 20-minute doc showed, at the same times, and the stamp is that doc's
// `at`. Riding along: lastSeen, eph, dn, a failed geo lookup's retry and
// pruned geo entries. With no `read` (an older watcher's data) the doc's
// own `at` and fields stand in for it. Since 1.0.7 no source looks an
// address up, so a doc has no geo cache (an older one's is dropped on its
// next write).
const MINOR_KEYS = ["name", "user", "ips", "expires", "os", "client", "update", "net", "ep", "u", "h", "dn", "added", "via", "htags", "subnets"];
const RIDE_KEYS = ["lastSeen", "eph"];
const SHOWN_KEYS = MINOR_KEYS.filter((k) => k !== "dn");
// The minor fields and the geo cache, as the old rule compared them, in
// eight hex digits (FNV-1a).
function minorPrint(doc) {
  const ids = Object.keys(doc.nodes || {}).sort(idCmp);
  const text = JSON.stringify([ids.map((id) => MINOR_KEYS.map((k) => doc.nodes[id][k] ?? null)), doc.geo || null]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function nodesWrite(prev, seen, now, extra = {}, read = null) {
  const before = prev && prev.nodes ? prev : { at: 0, nodes: {} };
  const next = { at: now, ...extra, nodes: {} };
  const ids = [...seen.keys()].sort(idCmp);
  let changed = Object.keys(before.nodes).sort(idCmp).join(",") !== ids.join(",");
  let shown = false;
  for (const id of ids) {
    const n = seen.get(id);
    const p = before.nodes[id];
    const same = p && p.online === n.online;
    const node = next.nodes[id] = { online: n.online, since: same && p.since ? p.since : now, name: n.name };
    for (const k of [...MINOR_KEYS, ...RIDE_KEYS]) if (k !== "name" && n[k] !== undefined && n[k] !== null && n[k] !== "") node[k] = n[k];
    let exit = !!(p && p.exit), noexit = (p && p.noexit) || 0;
    if (n.online && n.exit !== null && n.exit !== undefined) {
      if (n.exit) { exit = true; noexit = 0; }
      else if (exit || noexit) { exit = false; noexit = noexit || now; }
    }
    if (exit) node.exit = true;
    if (noexit) node.noexit = noexit;
    // An exit node waiting for approval is news at once, like an exit change (a14).
    if (n.pend) node.pend = true;
    // So is a subnet waiting for approval (1.3.21): its Approve shows within the tick.
    if (Array.isArray(n.subp) && n.subp.length) node.subp = n.subp;
    if (!same || !!p.exit !== exit || (p.noexit || 0) !== noexit || !!p.pend !== !!node.pend
      || JSON.stringify(p.subp || null) !== JSON.stringify(node.subp || null)) changed = true;
    else if (SHOWN_KEYS.some((k) => JSON.stringify(p[k] ?? null) !== JSON.stringify(node[k] ?? null))) shown = true;
  }
  const docAt = before.at || 0;
  // The old doc's `at` and fields: the stamp, when it is this network's and
  // no older than the doc; else the doc's own.
  const own = !!(read && read.sig === extra.sig && Number(read.at) >= docAt && typeof read.h === "string");
  const lastAt = own ? Number(read.at) : docAt;
  const ref = own ? read.h : minorPrint(before);
  const print = minorPrint(next);
  const age = now - lastAt;
  const due = changed || (print !== ref && age >= SRC_MINOR_MS) || age >= SRC_REWRITE_MS;
  const write = due && (changed || shown || now - docAt >= SRC_KEEP_MS);
  return { next, write, changed, read: { at: due ? now : lastAt, h: due ? print : ref, sig: extra.sig } };
}

// When the stored list was last confirmed: the read
// stamp, the moment the 20-minute rule last rewrote it (nodesWrite), so the
// list is trusted as long as before (an hour from then: 40-60 minutes after
// the reads stop). Only this watcher's own reads move the stamp; with none
// for this network (data from 1.0.3, another network), or one further past
// the doc than its keep window allows, the doc's own `at`.
export function listSeenAt(doc, read, sig) {
  if (!doc || !doc.at) return doc ? doc.at : 0;
  if (!read || read.sig !== sig || (doc.sig !== undefined && doc.sig !== sig)) return doc.at;
  const at = Number(read.at) || 0;
  if (at - doc.at > SRC_KEEP_MS + SRC_REWRITE_MS) return doc.at;
  return Math.max(doc.at, at);
}

// Where each device is, from the phone's lookups (`places`, POST
// /api/v1/geo): a device with no network of its own (the helper's wins)
// takes its endpoint's place. Read wherever the node map is (the cron, the
// page, the API), never written into src:nodes.
export function withPlaces(merged, places) {
  const p = places && places.places;
  if (!merged || !p) return merged;
  let nodes = null;
  for (const [id, n] of Object.entries(merged.nodes || {})) {
    if (n.net || !Array.isArray(n.ep)) continue;
    const at = n.ep.map((k) => p[k]).find((x) => x && Number.isFinite(x.lat) && Number.isFinite(x.lon));
    if (!at) continue;
    nodes = nodes || { ...merged.nodes };
    nodes[id] = { ...n, net: { org: at.org || "", city: at.city || "", asn: at.asn || null, lat: at.lat, lon: at.lon,
      ...(at.region ? { region: at.region } : {}), ...(at.country ? { country: at.country } : {}) } };
  }
  return nodes ? { ...merged, nodes } : merged;
}

/* ---------------------------------------------------------------- merge */

// The helper's networks and round trips go on the API's devices; the API's
// online, names, users, exit routes, key expiry and addresses win.
// 1.0.12: and what each runs (os, client), which headscale's API doesn't say.
// `wk` (after helper 1.3.17): the device Wake can reach, on the server's own network.
const FROM_HELPER = ["net", "ep", "x", "ping", "u", "h", "d", "r", "os", "client", "wk"];
// `jobs` and `selfUpdate` (helper 1.1.0-1.1.1) and `rollback` (1.1.2) and `onetap` (1.3.0) too: with
// headscale's API read as well, they were dropped, so Install never showed.
// `plain` (1.3.26): a plain helper's machine, for its name (config.js boxNameOf).
// `ssh` and `sshKeys` (1.3.31): the SSH sign-ins it read, sealed, and their marks, for a29 (serverwatch.js checkSsh).
// `diskDays` (1.3.6): the disk's daily readings, for the disk-full forecast (vitals.js diskForecast).
const TOP_FROM_HELPER = ["health", "versions", "self", "server", "update", "jobs", "selfUpdate", "rollback", "docker", "onetap", "plain", "ssh", "sshKeys", "diskDays"];
// 1.3.36 (gadgets.js): the server's home-network gadgets, as the helper last listed and judged them.
TOP_FROM_HELPER.push("gadgets");

// One node map: `api` (src:nodes, or the demo's) while under an hour old,
// with `helper` (boxnodes) laid over it while the helper is fresh; no API doc
// means the helper's alone, as the personal edition has today; neither, none.
// `extra`: top-level fields to keep when the helper has none (the installed
// version read from /version). `apiAt`: when the list was last confirmed
// (listSeenAt), the map's `at`.
export function mergeNodes(api, helper, now = Date.now(), extra = {}, apiAt = api && api.at) {
  const apiOk = api && apiAt && now - apiAt < SRC_FRESH_MS;
  const helperAt = helper && helper.at ? (helper.nodesAt ?? helper.at) : 0;
  const helperFresh = helperAt && now - helperAt < HELPER_STALE_MS;
  // A silent helper's versions don't outvote the watcher's own /version
  // reading (extra): its headscale may have been upgraded since (1.0.11).
  const vers = (h) => (helperFresh ? { ...(extra.versions || {}), ...h } : { ...h, ...(extra.versions || {}) });
  if (!apiOk) {
    if (!helper) return null;
    // A plain helper (1.3.26) lists no devices: with the API's list stale, its machine's own health and One-taps stay,
    // and the devices are none, as they would be without it (`source` "box", never the helper's list).
    if (helper.plain) {
      const top = {};
      for (const k of TOP_FROM_HELPER) if (helper[k] !== undefined) top[k] = k === "versions" ? vers(helper[k]) : helper[k];
      return { ...extra, ...top, nodes: {}, source: "box", helperAt: helper.at };
    }
    return { ...extra, ...helper, ...(helper.versions ? { versions: vers(helper.versions) } : {}), source: "helper", helperAt: helper.at };
  }
  const out = { ...extra, at: apiAt, nodesAt: apiAt, source: api.kind || "api", nodes: {} };
  // What the source itself knows of the server (the demo's version and map
  // center), under the helper's.
  if (api.versions) out.versions = { ...(extra.versions || {}), ...api.versions };
  if (api.server) out.server = api.server;
  for (const [id, n] of Object.entries(api.nodes)) {
    const node = { ...n };
    const h = helperFresh && helper.nodes && helper.nodes[id];
    if (h) for (const k of FROM_HELPER) if (h[k] !== undefined) node[k] = h[k];
    out.nodes[id] = node;
  }
  if (helper) {
    out.helperAt = helper.at;
    for (const k of TOP_FROM_HELPER) if (helper[k] !== undefined) out[k] = k === "versions" ? vers(helper[k]) : helper[k];
  }
  return out;
}

/* ---------------------------------------------------- where it broke */

// A WireGuard server's one check (1.2.1), from its helper's stored report (`box`: boxnodes, or the merged map,
// whose `helperAt` is the same time). Nothing of a WireGuard server answers anyone without a key, so the watcher
// can't ask it anything: the helper going quiet is all it can see, and it says exactly that, never that WireGuard
// is down, unless the helper itself reports no interface up (`wg.up` false) or that wg didn't answer it
// (`wg.read` false). null before a helper has ever reported: nothing to check yet.
// {ok, why: "" | "silent" | "down" | "unread", line}.
export function wgStatus(box, c, now = Date.now()) {
  const at = box && (box.helperAt || box.at);
  if (!at) return null;
  if (now - at > WG_SILENT_MS) return { ok: false, why: "silent", line: `The helper on ${c.name} hasn't reported since ${clockText(at, now, c)}.` };
  const w = box.wg;
  if (w && w.read === false) return { ok: false, why: "unread", line: `The helper on ${c.name} couldn't read WireGuard there: wg didn't answer it.` };
  if (w && w.up === false) return { ok: false, why: "down", line: `The helper on ${c.name} says no WireGuard interface is up.` };
  return { ok: true, why: "", line: "" };
}

// The web servers that usually stand in front of headscale, as systemd names
// them, and how a line names each.
const PROXIES = { "caddy.service": "Caddy", "nginx.service": "nginx", "traefik.service": "Traefik", "haproxy.service": "HAProxy", "apache2.service": "Apache", "httpd.service": "Apache" };

// a1's second line from the helper's report, in public words: no
// provider, no box, no Caddy unless the helper reports a caddy unit (since
// helper 1.1.0, a failed unit: Caddy, nginx and the like). Empty without a
// helper: then a1 says which checks failed. Still down (a2) adds it too.
// The helper has gone quiet while the server fails (triageLine's "{name}'s helper has been silent since…"): a fact the
// hint line's guess may ride with (index.js outageGuess), since a silent helper fits the whole server being down.
export function helperSilent(box, failStreak, now) {
  if (!box || !box.helperAt) return false;
  const quiet = failStreak > FAIL_TICKS ? SRC_MINOR_MS + HELPER_SILENT_MS : HELPER_SILENT_MS;
  return now - box.helperAt > quiet;
}

export function triageLine(box, failStreak, now, failing = ["health"], c) {
  try {
    // A WireGuard server: what its helper said last, or that it stopped saying anything.
    if (c && c.kind === "wireguard") { const s = wgStatus(box, c, now); return s ? s.line : ""; }
    if (!box || !box.helperAt) return "";
    // A self-hosted NetBird server (1.3.7): only a helper on the machine NetBird's server
    // runs on knows anything about it, said with that machine's name (boxConf), and no headscale lines.
    const nb = !!c && c.kind === "netbird";
    const bc = nb ? boxConf(c, box) : c;
    if (nb && !bc.nbServer) return "";
    const name = bc.name;
    if (!failing.includes("health")) return "headscale answers, so it's its built-in relay (DERP) that's failing.";
    if (helperSilent(box, failStreak, now)) return `${name}'s helper has been silent since ${clockText(box.helperAt, now, c)}.`;
    const h = box.health || {}, svc = h.svc || {};
    const failedProxy = (Array.isArray(h.failed) ? h.failed : []).find((u) => PROXIES[u]);
    const proxy = typeof svc.caddy === "string" && svc.caddy !== "active" ? "Caddy" : failedProxy ? PROXIES[failedProxy] : "";
    const hs = !nb && ((Number.isInteger(h.hsLocal) && h.hsLocal !== 200) || (typeof svc.headscale === "string" && svc.headscale !== "active"));
    if (proxy && hs) return `${proxy} has failed on ${name}, and headscale is down there too.`;
    if (proxy) return `${proxy} has failed on ${name}.`;
    if (hs) return `headscale is down on ${name}.`;
    if (!nb && h.hsLocal === 200) return `${name} is reporting and headscale answers there, so it's the way in from the internet: the proxy, DNS or the network.`;
    return "";
  } catch {
    return "";
  }
}

/* -------------------------------------------------------------- problems */

// What only the watcher can see, for GET /api/v1/hello's problems
// and paused, the daily check's lines and the cron's pauses.
// `state.src.problems` holds when a rejection began ({code: since}); the rest
// follow from the docs. The helper supplying nodes keeps the device alerts
// going through a rejected headscale key.
export function problemsOf({ c, state, api, helper, now = Date.now(), apiAt = api && api.at }) {
  const p = (state && state.src && state.src.problems) || {};
  const problems = [];
  const paused = new Set();
  const helperAt = helper && helper.at ? (helper.nodesAt ?? helper.at) : 0;
  const helperNodes = !!(helperAt && now - helperAt < HELPER_STALE_MS && helper.nodes && Object.keys(helper.nodes).length);
  if (!c.configured) {
    problems.push({ code: "source_missing", since: null });
    for (const id of ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a12", "a14", "a22"]) paused.add(id);
  }
  if (p.hs_key_rejected) {
    problems.push({ code: "hs_key_rejected", since: p.hs_key_rejected });
    if (!helperNodes) for (const id of ["a8", "a9", "a10", "a12", "a14", "a22"]) paused.add(id);
  }
  const keyAt = state && state.src && state.src.hsKey && state.src.hsKey.at;
  if (keyAt && keyAt - now <= KEY_WARN_MS) problems.push({ code: "hs_key_expiring", since: keyAt - KEY_WARN_MS });
  if (p.ts_secret_rejected) {
    problems.push({ code: "ts_secret_rejected", since: p.ts_secret_rejected });
    for (const id of ["a5", "a8", "a9", "a10", "a14", "a22"]) paused.add(id);
  }
  // A NetBird network's token: the same, for NetBird's API.
  if (p.nb_token_rejected) {
    problems.push({ code: "nb_token_rejected", since: p.nb_token_rejected });
    for (const id of ["a5", "a8", "a9", "a10", "a14", "a22"]) paused.add(id);
  }
  // a12's hourly read found paths a proxy in front of headscale answers 404
  // for (sources/access.js): `paths` names them (apikey, preauthkey, user,
  // policy). Nothing pauses; the parts it can read still alert.
  if (p.hs_access_blocked) {
    const paths = state && state.access && Array.isArray(state.access.blocked) ? state.access.blocked : [];
    problems.push({ code: "hs_access_blocked", since: p.hs_access_blocked, paths });
  }
  if (helper && helperAt && now - helperAt > HELPER_STALE_MS) {
    problems.push({ code: "helper_silent", since: helperAt + HELPER_STALE_MS });
    // a9 on the helper's data alone: no API doc behind it (a WireGuard server's always is). a22 (1.3) the same.
    if ((c.kind === "headscale" || c.kind === "wireguard") && !(api && apiAt && now - apiAt < SRC_FRESH_MS)) { paused.add("a9"); paused.add("a22"); }
  }
  return { problems, paused: [...paused].sort(idCmp) };
}

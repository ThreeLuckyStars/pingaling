// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Exit checks (1.3.8).
//
// An exit node on the server itself (Tailscale in a container going out through a WireGuard tunnel to a VPN, say)
// stays online and offering exit in headscale when its tunnel dies: the devices going out through it lose the internet
// while every light is green. The helper (1.3.8, `ex`) finds the approved exits running in containers on the server and
// every 15 minutes asks, from inside each one's own network, this watcher's GET /helper/wayout (wayoutAnswer): the
// address the request came from is that exit's way out, kept only as its digest with the endpoint salt, with its network
// and place as Cloudflare has them. Never a third-party address echo. Two reads in a row with no answer: no internet
// behind it (`o: false`, `since`). The report carries per exit {c?, o, since?, hs?, h, k, org?, asn?, city?, rc?, cc?,
// lat?, lon?, t?, at?} (vitals.js helperHealth keeps it through exHealth).
//
// From that:
//   a60 No internet behind an exit (checkNoNet, Pro as every alert): said once per spell, with who goes out through it
//     and the best standby exit; once when it's back.
//   The way-out label on the exit's own row (wayOutOf, free): "office-exit goes out as Fiber ISP · Quillport".
//   a41's reading on a clock (clockReadings, exitip.js checkExitIp): an exit nobody with pingaling rides is read too.
//   Who goes out through each exit (ridersOf): a9's offline words name them.
//   Switch to this exit (standbyFor, Pro): the best standby exit, in a9's, a37's and a60's words and
//     on the exit's row. Ranking (checked against a real network): only exits online and
//     carrying internet; then the same metro as the face the device just lost; then a home connection over a data center
//     (sites flag data-center addresses; netkind.js); then the lowest round trip; and last of all an exit at the
//     owner's own home (it shows their home address to sites), even when it's the fastest.
// Plus the helper's other 1.3.8 parts kept here: the CPU now (`ld`), another backup the server runs (`ob`) and what
// changed on the server (`tl`, the timeline).
import { isId } from "./ids.js";
import { netKind } from "./netkind.js";

export const EXITS_ROW = "a60";
// On by default, as a9 is.
export const EXITS_ON = true;
// A helper report older than this says nothing new about an exit's internet.
export const NONET_FRESH_MS = 10 * 60e3;
// The same metro: within this many kilometers, when both places have coordinates.
export const METRO_KM = 60;
const EX_MAX = 4;
const H16 = /^[0-9a-f]{16}$/;
const CTR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const NAME_RE = /^[\w@.:+-]{1,63}$/;
const TL_KINDS = new Set(["svc", "derp", "ctr", "join", "leave", "rename", "exit-ok", "exit-off", "rules", "job", "helper", "boot", "wayout"]);
const TL_MAX = 40;
const epoch = (v) => Number.isInteger(v) && v >= 1e9 && v <= 4e9;
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const str = (v, n) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, n) : "");

/* ------------------------------------------------- the helper's report */

// health.ex, checked: at most EX_MAX exits by node id.
export function exHealth(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  for (const [id, e] of Object.entries(v).slice(0, EX_MAX)) {
    if (!isId(id) || !e || typeof e !== "object") continue;
    const x = {};
    if (typeof e.c === "string" && CTR_RE.test(e.c)) x.c = e.c;
    if (typeof e.o === "boolean") x.o = e.o;
    if (e.o === false && epoch(e.since)) x.since = e.since;
    if (e.o === false && int(e.hs, 0, 1e9) != null) x.hs = e.hs;
    if (H16.test(String(e.h))) {
      x.h = e.h;
      x.k = e.k === 2 ? 2 : 1;
      const org = str(e.org, 24), city = str(e.city, 48);
      if (org) x.org = org;
      if (int(e.asn, 1, 4294967295) != null) x.asn = e.asn;
      if (city) x.city = city;
      if (typeof e.rc === "string" && /^[A-Za-z0-9]{1,8}$/.test(e.rc)) x.rc = e.rc;
      if (typeof e.cc === "string" && /^[A-Z]{2}$/.test(e.cc)) x.cc = e.cc;
      if (Number.isFinite(e.lat) && Number.isFinite(e.lon) && Math.abs(e.lat) <= 90 && Math.abs(e.lon) <= 180) { x.lat = e.lat; x.lon = e.lon; }
      if (typeof e.f === "string" && (e.f === "4" || e.f === "6")) x.f = e.f;
    }
    if (x.o === true && epoch(e.at)) x.at = e.at;
    if (Object.keys(x).length) out[id] = x;
  }
  return Object.keys(out).length ? out : null;
}

// health.ld, checked: this report's CPU share, and since when it has been busy (the note).
export function ldHealth(v) {
  if (!v || typeof v !== "object" || int(v.p, 0, 100) == null) return null;
  return { p: v.p, ...(epoch(v.b) ? { b: v.b } : {}) };
}

// health.ob, checked: another nightly backup the server runs (a systemd timer or a cron job), at most 3.
export function obHealth(v) {
  if (!Array.isArray(v)) return null;
  const out = v.filter((b) => b && typeof b.n === "string" && NAME_RE.test(b.n) && (b.w === "timer" || b.w === "cron")).slice(0, 3)
    .map((b) => ({ n: b.n, w: b.w, ...(epoch(b.at) ? { at: b.at } : {}), ...(typeof b.ok === "boolean" ? { ok: b.ok } : {}) }));
  return out.length ? out : null;
}

// health.tl, checked: [[t, kind, name?, word?]], oldest first, TL_MAX at most.
export function tlHealth(v) {
  if (!Array.isArray(v)) return null;
  const out = v.filter((e) => Array.isArray(e) && epoch(e[0]) && TL_KINDS.has(e[1]))
    .map((e) => [e[0], e[1], ...[e[2], e[3]].map((s) => (typeof s === "string" ? s.slice(0, 63) : "")).filter((s, i, a) => s || a.slice(i + 1).some(Boolean))])
    .sort((a, b) => a[0] - b[0]).slice(-TL_MAX);
  return out.length ? out : null;
}

// receiveReport's ride-along view (index.js `quiet`): what moves every read (`at`, the handshake's age) left out, so
// an unchanged exit costs no write; the CPU's share too, its busy note only by whether there is one.
export function exQuiet(ex) {
  if (!ex) return null;
  const out = {};
  for (const [id, e] of Object.entries(ex)) { const { at, hs, ...rest } = e; out[id] = rest; }
  return out;
}

// An exit's internet gone since the stored report: written at once, so the tick can say it (a60). Its way back rides along.
export function noNetRose(prev, next) {
  const was = (prev && prev.ex) || {};
  return Object.entries((next && next.ex) || {}).some(([id, e]) => e.o === false && !(was[id] && was[id].o === false));
}

/* ------------------------------------------------- GET /helper/wayout */

// The watcher's answer to the helper's read through an exit (helper.js): the request's address as its digest with the
// endpoint salt (never the address), its family, and its network and place as Cloudflare has them. No KV read or write
// beyond the helper's own token check. null when the address can't be read.
export async function wayoutAnswer(request, { salt, addrKey, shortOrg, digest }) {
  const key = addrKey(request.headers.get("cf-connecting-ip"));
  if (!key || !/^[0-9a-f]{32}$/.test(String(salt || ""))) return null;
  const cf = request.cf || {};
  const org = shortOrg(cf.asOrganization);
  const asn = Number.isInteger(cf.asn) && cf.asn > 0 ? cf.asn : null;
  const lat = Number(cf.latitude), lon = Number(cf.longitude);
  const t = netKind(asn, org);
  return {
    h: await digest(salt, key), f: key.includes(":") ? "6" : "4",
    ...(org ? { org } : {}), ...(asn ? { asn } : {}), ...(str(cf.city, 48) ? { city: str(cf.city, 48) } : {}),
    ...(typeof cf.regionCode === "string" && /^[A-Za-z0-9]{1,8}$/.test(cf.regionCode) ? { rc: cf.regionCode } : {}),
    ...(typeof cf.country === "string" && /^[A-Z]{2}$/.test(cf.country) ? { cc: cf.country } : {}),
    ...(Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 } : {}),
    ...(t ? { t } : {}),
  };
}

/* ------------------------------------------------- reading the devices */

const exOf = (box) => (box && box.health && box.health.ex) || {};

// The devices going out through exit `id` now, as each one's own Tailscale says (`x`), by name.
export function ridersOf(box, id) {
  const nodes = (box && box.nodes) || {};
  return Object.entries(nodes).filter(([d, n]) => d !== String(id) && n && n.online && n.x === String(id))
    .map(([d, n]) => n.name || `node ${d}`).sort((a, b) => a.localeCompare(b));
}

// Where exit `id` meets the internet (its face, as sites see it): the helper's clock reading when it has one (an exit
// on the server), else a41's settled reading from the app (`said`: state.exitIp), else where it connects from (its
// endpoint's network, `net`). {org?, asn?, city?, region?, cc?, lat?, lon?, t?, h?, from}.
export function wayOutOf(box, id, said = {}) {
  const n = box && box.nodes && box.nodes[id];
  const e = exOf(box)[id];
  if (e && e.h) {
    return { from: "clock", h: e.h, ...(e.org ? { org: e.org } : {}), ...(e.asn ? { asn: e.asn } : {}), ...(e.city ? { city: e.city } : {}),
      ...(e.rc ? { region: e.rc } : {}), ...(e.cc ? { cc: e.cc } : {}), ...(Number.isFinite(e.lat) ? { lat: e.lat, lon: e.lon } : {}),
      t: netKind(e.asn, e.org) };
  }
  const s = said && said[id];
  if (s && s.h && !s.own) return { from: "app", h: s.h, ...(s.org ? { org: s.org } : {}), ...(s.city ? { city: s.city } : {}), t: netKind(null, s.org) };
  const net = n && n.net;
  if (net) {
    return { from: "endpoint", ...(Array.isArray(n.ep) && n.ep[0] ? { h: n.ep[0] } : {}), ...(net.org ? { org: net.org } : {}), ...(net.asn ? { asn: net.asn } : {}),
      ...(net.city ? { city: net.city } : {}), ...(net.region ? { region: net.region } : {}), ...(net.country ? { cc: net.country } : {}),
      ...(Number.isFinite(net.lat) && Number.isFinite(net.lon) ? { lat: net.lat, lon: net.lon } : {}), t: netKind(net.asn, net.org) };
  }
  return null;
}

// The exits with no internet behind them now (the helper's word).
export function noNetIds(box) {
  return new Set(Object.entries(exOf(box)).filter(([, e]) => e.o === false).map(([id]) => id));
}

function km(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Two faces in one metro: within METRO_KM when both have coordinates, else the same city (and region or country, when
// both say one).
export function sameMetro(a, b) {
  if (!a || !b) return false;
  if (Number.isFinite(a.lat) && Number.isFinite(b.lat)) return km(a, b) <= METRO_KM;
  if (!a.city || !b.city || a.city.toLowerCase() !== b.city.toLowerCase()) return false;
  if (a.region && b.region && a.region.toLowerCase() !== b.region.toLowerCase()) return false;
  return !(a.cc && b.cc && a.cc !== b.cc);
}

// The network's kind, where it changes the pick: what the reason on the card and in the alert starts with. An ordinary
// home or business connection isn't named.
const LINE = { cloud: "data center", cellular: "cellular" };

// The best standby for exit `id` (Switch to this exit): {id, name, why} or null. `said`: a41's
// settled readings (state.exitIp); `self`: the server's own node, which isn't one of the owner's own devices.
// The owner's home: where their own devices connect from (any device that isn't an exit node or the server), so an exit
// whose face is one of those addresses is at home. Where no device's address is seen (its digest, `ep`), the same
// network in the same town stands in.
export function standbyFor({ box, id, said = {}, self = "" }) {
  const nodes = (box && box.nodes) || {};
  if (!nodes[id]) return null;
  const lost = wayOutOf(box, id, said);
  const dry = noNetIds(box);
  const mine = Object.entries(nodes).filter(([d, n]) => n && !n.exit && d !== String(self)).map(([, n]) => n);
  const own = new Set(mine.flatMap((n) => (Array.isArray(n.ep) ? n.ep : [])));
  const placeKey = (p) => (p && p.org && p.city ? `${p.org}|${p.city}`.toLowerCase() : "");
  const ownPlaces = new Set(mine.map((n) => placeKey(n.net)).filter(Boolean));
  const picks = Object.entries(nodes)
    .filter(([d, n]) => d !== String(id) && n && n.exit && n.online && !n.noexit && !dry.has(d))
    .map(([d, n]) => {
      const face = wayOutOf(box, d, said);
      const home = own.size ? !!(face && face.h ? own.has(face.h) : (Array.isArray(n.ep) ? n.ep : []).some((e) => own.has(e)))
        : ownPlaces.has(placeKey(face));
      const ms = n.ping && Number.isFinite(n.ping.ms) ? n.ping.ms : Infinity;
      return { id: d, name: n.name || `node ${d}`, home, metro: !home && sameMetro(lost, face), dc: !!face && face.t === "cloud", t: face && face.t, ms };
    })
    .sort((a, b) => Number(a.home) - Number(b.home) || Number(b.metro) - Number(a.metro) || Number(a.dc) - Number(b.dc) || a.ms - b.ms
      || a.name.localeCompare(b.name));
  const best = picks[0];
  if (!best) return null;
  const why = [best.home ? "at your home" : LINE[best.t] || "", best.metro ? "same area as your current exit" : ""].filter(Boolean).join(" · ")
    || (Number.isFinite(best.ms) ? `${Math.round(best.ms)} ms` : "");
  return { id: best.id, name: best.name, ...(why ? { why } : {}) };
}

/* ------------------------------------------------- a41 on a clock */

// The helper's settled readings, in exitip.js's words, for checkExitIp: {id: {f, h, k: 2, org?, city?, own?}}. An exit
// with no internet now reads nothing.
export function clockReadings(box) {
  const out = {};
  for (const [id, e] of Object.entries(exOf(box))) {
    const n = box.nodes && box.nodes[id];
    if (!n || !e.h || e.k !== 2 || e.o === false) continue;
    out[id] = { f: e.f === "6" ? "6" : "4", h: e.h, k: 2, ...(e.org ? { org: e.org } : {}), ...(e.city ? { city: e.city } : {}),
      ...(Array.isArray(n.ep) && n.ep.includes(e.h) ? { own: true } : {}) };
  }
  return out;
}

/* ------------------------------------------------- a60 */

// state.noNet, checked: {id: since (ms)}.
export function noNetMemo(m) {
  const out = {};
  if (!m || typeof m !== "object" || Array.isArray(m)) return out;
  for (const [id, t] of Object.entries(m).slice(0, 32)) if (isId(id) && Number.isFinite(t)) out[id] = t;
  return out;
}

// a60 for one cron tick: an approved exit online in headscale whose helper says no internet gets past it. Said once a
// spell (`state.noNet`, {id: since}, lasting, written only when it changes), with who goes out through it and the best
// standby; once when it's back (`exit.net`). Held while a quiet window is on; said after it. A report over
// NONET_FRESH_MS old says nothing new (the memo stands). An exit offline is a9's to say: forgotten here, quietly, as is
// one no longer an exit or no longer read. Off: nothing kept.
export async function checkNoNet({ state, box, now, on, quiet = false, said = {}, self = "", send }) {
  if (!on) { delete state.noNet; return; }
  if (!box || !box.nodes || !Number.isFinite(box.helperAt) || now - box.helperAt > NONET_FRESH_MS) return;
  const was = noNetMemo(state.noNet);
  const next = {};
  for (const [id, e] of Object.entries(exOf(box))) {
    const n = box.nodes[id];
    if (!n || !n.exit || !n.online) continue;
    const name = n.name || `node ${id}`;
    if (e.o === false) {
      if (Number.isFinite(was[id])) { next[id] = was[id]; continue; }
      if (quiet) continue;
      const since = epoch(e.since) ? e.since * 1000 : now;
      const riders = ridersOf(box, id);
      const alt = standbyFor({ box, id, said, self });
      await send({ type: "exit.nonet", id: String(id), name, since, nodes: [{ id: String(id), name }],
        ...(riders.length ? { riders } : {}), ...(alt ? { alt } : {}) });
      next[id] = since;
    } else if (e.o === true && Number.isFinite(was[id])) {
      await send({ type: "exit.net", id: String(id), name, since: was[id], until: now, nodes: [{ id: String(id), name }] });
    }
  }
  if (Object.keys(next).length) state.noNet = next; else delete state.noNet;
}

/* ------------------------------------------------- what the app reads */

// An exit's row in the devices answer (appapi.js, for an app that knows exits138): its way out (the label: free), who
// goes out through it is the app's own count from `exitVia`; `noNet` (since, ms) while the helper says no internet gets
// past it; `standby` while it's offline, slow or has no internet. null for a device that isn't an exit node.
export function exitView({ box, id, n, said = {}, self = "", slow = false }) {
  if (!n || !n.exit) return null;
  const w = wayOutOf(box, id, said);
  const e = exOf(box)[id];
  const noNet = !!(e && e.o === false && n.online);
  const out = {
    wayOut: w && w.from !== "endpoint" && (w.org || w.city)
      ? { isp: w.org || null, city: w.city || null, region: w.region || null, country: w.cc || null, lat: w.lat ?? null, lon: w.lon ?? null,
        asn: w.asn || null, type: w.t || null, from: w.from }
      : null,
    noNet: noNet ? (epoch(e.since) ? e.since * 1000 : Date.now()) : null,
    onServer: !!e,
    // The container it runs in, where the owner turned on container health (the helper sends it only then): the
    // One-tap that restarts that container warns who goes out through it.
    ...(e && e.c ? { container: e.c } : {}),
  };
  if (!n.online || noNet || slow) {
    const alt = standbyFor({ box, id, said, self });
    if (alt) out.standby = alt;
  }
  return out;
}

// The timeline as the app reads it (GET /api/v1/uptime's `timeline`, an app that knows exits138): newest first, each
// {at (ms), kind, name?, word?}.
export function timelineView(health) {
  const tl = (health && health.tl) || [];
  return [...tl].reverse().map((e) => ({ at: e[0] * 1000, kind: e[1], ...(e[2] ? { name: e[2] } : {}), ...(e[3] ? { word: e[3] } : {}) }));
}

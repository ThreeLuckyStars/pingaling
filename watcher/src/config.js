// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The config model. cfg(env): env vars win, else the KV doc
// `config`, else defaults. Nothing here is a setting anyone types: the phone
// sends the time zone, units and clock (POST /api/v1/prefs),
// the source gives the devices, and the name defaults from the address. The
// env vars are a deploy's, set once in its own wrangler config (the personal
// edition sets its own there); the public bundle sets none of them.
//
// loadConfig(env) runs at the start of each request and tick: it reads the KV
// doc at most every 30 seconds and keeps it in module scope. conf() is the
// config of the request or tick under way, for code that has no env (the
// clock, the user agent); cfg(env) is the same for code that has one.
import { WATCHER_VERSION } from "./version.js";
import { validZone } from "./time.js";
import { EXTRA_NAMES, on } from "./extras.js";
import { validLinks } from "./checkins.js";
import { validInbox } from "./inbox.js";
import { activeSites, validSites } from "./sites.js";
import { validMaint } from "./maint.js";
import { validQuietHours } from "./quiethours.js";
import { validGadgets } from "./gadgets.js";
import { validDemoNames, validDemoPeople } from "./hstools.js";

export const CONFIG_KEY = "config";
const KEEP_MS = 30_000;
// The doc as last read, for the KV namespace it came from: one deploy, one
// doc, whichever env object a request or tick is handed.
let kept = { state: null, at: 0, doc: null };
let current = null;

export async function loadConfig(env) {
  const state = env && env.STATE;
  if (state && (kept.state !== state || Date.now() - kept.at >= KEEP_MS)) {
    let doc = kept.state === state ? kept.doc : null;
    try {
      const raw = await state.get(CONFIG_KEY, "json");
      doc = fresher(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null, state);
    } catch (err) {
      console.error(`config read failed, using the last one read: ${err.message || err}`);
    }
    kept = { state, at: Date.now(), doc };
  }
  current = cfg(env);
  return current;
}

// The config doc race (1.3.4, found on a fresh watcher during setup): Cloudflare KV can hand back an older copy of a key
// for up to about a minute after it was written, so a read-modify-write right after another write (the app's PUT
// /api/v1/network, then at once POST /api/v1/cert) merged onto the older copy and lost the network. Every write stamps
// the doc with `w` (when, in ms, always past the last one) and is kept here; a read that comes back older than the doc
// this isolate wrote (a smaller `w`, or none) is that older copy, and the one kept here is used instead. One phone's
// back-to-back requests usually land on the same isolate. A doc another isolate wrote later has a larger `w` and wins.
function fresher(stored, state) {
  const mine = kept.state === state && kept.doc && Number.isFinite(kept.doc.w) ? kept.doc : null;
  if (!mine) return stored;
  if (!stored || !(Number(stored.w) >= mine.w)) return mine;
  return stored;
}
// The config doc as it is now: the stored one, unless the one this isolate wrote is newer (fresher). For the
// routes that read it whole rather than through cfg().
export async function readConfig(env) {
  let doc = null;
  try { doc = await env.STATE.get(CONFIG_KEY, "json"); } catch { doc = null; }
  return fresher(doc && typeof doc === "object" && !Array.isArray(doc) ? doc : null, env.STATE) || {};
}

export function conf() {
  return current || cfg({});
}

// The networks a watcher watches. `sites`: no tailnet at
// all, only sites & servers (sites.js), for someone without one. `netbird`:
// a NetBird network, on NetBird Cloud or the user's own
// management server, read with one access token (sources/netbird.js).
// `wireguard` (1.2.1): a plain WireGuard server with no control server over it. Nothing of it answers the internet,
// and there is no API: its peers, and whether the server is there at all, come from the server helper's report.
export const KINDS = ["headscale", "tailscale", "demo", "sites", "netbird", "wireguard"];
export const wgKind = (kind) => kind === "wireguard";
// A network read from its service's API, with no server of the user's for
// pingaling to check: a Tailscale tailnet, a NetBird
// network. Each device's own updates are its alerts (a5), not a server's.
export const meshApi = (kind) => kind === "tailscale" || kind === "netbird";
// No server of the user's to check from outside: a mesh read from its API, sites & servers only, or a WireGuard
// server (no address to ask, no version to read: its helper's report is its check, index.js wgCheck).
export const serverless = (kind) => meshApi(kind) || kind === "sites" || wgKind(kind);

// A plain helper (1.3.26): on a Tailscale or NetBird network the server helper runs on one of the user's
// own always-on Linux machines ("the box": an exit node, a NAS, a Pi), not on a control server. Its report lists no
// devices, only that machine's own health; Upkeep's Your server rows, its One-taps, a19 and a20 are the box's, said
// with the box's name. The receiveReport keeps what the install found (`plain`: {host, ip, name}) in boxnodes.
export const plainKind = (kind) => meshApi(kind);
// Where the helper reads no headscale: a WireGuard server, or a plain helper's machine.
export const noHeadscale = (kind) => wgKind(kind) || plainKind(kind);
const PLAIN_IP_RE = /^[0-9A-Fa-f.:]{3,45}$/;
export const plainIp = (v) => (typeof v === "string" && PLAIN_IP_RE.test(v.trim()) ? v.trim().toLowerCase() : "");
// The box's tailnet device among `nodes` (the device list, {id: {name, ips}}): by the tailnet address the install found
// (`ip`), else by its hostname (the whole name, or its first label, any case). null when none matches.
export function boxDevice(nodes, ip, host) {
  const list = Object.values(nodes || {}).filter((n) => n && typeof n.name === "string" && n.name);
  const a = plainIp(ip);
  const byIp = a && list.find((n) => Array.isArray(n.ips) && n.ips.some((x) => typeof x === "string" && x.split("/")[0].toLowerCase() === a));
  if (byIp) return byIp;
  const h = String(host || "").trim().toLowerCase();
  if (!h) return null;
  const first = h.split(".")[0];
  return list.find((n) => n.name.toLowerCase() === h) || list.find((n) => n.name.toLowerCase() === first) || null;
}
// The box's name: its device's in the node map (`box`, merged or boxnodes), else the one matched at enrollment, else
// its hostname. "" without a plain helper.
export function boxNameOf(box) {
  const p = box && box.plain;
  if (!p || typeof p !== "object") return "";
  const d = boxDevice(box.nodes, p.ip, p.host);
  return (d && d.name) || p.name || p.host || "";
}
// The config with the box's name as its `name`, for the words about the box (server rows, One-taps, a19, a20); the
// network's own name stays as `serverName`. Any other network, or no plain helper yet: `c` itself.
// `nbServer` (1.3.27): NetBird's own server runs on the box in a way its helper backs up (in Docker, Podman or a systemd
// service: its store on the box's own disk), so the box's Nightly backup row, Back up now and their words are NetBird's.
const NB_BACKS_UP = ["compose", "pinned", "docker", "podman", "systemd"];
export function boxConf(c, box) {
  if (!c || !plainKind(c.kind)) return c;
  const name = boxNameOf(box);
  const nb = c.kind === "netbird" && !!box && !!box.onetap && NB_BACKS_UP.includes(box.onetap.nb);
  return name ? { ...c, name, serverName: c.name, ...(nb ? { nbServer: true } : {}) } : nb ? { ...c, nbServer: true } : c;
}
// `upkeep.box` (1.3.26) on a Tailscale or NetBird network: {name} once a plain helper has reported, else
// {offer: true} (the app's "Watch one of your machines" card). null elsewhere (the field is left out).
export function boxView(c, box) {
  if (!c || !plainKind(c.kind)) return null;
  const name = box && box.helperAt && box.health ? boxNameOf(box) : "";
  return name ? { name } : { offer: true };
}
// NetBird Cloud's API (docs.netbird.io/api); a self-hosted network's is its own
// management server's origin (`nbApi`).
export const NB_CLOUD = "https://api.netbird.io";
// A NetBird network on the user's own management server (1.2): that server is checked like headscale's, every 5
// minutes, for Server down, Still down and Back online.
// NetBird Cloud has no server of the user's to check.
export const nbOwnServer = (c) => !!c && c.kind === "netbird" && !!c.nbApi && c.nbApi !== NB_CLOUD;
// Which network the cron last read (state.netSig, src:nodes' `sig`): another
// one is learned quietly. A NetBird network is told by its API's origin.
export const netSigOf = (c) => `${c.kind}|${c.kind === "netbird" ? c.nbApi : c.host}`;

// The labels the default name skips: generic words for a network or a server.
const NAME_SKIP = new Set(["hs", "headscale", "vpn", "tailnet", "mesh", "www", "api", "ts", "control", "login", "net", "tailscale", "headplane"]);

// The server's name from its address: the first label left once the TLD and
// any leading label in NAME_SKIP are gone. hs.example.net → example,
// homelab.example.org → homelab; an IP → server; Tailscale → tailnet; the
// demo → homelab. The app shows the same rule's answer before saving.
export function defaultName(host, kind = "headscale") {
  if (kind === "tailscale") return "tailnet";
  if (kind === "netbird") return "network";
  if (kind === "sites") return "sites";
  if (kind === "wireguard") return "server";
  if (kind === "demo") return "homelab";
  let h = "";
  try { h = new URL(/^[a-z]+:\/\//i.test(host || "") ? host : `https://${host}`).hostname; } catch { h = ""; }
  h = h.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h) return "server";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) return "server";
  const labels = h.split(".").filter(Boolean);
  if (labels.length > 1) labels.pop();
  while (labels.length > 1 && NAME_SKIP.has(labels[0])) labels.shift();
  const first = labels.find((l) => !NAME_SKIP.has(l)) || labels[0] || "server";
  return first.slice(0, 24);
}

const json = (v, fallback) => {
  if (v == null || v === "") return fallback;
  if (typeof v === "object") return v;
  try { const o = JSON.parse(v); return o && typeof o === "object" ? o : fallback; } catch { return fallback; }
};
const noSlash = (s) => String(s || "").trim().replace(/\/+$/, "");

// The server's place, from the `serverPlace` doc field
// {manual, phone}: one picked by hand in the app always wins, else the one
// the phone looked up; each {city, region, country, lat, lon, org?, at}. The
// answer carries which it is as `source`. 1.0.6's own center (`server`, from
// DNS over HTTPS and a geo-IP service that refuses Workers) is no longer
// read: the phone places the server again the next time pingaling opens.
const isPlace = (p) => !!p && typeof p === "object" && Number.isFinite(p.lat) && Number.isFinite(p.lon);
export function serverPlace(doc, demo = false) {
  const p = doc && doc.serverPlace;
  if (!p || typeof p !== "object") return null;
  const ok = (x) => isPlace(x) && (!demo || demoFresh(x.at));
  if (ok(p.manual)) return { ...p.manual, source: "manual" };
  if (ok(p.phone)) return { ...p.phone, source: "phone" };
  return null;
}

// The shared demo watcher keeps nothing of a reviewer's but 24-hour
// registrations, so a network name or server place set there
// counts for a day after it was set; then the next reviewer sees the demo's
// own again ("pingaling", Larkspire).
const DEMO_KEEP_MS = 24 * 60 * 60 * 1000;
export const demoFresh = (at, now = Date.now()) => Number.isFinite(at) && now - at < DEMO_KEEP_MS;

// The network's own name in the cockpit's header and the page's <title>
// (POST /api/v1/prefs `title`): 1 to 24 characters, no control
// characters or angle brackets. The app offers it with Alerts; the watcher
// only keeps it.
// The app's color themes (1.0.19), part of Alerts like the name:
// one for the whole cockpit and its widgets (`theme`), one for the network's
// name (`nameTheme`), and (1.0.20) one for the map's lines (`linesTheme`);
// null is the default, Neon; "nebula" (1.2.2) is the seventh. The watcher only
// keeps them.
export const THEMES = ["neon", "aurora", "sunset", "ocean", "rose", "moonlight", "nebula"];
export const validTheme = (t) => THEMES.includes(t);
export const validTitle = (t) => typeof t === "string" && t.trim().length >= 1 && t.trim().length <= 24 && !/[\u0000-\u001f\u007f<>]/.test(t);

// The services the user ignored on this server (1.3.4, Upkeep's "Ignore", POST /api/v1/prefs `ignoreUnit`):
// systemd's names, at most IGNORE_MAX. headscale is never one: it's what pingaling watches (a1). vitals.js mutes them.
export const IGNORE_MAX = 32;
const IGNORE_RE = /^[\w@.:\\-]{1,80}$/;
export const ignorable = (u) => typeof u === "string" && IGNORE_RE.test(u) && !/^headscale([.@]|$)/.test(u);
export const validIgnored = (xs) => (Array.isArray(xs) ? [...new Set(xs.filter(ignorable))].slice(0, IGNORE_MAX) : []);

// I'm on it (1.3.6; appapi.js takeOutage): who took the server's outage that began at `since`, as the config
// doc keeps it ({since, dev, who, at}), one at a time: a later outage's take replaces it. Words only, 32 at most.
const TOOK_WHO = /^[^\u0000-\u001f\u007f<>]{1,32}$/;
export const validTook = (t) => (t && typeof t === "object" && Number.isFinite(t.since) && Number.isFinite(t.at) && typeof t.who === "string"
  && TOOK_WHO.test(t.who) && typeof t.dev === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(t.dev) ? { since: t.since, dev: t.dev, who: t.who, at: t.at } : null);
// The take of the outage that began at `since`, or null. `c`: cfg(env).
export const tookFor = (c, since) => (c && c.took && since && c.took.since === since ? c.took : null);

export function cfg(env = {}) {
  const doc = (env.STATE && kept.state === env.STATE && kept.doc) || {};
  // DEMO=1 is the demo watcher's deploy var: the made-up tailnet
  // whatever the doc says.
  const kind = env.DEMO && String(env.DEMO) !== "0" ? "demo" : KINDS.includes(doc.kind) ? doc.kind : "headscale";
  const host = kind === "demo" ? "https://hs.example.net" : serverless(kind) ? "" : noSlash(env.HOST || doc.host);
  const adminPath = env.ADMIN_PATH !== undefined ? String(env.ADMIN_PATH || "") || null
    : doc.adminPath !== undefined ? doc.adminPath || null : "/admin";
  const name = String(env.SERVER_NAME || doc.name || defaultName(host, kind));
  // The public edition's own: the personal one keeps its doc as it was.
  const pub = !on(env, "classic");
  const netTitle = pub && validTitle(doc.title) && (kind !== "demo" || demoFresh(doc.titleAt)) ? doc.title.trim() : null;
  const themeOf = (k) => (pub && validTheme(doc[k]) && (kind !== "demo" || demoFresh(doc.themeAt)) ? doc[k] : null);
  return {
    edition: env.EDITION === "personal" ? "personal" : "public",
    kind,
    host,
    // The NetBird API's origin: NetBird Cloud's, else the
    // user's own management server's. Not `host`: there is no server of the
    // user's to check or ping (serverless), and the page never asks it.
    nbApi: kind === "netbird" ? noSlash(doc.nbApi) || NB_CLOUD : null,
    name,
    adminName: String(env.ADMIN_NAME || doc.adminName || "admin"),
    adminPath,
    tz: String(env.WATCH_TZ || doc.tz || "UTC"),
    // Whether anyone has said the zone yet (the page asks once).
    tzSet: !!(env.WATCH_TZ || doc.tz),
    clock: (env.CLOCK || doc.clock) === "24h" ? "24h" : "12h",
    units: (env.UNITS || doc.units) === "metric" ? "metric" : "us",
    selfNode: String(env.SELF_NODE || doc.selfNode || ""),
    pageOrigin: noSlash(env.PAGE_ORIGIN || doc.pageOrigin),
    server: pub ? serverPlace(doc, kind === "demo") : doc.server || null,
    cert: doc.cert || null,
    // When the demo's "start an outage" last ran (POST /api/v1/demo/outage):
    // its outage and its once-in-10-minutes go by it.
    demoOutage: kind === "demo" && doc.demoOutage && Number.isFinite(doc.demoOutage.at) ? doc.demoOutage.at : null,
    // "Demo: miss a check-in" (POST /api/v1/demo/checkin, checkins.js), and the
    // check-in links the app made: the secrets' digests only.
    demoBeat: kind === "demo" && doc.demoBeat && Number.isFinite(doc.demoBeat.at) ? doc.demoBeat.at : null,
    checkins: pub ? validLinks(doc.checkins) : [],
    // Incoming links (1.3 groundwork, inbox.js): the secrets' digests only; and "Demo: send an incoming alert".
    inbox: pub ? validInbox(doc.inbox) : [],
    demoInbox: kind === "demo" && doc.demoInbox && Number.isFinite(doc.demoInbox.at) ? doc.demoInbox.at : null,
    // Sites & servers (sites.js), and "Demo: take a site down"
    // (POST /api/v1/demo/site).
    // `sites`: the ones checked; `sitesAll` with the paused ones too (1.3.6), for the list, the backup and the rows.
    sites: pub ? activeSites(validSites(doc.sites)) : [],
    sitesAll: pub ? validSites(doc.sites) : [],
    // Maintenance mode (maint.js): its windows, newest first. And each site's certificate date as the phone
    // read it (POST /api/v1/sites/certs), by site id.
    maint: pub ? validMaint(doc.maint) : [],
    // I'm on it (1.3.6): who took the server's last outage (validTook), or null.
    took: pub ? validTook(doc.took) : null,
    // Quiet hours (1.3.36, quiethours.js): Stay quiet on a schedule, {tz, windows, last?}, or null. The demo's lasts a
    // day from when it was set, as its name does.
    quietHours: pub && (kind !== "demo" || demoFresh(doc.quietHours && doc.quietHours.at)) ? validQuietHours(doc.quietHours) : null,
    siteCerts: pub && doc.siteCerts && typeof doc.siteCerts === "object" && !Array.isArray(doc.siteCerts) ? doc.siteCerts : {},
    demoSite: kind === "demo" && doc.demoSite && Number.isFinite(doc.demoSite.at) ? doc.demoSite.at : null,
    // "Demo: stop a container" (1.3, a20; POST /api/v1/demo/container, sources/demo.js demoDocker).
    demoContainer: kind === "demo" && doc.demoContainer && Number.isFinite(doc.demoContainer.at) ? doc.demoContainer.at : null,
    // "Demo: a device goes offline" (1.3, a22; POST /api/v1/demo/device, sources/demo.js demoNodes).
    demoDevice: kind === "demo" && doc.demoDevice && Number.isFinite(doc.demoDevice.at) ? doc.demoDevice.at : null,
    // The demo's Approve for dns-pi's shared network (1.3.21, POST /api/v1/devices/4/approve-subnets, sources/demo.js demoNodes).
    demoSubnets: kind === "demo" && doc.demoSubnets && Number.isFinite(doc.demoSubnets.at) ? doc.demoSubnets.at : null,
    // The demo's Clean up devices (1.3.7, POST /api/v1/devices/<id>/remove, servertools.js demoCleanup): which made-up
    // device was removed, and when ({id: ms}).
    demoGone: kind === "demo" && doc.demoGone && typeof doc.demoGone === "object" && !Array.isArray(doc.demoGone)
      ? Object.fromEntries(Object.entries(doc.demoGone).filter(([id, at]) => /^4[1-3]$/.test(id) && Number.isFinite(at))) : {},
    // The demo's Rename on the server (1.3.8, POST /api/v1/devices/<id>/rename, hstools.js demoNamesNow): {id: {n, at}}.
    demoNames: kind === "demo" ? validDemoNames(doc.demoNames) : {},
    // The demo's People (1.3.8, POST /api/v1/people and its keys' Expire, hstools.js demoPeople): {added, gone}.
    demoPeople: kind === "demo" ? validDemoPeople(doc.demoPeople) : { added: [], gone: {} },
    // "Demo: network trouble" (1.3.4, a24-a26; POST /api/v1/demo/network, sources/demo.js demoTrouble).
    demoNet: kind === "demo" && doc.demoNet && Number.isFinite(doc.demoNet.at) ? doc.demoNet.at : null,
    // "Demo: run an update" (one-tap Install, onetap.js demoJob).
    demoInstall: kind === "demo" && doc.demoInstall && Number.isFinite(doc.demoInstall.at) ? doc.demoInstall.at : null,
    // Its "Roll back" after it (one-tap Roll back, helper 1.1.2).
    demoRollback: kind === "demo" && doc.demoRollback && Number.isFinite(doc.demoRollback.at) ? doc.demoRollback.at : null,
    // Smart One-tap's demo (1.3, actions.js demoActionJob): the made-up action asked for, and when (Update Headplane's too, 1.3.31;
    // Roll back the access rules too, 1.3.7).
    demoAction: kind === "demo" && doc.demoAction && Number.isFinite(doc.demoAction.at) && ["tailscale", "security", "reboot", "trust", "docker", "caddy", "nginx", "autoupdates", "restart", "cleanup", "container", "guard", "backup", "headplane", "rules", "image", "wake", "untrust", "cancel"].includes(doc.demoAction.kind)
      ? { at: doc.demoAction.at, kind: doc.demoAction.kind, to: String(doc.demoAction.to || "-").slice(0, 60), ...(doc.demoAction.name ? { name: String(doc.demoAction.name).slice(0, 24) } : {}),
        // 1.3.8: set for 3 AM (actions.js LATER_RUN).
        ...(doc.demoAction.run === "03:00" ? { run: "03:00" } : {}) } : null,
    checks: Array.isArray(doc.checks) ? doc.checks : null,
    // The services ignored here (1.3.4): never alerted, counted or shown as down.
    ignoredUnits: pub ? validIgnored(doc.ignoredUnits) : [],
    // Home-network gadgets (1.3.7, gadgets.js): the ones you watch or named, by id ({id: {name?, watch?}}). The demo's last
    // a day from when they were set (`gadgetsAt`, as its name and quiet hours), so one reviewer's names don't stay for the next.
    gadgets: pub && (kind !== "demo" || demoFresh(doc.gadgetsAt)) ? validGadgets(doc.gadgets) : {},
    // The session epoch (auth.js sessionLive): a cookie made in an earlier one is signed out. 0 until the first
    // Remove or Sign out everywhere.
    sessEpoch: Number.isSafeInteger(doc.sessEpoch) && doc.sessEpoch > 0 ? doc.sessEpoch : 0,
    // Whether a network was ever chosen (PUT /api/v1/network writes `kind`);
    // a deploy that names its host itself counts (the personal one, and tests).
    configured: !!(doc.kind || env.HOST || env.DEMO),
    // The words and marks a deploy names itself by.
    appName: String(env.APP_NAME || "pingaling"),
    // The network's own name (the app's "Name in the cockpit"), or null: the
    // header shows it in place of the wordmark's name (the page's part).
    netTitle,
    // The screenshot tailnet (1.0.22, DEMO_TAILNET=1 on the screenshot watcher only):
    // a Tailscale network whose API answers are made up (sources/demo.js), so
    // the real Tailscale path runs with no tailnet behind it. Never App Review's.
    demoTailnet: String(env.DEMO_TAILNET || "") === "1",
    // The same for a NetBird network (DEMO_NETBIRD=1): NetBird's
    // API answers made up (sources/demo.js), for screenshots and tests only.
    demoNetbird: String(env.DEMO_NETBIRD || "") === "1",
    // Its colors (1.0.19), or null for Neon.
    theme: themeOf("theme"),
    nameTheme: themeOf("nameTheme"),
    linesTheme: themeOf("linesTheme"),
    // The page's <title>: the deploy's own name, else the network's own
    // name, else Pingaling's and the server's.
    title: env.APP_NAME ? String(env.APP_NAME) : netTitle || `pingaling · ${name}`,
    ua: String(env.UA_NAME || `pingaling-watcher/${WATCHER_VERSION}`),
    cookie: String(env.COOKIE || "pl_session"),
    sshHint: String(env.SSH_HINT || ""),
    subjectTag: String(env.SUBJECT_TAG || ""),
    backUrl: String(env.BACK_URL || ""),
    areaAs: json(env.AREA_AS, {}),
    derpNames: json(env.DERP_NAMES, {}),
    // Whether the personal edition's words and marks are on (the classic
    // extra): its fonts, logo and page policy stay as they were.
    classic: !!on(env, "classic"),
    // The hosts the extras that are on add to connect-src.
    cspConnect: EXTRA_NAMES.flatMap((n) => { const m = on(env, n); return (m && m.CSP_CONNECT) || []; }),
  };
}

// Fields of the KV config doc, merged in and written only when one of them
// changed (unchanged means no write). The routes that
// call it (prefs, cert, network, server, demo/outage) are the app's; the
// cron no longer writes it (1.0.7: no center lookup of its own). Returns
// whether it wrote. Merged onto the freshest doc there is (readConfig: never
// an older copy KV hands back right after a write), stamped `w`.
export async function updateConfig(env, fields) {
  let doc = await readConfig(env);
  doc = doc && typeof doc === "object" && !Array.isArray(doc) && Object.keys(doc).length ? doc : { v: 1 };
  const changed = Object.entries(fields).some(([k, v]) => JSON.stringify(doc[k] ?? null) !== JSON.stringify(v ?? null));
  if (!changed) return false;
  const next = { ...doc, ...fields, v: 1, w: Math.max(Date.now(), (Number(doc.w) || 0) + 1) };
  await env.STATE.put(CONFIG_KEY, JSON.stringify(next));
  kept = { state: env.STATE, at: Date.now(), doc: next };
  current = cfg(env);
  return true;
}

// What POST /api/v1/prefs keeps: the phone's time zone
// (TimeZone.current.identifier), units and clock style, any subset; on a
// public watcher also the network's own name (`title`, null for the
// default; on the demo with `titleAt`, for a day); and (1.3.4) Upkeep's Ignore
// and Stop ignoring, `ignoreUnit` / `unignoreUnit`. A value it does not know
// refuses the whole body and writes nothing.
export async function savePrefs(env, body) {
  const b = body && typeof body === "object" ? body : {};
  const next = {};
  if (b.title !== undefined && !on(env, "classic")) {
    if (b.title !== null && !validTitle(b.title)) return { ok: false, detail: "title" };
    next.title = b.title === null ? null : b.title.trim();
    // The demo's lasts a day from when it was set (demoFresh).
    if (next.title !== null && cfg(env).kind === "demo") next.titleAt = Date.now();
  }
  for (const k of ["theme", "nameTheme", "linesTheme"]) {
    if (b[k] === undefined || on(env, "classic")) continue;
    if (b[k] !== null && !validTheme(b[k])) return { ok: false, detail: k };
    next[k] = b[k];
    // The demo's last a day, as its name does.
    if (b[k] !== null && cfg(env).kind === "demo") next.themeAt = Date.now();
  }
  if (b.tz !== undefined) {
    if (!validZone(b.tz)) return { ok: false, detail: "tz" };
    next.tz = b.tz;
  }
  if (b.units !== undefined) {
    if (b.units !== "us" && b.units !== "metric") return { ok: false, detail: "units" };
    next.units = b.units;
  }
  if (b.clock !== undefined) {
    if (b.clock !== "12h" && b.clock !== "24h") return { ok: false, detail: "clock" };
    next.clock = b.clock;
  }
  // Upkeep's Ignore and Stop ignoring (1.3.4): one service at a time, added to or taken off the list kept here, so
  // every device and a reinstall see the same. Not the demo's: it keeps nothing of a reviewer's.
  for (const k of ["ignoreUnit", "unignoreUnit"]) {
    if (b[k] === undefined || on(env, "classic")) continue;
    if (!ignorable(b[k])) return { ok: false, detail: k };
  }
  if ((b.ignoreUnit !== undefined || b.unignoreUnit !== undefined) && !on(env, "classic") && cfg(env).kind !== "demo") {
    // From the stored doc itself, not the one kept for 30 seconds: another device may have just changed it (unless
    // what's stored is older than what this isolate just wrote: readConfig).
    const doc = await readConfig(env);
    let list = validIgnored(doc && doc.ignoredUnits).filter((u) => u !== b.unignoreUnit);
    if (b.ignoreUnit !== undefined && !list.includes(b.ignoreUnit)) {
      if (list.length >= IGNORE_MAX) return { ok: false, detail: "ignoreUnit" };
      list = [...list, b.ignoreUnit];
    }
    next.ignoredUnits = list;
  }
  return { ok: true, changed: Object.keys(next).length ? await updateConfig(env, next) : false };
}

// An email subject with the deploy's tag in front ("[home] DOWN").
export function subject(text, c = conf()) {
  return c.subjectTag ? `${c.subjectTag} ${text}` : text;
}

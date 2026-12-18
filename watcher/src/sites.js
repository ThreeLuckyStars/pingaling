// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Sites & servers: any public web address, or a server's port by
// name or IP, checked every 5 minutes from the watcher. Only whether each one
// answers and how fast; never what's on a page, except the words a site must say
// (below), looked for and dropped.
//
// Where things live, for the free plan's 1,000 KV writes a day:
// - The list (id, name, what to check) in the config doc's `sites`, written
//   only by the app: add, rename, remove. At most 20.
// - Each check's result, the streaks and 24 hourly counts in `recent.sites`,
//   which the 5-minute check writes every tick anyway, so a site costs no
//   write of its own.
// - An open problem (down, slow) in `state.sites`, and each outage that ended
//   in `state.siteHistory`, written only when one starts or ends.
// Alerts: a16 when one misses two checks in a row and when it answers again;
// a17 (off by default) when it stays slower than 3 s for 15 minutes.
// Cloudflare's own limits, said where the user adds one: no web address by IP
// (Cloudflare answers those itself with a 403, checked live 2026-11-04), no
// port 25, and nothing on a home or tailnet address. A web address on its own
// port is fine there (live: :8080 answered 200). Fly.io (1.3.6) opens an IP but
// is out on the internet: no home addresses, no port 25. The Docker watcher has none
// of these, and checks ports with node:net (env.PLATFORM.tcpOpen).
// 1.3.7 (both free): a web address can be strict, up only when it
// answers 200 (`strict: true`), and each site's address is looked up from the watcher
// through Cloudflare's DNS over HTTPS once a day, 1 or 2 sites a run (`rec.ip`, no write
// of its own), for the app's "Answers from".
// 1.3.7, the rest of the sites revamp (`capabilities.sites2`):
// - Each site's own alert choices (pingaling Pro in the app): alerts on or off, what
//   counts as slow (1, 2, 3, 5 or 10 s) and how long it must be down before an alert (5, 10,
//   15 or 30 minutes; slow waits one check more). On the config doc's site, only when not
//   today's (`alerts: false`, `slowMs`, `after`), so nothing changes until someone picks.
// - Site DNS changed (a36, pingaling Pro, off per site: `dns: true`): the daily lookup above,
//   no request of its own, says when a site's name points to an address it hasn't in 30 days.
//   Never for a name whose address moves on its own (a CDN or a load balancer: `ip.cdn`). Said in Stay quiet, as a31.
// - 7 days (pingaling Pro in the app): 84 two-hour counts beside the 24 hourly ones, in the
//   same record (`rec.w`), so the week costs no write either; GET sites/<id> sends them.
// - A new address keeps the site (free): PATCH {url} or {host, port}; its id, name,
//   history and outages stay. `moved` on the config doc's site tells the tick to look its
//   name, domain and certificate up again (`rec.mv`).
// Page must say (watcher 1.3.36, app 1.3.7): a web address may carry `says`, a short text its page
// must show, so a site that loads but shows an error or maintenance page is a miss. The one check that reads a page: the
// body of a 200, at most 128 KB, streamed, searched as plain text in any case, and dropped. Never kept, never sent.
import { clockText, durText, isoHour } from "./time.js";
import { maintOverlap } from "./maint.js";

const MIN = 60e3, HOUR = 60 * MIN;
export const MAX_SITES = 20;
export const NAME_MAX = 40;
export const MISSES_DOWN = 2;            // about 10 minutes
export const SLOW_MS = 3000;
export const SLOWS = 3;                  // 15 minutes
export const TIMEOUT_MS = 10000;
const KEEP_HOURS = 24;
// Each site's alert choices (1.3.7): what each site may pick. The checks are 5 minutes apart, so "after 10 minutes" is two missed checks,
// today's rule; slow waits one check more than down, as today's 15 minutes does beside down's 10.
export const CHECK_MIN = 5;
export const SLOW_CHOICES = [1000, 2000, 3000, 5000, 10000];
export const AFTER_CHOICES = [5, 10, 15, 30];
export const AFTER_MIN = MISSES_DOWN * CHECK_MIN;
export const slowOf = (site) => (site && SLOW_CHOICES.includes(site.slowMs) ? site.slowMs : SLOW_MS);
export const missesOf = (site, dflt = MISSES_DOWN) => (site && AFTER_CHOICES.includes(site.after) ? site.after / CHECK_MIN : dflt);
export const slowsOf = (site) => (site && AFTER_CHOICES.includes(site.after) ? site.after / CHECK_MIN + 1 : SLOWS);
export const alertsOn = (site) => !site || site.alerts !== false;
// 7 days (1.3.7): the week, as 84 two-hour counts.
export const WEEK_SLOTS = 84;
export const SLOT_MS = 2 * HOUR;
const HISTORY = 50;
export const ID_RE = /^s[A-Za-z0-9]{8}$/;
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const UA = "pingaling-watcher (site check; https://www.threeluckystars.com/pingaling)";
// An answer that says the site is there, though it won't serve us: a login,
// a bot wall, a method it doesn't take, a rate limit.
const ANSWERS = new Set([401, 403, 405, 407, 429]);
// Page must say (watcher 1.3.36): the text, 1 to 100 characters, and how much of a page is read for it.
export const SAYS_MAX = 100;
export const SAYS_READ_BYTES = 128 * 1024;

export function newId() {
  let s = "s";
  while (s.length < 9) for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 248 && s.length < 9) s += B62[b % 62];
  return s;
}

// A name as typed: trimmed, one line, at most 40 characters; null if empty.
export function cleanName(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, NAME_MAX).join("") : null;
}

// Page must say (watcher 1.3.36): the text as typed, one line, trimmed, 1 to 100 characters; null if it isn't one.
export function cleanSays(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return s && [...s].length <= SAYS_MAX ? s : null;
}
// The same from a body (POST, PATCH, a restore): {} when it isn't there, {says: null} to clear it (null or empty), the
// text, or {error} in words.
export function parseSays(v) {
  if (v === undefined) return {};
  if (v === null || (typeof v === "string" && !v.trim())) return { says: null };
  if (typeof v !== "string") return { error: `says is the text the page must show, 1 to ${SAYS_MAX} characters.` };
  const s = cleanSays(v);
  return s ? { says: s } : { error: `What the page must say is ${SAYS_MAX} characters at most.` };
}
export const SAYS_PORT_WORDS = "Only a web address has a page to read. A server's port has no words to check.";
// Why a page that answered 200 is a miss, and whether a `why` is that one.
export const saysWhy = (says) => `doesn't say "${says}"`;
export const isSaysWhy = (why) => typeof why === "string" && why.startsWith("doesn't say \"");

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIp = (h) => IPV4.test(canonHost(h)) || canonHost(h).includes(":");
// A host as a browser reads it (WHATWG URL): 127.1, 2130706433, 0x7f.1 and 0177.0.0.1 are all 127.0.0.1, and an IPv6
// address takes its short form. Anything URL won't take is kept as typed (hostOk judges it).
export function canonHost(h) {
  const s = String(h || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  try { return new URL(`http://${s.includes(":") ? `[${s}]` : s}/`).hostname.replace(/^\[|\]$/g, ""); } catch { return s; }
}
// An IPv6 address's eight 16-bit groups (a dotted IPv4 tail counts as the last two), or null.
function groups6(a) {
  let t = String(a).toLowerCase();
  const q = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t);
  if (q) {
    const n = q.slice(1).map(Number);
    if (n.some((x) => x > 255)) return null;
    t = t.slice(0, q.index) + ((n[0] << 8) | n[1]).toString(16) + ":" + ((n[2] << 8) | n[3]).toString(16);
  }
  const halves = t.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const g = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return g.length === 8 && g.every((x) => /^[0-9a-f]{1,4}$/.test(x)) ? g.map((x) => parseInt(x, 16)) : null;
}
// The IPv4 address an IPv6 one carries, or "": IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), NAT64
// (64:ff9b::/96) and 6to4 (2002::/16). The same rule as the Node watcher's (node/platform.mjs embeddedV4).
export function embeddedV4(a) {
  const g = groups6(a);
  if (!g) return "";
  const v4 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || (g[5] === 0 && g[6] !== 0))) return v4(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  return "";
}
// Home, tailnet, loopback and link-local addresses (cloud metadata's included), and names that mean one, in any of
// the ways an address can be written (127.1, decimal, octal, hex, ::ffff:, NAT64, 6to4). A name
// that only resolves to one is caught where it connects (Node: node/platform.mjs; Cloudflare can't reach one).
export function privateHost(h) {
  const s = canonHost(h);
  if (s === "localhost" || s.endsWith(".localhost") || s.endsWith(".local") || s.endsWith(".internal") || s.endsWith(".ts.net") || s.endsWith(".home.arpa")) return true;
  const m = IPV4.exec(s);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (s.includes(":")) {
    const v4 = embeddedV4(s);
    if (v4) return privateHost(v4);
    const g = groups6(s);
    if (!g) return true;
    return g.every((x, i) => (i < 7 ? x === 0 : x <= 1)) || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 ||
      (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00;
  }
  return false;
}
// Never a target, wherever the watcher runs: this-network, link-local (the cloud metadata service at
// 169.254.169.254 and fd00:ec2::254) and Alibaba's metadata 100.100.100.200, in any way they can be written. Docker
// checks home addresses, never these.
export function neverHost(h) {
  const s = canonHost(h);
  const v4 = s.includes(":") ? embeddedV4(s) : s;
  const m = IPV4.exec(v4);
  if (m) return Number(m[1]) === 0 || (Number(m[1]) === 169 && Number(m[2]) === 254) || v4 === "100.100.100.200";
  const g = s.includes(":") ? groups6(s) : null;
  return !!g && ((g[0] & 0xffc0) === 0xfe80 || s === "fd00:ec2::254" || g.every((x) => x === 0));
}
export const NEVER_WORDS = "That's a link-local address, the kind a cloud computer keeps for its own setup. A watcher never checks one.";
// 0.0.0.0 and :: (this-network) aren't link-local: a server listens on them ("Listening on 0.0.0.0:3000"), so say that.
export const ZERO_WORDS = "An address like 0.0.0.0 is what a server listens on, not one it can be reached at. Use the computer's own address or name instead.";
function neverWords(h) {
  const s = canonHost(h);
  const v4 = s.includes(":") ? embeddedV4(s) : s;
  const m = IPV4.exec(v4);
  const g = !m && s.includes(":") ? groups6(s) : null;
  return (m ? Number(m[1]) === 0 : !!g && g.every((x) => x === 0)) ? ZERO_WORDS : NEVER_WORDS;
}
const hostOk = (h) => typeof h === "string" && h.length <= 253 &&
  (IPV4.test(h) ? h.split(".").every((p) => Number(p) <= 255) : /^[A-Za-z0-9.:\-\[\]]+$/.test(h) && !/^[.-]|[.-]$/.test(h));

// What the user typed, as a site to store: {kind: "web", url} or {kind:
// "port", host, port}, or {error} in words for the app. `docker`: the
// Docker watcher, which can reach what Cloudflare can't. `own`: this
// watcher's own origins, never checked (it would be checking itself).
// What a watcher can't check, by where it runs (1.3.6). Docker on the person's own
// computer is on their network and runs Node: no limits. Fly.io runs the same Node, so an IP address works, but it's
// out on the internet, not on their network; port 25 stays off there until it's proven. Cloudflare: all four.
export const hostLimits = (host) => (host === "docker" ? null
  : host === "fly" ? { webByIp: true, webPort: true, privateHosts: false, port25: false }
  : { webByIp: false, webPort: true, privateHosts: false, port25: false });
const hostName = (host) => (host === "fly" ? "Fly.io" : "Cloudflare");
// "Your tailnet's devices are watched already", in the network's own words; nothing on a sites-only watcher.
const watchedAlready = (net) => (net === "netbird" ? " Your network's devices are watched already."
  : net === "wireguard" ? " Your peers are watched already."
  : net === "tailscale" || net === "headscale" ? " Your tailnet's devices are watched already." : "");
const privateWords = (host, net) => `A watcher on ${hostName(host)} can't reach home or ${net === "tailscale" || net === "headscale" ? "tailnet" : "private"} addresses.${watchedAlready(net)}`;

// `host`: where the watcher runs ("cloudflare", "fly", "docker"); `docker: true` is the older way to say "docker".
// `net`: the network's kind, for the words.
export function parseTarget(body, { docker = false, host = docker ? "docker" : "cloudflare", net = "", own = [] } = {}) {
  const limits = hostLimits(host);
  const kind = body && body.kind === "port" ? "port" : "web";
  if (kind === "web") {
    let raw = typeof body.url === "string" ? body.url.trim() : "";
    if (raw && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
    let u;
    try { u = new URL(raw); } catch { return { error: "That isn't a web address. Try one like https://example.com." }; }
    if (u.protocol !== "https:" && u.protocol !== "http:") return { error: "Only http:// and https:// addresses can be checked." };
    if (u.username || u.password) return { error: "Leave the user name and password out of the address." };
    if (!u.hostname || !hostOk(u.hostname.replace(/^\[|\]$/g, ""))) return { error: "That address has no site name in it." };
    if (raw.length > 300) return { error: "That address is too long (300 characters at most)." };
    if (own.includes(u.origin)) return { error: "That's this watcher's own address. It can't check itself." };
    const name = u.hostname.replace(/^\[|\]$/g, "");
    if (neverHost(name)) return { error: neverWords(name) };
    if (limits) {
      if (privateHost(name)) return { error: privateWords(host, net) };
      if (!limits.webByIp && isIp(name)) return { error: `A watcher on ${hostName(host)} can't open a web address by its IP yet. Use the site's name, or check the server's port instead.` };
    }
    u.hash = "";
    // Page must say (watcher 1.3.36): checked as PATCH checks it; none when it's empty.
    const says = parseSays(body.says);
    if (says.error) return { error: says.error };
    // Strict (1.3.7): up only on a 200, not on any answer under 400 or a login wall.
    return { kind, url: u.href, ...(body.strict === true ? { strict: true } : {}), ...(says.says ? { says: says.says } : {}) };
  }
  // A port has no page: what it must say is refused, not dropped, so nobody thinks it's checked.
  const portSays = parseSays(body.says);
  if (portSays.says || portSays.error) return { error: SAYS_PORT_WORDS };
  const name = typeof body.host === "string" ? body.host.trim().replace(/^\[|\]$/g, "").toLowerCase() : "";
  const port = Number(body.port);
  if (!name || !hostOk(name)) return { error: "Type the server's name or IP address." };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: "A port is a number from 1 to 65535." };
  if (neverHost(name)) return { error: neverWords(name) };
  if (limits) {
    if (privateHost(name)) return { error: privateWords(host, net) };
    if (!limits.port25 && port === 25) return { error: host === "fly" ? "A watcher on Fly.io can't check port 25 (mail) yet." : "Cloudflare doesn't let watchers open port 25 (mail)." };
  }
  return { kind, host: name, port };
}

// The config doc's list, as stored (cfg's `sites`).
export function validSites(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((s) => s && ID_RE.test(s.id) && typeof s.name === "string" &&
      ((s.kind === "web" && typeof s.url === "string") || (s.kind === "port" && typeof s.host === "string" && Number.isInteger(s.port))))
    .slice(0, MAX_SITES)
    .map((s) => ({ id: s.id, name: s.name, kind: s.kind, made: Number(s.made) || 0,
      ...(s.kind === "web" ? { url: s.url } : { host: s.host, port: s.port }), ...(s.paused === true ? { paused: true } : {}),
      ...(s.kind === "web" && s.strict === true ? { strict: true } : {}),
      ...(s.kind === "web" && cleanSays(s.says) ? { says: cleanSays(s.says) } : {}),
      ...siteChoices(s), ...(Number.isFinite(s.moved) && s.moved > 0 ? { moved: s.moved } : {}) }));
}

// Each site's alert choices and Site DNS changed (1.3.7) as kept on the config doc's site: only what differs from today's, so a site nobody touched has
// none of them. Anything else is dropped.
export function siteChoices(s) {
  if (!s || typeof s !== "object") return {};
  return {
    ...(s.alerts === false ? { alerts: false } : {}),
    ...(SLOW_CHOICES.includes(s.slowMs) && s.slowMs !== SLOW_MS ? { slowMs: s.slowMs } : {}),
    ...(AFTER_CHOICES.includes(s.after) && s.after !== AFTER_MIN ? { after: s.after } : {}),
    ...(s.dns === true ? { dns: true } : {}),
  };
}

// The same from a body (PATCH sites/<id>, a restore): {alerts?, slowMs?, after?, dns?} as given, each checked, or
// {error} in words. Only the keys the body has; `null` for one set back to today's.
export function parseChoices(body) {
  const out = {};
  if (body.alerts !== undefined) {
    if (typeof body.alerts !== "boolean") return { error: "alerts is true or false." };
    out.alerts = body.alerts;
  }
  if (body.slowMs !== undefined) {
    if (!SLOW_CHOICES.includes(body.slowMs)) return { error: `slowMs is one of ${SLOW_CHOICES.join(", ")}.` };
    out.slowMs = body.slowMs;
  }
  if (body.after !== undefined) {
    if (!AFTER_CHOICES.includes(body.after)) return { error: `after is one of ${AFTER_CHOICES.join(", ")} (minutes).` };
    out.after = body.after;
  }
  if (body.dns !== undefined) {
    if (typeof body.dns !== "boolean") return { error: "dns is true or false." };
    out.dns = body.dns;
  }
  return out;
}

// Paused (1.3.6; paused means out of sight): kept on the list with its
// history, never checked, no alerts, in no count. `c.sites` is the ones checked; `c.sitesAll` has the paused too.
export const activeSites = (list) => (Array.isArray(list) ? list.filter((s) => s && !s.paused) : []);

// A paused site's record while it rests: its 24 hours, last check and domain kept as they were; its streaks cleared,
// so the check after Resume starts fresh (a miss before the pause never counts toward a Down after it).
export function pausedRec(r, site = null) {
  const rec = site ? forTarget(site, cleanRec(r)) : cleanRec(r);
  return { ...(rec.dom ? { dom: rec.dom } : {}), ...(rec.ip ? { ip: rec.ip } : {}), ...(rec.mv ? { mv: rec.mv } : {}), s: "new", since: 0, last: rec.last,
    miss: 0, slow: 0, h: rec.h, ...(rec.w ? { w: rec.w } : {}) };
}

// A new address keeps the site (1.3.7): a site whose address was edited (`moved` on the config doc's site) keeps its history (the 24 hours, the
// week, its last check until the next one) and its open problem, which its next check settles; what belonged to the old
// address goes: its looked-up address, its domain, why it was down and its streaks. Marked done in the record (`mv`),
// so the tick does it once.
export function forTarget(site, rec) {
  if (!site || !Number.isFinite(site.moved) || rec.mv === site.moved) return rec;
  const { ip: _, dom: __, why: ___, firstMiss: ____, ...rest } = rec;
  return { ...rest, mv: site.moved, miss: 0, slow: 0 };
}

// What it checks, as people read it: "shop.example.com", "203.0.113.5 · port 25565".
export function targetText(site) {
  if (site.kind === "port") return `${site.host} · port ${site.port}`;
  try {
    const u = new URL(site.url);
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.protocol === "http:" ? "http://" : ""}${u.host}${path}`;
  } catch {
    return site.url;
  }
}

/* ------------------------------------------------------------ the check */

// A port open within the timeout; throws otherwise. The Docker watcher's own
// (node:net), else Cloudflare's sockets. Their module is named at run time:
// the Docker watcher loads this same bundle in Node, which has no
// cloudflare: modules, and the build checks the bundle names none.
const CF_SOCKETS = ["cloudflare", "sockets"].join(":");
async function tcpOpen(env, host, port, timeoutMs) {
  const p = env && env.PLATFORM;
  if (p && typeof p.tcpOpen === "function") return p.tcpOpen(host, port, { timeoutMs });
  const { connect } = await import(/* @vite-ignore */ CF_SOCKETS);
  const sock = connect({ hostname: host, port });
  let timer;
  try {
    await Promise.race([sock.opened, new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("timeout"), { name: "TimeoutError" })), timeoutMs); })]);
  } finally {
    clearTimeout(timer);
    sock.close().catch(() => {});
  }
}

// One check: {ok, ms, code, why}. `fetchFn` and `tcp` stand in for the
// network in tests.
// A Worker keeps at most 6 connections open; the rest wait in a queue while their own 10 s timer (and the
// measured time) already runs. So a few dead sites used to time out the healthy ones queued behind them, a false
// Down, and queue time read as slow. At most 5 at once, in the list's order.
export const CHECK_POOL = 5;
export async function checkAll(env, sites, { pool = CHECK_POOL, check = checkOne } = {}) {
  const out = new Array(sites.length);
  let next = 0;
  const lane = async () => {
    while (next < sites.length) {
      const i = next++;
      out[i] = await check(env, sites[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(pool, sites.length) }, lane));
  return out;
}

// On Node (Docker, Fly.io) a page goes through the platform's targetFetch, which checks the address as it connects;
// on Cloudflare, Cloudflare's own fetch, which can't reach a home address anyway.
const targetFetchOf = (env) => (env && env.PLATFORM && typeof env.PLATFORM.targetFetch === "function" ? env.PLATFORM.targetFetch : fetch);
export async function checkOne(env, site, { timeoutMs = TIMEOUT_MS, fetchFn = targetFetchOf(env), tcp = tcpOpen } = {}) {
  const t0 = Date.now();
  const gone = (err) => (err && (err.name === "TimeoutError" || err.name === "AbortError") ? `no answer in ${Math.round(timeoutMs / 1000)} s` : "couldn't connect");
  if (site.kind === "port") {
    try {
      await tcp(env, site.host, site.port, timeoutMs);
      return { ok: true, ms: Date.now() - t0, code: 0, why: "" };
    } catch (err) {
      return { ok: false, ms: Date.now() - t0, code: 0, why: gone(err) };
    }
  }
  try {
    // One request, its redirect not followed (a redirect is an answer, and
    // each hop would cost one of the free plan's 50 subrequests a tick).
    const res = await fetchFn(site.url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": UA, accept: "*/*", "cache-control": "no-cache" } });
    // How fast it answered: its headers, before any of a page is read.
    const ms = Date.now() - t0;
    // Page must say (watcher 1.3.36): a 200's page is read for the words, as far as they are and 128 KB at most.
    const says = site.kind === "web" ? cleanSays(site.says) : null;
    if (says && res.status === 200) {
      const found = await pageSays(res.body, says);
      return { ok: found, ms, code: 200, why: found ? "" : saysWhy(says) };
    }
    try { if (res.body) await res.body.cancel(); } catch { /* nothing to read */ }
    // Strict (1.3.7): only a 200 is up; a redirect, a login wall or any other answer is a miss. A page that must say
    // something must answer 200 too: nothing else has the page.
    const must200 = site.strict || !!says;
    const ok = must200 ? res.status === 200 : res.status < 400 || ANSWERS.has(res.status);
    return { ok, ms, code: res.status, why: ok ? "" : must200 ? `answered ${res.status}, not 200` : `answered ${res.status}` };
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, code: 0, why: gone(err) };
  }
}

// Page must say's matching, for the words and the page alike (1.3.37): any case, straight and curly
// quotes the same (an iPhone types "We’re open"), and the few entities pages write them as ("&amp;", "&#39;", "&nbsp;").
// One pass after the lowercasing; only what it finds is looked up.
const SAYS_ENT = { "&amp;": "&", "&#38;": "&", "&#39;": "'", "&#039;": "'", "&#x27;": "'", "&apos;": "'", "&rsquo;": "'", "&lsquo;": "'",
  "&#8217;": "'", "&#8216;": "'", "&quot;": '"', "&#34;": '"', "&ldquo;": '"', "&rdquo;": '"', "&#8220;": '"', "&#8221;": '"',
  "&nbsp;": " ", "&#160;": " " };
const SAYS_RE = /&(?:amp|#38|#0?39|#x27|apos|[lr]squo|#821[67]|quot|#34|[lr]dquo|#822[01]|nbsp|#160);|[\u2018\u2019\u201c\u201d\u00a0]/g;
const SAYS_CH = { "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u00a0": " " };
export const saysFold = (s) => String(s).toLowerCase().replace(SAYS_RE, (m) => SAYS_ENT[m] ?? SAYS_CH[m] ?? m);

// Whether a page's first `max` bytes, decoded as UTF-8, show `text`, in any case, as plain text (no pattern). Streamed:
// each piece is decoded and searched with the end of the one before it (so words split between two pieces are found),
// and the rest is canceled as soon as the words are found or the 128 KB are read. Nothing of it is kept.
// The free plan's ~10 ms of CPU a run: the worst case, 128 KB without the words, measured in the harness (pub-148).
export async function pageSays(body, text, { max = SAYS_READ_BYTES } = {}) {
  if (!body || !text) return false;
  const want = saysFold(text);
  // The raw end of the piece before (the words, plus an entity cut in two), folded again with the next piece.
  const keep = text.length + 9;
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let read = 0, tail = "";
  try {
    while (read < max) {
      const { done, value } = await reader.read();
      const piece = done ? decoder.decode() : decoder.decode(read + value.byteLength > max ? value.subarray(0, max - read) : value, { stream: true });
      if (!done) read += Math.min(value.byteLength, max - read);
      const raw = tail + piece;
      if (saysFold(raw).includes(want)) return true;
      if (done) return false;
      tail = raw.slice(-keep);
    }
    return saysFold(tail + decoder.decode()).includes(want);
  } finally {
    reader.cancel().catch(() => {});
  }
}

// The words for a single check, as Add shows them: "Answered in 212 ms (200 OK)".
export function resultLine(site, r) {
  // Page must say (watcher 1.3.36): it answered, but not with the words.
  if (!r.ok && r.code === 200 && isSaysWhy(r.why)) return `Answered in ${msText(r.ms)} (200 OK), but it ${r.why}.`;
  if (!r.ok) return `Didn't answer: ${r.why}.`;
  const t = msText(r.ms);
  if (site.kind === "port") return `Port ${site.port} is open (${t}).`;
  return `Answered in ${t} (${r.code}${r.code === 200 ? " OK" : ""}).`;
}
export const msText = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

/* ------------------------------------------------------ the 5-minute check */

const hourKey = isoHour;

// One site's record in `recent.sites`, cleaned: the state it's in (new, up,
// down, slow) and since when, the last check, the misses and slow checks in a
// row (and when the first of those misses was), and 24 hourly counts
// [checks, misses, total ms of answers, slow].
const cleanRec = (r) => ({
  ...(r && r.dom && typeof r.dom === "object" ? { dom: r.dom } : {}),
  ...(r && r.ip && typeof r.ip === "object" ? { ip: r.ip } : {}),
  ...(r && typeof r.why === "string" ? { why: r.why } : {}),
  s: ["up", "down", "slow"].includes(r && r.s) ? r.s : "new",
  since: Number(r && r.since) || 0,
  last: r && r.last && typeof r.last === "object" ? r.last : null,
  miss: Number(r && r.miss) || 0,
  slow: Number(r && r.slow) || 0,
  ...(r && Number(r.firstMiss) ? { firstMiss: Number(r.firstMiss) } : {}),
  h: r && r.h && typeof r.h === "object" ? r.h : {},
  // 7 days (1.3.7): the week's two-hour counts; the address edit already handled.
  ...(r && r.w && Number.isInteger(r.w.t) && Array.isArray(r.w.b) ? { w: r.w } : {}),
  ...(r && Number.isFinite(r.mv) ? { mv: r.mv } : {}),
});

// 7 days (1.3.7): one check added to the week, `{t, b}`: `t` the first two-hour slot (ms / SLOT_MS), `b` its counts and the
// ones after it, [checks, misses, total ms of answers, slow] or 0 for a slot with none; at most 84, the oldest dropped.
// About 1.3 KB a site, in `recent` with the rest.
export function weekAdd(w, now, r, slowMs = SLOW_MS) {
  const slot = Math.floor(now / SLOT_MS);
  let t = w && Number.isInteger(w.t) && w.t <= slot ? w.t : slot;
  let b = w && Number.isInteger(w.t) && w.t <= slot && Array.isArray(w.b) ? w.b.slice() : [];
  if (slot - t >= WEEK_SLOTS) {
    const drop = slot - t - WEEK_SLOTS + 1;
    b = b.slice(drop);
    t += drop;
  }
  while (b.length <= slot - t) b.push(0);
  const x = Array.isArray(b[slot - t]) ? b[slot - t].slice() : [0, 0, 0, 0];
  x[0]++;
  if (!r.ok) x[1]++;
  else { x[2] += Math.round(r.ms); if (r.ms > slowMs) x[3]++; }
  b[slot - t] = x;
  return { t, b };
}

// The week as GET sites/<id> sends it: 84 two-hour slots oldest first, the last the one under way, each {n, fail, ms,
// slow} or null, as `hours` has them.
export function weekView(rec, now = Date.now()) {
  const w = rec && rec.w && Number.isInteger(rec.w.t) && Array.isArray(rec.w.b) ? rec.w : null;
  const slot = Math.floor(now / SLOT_MS);
  const out = [];
  for (let s = slot - WEEK_SLOTS + 1; s <= slot; s++) {
    const x = w && s >= w.t ? w.b[s - w.t] : null;
    out.push(Array.isArray(x) && x[0] ? { n: x[0], fail: x[1], ms: x[0] > x[1] ? Math.round(x[2] / (x[0] - x[1])) : null, slow: x[3] } : null);
  }
  return out;
}

// The records after this tick's checks, and the events to send, in order.
// `prev`: the last tick's `recent.sites`; `results`: this tick's, by site.
// `state.sites` holds each open problem ({down} or {slow}, with whether it
// was said), `state.siteHistory` each outage that ended. A removed site's
// record and problem go.
// `missesDown`: 1 for the demo's "take a site down" (its minute is too short for two).
// `quiet`: maintenance is on (maint.js). The records and history are kept as ever, no event goes out, and whatever is
// open is owed (`unsaid`): when the window ends, what's still down or slow gets its normal alert, and what came back
// sends nothing. `keep`: the window is quiet hours' (`sched`, watcher 1.3.43): only what went wrong during it is owed,
// what was said before it stays said (no second Down when it ends), and one said before it that's fine again by then
// gets its back (or Fast again) after it (`back`, `fast`). `maint`: the windows, so an outage that ends says how much
// of it was maintenance.
export function siteTick(state, sites, prev, results, now = Date.now(), { missesDown = MISSES_DOWN, quiet = false, keep = false, maint = [] } = {}) {
  const events = [];
  const recs = {};
  const held = state.sites && typeof state.sites === "object" ? state.sites : {};
  const open = {};
  sites.forEach((site, i) => {
    const r = results[i];
    const rec = forTarget(site, cleanRec(prev && prev[site.id]));
    const p = { ...(held[site.id] || {}) };
    // Each site's alert choices (1.3.7): this site's own slow line and waits; today's for one nobody changed (and the demo's one-miss Down).
    const slowMs = slowOf(site), slows = slowsOf(site);
    const base = { id: site.id, name: site.name, target: targetText(site), ...(slowMs !== SLOW_MS ? { slowMs } : {}) };
    if (!r) { recs[site.id] = rec; if (Object.keys(p).length) open[site.id] = p; return; }
    if (quiet && !keep && (p.down || p.slow)) p.unsaid = true;
    // Owed from quiet hours' window: back (or fast again) during it, after a Down (or Slow) said before it.
    if (!quiet && p.back) { events.push({ ...base, type: "site.up", since: p.back.since, until: p.back.until }); delete p.back; }
    if (!quiet && p.fast) { events.push({ ...base, type: "site.fast", since: p.fast.since, until: p.fast.until, ms: p.fast.ms }); delete p.fast; }
    rec.last = { at: now, ok: r.ok, ms: Math.round(r.ms), ...(r.code ? { code: r.code } : {}), ...(r.why ? { why: r.why } : {}) };
    const hk = hourKey(now);
    const b = Array.isArray(rec.h[hk]) ? rec.h[hk] : [0, 0, 0, 0];
    b[0]++;
    if (!r.ok) b[1]++;
    else { b[2] += Math.round(r.ms); if (r.ms > slowMs) b[3]++; }
    rec.h[hk] = b;
    for (const k of Object.keys(rec.h).sort().slice(0, -KEEP_HOURS)) delete rec.h[k];
    rec.w = weekAdd(rec.w, now, r, slowMs);
    if (!r.ok) {
      rec.miss++;
      rec.slow = 0;
      if (rec.miss === 1 || !rec.firstMiss) rec.firstMiss = now;
      if (!p.down && rec.miss >= missesOf(site, missesDown)) {
        p.down = rec.firstMiss;
        delete p.slow;
        if (quiet) p.unsaid = true;
        else events.push({ ...base, type: "site.down", since: p.down, why: r.why });
      } else if (p.down && p.unsaid && !quiet) {
        // The window ended with it still down: the normal Down alert, now.
        delete p.unsaid;
        events.push({ ...base, type: "site.down", since: p.down, why: r.why });
      }
      // Why it's down, for the outage's report: the first check's answer, in `recent` (no write of its own).
      if (p.down && r.why && !rec.why) rec.why = r.why;
    } else {
      if (p.down) {
        if (!quiet && !p.unsaid) events.push({ ...base, type: "site.up", since: p.down, until: now });
        else if (quiet && keep && !p.unsaid) p.back = { since: p.down, until: now };
        const maintMs = maintOverlap(maint, p.down, now);
        state.siteHistory = [{ id: site.id, name: site.name, at: now, ms: now - p.down, target: base.target, ...(rec.why ? { why: rec.why } : {}), ...(maintMs ? { maintMs } : {}) },
          ...(state.siteHistory || [])].slice(0, HISTORY);
        delete p.down;
        delete p.unsaid;
      }
      delete rec.why;
      delete rec.firstMiss;
      rec.miss = 0;
      rec.slow = r.ms > slowMs ? rec.slow + 1 : 0;
      if (!p.slow && rec.slow >= slows) {
        p.slow = now - (slows - 1) * CHECK_MIN * MIN;
        if (quiet) p.unsaid = true;
        else events.push({ ...base, type: "site.slow", since: p.slow, ms: Math.round(r.ms) });
      } else if (p.slow && r.ms <= slowMs) {
        if (!quiet && !p.unsaid) events.push({ ...base, type: "site.fast", since: p.slow, until: now, ms: Math.round(r.ms) });
        else if (quiet && keep && !p.unsaid) p.fast = { since: p.slow, until: now, ms: Math.round(r.ms) };
        delete p.slow;
        delete p.unsaid;
      } else if (p.slow && p.unsaid && !quiet) {
        delete p.unsaid;
        events.push({ ...base, type: "site.slow", since: p.slow, ms: Math.round(r.ms) });
      }
    }
    // One miss isn't a state yet: it stays what it was (up, or new).
    const s = p.down ? "down" : p.slow ? "slow" : r.ok ? "up" : rec.s === "new" ? "new" : "up";
    if (s !== rec.s) { rec.s = s; rec.since = s === "down" ? p.down : s === "slow" ? p.slow : now; }
    recs[site.id] = rec;
    if (Object.keys(p).length) open[site.id] = p;
  });
  if (Object.keys(open).length) state.sites = open;
  else delete state.sites;
  return { recs, events };
}

/* ------------------------------------------- certificate and domain dates */

// Dates for a web address (pingaling Pro), as the server's a7 and a8 are:
// - The certificate: a Worker can't read one (fetch doesn't show it, and neither do Cloudflare's sockets). The phone
//   reads it, as it does for the server, and posts it (POST /api/v1/sites/certs): config's `siteCerts`,
//   {notAfter, at}. Written when a date changes, and a week after its last write, so the page can say when it was read.
// - The domain: RDAP, from the tick, one site at a time (`rec.dom` in `recent.sites`, no write of its own). Sites on
//   one domain share the answer. Read weekly while it's far off, daily from 35 days out, and a failed read waits a day.
// Ports have no domain and an IP address has none (rdapDomains gives none). Nothing here makes a date up.
export const CERT_WARN_DAYS = [14, 7, 1];
export const DOMAIN_WARN_DAYS = [30, 14, 7, 1];
const DOMAIN_NEAR_DAYS = 35;
const DAY = 24 * HOUR;
export const CERT_REWRITE_MS = 6 * DAY;

// The site whose domain is most overdue, with every site on that domain: {names, ids}, or null. `names` for one host:
// rdapDomains (index.js). Decided from `recs` alone, so a tick with nothing due costs nothing.
export function domainDue(sites, recs, now, namesFor) {
  let best = null;
  const groups = new Map();
  for (const s of sites) {
    if (s.kind !== "web") continue;
    const names = namesFor(s.url);
    if (!names.length) continue;
    const g = groups.get(names[0]) || { names, ids: [], next: 0 };
    const d = (recs[s.id] && recs[s.id].dom) || {};
    const left = d.at ? (d.at - now) / DAY : null;
    const next = Math.max(d.read ? d.read + (left !== null && left <= DOMAIN_NEAR_DAYS ? DAY : 7 * DAY) : 0, d.tried ? d.tried + DAY : 0);
    // A longer host (hs.example.co.uk) may name more of the domain: the group keeps the longest list.
    if (names.length > g.names.length) g.names = names;
    g.ids.push(s.id);
    g.next = g.ids.length === 1 ? next : Math.min(g.next, next);
    groups.set(names[0], g);
  }
  for (const g of groups.values()) if (g.next <= now && (!best || g.next < best.next)) best = g;
  return best ? { names: best.names, ids: best.ids } : null;
}

const warnStep = (steps, left) => steps.filter((d) => left <= d).at(-1) ?? null;

// a18's events for this tick. `state.siteWarned` ({id: {c: [expiry, threshold], d: [...]}}) holds the last threshold
// said for each date, so each threshold goes out once; a new date (a renewal) starts over. One already past isn't said:
// the site's own down alert says that. Written only when it changes.
export function expiryEvents(state, sites, recs, certs, now = Date.now()) {
  const held = state.siteWarned && typeof state.siteWarned === "object" ? state.siteWarned : {};
  const next = {};
  const out = [];
  const one = (site, slot, steps, at, m, build) => {
    if (!(at > now)) return;
    const left = Math.floor((at - now) / DAY);
    const step = warnStep(steps, left);
    if (step === null) return;
    const was = held[site.id] && held[site.id][slot];
    const same = Array.isArray(was) && was[0] === at;
    if (same && was[1] <= step) { m[slot] = was; return; }
    m[slot] = [at, step];
    out.push(build());
  };
  for (const site of sites) {
    if (site.kind !== "web") continue;
    const m = {};
    const base = { id: site.id, name: site.name, target: targetText(site) };
    const cert = certs && certs[site.id];
    if (cert && Number.isFinite(cert.notAfter)) one(site, "c", CERT_WARN_DAYS, cert.notAfter, m, () => ({ ...base, type: "site.expiring", what: "cert", expires: cert.notAfter, read: cert.at || null }));
    const dom = recs && recs[site.id] && recs[site.id].dom;
    if (dom && Number.isFinite(dom.at)) one(site, "d", DOMAIN_WARN_DAYS, dom.at, m, () => ({ ...base, type: "site.expiring", what: "domain", domain: dom.name, expires: dom.at }));
    if (Object.keys(m).length) next[site.id] = m;
  }
  if (Object.keys(next).length) state.siteWarned = next;
  else delete state.siteWarned;
  return out;
}

// What the page and the app show: {notAfter, days, read}, and the domain's name. Null when nothing has read it.
export function expiryView(site, rec, certs, now = Date.now()) {
  if (site.kind !== "web") return {};
  const days = (at) => Math.floor((at - now) / DAY);
  const cert = certs && certs[site.id];
  const dom = rec && rec.dom;
  return {
    cert: cert && Number.isFinite(cert.notAfter) ? { notAfter: cert.notAfter, days: days(cert.notAfter), read: cert.at || null } : null,
    domain: dom && Number.isFinite(dom.at) ? { name: dom.name || null, notAfter: dom.at, days: days(dom.at), read: dom.read || null } : null,
  };
}

// The demo's dates, made up: the Blog's certificate is the one that's near. Whole days ahead of today, so a
// row reads the same all day. The demo sends no a18 by itself (Send test shows the words).
const DEMO_DATES = { sDemoShop: 61, sDemoBlog: 12, sDemoStat: 44, sDemoApi1: 78 };
export function demoExpiry(site, now = Date.now()) {
  const n = DEMO_DATES[site.id];
  if (!n) return {};
  const today = now - (now % DAY);
  return { cert: { notAfter: today + (n + 1) * DAY, days: n, read: today },
    domain: { name: "example.com", notAfter: today + 204 * DAY, days: 203, read: today } };
}

/* ------------------------------------------- where each one answers from */

// 1.3.7 (free): each site's address as the internet sees it, for the app's "Answers from" (the phone places it, as
// before; this only says which address). Cloudflare's DNS over HTTPS (its 1.1.1.1 resolver, by name: a Worker can't
// open an IP address) from the tick, the way domains come from RDAP: a site is looked up once a day (a failed read
// waits 6 hours), at most 2 a tick (1 past 15 sites, for the free plan's 50 subrequests a run), the longest-waiting
// first, never for the demo, and never for an address that is an IP already. One request for its A record, one more
// for AAAA only when it has none. Kept in `recent.sites` (`ip: {addr, read}` or `{tried}`), so it costs no KV write of
// its own. Only the site's host name goes to Cloudflare; nothing about the person or their network.
export const DOH_URL = "https://cloudflare-dns.com/dns-query";
export const IP_EVERY_MS = DAY;
export const IP_RETRY_MS = 6 * HOUR;
export const IP_TIMEOUT_MS = 5000;

// The name to look up: the web address's host or the port's server; null when that's an IP address already.
export function ipHost(site) {
  let h = "";
  if (site.kind === "port") h = String(site.host || "");
  else { try { h = new URL(site.url).hostname; } catch { return null; } }
  h = h.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  return !h || isIp(h) ? null : h;
}

// The sites to look up this tick: never read, or read a day ago (a failed one 6 hours after its try), oldest first.
export function ipDue(sites, recs, now, { max = 2 } = {}) {
  const due = [];
  for (const s of sites) {
    if (!ipHost(s)) continue;
    const ip = (recs && recs[s.id] && recs[s.id].ip) || {};
    const next = Math.max(ip.read ? ip.read + IP_EVERY_MS : 0, ip.tried ? ip.tried + IP_RETRY_MS : 0);
    if (next <= now) due.push([next, s.id]);
  }
  return due.sort((a, b) => a[0] - b[0]).slice(0, max).map((d) => d[1]);
}

// {addr} (its first A record, else AAAA), {addr: null} when the name has none (or doesn't exist), or null when the
// resolver couldn't be asked. `fetchFn` stands in for the network in tests.
// 1.3.7: from the same answer, every address it gave (`all`, when more than one, for Site DNS changed) and whether
// it moves on its own (`cdn: true`, below). No request more.
export async function dohLookup(host, { fetchFn = fetch, timeoutMs = IP_TIMEOUT_MS } = {}) {
  const ask = async (type) => {
    const res = await fetchFn(`${DOH_URL}?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { accept: "application/dns-json", "user-agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    // 0: an answer; 3: no such name. Anything else (2, a server failure) is a failed read.
    if (!body || (body.Status !== 0 && body.Status !== 3)) throw new Error(`DNS status ${body && body.Status}`);
    const want = type === "A" ? 1 : 28;
    const answer = Array.isArray(body.Answer) ? body.Answer.filter((a) => a && typeof a.data === "string") : [];
    const all = [...new Set(answer.filter((a) => a.type === want).map((a) => a.data.toLowerCase()))].slice(0, DNS_KEEP);
    const names = answer.filter((a) => a.type === 5).map((a) => a.data);
    return { name: body.Status === 0, addr: all[0] || null, all, cdn: movesOnItsOwn(names, all) };
  };
  const out = (x) => ({ addr: x.addr, ...(x.all.length > 1 ? { all: x.all } : {}), ...(x.cdn ? { cdn: true } : {}) });
  try {
    const a = await ask("A");
    if (a.addr || !a.name) return out(a);
    const six = await ask("AAAA");
    return out({ ...six, cdn: six.cdn || a.cdn });
  } catch (err) {
    console.error(`site address ${host}: ${err.message || err}`);
    return null;
  }
}

// Site DNS changed (1.3.7): a name whose address moves on its own, so a new one says nothing: a CDN's nearest edge (the app's own
// "A CDN's nearest edge" from where it places the address, said here from the answer itself), or a load balancer that
// trades addresses as it scales. Its CNAME into one of these networks, or (Cloudflare's proxy, which has none) an
// address in Cloudflare's published ranges (cloudflare.com/ips). The same networks the app counts as a CDN.
const MOVING = ["cloudfront.net", "akamaiedge.net", "akamai.net", "akamaized.net", "akamaihd.net", "edgekey.net", "edgesuite.net",
  "fastly.net", "fastlylb.net", "cdn.cloudflare.net", "azureedge.net", "azurefd.net", "edgecastcdn.net", "systemcdn.net", "llnwd.net",
  "cdn77.org", "b-cdn.net", "netlify.app", "netlifyglobalcdn.com", "vercel-dns.com", "stackpathdns.com", "incapdns.net", "impervadns.net",
  "elb.amazonaws.com", "herokudns.com", "googlehosted.com"];
const CF4 = ["173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
  "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14",
  "172.64.0.0/13", "131.0.72.0/22"];
const CF6 = ["2400:cb00:", "2606:4700:", "2803:f800:", "2405:b500:", "2405:8100:", "2a06:98c", "2a06:98d", "2a06:98e", "2a06:98f", "2c0f:f248:"];
const v4n = (a) => a.split(".").reduce((n, x) => n * 256 + Number(x), 0);
const inV4 = (a, cidr) => { const [base, bits] = cidr.split("/"); const size = 2 ** (32 - Number(bits)); return Math.floor(v4n(a) / size) === Math.floor(v4n(base) / size); };
export function movesOnItsOwn(names, addrs) {
  const n = (names || []).map((x) => String(x).toLowerCase().replace(/\.$/, ""));
  if (n.some((x) => MOVING.some((m) => x === m || x.endsWith(`.${m}`)))) return true;
  return (addrs || []).some((a) => (IPV4.test(a) ? CF4.some((c) => inV4(a, c)) : CF6.some((p) => a.toLowerCase().startsWith(p))));
}

// Site DNS changed (1.3.7) for one lookup, as a31 does for the server (serverwatch.js checkDns): `seen` is each
// address and the day (UTC) it last answered, 30 days, at most 16, in the site's `ip` in `recent` (no write of its own),
// kept only while the site's switch is on. The first lookup learns quietly; after that, an address it hasn't had in
// 30 days is news. Never for one that moves on its own. → {seen, fresh}: what to keep, and the new addresses to say.
export const DNS_KEEP_DAYS = 30;
const DNS_KEEP = 16;
export const SITE_DNS_ROW = "a36";
export function dnsSeen(site, was, got, now = Date.now()) {
  if (!site || site.dns !== true || !got || got.cdn) return { seen: null, fresh: [] };
  const all = got.all || (got.addr ? [got.addr] : []);
  const old = was && was.seen && typeof was.seen === "object" ? was.seen : null;
  if (!all.length) return { seen: old, fresh: [] };
  const day = Math.floor(now / DAY);
  const seen = {};
  if (old) for (const [a, d] of Object.entries(old)) if (Number.isInteger(d) && day - d <= DNS_KEEP_DAYS) seen[a] = d;
  const fresh = old ? all.filter((a) => !(a in seen)) : [];
  for (const a of all) seen[a] = day;
  return { seen: Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, DNS_KEEP)), fresh };
}

// What the list says: {addr, read}: the address and when it was looked up (read null for an IP the site names
// itself, which needs no lookup), addr null when its name has none; null until it's been read.
export function ipView(site, rec) {
  let own = "";
  if (site.kind === "port") own = String(site.host || "");
  else { try { own = new URL(site.url).hostname; } catch { own = ""; } }
  const bare = own.replace(/^\[|\]$/g, "");
  if (bare && isIp(bare)) return { addr: bare, read: null };
  // An edited address isn't looked up until the next tick: nothing yet, not the old one's.
  const ip = rec && forTarget(site, rec).ip;
  // 1.3.7: `cdn` when its address moves on its own, so Site DNS changed can't watch it.
  return ip && ip.read && (typeof ip.addr === "string" || ip.addr === null) ? { addr: ip.addr, read: ip.read, ...(ip.cdn ? { cdn: true } : {}) } : null;
}

// The demo's, made up from the documentation ranges: the three on one CDN share an address, the status page
// sits on its own server, the game server is its own IP. Read this morning, so the page reads the same all day.
const DEMO_IPS = { sDemoShop: "198.51.100.24", sDemoBlog: "198.51.100.24", sDemoStat: "203.0.113.40", sDemoApi1: "198.51.100.77" };
export function demoIp(site, now = Date.now()) {
  if (site.kind === "port") return { addr: site.host, read: null };
  const a = DEMO_IPS[site.id];
  return a ? { addr: a, read: now - (now % DAY) } : null;
}

// The daily all-clear's lines (a6): each one down or slow right now.
export function siteDayLines(state, sites, now = Date.now(), c = {}) {
  const held = state.sites && typeof state.sites === "object" ? state.sites : {};
  const out = [];
  for (const site of sites) {
    const p = held[site.id];
    if (!p) continue;
    if (p.down) out.push(`${site.name} is down: no answer since ${clockText(p.down, now, c)}.`);
    else if (p.slow) out.push(`${site.name} is slow: over ${slowOf(site) / 1000} s since ${clockText(p.slow, now, c)}.`);
  }
  return out;
}

// The widget and control pushes' counts (appchan.js surfacePushes): down,
// slow and in all, from the open problems the tick just kept, as /state's
// sites counts them.
export function siteCounts(state, sites) {
  const held = state && state.sites && typeof state.sites === "object" ? state.sites : {};
  let down = 0, slow = 0;
  for (const site of sites) {
    const p = held[site.id];
    if (p && p.down) down++;
    else if (p && p.slow) slow++;
  }
  return { down, slow, total: sites.length };
}

/* ------------------------------------------------------------- the API */

// One site as GET /api/v1/sites shows it: its state, a line, the last
// check, and the last 24 hours oldest first ({n, fail, ms, slow} or null).
export function siteView(site, rec, now = Date.now(), c = {}) {
  // An edited address: its history stays, its old name's lookups don't (forTarget).
  const r = forTarget(site, cleanRec(rec));
  // Dates only when asked for (the list's `c` has them): the summary's views don't show them.
  const dates = c.kind === "demo" ? demoExpiry(site, now) : c.siteCerts ? expiryView(site, r, c.siteCerts, now) : {};
  const last = r.last;
  const hours = [];
  for (let i = KEEP_HOURS - 1; i >= 0; i--) {
    const b = r.h[hourKey(now - i * HOUR)];
    hours.push(Array.isArray(b) && b[0] ? { n: b[0], fail: b[1], ms: b[0] > b[1] ? Math.round(b[2] / (b[0] - b[1])) : null, slow: b[3] } : null);
  }
  const line = {
    // A page that answered without its words (watcher 1.3.36) was checked; it just didn't say them.
    new: last ? (last.ok ? `Checked ${clockText(last.at, now, c)}.` : isSaysWhy(last.why) ? `Checked ${clockText(last.at, now, c)}: ${last.why}.`
      : `Didn't answer at ${clockText(last.at, now, c)}: ${last.why || "no answer"}.`) : "Waiting for its first check.",
    up: `Up since ${clockText(r.since, now, c)}.`,
    down: `Down since ${clockText(r.since, now, c)}${last && last.why ? `: ${last.why}` : ""}.`,
    slow: `Slow since ${clockText(r.since, now, c)}: over ${slowOf(site) / 1000} s.`,
  }[r.s];
  return {
    id: site.id, name: site.name, kind: site.kind, target: targetText(site),
    ...(site.kind === "web" ? { url: site.url } : { host: site.host, port: site.port }),
    // Paused: `state` stays one an older app knows (pausedRec makes it new, or up after a good last check).
    ...(site.paused ? { paused: true } : {}),
    // 1.3.7: strict (up only on a 200), and where it answers from (null until looked up; absent on an older watcher).
    ...(site.kind === "web" && site.strict ? { strict: true } : {}),
    // Page must say (watcher 1.3.36): the text, only when set (absent on an older watcher).
    ...(site.kind === "web" && site.says ? { says: site.says } : {}),
    ip: c.kind === "demo" ? demoIp(site, now) : ipView(site, r),
    state: r.s === "new" && last && last.ok ? "up" : r.s, since: r.since || null, line: site.paused ? "Paused. Not checked until you resume it." : line,
    ms: last && last.ok ? last.ms : null, code: (last && last.code) || null, checked: (last && last.at) || null, hours, ...dates,
    // 1.3.7: its own alert choices, only where they differ from today's (the list says those: `slowMs`,
    // `after`); absent on an older watcher. Its week, only from GET sites/<id> (`c.week`), 84 two-hour slots.
    ...siteChoices(site),
    ...(c.week ? { week: weekView(r, now), weekStep: SLOT_MS / 1000 } : {}),
  };
}

// For the Sites tile and Health's line (/state): how many, how many up, and
// the worst one now; and for the sites-only Home, their uptime over
// 30 days (`state.siteHistory`'s outages and any under way, over every site's
// 30 days), those outages, and the average answer of the last check.
export function siteSummary(sites, recs, now = Date.now(), history = []) {
  if (!sites.length) return null;
  const views = sites.map((s) => siteView(s, recs && recs[s.id], now));
  const down = views.filter((v) => v.state === "down"), slow = views.filter((v) => v.state === "slow");
  const worst = down[0] || slow[0] || null;
  const ids = new Set(sites.map((s) => s.id));
  const MONTH = 30 * 24 * HOUR;
  const past = (Array.isArray(history) ? history : []).filter((h) => h && ids.has(h.id) && now - h.at < MONTH);
  const downMs = past.reduce((a, h) => a + Math.min(h.ms, MONTH), 0) + down.reduce((a, v) => a + (v.since ? Math.min(now - v.since, MONTH) : 0), 0);   // 30 days at most, never below 0%
  const answered = views.filter((v) => v.ms != null);
  return { total: views.length, up: views.filter((v) => v.state === "up").length, down: down.length, slow: slow.length,
    worst: worst ? { id: worst.id, name: worst.name, state: worst.state, since: worst.since } : null,
    pct: Math.round((100 - (downMs / (views.length * MONTH)) * 100) * 100) / 100,
    outages: past.length + down.length,
    avgMs: answered.length ? Math.round(answered.reduce((a, v) => a + v.ms, 0) / answered.length) : null };
}

/* ------------------------------------------------------------- the demo */

// Five made-up ones (the demo's, for App Review), answering with made-up
// times; "Demo: take a site down" (POST /api/v1/demo/site) makes Blog miss its
// checks for 60 seconds, so the real pipeline sends its down alert, and the
// next minute's check brings it back. `c.demoSite`: when it was asked.
export const DEMO_DOWN_MS = MIN;
// Page must say (watcher 1.3.36): the Status page's words, and whether its made-up page leaves them out. Left out, it is
// the demo's one site down for good: Health's verdict reads "Status page is down" instead of All good, its a16 and outage
// card stay up on every phone on the demo, and "Demo: take a site down" is no longer the one site down. So it says them
// (false) by default; true makes it the site down for its words, as the app's own demo data does (`-PingalingSites says`).
export const DEMO_SAYS = "All systems normal";
export const DEMO_SAYS_MISS = false;
export const DEMO_SITES = [
  { id: "sDemoShop", name: "Shop", kind: "web", url: "https://shop.example.com/", made: 0 },
  { id: "sDemoBlog", name: "Blog", kind: "web", url: "https://blog.example.com/", made: 0 },
  // 1.3.7: the Status page is strict and watched for Site DNS changed: it sits on its own server.
  // Page must say (watcher 1.3.36): it must say "All systems normal" (DEMO_SAYS_MISS below: whether it does).
  { id: "sDemoStat", name: "Status page", kind: "web", url: "https://status.example.com/", made: 0, strict: true, dns: true, says: DEMO_SAYS },
  { id: "sDemoApi1", name: "Booking API", kind: "web", url: "https://api.example.com/", made: 0 },
  { id: "sDemoGame", name: "Game server", kind: "port", host: "203.0.113.5", port: 25565, made: 0 },
];
export function demoResults(now = Date.now(), c = {}, { saysMiss = DEMO_SAYS_MISS } = {}) {
  const asked = Number.isFinite(c.demoSite) ? c.demoSite : null;
  const blogDown = asked != null && now >= asked && now - asked < DEMO_DOWN_MS;
  const wobble = (base) => Math.round(base * (0.9 + ((now / 300000) % 7) / 30));
  return [
    { ok: true, ms: wobble(212), code: 200, why: "" },
    blogDown ? { ok: false, ms: TIMEOUT_MS, code: 0, why: "no answer in 10 s" } : { ok: true, ms: wobble(340), code: 200, why: "" },
    // The Status page answers 200 quickly, with its words (or, DEMO_SAYS_MISS, without them).
    saysMiss ? { ok: false, ms: wobble(96), code: 200, why: saysWhy(DEMO_SAYS) } : { ok: true, ms: wobble(96), code: 200, why: "" },
    { ok: true, ms: wobble(480), code: 200, why: "" },
    { ok: true, ms: wobble(38), code: 0, why: "" },
  ];
}

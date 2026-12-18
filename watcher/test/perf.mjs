// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The watcher's cost, measured:
// CPU time per cron tick and per common request, KV reads and writes per
// tick and per day, and the bundle's size by module.
//   node watcher/test/perf.mjs                 this tree's src/
//   node watcher/test/perf.mjs --src <dir>     another tree's (a `git archive` of next, say)
//   node watcher/test/perf.mjs --json <file>   the numbers as JSON too
//   node watcher/test/perf.mjs --no-bundle     skip the bundle's size (no esbuild needed)
// Two simulated days, each against a fake KV that counts every read and
// write by key and a fake network that answers at once (so time measured is
// the Worker's own CPU, the way Cloudflare counts it, not waiting):
// Each is measured on its eighth day, after a week that fills the trends.
// - calm: a headscale server with 6 devices, the helper reporting every
//   minute, the app opened 6 times (state, devices), the page twice.
// - busy: 30 devices (four flip on and off through the day), the helper every
//   minute, 20 sites (one down for an hour), 10 check-ins (six
//   hourly, four daily, one reporting a failure), the app opened 40 times
//   (state, devices, sites, check-ins), the page 5 times.
// Node's V8 is Cloudflare's, but not its machine: the CPU figures are for
// comparing before and after, and for where the budget stands, not to the
// tenth of a millisecond. KV and fetch counts are exact.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const W = path.join(here, "..");
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const srcDir = path.resolve(opt("--src") || path.join(W, "src"));
const jsonOut = opt("--json");
const quiet = argv.includes("--quiet");
const WARM_DAYS = Number(opt("--warm-days") || 7);

// --cold <kind>: one call of that kind in this fresh process (spawned by the
// run itself, below), against the busy day's KV as it ended.
const coldKind = opt("--cold");
const tmp = coldKind ? path.dirname(opt("--src-tmp")) : fs.mkdtempSync(path.join(os.tmpdir(), "pingaling-perf-"));
if (!coldKind) {
  fs.writeFileSync(path.join(tmp, "package.json"), '{"type":"module"}');
  fs.cpSync(srcDir, path.join(tmp, "src"), { recursive: true });
  process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
}
const SRC = path.join(tmp, "src");

if (!crypto.subtle.timingSafeEqual) {
  crypto.subtle.timingSafeEqual = (a, b) => {
    const x = new Uint8Array(a), y = new Uint8Array(b);
    if (x.length !== y.length) return false;
    let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
    return d === 0;
  };
}
console.error = () => {};
console.warn = () => {};
console.log = () => {};

// ------------------------------------------------------------ counting KV
// Values stored as the strings Cloudflare's KV keeps; a "json" read parses
// them, as the runtime does inside the Worker (that parse is the Worker's CPU).
export class CountingKV {
  constructor() { this.m = new Map(); this.reads = []; this.writes = []; this.bytesRead = 0; this.bytesWritten = 0; }
  async get(k, type) {
    this.reads.push(k);
    if (!this.m.has(k)) return null;
    const v = this.m.get(k);
    this.bytesRead += v.length;
    if (type === "json") return JSON.parse(v);
    if (type === "arrayBuffer") return new TextEncoder().encode(v).buffer;
    return v;
  }
  async put(k, v) { v = typeof v === "string" ? v : new TextDecoder().decode(v); this.m.set(k, v); this.writes.push(k); this.bytesWritten += v.length; }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = "" } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; }
  mark() { return { r: this.reads.length, w: this.writes.length }; }
  since(m) { return { reads: this.reads.slice(m.r), writes: this.writes.slice(m.w) }; }
}

// caches.default as the edge cache behaves for these keys: max-age.
function fakeCaches() {
  const m = new Map();
  return { default: {
    async match(rq) { const e = m.get(typeof rq === "string" ? rq : rq.url); return e && e.until > Date.now() ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(rq, res) { const age = Number((/max-age=(\d+)/.exec(res.headers.get("cache-control") || "") || [])[1] || 0); m.set(typeof rq === "string" ? rq : rq.url, { body: await res.text(), headers: [...res.headers], until: Date.now() + age * 1000 }); },
    async delete(rq) { return m.delete(typeof rq === "string" ? rq : rq.url); },
  } };
}
globalThis.caches = fakeCaches();

// ------------------------------------------------------------ fake network
const HOST = "https://hs.example.net";
const ORIGIN = "https://pingaling.example.workers.dev";
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
let fetches = 0;
let net = () => undefined;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  fetches++;
  const r = await net(url, init);
  if (r !== undefined) return r;
  throw new Error("unexpected fetch " + url);
};

const NAMES = ["macbook-pro", "iphone", "nas-garage", "dns-pi", "office-exit", "ipad"];
const PLACES = [[41.75, -116.15, "Cable ISP", "Ashby Glen"], [41.88, -115.63, "Mobile ISP", "Quillport"], [33.75, -112.39, "Fiber ISP", "Larkspire"], [36.16, -114.78, "Metro ISP", "Cindervale"]];
// `count` devices: the six demo names first, then device-7…; exits are
// nas-garage and office-exit; ipad is off; `flips` of them go off and on.
function devices(count, flips) {
  return Array.from({ length: count }, (_, i) => {
    const id = String(i + 1);
    const name = NAMES[i] || `device-${i + 1}`;
    return { id, name, exit: id === "3" || id === "5", off: id === "6", flip: i >= 6 && i < 6 + flips, place: PLACES[i % PLACES.length] };
  });
}
const onlineAt = (d, m) => !d.off && !(d.flip && Math.floor(m / (90 + Number(d.id) * 7)) % 4 === 3);
const hsNodes = (devs, m, T) => devs.map((d) => ({ id: d.id, name: d.name, givenName: d.name, online: onlineAt(d, m), user: { name: "alex" },
  ipAddresses: [`100.64.0.${d.id}`], lastSeen: iso(T), expiry: "0001-01-01T00:00:00Z",
  ...(d.exit ? { approvedRoutes: ["0.0.0.0/0", "::/0"], availableRoutes: ["0.0.0.0/0", "::/0"], subnetRoutes: ["0.0.0.0/0", "::/0"] } : {}) }));
const helperReport = (devs, m) => ({
  nodes: devs.map((d, i) => {
    const on = onlineAt(d, m);
    return { id: d.id, name: d.name, online: on, user: "alex", net: { org: d.place[2], city: d.place[3], asn: 7922, lat: d.place[0], lon: d.place[1] },
      ...(on ? { ping: { ms: 10 + ((m + i) % 7), via: "direct" } } : {}), ...(d.exit ? { exit: true } : {}) };
  }),
  versions: { headscale: "0.29.5" },
  self: "3",
  health: { up: 864000 + m * 60, load: [0.2, 0.3, 0.3], cpus: 4, memTotal: 8e9, memAvail: 4e9 + (m % 13) * 1e6, disk: 4e10, diskTotal: 1e11,
    services: { headscale: "active" }, reboot: false },
});
const ACCESS = (T) => ({
  apikey: { apiKeys: [{ id: "1", prefix: "hskey-api-AbCdEfGhIjKl-***", expiration: iso(T + 400 * DAY), createdAt: iso(T - 30 * DAY) }] },
  user: { users: [{ id: "1", name: "alex", createdAt: iso(T - 300 * DAY) }] },
  preauthkey: { preAuthKeys: [] },
  policy: { policy: '{"acls":[{"action":"accept","src":["*"],"dst":["*:*"]}]}', updatedAt: iso(T - 9 * DAY) },
});

// ------------------------------------------------------------- the worker
const t00 = performance.now();
const worker = (await import(path.join(SRC, "main.js"))).default;
const importMs = performance.now() - t00;
const { seal, sha256Hex } = await import(path.join(SRC, "auth.js"));
const { digestOf } = await import(path.join(SRC, "checkins.js"));
const SESSION_SECRET = "s".repeat(32), KEY_ENC_SECRET = "k".repeat(32);
const WATCHER_KEY = "perf-key-" + "x".repeat(32);
const TOKEN = "ab".repeat(32);
const realNow = Date.now;
const ctx = { waitUntil() {} };

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
async function cookie(env) {
  const keyBytes = new TextEncoder().encode("hskey-api-AbCdEfGhIjKl-secret");
  const ck = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.KEY_ENC_SECRET)), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, ck, keyBytes));
  const body = b64url(new TextEncoder().encode(JSON.stringify({ u: "someone", p: "AbCdEfGhIjKl", d: false, k: b64url(new Uint8Array([...iv, ...ct])), exp: Date.now() + 864e5 })));
  const sk = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = b64url(new Uint8Array(await crypto.subtle.sign("HMAC", sk, new TextEncoder().encode(body))));
  return `pl_session=${body}.${sig}`;
}
const UA_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Pingaling/1.1 PingalingBridge/1";
function request(p, { method = "GET", body, key, cookie: ck, ua, bearer } = {}) {
  const headers = { "cf-connecting-ip": "2001:db8::7" };
  if (key) { headers.authorization = `Bearer ${WATCHER_KEY}`; headers["pingaling-device"] = "D0123456789abcdef0123456789abcdef"; headers["pingaling-knows"] = "sites,checkins"; }
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (ck) headers.cookie = ck;
  if (ua) headers["user-agent"] = ua;
  if (method !== "GET") headers.origin = ORIGIN;
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = new Request(ORIGIN + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  Object.defineProperty(r, "cf", { value: { asOrganization: "Cable ISP", asn: 7922, city: "Ashby Glen", region: "California", regionCode: "CA", country: "US", colo: "SJC", latitude: "41.75", longitude: "-116.15" } });
  return r;
}

// One measured call: its time, and what it read and wrote.
function recorder() {
  const by = {};
  return {
    by,
    async run(kind, kv, fn) {
      const m = kv.mark(), f = fetches;
      const t0 = performance.now();
      const out = await fn();
      const ms = performance.now() - t0;
      // The answer's body is the client's to read: Cloudflare streams it out
      // past the Worker's CPU time, so it's read after the clock stops.
      if (out instanceof Response) await out.arrayBuffer();
      const { reads, writes } = kv.since(m);
      (by[kind] ||= []).push({ ms, reads: reads.length, writes: writes.length, readKeys: reads, writeKeys: writes, fetches: fetches - f });
      return out;
    },
  };
}
const pct = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor((v.length - 1) * p))] : 0; };
const r2 = (x) => Math.round(x * 100) / 100;
const countBy = (keys) => { const o = {}; for (const k of keys) { const g = k.startsWith("beat:") ? "beat:*" : k; o[g] = (o[g] || 0) + 1; } return o; };
function summary(rows) {
  const ms = rows.map((r) => r.ms);
  return {
    n: rows.length,
    cpuMs: { first: r2(ms[0]), median: r2(pct(ms, 0.5)), p90: r2(pct(ms, 0.9)), max: r2(Math.max(...ms)) },
    readsEach: r2(rows.reduce((a, r) => a + r.reads, 0) / rows.length),
    writesEach: r2(rows.reduce((a, r) => a + r.writes, 0) / rows.length),
    reads: rows.reduce((a, r) => a + r.reads, 0),
    writes: rows.reduce((a, r) => a + r.writes, 0),
    readKeys: countBy(rows.flatMap((r) => r.readKeys)),
    writeKeys: countBy(rows.flatMap((r) => r.writeKeys)),
    maxFetches: Math.max(...rows.map((r) => r.fetches)),
  };
}

// The day's network: the server and its API, the sites (site-3 down 9:00-10:00
// of each day), the release feed and RDAP.
let clock = 0;
const dayNet = (D, devs) => async (url) => {
  if (url.startsWith(HOST + "/")) {
    const p = new URL(url).pathname;
    if (p === "/api/v1/node") return Response.json({ nodes: hsNodes(devs, Math.floor((clock - D) / MIN) % 1440, clock) });
    for (const [k, body] of Object.entries(ACCESS(D))) if (p === `/api/v1/${k}`) return Response.json(body);
    if (p === "/version") return Response.json({ version: "v0.29.5" });
    if (p === "/admin") return new Response(null, { status: 302 });
    return new Response("ok");
  }
  const sm = /^https:\/\/site-(\d+)\.example\.com\//.exec(url);
  if (sm) {
    const h = ((clock - D) % DAY) / HOUR;
    if (sm[1] === "3" && h >= 9 && h < 10) return new Response("down", { status: 503 });
    return new Response("ok");
  }
  if (url === "https://github.com/juanfont/headscale/releases.atom") return new Response(`<feed><entry><link href="https://github.com/juanfont/headscale/releases/tag/v0.29.5"/></entry></feed>`);
  if (url.startsWith("https://rdap.")) return Response.json({ events: [{ eventAction: "expiration", eventDate: iso(D + 300 * DAY) }] });
  return undefined;
};

// ------------------------------------------------------------- one day
async function day({ name, count, flips, sites: nSites, checkins: nLinks, appOpens, pages }) {
  const D = Date.UTC(2026, 10, 2, 0, 0);
  const kv = new CountingKV();
  const env = { STATE: kv, SESSION_SECRET, KEY_ENC_SECRET, WATCHER_KEY, PLATFORM: { tcpOpen: async () => {} } };
  const devs = devices(count, flips);
  // The sites: web ones but two ports; site-3 down 9:00-10:00 (dayNet).
  const sites = Array.from({ length: nSites }, (_, i) => (i >= nSites - 2
    ? { id: `sPort${String(i).padStart(4, "0")}`, name: `Game ${i}`, kind: "port", host: `203.0.113.${i + 1}`, port: 25565, made: D - 30 * DAY }
    : { id: `sSite${String(i).padStart(4, "0")}`, name: `Site ${i}`, kind: "web", url: `https://site-${i}.example.com/`, made: D - 30 * DAY }));
  // The check-ins: six hourly, four daily; link 2 reports a failure at 4:04 AM.
  const secrets = Array.from({ length: nLinks }, (_, i) => `Secret${String(i).padStart(2, "0")}${"x".repeat(16)}`);
  const links = await Promise.all(secrets.map(async (s, i) => ({ id: `cLink${String(i).padStart(4, "0")}`, name: `Job ${i}`, d: await digestOf(s), made: D - 30 * DAY })));
  const callsAt = (i) => (i < 6 ? Array.from({ length: 24 }, (_, h) => h * 60 + 2 + i) : [3 * 60 + i]);
  clock = D;
  Date.now = () => clock;
  net = dayNet(D, devs);
  // A watcher installed yesterday, its helper enrolled, its key's prefix known.
  await kv.put("config", JSON.stringify({ v: 1, kind: "headscale", host: HOST, name: "homelab", tz: "America/Chicago", pageOrigin: ORIGIN,
    ...(nSites ? { sites } : {}), ...(nLinks ? { checkins: links } : {}) }));
  await kv.put("source", JSON.stringify({ v: 1, kind: "headscale", keyPrefix: "AbCdEfGhIjKl", epSalt: "0123456789abcdef0123456789abcdef",
    hsKey: await seal(env, "hskey-api-AbCdEfGhIjKl-secretsecretsecret", "hs-key"), helper: { tokenHash: await sha256Hex(TOKEN), at: D - DAY, hostname: "homelab" } }));
  await kv.put("state", JSON.stringify({ lastDailyDay: new Date(D - DAY).toISOString().slice(0, 10) }));
  // The app's opens through the day, and the page's loads.
  const opens = new Set(Array.from({ length: appOpens }, (_, i) => Math.floor(7 * 60 + (i * 15 * 60) / appOpens) + 1));
  const pageAt = new Set(Array.from({ length: pages }, (_, i) => Math.floor(8 * 60 + (i * 13 * 60) / Math.max(1, pages)) + 2));
  const rec = recorder();
  // A week of warm-up before the measured day: the 168-hour trend, the
  // sites' 24 hours and the check-ins' learned gaps are full, as on a
  // watcher that has run a while (--warm-days N).
  for (let wd = 0; wd <= WARM_DAYS; wd++) {
    const measured = wd === WARM_DAYS;
    const base = D + wd * DAY;
    kv.reads.length = kv.writes.length = 0;
    kv.bytesRead = kv.bytesWritten = 0;
    const r = measured ? rec : recorder();
    for (let m = 0; m < 1440; m++) {
      clock = base + m * MIN + 20e3;
      await r.run("helper report", kv, () => worker.fetch(request("/helper/report", { method: "POST", bearer: TOKEN, body: helperReport(devs, m) }), env, ctx));
      for (let i = 0; i < nLinks; i++) {
        if (!callsAt(i).includes(m)) continue;
        clock = base + m * MIN + 25e3;
        await r.run("check-in call", kv, () => worker.fetch(request(`/c/${secrets[i]}${i === 2 && m === 4 * 60 + 2 + 2 ? "/fail" : ""}`, { method: "POST" }), env, ctx));
      }
      if (m % 5 === 3) {
        clock = base + m * MIN;
        await r.run(m === 6 * 60 + 3 ? "tick (daily run)" : "tick", kv, () => worker.scheduled({ cron: "3-59/5 * * * *", scheduledTime: clock }, env, ctx));
      }
      clock = base + m * MIN + 40e3;
      if (opens.has(m)) {
        for (const p of ["/api/v1/state", "/api/v1/devices", ...(nSites ? ["/api/v1/sites"] : []), ...(nLinks ? ["/api/v1/checkins"] : [])]) {
          await r.run(p, kv, async () => { const res = await worker.fetch(request(p, { key: true }), env, ctx); if (res.status !== 200) throw new Error(`${p} ${res.status}`); return res; });
        }
      }
      if (pageAt.has(m)) {
        const ck = await cookie(env);
        await r.run("page /", kv, async () => { const res = await worker.fetch(request("/", { cookie: ck, ua: UA_APP }), env, ctx); if (res.status !== 200) throw new Error(`page ${res.status}`); return res; });
        await r.run("page /devices", kv, () => worker.fetch(request("/devices", { cookie: ck, ua: UA_APP }), env, ctx));
      }
    }
  }
  Date.now = realNow;
  const out = { name, devices: count, sites: nSites, checkins: nLinks, kinds: {} };
  for (const [k, rows] of Object.entries(rec.by)) out.kinds[k] = summary(rows);
  out.day = { reads: kv.reads.length, writes: kv.writes.length, readKeys: countBy(kv.reads), writeKeys: countBy(kv.writes),
    kbRead: Math.round(kv.bytesRead / 1024), kbWritten: Math.round(kv.bytesWritten / 1024) };
  out.docs = Object.fromEntries([...kv.m].map(([k, v]) => [k, v.length]).sort((a, b) => b[1] - a[1]).slice(0, 8));
  // The KV as the day ended, for the cold calls (coldCalls).
  out.snapshot = { D, count, flips, end: D + (WARM_DAYS + 1) * DAY, kv: Object.fromEntries(kv.m), secret: secrets[0] || null, kinds: Object.keys(rec.by) };
  return out;
}

// One call of `kind` in a fresh isolate (here, a fresh process): what a
// Worker that hasn't run for a while pays, its code compiled on first use.
// Cloudflare starts a new isolate for a quiet Worker often, so for a watcher
// with little traffic most ticks and requests are like this.
// Node loads its own fetch classes, WebCrypto and ICU's time-zone and
// collation data on first use, which a Worker's runtime has ready (ICU's data
// is the process's, shared by every isolate in it): used once here, on other
// zones and words, so only the watcher's own first-run cost is counted.
async function warmPlatform() {
  new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", hour: "numeric", minute: "2-digit", month: "short" }).formatToParts(0);
  new Intl.Collator("de", { numeric: true }).compare("a1", "a2");
  const rq = new Request("https://warm.example/a?b=1", { method: "POST", headers: { a: "b", "content-type": "application/json" }, body: "{}" });
  await rq.text();
  await Response.json({ a: 1 }).json();
  new Response("x", { headers: { a: "b" } }).headers.get("a");
  new URL("https://warm.example/y").searchParams.get("a");
  const hk = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  await crypto.subtle.sign("HMAC", hk, new Uint8Array(1));
  await crypto.subtle.digest("SHA-256", new Uint8Array(1));
  const ak = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-GCM", false, ["encrypt", "decrypt"]);
  const iv = new Uint8Array(12);
  await crypto.subtle.decrypt({ name: "AES-GCM", iv }, ak, await crypto.subtle.encrypt({ name: "AES-GCM", iv }, ak, new Uint8Array(4)));
  AbortSignal.timeout(1000);
  new TextDecoder().decode(new TextEncoder().encode("x"));
}
async function coldOne(kind, snap) {
  await warmPlatform();
  const kv = new CountingKV();
  for (const [k, v] of Object.entries(snap.kv)) kv.m.set(k, v);
  const env = { STATE: kv, SESSION_SECRET, KEY_ENC_SECRET, WATCHER_KEY, PLATFORM: { tcpOpen: async () => {} } };
  const devs = devices(snap.count, snap.flips);
  net = dayNet(snap.D, devs);
  clock = snap.end + 3 * MIN;
  Date.now = () => clock;
  const ck = kind.startsWith("page") ? await cookie(env) : null;
  const call = {
    tick: () => worker.scheduled({ cron: "3-59/5 * * * *", scheduledTime: clock }, env, ctx),
    "helper report": () => worker.fetch(request("/helper/report", { method: "POST", bearer: TOKEN, body: helperReport(devs, 3) }), env, ctx),
    "check-in call": () => worker.fetch(request(`/c/${snap.secret}`, { method: "POST" }), env, ctx),
    "page /": () => worker.fetch(request("/", { cookie: ck, ua: UA_APP }), env, ctx),
    "page /devices": () => worker.fetch(request("/devices", { cookie: ck, ua: UA_APP }), env, ctx),
  }[kind] || (() => worker.fetch(request(kind, { key: true }), env, ctx));
  const m = kv.mark();
  const t0 = performance.now();
  const res = await call();
  const ms = performance.now() - t0;
  if (res instanceof Response) await res.arrayBuffer();
  const { reads, writes } = kv.since(m);
  return { ms, importMs, reads: reads.length, writes: writes.length };
}
const COLD_RUNS = 5;
function coldCalls(snap) {
  const file = path.join(tmp, "snapshot.json");
  fs.writeFileSync(file, JSON.stringify(snap));
  if (opt("--snapshot-out")) fs.copyFileSync(file, opt("--snapshot-out"));
  const out = {};
  for (const kind of [...new Set(snap.kinds.map((k) => (k.startsWith("tick") ? "tick" : k)))]) {
    const runs = [];
    for (let i = 0; i < COLD_RUNS; i++) {
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--cold", kind, "--src-tmp", SRC, "--snapshot", file], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(`cold ${kind}: ${r.stderr || r.stdout}`);
      runs.push(JSON.parse(r.stdout.trim().split("\n").pop()));
    }
    out[kind] = { cpuMs: r2(pct(runs.map((x) => x.ms), 0.5)), importMs: r2(pct(runs.map((x) => x.importMs), 0.5)), reads: runs[0].reads, writes: runs[0].writes };
  }
  return out;
}
if (coldKind) {
  const snap = JSON.parse(fs.readFileSync(opt("--snapshot"), "utf8"));
  // --loop N: the same call N times over, warm (for a profiler); the time of each after the first.
  const n = Number(opt("--loop") || 1);
  const first = await coldOne(coldKind, snap);
  const rest = [];
  for (let i = 1; i < n; i++) rest.push((await coldOne(coldKind, snap)).ms);
  process.stdout.write(JSON.stringify({ ...first, warmMedian: rest.length ? r2(pct(rest, 0.5)) : null }) + "\n");
  process.exit(0);
}

// ------------------------------------------------------------ the bundle
function bundleSizes() {
  const req = createRequire(import.meta.url);
  let esbuild = null;
  for (const p of [null, "/usr/local/lib/node_modules/wrangler/node_modules/esbuild", path.join(path.dirname(spawnSync("which", ["wrangler"], { encoding: "utf8" }).stdout.trim() || "/"), "..", "lib", "node_modules", "wrangler", "node_modules", "esbuild")]) {
    try { esbuild = req(p || "esbuild"); break; } catch { /* next */ }
  }
  if (!esbuild) return null;
  const r = esbuild.buildSync({ entryPoints: [path.join(SRC, "main.js")], bundle: true, minify: true, format: "esm", write: false, metafile: true,
    platform: "neutral", target: "es2022", external: ["cloudflare:*", "node:*"], outfile: path.join(tmp, "out.js") });
  const out = Object.values(r.metafile.outputs)[0];
  const code = r.outputFiles[0].contents;
  const mods = Object.entries(out.inputs).map(([f, v]) => [f.replace(/^.*\/src\//, "src/"), v.bytesInOutput]).sort((a, b) => b[1] - a[1]);
  return { bytes: code.length, gzip: zlib.gzipSync(code, { level: 9 }).length, modules: Object.fromEntries(mods) };
}
// The page's own weight: what a browser and the app's web view download.
async function pageWeight() {
  const kv = new CountingKV();
  const env = { STATE: kv, SESSION_SECRET, KEY_ENC_SECRET, DEMO: "1" };
  const T = Date.UTC(2026, 10, 2, 15, 3);
  Date.now = () => T;
  await worker.scheduled({ cron: "3-59/5 * * * *", scheduledTime: T }, env, ctx);
  const res = await worker.fetch(request("/", { cookie: await cookie(env), ua: UA_APP }), env, ctx);
  const page = await res.text();
  Date.now = realNow;
  const scripts = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].reduce((a, m) => a + m[1].length, 0);
  const styles = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].reduce((a, m) => a + m[1].length, 0);
  return { bytes: Buffer.byteLength(page), gzip: zlib.gzipSync(page, { level: 9 }).length, scriptBytes: scripts, styleBytes: styles };
}

const result = { src: srcDir, at: new Date().toISOString(), node: process.version };
// --only busy (or calm): that day alone, nothing else (for a profiler).
const only = opt("--only");
result.days = [];
if (!only || only === "calm") result.days.push(await day({ name: "calm", count: 6, flips: 0, sites: 0, checkins: 0, appOpens: 6, pages: 2 }));
if (!only || only === "busy") result.days.push(await day({ name: "busy", count: 30, flips: 4, sites: 20, checkins: 10, appOpens: 40, pages: 5 }));
if (only) { for (const d of result.days) delete d.snapshot; console.log = (...a) => process.stdout.write(a.join(" ") + "\n"); console.log(JSON.stringify(result.days.map((d) => d.kinds), null, 1).slice(0, 0)); process.exit(0); }
result.cold = coldCalls(result.days[1].snapshot);
for (const d of result.days) delete d.snapshot;
result.page = await pageWeight();
if (!argv.includes("--no-bundle")) result.bundle = bundleSizes();

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(result, null, 2) + "\n");
if (!quiet) {
  for (const d of result.days) {
    process.stdout.write(`\n== ${d.name} day: ${d.devices} devices, ${d.sites} sites, ${d.checkins} check-ins\n`);
    process.stdout.write(`KV a day: ${d.day.reads} reads ${JSON.stringify(d.day.readKeys)}\n          ${d.day.writes} writes ${JSON.stringify(d.day.writeKeys)}\n          ${d.day.kbRead} KB read, ${d.day.kbWritten} KB written\n`);
    process.stdout.write(`largest docs: ${JSON.stringify(d.docs)}\n`);
    for (const [k, s] of Object.entries(d.kinds)) {
      process.stdout.write(`${k.padEnd(18)} n=${String(s.n).padStart(4)}  cpu ms first ${String(s.cpuMs.first).padStart(6)} median ${String(s.cpuMs.median).padStart(5)} p90 ${String(s.cpuMs.p90).padStart(5)} max ${String(s.cpuMs.max).padStart(6)}  reads ${s.readsEach} writes ${s.writesEach}  ${JSON.stringify(s.readKeys)}\n`);
    }
  }
  process.stdout.write(`\n== cold (a fresh isolate, the busy day's KV; median of ${COLD_RUNS}): its modules load in ${Object.values(result.cold)[0].importMs} ms\n`);
  for (const [k, c] of Object.entries(result.cold)) process.stdout.write(`${k.padEnd(18)} cpu ms ${String(c.cpuMs).padStart(6)}  reads ${c.reads} writes ${c.writes}\n`);
  process.stdout.write(`\npage: ${result.page.bytes} bytes (${result.page.gzip} gzipped), inline scripts ${result.page.scriptBytes}, styles ${result.page.styleBytes}\n`);
  if (result.bundle) {
    process.stdout.write(`bundle (esbuild, minified): ${result.bundle.bytes} bytes, ${result.bundle.gzip} gzipped\n`);
    for (const [f, b] of Object.entries(result.bundle.modules)) process.stdout.write(`  ${f.padEnd(32)} ${b}\n`);
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The demo source: a made-up tailnet, for App Review and the
// screenshots. kind "demo" (PUT /api/v1/network {"kind":"demo"}, or the deploy
// var DEMO=1 on the demo watcher). It makes no network call at all: the
// checks, the devices, the versions and the history are made up here, with
// the demo data every Pingaling screen uses (server homelab at
// hs.example.net; macbook-pro, iphone, nas-garage and office-exit as exit
// nodes, dns-pi, and ipad offline for two days). Its
// providers are made up too, with documentation ASNs (RFC 5398): no real
// company's name shows in a screenshot or to App Review.
import { demoJob, demoRollbackOf, demoUpdateOf } from "../onetap.js";
import { demoActionJob, DEMO_WK } from "../actions.js";
import { demoNamesNow } from "../hstools.js";

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;

// headscale 14 ms, DERP 15 ms, admin 19 ms (Home). `down`: the outage scene, the
// server and its relay not answering.
export function demoChecks(down = false) {
  return [
    down ? { key: "health", ok: false, detail: "no response in 10s", ms: 10000, label: "headscale /health" } : { key: "health", ok: true, detail: "200", ms: 14, label: "headscale /health" },
    down ? { key: "derp", ok: false, detail: "no response in 10s", ms: 10000, label: "DERP relay" } : { key: "derp", ok: true, detail: "200", ms: 15, label: "DERP relay" },
    { key: "admin", ok: !down, detail: down ? "no response in 10s" : "200", ms: down ? 10000 : 19, label: "admin /admin" },
  ];
}

const place = (org, city, asn, lat, lon) => ({ org, city, asn, lat, lon });
// The demo world: made-up towns at real spots, near
// but never on a big real city, so no screenshot shows anyone's real home
// (the app's own crowd scene adds the towns abroad). A home in Ashby Glen with
// its phone (the Coast Range foothills west of Fresno), an office up north in
// Quillport (Gold Country), and the server down south in Larkspire (the
// Kern River country). They stay in one region well inside the US: Hybrid
// and Map draw their dotted land only there. Made-up providers, as always.
const HOME = place("Cable ISP", "Ashby Glen", 64496, 36.40, -120.40);
const HOME_PHONE = place("Mobile ISP", "Ashby Glen", 64497, 36.37, -120.45);
const OFFICE_DNS = place("Fiber ISP", "Quillport", 64498, 39.53, -120.90);
const OFFICE = place("Metro ISP", "Quillport", 64499, 39.50, -120.95);
// 1.0.23: a busy map, with many connected devices: more
// places across the same three areas, spread a little so the dots don't stack.
// 1.0.24: no product names on the devices (store shots): smart-home, sam-phone, media-box.
const HOME_OFFICE = place("Fiber ISP", "Ashby Glen", 64498, 36.44, -120.30);
const HOME2 = place("Cable ISP", "Ashby Glen", 64496, 36.31, -120.52);
const HOME_PHONE2 = place("Mobile ISP", "Ashby Glen", 64497, 36.48, -120.36);
const OFFICE_HOME = place("Fiber ISP", "Quillport", 64498, 39.42, -120.86);
const OFFICE_HOME2 = place("Cable ISP", "Quillport", 64496, 39.58, -120.81);
const SERVER_CLOUD = place("Cloud Host", "Larkspire", 64500, 35.92, -118.78);
const SERVER_CLOUD2 = place("Cloud Host", "Larkspire", 64500, 35.88, -118.61);
const SERVER_HOME = place("Cable ISP", "Larkspire", 64496, 35.78, -118.63);

// "Demo: start an outage" (POST /api/v1/demo/outage, for App
// Review): from the moment it is asked, the made-up server stops answering
// for 60 seconds, so the real pipeline sends Server down and starts the
// outage card through the real relay, and the first check after brings it
// back with Back online, which ends the card. Once in 10 minutes.
// `c.demoOutage`: when it was asked (the config doc's, cfg).
export const DEMO_DOWN_MS = MIN;
export const DEMO_EVERY_MS = 10 * MIN;
export const demoDownNow = (c, now = Date.now()) => !!c && c.kind === "demo" && Number.isFinite(c.demoOutage) && now >= c.demoOutage && now - c.demoOutage < DEMO_DOWN_MS;

// The demo watcher's cron runs every minute (its own deploy config), so Back
// online comes on the first minute at least 60 s after the tap: 60-120 s,
// the demo's "about 2 minutes". Its other minutes do nothing: only the usual
// five (:03, :08, …) run, so an ordinary demo day writes what any watcher's
// does, unless an outage began in the last three minutes. A minute within
// 30 s of the tap is skipped too: the route ran that check itself, and two
// at once could say Server down twice. A demo on the normal 5-minute cron
// (PUT /api/v1/network {"kind":"demo"}) runs every tick, as before.
export const DEMO_CRON = "* * * * *";
const DEMO_QUIET_MS = 30e3;
// "Demo: miss a check-in" (c.demoBeat, checkins.js) runs its minutes the same way.
// "Demo: stop a container" (c.demoContainer, demoDocker) runs every minute for its 2 stopped minutes and the 3
// after: one of the first finds photos stopped (its route runs no tick, so none is skipped), two later ones running.
// "Demo: a device goes offline" (c.demoDevice, 1.3 a22) runs every minute for its 4 off minutes and 2 after, but
// for the first 30 s: its route ran that tick itself (Device offline at once).
export function demoSkips(c, at) {
  if (!c || c.kind !== "demo") return false;
  const ctr = Number.isFinite(c.demoContainer) ? at - c.demoContainer : -1;
  if (ctr >= 0 && ctr < DEMO_CTR_MS + 3 * MIN) return false;
  const dev = Number.isFinite(c.demoDevice) ? at - c.demoDevice : -1;
  if (dev >= DEMO_QUIET_MS && dev < DEMO_DEV_MS + 2 * MIN) return false;
  // "Demo: network trouble" (1.3.4, c.demoNet) the same: every minute through its 4 minutes and 3 after.
  const net = Number.isFinite(c.demoNet) ? at - c.demoNet : -1;
  if (net >= DEMO_QUIET_MS && net < DEMO_NET_MS + DEMO_NET_AFTER_MS) return false;
  const sinces = [c.demoOutage, c.demoBeat, c.demoSite, c.demoDevice, c.demoNet].filter(Number.isFinite).map((t) => at - t);
  if (sinces.some((s) => Math.abs(s) < DEMO_QUIET_MS)) return true;
  if (new Date(at).getUTCMinutes() % 5 === 3) return false;
  return !sinces.some((s) => s >= 0 && s < DEMO_DOWN_MS + 2 * MIN);
}
// The minute Back online comes, as the route answers it (`backAfter`).
export const demoBackAt = (at) => Math.ceil((at + DEMO_DOWN_MS) / MIN) * MIN;

// "Demo: a device goes offline" (POST /api/v1/demo/device, 1.3 a22, App Review 2.1(a)): dns-pi (the demo's a22
// pick, DEMO_DEV_ID) reads offline for 4 minutes from `c.demoDevice`, then online again from then on. The demo's
// a22 skips its delay and its 5 steady minutes (index.js judgeDevices), so Device offline goes at once (the route
// runs a check) and Back online on the first minute it reads online again (`backAfter`, demoDevBackAt).
export const DEMO_DEV_ID = "4";
export const DEMO_DEV_MS = 4 * MIN;
export const demoDevBackAt = (at) => Math.ceil((at + DEMO_DEV_MS) / MIN) * MIN;

// Where the made-up server is, as GET /api/v1/network says it on the demo
// until a place is picked: Settings › headscale › Server location shows "Automatic · Larkspire".
export const DEMO_SERVER_PLACE = { city: "Larkspire", region: "California", country: "US", lat: 35.85, lon: -118.70, source: "phone", org: "Metro ISP" };

// The made-up server's containers (1.3, a20), as a 1.3 helper would report them (docker.js dockerReport's shape),
// with `demo` so the list shows only while it's asked for (dockerView). Fictional names. All running, two stopped
// on purpose; "Demo: stop a container" (POST /api/v1/demo/container, App Review 2.1) stops photos with exit code 1
// for 2 minutes from `c.demoContainer`, so a20's Container stopped goes through the real relay (with the alerts on)
// and Running again follows.
export const DEMO_CTR_MS = 2 * MIN;
const DEMO_CONTAINERS = ["photos", "db", "web", "proxy", "media", "git", "wiki", "notes", "music", "books", "dashboard", "search", "cache", "recipes"];
// Update image: every one from Docker Compose (`im` "c"), but cache, started with docker run, which says why it
// has no Update image.
const DEMO_RUN = "cache";
export function demoDocker(c, now = Date.now()) {
  const asked = c && Number.isFinite(c.demoContainer) ? c.demoContainer : null;
  const stopped = asked != null && now >= asked && now - asked < DEMO_CTR_MS;
  const cs = {};
  for (const n of DEMO_CONTAINERS) cs[n] = { ...(n === "photos" && stopped ? { s: "stopped", x: 1, t: asked } : { s: "running" }), ...(n === DEMO_RUN ? {} : { im: "c" }) };
  cs.backup = { s: "off", im: "c" };
  cs["photo-import"] = { s: "off", im: "c" };
  return { on: true, rt: "docker", n: Object.keys(cs).length, im: true, cs, demo: true };
}

// The node doc (the node model, merge.js), as a source would have written it. `at`: when
// it was "listed", so the outage scene's map says "last known" that time.
// `c`: the config, for "Demo: a device goes offline" (c.demoDevice): dns-pi off its 4 minutes, and online from
// their end after.
export function demoNodes(now = Date.now(), at = now, c = null) {
  const ip = (n) => [`100.64.0.${n}`, `fd7a:115c:a1e0::${n}`];
  const asked = c && c.kind === "demo" && Number.isFinite(c.demoDevice) && now >= c.demoDevice ? c.demoDevice : null;
  const dnsOff = asked != null && now - asked < DEMO_DEV_MS;
  const dns = asked == null ? { online: true, since: now - 12 * DAY } : dnsOff ? { online: false, since: asked, lastSeen: asked } : { online: true, since: asked + DEMO_DEV_MS };
  // Tailscale versions (1.3.7): every device on 1.106.1, the demo's newest (actions.js DEMO_TS), which sets up
  // post-quantum connections, but dns-pi, left on 1.86.2, so the app's "needs Tailscale 1.106 or newer" nudge names one
  // device. The app shows either only with headscale 0.29.8 or later, and the demo's is 0.29.5 (its One-tap Install
  // story, 0.29.5 to 0.29.6), so neither shows on the demo yet.
  const doc = {
    at, nodesAt: at, kind: "demo",
    // Wake: dns-pi carries a made-up wake digest (DEMO_WK), so its Wake shows while it's offline.
    nodes: {
      "1": { online: true, since: now - 3 * DAY, name: "macbook-pro", user: "alex", net: HOME, ips: ip(1), os: "macOS", client: "1.106.1", ping: { ms: 24, via: "direct" }, u: true, h: false },
      "2": { online: true, since: now - 5 * HOUR, name: "iphone", user: "alex", net: HOME_PHONE, ips: ip(2), os: "iOS", client: "1.106.1", x: "5", ping: { ms: 38, via: "direct" }, u: true, h: false },
      "3": { online: true, since: now - 9 * DAY, name: "nas-garage", user: "alex", exit: true, net: HOME, ips: ip(3), os: "linux", client: "1.106.1", ping: { ms: 22, via: "direct" }, u: true, h: false },
      "4": { online: true, since: now - 12 * DAY, name: "dns-pi", user: "alex", net: OFFICE_DNS, ips: ip(4), os: "linux", client: "1.86.2", ping: { ms: 11, via: "direct" }, u: true, h: false, wk: DEMO_WK },
      "5": { online: true, since: now - 6 * DAY, name: "office-exit", user: "alex", exit: true, net: OFFICE, ips: ip(5), os: "linux", client: "1.106.1", ping: { ms: 9, via: "direct", pl: 0 }, u: true, h: false },
      "6": { online: false, since: now - 2 * DAY, name: "ipad", user: "alex", ips: ip(6), os: "iPadOS", client: "1.106.1", lastSeen: now - 2 * DAY },
      "7": { online: true, since: now - 7 * HOUR, name: "living-room-tv", user: "alex", net: HOME, ips: ip(7), os: "tvOS", client: "1.106.1", ping: { ms: 23, via: "direct" }, u: true, h: false },
      "8": { online: true, since: now - 8 * HOUR, name: "smart-home", user: "alex", net: HOME, ips: ip(8), os: "linux", client: "1.106.1", ping: { ms: 22, via: "direct" }, u: true, h: false },
      "9": { online: true, since: now - 9 * HOUR, name: "work-laptop", user: "alex", net: HOME_OFFICE, ips: ip(9), os: "macOS", client: "1.106.1", ping: { ms: 25, via: "direct" }, u: true, h: false },
      "10": { online: true, since: now - 10 * HOUR, name: "sam-phone", user: "alex", net: HOME_PHONE2, ips: ip(10), os: "android", client: "1.106.1", ping: { ms: 61, via: "relay" }, u: true, h: false, d: 999, x: "17" },
      "11": { online: true, since: now - 11 * HOUR, name: "media-box", user: "alex", net: HOME2, ips: ip(11), os: "linux", client: "1.106.1", ping: { ms: 27, via: "direct" }, u: true, h: false },
      "12": { online: true, since: now - 12 * HOUR, name: "office-mac", user: "alex", net: OFFICE, ips: ip(12), os: "macOS", client: "1.106.1", ping: { ms: 10, via: "direct" }, u: true, h: false },
      "13": { online: true, since: now - 13 * HOUR, name: "nas-office", user: "alex", net: OFFICE, ips: ip(13), os: "linux", client: "1.106.1", ping: { ms: 9, via: "direct" }, u: true, h: false },
      "14": { online: true, since: now - 14 * HOUR, name: "dev-laptop", user: "alex", net: OFFICE_HOME, ips: ip(14), os: "windows", client: "1.106.1", ping: { ms: 13, via: "direct" }, u: true, h: false },
      "15": { online: true, since: now - 15 * HOUR, name: "gaming-pc", user: "alex", net: OFFICE_HOME2, ips: ip(15), os: "windows", client: "1.106.1", ping: { ms: 48, via: "relay" }, u: true, h: false, d: 999, x: "5" },
      "16": { online: false, since: now - 4 * DAY, name: "kids-ipad", user: "alex", net: HOME2, ips: ip(16), os: "iPadOS", client: "1.106.1", lastSeen: now - 4 * DAY },
      "17": { online: true, since: now - 17 * HOUR, name: "cloud-vps", user: "alex", net: SERVER_CLOUD, ips: ip(17), os: "linux", client: "1.106.1", ping: { ms: 4, via: "direct" }, u: true, h: false, exit: true },
      "18": { online: true, since: now - 18 * HOUR, name: "backup-box", user: "alex", net: SERVER_CLOUD2, ips: ip(18), os: "linux", client: "1.106.1", ping: { ms: 5, via: "direct" }, u: true, h: false },
      "19": { online: true, since: now - 19 * HOUR, name: "media-mini", user: "alex", net: SERVER_HOME, ips: ip(19), os: "macOS", client: "1.106.1", ping: { ms: 8, via: "direct" }, u: true, h: false },
    },
    versions: { headscale: "0.29.5" },
    server: { lat: 35.85, lon: -118.70, city: "Larkspire", org: "Metro ISP" },
  };
  if (asked != null) {
    const { ping, ...n } = doc.nodes[DEMO_DEV_ID];
    doc.nodes[DEMO_DEV_ID] = { ...n, ...dns, ...(dns.online ? { ping } : {}) };
  }
  // "Demo: network trouble" (1.3.4, c.demoNet, demoTrouble): nas-garage reconnects 6 times, dns-pi drops off while
  // it shares the office network, and office-exit loses 40% of its pings (2 of the helper's 5 probes); 1.3.7, and its
  // round trip goes from its usual 9 ms to DEMO_SLOW_MS (a37, Exit node slow).
  const trouble = demoTrouble(c, now);
  if (trouble === "on") {
    doc.nodes[DEMO_FLAKY_ID] = { ...doc.nodes[DEMO_FLAKY_ID], r: 6 };
    const { ping, ...n } = doc.nodes[DEMO_SUBNET_ID];
    doc.nodes[DEMO_SUBNET_ID] = { ...n, online: false, since: c.demoNet, lastSeen: c.demoNet };
    doc.nodes[DEMO_LOSS_ID] = { ...doc.nodes[DEMO_LOSS_ID], ping: { ...doc.nodes[DEMO_LOSS_ID].ping, pl: 40 } };
    doc.nodes[DEMO_SLOW_ID] = { ...doc.nodes[DEMO_SLOW_ID], ping: { ...doc.nodes[DEMO_SLOW_ID].ping, ms: DEMO_SLOW_MS } };
  } else if (trouble === "after") {
    // Back, unless "Demo: a device goes offline" took it off again since.
    const d = doc.nodes[DEMO_SUBNET_ID];
    if (d.online ? d.since < c.demoNet + DEMO_NET_MS : d.since <= c.demoNet) doc.nodes[DEMO_SUBNET_ID] = { ...d, online: true, since: c.demoNet + DEMO_NET_MS };
  }
  // Wake (App Review 2.1): a made-up wake of dns-pi that finished brings it back online then, whichever demo took
  // it off ("a device goes offline" or "network trouble").
  const woke = demoActionJob(c, now);
  const dp = doc.nodes[DEMO_DEV_ID];
  if (woke && woke.kind === "wake" && woke.state === "done" && woke.to === DEMO_WK && !dp.online && dp.since <= woke.at) {
    doc.nodes[DEMO_DEV_ID] = { ...dp, online: true, since: woke.ended, ping: { ms: 11, via: "direct" } };
  }
  // 1.3.21 (App Review 2.1): dns-pi offers to share the office network, not approved yet (`subp`), so the Devices
  // row's Approve can be tapped; for 10 minutes after its Approve (`c.demoSubnets`) it shares it, then offers again.
  // Network trouble's dns-pi shares it too, while it lasts and its 3 minutes after (its back alert).
  const shared = trouble || (c && c.kind === "demo" && Number.isFinite(c.demoSubnets) && now >= c.demoSubnets && now - c.demoSubnets < DEMO_SUBNET_MS);
  doc.nodes[DEMO_SUBNET_ID] = { ...doc.nodes[DEMO_SUBNET_ID], ...(shared ? { subnets: [...DEMO_SUBNETS] } : { subp: [...DEMO_SUBNETS] }) };
  // 1.3.8 (App Review 2.1): Rename on the server keeps a made-up device's new name for an hour (`c.demoNames`).
  for (const [id, name] of Object.entries(demoNamesNow(c, now))) if (doc.nodes[id]) doc.nodes[id] = { ...doc.nodes[id], name };
  return doc;
}
// "Demo: network trouble" (1.3.4, POST /api/v1/demo/network, App Review 2.1): for DEMO_NET_MS from `c.demoNet`
// ("on"), nas-garage (an exit node a9 watches) has reconnected 6 times this hour (`r`), so a24's Flaky device goes;
// dns-pi, sharing 192.168.1.0/24, is off, so a25's Shared network down goes; office-exit's pings lose 40% (`ping.pl`),
// so a26's Packet loss goes once it's on (the demo says each on its first check). Then ("after", 3 minutes) dns-pi
// is back, still sharing it, so Shared network back goes, and its Device offline's Back online if a22 watches it.
export const DEMO_NET_MS = 4 * MIN;
const DEMO_NET_AFTER_MS = 3 * MIN;
export const DEMO_FLAKY_ID = "3";
export const DEMO_LOSS_ID = "5";
// 1.3.7: a37's exit node, and its round trip while the trouble lasts (its usual is 9 ms).
export const DEMO_SLOW_ID = "5";
export const DEMO_SLOW_MS = 85;
// The demo's usual round trips, for a37 (index.js, exitslow.js `demoTyp`): its made-up devices' own, untroubled, so it
// judges a slow reading at once instead of learning an hour first.
export function demoUsual(now = Date.now()) {
  return Object.fromEntries(Object.entries(demoNodes(now, now, null).nodes)
    .filter(([, n]) => n.ping && Number.isFinite(n.ping.ms)).map(([id, n]) => [id, n.ping.ms]));
}
export const demoNetBackAt = (at) => Math.ceil((at + DEMO_NET_MS) / MIN) * MIN;
export function demoTrouble(c, now = Date.now()) {
  if (!c || c.kind !== "demo" || !Number.isFinite(c.demoNet) || now < c.demoNet) return null;
  const t = now - c.demoNet;
  return t < DEMO_NET_MS ? "on" : t < DEMO_NET_MS + DEMO_NET_AFTER_MS ? "after" : null;
}
// The demo's shared network (1.3.21): dns-pi's, and how long its made-up Approve lasts.
export const DEMO_SUBNET_ID = "4";
export const DEMO_SUBNETS = ["192.168.1.0/24"];
export const DEMO_SUBNET_MS = 10 * MIN;

// The made-up server's own health, as its helper would report it (helper
// 1.1.0; vitals.js): up 3 to 33 days (booted on a fixed
// day each month, so the state's reboot memo never moves), 41% of its disk used,
// 2.1 of 3.8 GB free, four OS updates waiting (one a security fix), every
// service running, and last night's backup (03:41 UTC, 412 KB, six devices;
// one a day, so the state's backup memo moves once a day). `down`: the demo's outage ("start an outage"), where
// headscale's own unit has failed, so Server down and Still down say where
// it broke and the Uptime sheet's Services tile says so.
export function demoHealth(now = Date.now(), down = false) {
  const s = Math.floor(now / 1000);
  const boot = Math.floor(s / (30 * 86400)) * 30 * 86400 - 3 * 86400 + 5 * 3600;
  const night = 3 * 3600 + 41 * 60;
  const backup = { at: Math.floor((s - night) / 86400) * 86400 + night, ok: true, bytes: 421888, nodes: 6 };
  // The server checks (1.3.17): automatic security updates and ufw on; of its 14 running containers, wiki's image has a
  // newer build under its tag (looked at 2 hours ago), so that row waits.
  return { boot, disk: 41, memTotal: 3800, memAvail: 2100, updates: 4, security: 1,
    svc: { headscale: down ? "failed" : "active" }, hsLocal: down ? 0 : 200, failed: down ? ["headscale.service"] : [], backup,
    auto: { by: "unattended-upgrades", inst: true, on: true }, fw: { by: "ufw", on: true },
    // SSH (1.3.21): keys only, root with a key only, fail2ban on.
    ssh: { pw: false, root: "keys", guard: "fail2ban" },
    // Helper 1.3.9: only the expected ports on a public address (SSH, the web, headscale's relay and
    // Tailscale's), one program stopped for memory today (the demo's checkTrouble says nothing), the clock in sync.
    ports: { pub: [{ p: 22, t: "tcp" }, { p: 80, t: "tcp" }, { p: 443, t: "tcp" }, { p: 3478, t: "udp" }, { p: 41641, t: "udp" }] },
    oom: { today: 1, last: "thumbnailer" }, clock: { sync: true, ntp: true },
    // Watcher 1.3.31 (helper 1.3.15): a calm 47 °C, and not a Raspberry Pi (no throttling word). No boot id or SSH
    // sign-ins: the demo never says Restarted on its own or SSH sign-in on its own.
    temp: 47,
    images: { at: Math.floor((s - 7200) / 3600) * 3600, n: 14, upd: [{ c: "wiki", i: "ghcr.io/example/wiki:2" }] } };
}
// The made-up helper's last update (helper 1.1.0), so the demo watcher
// shows a finished update: 0.29.4 to 0.29.5 at 3:41 PM
// UTC, the day before (it moves once a day).
export function demoUpdate(now = Date.now()) {
  const s = Math.floor(now / 1000), t = 15 * 3600 + 41 * 60;
  const at = Math.floor((s - t) / 86400) * 86400 + t - 86400;
  const stamp = new Date((at - 15) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return { at, from: "0.29.4", to: "0.29.5", ok: true, detail: "healthy: /health answers, all 6 devices listed", backup: `headscale-0.29.4-${stamp}` };
}

// The demo's node map with its made-up helper health and last update laid
// over (a real helper's, if one reported, stays as it is). `down`: the
// outage scene.
// Its helper takes one-tap Install (helper 1.1.1): "Demo: run
// an update" runs a made-up one by the clock (onetap.js demoJob), and its
// update.json and headscale's version follow it. After it, its helper (1.1.2)
// names the backup a one-tap Roll back puts back (`rollback`), and "Roll back"
// runs a made-up one the same way (onetap.js demoRollbackJob).
export function demoHelped(merged, c, now = Date.now(), down = demoDownNow(c, now)) {
  if (!merged || (merged.health && merged.helperAt)) return merged;
  const job = demoJob(c, now, Object.keys(merged.nodes || {}).length || 19);
  // A rollback runs on the version the update installed until it's done.
  const hs = !job ? null : job.kind === "rollback" ? (job.state === "done" ? job.to : job.from) : job.state === "done" ? job.to : null;
  const versions = hs ? { ...(merged.versions || {}), headscale: hs } : merged.versions;
  const rollback = demoRollbackOf(job);
  return { ...merged, ...(versions ? { versions } : {}), health: demoHealth(now, down), helperAt: now, jobs: true, update: demoUpdateOf(job) || demoUpdate(now),
    ...(rollback ? { rollback } : {}), docker: demoDocker(c, now), diskDays: demoDiskDays(now) };
}

// The made-up disk's last 14 daily readings (1.3.6, the disk-full forecast, vitals.js diskForecast): a steady half a
// point a day up to today's 41%, so Health and Upkeep say it fills in about 120 days (App Review 2.1: Pro's forecast
// shows on the demo). Far from a33's 14 days: the demo never alerts.
export function demoDiskDays(now = Date.now()) {
  const day = Math.floor(now / 864e5);
  return Array.from({ length: 14 }, (_, i) => ({ d: day - 13 + i, p: 41 - Math.floor((13 - i) / 2) }));
}

// The state the page reads, laid over the real one without writing it:
// headscale 0.29.6 out, TLS 52 days, one 6-minute outage 15 days ago.
// `outage`: the outage scene (?demo=outage), down 12 minutes. A demo outage that was
// started (and not yet back) keeps the real one, as the alerts said it;
// one that ended stays in the history beside the made-up one (1.0.8), so
// the Uptime sheet, /api/v1/state's lastOutage and the app's "back online"
// say the outage a reviewer just watched.
export function demoState(state, now = Date.now(), outage = false) {
  return {
    ...state,
    versions: { ...(state.versions || {}), headscale: "0.29.6" },
    history: [...(state.history || []), { kind: "core", at: now - 15 * DAY + 6 * MIN, ms: 6 * MIN, failing: ["health", "derp"], where: "Caddy has failed on homelab." }].sort((a, b) => b.at - a.at),
    certNotAfter: now + 52 * DAY + HOUR,
    certCheckedAt: now - HOUR,
    core: outage ? { ...state.core, down: true, failStreak: 3, since: now - 12 * MIN, firstFailAt: now - 12 * MIN }
      : state.core && state.core.down ? state.core : { ...state.core, down: false, failStreak: 0, since: null },
    admin: { ...state.admin, down: false, failStreak: 0, since: null },
    // The Server sheet's "TLS 52 d · key 2027": the API key's clock as a real read keeps it (state.src.hsKey).
    src: { ...(state.src || {}), notes: { headscale: ["Routes update right away after a node re-registers", "Faster map updates on big tailnets"] }, hsKey: { at: now + 400 * DAY },
      // The Security-fix flag (1.3.7): headscale 0.29.6 and Headplane 0.8.2 fix a security problem, so their updates say
      // so; Tailscale's doesn't, so Upkeep shows both kinds side by side.
      sec: { headscale: [{ v: "0.29.6", ids: [] }], headplane: [{ v: "0.8.2", ids: [] }] } },
  };
}

// The Devices list's rows for the demo's tailnet, as a live read gives them.
export const DEMO_OUTAGE_MS = 12 * MIN;

// The screenshot tailnet (1.0.22, the screenshot watcher, DEMO_TAILNET=1): a
// Tailscale network with no server of its own, as Tailscale's devices API
// answers (`?fields=all`), made up, in the demo world's made-up towns
// (Ashby Glen, Quillport and Larkspire); endpoints are documentation addresses (RFC 5737), placed by
// the screenshot watcher's setup with made-up providers. Store screenshots only.
export function demoTailnetDevices(now = Date.now()) {
  const iso = (t) => new Date(t).toISOString();
  const EXIT = ["0.0.0.0/0", "::/0"];
  const dev = (n, name, os, ver, ep, { on = true, seen = 0, exit = false, update = false, udp = true, region = "Ashby Glen" } = {}) => ({
    nodeId: `nDemoTs${n}CNTRL`, id: String(9000 + n), name: `${name}.tail-demo.ts.net`, hostname: name,
    addresses: [`100.101.0.${n}`, `fd7a:115c:a1e0::${n}`], user: "alex@example.com", os, clientVersion: `${ver}-t0000000-g0000000`,
    updateAvailable: update, lastSeen: iso(now - seen), connectedToControl: on, created: iso(now - (40 + n * 9) * 86400e3),
    expires: iso(now + (120 + n * 11) * 86400e3), keyExpiryDisabled: false, isExternal: false,
    advertisedRoutes: exit ? EXIT : [], enabledRoutes: exit ? EXIT : [],
    clientConnectivity: on ? { endpoints: [`${ep}:41641`], mappingVariesByDestIP: false,
      latency: { [region]: { latencyMs: 12 + n, preferred: true } }, clientSupports: { udp, upnp: false, pmp: false, pcp: false } } : {},
  });
  return [
    dev(1, "macbook-pro", "macOS", "1.88.3", "203.0.113.10"),
    dev(2, "home-nas", "linux", "1.88.3", "203.0.113.10", { exit: true }),
    dev(3, "iphone", "iOS", "1.88.3", "198.51.100.20"),
    dev(4, "office-mini", "macOS", "1.86.2", "203.0.113.40", { update: true, region: "Quillport" }),
    dev(5, "dev-laptop", "windows", "1.88.3", "203.0.113.41", { region: "Quillport" }),
    dev(6, "cloud-vps", "linux", "1.88.3", "192.0.2.50", { exit: true, region: "Larkspire" }),
    dev(7, "ipad", "iPadOS", "1.86.2", "198.51.100.21", { on: false, seen: 2 * 86400e3 }),
    // 1.0.23: a fuller tailnet for the store's map shots.
    dev(8, "living-room-tv", "tvOS", "1.88.3", "203.0.113.10"),
    dev(9, "studio-mac", "macOS", "1.88.3", "203.0.113.11"),
    dev(10, "sam-phone", "android", "1.88.3", "198.51.100.22", { udp: false }),
    dev(11, "nas-office", "linux", "1.88.3", "203.0.113.40", { region: "Quillport" }),
    dev(12, "office-pi", "linux", "1.86.2", "203.0.113.42", { update: true, region: "Quillport" }),
    dev(13, "gaming-pc", "windows", "1.88.3", "203.0.113.43", { region: "Quillport" }),
    dev(14, "k8s-node-1", "linux", "1.88.3", "192.0.2.51", { region: "Larkspire" }),
    dev(15, "k8s-node-2", "linux", "1.88.3", "192.0.2.52", { region: "Larkspire" }),
    dev(16, "server-room-mac", "macOS", "1.88.3", "203.0.113.60", { region: "Larkspire" }),
  ];
}
// Where the screenshot watcher's setup places each endpoint (POST /api/v1/geo), by address.
export const DEMO_TAILNET_PLACES = {
  "203.0.113.10": { city: "Ashby Glen", region: "California", country: "US", org: "Cable ISP", asn: 64496, lat: 36.40, lon: -120.40 },
  "198.51.100.20": { city: "Ashby Glen", region: "California", country: "US", org: "Mobile ISP", asn: 64497, lat: 36.37, lon: -120.45 },
  "198.51.100.21": { city: "Ashby Glen", region: "California", country: "US", org: "Mobile ISP", asn: 64497, lat: 36.37, lon: -120.45 },
  "203.0.113.40": { city: "Quillport", region: "California", country: "US", org: "Metro ISP", asn: 64499, lat: 39.50, lon: -120.95 },
  "203.0.113.41": { city: "Quillport", region: "California", country: "US", org: "Metro ISP", asn: 64499, lat: 39.50, lon: -120.95 },
  "192.0.2.50": { city: "Larkspire", region: "California", country: "US", org: "Cloud Host", asn: 64500, lat: 35.85, lon: -118.70 },
  "203.0.113.11": { city: "Ashby Glen", region: "California", country: "US", org: "Fiber ISP", asn: 64498, lat: 36.44, lon: -120.30 },
  "198.51.100.22": { city: "Ashby Glen", region: "California", country: "US", org: "Mobile ISP", asn: 64497, lat: 36.48, lon: -120.36 },
  "203.0.113.42": { city: "Quillport", region: "California", country: "US", org: "Fiber ISP", asn: 64498, lat: 39.42, lon: -120.86 },
  "203.0.113.43": { city: "Quillport", region: "California", country: "US", org: "Cable ISP", asn: 64496, lat: 39.58, lon: -120.81 },
  "192.0.2.51": { city: "Larkspire", region: "California", country: "US", org: "Cloud Host", asn: 64500, lat: 35.92, lon: -118.78 },
  "192.0.2.52": { city: "Larkspire", region: "California", country: "US", org: "Cloud Host", asn: 64500, lat: 35.88, lon: -118.61 },
  "203.0.113.60": { city: "Larkspire", region: "California", country: "US", org: "Cable ISP", asn: 64496, lat: 35.78, lon: -118.63 },
};

// A made-up NetBird network (DEMO_NETBIRD=1), as NetBird's API
// answers each read the source makes (sources/netbird.js): the demo's devices
// with nas-garage serving an exit-node route by itself and
// office-exit through its group, ipad offline two days, two devices a NetBird
// release behind, and a read-only service user. Documentation addresses (RFC
// 5737, 3849); the domain is made up. Screenshots and tests only.
export const DEMO_NB_LATEST = "0.60.2";
export function demoNetbirdAnswer(path, now = Date.now()) {
  const iso = (t) => new Date(t).toISOString();
  const peer = (n, name, os, ver, conn, { on = true, seen = 0, groups = [] } = {}) => ({
    id: `cvdemo${String(n).padStart(2, "0")}peer00000000`, name, hostname: name, ip: `100.92.0.${n}`,
    connection_ip: conn, connected: on, last_seen: iso(now - seen), os, version: ver, kernel_version: "",
    groups: [{ id: "grp-all", name: "All", peers_count: 6 }, ...groups], user_id: "demo-alex", dns_label: `${name}.homelab.example`,
    login_expiration_enabled: n <= 2 || n === 6, login_expired: false, last_login: iso(now - (20 + n * 7) * 86400e3),
    ssh_enabled: false, ephemeral: false, approval_required: false, created_at: iso(now - (60 + n * 9) * 86400e3),
    city_name: "", country_code: "", geoname_id: 0, ui_version: "", serial_number: "", extra_dns_labels: [], accessible_peers_count: 5,
  });
  switch (path) {
    case "users/current":
      return { id: "demo-svc", email: "", name: "pingaling", role: "auditor", status: "active", is_service_user: true, auto_groups: [], is_blocked: false, pending_approval: false };
    case "peers":
      return [
        peer(1, "macbook-pro", "darwin 15.1", DEMO_NB_LATEST, "203.0.113.10"),
        peer(2, "iphone", "ios 18.1", DEMO_NB_LATEST, "198.51.100.20"),
        peer(3, "nas-garage", "linux 6.8.0", DEMO_NB_LATEST, "203.0.113.20"),
        peer(4, "dns-pi", "linux 6.6.51", "0.59.12", "203.0.113.30"),
        peer(5, "office-exit", "linux 6.8.0", "0.59.12", "2001:db8:1:2::5", { groups: [{ id: "grp-exit", name: "Exit nodes", peers_count: 1 }] }),
        peer(6, "ipad", "ios 18.1", DEMO_NB_LATEST, "198.51.100.21", { on: false, seen: 2 * 86400e3 }),
      ];
    case "routes":
      return [
        { id: "rt-exit-1", network_id: "Exit", network: "0.0.0.0/0", network_type: "IPv4", enabled: true, peer: "cvdemo03peer00000000", metric: 9999, masquerade: true, groups: ["grp-all"], keep_route: false, description: "" },
        { id: "rt-exit-2", network_id: "Office exit", network: "0.0.0.0/0", network_type: "IPv4", enabled: true, peer_groups: ["grp-exit"], metric: 9999, masquerade: true, groups: ["grp-all"], keep_route: false, description: "" },
        { id: "rt-lan", network_id: "Home LAN", network: "192.168.1.0/24", network_type: "IPv4", enabled: true, peer: "cvdemo03peer00000000", metric: 9999, masquerade: true, groups: ["grp-all"], keep_route: false, description: "" },
      ];
    case "users":
      return [
        { id: "demo-alex", email: "alex@example.com", name: "Alex", role: "owner", status: "active", auto_groups: [], is_blocked: false, pending_approval: false },
        { id: "demo-svc", email: "", name: "pingaling", role: "auditor", status: "active", is_service_user: true, auto_groups: [], is_blocked: false, pending_approval: false },
      ];
    case "accounts":
      return [{ id: "demo-account", domain: "example.com", settings: { peer_login_expiration_enabled: true, peer_login_expiration: 180 * 86400, dns_domain: "homelab.example" } }];
    default: {
      const e = new Error(`${path} HTTP 404`); e.status = 404; throw e;
    }
  }
}

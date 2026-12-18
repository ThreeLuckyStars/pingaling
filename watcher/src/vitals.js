// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The server's own health, from the server helper's minute report (helper
// 1.1.0; its format: docs/toolkit/helper-report.md): when it booted, its disk,
// its memory, a reboot waiting, headscale's own state and its local /health,
// failed systemd services (names only, at most 10) and the OS updates waiting
// in the package lists it already has. Public edition; the personal one keeps
// its own box extra, whose shapes these follow.
//
// One model (vitalsModel) feeds the page and the app's API alike, so the two
// can't drift: the Uptime sheet's tiles (vitalTiles), the
// Upkeep rows (serverRows), the Upkeep tile's line, and the daily check's
// lines (serverDayLines). The demo's are made up (sources/demo.js demoHealth).
import { ago } from "./ui.js";
import { dateText } from "./time.js";
import { HELPER_STALE_MS } from "./sources/merge.js";
import { ignorable, noHeadscale, wgKind } from "./config.js";
import { HPL_STATES } from "./servertools.js";
import { callsHealth, callsModel, callsRows } from "./calls.js";
// 1.3.8 (helper 1.3.25): the MagicDNS boot trap and OpenID sign-in, bounded in hstools.js.
import { bootTrap, healthMdns, healthOidc } from "./hstools.js";
import { ctlHealth } from "./control.js";
import { exHealth, ldHealth, obHealth, tlHealth } from "./exits.js";

export const DISK_WARN = 85;      // % of / in use before it is trouble (amber)
// a19's buffer: a disk it already said is full stays open until it is under
// this, so one hovering at 85% can't flap between trouble and healthy. The
// alert's memo only: the tiles, rows and daily lines still go by DISK_WARN.
export const DISK_CLEAR = 80;
// a32 (1.3.31, Too hot): the temperature (C) the helper's reading must reach on 2 readings in a row, and the one it must
// be back under (with nothing throttled) for its back-to-normal, so one hovering at 80 can't flap (as DISK_CLEAR).
export const HOT_C = 80;
export const HOT_CLEAR = 75;
// The same in F, for words that give both (the watcher doesn't know the phone's Weather unit).
export const fahrenheit = (c) => Math.round((c * 9) / 5 + 32);
const BACKUP_LATE_S = 27 * 3600;  // nightly at about 3:30 AM, with room for a slow or late one

const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
const epoch = (x) => int(x, 1e9, 4e9);
const HEX16 = /^[0-9a-f]{16}$/;
const UNIT_RE = /^[\w@.:\\-]{1,80}$/;
const AUTO_BY = ["unattended-upgrades", "dnf-automatic"];
const FW_BY = ["ufw", "firewalld"];
const CTR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._\/:@-]{0,119}$/;
// The server checks' rows: only for an app that knows `srvchecks` (appapi.js); the page shows them all.
// (1.3.21) and SSH's: passwords, root login, a brute-force guard.
// (1.3.21) and the disks' own health (SMART).
// (1.3.21) and what listens on a public address, programs stopped for memory, the clock.
// (1.3.45) and the helper's own warnings.
export const CHECK_ROWS = ["autoupdates", "firewall", "ports", "sshpw", "sshroot", "sshguard", "diskhealth", "memory", "clock", "images", "warnings"];
// The rows 1.3.4 added: only for an app that also knows `app134`, so a 1.3.3 app sees nothing new.
export const ROWS_134 = ["ports", "sshpw", "sshroot", "sshguard", "diskhealth", "memory", "clock"];
// Open ports (helper 1.3.9's health.ports): what may listen on a public address without a word (SSH, the web,
// headscale's own port and its relay's STUN, Tailscale's, WireGuard's on a WireGuard server, a DHCP client, NTP,
// mDNS), what's a database or the Docker API (a problem), and what reads as an admin page (a look).
const PORT_OK_TCP = [22, 80, 443];
// 443/udp: HTTP/3, which Caddy answers on by itself.
const PORT_OK_UDP = [68, 123, 443, 546, 3478, 5353, 41641];
export const PORT_RISK = { 5432: "PostgreSQL", 3306: "MySQL", 6379: "Redis", 27017: "MongoDB", 9200: "Elasticsearch", 11211: "memcached",
  2375: "the Docker API", 2376: "the Docker API" };
const PORT_ADMIN = [8080, 8443];
const PROC_RE = /^[A-Za-z0-9._:+-]{1,32}$/;
// a40's busiest program (1.3.8): a name as the helper makes it plain (a kernel thread's, "kworker/u8:2", keeps its "/").
const TOP_RE = /^[A-Za-z0-9._:+/-]{1,32}$/;
// A disk's SMART reading (helper 1.3.9): its own check failing, or an NVMe critical warning, is failing; reallocated or
// pending sectors, or an NVMe disk past 90% of its rated life, wears.
export const SMART_WORN = 90;
const smartFails = (d) => d.ok === false || (d.crit || 0) > 0;
const smartWears = (d) => (d.re || 0) > 0 || (d.pend || 0) > 0 || (d.used || 0) >= SMART_WORN;
const SSH_ROOT = ["yes", "keys", "commands", "no"];
const SSH_GUARD = ["fail2ban", "sshguard", "crowdsec"];

// The disk-full forecast (1.3.6, row a33 "Disk filling", pingaling Pro): one reading of the disk a day per
// box, kept in `boxnodes` itself (`diskDays`, [{d, p}]: the UTC day and the percent the helper reported), so it costs
// no KV write of its own (receiveReport's own write carries it, at most every 20 minutes while the helper reports).
// After FILL_MIN readings of a steady rise it says how many days are left at that rate; nothing for a flat or noisy
// disk, a fall (a cleanup starts it over), a reading more than a day old, or a disk years away.
export const FILL_KEEP_DAYS = 30;     // readings kept: the last 30 days
export const FILL_MIN = 7;            // readings before any forecast
export const FILL_ALERT_DAYS = 14;    // a33 says it at this many days or fewer
export const FILL_MAX_DAYS = 180;     // further out than this says nothing: the rate isn't that sure
const FILL_DROP = 3;                  // a fall of 3 points between readings is a cleanup: the forecast counts from after it
const FILL_RISE = 2;                  // the readings it uses rose at least this many points
const FILL_FIT = 0.7;                 // how well a straight line fits them (r²): under this the disk is noisy
const DAY_MS = 864e5;
const fillDay = (x) => !!x && Number.isInteger(x.d) && x.d > 0 && Number.isInteger(x.p) && x.p >= 0 && x.p <= 100;
// The kept readings, one a day, oldest first, the last FILL_KEEP_DAYS.
export function validDiskDays(xs) {
  if (!Array.isArray(xs)) return [];
  const by = new Map();
  for (const x of xs) if (fillDay(x) && !by.has(x.d)) by.set(x.d, { d: x.d, p: x.p });
  return [...by.values()].sort((a, b) => a.d - b.d).slice(-FILL_KEEP_DAYS);
}
// The readings after this report: today's added once (the first report that's stored that day), the oldest dropped.
export function addDiskDay(prev, now, pct) {
  const day = Math.floor(now / DAY_MS);
  const list = validDiskDays(prev).filter((x) => x.d > day - FILL_KEEP_DAYS && x.d <= day);
  if (!Number.isInteger(pct) || pct < 0 || pct > 100 || list.some((x) => x.d === day)) return list;
  return [...list, { d: day, p: pct }];
}
// {days, perDay, pct, n}: how many days until the disk is full at the rate of its readings since the last cleanup (a
// least-squares line through them), or null.
export function diskForecast(xs, now = Date.now()) {
  const today = Math.floor(now / DAY_MS);
  let r = validDiskDays(xs).filter((x) => x.d > today - FILL_KEEP_DAYS && x.d <= today);
  if (!r.length || today - r[r.length - 1].d > 1) return null;
  for (let i = r.length - 1; i > 0; i--) if (r[i - 1].p - r[i].p >= FILL_DROP) { r = r.slice(i); break; }
  const n = r.length;
  if (n < FILL_MIN) return null;
  const mx = r.reduce((s, x) => s + x.d, 0) / n, my = r.reduce((s, x) => s + x.p, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const x of r) { sxx += (x.d - mx) ** 2; sxy += (x.d - mx) * (x.p - my); syy += (x.p - my) ** 2; }
  if (!sxx || !syy) return null;
  const slope = sxy / sxx, fit = (sxy * sxy) / (sxx * syy);
  const last = r[n - 1];
  if (slope <= 0 || last.p - r[0].p < FILL_RISE || fit < FILL_FIT) return null;
  const left = (100 - last.p) / slope;
  if (left > FILL_MAX_DAYS) return null;
  return { days: Math.max(0, Math.round(left)), perDay: Math.round(slope * 10) / 10, pct: last.p, n };
}
const fillWhen = (days) => (days < 1 ? "within a day" : days === 1 ? "in about a day" : `in about ${days} days`);
const perDayText = (x) => `${x >= 1 ? Math.round(x) : x}%`;
// "At this rate, homelab's disk fills in about 23 days." (Health, Upkeep's disk row, a33's first line)
export const fillLine = (f, name) => `At this rate, ${name}'s disk fills ${fillWhen(f.days)}.`;
// a33's second line: where it is and how fast it grows.
export const fillRate = (f) => `It's ${f.pct}% full and grows about ${perDayText(f.perDay)} a day.`;
// The API's `fill` ({days, perDay, line}), for an app that knows `diskcast`.
export const fillJson = (f, name) => (f ? { days: f.days, perDay: f.perDay, line: fillLine(f, name) } : null);
// Upkeep's rows for an app that knows `diskcast`: the disk row carries the forecast (`fill`), and a disk under 85% with
// one gets a calm row of its own to carry it (tier 1 at FILL_ALERT_DAYS or fewer, else 2). Never for a silent helper.
export function withFill(rows, m, c) {
  const f = m && !m.stale ? m.fill : null;
  if (!f) return rows;
  const fill = fillJson(f, c.name);
  if (rows.some((r) => r.id === "disk")) return rows.map((r) => (r.id === "disk" ? { ...r, fill } : r));
  if (m.disk == null) return rows;
  return [{ id: "disk", tier: f.days <= FILL_ALERT_DAYS ? 1 : 2, name: "Disk", value: `${m.disk}% full`, badge: "", warn: false,
    what: "The system journal, old backups and unused Docker images are where it usually goes.", fill }, ...rows];
}

// What the helper says about its server, as the watcher keeps it (boxnodes
// `health`): integers only, memory in MB and times in epoch seconds, each
// bounded; anything else is dropped rather than refused, like the versions.
export function helperHealth(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  if (epoch(v.boot)) out.boot = v.boot;
  if (int(v.disk, 0, 100) != null) out.disk = v.disk;
  if (int(v.memTotal, 1, 1e7) && int(v.memAvail, 0, 1e7) != null) {
    out.memTotal = v.memTotal;
    out.memAvail = Math.min(v.memAvail, v.memTotal);
  }
  if (int(v.updates, 0, 1e5) != null) {
    out.updates = v.updates;
    if (int(v.security, 0, 1e5) != null) out.security = Math.min(v.security, v.updates);
  }
  if (epoch(v.reboot)) {
    out.reboot = v.reboot;
    if (typeof v.rebootWhy === "string" && /^[\w.+:~-]{1,63}$/.test(v.rebootWhy)) out.rebootWhy = v.rebootWhy;
  }
  // Failed units by name; an empty list says none failed (systemd is there).
  if (Array.isArray(v.failed)) out.failed = v.failed.filter((s) => typeof s === "string" && UNIT_RE.test(s)).slice(0, 10);
  // headscale's own state ("active", "failed", a container's "exited"...)
  // and what its /health answered on the server itself (0: nothing), for
  // a1's line on where it broke (merge.js triageLine).
  if (v.svc && typeof v.svc === "object" && typeof v.svc.headscale === "string" && /^[a-z-]{1,24}$/.test(v.svc.headscale)) {
    out.svc = { headscale: v.svc.headscale };
  }
  if (int(v.hsLocal, 0, 599) != null) out.hsLocal = v.hsLocal;
  // The server checks (helper 1.3.5): automatic security updates and the firewall, on or off; and, while
  // container health is on, the running containers whose image has a newer build under its tag.
  const a = v.auto;
  if (a && typeof a === "object" && AUTO_BY.includes(a.by) && typeof a.on === "boolean") out.auto = { by: a.by, inst: a.inst !== false, on: a.on };
  const f = v.fw;
  if (f && typeof f === "object" && FW_BY.includes(f.by) && typeof f.on === "boolean") out.fw = { by: f.by, on: f.on };
  // SSH's safety (helper 1.3.9): passwords on or off, root login (yes, keys, commands, no) and the brute-force
  // guard that runs (its name; false for none; absent when the helper can't ask).
  // The disks' own health (helper 1.3.9): {disks: [{n, ok, re?, pend?, crit?, used?}]} (8 at most), or {none: true}
  // (real disks, no smartmontools to read them).
  const sm = v.smart;
  if (sm && typeof sm === "object" && sm.none === true) out.smart = { none: true };
  else if (sm && typeof sm === "object" && Array.isArray(sm.disks)) {
    const disks = sm.disks.filter((d) => d && /^[A-Za-z0-9]{1,16}$/.test(String(d.n)) && typeof d.ok === "boolean").slice(0, 8)
      .map((d) => ({ n: d.n, ok: d.ok, ...["re", "pend", "crit", "used"].reduce((o, k) => (int(d[k], 0, 1e9) != null ? { ...o, [k]: d[k] } : o), {}) }));
    if (disks.length) out.smart = { disks };
  }
  // Helper 1.3.9: the ports listening on a public address ({pub: [{p, t}]}, 24 at most), today's programs the
  // kernel stopped for memory ({today, last?}), and the clock ({sync, ntp}).
  const po = v.ports;
  if (po && typeof po === "object" && Array.isArray(po.pub)) {
    const seen = new Set();
    out.ports = { pub: po.pub.filter((x) => x && int(x.p, 1, 65535) != null && (x.t === "tcp" || x.t === "udp"))
      .filter((x) => !seen.has(`${x.p}/${x.t}`) && seen.add(`${x.p}/${x.t}`))
      // In one order whatever order the helper read them in (so the same ports are never news), a database first.
      .sort((a, b) => (PORT_RISK[a.p] ? 0 : 1) - (PORT_RISK[b.p] ? 0 : 1) || a.t.localeCompare(b.t) || a.p - b.p)
      // `d`: Docker publishes it (the helper saw docker-proxy listen for it).
      .slice(0, 24).map((x) => ({ p: x.p, t: x.t, ...(x.d === 1 || x.d === true ? { d: 1 } : {}) })) };
  }
  const om = v.oom;
  // `cg`: the newest one hit its container's or service's own memory limit, not the server's.
  if (om && typeof om === "object" && int(om.today, 1, 1e5) != null) out.oom = { today: om.today, ...(PROC_RE.test(String(om.last)) && typeof om.last === "string" ? { last: om.last } : {}),
    ...(om.cg === true ? { cg: true } : {}) };
  const ck = v.clock;
  if (ck && typeof ck === "object" && typeof ck.sync === "boolean") out.clock = { sync: ck.sync, ntp: ck.ntp !== false };
  // 1.3.31 (helper 1.3.15): the hottest thermal zone in whole degrees C, a Raspberry Pi's under-voltage and throttling
  // now (`thr`), and this boot's id (`bid`, 16 hex of the kernel's boot_id: a restart, whatever the clock says; a30).
  // The SSH sign-ins (`logins`) aren't kept here: receiveReport seals them apart (no raw address in the clear).
  if (int(v.temp, 1, 150) != null) out.temp = v.temp;
  const th = v.thr;
  if (th && typeof th === "object" && typeof th.uv === "boolean" && typeof th.now === "boolean") out.thr = { uv: th.uv, now: th.now };
  if (typeof v.bid === "string" && /^[0-9a-f]{16}$/.test(v.bid)) out.bid = v.bid;
  // 1.3.8 (helper 1.3.25, a40, serverwatch.js checkCpu): the CPU busy CPU_BUSY% or more on every reading since `since`
  // (15 minutes or more, epoch seconds), this reading's busy share `pct`, the program using the most of it (`top`, its
  // own name: a kernel thread's may hold a "/") and its share `tp` of the whole CPU. Absent while the CPU is calm.
  const cu = v.cpu;
  if (cu && typeof cu === "object" && epoch(cu.since) && int(cu.pct, 0, 100) != null) {
    out.cpu = { since: cu.since, pct: cu.pct, ...(typeof cu.top === "string" && TOP_RE.test(cu.top) ? { top: cu.top } : {}),
      ...(int(cu.tp, 1, 100) != null ? { tp: cu.tp } : {}) };
  }
  // 1.3.8 (helper 1.3.25): the MagicDNS boot trap (`mdns`: {rc, ad?, tn?, tw?}, a45) and headscale's OpenID provider (`oidc`:
  // {h, ok, since?}, a46), where headscale runs. Absent elsewhere and from an older helper.
  const md = healthMdns(v.mdns), oi = healthOidc(v.oidc);
  if (md) out.mdns = md;
  if (oi) out.oidc = oi;
  // 1.3.7 (helper 1.3.16): Headplane's own state here, for a34 (servertools.js checkHeadplane): `s` (HPL_STATES), a
  // stopped container's exit code `x`, and `w: "unit"` for its own systemd service. Absent where Headplane isn't known.
  const hp = v.hpl;
  if (hp && typeof hp === "object" && HPL_STATES.includes(hp.s)) {
    out.hpl = { s: hp.s, ...(int(hp.x, 0, 255) != null ? { x: hp.x } : {}), ...(hp.w === "unit" ? { w: "unit" } : {}) };
  }
  // 1.3.7 (helper 1.3.17): headscale's access rules, never their text: where they're kept (`m`: file or db),
  // their digest (`d`, 16 hex) or none set (`none`), when they last changed (`ch`), whether this headscale accepts them
  // (`ok`, its words `why` when not), `by: "pingaling"` while they're a rollback from the app, and the nightly copy
  // from before the change (`bk`: {d, at}). Absent where the helper reads no headscale (servertools.js checkRules,
  // rulesRow).
  const pl = v.pol;
  if (pl && typeof pl === "object" && (pl.m === "file" || pl.m === "db") && (pl.none === true || HEX16.test(String(pl.d)))) {
    const p = { m: pl.m, ...(pl.none === true ? { none: true } : { d: pl.d }) };
    if (epoch(pl.ch)) p.ch = pl.ch;
    if (typeof pl.ok === "boolean") p.ok = pl.ok;
    if (pl.ok === false && typeof pl.why === "string" && pl.why.trim()) p.why = pl.why.trim().replace(/\s+/g, " ").slice(0, 110);
    if (pl.by === "pingaling") p.by = "pingaling";
    if (pl.bk && typeof pl.bk === "object" && HEX16.test(String(pl.bk.d)) && epoch(pl.bk.at)) p.bk = { d: pl.bk.d, at: pl.bk.at };
    out.pol = p;
  }
  const sh = v.ssh;
  if (sh && typeof sh === "object" && typeof sh.pw === "boolean") {
    out.ssh = { pw: sh.pw, ...(SSH_ROOT.includes(sh.root) ? { root: sh.root } : {}),
      ...(sh.guard === false || SSH_GUARD.includes(sh.guard) ? { guard: sh.guard } : {}) };
  }
  const im = v.images;
  if (im && typeof im === "object" && epoch(im.at) && int(im.n, 0, 1000) != null && Array.isArray(im.upd)) {
    out.images = { at: im.at, n: im.n, upd: im.upd.filter((x) => x && CTR_RE.test(String(x.c)) && REF_RE.test(String(x.i))).slice(0, 10).map((x) => ({ c: x.c, i: x.i })) };
    // `skip`: the images whose registry didn't answer; `n` counts only the ones it did.
    if (int(im.skip, 1, 1000)) out.images.skip = im.skip;
  }
  // 1.3.45 (helper 1.3.25): the helper's own warnings, a count only: how many lines it wrote to stderr in the
  // last 24 hours that weren't its own words (`n`), when the newest came (`at`), and `j` where the journal keeps them.
  const wa = v.warn;
  if (wa && typeof wa === "object" && int(wa.n, 1, 1e6) != null) {
    out.warn = { n: wa.n, ...(epoch(wa.at) ? { at: wa.at } : {}), ...(wa.j === true ? { j: true } : {}) };
  }
  // 1.3.8 (helper 1.3.25, exits.js): the exit nodes running on this server and what their own networks read (`ex`: a60,
  // the way-out label, a41 on a clock), the CPU now (`ld`: Health's CPU line and busy note), another nightly backup the
  // server runs (`ob`: Upkeep) and what changed on it (`tl`: the timeline).
  const ex = exHealth(v.ex), ld = ldHealth(v.ld), ob = obHealth(v.ob), tl = tlHealth(v.tl);
  if (ex) out.ex = ex;
  if (ld) out.ld = ld;
  if (ob) out.ob = ob;
  if (tl) out.tl = tl;
  // The last nightly backup: when, how it went, its size and
  // how many devices it holds; or that it was skipped (Postgres).
  const b = v.backup;
  // 1.3.27: NetBird's server on a plain helper's machine: none scheduled there yet (`off`, NetBird came after the helper),
  // or its store in MySQL.
  if (b && typeof b === "object" && b.off === true) out.backup = { off: true };
  else if (b && typeof b === "object" && epoch(b.at)) {
    if (b.skipped === "postgres" || b.skipped === "mysql") out.backup = { at: b.at, skipped: b.skipped };
    else if (typeof b.ok === "boolean") {
      const bk = { at: b.at, ok: b.ok };
      if (b.ok && int(b.bytes, 0, 1e12) != null) bk.bytes = b.bytes;
      if (b.ok && int(b.nodes, 0, 1e6) != null) bk.nodes = b.nodes;
      if (!b.ok && typeof b.why === "string" && b.why.trim()) bk.why = b.why.trim().slice(0, 160);
      out.backup = bk;
    }
  }
  // 1.3.8 (calls.js): the relays (`derp`) and Caddy's failing renewals (`acme`).
  callsHealth(v, out);
  // 1.3.8 (control.js): the network settings (`tn`), the server's peer relay (`pr`) and the nightly backups
  // kept (`bl`).
  ctlHealth(v, out);
  return Object.keys(out).length ? out : null;
}

// The part of the health that is news the moment it changes (receiveReport
// writes it at once): a reboot (or one now waiting), a failed service, the
// disk crossing the line, the update count. Memory and the exact disk figure
// move every minute and wait for the next write.
export function helperHealthNews(h) {
  if (!h) return "";
  return JSON.stringify([h.boot, h.reboot, h.failed, h.disk >= DISK_WARN, h.updates, h.security, h.backup && h.backup.at, h.backup && h.backup.ok,
    h.auto && h.auto.on, h.fw && h.fw.on, h.images && h.images.upd.map((x) => x.c).join(","),
    h.ssh && h.ssh.pw, h.ssh && h.ssh.root, h.ssh && h.ssh.guard,
    h.smart && (h.smart.disks || []).map((d) => `${d.n}:${smartFails(d)}:${smartWears(d)}`).join(","),
    // The open ports, whether the kernel stopped anything for memory today (not the count, so a program
    // stopped over and over writes once, not each time), the clock.
    h.ports && h.ports.pub.map((x) => `${x.p}/${x.t}${x.d ? "/d" : ""}`).join(","), !!h.oom, h.clock && h.clock.sync,
    // 1.3.31: a new boot's id (a30). The temperature and throttling aren't here: a reading going up past HOT_C, or
    // throttling starting, is written at once on its own (receiveReport heatRose), never on the way down.
    h.bid,
    // 1.3.7: Headplane up or not (a34); the access rules' digest, whether headscale accepts them, and the nightly copy
    // from before the change (a35, Upkeep's Access rules row).
    h.hpl && h.hpl.s, h.pol && h.pol.d, h.pol && h.pol.ok, h.pol && h.pol.bk && h.pol.bk.d,
    // 1.3.8: the boot trap there or not (a45), the OpenID provider answering or not and which (a46).
    bootTrap(h.mdns), h.oidc && h.oidc.ok, h.oidc && h.oidc.h,
    // Helper 1.3.25: the tailnet name the boot trap's fix would leave unresolved there.
    h.mdns && h.mdns.tn]);
}

// 1.3.31 (a32): the helper's reading went hot (HOT_C or more, from under HOT_CLEAR in the stored one) or a Pi started
// throttling, since the report stored. receiveReport writes that at once; the way back down rides along with the next
// write, so a server hovering around HOT_C can't spend the day's writes.
export function heatRose(prev, next) {
  if (!next) return false;
  const hot = Number.isInteger(next.temp) && next.temp >= HOT_C && !(prev && Number.isInteger(prev.temp) && prev.temp >= HOT_CLEAR);
  return hot || (!!(next.thr && next.thr.now) && !(prev && prev.thr && prev.thr.now));
}

// 1.3.8 (a40): a new busy run of the CPU in the helper's report (a `since` the stored one didn't have). receiveReport
// writes that at once, so the tick can say it; its readings after, and its end, ride along with the next write.
export function cpuRose(prev, next) {
  return !!(next && next.cpu) && !(prev && prev.cpu && prev.cpu.since === next.cpu.since);
}

// How the last nightly backup stands: "ok", "failed", "late" (none for over
// a day), "skipped" (Postgres), "off" (1.3.27: none scheduled on a plain helper's machine yet), or "" (none yet).
function backupState(b, now) {
  if (!b) return "";
  if (b.off) return "off";
  if (b.skipped) return "skipped";
  if (b.ok === false) return "failed";
  return now / 1000 - b.at > BACKUP_LATE_S ? "late" : "ok";
}

// The last `pingaling-helper update headscale` (or rollback), as the helper
// keeps it in update.json: when, from and to which version, how it
// went and its few words, the backup folder's name; or that one is running
// (`state`, `step`). Bounded like the health; null for anything else.
const VER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
export function helperUpdate(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || !epoch(v.at) || typeof v.to !== "string" || !VER_RE.test(v.to)) return null;
  const out = { at: v.at, from: typeof v.from === "string" && VER_RE.test(v.from) ? v.from : "", to: v.to };
  if (v.state === "running") {
    out.state = "running";
    if (typeof v.step === "string" && /^[a-z]{1,16}$/.test(v.step)) out.step = v.step;
  } else if (typeof v.ok === "boolean") out.ok = v.ok;
  else return null;
  if (typeof v.detail === "string" && v.detail.trim()) out.detail = v.detail.trim().slice(0, 160);
  // Only the folder's name: where it is on the server is the helper's business.
  const b = typeof v.backup === "string" ? v.backup.split("/").pop() : "";
  if (/^headscale-[\d.]{5,20}-\d{8}T\d{6}Z$/.test(b)) out.backup = b;
  return out;
}

// headscale's own state, when it isn't running ("failed", "exited"...); "" while it is.
const hsDown = (h) => (h.svc && h.svc.headscale && h.svc.headscale !== "active" ? h.svc.headscale : "");
export const unitWord = (u) => u.replace(/\.service$/, "");

// Smart quiet (1.3.4): failed units that are never news. Each is a console or
// one-shot leftover of the OS image, never a service anyone runs on purpose:
// once the helper is reporting, the server is up, on the network and reachable,
// so none of these says anything about it. The helper still reports them (its
// report is the server's word); the watcher leaves them out of Services, its
// count, the Upkeep line, a19 and the daily check. One reason each.
// Never on this list: ssh, docker, containerd, caddy, nginx, headscale,
// tailscaled, databases, apt-daily-upgrade (unattended security fixes), or
// anything a user installs. The test (pub-104) holds those out.
export const QUIET_UNITS = [
  // One cloud provider's image extra: `less /var/log/cloud-init.log` on tty4, restarting until systemd gives up. No package owns it.
  [/^cloud-init-log-reader\.service$/, "shows a log on a console nobody looks at"],
  // cloud-init's own stages (cloud-init-local, cloud-init, cloud-config, cloud-final, hotplugd) set the server up on
  // its first boot; after that they find nothing to do.
  [/^cloud-(init|init-local|init-hotplugd|config|final)\.service$/, "first-boot setup, done long before the helper was installed"],
  // Logins on the extra virtual consoles (Alt+F2 and up) of a server nobody sits at. tty1, the provider's web console,
  // stays: it's the way in when SSH breaks.
  [/^(getty|autovt)@tty([2-9]|[1-5][0-9]|6[0-3])\.service$/, "a login on a spare console nobody uses"],
  // Serial-port logins other than ttyS0 (the serial console some providers offer): ports nothing is plugged into.
  [/^serial-getty@(?!ttyS0\.service$)[\w.:-]+\.service$/, "a login on a serial port nothing is plugged into"],
  // Boot-time waits for the network: they time out on a slow or unused interface, yet the network is up (this
  // report came over it).
  [/^(systemd-networkd-wait-online(@[\w.:-]+)?|NetworkManager-wait-online|ifupdown-wait-online)\.service$/, "a boot-time wait for the network, which is up"],
  // Ubuntu's crash report uploader, its login-message news and its Ubuntu Pro notices.
  [/^apport-autoreport\.(service|path|timer)$/, "uploads crash reports to Ubuntu"],
  [/^motd-news\.(service|timer)$/, "fetches news for the login message"],
  [/^(ua-timer|esm-cache|apt-news)\.(service|timer)$/, "Ubuntu Pro notices for apt and the login message"],
  [/^update-notifier-(download|motd)\.(service|timer)$/, "update notices for the login message"],
  // snapd's first-boot and recovery one-shots (snapd itself, and any snap, stays).
  [/^snapd\.(seeded|autoimport|core-fixup|recovery-chooser-trigger)\.service$/, "snapd's first-boot and recovery one-shots"],
  // First-boot randomness from Ubuntu's server; the kernel seeds itself anyway.
  [/^pollinate\.service$/, "first-boot randomness from Ubuntu's server"],
  // Firmware metadata for fwupd, which a virtual server has no firmware to use it on.
  [/^fwupd-refresh\.(service|timer)$/, "firmware notices a virtual server can't use"],
  // Secure Boot key updates, on servers that don't boot with Secure Boot.
  [/^secureboot-db\.service$/, "Secure Boot key updates"],
  // The console's font, keymap and colors.
  [/^(console-setup|keyboard-setup|setvtrgb)\.service$/, "the console's font, keymap and colors"],
];
export const quietUnit = (u) => QUIET_UNITS.some(([re]) => re.test(u));

// Whether a unit is muted: quiet by default, or ignored here. By its name or its word ("nginx" for nginx.service).
export const mutedUnit = (u, ignored = []) => quietUnit(u) || quietUnit(`${u}.service`) || ignored.includes(u) || ignored.includes(`${u}.service`);

// What isn't running: the failed units, and headscale when its own state
// says so and no failed unit already names it (a container, a stopped unit).
function downList(h) {
  const units = (h.failed || []).slice();
  const hs = hsDown(h);
  return hs && !units.some((u) => /^headscale\./.test(u)) ? [...units, "headscale"] : units;
}

// The helper's health, for the page and the API: `issues` need a person
// (amber, and named in the daily check), a reboot only waits on one (the
// update gradient, like a release). `stale`: no report for an hour (as
// helper_silent). Null without a helper that reports health.
// `ignored`: the units the user ignored here (cfg.ignoredUnits). Muted units (those, and QUIET_UNITS) are left out of
// `down` and all that follows from it; `quiet` and `ignored` name the ones failing now, for the API.
export function vitalsModel(box, now = Date.now(), ignored = []) {
  const h = box && box.health;
  if (!h || !box.helperAt) return null;
  const issues = [];
  if (h.disk != null && h.disk >= DISK_WARN) issues.push(`disk ${h.disk}% full`);
  const all = downList(h);
  const down = all.filter((u) => !mutedUnit(u, ignored));
  if (down.length) issues.push(`${down.length} service${down.length === 1 ? "" : "s"} down`);
  // A disk failing its own health check (helper 1.3.9): trouble, as a full disk is.
  const failing = ((h.smart && h.smart.disks) || []).filter(smartFails).map((d) => d.n);
  const smartIssue = failing.length ? `disk${failing.length === 1 ? "" : "s"} ${failing.join(" and ")} failing` : null;
  if (smartIssue) issues.push(smartIssue);
  // A database or the Docker API on a public address (helper 1.3.9's health.ports): trouble too, but no alert.
  // With the firewall on, only what Docker publishes (ufw never sees those) is sure to be open.
  const fwOn = !!(h.fw && h.fw.on);
  const risky = [...new Set(((h.ports && h.ports.pub) || []).filter((x) => PORT_RISK[x.p] && (!fwOn || x.d)).map((x) => PORT_RISK[x.p]))];
  const portsIssue = risky.length ? `${and(risky)} open to everyone` : null;
  if (portsIssue) issues.push(portsIssue);
  const backupIs = backupState(h.backup, now);
  if (backupIs === "failed") issues.push("backup failed");
  else if (backupIs === "late") issues.push("no backup last night");
  return {
    ...h,
    backupIs,
    at: box.helperAt,
    stale: now - box.helperAt > HELPER_STALE_MS,
    issues,
    down,
    quiet: all.filter((u) => quietUnit(u)),
    ignored: all.filter((u) => !quietUnit(u) && mutedUnit(u, ignored)),
    smartFailing: failing,
    smartIssue,
    // The lines only an app with 1.3.4's rows gets (upkeepFlags `old`): a failing disk, an open database.
    issues134: [smartIssue, portsIssue].filter(Boolean),
    // The port sshd answers on (the helper's `onetap.ssh`, 1.3.8), for the Firewall row; null when it didn't say.
    ssh: box.onetap && Number.isInteger(box.onetap.ssh) ? box.onetap.ssh : null,
    // Its package manager (the helper's `onetap.pm`), for the brute-force guard's install line (1.3.21).
    pm: box.onetap && (box.onetap.pm === "apt" || box.onetap.pm === "dnf") ? box.onetap.pm : null,
    // SSH's safety (helper 1.3.9's health.ssh; `ssh` above is its port), for the SSH rows.
    sshd: h.ssh && typeof h.ssh === "object" ? h.ssh : null,
    // The disk-full forecast (1.3.6, a33): from the readings kept beside the report, none while it's silent.
    fill: now - box.helperAt > HELPER_STALE_MS ? null : diskForecast(box.diskDays, now),
    // A kernel waiting is the usual reason, and the one worth naming.
    rebootFor: h.reboot ? (/^(linux-(image|base|modules)|linux$|kernel)/.test(h.rebootWhy || "") ? "a kernel update" : h.rebootWhy ? `an update to ${h.rebootWhy}` : "an update") : "",
    // 1.3.8 (calls.js callsModel): the exit nodes, the tailnet's Tailscale versions and the server's clock offset.
    calls: callsModel(box),
  };
}

const gb = (mb) => (mb / 1024).toFixed(1).replace(/\.0$/, "");
const bytesText = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const sentence = (s) => (s ? s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".") : "");

// The Uptime sheet's four tiles (personal mothershipStats' in public words):
// how long since the server booted, its disk, its free memory, and whether
// everything is running. `warn`: amber. Plus the heading's note while the
// helper is silent.
export function vitalTiles(m, now = Date.now()) {
  if (!m) return null;
  return {
    note: m.stale ? `no report since ${ago(m.at, now)}` : "",
    tiles: [
      { key: "up", label: "Up", value: m.boot ? ago(m.boot * 1000, now).replace(/ ago$/, "") : "—", warn: false },
      { key: "disk", label: "Disk used", value: m.disk != null ? `${m.disk}%` : "—", warn: m.disk != null && m.disk >= DISK_WARN },
      { key: "ram", label: "RAM free", value: m.memTotal ? `${gb(m.memAvail)} GB` : "—", warn: false },
      { key: "services", label: "Services", value: m.down.length ? `${m.down.length} down` : "All OK", warn: m.down.length > 0 },
    ],
  };
}

const HS_STATE = { failed: "has failed", restarting: "keeps restarting", activating: "is starting", paused: "is paused" };

// The server's own rows in Upkeep, as data (the page draws them, the API
// serves them): a disk filling up, services that failed, a reboot waiting,
// OS updates waiting, and the nightly backup. `tier` as the page orders Upkeep (ui.js upkeepOrder):
// 0 wants fixing (amber), 1 waits on you, 2 is fine. Nothing while the
// helper is silent: what it last said may be old (the vitals say since when).
export function serverRows(m, now = Date.now(), c) {
  if (!m || m.stale) return [];
  const rows = [];
  if (m.disk != null && m.disk >= DISK_WARN) {
    rows.push({ id: "disk", tier: 0, name: "Disk", value: `${m.disk}% full`, badge: "disk", warn: true,
      what: `${c.name} is running out of room. The system journal, old backups and unused Docker images are where it usually goes.` });
  }
  if (m.down.length) {
    const units = m.down.filter((u) => u !== "headscale");
    const hs = m.down.includes("headscale") ? `headscale ${HS_STATE[m.svc.headscale] || "isn't running"} there.` : "";
    // `units` (1.3.4): the failed units by name, headscale's left out, for the app's Ignore.
    rows.push({ id: "services", tier: 0, name: "Services", value: `${m.down.length} down`, badge: "failed", warn: true,
      what: [hs, units.length ? `${units.join(", ")} failed. On ${c.name}, systemctl status ${units[0]} says why.` : ""].filter(Boolean).join(" "),
      units: units.filter(ignorable) });
  }
  if (m.reboot) {
    // `since` (1.3.12): when it began, epoch ms, so an app says "since 9:12 PM" the same day; `value` keeps the date
    // for older apps.
    rows.push({ id: "reboot", tier: 1, name: "Reboot", value: `since ${dateText(m.reboot * 1000, now, c)}`, since: m.reboot * 1000,
      badge: "due", warn: false,
      what: `For ${m.rebootFor}, which takes effect when ${c.name} restarts, about a minute off the air.` });
  }
  if (m.updates) {
    rows.push({ id: "updates", tier: 2, name: "System updates", value: `${m.updates} waiting`, badge: "", warn: false,
      what: `${c.name}'s own packages${m.security ? `, ${m.security} of them security fixes` : ""}, from the package lists it already has. Install them with its package manager; a kernel among them means a reboot after.` });
  }
  const b = m.backup;
  // NetBird's server on a plain helper's machine (1.3.27, c.nbServer): its store and config, in its words.
  const nb = !!(c && c.nbServer);
  const what = nb ? "NetBird's store and config" : "headscale's database and keys";
  if (m.backupIs === "ok") {
    rows.push({ id: "backup", tier: 2, name: "Nightly backup", value: `${ago(b.at * 1000, now)}${b.bytes ? ` · ${bytesText(b.bytes)}` : ""}`, badge: "", warn: false,
      what: `${what}${b.nodes ? ` (${b.nodes} devices)` : ""}, kept on ${c.name} for 14 nights. Never sent anywhere.` });
  } else if (m.backupIs === "failed") {
    rows.push({ id: "backup", tier: 0, name: "Nightly backup", value: "failed", badge: "failed", warn: true,
      what: `${sentence(b.why) || "The last run didn't finish."} On ${c.name}, sudo pingaling-helper backup runs it again.` });
  } else if (m.backupIs === "late") {
    rows.push({ id: "backup", tier: 0, name: "Nightly backup", value: "none last night", badge: "late", warn: true,
      what: `The newest is from ${dateText(b.at * 1000, now, c)}: the nightly run hasn't finished since. On ${c.name}, sudo pingaling-helper backup runs it now and says why.` });
  } else if (m.backupIs === "skipped") {
    rows.push({ id: "backup", tier: 2, name: "Nightly backup", value: "not made", badge: "", warn: false,
      what: nb ? `NetBird keeps its store in ${b.skipped === "mysql" ? "MySQL" : "PostgreSQL"} here: back it up with your own tools.`
        : "headscale uses PostgreSQL here: back it up with your own tools." });
  } else if (m.backupIs === "off" && nb) {
    // NetBird's server came after the helper (1.3.27): no nightly run is scheduled there; a new install command adds it.
    rows.push({ id: "backup", tier: 2, name: "Nightly backup", value: "not set up", badge: "", warn: false, wait: true,
      what: `NetBird's server on ${c.name} came after its helper, so nothing backs it up each night yet. Get a new command in Upkeep and run it on ${c.name} to add the nightly backup.` });
  } else if (!m.backupIs && (!noHeadscale(c && c.kind) || nb)) {
    // A helper that hasn't made its first nightly backup yet (otherwise no row, so no Back up now
    // on the day it's added): a calm row that says so, with Back up now (`firstNight`).
    rows.push({ id: "backup", tier: 2, name: "Nightly backup", value: "first one tonight", badge: "", warn: false,
      what: `${what}, kept on ${c ? c.name : "your server"} for 14 nights from tonight. Never sent anywhere.` });
  }
  rows.push(...checkRows(m, now, c));
  return rows;
}

// The server checks (helper 1.3.5): calm when fine; `wait` (a violet dot, never amber or red) when
// something waits on the person, with the command to copy. Never alerts.
export function checkRows(m, now, c) {
  const rows = [];
  const host = c.name;
  const a = m.auto;
  if (a) {
    const apt = a.by === "unattended-upgrades";
    rows.push(a.on
      ? { id: "autoupdates", tier: 2, name: "Automatic updates", value: "on", badge: "", warn: false,
        what: apt ? `unattended-upgrades installs security fixes on ${host} by itself each day.` : `dnf-automatic installs updates on ${host} by itself.` }
      : { id: "autoupdates", tier: 2, name: "Automatic updates", value: "off", badge: "", warn: false, wait: true,
        what: apt
          ? (a.inst ? `unattended-upgrades is installed on ${host} but switched off, so security fixes wait for you.`
            : `Nothing installs security fixes on ${host} by itself. unattended-upgrades does, each day.`)
          : (a.inst ? `dnf-automatic is installed on ${host} but doesn't install updates by itself: set apply_updates = yes in /etc/dnf/automatic.conf, then switch on its timer.`
            : `Nothing installs updates on ${host} by itself. dnf-automatic does: install it, set apply_updates = yes in /etc/dnf/automatic.conf, then switch on its timer.`),
        command: apt ? (a.inst ? "sudo dpkg-reconfigure -plow unattended-upgrades" : "sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades")
          : (a.inst ? "sudo systemctl enable --now dnf-automatic.timer" : "sudo dnf install dnf-automatic") });
  }
  const f = m.fw;
  if (f) rows.push(f.on
    ? { id: "firewall", tier: 2, name: "Firewall", value: `on · ${f.by}`, badge: "", warn: false, what: `${f.by} is switched on, so ${host} answers only on the ports it allows.` }
    : { id: "firewall", tier: 2, name: "Firewall", value: "off", badge: "", warn: false, wait: true, ...firewallOff(f.by, c, m.ssh) });
  rows.push(...portRows(m, c));
  rows.push(...sshRows(m, c));
  rows.push(...smartRows(m, c));
  rows.push(...memoryRows(m, c));
  rows.push(...clockRows(m, c));
  const im = m.images;
  if (im) {
    const k = im.upd.length, skip = im.skip || 0;
    const names = im.upd.slice(0, 3).map((x) => `${x.c} (${x.i})`);
    const list = k <= 3 ? and(names) : `${names.join(", ")} and ${k - 3} more`;
    const looked = `Looked at ${ago(im.at * 1000, now)}.`;
    // `n` and `skip` count images (each once, however many containers run it), not containers.
    const current = (n) => (n === 1 ? `The image the running containers on ${host} came from has no newer build under its tag.`
      : `The ${n} images the running containers on ${host} came from have no newer build under their tags.`);
    const unasked = (n) => `the registry didn't answer, so pingaling can't tell if ${n === 1 ? "it's" : "they're"} current.`;
    // `skip`: images whose registry didn't answer, never counted as current.
    rows.push(k
      ? { id: "images", tier: 2, name: "Container images", value: `${k} newer`, badge: "", warn: false, wait: true,
        what: `${list} ${k === 1 ? "has" : "have"} a newer image under the same tag.${skip ? ` For ${skip} more, ${unasked(skip)}` : ""} Next to each one's compose file on ${host}:`,
        command: "docker compose pull && docker compose up -d" }
      : skip
        ? { id: "images", tier: 2, name: "Container images", value: `couldn't check ${skip}`, badge: "", warn: false,
          what: `${im.n ? `${current(im.n)} For ${skip} more, ` : `For ${skip === 1 ? "the image" : `the ${skip} images`} the running containers on ${host} came from, `}${unasked(skip)} ${looked}` }
        : im.n
          ? { id: "images", tier: 2, name: "Container images", value: "all current", badge: "", warn: false, what: `${current(im.n)} ${looked}` }
          : { id: "images", tier: 2, name: "Container images", value: "nothing to check", badge: "", warn: false,
            what: `No running container on ${host} came from an image under a tag in a registry, so there was nothing to ask about. ${looked}` });
  }
  // The helper's own warnings (1.3.45, helper 1.3.25's health.warn): only while there are some. A count, never
  // their words; where to read them is on the server. A violet dot, never an alert: the helper still reports.
  const wa = m.warn;
  if (wa) {
    const latest = wa.at ? `, the latest ${ago(wa.at * 1000, now)}` : "";
    rows.push({ id: "warnings", tier: 2, name: "Helper warnings", value: `${wa.n} in 24 hours`, badge: "", warn: false, wait: true,
      what: `The server helper on ${host} wrote ${wa.n === 1 ? "a warning" : `${wa.n} warnings`} to its log in the last 24 hours${latest}. `
        + `It still reports, but something it reads on ${host} may need a look. ${wa.j ? "Its log has them:" : "Its report, run by hand, shows any it writes now:"}`,
      command: wa.j ? 'sudo journalctl -u pingaling-helper --since "24 hours ago"' : "sudo pingaling-helper --print > /dev/null" });
  }
  // 1.3.8 (calls.js): the relays, exit node updates, the time zone and certificate renewals.
  rows.push(...callsRows(m, now, c));
  return rows;
}

// SSH's safety (helper 1.3.9): three read-only rows, calm when fine, `wait` (violet) with the change to make by hand
// when not; never alerted. Each change goes in a drop-in that sorts first in /etc/ssh/sshd_config.d (sshd keeps the
// first value it reads), is checked by sshd -t, then reloads SSH (ssh on Debian and Ubuntu, sshd elsewhere).
const SSH_RELOAD = "sudo sshd -t && (sudo systemctl reload ssh || sudo systemctl reload sshd)";
function sshRows(m, c) {
  const s = m.sshd;
  if (!s) return [];
  const host = c.name, rows = [];
  rows.push(s.pw
    ? { id: "sshpw", tier: 2, name: "SSH passwords", value: "on", badge: "", warn: false, wait: true,
      what: `SSH on ${host} takes passwords, which bots guess at all day. First make sure you can sign in with your SSH key (ssh-copy-id from your computer), or you'll lock yourself out. Then switch passwords off:`,
      command: `printf 'PasswordAuthentication no\\nKbdInteractiveAuthentication no\\n' | sudo tee /etc/ssh/sshd_config.d/00-no-passwords.conf && ${SSH_RELOAD}` }
    : { id: "sshpw", tier: 2, name: "SSH passwords", value: "off", badge: "", warn: false, what: `SSH on ${host} takes keys only, never a password.` });
  if (s.root) {
    rows.push(s.root === "yes"
      ? { id: "sshroot", tier: 2, name: "Root login", value: "yes", badge: "", warn: false, wait: true,
        what: `root can sign in over SSH on ${host}${s.pw ? ", with a password too" : ""}. Keys only is safer. First make sure you can sign in as root with your key, or as yourself and use sudo:`,
        command: `echo 'PermitRootLogin prohibit-password' | sudo tee /etc/ssh/sshd_config.d/00-root-keys.conf && ${SSH_RELOAD}` }
      : { id: "sshroot", tier: 2, name: "Root login", value: s.root === "keys" ? "keys only" : s.root === "commands" ? "commands only" : "no", badge: "", warn: false,
        what: s.root === "keys" ? `root signs in over SSH on ${host} with a key only, never a password.`
          : s.root === "commands" ? `root signs in over SSH on ${host} only with a key, and only to run the commands it was given.`
          : `root can't sign in over SSH on ${host}: you sign in as yourself and use sudo.` });
  }
  if (s.guard !== undefined) {
    const install = m.pm === "dnf" ? "sudo dnf install fail2ban && sudo systemctl enable --now fail2ban"
      : "sudo apt install fail2ban && sudo systemctl enable --now fail2ban";
    rows.push(s.guard
      ? { id: "sshguard", tier: 2, name: "Brute-force guard", value: `on · ${s.guard}`, badge: "", warn: false,
        what: `${s.guard} blocks the addresses that keep failing to sign in to ${host}.` }
      : s.pw
        ? { id: "sshguard", tier: 2, name: "Brute-force guard", value: "off", badge: "", warn: false, wait: true,
          what: `Nothing on ${host} blocks the addresses that keep guessing SSH passwords. fail2ban does, with SSH covered from the start:`, command: install }
        // Keys only: calm, nothing to guess.
        : { id: "sshguard", tier: 2, name: "Brute-force guard", value: "off · keys only", badge: "", warn: false,
          what: `SSH on ${host} takes keys only, so password guessing can't get in and a guard isn't needed. One would only cut down the noise of bots trying. To add one anyway:`, command: install });
  }
  return rows;
}

// Open ports (helper 1.3.9's health.ports): what listens on a public address. Calm with only the expected
// ones; a database or the Docker API is a problem (tier 0, amber: anyone who can reach the server can reach it, unless
// the firewall blocks it); an admin page's usual port or anything else unexpected waits (violet) for a look. Never an
// alert. No row without the helper's word.
function portRows(m, c) {
  const pub = m.ports && m.ports.pub;
  if (!Array.isArray(pub)) return [];
  const host = c.name;
  const own = serverPort(c.host);
  const okTcp = new Set([...PORT_OK_TCP, ...(m.ssh ? [m.ssh] : []), ...(own ? [own] : [])]);
  // WireGuard's own port on a WireGuard server, and NetBird's (its WireGuard, 51820 by default) on a NetBird machine (1.3.26).
  const okUdp = new Set([...PORT_OK_UDP, ...(wgKind(c.kind) || c.kind === "netbird" ? [51820] : [])]);
  const label = (x) => (x.t === "udp" ? `${x.p}/udp` : String(x.p));
  const risky = pub.filter((x) => PORT_RISK[x.p]);
  const odd = pub.filter((x) => !PORT_RISK[x.p] && !(x.t === "tcp" ? okTcp : okUdp).has(x.p));
  const list = (xs) => (xs.length <= 3 ? and(xs.map(label)) : `${xs.slice(0, 3).map(label).join(", ")} and ${xs.length - 3} more`);
  // What to keep a port to, in the network's own words (1.3.7).
  const net = c.kind === "netbird" ? "your NetBird network" : wgKind(c.kind) ? "the WireGuard tunnel" : "the tailnet";
  const fix = (xs) => `Bind ${xs.length === 1 ? "it" : "each"} to 127.0.0.1 or ${net} in its own settings (a Docker port: publish it as 127.0.0.1:${xs[0].p}:${xs[0].p}${xs[0].t === "udp" ? "/udp" : ""}), or block ${xs.length === 1 ? "it" : "them"} in the firewall.`;
  const fwOn = !!(m.fw && m.fw.on);
  const names = (xs) => [...new Set(xs.map((x) => `${PORT_RISK[x.p]} (${x.p})`))];
  // With the firewall on, what Docker publishes is still open: Docker's own rules come before ufw's,
  // so ufw never sees it. Anything else may be blocked by the firewall: a look (tier 2), never a problem.
  const sure = risky.filter((x) => !fwOn || x.d);
  const maybe = risky.filter((x) => fwOn && !x.d);
  if (sure.length) {
    const n = names(sure);
    const reach = fwOn ? `${n.length === 1 ? "is" : "are"} published by Docker on every address on ${host}, past the firewall (Docker's rules come before ufw's), so the whole internet can reach ${n.length === 1 ? "it" : "them"}.`
      : `answer${n.length === 1 ? "s" : ""} to the whole internet on ${host}.`;
    const more = [...maybe, ...odd];
    return [{ id: "ports", tier: 0, name: "Open ports", value: n.length === 1 ? `${PORT_RISK[sure[0].p]} open` : `${n.length} open`, badge: "open", warn: true,
      what: `${and(n)} ${reach}${more.length ? ` ${list(more)} answer${more.length === 1 ? "s" : ""} on every address too.` : ""} ${fix(sure)}` }];
  }
  if (maybe.length) {
    const n = names(maybe);
    return [{ id: "ports", tier: 2, name: "Open ports", value: n.length === 1 ? `check ${PORT_RISK[maybe[0].p]}` : `check ${n.length} ports`, badge: "", warn: false, wait: true,
      what: `${and(n)} answer${n.length === 1 ? "s" : ""} on every address on ${host}; your firewall may block ${n.length === 1 ? "it" : "them"}.${odd.length ? ` ${list(odd)} too.` : ""} To be sure, ${fix(maybe).replace(/^B/, "b")}` }];
  }
  if (odd.length) {
    const admin = odd.some((x) => x.t === "tcp" && PORT_ADMIN.includes(x.p));
    return [{ id: "ports", tier: 2, name: "Open ports", value: `check ${odd.length === 1 ? label(odd[0]) : `${odd.length} ports`}`, badge: "", warn: false, wait: true,
      what: `${list(odd)} answer${odd.length === 1 ? "s" : ""} on every address on ${host}. ${admin ? `If ${odd.length === 1 ? "it's" : "one is"} an admin page, keep it to ${net}.`
        : odd.length === 1 ? `If it doesn't need the internet, keep it to ${net}.` : `If they don't need the internet, keep them to ${net}.`} ${fix(odd)}` }];
  }
  // Calm (1.3.8): how many, and each by what it's for ("all expected" alone is too vague), only the
  // ones open: "6 open, all expected"; "SSH (22) · the web (80, 443) · the relay's address check (3478/udp) · Tailscale
  // (41641/udp) · system time and addresses (68, 123, 546, 5353/udp)".
  if (!pub.length) {
    return [{ id: "ports", tier: 2, name: "Open ports", value: "none open", badge: "", warn: false,
      what: `Nothing on ${host} listens on a public address.` }];
  }
  return [{ id: "ports", tier: 2, name: "Open ports", value: pub.length === 1 ? "1 open, as expected" : `${pub.length} open, all expected`,
    badge: "", warn: false, what: `${host} answers only on the ports it needs: ${expectedPorts(pub, m, c, own)}.` }];
}

// The calm Open ports row's list (1.3.8): each expected port open on a public address by what it's for, in one order,
// "SSH (22) · the web (80, 443, 443/udp) · headscale (8443) · the relay's address check (3478/udp) · …". A group's UDP ports
// share one "/udp" at its end, as "68, 123, 546, 5353/udp". Every port portRows calls expected lands in one group.
function expectedPorts(pub, m, c, own) {
  const tcp = (p) => pub.some((x) => x.t === "tcp" && x.p === p);
  const udp = (p) => pub.some((x) => x.t === "udp" && x.p === p);
  const ssh = [...new Set([22, ...(m.ssh ? [m.ssh] : [])])].filter(tcp);
  const web = [80, 443].filter((p) => tcp(p) && !ssh.includes(p));
  const mine = own && tcp(own) && !ssh.includes(own) && !web.includes(own) ? [own] : [];
  const wg = wgKind(c.kind) ? "WireGuard" : c.kind === "netbird" ? "NetBird" : null;
  // 68 and 546 a DHCP client's (its addresses), 5353 mDNS (names on the local network), 123 NTP (the time).
  const sys = [68, 123, 546, 5353].filter(udp);
  const time = sys.includes(123), addr = sys.some((p) => p !== 123);
  const groups = [
    ["SSH", ssh, []],
    ["the web", web, [443].filter(udp)],
    ["headscale", mine, []],
    ["the relay's address check", [], [3478].filter(udp)],
    ["Tailscale", [], [41641].filter(udp)],
    [wg, [], wg ? [51820].filter(udp) : []],
    [time && addr ? "system time and addresses" : time ? "system time" : "system addresses", [], sys],
  ];
  // A no-break space ties each name to its numbers, and a word joiner keeps "/udp" on its number, so the app's paragraph
  // never leaves "(41641/udp)" alone under "Tailscale", nor "udp)" under "3478/" (seen at Extra Large text).
  return groups.filter(([, t, u]) => t.length || u.length)
    .map(([name, t, u]) => `${name}\u00a0(${[...t.sort((a, b) => a - b), ...(u.length ? [`${u.sort((a, b) => a - b).join(", ")}/\u2060udp`] : [])].join(", ")})`)
    .join(" · ");
}

// Programs the kernel stopped for memory today (helper 1.3.9's health.oom): a violet row while any did, with
// the newest one's name when the kernel log said it. a19 says it too, once a day (serverTrouble `oom`). No row at 0.
function memoryRows(m, c) {
  const o = m.oom;
  if (!o || !(o.today > 0)) return [];
  const host = c.name, n = o.today;
  const who = o.last ? `${o.last}${n > 1 ? ` (the newest of ${n})` : ""}` : n === 1 ? "a program" : `${n} programs`;
  // The newest one hit its own container's or service's memory limit (`cg`), not the server running out.
  return [{ id: "memory", tier: 2, name: "Memory", value: `${n} program${n === 1 ? "" : "s"} stopped`, badge: "", warn: false, wait: true,
    what: o.cg ? `${o.last ? who : "A program"} hit the memory limit set for its container or service on ${host} today, so the kernel stopped it. Raise that limit, or find what grew:`
      : `${host} ran out of memory today, and the kernel stopped ${who} to free some. Add memory or swap, or find what grew:`,
    command: "sudo journalctl -k -g 'Killed process' --since today" }];
}

// The clock (helper 1.3.9's health.clock): in sync with network time, or not (certificates and sign-ins can
// fail on a clock that drifts).
function clockRows(m, c) {
  const k = m.clock;
  if (!k) return [];
  const host = c.name;
  // Syncing switched off reads "not syncing" at once (after timedatectl set-ntp false
  // the kernel still said synchronized for hours, and the row said "in sync").
  return [k.sync && k.ntp !== false
    ? { id: "clock", tier: 2, name: "Clock", value: "in sync", badge: "", warn: false, what: `${host}'s clock is in sync with network time.` }
    : { id: "clock", tier: 2, name: "Clock", value: "not syncing", badge: "", warn: false, wait: true,
      what: k.ntp ? `${host}'s clock is set to sync with network time but isn't in sync, so it may drift, and certificates and sign-ins can fail. Switch syncing on again:`
        : `${host}'s clock doesn't sync with network time, so it drifts, and certificates and sign-ins can fail. Switch syncing on:`,
      command: "sudo timedatectl set-ntp true" }];
}

// The disks' own health (helper 1.3.9): good (calm), watch (`wait`: wearing, back up now), failing (tier 0, warn: a
// problem, alerted as a19 like a full disk, serverTrouble), or not checked (no smartmontools, with how to install it).
// No row without real disks (a virtual one has no SMART data).
function smartRows(m, c) {
  const s = m.smart;
  if (!s) return [];
  const host = c.name;
  if (s.none) {
    return [{ id: "diskhealth", tier: 2, name: "Disk health", value: "not checked", badge: "", warn: false,
      what: `smartmontools isn't installed on ${host}, so pingaling can't read its disks' health. Install it:`,
      command: m.pm === "dnf" ? "sudo dnf install smartmontools" : "sudo apt install smartmontools" }];
  }
  const disks = s.disks || [];
  const bad = disks.find(smartFails);
  if (bad) {
    return [{ id: "diskhealth", tier: 0, name: "Disk health", value: "failing", badge: "failed", warn: true,
      what: bad.ok === false ? `${bad.n} fails its own health check (SMART). Back up ${host} now, then replace the drive.`
        : `${bad.n} reports a critical warning (SMART). Back up ${host} now, then replace the drive.` }];
  }
  const worn = disks.find(smartWears);
  if (worn) {
    const sectors = (n, k) => `${n} ${k} sector${n === 1 ? "" : "s"}`;
    const value = (worn.re || 0) > 0 ? `watch: ${sectors(worn.re, "reallocated")}` : (worn.pend || 0) > 0 ? `watch: ${sectors(worn.pend, "pending")}` : `watch: ${worn.used}% worn`;
    const why = (worn.re || 0) > 0 ? `has ${sectors(worn.re, "reallocated")}` : (worn.pend || 0) > 0 ? `has ${sectors(worn.pend, "pending")}`
      : `has used ${worn.used}% of its rated life`;
    return [{ id: "diskhealth", tier: 2, name: "Disk health", value, badge: "", warn: false, wait: true,
      what: `${worn.n} ${why}: the drive is wearing out. Back up ${host} now, and plan to replace the drive.` }];
  }
  return [{ id: "diskhealth", tier: 2, name: "Disk health", value: "good", badge: "", warn: false,
    what: disks.length === 1 ? `${host}'s disk passes its own health check (SMART), with no worn or failing sectors.`
      : `${host}'s ${disks.length} disks pass their own health check (SMART), with no worn or failing sectors.` }];
}

// The server's own port, from its address (headscale's server_url, `c.host`): the one it names, else 443 (80 for
// http). Null without one.
function serverPort(host) {
  try {
    const u = new URL(host);
    return u.port ? Number(u.port) : u.protocol === "http:" ? 80 : 443;
  } catch {
    return null;
  }
}

// A firewall that's off: what to allow before it goes on (one line that allowed 443 and switched
// ufw on could cut a server off). On headscale, the allow lines alone, from its own port and, when its checks found
// the built-in relay, 3478/udp for the relay's STUN; switching it on is said in words, after a check. Elsewhere (a
// WireGuard server's peers come in on its own port) the words alone, no command.
// SSH: ufw's OpenSSH and firewalld's ssh are port 22 alone, so an sshd on another port (`ssh`,
// the helper's `onetap.ssh`, 1.3.8) gets its own allow line; an older helper or no answer: "22 unless you changed it".
// 443 (Let's Encrypt renews over plain HTTP) adds 80/tcp. The port is the server's address's: a router that forwards
// it to another port on the server needs that one instead.
function firewallOff(by, c, ssh = null) {
  const host = c.name;
  const port = c.kind === "headscale" || c.kind === "demo" ? serverPort(c.host) : null;
  const ownSsh = ssh && ssh !== 22 ? ssh : null;
  // ufw: SSH's port among the rest. firewalld: its own zone lets SSH in on 22 by itself, so only another port is listed.
  const sshPort = ssh ? `SSH's port (${ssh}/tcp)` : "SSH's port (22 unless you changed it)";
  const fwdLead = ssh === 22 ? "It lets SSH in by itself" : ownSsh ? `It lets SSH in by itself on port 22 only, but SSH answers on ${ownSsh} here`
    : "It lets SSH in by itself on port 22";
  const fwdSsh = ownSsh ? [`${ownSsh}/tcp for SSH`] : [];
  const fwdIf = ssh ? "" : ", plus SSH's port if you changed it";
  if (!port) {
    const wg = wgKind(c.kind);
    const ports = wg ? "WireGuard's port (51820/udp unless you changed it)" : "every port it answers on";
    const lock = wg ? (ownSsh ? ", or you'll lock yourself and every peer out" : ", or you'll lock every peer out") : ownSsh ? ", or you'll lock yourself out" : "";
    return { what: by === "ufw"
      ? `ufw is installed on ${host} but switched off. Before you switch it on, allow ${sshPort} and ${ports}, or you'll lock ${wg ? "yourself and every peer" : "yourself"} out.`
      : `firewalld is installed on ${host} but stopped. ${fwdLead}; before you start it, allow ${and([...fwdSsh, ports])}${fwdIf}${lock}.` };
  }
  // The built-in relay: known from the checks the network's setup found (`derp`), on for the demo, else an "if".
  const relay = c.kind === "demo" ? true : Array.isArray(c.checks) ? c.checks.includes("derp") : null;
  const http = port === 443;
  const ports = [`the ports headscale answers on (${port}/tcp${relay ? " and 3478/udp" : relay === null ? ", and 3478/udp if it runs its own relay" : ""})`,
    ...(http ? ["80/tcp for certificate renewals"] : [])];
  const forwarded = `If your router forwards ${port} to another port on ${host}, allow that one instead.`;
  if (by === "ufw") {
    return {
      what: `ufw is installed on ${host} but switched off. Before you switch it on, allow ${and([sshPort, ...ports])}, or you'll lock yourself out. ${forwarded} Check them with sudo ufw show added, then run sudo ufw enable.`,
      command: [ownSsh ? `sudo ufw allow ${ownSsh}/tcp` : "sudo ufw allow OpenSSH", `sudo ufw allow ${port}/tcp`, ...(http ? ["sudo ufw allow 80/tcp"] : []),
        ...(relay ? ["sudo ufw allow 3478/udp"] : [])].join(" && "),
    };
  }
  return {
    what: `firewalld is installed on ${host} but stopped. ${fwdLead}; before you start it, allow ${and([...fwdSsh, ...ports])}${fwdIf}${ownSsh ? ", or you'll lock yourself out" : ""}. ${forwarded} Check them with sudo firewall-offline-cmd --list-all, then run sudo systemctl enable --now firewalld.`,
    command: [...(ownSsh ? [`sudo firewall-offline-cmd --add-port=${ownSsh}/tcp`] : []), `sudo firewall-offline-cmd ${http ? "--add-service=https" : `--add-port=${port}/tcp`}`,
      ...(http ? ["sudo firewall-offline-cmd --add-service=http"] : []), ...(relay ? ["sudo firewall-offline-cmd --add-port=3478/udp"] : [])].join(" && "),
  };
}

// The Upkeep tile's line from the server's health: its first trouble
// ("Disk 91% full", amber) and whether a reboot waits. Nothing while silent.
// `old`: for an app before 1.3.4, which has no Disk health row, a failing disk isn't the line.
export function upkeepFlags(m, old = false) {
  if (!m || m.stale) return { issue: null, reboot: false };
  const i = m.issues.filter((x) => !(old && (m.issues134 || [m.smartIssue]).includes(x)))[0];
  return { issue: i ? i[0].toUpperCase() + i.slice(1) : null, reboot: !!m.reboot };
}

// Upkeep's headscale row with the helper's update command (helper
// 1.1.0): the command to copy while an update waits (with --to for a newer
// minor, which it asks a typed y for), what it does, and how the last update
// or rollback went (`line`, amber when `warn`). `v`: the row (installed,
// latest, update); `last`: helperUpdate's.
export function helperUpdateView(v, last, c, now = Date.now()) {
  const minor = (x) => String(x).split(".").slice(0, 2).join(".");
  const newMinor = v.update && minor(v.installed) !== minor(v.latest);
  return {
    host: c.name,
    command: v.update && VER_RE.test(String(v.latest)) ? `sudo pingaling-helper update headscale${newMinor ? ` --to ${v.latest}` : ""}` : null,
    what: newMinor
      ? `A newer version than ${minor(v.installed)}: read its notes first, since it can change headscale's config. The helper asks before it goes on, backs up, installs, checks headscale came back, and rolls back on its own if it didn't.`
      : "It backs up, installs, checks headscale came back, and rolls back on its own if it didn't.",
    last: lastUpdateView(last, c, now),
  };
}

const olderVer = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};
function lastUpdateView(u, c, now) {
  if (!u) return null;
  const at = u.at * 1000, day = dateText(at, now, c);
  // One "running" for over half an hour stopped partway (the server went down).
  const stuck = u.state === "running" && now - at > 30 * 60e3;
  if (stuck) {
    return { at, from: u.from || null, to: u.to, ok: false, running: false, detail: null, backup: u.backup || null, warn: true,
      line: `Last update, ${day}: the update to ${u.to} stopped partway. On ${c.name}, sudo pingaling-helper status says how headscale is.` };
  }
  const running = u.state === "running";
  // A rollback goes to an older version (from the app since helper 1.1.2, or by hand).
  const back = running && VER_RE.test(u.from || "") && olderVer(u.to, u.from);
  const line = running ? (back ? `Rolling back ${u.from} → ${u.to} now.` : `Updating ${u.from} → ${u.to} now.`)
    : u.ok && /^put back /.test(u.detail || "") ? `Last change, ${day}: ${u.detail}.`
    : u.ok ? `Last update, ${day}: ${u.from ? `${u.from} → ` : ""}${u.to}, ${u.detail || "healthy"}.`
    : `Last update, ${day}: ${sentence(u.detail) || `${u.to} didn't finish.`}`;
  return { at, from: u.from || null, to: u.to, ok: running ? null : u.ok, running, detail: u.detail || null, backup: u.backup || null, line, warn: !running && u.ok === false };
}

const and = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// a19's trouble (1.1, alerts.js "server.trouble"): the disk past DISK_WARN,
// what isn't running (unit names without ".service"), and a nightly backup
// that failed. `keys` name each one, so a new kind can be told from one
// already said ("disk", "svc:nginx", "backup"). Not a backup that is only
// late, and never a reboot waiting: that stays a note. The caller decides
// whether the report can be trusted (stale, the server down). `open`: the
// keys already said; with "disk" among them the disk stays trouble until it
// is under DISK_CLEAR (80%), not just under DISK_WARN.
export function serverTrouble(m, open = []) {
  const out = { keys: [], disk: null, down: [], backup: false, smart: [] };
  if (!m) return out;
  const line = open.includes("disk") ? DISK_CLEAR : DISK_WARN;
  if (m.disk != null && m.disk >= line) { out.disk = m.disk; out.keys.push("disk"); }
  out.down = [...new Set(m.down.map(unitWord))];
  out.keys.push(...out.down.map((n) => `svc:${n}`));
  if (m.backupIs === "failed") { out.backup = true; out.keys.push("backup"); }
  // 1.3.21: a disk failing its own health check (SMART), by name.
  out.smart = (m.smartFailing || []).slice();
  out.keys.push(...out.smart.map((n) => `smart:${n}`));
  // Programs the kernel stopped for memory today. The helper counts by the server's day, so the key lasts
  // the day: said once a day at most, and it clears quietly at midnight (index.js checkTrouble, `QUIET_KEYS`).
  out.oom = m.oom && m.oom.today > 0 ? { today: m.oom.today, ...(m.oom.last ? { last: m.oom.last } : {}) } : null;
  if (out.oom) out.keys.push("oom");
  return out;
}
// The a19 keys that are 1.3.4's (a failing disk, memory): an a19 of only these goes only to an app that knows
// `app134` (index.js checkTrouble's `onlySmart`, appchan knowsRow); `oom` clears without a healthy (`QUIET_KEYS`).
export const keys134 = (k) => k.startsWith("smart:") || k === "oom";
export const QUIET_KEYS = ["oom"];

// a19's lines, one per kind of trouble: "homelab's disk is 91% full.",
// "headscale stopped on homelab.", "The nightly backup on homelab failed."
export function troubleLines(d, c) {
  const lines = [];
  if (d.disk != null) lines.push(`${c.name}'s disk is ${d.disk}% full.`);
  const names = d.down || [];
  if (names.length) {
    lines.push(names.length <= 3 ? `${and(names)} stopped on ${c.name}.` : `${names.length} services stopped on ${c.name}: ${names.slice(0, 3).join(", ")}…`);
  }
  if (d.backup) lines.push(`The nightly backup on ${c.name} failed.`);
  const sm = d.smart || [];
  if (sm.length) lines.push(`${and(sm)} on ${c.name} ${sm.length === 1 ? "is" : "are"} failing ${sm.length === 1 ? "its" : "their"} own health check (SMART). Back ${sm.length === 1 ? "it" : "them"} up now.`);
  const o = d.oom;
  if (o && o.today > 0) {
    lines.push(o.cg
      ? `${o.last || "A program"} on ${c.name} hit its container's or service's memory limit, so the kernel stopped it${o.today > 1 ? ` (${o.today} today)` : ""}.`
      : `${c.name} ran out of memory: the kernel stopped ${o.last || (o.today === 1 ? "a program" : `${o.today} programs`)} to free some${o.last && o.today > 1 ? ` (${o.today} today)` : ""}.`);
  }
  return lines;
}

// The daily check's lines for the server's own trouble: a
// disk filling up, services down, a nightly backup that failed or didn't
// run. A reboot waiting isn't trouble: it is a
// note, said on an all-clear too (`notes`). Nothing while the helper is
// silent (the daily check says that itself, helper_silent).
export function serverDayLines(m, c) {
  if (!m || m.stale) return { problems: [], notes: [] };
  const problems = [];
  if (m.disk != null && m.disk >= DISK_WARN) problems.push(`${c.name}'s disk is ${m.disk}% full.`);
  if (m.down.length) {
    const names = m.down.map(unitWord);
    problems.push(names.length <= 3
      ? `${and(names)} ${names.length === 1 ? "is down" : "are down"} on ${c.name}.`
      : `${names.length} services are down on ${c.name}: ${names.slice(0, 3).join(", ")}…`);
  }
  if (m.backupIs === "failed") problems.push(`Last night's backup on ${c.name} failed.`);
  else if (m.backupIs === "late") problems.push(`No backup on ${c.name} last night.`);
  const sm = m.smartFailing || [];
  if (sm.length) problems.push(`${and(sm)} on ${c.name} ${sm.length === 1 ? "is" : "are"} failing ${sm.length === 1 ? "its" : "their"} own health check (SMART).`);
  return { problems, notes: m.reboot ? [`${c.name} wants a reboot for ${m.rebootFor}.`] : [] };
}

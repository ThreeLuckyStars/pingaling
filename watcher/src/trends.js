// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Longer trends (1.3.7, Health's trend pages and the checks' 30 days; pingaling Pro in the app): a row a
// day for the last 30 days. Each check's response time (the day's hourly readings: lowest, average, highest, and how
// many checks it missed), the disk's percent, the memory free (lowest, average, highest), the uptime and the
// server's boot time.
//
// Kept in `recent.trend`, which the cron writes every tick anyway, so it costs no KV write of its
// own, and no read: the tick already holds `recent`, the hours and the helper's report.
//
//   { v: 1, sig, t: {d, lo, sum, n, hi, tot, disk, boot}, k: [{d, c: {health: [lo, avg, hi, missed]}, disk, mem: [lo, avg, hi], tot, up, boot}] }
//
// `d` is the UTC day number (as `boxnodes.diskDays`). `t` is today's helper readings so far, one per tick while the
// helper is fresh (memory in MB, the disk's percent and boot time as last read); `k` the finished days, oldest
// first, the last 30. A day is finished on the first tick after it: its checks from `recent.hours` (kept 7 days, so
// a day missed while the watcher wasn't running is still finished when it next runs, within the week), its helper
// readings from `t`, its uptime from the outages. The first tick after an update finishes the 6 whole days the hours
// still hold, so the checks' week shows at once; the disk's month comes from `diskDays` until the rows have it.
// `sig` is the network's (config netSigOf): another network starts over.
//
// Only the public watcher keeps them (the personal edition has no app trends), never the demo, whose month is made
// up here (demoTrends).
import { isoHour } from "./time.js";

export const TREND_DAYS = 30;
const DAY = 864e5;
// The finished days `recent.hours` holds whole (168 hours: today's part and the 6 days before it, whole).
const HOURS_DAYS = 6;
const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const r1 = (x) => Math.round(x * 10) / 10;
const dayOf = (ms) => Math.floor(ms / DAY);
const isoDay = (d) => new Date(d * DAY).toISOString().slice(0, 10);

// One check's day from the hours: [lo, avg, hi, missed] of its hourly readings (ms, one decimal), or null with
// nothing measured and nothing missed. `reading` is the hour's reading (index.js hourReading): the box's own speed.
function checkDay(hours, d, key, reading, toHour = 24) {
  const xs = [];
  let missed = 0;
  for (let h = 0; h < toHour; h++) {
    const b = hours && hours[isoHour(d * DAY + h * 3600e3)];
    const s = b && b[key];
    if (!s || !s.n) continue;
    missed += s.fail || 0;
    const r = reading(s);
    if (r && num(r.avg) != null) xs.push(r.avg);
  }
  if (!xs.length && !missed) return null;
  if (!xs.length) return [null, null, null, missed];
  return [r1(Math.min(...xs)), r1(xs.reduce((a, x) => a + x, 0) / xs.length), r1(Math.max(...xs)), missed];
}

// Every check key the hours of day `d` hold.
function keysOf(hours, d) {
  const ks = new Set();
  for (let h = 0; h < 24; h++) {
    const b = hours && hours[isoHour(d * DAY + h * 3600e3)];
    if (b) for (const k of Object.keys(b)) ks.add(k);
  }
  return [...ks].sort();
}

function checksDay(hours, d, reading, toHour = 24) {
  const c = {};
  for (const k of keysOf(hours, d)) {
    const v = checkDay(hours, d, k, reading, toHour);
    if (v) c[k] = v;
  }
  return Object.keys(c).length ? c : null;
}

// The core outages' share of [from, to): `history` as the state keeps it ({kind, at, ms}, `at` its end), and one
// under way since `downSince`. 100 with none.
export function upPct(history, downSince, from, to) {
  if (!(to > from)) return null;
  const spans = (history || []).filter((h) => h && h.kind === "core" && num(h.at) != null && num(h.ms) != null).map((h) => [h.at - h.ms, h.at]);
  if (num(downSince) != null) spans.push([downSince, to]);
  const down = spans.reduce((a, [s, e]) => a + Math.max(0, Math.min(e, to) - Math.max(s, from)), 0);
  return Math.max(0, Math.round((100 - (Math.min(down, to - from) / (to - from)) * 100) * 100) / 100);
}

// The helper's report as the tick sees it, when it's fresh: {mem, tot, disk, boot}, each null where it has none.
export function helperNow(box, now, staleMs) {
  const h = box && box.health;
  if (!h || !box.helperAt || now - box.helperAt > staleMs) return null;
  const tot = int(h.memTotal, 1, 1e7), mem = tot ? int(h.memAvail, 0, 1e7) : null;
  const out = { mem, tot: mem != null ? tot : null, disk: int(h.disk, 0, 100), boot: int(h.boot, 1e9, 4e9) };
  return out.mem == null && out.disk == null && out.boot == null ? null : out;
}

const validT = (t) => !!t && Number.isInteger(t.d) && t.d > 0;
const validRow = (x) => !!x && Number.isInteger(x.d) && x.d > 0;

// Today's readings with this tick's added.
function addReading(t, day, r) {
  const n = validT(t) && t.d === day ? { ...t } : { d: day };
  if (!r) return n;
  if (r.mem != null) {
    n.lo = n.lo == null ? r.mem : Math.min(n.lo, r.mem);
    n.hi = n.hi == null ? r.mem : Math.max(n.hi, r.mem);
    n.sum = (n.sum || 0) + r.mem;
    n.n = (n.n || 0) + 1;
    n.tot = r.tot;
  }
  if (r.disk != null) n.disk = r.disk;
  if (r.boot != null) n.boot = r.boot;
  return n;
}

// A finished day's row: its checks from the hours, its helper readings from `t` when they're that day's.
function finish(d, { hours, reading, t, history, downSince }) {
  const row = { d };
  const c = checksDay(hours, d, reading);
  if (c) row.c = c;
  if (validT(t) && t.d === d) {
    if (t.n) { row.mem = [t.lo, Math.round(t.sum / t.n), t.hi]; row.tot = t.tot; }
    if (t.disk != null) row.disk = t.disk;
    if (t.boot != null) row.boot = t.boot;
  }
  if (c) row.up = upPct(history, downSince, d * DAY, (d + 1) * DAY);
  return Object.keys(row).length > 1 ? row : null;
}

// `recent.trend` after this tick. `hours`: `recent.hours` with this tick's in it; `reading`: index.js hourReading;
// `helper`: helperNow's answer (null while the helper is quiet or there's none); `history`, `downSince`: the
// state's outages and one under way; `sig`: the network's.
export function trendTick(prev, { now, hours, reading, helper, history, downSince, sig }) {
  const day = dayOf(now);
  const same = prev && prev.v === 1 && prev.sig === sig;
  const kept = same && Array.isArray(prev.k) ? prev.k.filter(validRow) : [];
  const t = same && validT(prev.t) ? prev.t : null;
  const have = new Set(kept.map((x) => x.d));
  const rows = [...kept];
  // The days the hours hold whole, and the day `t` kept (it may be older, after a quiet spell), each once.
  const todo = new Set();
  for (let d = day - HOURS_DAYS; d < day; d++) todo.add(d);
  if (t && t.d < day) todo.add(t.d);
  for (const d of [...todo].sort((a, b) => a - b)) {
    if (have.has(d) || d <= day - TREND_DAYS) continue;
    const row = finish(d, { hours, reading, t, history, downSince });
    if (row) rows.push(row);
  }
  rows.sort((a, b) => a.d - b.d);
  return { v: 1, ...(sig !== undefined ? { sig } : {}), t: addReading(t, day, helper), k: rows.filter((x) => x.d > day - TREND_DAYS && x.d < day) };
}

// `GET /api/v1/trends`'s rows, oldest first, today last (`today: true`, so far): what `recent.trend` keeps, today's
// from the hours and `t`, and the disk's days from `diskDays` where a row has none (a watcher that just updated).
// `drop`: check keys to leave out (a WireGuard server's `health` is its helper's report: no response times).
export function trendRows(trend, { now, hours, reading, helper, history, downSince, diskDays, sig, drop = [] }) {
  const day = dayOf(now);
  const ok = trend && trend.v === 1 && trend.sig === sig;
  const by = new Map();
  for (const x of ok && Array.isArray(trend.k) ? trend.k : []) if (validRow(x) && x.d > day - TREND_DAYS && x.d < day) by.set(x.d, { ...x });
  // Today so far: the checks from today's hours, the helper's readings from `t` and this read.
  const t = addReading(ok && validT(trend.t) && trend.t.d === day ? trend.t : null, day, null);
  const today = { d: day };
  const hourNow = Math.floor((now - day * DAY) / 3600e3) + 1;
  const c = checksDay(hours, day, reading, hourNow);
  if (c) { today.c = c; today.up = upPct(history, downSince, day * DAY, now); }
  if (t.n) { today.mem = [t.lo, Math.round(t.sum / t.n), t.hi]; today.tot = t.tot; }
  else if (helper && helper.mem != null) { today.mem = [helper.mem, helper.mem, helper.mem]; today.tot = helper.tot; }
  const disk = helper && helper.disk != null ? helper.disk : t.disk;
  if (disk != null) today.disk = disk;
  const boot = helper && helper.boot != null ? helper.boot : t.boot;
  if (boot != null) today.boot = boot;
  by.set(day, today);
  for (const x of Array.isArray(diskDays) ? diskDays : []) {
    if (!x || !Number.isInteger(x.d) || x.d <= day - TREND_DAYS || x.d > day || int(x.p, 0, 100) == null) continue;
    const row = by.get(x.d) || { d: x.d };
    if (row.disk == null) row.disk = x.p;
    by.set(x.d, row);
  }
  const pingOf = (v) => (Array.isArray(v) ? { lo: v[0] ?? null, avg: v[1] ?? null, hi: v[2] ?? null, missed: int(v[3], 0, 1e6) ?? 0 } : null);
  return [...by.values()].sort((a, b) => a.d - b.d).map((x) => {
    const ping = {};
    for (const [k, v] of Object.entries(x.c || {})) if (!drop.includes(k)) { const p = pingOf(v); if (p) ping[k] = p; }
    const mem = Array.isArray(x.mem) && x.mem.length === 3 ? { lo: x.mem[0], avg: x.mem[1], hi: x.mem[2] } : null;
    return {
      date: isoDay(x.d),
      ...(x.d === day ? { today: true } : {}),
      ping: Object.keys(ping).length ? ping : null,
      diskPct: x.disk ?? null,
      memFreeMB: mem,
      memTotalMB: mem ? x.tot ?? null : null,
      upPct: x.up ?? null,
      bootAt: x.boot ? x.boot * 1000 : null,
    };
  });
}

// The demo's month (App Review guideline 2.1: the Pro trend pages show on the demo), made up by the clock, as its helper's
// readings are (sources/demo.js): each check steady (server 14 ms, relay 15, admin 19) but for a slow day 9 days ago
// and a smaller bump 4 days ago; the disk climbing half a point a day to today's 41% (demoDiskDays' line, the month
// long); about 2.1 GB of 3.8 free; the demo's one 6-minute outage 15 days ago; and a restart 3 days into this 30-day
// stretch of the demo's boot clock (demoHealth's `boot`).
export function demoTrends(now = Date.now(), boot = null) {
  const day = dayOf(now);
  const wob = (i, k) => [0, 1, 0, -1, 0, 1, 2, 0, -1, 1][(i * 3 + k) % 10];
  const ping = (i, base, k) => {
    const bump = i === 20 ? 26 : i === 25 ? 12 : 0;
    const avg = base + wob(i, k) * 0.6 + bump * 0.45;
    return { lo: r1(base - 1.5 + wob(i, k + 1) * 0.3), avg: r1(avg), hi: r1(base + 4 + wob(i, k + 2) + bump), missed: i === 20 && k === 0 ? 2 : 0 };
  };
  return Array.from({ length: TREND_DAYS }, (_, i) => {
    const d = day - (TREND_DAYS - 1) + i;
    const today = i === TREND_DAYS - 1;
    const free = 2100 + wob(i, 3) * 70;
    const b = boot && d * DAY + DAY > boot * 1000 ? boot : boot ? boot - 30 * 86400 : null;
    return {
      date: isoDay(d), ...(today ? { today: true } : {}),
      ping: { health: ping(i, 14, 0), derp: ping(i, 15, 1), admin: ping(i, 19, 2) },
      diskPct: 41 - Math.floor((TREND_DAYS - 1 - i) / 2),
      memFreeMB: { lo: free - 420 - wob(i, 4) * 40, avg: free, hi: free + 310 }, memTotalMB: 3800,
      upPct: i === TREND_DAYS - 16 ? 99.58 : 100,
      bootAt: b ? b * 1000 : null,
    };
  });
}

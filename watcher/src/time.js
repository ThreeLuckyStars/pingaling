// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Time in the watcher's own zone. The phone tells the watcher
// its time zone and clock style (POST /api/v1/prefs); until it does, UTC and
// 12-hour. Every "local" decision (the daily run's day and hour, a month's
// bounds, "3:12 AM" in an alert) is made here, from conf().tz and
// conf().clock, so no part of the watcher assumes a zone.
//
// And the words every public alert uses: times ("3:12 AM", another
// day's "Oct 23, 11:50 PM"), durations ("18 min", "2 h 5 min", "3 days"),
// ranges ("3:12 to 3:30 AM") and several names in one title ("a, b, c +2").
import { conf } from "./config.js";

// One formatter per zone and shape: building an Intl.DateTimeFormat is the
// slow part, and a tick asks for the same few many times.
const fmts = new Map();
function fmt(tz, key, opts) {
  const k = `${tz}|${key}`;
  let f = fmts.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts });
    fmts.set(k, f);
  }
  return f;
}
const parts = (f, ms) => Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));

// Local wall clock in `tz`, plus the local calendar day ("2026-10-23").
// Everything about the daily run is decided in local terms, which is what
// keeps it right across both DST changeovers without a second cron.
// The same instant is asked about many times a request (each clockText asks
// for `now`'s day; a sites list for each site's), and formatToParts is the
// costly part, so answers are kept by zone and instant: a pure function's,
// the same every time. A copy each time, so no caller can change another's.
const partsMemo = new Map();
const PARTS_KEEP = 512;
export function localParts(ms, tz = conf().tz) {
  const k = `${tz}|${ms}`;
  let v = partsMemo.get(k);
  if (!v) {
    const p = parts(fmt(tz, "parts", { hour: "numeric", minute: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }), ms);
    v = { hour: Number(p.hour), minute: Number(p.minute), day: `${p.year}-${p.month}-${p.day}` };
    if (partsMemo.size >= PARTS_KEEP) partsMemo.clear();
    partsMemo.set(k, v);
  }
  return { ...v };
}

// Whether a zone name is one Intl knows ("America/Chicago", "UTC").
export function validZone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// The zone's offset from UTC at an instant, in ms (New York in summer: -4 h).
function offsetAt(ms, tz) {
  const p = parts(fmt(tz, "full", { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }), ms);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return wall - Math.floor(ms / 1000) * 1000;
}

// The UTC instant of local midnight on the 1st of month `m` (1-12) of year
// `y` in `tz`: start from UTC midnight, correct by the zone's offset there,
// then once more by the offset at the corrected instant, which differs only
// when a DST change falls between the two. A zone whose clocks skip midnight
// itself has no 00:00 that day; its day then starts at the first minute that
// exists, found a quarter hour at a time (every real offset is a multiple of
// 15 minutes).
export function zonedMidnight(y, m, tz = conf().tz) {
  const guess = Date.UTC(y, m - 1, 1);
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz);
  const want = `${y}-${String(m).padStart(2, "0")}-01`;
  for (let i = 0; i < 12 && localParts(t, tz).day < want; i++) t += 15 * 60e3;
  for (let i = 0; i < 12 && localParts(t - 15 * 60e3, tz).day === want; i++) t -= 15 * 60e3;
  return t;
}

// 1.3.36 (quiet hours, the weekly recap): a local calendar day's weekday, 0 Sunday to 6 Saturday, and the
// day `n` days on ("2026-12-06", 1 → "2026-12-07"). Calendar arithmetic only, the same in every zone.
const dayUTC = (day) => { const [y, m, d] = String(day).split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const weekdayOf = (day) => new Date(dayUTC(day)).getUTCDay();
export const addDays = (day, n) => new Date(dayUTC(day) + n * 86400e3).toISOString().slice(0, 10);
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const wallKey = (ms, tz) => { const p = localParts(ms, tz); return `${p.day} ${hhmm(p.hour * 60 + p.minute)}`; };

// The UTC instant a local wall clock in `tz` reads `day` at `minute` past midnight (0-1439), as zonedMidnight finds a
// 1st's: corrected by the zone's offset twice. A time a spring-forward skips is the first minute that exists after it
// (2:30 AM on that day is 3:00 AM); a time a fall-back repeats is usually the first of the two.
export function zonedAt(day, minute, tz = conf().tz) {
  const guess = dayUTC(day) + minute * 60e3;
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz);
  const want = `${day} ${hhmm(minute)}`;
  for (let i = 0; i < 12 && wallKey(t, tz) < want; i++) t += 15 * 60e3;
  for (let i = 0; i < 15 && wallKey(t - 60e3, tz) >= want; i++) t -= 60e3;
  return t;
}

// A month ("2026-10") from its first local midnight to the next one's.
export function monthBounds(month, tz = conf().tz) {
  const [y, m] = month.split("-").map(Number);
  return { start: zonedMidnight(y, m, tz), end: m === 12 ? zonedMidnight(y + 1, 1, tz) : zonedMidnight(y, m + 1, tz) };
}

// The clock's own options: 24-hour when the phone uses it.
const cycle = (c) => (c.clock === "24h" ? { hourCycle: "h23" } : {});

// "3:12 AM", or "03:12" on a 24-hour phone; a time on another local day than
// `now` adds the date: "Oct 23, 11:50 PM".
export function clockText(ms, now = Date.now(), c = conf()) {
  const other = localParts(ms, c.tz).day !== localParts(now, c.tz).day;
  const o = { hour: "numeric", minute: "2-digit", ...cycle(c), ...(other ? { month: "short", day: "numeric" } : {}) };
  // Some ICU builds put a narrow no-break space before AM/PM; the words are
  // matched by Shortcuts and by rangeText, so it is always a plain one here.
  return fmt(c.tz, `clock|${c.clock}|${other}`, o).format(new Date(ms)).replace(/[\u202f\u00a0]/g, " ");
}

// "18 min" under an hour; "2 h" or "2 h 5 min" under a day; then "1 day",
// "3 days". Never "0 min": a minute is the least it says.
export function durText(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) {
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  const d = Math.floor(m / (24 * 60));
  return `${d} day${d === 1 ? "" : "s"}`;
}

// "3:12 to 3:30 AM" when both ends share AM or PM on one day; otherwise each
// end whole: "11:50 PM to 12:10 AM".
export function rangeText(from, to, now = Date.now(), c = conf()) {
  const a = clockText(from, now, c), b = clockText(to, now, c);
  const sameDay = localParts(from, c.tz).day === localParts(to, c.tz).day;
  const half = (s) => (/ (AM|PM)$/.exec(s) || [])[1];
  if (sameDay && half(a) && half(a) === half(b)) return `${a.replace(/ (AM|PM)$/, "")} to ${b}`;
  return `${a} to ${b}`;
}

// "Tue 6 AM" this week, "Oct 6" before that, in the watcher's zone.
export function weekdayHour(ms, c = conf()) {
  if (c.clock === "24h") {
    const p = parts(fmt(c.tz, "wdh24", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), ms);
    return `${p.weekday} ${p.hour}:${p.minute}`;
  }
  return new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "numeric", timeZone: c.tz });
}

// "Oct 23" (with the year when it is not this year's).
export function dateText(ms, now = Date.now(), c = conf()) {
  const y = (t) => localParts(t, c.tz).day.slice(0, 4);
  const o = { month: "short", day: "numeric", ...(y(ms) !== y(now) ? { year: "numeric" } : {}) };
  return fmt(c.tz, `date|${y(ms) !== y(now)}`, o).format(new Date(ms));
}

// "2026-09-18T20": the UTC hour an instant falls in, as `recent.hours` and
// the sites' hourly counts key it. A chart asks for the same 24-168 hours on
// every load, so each hour's key is kept once made; the same string as
// new Date(ms).toISOString().slice(0, 13), which anything else still gets.
const hourMemo = new Map();
export function isoHour(ms) {
  // Outside Date's range (±8.64e15 ms) or not a number: Date's own answer (or its RangeError).
  if (typeof ms !== "number" || !(Math.abs(ms) <= 8.64e15)) return new Date(ms).toISOString().slice(0, 13);
  const t = Math.trunc(ms);
  const h = Math.floor(t / 3600e3);
  let s = hourMemo.get(h);
  if (s === undefined) {
    s = new Date(t).toISOString().slice(0, 13);
    if (hourMemo.size >= PARTS_KEEP) hourMemo.clear();
    hourMemo.set(h, s);
  }
  return s;
}

// Names A-Z the way people read them: case and accents aside, numbers by
// value (vps2 before vps10). One collator, made on first use: what
// a.localeCompare(b, undefined, these options) builds anew on every call.
let collator = null;
export function byNameCmp(a, b) {
  return (collator || (collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }))).compare(a, b);
}

// Several names in one title: "a", "a, b", "a, b, c", then "a, b, c +2".
export function namesText(names) {
  const list = [...names];
  return list.length <= 3 ? list.join(", ") : `${list.slice(0, 3).join(", ")} +${list.length - 3}`;
}

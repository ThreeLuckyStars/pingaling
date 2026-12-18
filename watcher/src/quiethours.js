// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Quiet hours (watcher 1.3.36, app 1.3.7): Stay quiet on a schedule. The person sets
// up to QH_MAX windows, each some days of the week and a From and To time in their own zone (the app sends it), e.g.
// every Sunday 2:00-4:00 AM for backups. A window may cross midnight: it belongs to the day it starts on.
//
// The watcher holds it, so it works with every phone off. At a window's start the tick starts Stay quiet exactly as
// the app's Stay quiet does (maint.js, one config write: the window, marked `sched`, and which window it was, `last`),
// so every surface that knows Stay quiet just works: the Stay quiet card, the widgets, the Live Activity, Siri, the
// outage card going, and what went down during it getting its normal alert at the end (watcher 1.3.43: what was said
// before it stays said, maint.js). The window's end is its `until`, so it ends by itself with no write. Ticks are
// every 5 minutes: a window starts within one of its time.
//
// Stay quiet or End now during a window wins for that window: `last` says this window already started, so the tick
// never starts it again until its next day.
import { addDays, localParts, weekdayOf, zonedAt } from "./time.js";
import { endWindow, startScheduled, validMaint } from "./maint.js";

export const QH_MAX = 4;
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (s) => { const m = HM.exec(String(s)); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const DAY_MIN = 1440, WEEK_MIN = 7 * DAY_MIN;
const TZ_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;

// One window as stored: {days: sorted 0-6 (0 Sunday), from: "HH:MM", to: "HH:MM"}, or null.
function validWin(w) {
  if (!w || typeof w !== "object" || !Array.isArray(w.days) || typeof w.from !== "string" || typeof w.to !== "string") return null;
  const days = [...new Set(w.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  const f = mins(w.from), t = mins(w.to);
  if (!days.length || days.length !== w.days.length || !Number.isFinite(f) || !Number.isFinite(t) || f === t) return null;
  return { days, from: w.from, to: w.to };
}

// Every day's stretch of a list of windows on the week's clock (minutes from Sunday midnight), for the overlap check.
function stretches(windows) {
  const out = [];
  windows.forEach((w, i) => {
    const f = mins(w.from), len = (mins(w.to) - f + DAY_MIN) % DAY_MIN;
    for (const d of w.days) out.push({ i, s: d * DAY_MIN + f, len });
  });
  return out;
}

// Whether two of the windows are on at the same minute of some week (a Saturday-night window runs into Sunday).
export function overlapping(windows) {
  const sp = stretches(windows);
  for (let a = 0; a < sp.length; a++) {
    for (let b = a + 1; b < sp.length; b++) {
      if (sp[a].i === sp[b].i) continue;
      for (const shift of [-WEEK_MIN, 0, WEEK_MIN]) {
        const bs = sp[b].s + shift;
        if (sp[a].s < bs + sp[b].len && bs < sp[a].s + sp[a].len) return true;
      }
    }
  }
  return false;
}

// PUT /api/v1/quiethours's body, {tz, windows: [{days, from, to}]}: {value} or {error} in words the app can show.
// `validZone`: time.js's, passed in (an Intl zone the phone named). No windows at all turns quiet hours off.
export function parseQuietHours(body, validZone) {
  const b = body && typeof body === "object" ? body : {};
  if (typeof b.tz !== "string" || !TZ_RE.test(b.tz) || !validZone(b.tz)) return { error: "tz is the phone's time zone, like America/Los_Angeles." };
  if (!Array.isArray(b.windows)) return { error: "windows is a list." };
  if (b.windows.length > QH_MAX) return { error: `Up to ${QH_MAX} schedules.` };
  const windows = [];
  for (const w of b.windows) {
    if (!w || typeof w !== "object" || !Array.isArray(w.days) || !w.days.length) return { error: "Each schedule needs at least one day." };
    if (typeof w.from !== "string" || typeof w.to !== "string" || !Number.isFinite(mins(w.from)) || !Number.isFinite(mins(w.to))) {
      return { error: "from and to are times like 02:00." };
    }
    if (mins(w.from) === mins(w.to)) return { error: "A schedule's start and end can't be the same time." };
    const v = validWin(w);
    if (!v) return { error: "days are 0 (Sunday) to 6 (Saturday), each once." };
    windows.push(v);
  }
  if (overlapping(windows)) return { error: "Two schedules overlap. Change one so they don't." };
  return { value: { tz: b.tz, windows } };
}

// The config doc's `quietHours` as cfg keeps it: {tz, windows, last?} or null (none, or nothing valid). Cheap: cfg runs
// it often, so the zone is only shaped here (PUT checked it with Intl).
export function validQuietHours(q) {
  if (!q || typeof q !== "object" || typeof q.tz !== "string" || !TZ_RE.test(q.tz) || !Array.isArray(q.windows)) return null;
  const windows = q.windows.slice(0, QH_MAX).map(validWin).filter(Boolean);
  if (!windows.length) return null;
  return { tz: q.tz, windows, ...(typeof q.last === "string" && q.last.length <= 32 ? { last: q.last } : {}) };
}

// The window on at `now`, in the schedule's own zone, by its wall clock (a spring-forward that skips into a window
// starts it then; a fall-back that repeats its hour doesn't start it twice: the same `key`): {key, until} or null.
// `key`: the local day it started and its From ("2026-12-06 02:00"); `until`: when it ends, as an instant.
export function occurrenceAt(q, now) {
  if (!q || !Array.isArray(q.windows) || !q.windows.length) return null;
  const p = localParts(now, q.tz);
  const m = p.hour * 60 + p.minute;
  const today = p.day, dow = weekdayOf(today), ydow = (dow + 6) % 7;
  for (const w of q.windows) {
    const f = mins(w.from), t = mins(w.to);
    let start = null;
    if (t > f) { if (w.days.includes(dow) && m >= f && m < t) start = today; }
    else if (w.days.includes(dow) && m >= f) start = today;
    else if (w.days.includes(ydow) && m < t) start = addDays(today, -1);
    if (!start) continue;
    const until = zonedAt(t > f ? start : addDays(start, 1), t, q.tz);
    if (until > now) return { key: `${start} ${w.from}`, until };
  }
  return null;
}

// The tick's part (index.js scheduled, before anything is held or sent): starts the window on now, if it hasn't
// started yet. Asked from the config as loaded (no read of its own on a tick with nothing to start); the doc is read
// fresh only to start one. One config write. → the window started ({key, until}), or null.
export async function startQuietHours(env, now, { cfg, readConfig, updateConfig }) {
  const c = cfg(env);
  if (!c.quietHours) return null;
  const occ = occurrenceAt(c.quietHours, now);
  if (!occ || c.quietHours.last === occ.key) return null;
  const doc = await readConfig(env);
  const q = validQuietHours(doc.quietHours);
  const fresh = occurrenceAt(q, now);
  if (!fresh || q.last === fresh.key) return null;
  await updateConfig(env, { maint: startScheduled(doc.maint, fresh, now), quietHours: { ...doc.quietHours, last: fresh.key } });
  return fresh;
}

// PUT's new schedule (`next`, parseQuietHours's value) against the doc as stored: the fields to write, in one write.
// The window started by quiet hours that's on now follows the change: to the new end when a window still covers now,
// else it ends here (End now's way). `last` is kept, so a window already started or ended isn't started again. The
// demo keeps it a day (`at`, as its name: config.js demoFresh). No windows: quiet hours off (null).
export function applyQuietHours(doc, next, now, { demo = false } = {}) {
  const was = validQuietHours(doc && doc.quietHours);
  const stored = next.windows.length
    ? { tz: next.tz, windows: next.windows, ...(was && was.last && was.tz === next.tz ? { last: was.last } : {}), ...(demo ? { at: now } : {}) } : null;
  const out = { quietHours: stored };
  const list = validMaint(doc && doc.maint);
  const on = list[0] && now >= list[0].from && now < list[0].until ? list[0] : null;
  if (on && on.sched) {
    const occ = stored && occurrenceAt(stored, now);
    if (!occ) out.maint = endWindow(list, now);
    else {
      if (occ.until !== on.until) out.maint = [{ ...on, until: occ.until }, ...list.slice(1)];
      stored.last = occ.key;
    }
  }
  return out;
}

// GET and PUT /api/v1/quiethours's answer: the schedule (none: the phone's zone as the watcher knows it, no windows),
// and how many it takes.
export const quietHoursView = (c) => ({
  tz: c.quietHours ? c.quietHours.tz : c.tz,
  windows: c.quietHours ? c.quietHours.windows : [],
  max: QH_MAX,
});

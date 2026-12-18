// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Maintenance mode (pingaling Pro: "I'm working on the
// server, stay quiet"). The watcher holds the window, in the config doc, so
// every device goes quiet together: one write to start it and one to end it
// early, and it ends by itself with no write and no notification.
//
// While it's on the checks keep running and history stays honest. What stops
// is the outage alerts: Server down, Still down, Back online, Admin down and
// back, Exit node, Site down, slow and back, Check-ins, the daily all-clear,
// and the outage card. Everything else keeps coming (New device, Keys or access
// changed, Update available, Key and certificate expiring): those aren't about
// the work going on, and one of them could be someone else on the server.
//
// When it ends, anything still down gets its normal Down alert on the next
// check. Anything that came back during it sends nothing. A window quiet hours
// started (`sched`, quiethours.js) keeps what was said before it instead
// (watcher 1.3.43): something still down after a nightly window isn't said
// again each morning, only what went wrong during it (exit nodes and devices,
// gadgets, check-ins, sites, Server down and Admin down).
//
// Outage time inside a window still counts as down in the uptime numbers
// (uptime stays honest), and each outage says how much of it was maintenance
// (`maintMs`), so the app can label it.
export const MAINT_MINUTES = [30, 60, 120];
const MIN = 60e3;
const KEEP = 12;                    // windows kept, to label an outage that ends later

const validWindow = (w) => !!w && Number.isFinite(w.from) && Number.isFinite(w.until) && w.until >= w.from;

// The config doc's `maint` as stored: the last windows, newest first. A
// reboot's (Smart One-tap, 1.3, actions.js) names its job (`reboot`) and when
// it was asked for (`asked`), for Server down's words if it doesn't come back.
const rebootOf = (w) => (typeof w.reboot === "string" && /^[0-9a-f]{16}$/.test(w.reboot) ? { reboot: w.reboot, asked: Number.isFinite(w.asked) ? w.asked : w.from } : {});
// Quiet hours (1.3.36, quiethours.js) mark the window they started (`sched`): the Stay quiet card says "Quiet hours".
// A Stay quiet started by hand during it is the person's own again (startWindow keeps no mark), so it wins.
const schedOf = (w) => (w.sched === true ? { sched: true } : {});
export const validMaint = (list) => (Array.isArray(list) ? list.filter(validWindow).slice(0, KEEP).map((w) => ({ from: w.from, until: w.until, ...rebootOf(w), ...schedOf(w) })) : []);
export const REBOOT_QUIET_MS = 10 * MIN;

// The list after a reboot from One-tap starts: 10 quiet minutes from now,
// marked as that job's. One already on (the person's own) runs to the later end.
export function startReboot(list, job, now = Date.now()) {
  const all = validMaint(list);
  const on = all[0] && now >= all[0].from && now < all[0].until ? all[0] : null;
  const until = Math.max(now + REBOOT_QUIET_MS, on ? on.until : 0);
  const w = { from: on ? on.from : now, until, reboot: job.id, asked: job.at };
  return on ? [w, ...all.slice(1)] : [w, ...all].slice(0, KEEP);
}

// The reboot window that just ended without its job checking out (it ended in
// the last 20 minutes), for Server down's words: when it was asked for, or null.
export function rebootUnback(c, now = Date.now()) {
  const w = c && Array.isArray(c.maint) ? c.maint[0] : null;
  return w && w.reboot && now >= w.until && now - w.until < 20 * MIN ? w.asked || w.from : null;
}

// The window on right now, or null. `c`: cfg(env).
export function maintNow(c, now = Date.now()) {
  const w = c && Array.isArray(c.maint) ? c.maint[0] : null;
  return w && now >= w.from && now < w.until ? w : null;
}

// How much of [start, end] fell inside the windows (they never overlap).
export function maintOverlap(windows, start, end) {
  let ms = 0;
  for (const w of Array.isArray(windows) ? windows : []) ms += Math.max(0, Math.min(end, w.until) - Math.max(start, w.from));
  return Math.round(ms);
}

// The list after starting one: a window already on is moved to the new end
// (it counts from now), so the list stays one window per stretch of work.
export function startWindow(list, minutes, now = Date.now()) {
  const all = validMaint(list);
  const on = all[0] && now >= all[0].from && now < all[0].until ? all[0] : null;
  const until = now + minutes * MIN;
  return on ? [{ from: on.from, until }, ...all.slice(1)] : [{ from: now, until }, ...all].slice(0, KEEP);
}

// The list after End now: the window on stops here. null when none is on.
export function endWindow(list, now = Date.now()) {
  const all = validMaint(list);
  if (!(all[0] && now >= all[0].from && now < all[0].until)) return null;
  return [{ ...all[0], until: now }, ...all.slice(1)];
}

// Quiet hours' window starting (1.3.36, quiethours.js startQuietHours): on from now until the schedule's end (`occ`,
// {until}), marked `sched`, so it ends by itself with no write. One already on runs to the later end; one already on
// past the schedule's end is kept as it is (the person's own wins). A reboot's marks stay with it.
export function startScheduled(list, occ, now = Date.now()) {
  const all = validMaint(list);
  const on = all[0] && now >= all[0].from && now < all[0].until ? all[0] : null;
  if (on && on.until >= occ.until) return all;
  const w = { ...(on || {}), from: on ? on.from : now, until: occ.until, sched: true };
  return on ? [w, ...all.slice(1)] : [w, ...all].slice(0, KEEP);
}

// /api/v1/state's `maintenance`: {from, until} while it's on, else null. `scheduled` (1.3.36): quiet hours started it.
export const maintView = (c, now = Date.now()) => {
  const w = maintNow(c, now);
  return w ? { from: w.from, until: w.until, ...(w.reboot ? { reboot: true } : {}), ...(w.sched ? { scheduled: true } : {}) } : null;
};

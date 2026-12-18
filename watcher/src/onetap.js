// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// One-tap Install (app 1.1; the install sheets): headscale's update,
// started from the app's Upkeep (after Face ID or the passcode, on the phone)
// and carried out by the server helper (helper 1.1.1), on the user's own
// headscale server. The public edition's twin of the personal edition's own
// `install` extra, with its rules:
//
//   - One job at a time, in its own KV key (`helper:job`): the app writes it
//     when Install is pressed, the helper's reports move it along, and
//     `boxnodes` stays the helper's report alone.
//   - The job is data, never a command: an id and a version. The helper picks
//     it up from the answer to its minute report and runs its own
//     `pingaling-helper update headscale --to <version>`, which installs only
//     headscale's official release, checked against the release's checksums,
//     and only a newer patch of the version that runs (it refuses anything
//     else, whatever a watcher says). So a stolen watcher key can't run
//     anything else on the server.
//   - Patch only, as the helper's own command: a newer minor stays the command
//     to copy, with its notes first.
//   - One never picked up gives up after 10 minutes; one started and never
//     heard from again, after 25.
//   - Only an ask signed on the device (the app, after Face ID, with the
//     watcher's key; appapi.js jobAsk) queues one, and the helper refuses an
//     unsigned one. The page's cookie can follow it but not start it.
//
// One-tap Roll back (helper 1.1.2): the same job, `kind:
// "rollback"`, asks the helper to put back its own newest update backup. The
// job names no folder, and its version only has to match: the helper puts
// back only the backup of the update that runs now (its report's
// `rollback`), whatever a watcher says. The page's cookie can't start one
// either. A helper before 1.1.2 gets the command to copy.
//
// What the helper says about it (`job` in its report, or on its own while the
// update runs and the minute's report waits for the lock) is bounded here,
// moves only forward, and writes only when it changed, at most JOB_WRITES
// times per job. The demo's is made up from the time ("Demo: run an update").
//
// Smart One-tap (1.3, actions.js): Update Tailscale, Security updates, Reboot
// and Approve another device ride the same job, one at a time, as signed asks
// the helper checks itself. Their steps, notes, hand-out and view are
// actions.js's; this file sends each action's job there.
import { clockText } from "./time.js";
import * as Actions from "./actions.js";
import { jobLog } from "./joblog.js";

export const JOB_KEY = "helper:job";
export const JOB_PICKUP_MS = 10 * 60 * 1000;   // queued this long, never picked up: given up on
export const JOB_RUN_MS = 25 * 60 * 1000;      // started, no word this long: given up on
export const JOB_SHOWN_MS = 6 * 60 * 60 * 1000; // a finished one stays on headscale's row this long
// The helper must have reported this recently to queue one: an unchanged
// report is stored at most every 20 minutes (index.js BOX_REWRITE_MS).
export const HELPER_FRESH_MS = 30 * 60 * 1000;
const JOB_WRITES = 12;
// The job's writes from the helper's word count against the helper's hourly write
// budget, shared with its device-list writes (index.js HELPER_BURST): at most JOB_HOUR together in a clock hour; past
// that the helper's word waits (it repeats it in every report) for the next hour. `hw`: {h, n}, this job's writes in
// hour h. A job only the app can make (signed asks, 10 an hour) is the only thing that starts a new count.
export const JOB_HOUR = 24;
export const jobHour = (job, now = Date.now()) => (job && job.hw && job.hw.h === Math.floor(now / 3600e3) && Number.isInteger(job.hw.n) ? job.hw.n : 0);
const ID_RE = /^[0-9a-f]{16}$/;
const VER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
export const STEPS = ["start", "backup", "install", "check", "rollback"];
// 1.3.7 (helper 1.3.16): the new release's own config check, before the backup.
STEPS.push("config");
export const KINDS = ["install", "rollback"];
// The helper that takes a rollback from the app, and the command for one before it.
export const ROLLBACK_MIN = "1.1.2";
export const ROLLBACK_COMMAND = "sudo pingaling-helper rollback headscale";
const STATES = ["running", "done", "failed"];

const ver = (s) => String(s).split(".").map(Number);
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const sameMinor = (a, b) => ver(a)[0] === ver(b)[0] && ver(a)[1] === ver(b)[1];
const bytesText = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export async function loadJob(env) {
  try {
    const j = await env.STATE.get(JOB_KEY, "json");
    return j && typeof j === "object" && typeof j.id === "string" && ID_RE.test(j.id) ? j : null;
  } catch (err) {
    console.error(`helper:job read failed: ${err.message || err}`);
    return null;
  }
}

// Whether a job is still under way (queued or running, and not given up on).
export const underWay = (view) => !!view && (view.state === "queued" || view.state === "running");

// What the helper said about a job, bounded: {id, state, step, detail, bytes,
// log?} or null. `log` (helper 1.3.11, joblog.js): a failed job's last lines,
// scrubbed again here. `job`: the job it's about (an action's steps, notes and fix are its
// kind's, actions.js).
export function jobSaid(v, job = null) {
  if (!v || typeof v !== "object" || Array.isArray(v) || typeof v.id !== "string" || !ID_RE.test(v.id) || !STATES.includes(v.state)) return null;
  const out = { id: v.id, state: v.state };
  if (Actions.isAction(job)) Object.assign(out, Actions.actionSaid(v, job.kind, job.to));
  else if (typeof v.step === "string" && STEPS.includes(v.step)) out.step = v.step;
  if (typeof v.detail === "string" && v.detail.trim()) out.detail = v.detail.trim().replace(/\s+/g, " ").slice(0, 200);
  if (Number.isInteger(v.bytes) && v.bytes > 0 && v.bytes < 1e12) out.bytes = v.bytes;
  if (v.state === "failed") { const log = jobLog(v.log); if (log) out.log = log; }
  return out;
}

// What the helper's report says about the job, applied (one write when it
// changed); and what to hand the helper: the job while it waits to be picked
// up. The helper ignores a job it has seen already, so handing it out twice
// is harmless. `said`: the report's `job`. `moved(was, next)`, after a write:
// the install card's push (appchan.js jobCards).
// `guard(job)` (1.3): words when a queued reboot must not be handed out now
// (an outage that opened while it waited, actions.js guardAtHandOut): the job
// ends there, failed, in those words, and the helper never sees it.
// `spent`: the helper's urgent device-list writes this hour (index.js HELPER_BURST), so the job's
// writes and the device list's share one hourly budget (jobHour).
export async function advanceJob(env, job, said, now = Date.now(), moved = null, guard = null, spent = 0) {
  // Tonight at 3 AM (1.3.8): a One-tap the helper set for 3 AM (done at "later") moves on again with the
  // helper's word when it starts then (`later`: its 3 AM, with its kind and what for), as a fresh run of the same job.
  // One whose place another job took meanwhile is taken up again from that word, so long as nothing is under way and
  // the job in its place is from before that 3 AM (a report carries the helper's last job for a day: one asked since
  // keeps its place). Either is written only as the helper's word moves it, as any job.
  // Only a job this watcher queued from a signed ask set for 3 AM, and only once. The
  // stored one must be set for 3 AM and never taken up before (`resumed`); one in another's place must be in the asks
  // doc's `laters` (actions.js laterAsked), which it leaves as it's taken up. So a helper (or its token) can't make up a
  // job, a later time, or the same job over and over.
  const lt = Actions.laterSaid(said);
  let taken = null;
  if (lt && job && job.id === lt.id && job.state === "done" && job.step === Actions.LATER_STEP && job.run === Actions.LATER_RUN && !job.resumed &&
    lt.later <= now + 10 * 60e3) {
    const { started, ended, detail, notes, fix, log, heard, ...rest } = job;
    job = { ...rest, state: "running", step: Actions.LATER_STEP, n: 0, resumed: true };
  } else if (lt && (!job || (job.id !== lt.id && !underWay(jobView(job, "", now)) && (job.at || 0) <= lt.later))) {
    const asks = await Actions.loadAsks(env);
    taken = Actions.laterAsked(asks, lt, now) ? asks : null;
    if (taken) {
      job = { id: lt.id, kind: lt.kind, to: lt.to, run: Actions.LATER_RUN, when: lt.later, at: lt.later, state: "running", step: Actions.LATER_STEP, n: 0,
        resumed: true, ...(lt.kind === "reboot" ? { asked: true } : {}) };
    } else console.log(`one-tap: a 3 AM job the watcher didn't queue was ignored (${lt.id})`);
  }
  if (!job) return null;
  const s = jobSaid(said, job);
  if (s && s.id === job.id && (job.state === "queued" || job.state === "running") && (job.n || 0) < JOB_WRITES && jobHour(job, now) + spent < JOB_HOUR) {
    const next = { ...job, state: s.state };
    if (s.step) next.step = s.step;
    if (s.detail) next.detail = s.detail; else if (s.state !== "running") delete next.detail;
    if (s.bytes && !job.bytes) { next.bytes = s.bytes; next.backupAt = now; }
    // 1.3.8: set for 3 AM, that 3 AM; (helper 1.3.25) the security fixes really installed.
    if (s.when) next.when = s.when;
    if (Number.isInteger(s.count)) next.count = s.count;
    // An action's notes gather, one per step; a fix only with a failure.
    if (s.notes) next.notes = { ...(job.notes || {}), ...s.notes };
    if (s.fix && s.state === "failed") next.fix = s.fix; else delete next.fix;
    // Explain the log (1.3.25): a failed job's lines, in this same write; never on one that didn't fail.
    if (s.log && s.state === "failed") next.log = s.log; else delete next.log;
    if (!job.started) next.started = now;
    if (s.state !== "running") next.ended = now;
    next.heard = now;
    const was = JSON.stringify([job.state, job.step || "", job.detail || "", job.bytes || 0, job.notes || null, job.fix || "", job.log || null]);
    const is = JSON.stringify([next.state, next.step || "", next.detail || "", next.bytes || 0, next.notes || null, next.fix || "", next.log || null]);
    if (was !== is) {
      next.n = (job.n || 0) + 1;
      next.hw = { h: Math.floor(now / 3600e3), n: jobHour(job, now) + 1 };
      await env.STATE.put(JOB_KEY, JSON.stringify(next));
      // A Cancel the helper carried out: the job it canceled leaves the 3 AM notes now, so no word can take it up again.
      if (next.kind === "cancel" && next.state === "done" && job.state !== "done") {
        try {
          const asks = await Actions.loadAsks(env);
          if (Actions.latersOf(asks, now).some((e) => e.id === next.to)) await env.STATE.put(Actions.ASKS_KEY, JSON.stringify(Actions.withoutLater(asks, next.to, now)));
        } catch (err) { console.error(`helper:asks write failed: ${err.message || err}`); }
      }
      if (taken) {
        try { await env.STATE.put(Actions.ASKS_KEY, JSON.stringify(Actions.withoutLater(taken, job.id, now))); } catch (err) { console.error(`helper:asks write failed: ${err.message || err}`); }
      }
      if (typeof moved === "function") {
        try { await moved(job, next); } catch (err) { console.error(`install card: ${err.message || err}`); }
      }
      return null;
    }
  }
  if (job.state === "queued" && now - job.at <= JOB_PICKUP_MS) {
    const no = typeof guard === "function" ? guard(job) : "";
    if (no) {
      const next = { ...job, state: "failed", step: "start", detail: no, ended: now, n: (job.n || 0) + 1 };
      await env.STATE.put(JOB_KEY, JSON.stringify(next));
      if (typeof moved === "function") {
        try { await moved(job, next); } catch (err) { console.error(`install card: ${err.message || err}`); }
      }
      return null;
    }
    // An action is handed out once with a write (`handed`), so Cancel can tell the helper has it.
    if (Actions.isAction(job) && !job.handed && (job.n || 0) < JOB_WRITES) {
      await env.STATE.put(JOB_KEY, JSON.stringify({ ...job, handed: now, n: (job.n || 0) + 1 }));
    }
    return handOut(job);
  }
  return null;
}
// The install is `update` on the wire (helper 1.1.1 takes only that); a
// rollback is `rollback` (1.1.2); an action (1.3) its signed fields. An
// Install or Roll back the app signed carries its signature too; a
// helper before reads only the first four and leaves the rest.
export const handOut = (job) => (Actions.isAction(job) ? Actions.actionHandOut(job)
  : { id: job.id, kind: job.kind === "rollback" ? "rollback" : "update", pkg: "headscale", to: job.to,
    ...(job.sig ? { iat: job.iat, exp: job.exp, by: job.by, sig: job.sig, ...(job.helper ? { helper: job.helper } : {}) } : {}) });

// The job as the app and the page show it: given up on when it was never
// picked up, or never heard from again; the backup's size and time; `line`,
// its state in words. `host`: the server's name.
export function jobView(job, host, now = Date.now()) {
  if (!job) return null;
  if (Actions.isAction(job)) return Actions.actionView(job, host, now, undefined, JOB_PICKUP_MS);
  let { state, detail = null } = job;
  let ended = job.ended || null;
  if (state === "queued" && now - job.at > JOB_PICKUP_MS) {
    state = "failed";
    ended = job.at + JOB_PICKUP_MS;
    detail = `The helper on ${host} didn't pick it up in 10 minutes, so nothing was changed. Upkeep says when it last reported.`;
  } else if (state === "running" && now - (job.heard || job.started || job.at) > JOB_RUN_MS) {
    state = "failed";
    ended = (job.heard || job.started || job.at) + JOB_RUN_MS;
    detail = `No word from the helper on ${host} on how it went. On ${host}, sudo pingaling-helper status says how headscale is.`;
  }
  const step = state === "running" ? job.step || "start" : job.step || null;
  const backup = job.bytes ? { bytes: job.bytes, size: bytesText(job.bytes), at: job.backupAt || null } : null;
  return {
    id: job.id, kind: job.kind === "rollback" ? "rollback" : "install", pkg: "headscale", from: job.from || null, to: job.to, state, step,
    at: job.at, started: job.started || null, ended,
    detail, backup, line: jobLine(state, step, job, host, detail, now),
    // Explain the log (1.3.25): a failed job's last lines, for the app's What now?
    ...(state === "failed" && Array.isArray(job.log) && job.log.length ? { log: job.log } : {}),
  };
}

function jobLine(state, step, job, host, detail, now) {
  if (state === "queued") return `Waiting for the helper on ${host} to pick it up, within a minute.`;
  if (job.kind === "rollback") {
    if (state === "running") {
      return step === "backup" ? "Keeping today's database beside the backup…"
        : step === "rollback" ? `Putting back ${job.to} and its database…`
        : step === "check" ? "Checking headscale is healthy…"
        : `Starting on ${host}…`;
    }
    if (state === "done") return `Rolled back to ${job.to}${job.ended ? ` at ${clockText(job.ended, now)}` : ""}, healthy.`;
    const said = detail || `${job.to} wasn't put back.`;
    return /[.!?]$/.test(said) ? said : `${said}.`;
  }
  if (state === "running") {
    if (step === "config") return `Checking that headscale ${job.to} accepts your config…`;
    return step === "backup" ? "Backing up the database and keys…"
      : step === "install" ? `Installing ${job.to}…`
      : step === "check" ? "Checking headscale is healthy…"
      : step === "rollback" ? `It didn't come back healthy. Putting back ${job.from || "the old version"}…`
      : `Starting on ${host}…`;
  }
  if (state === "done") return `Installed ${job.to}${job.ended ? ` at ${clockText(job.ended, now)}` : ""}, ${detail || "healthy"}.`.replace(/\.\.$/, ".");
  const words = detail || `${job.to} didn't install.`;
  return /[.!?]$/.test(words) ? words : `${words}.`;
}

// Whether the row offers Install, and if not, why (the queue's refusals): the
// helper reporting lately and able to (1.1.1), a newer patch waiting, nothing
// under way. `row`: headscale's row (installed, latest, update). `box`: the
// helper's last report. `view`: jobView's.
export function installRefusal(row, box, view, host, now = Date.now()) {
  if (!box || !box.helperAt || now - box.helperAt > HELPER_FRESH_MS) {
    return `The helper on ${host} hasn't reported in the last half hour, so it wouldn't see the install.`;
  }
  if (box.jobs !== true) return `The helper on ${host} can't install from the app yet. Get a new command in Settings › headscale and run it on ${host}.`;
  if (underWay(view)) return view.kind === "rollback" ? "A rollback is under way." : Actions.isAction(view) ? Actions.oneAtATimeWords(view, host) : "An install is already under way.";
  if (!row || !VER_RE.test(String(row.installed)) || !VER_RE.test(String(row.latest))) return "headscale's version isn't known yet.";
  if (!newer(row.latest, row.installed)) return `headscale is already at ${row.installed}.`;
  if (!sameMinor(row.latest, row.installed)) {
    return `${row.latest} is a bigger release than ${row.installed}, so it isn't installed in one tap: read its notes, then run the helper's command on ${host}.`;
  }
  return "";
}

// A new job, as POST /api/v1/upkeep/install writes it; with `target`
// (rollbackTarget's), as POST /api/v1/upkeep/rollback does.
// `ask`: the app's signed ask ({id, iat, exp, by, sig, helper}): the job takes its id and carries the
// rest to the helper, which checks it. None (an app before, a helper before): a random id, as ever.
export function newJob(row, now = Date.now(), target = null, ask = null) {
  const id = ask ? ask.id : [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const signed = ask ? { iat: ask.iat, exp: ask.exp, by: ask.by, sig: ask.sig, ...(ask.helper ? { helper: ask.helper } : {}) } : {};
  if (target) return { id, kind: "rollback", pkg: "headscale", from: row.installed, to: target.to, at: now, state: "queued", n: 0, ...signed };
  return { id, pkg: "headscale", from: row.installed, to: row.latest, at: now, state: "queued", n: 0, ...signed };
}

/* ------------------------------------------------------ one-tap Roll back */

const atLeast = (v, min) => VER_RE.test(String(v || "")) && !newer(min, String(v));
// Whether the helper takes a rollback from the app (1.1.2); the demo's always does.
const rollsBack = (box, c) => (c && c.kind === "demo") || atLeast(box && box.versions && box.versions.helper, ROLLBACK_MIN);

// The helper's report's `rollback` (1.1.2): what a rollback would put back,
// by its own reading of its backups (rb_target). Bounded; null for anything
// else.
export function helperRollback(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (!VER_RE.test(String(v.to)) || !VER_RE.test(String(v.from)) || v.to === v.from) return null;
  if (!Number.isInteger(v.at) || v.at < 1.5e9 || v.at > 4e9) return null;
  return { to: v.to, from: v.from, at: v.at };
}

// What a rollback would put back, as the watcher last heard it: {to, from,
// at (ms), old}, or null. The helper's own word (its report's `rollback`,
// 1.1.2) while the version it was made for still runs; a job that ended
// after the last stored report wins until the next one (a finished install
// with its backup: that backup; a finished rollback: none). A helper before
// 1.1.2 names none itself: its last update's backup, while that update's
// version runs (`old`: for the command to copy, never a job).
export function rollbackTarget(row, box, view, c = null) {
  if (!row || !VER_RE.test(String(row.installed))) return null;
  if (view && !underWay(view) && view.ended && !(box && box.helperAt > view.ended)) {
    if (view.kind === "rollback" && view.state === "done") return null;
    if (view.kind === "install" && view.state === "done" && view.backup && view.from && view.to === row.installed && VER_RE.test(String(view.from))) {
      return { to: view.from, from: view.to, at: view.backup.at || view.ended, old: !rollsBack(box, c) };
    }
  }
  if (rollsBack(box, c)) {
    const r = box && helperRollback(box.rollback);
    return r && r.from === row.installed ? { to: r.to, from: r.from, at: r.at * 1000, old: false } : null;
  }
  const u = box && box.update;
  if (u && u.ok === true && u.backup && VER_RE.test(String(u.from)) && u.to === row.installed && newer(u.to, u.from)) {
    return { to: u.from, from: u.to, at: u.at * 1000, old: true };
  }
  return null;
}

// Why a rollback can't be asked for from the app now, or "" (the queue's
// refusals): the helper reporting lately, 1.1.2 or later and able to take a
// job, nothing under way. The app shows the command with it.
export function rollbackRefusal(box, view, c, now = Date.now()) {
  const host = c.name;
  if (!box || !box.helperAt || now - box.helperAt > HELPER_FRESH_MS) {
    return `The helper on ${host} hasn't reported in the last half hour, so it wouldn't see the rollback. Run this on ${host}:`;
  }
  if (!rollsBack(box, c)) return `The helper on ${host} is older than ${ROLLBACK_MIN}, so it rolls back by hand. Run this on ${host}:`;
  if (box.jobs !== true) return `The helper on ${host} can't take one from the app, so it rolls back by hand. Run this on ${host}:`;
  if (underWay(view)) return Actions.isAction(view) ? Actions.oneAtATimeWords(view, host) : "An install or a rollback is already under way.";
  return "";
}

// headscale's row's `rollback` for the app: the version it would
// put back, when its backup was made, what happens, and `why` when one tap
// can't (the command to copy, `command`, then). null with nothing to roll
// back. `c`: the config, for the clock.
export function rollbackView(row, box, view, c, now = Date.now()) {
  const t = rollbackTarget(row, box, view, c);
  if (!t) return null;
  const when = t.at ? clockText(t.at, now, c) : null;
  return {
    version: t.to, from: t.from, at: t.at || null,
    what: `Puts back ${t.to} and its database${when ? ` from ${when}` : ""}. Devices added or changed since then leave headscale; today's database is kept beside the backup.`,
    why: rollbackRefusal(box, view, c, now),
    command: ROLLBACK_COMMAND,
  };
}

// headscale's version once the job finished: a finished install counts until
// the helper's next report says so itself (as the personal edition's
// installedNow), so Install doesn't come back for the minute in between.
// A finished rollback, likewise, counts as its older version while the
// report still says the one it replaced.
export function installedAfter(installed, job, now = Date.now()) {
  if (!job || Actions.isAction(job) || job.state !== "done" || !VER_RE.test(String(job.to)) || now - (job.ended || job.at) >= JOB_SHOWN_MS) return installed;
  if (job.kind === "rollback") return installed === job.from ? job.to : installed;
  return VER_RE.test(String(installed)) && newer(job.to, installed) ? job.to : installed;
}

/* ------------------------------------------------------------ the demo */

// "Demo: run an update" (for App Review): on the demo watcher,
// Install runs a made-up update of headscale 0.29.5 to 0.29.6 through its steps
// by the clock, from when it was asked (`c.demoInstall`, one config write):
// picked up after 3 s, backed up by 11 s, installed by 18 s, checked by 26 s
// (1.1: within the 28 s the demo pushes the install card's steps for).
// It stays done for 10 minutes, then the demo is back to 0.29.5 with
// 0.29.6 waiting, ready for the next reviewer.
export const DEMO_INSTALL_MS = 10 * 60 * 1000;
export const DEMO_AT = { start: 3e3, backup: 5e3, install: 11e3, check: 18e3, done: 26e3 };
export const DEMO_BACKUP_BYTES = 421888;
// "Roll back" after the demo's update (helper 1.1.2): from when it was asked
// (`c.demoRollback`, one config write), within the update's 10 minutes and
// after it finished: picked up after 3 s, today's database kept by 9 s, put
// back by 15 s, checked by 22 s. Done until the update's 10 minutes are up,
// or the next Install.
export const DEMO_RB = { start: 3e3, backup: 5e3, rollback: 9e3, check: 15e3, done: 22e3 };
export const DEMO_KEPT_BYTES = 430080;
function demoRollbackJob(c, now, devices) {
  const at = c.demoRollback, ins = c.demoInstall;
  if (!Number.isFinite(at) || !Number.isFinite(ins) || at < ins + DEMO_AT.done || now < at || now - ins >= DEMO_INSTALL_MS) return null;
  const t = now - at;
  const job = { id: "de0de0de0de0de01", kind: "rollback", pkg: "headscale", from: "0.29.6", to: "0.29.5", at, state: "queued", n: 0 };
  if (t < DEMO_RB.start) return job;
  job.started = at + DEMO_RB.start;
  job.heard = now;
  job.state = "running";
  job.step = t < DEMO_RB.backup ? "start" : t < DEMO_RB.rollback ? "backup" : t < DEMO_RB.check ? "rollback" : "check";
  if (t >= DEMO_RB.rollback) { job.bytes = DEMO_KEPT_BYTES; job.backupAt = at + DEMO_RB.rollback; }
  if (t >= DEMO_RB.done) {
    job.state = "done";
    job.ended = at + DEMO_RB.done;
    job.detail = `put back 0.29.5 and the ${clockText(ins + DEMO_AT.install, now, c)} backup asked for in pingaling`;
  }
  return job;
}
export function demoJob(c, now = Date.now(), devices = 19) {
  if (c && c.kind === "demo") { const rb = demoRollbackJob(c, now, devices); if (rb) return rb; }
  const at = c && c.kind === "demo" ? c.demoInstall : null;
  if (!Number.isFinite(at) || now < at || now - at >= DEMO_INSTALL_MS) return null;
  const t = now - at;
  const job = { id: "de0de0de0de0de00", pkg: "headscale", from: "0.29.5", to: "0.29.6", at, state: "queued", n: 0 };
  if (t < DEMO_AT.start) return job;
  job.started = at + DEMO_AT.start;
  job.heard = now;
  job.state = "running";
  job.step = t < DEMO_AT.backup ? "start" : t < DEMO_AT.install ? "backup" : t < DEMO_AT.check ? "install" : "check";
  if (t >= DEMO_AT.install) { job.bytes = DEMO_BACKUP_BYTES; job.backupAt = at + DEMO_AT.install; }
  if (t >= DEMO_AT.done) {
    job.state = "done";
    job.ended = at + DEMO_AT.done;
    job.detail = `healthy: /health answers, all ${devices} devices listed`;
  }
  return job;
}
// The demo helper's update.json while its made-up update runs or once it ran
// (the helper's update.json shape, epoch seconds), for Upkeep's "last update" line.
export function demoUpdateOf(job) {
  if (!job || job.state === "queued") return null;
  const s = (ms) => Math.floor(ms / 1000);
  if (job.kind === "rollback") {
    if (job.state === "running") return { at: s(job.started), from: job.from, to: job.to, state: "running", step: job.step === "start" ? "backup" : job.step };
    return { at: s(job.ended), from: job.from, to: job.to, ok: true, detail: job.detail };
  }
  if (job.state === "running") return { at: s(job.started), from: job.from, to: job.to, state: "running", step: job.step === "start" ? "backup" : job.step };
  const stamp = new Date(job.backupAt - 7e3).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return { at: s(job.ended), from: job.from, to: job.to, ok: true, detail: job.detail, backup: `headscale-${job.from}-${stamp}` };
}

// The demo helper's `rollback` (1.1.2): once its made-up update is done, the
// 0.29.5 backup it made, until a rollback puts it back.
export function demoRollbackOf(job) {
  if (!job || job.kind === "rollback" || job.state !== "done" || !job.backupAt) return null;
  return { to: job.from, from: job.to, at: Math.floor(job.backupAt / 1000) };
}

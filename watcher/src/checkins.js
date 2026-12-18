// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Check-in links (docs/toolkit/check-ins.md): a secret link a backup, cron job or script calls each time it
// runs. The watcher learns how often each one runs and alerts (a15) when one
// goes quiet for longer than usual, reports a failure, or is back.
//
// Where things live, for the free plan's 1,000 KV writes a day (the 5-minute
// check already takes about 288):
// - The links (id, name, the secret's digest, when made, a "how often" set by
//   hand) in the config doc's `checkins`, written only by the app: add,
//   rename, how often, revoke.
// - Each link's times in its own `beat:<id>` record, written only by the
//   check-in route: when the stored time is more than half the usual gap old,
//   or something changed (the first call, back after late, a failure, a good
//   run after one), and at most twice an hour per link. One record per link,
//   so two jobs at 3:00 AM never write over each other, and a script stuck in
//   a loop costs two writes an hour at most.
// - Whether one is late or failed, and its alert, in `state.beats`, which the
//   5-minute check writes only when something changed.
// Never the caller's address, browser or anything it sent.
// No import from config.js, which reads its list through validLinks.
import { clockText, durText } from "./time.js";

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const MAX_CHECKINS = 10;
export const MIN_EVERY_MS = HOUR;
export const EVERY = { hourly: HOUR, daily: DAY, weekly: 7 * DAY };
const LEARN_GAPS = 2;          // three check-ins
const KEEP_GAPS = 3;
const WRITES_PER_HOUR = 2;
// A failure, its fix or a late one coming back is never held behind the routine cap above (a job every 10
// minutes made "due" writes at :00 and :30 and its /fail at :35 was dropped, so a15 never came). Those have
// their own two an hour, so a script looping fail and fixed still writes twice an hour at most. In `w` a
// change's time is kept negative to tell the two apart (an older watcher just drops those).
const CHANGE_WRITES = 2;
const KEEP_W = WRITES_PER_HOUR + CHANGE_WRITES;
export const NAME_MAX = 40;
const SECRET_LEN = 24;         // base62, about 143 bits
const SECRET_RE = /^[A-Za-z0-9]{24}$/;
export const ID_RE = /^c[A-Za-z0-9]{8}$/;
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const beatKey = (id) => `beat:${id}`;

function base62(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && s.length < n) s += B62[b % 62];
  return s;
}
export const newSecret = () => base62(SECRET_LEN);
export const newId = () => `c${base62(8)}`;

// The secret's digest, the only form of it the watcher keeps.
export async function digestOf(secret) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`pingaling/checkin|${secret}`)));
  return btoa(String.fromCharCode(...h)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// A name as typed: trimmed, one line, at most 40 characters; null if empty.
export function cleanName(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, NAME_MAX).join("") : null;
}

// The config doc's list, as stored (cfg's `checkins`).
export function validLinks(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((l) => l && ID_RE.test(l.id) && typeof l.d === "string" && typeof l.name === "string")
    .slice(0, MAX_CHECKINS)
    .map((l) => ({ id: l.id, name: l.name, d: l.d, made: Number(l.made) || 0, ...(EVERY[l.every] ? { every: l.every } : {}) }));
}

const cleanBeat = (b) => ({
  at: Number(b && b.at) || 0,
  fail: Number(b && b.fail) || 0,
  gaps: Array.isArray(b && b.gaps) ? b.gaps.map(Number).filter((g) => g > 0).slice(-KEEP_GAPS) : [],
  w: Array.isArray(b && b.w) ? b.w.map(Number).filter((t) => t !== 0 && Number.isFinite(t)).slice(-KEEP_W) : [],
});

export async function loadBeat(env, id) {
  try { return cleanBeat(await env.STATE.get(beatKey(id), "json")); } catch { return cleanBeat(null); }
}

// How often it runs: set by hand, else learned from its gaps once it has two
// (the larger of two, the middle of three), never under an hour.
export function everyOf(link, beat) {
  if (link.every && EVERY[link.every]) return { ms: EVERY[link.every], learning: false, by: "you" };
  const gaps = (beat && beat.gaps) || [];
  if (gaps.length < LEARN_GAPS) return { ms: null, learning: true, by: "learned", left: LEARN_GAPS - gaps.length };
  const s = [...gaps].sort((a, b) => a - b);
  return { ms: Math.max(MIN_EVERY_MS, s[Math.floor(s.length / 2)]), learning: false, by: "learned" };
}
// Late after the usual gap and 10% of it: at least 15 minutes, at most 6 hours.
export const graceOf = (ms) => Math.min(6 * HOUR, Math.max(15 * MIN, Math.round(ms / 10)));
const lastOf = (b) => Math.max(b.at || 0, b.fail || 0);
export function lateAtOf(link, beat) {
  const last = lastOf(beat);
  const e = everyOf(link, beat);
  return last && e.ms ? last + e.ms + graceOf(e.ms) : null;
}

// waiting (never called), learning, ok, late or failed.
export function stateOf(link, beat, now = Date.now()) {
  if (!lastOf(beat)) return "waiting";
  const late = lateAtOf(link, beat);
  if (late && now > late) return "late";
  if (beat.fail > beat.at) return "failed";
  return everyOf(link, beat).learning ? "learning" : "ok";
}

// What a call does to the stored record: the new record, or null when
// nothing needs writing. `failed`: the call was …/fail.
export function nextBeat(link, beat, now, failed) {
  const b = cleanBeat(beat);
  const last = lastOf(b);
  const e = everyOf(link, b);
  const failing = b.fail > b.at;
  const late = lateAtOf(link, b);
  let why = null;
  if (!last) why = "first";
  else if (failed && !failing) why = "failed";
  else if (!failed && failing) why = "fixed";
  else if (e.learning) why = "learning";
  else if (late && now > late) why = "back";
  // Due once skipping it could make the link look late before its next run: a run skipped `now` leaves it late at
  // last + every + grace, and the next one comes about `every` from now, so a call more than the grace after the last
  // one must be kept (half of it, for a timer's jitter). It was half the period: a test run by hand at 8:10 PM made the
  // real 4:32 AM run "not due", and the daily job read late at 10:34 PM (1.3.38). The cap below still holds.
  else if (now - last >= graceOf(e.ms) / 2) why = "due";
  if (!why) return null;
  const recent = b.w.filter((t) => now - Math.abs(t) < HOUR);
  const change = why === "failed" || why === "fixed" || why === "back";
  if (why !== "first") {
    if (change ? recent.filter((t) => t < 0).length >= CHANGE_WRITES : recent.filter((t) => t > 0).length >= WRITES_PER_HOUR) return null;
  }
  // Only a regular call's gap teaches how often it runs: one that came late
  // is an outage, and a flip to failed or back is a script's, not its schedule.
  const gap = last ? now - last : 0;
  // A gap under half its period (a run by hand, an extra one) teaches nothing either: it would shrink the period.
  const gaps = gap > 0 && (why === "learning" || (why === "due" && gap >= e.ms / 2)) ? [...b.gaps, gap].slice(-KEEP_GAPS) : b.gaps;
  return { at: failed ? b.at : now, fail: failed ? now : b.fail, gaps, w: [...recent, change ? -now : now].slice(-KEEP_W) };
}

/* ------------------------------------------------------------ the route */

// GET, POST, HEAD or PUT /c/<secret>, and /c/<secret>/fail: 204 for a link
// this watcher has, 404 for anything else, the same for every wrong guess.
// Nothing sent with it is read. null for a path that isn't /c/.
export async function checkinRoute(env, request, url, { links, demo = false } = {}) {
  const path = url.pathname;
  if (path !== "/c" && !path.startsWith("/c/")) return null;
  const none = () => new Response("Not found.\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  const m = /^\/c\/([^/]+)(\/fail)?\/?$/.exec(path);
  if (!m || !SECRET_RE.test(m[1]) || demo || !["GET", "POST", "HEAD", "PUT"].includes(request.method)) return none();
  const d = await digestOf(m[1]);
  const link = (links || []).find((l) => l.d === d);
  if (!link) return none();
  const now = Date.now();
  const beat = await loadBeat(env, link.id);
  const next = nextBeat(link, beat, now, !!m[2]);
  if (next) await env.STATE.put(beatKey(link.id), JSON.stringify(next));
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export const dropBeat = (env, id) => env.STATE.delete(beatKey(id));

/* ------------------------------------------------------ the 5-minute check */

// Each link against `state.beats` ({<id>: {late, lateAt, fail}}): the events
// to send, in order. Late once per silence; failed once per failure; back
// when it checks in again after either. A revoked link's state goes.
export function beatEvents(state, links, beats, now = Date.now()) {
  const out = [];
  const prev = state.beats && typeof state.beats === "object" ? state.beats : {};
  const next = {};
  links.forEach((link, i) => {
    const b = cleanBeat(beats[i]);
    const s = { ...(prev[link.id] || {}) };
    const st = stateOf(link, b, now);
    const last = lastOf(b);
    const e = everyOf(link, b);
    const base = { id: link.id, name: link.name, every: e.ms };
    let back = false;
    if (st === "late") {
      if (s.late !== last) {
        s.late = last;
        s.lateAt = lateAtOf(link, b);
        out.push({ ...base, type: "checkin.late", last, since: s.lateAt });
      }
    } else if (s.late) {
      if (b.at > s.late && !(b.fail > b.at)) {
        out.push({ ...base, type: "checkin.back", since: s.lateAt || s.late, until: b.at, late: true });
        back = true;
      }
      delete s.late;
      delete s.lateAt;
    }
    if (st === "failed" && s.fail !== b.fail) {
      s.fail = b.fail;
      out.push({ ...base, type: "checkin.failed", at: b.fail });
    } else if (s.fail && b.at > s.fail) {
      if (!back) out.push({ ...base, type: "checkin.back", since: s.fail, until: b.at, late: false });
      delete s.fail;
    }
    if (Object.keys(s).length) next[link.id] = s;
  });
  if (Object.keys(next).length) state.beats = next;
  else delete state.beats;
  return out;
}

// The daily all-clear's lines (a6): each link late or failed right now, by
// name, as `state.beats` holds them. A day with one isn't all clear.
export function beatDayLines(state, links, now = Date.now(), c = {}) {
  const held = state.beats && typeof state.beats === "object" ? state.beats : {};
  const out = [];
  for (const link of links) {
    const s = held[link.id];
    if (!s) continue;
    // "at" before the time, as the alerts say it ("Checked in 3:02 AM" read oddly).
    if (s.late) out.push(`${link.name} is late: last checked in at ${clockText(s.late, now, c)}.`);
    else if (s.fail) out.push(`${link.name} reported a failure at ${clockText(s.fail, now, c)}.`);
  }
  return out;
}

/* ------------------------------------------------------------- the API */

// "hour", "day" or "week" within 5% of one (a learned gap is never exact), else "6 h", "2 days".
export function everyText(ms) {
  for (const [word, unit] of [["hour", HOUR], ["day", DAY], ["week", 7 * DAY]]) if (Math.abs(ms - unit) <= unit / 20) return word;
  return durText(ms);
}

// One link as GET /api/v1/checkins shows it.
export function linkView(link, beat, now, c) {
  const b = cleanBeat(beat);
  const e = everyOf(link, b);
  const st = stateOf(link, b, now);
  const late = lateAtOf(link, b);
  const line = {
    waiting: "Waiting for its first check-in.",
    learning: `Learning how often it runs (${e.left === 1 ? "1 more check-in" : `${e.left} more check-ins`}).`,
    ok: `${b.at ? `Checked in at ${clockText(b.at, now, c)}` : "Hasn't checked in yet"}. Every ${everyText(e.ms)}.`,
    late: `Late: last checked in at ${clockText(lastOf(b), now, c)}. It usually checks in every ${e.ms ? everyText(e.ms) : "?"}.`,
    failed: `Reported a failure at ${clockText(b.fail, now, c)}.`,
  }[st];
  return {
    id: link.id, name: link.name, made: link.made, state: st, line,
    every: link.every || "learn", everyMs: e.ms, learning: e.learning,
    at: b.at || null, fail: b.fail || null, lateAt: late,
  };
}

// The examples the app shows under Add, with {url} for the link it keeps
// (the watcher never has the secret again). `pin`: the Docker watcher's own
// certificate, which curl can't check by name.
export function examples(pin) {
  const curl = pin ? `curl -fsS -m 10 -k --pinnedpubkey 'sha256//${pin}'` : "curl -fsS -m 10";
  return [
    { id: "cron", title: "A cron job", text: `30 3 * * * /usr/local/bin/backup.sh && ${curl} {url} > /dev/null` },
    { id: "script", title: "The end of a script", text: `if backup_command; then ${curl} {url}; else ${curl} {url}/fail; fi` },
    { id: "systemd", title: "A systemd service", text: `ExecStartPost=${curl.replace(/'/g, "")} {url}` },
    { id: "docker", title: "A Docker health check", text: `HEALTHCHECK --interval=1h CMD ${curl.replace(/'/g, "")} {url} > /dev/null` },
  ];
}

/* ------------------------------------------------------------- the demo */

// Two made-up links (the demo's, for App Review): "NAS backup", daily at
// 3:02 AM, and "Photo sync", hourly. "Demo: miss a check-in" (POST
// /api/v1/demo/checkin) makes Photo sync two hours quiet for 60 seconds, so
// the real pipeline sends its late alert, and the next minute's check brings
// it back. `c.demoBeat`: when it was asked.
export const DEMO_MISS_MS = MIN;
export const DEMO_LINKS = [
  { id: "cDemoNas1", name: "NAS backup", d: "", made: 0 },
  { id: "cDemoPho1", name: "Photo sync", d: "", made: 0 },
];
export function demoBeats(now = Date.now(), c = {}) {
  // The last 3:02 AM (UTC) and the last :07 past the hour.
  const nas = now - ((((now - (3 * HOUR + 2 * MIN)) % DAY) + DAY) % DAY);
  const hourly = now - ((((now - 7 * MIN) % HOUR) + HOUR) % HOUR);
  const asked = Number.isFinite(c.demoBeat) ? c.demoBeat : null;
  let pho = hourly;
  if (asked != null && now >= asked && now - asked < DEMO_MISS_MS) pho = asked - 2 * HOUR;
  // Back: it checked in the moment the minute was up.
  else if (asked != null && now >= asked + DEMO_MISS_MS && now - asked < 10 * MIN) pho = Math.max(hourly, asked + DEMO_MISS_MS);
  return [
    { at: nas, fail: 0, gaps: [DAY, DAY, DAY], w: [] },
    { at: pho, fail: 0, gaps: [HOUR, HOUR, HOUR], w: [] },
  ];
}

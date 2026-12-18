// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.7's server tools, the watcher's part of two of them:
//
//   Old and duplicate devices  Upkeep's Clean up devices list (free to see; removing one is pingaling Pro, headscale
//                              only, appapi.js removeDevice): devices not seen in OLD_DAYS days, and likely duplicates
//                              (the same device signed in again under a new name, its old self long gone). cleanupOf.
//   a34 Headplane down         Headplane, headscale's web admin panel, stopped (pingaling Pro, off until switched on,
//                              as a29-a32): the helper's word on its container or service (helper 1.3.16, `hpl`) and
//                              the admin page's own outside check (a4's). checkHeadplane.
//   a35 Access rules changed   The access-rules safety net (pingaling Pro, off until switched on): headscale's
//                              access rules changed, or headscale stopped accepting them, from the helper's digest of
//                              them (helper 1.3.17, `pol`; never the rules themselves). checkRules. Upkeep's Access
//                              rules row (rulesRow) carries Roll back (actions.js rulesOneTap).
//
// Nothing here writes KV itself: a34's memos ride in `state` (`hpDown`, lasting, written only on the tick that says or
// ends it) and its volatile part (`hpRun`, in `recent`, which the cron writes every tick anyway); a35's in `state`
// (`rules`, lasting, written only on the tick its digest or verdict changes).
import { clockText } from "./time.js";

// ------------------------------------------------------------------ old and duplicate devices

export const OLD_DAYS = 30;
// A duplicate's old self must have been gone this long: a phone that's off for a weekend isn't one.
export const DUP_DAYS = 7;
const CLEANUP_MAX = 50;
const DAY_MS = 864e5;

// A device's name without what a second sign-in adds to it: Tailscale's "-1", "-2" (iphone-1), and headscale's random
// eight (iphone-k3x9q2ab; at least one digit, so a plain word like "computer" is never taken for one).
export function baseName(name) {
  return String(name || "").toLowerCase().replace(/-(?:\d{1,3}|(?=[a-z]*\d)[a-z0-9]{8})$/, "");
}
// When a device was last on: its source's lastSeen, else when the watcher saw it go. null when nobody knows.
const offAt = (n) => (Number.isFinite(n.lastSeen) ? n.lastSeen : Number.isFinite(n.since) ? n.since : null);

// The Clean up devices list from the merged node map's devices ([{id, name, user, os, online, lastSeen, since, exit,
// eph}]): [{id, name, user, os, lastSeen, why: "old" | "dup", twin?, exit?}], the longest gone first, CLEANUP_MAX at
// most. "dup": offline DUP_DAYS days or more while another device with the same base name, user and system was seen
// after it (`twin`, the one that stays). "old": offline OLD_DAYS days or more. Never one that's online, an ephemeral
// one (headscale drops those itself), or one named in `skip` (the server's own device).
export function cleanupOf(nodes, now, skip = []) {
  const list = (Array.isArray(nodes) ? nodes : []).filter((n) => n && n.id != null && !skip.includes(String(n.id)) && !n.eph);
  const groups = new Map();
  for (const n of list) {
    const k = `${baseName(n.name)}|${n.user || ""}|${String(n.os || "").toLowerCase()}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n);
  }
  const out = [];
  for (const n of list) {
    if (n.online) continue;
    const at = offAt(n);
    if (at == null) continue;
    const gone = now - at;
    const k = `${baseName(n.name)}|${n.user || ""}|${String(n.os || "").toLowerCase()}`;
    // The one that stays: the same device's newest self, online or seen after this one.
    const twin = gone >= DUP_DAYS * DAY_MS ? (groups.get(k) || [])
      .filter((m) => m !== n && (m.online || (offAt(m) != null && offAt(m) > at)))
      .sort((a, b) => Number(!!b.online) - Number(!!a.online) || (offAt(b) || 0) - (offAt(a) || 0))[0] : null;
    const why = twin ? "dup" : gone >= OLD_DAYS * DAY_MS ? "old" : "";
    if (!why) continue;
    out.push({ id: String(n.id), name: String(n.name || n.id), user: n.user || "", os: n.os || "", lastSeen: at, why,
      ...(twin ? { twin: String(twin.name || twin.id) } : {}), ...(n.exit ? { exit: true } : {}) });
  }
  return out.sort((a, b) => a.lastSeen - b.lastSeen).slice(0, CLEANUP_MAX);
}

// Where a network whose key only reads removes a device itself (Tailscale's admin console, NetBird's dashboard), for
// the list's own words; null for headscale, whose devices pingaling removes.
export function consoleOf(c) {
  if (!c) return null;
  if (c.kind === "tailscale") return { name: "Tailscale admin console", url: "https://login.tailscale.com/admin/machines" };
  if (c.kind === "netbird") {
    let origin = "";
    try { origin = c.nbApi ? new URL(c.nbApi).origin : ""; } catch { origin = ""; }
    const cloud = !origin || /^https:\/\/api\.netbird\.io$/i.test(origin);
    return { name: "NetBird dashboard", url: cloud ? "https://app.netbird.io/peers" : `${origin}/peers` };
  }
  return null;
}

// The demo's (App Review guideline 2.1): three made-up devices gone quiet, apart from its 19, as a real network's list reads.
// Removing one answers as headscale would and hides it for an hour (config `demoGone`, appapi.js removeDevice).
export function demoCleanup(now, gone = {}) {
  const live = (id) => !(gone && Number.isFinite(gone[id]) && now - gone[id] < 3600e3);
  return [
    // The longest gone first, as cleanupOf lists a real network's.
    { id: "41", name: "old-laptop", user: "alex", os: "windows", lastSeen: now - 94 * DAY_MS, why: "old" },
    { id: "43", name: "travel-exit", user: "alex", os: "linux", lastSeen: now - 63 * DAY_MS, why: "old", exit: true },
    { id: "42", name: "iphone-1", user: "alex", os: "iOS", lastSeen: now - 41 * DAY_MS, why: "dup", twin: "iphone" },
  ].filter((d) => live(d.id));
}
export const DEMO_CLEANUP_IDS = ["41", "42", "43"];

// ------------------------------------------------------------------ a34 Headplane down

export const HP_ROW = "a34";
// What the helper says Headplane is doing (`hpl.s`): up, or one of the ways it isn't. `starting` is its health check's
// first wait, never down.
export const HPL_STATES = ["up", "starting", "stopped", "restarting", "unhealthy", "paused", "failed", "gone"];
const HP_FRESH_MS = 25 * 60e3;
// The helper's word that it's down must hold on this many ticks in a row: a One-tap update or a restart takes seconds.
const HP_TICKS = 2;

// Whether a34 speaks for Headplane on this server: on, and the helper reports it (a4 then holds its own Admin down, so
// the same outage isn't said twice; index.js).
export function hpCovers(on, box, now) {
  const h = box && box.health;
  return !!(on && h && h.hpl && Number.isFinite(box.helperAt) && now - box.helperAt <= HP_FRESH_MS);
}

// a34 for one cron tick. Down when the helper's word that Headplane isn't up held on HP_TICKS ticks in a row
// (`state.hpRun`: {at, n}, the report time last counted and how many), or the admin page's outside check says it's
// down (`adminDown`, a4's own count) while the helper knows Headplane is here. Said once (`state.hpDown`: {since}),
// back once when both are fine again. Held while the server's own checks fail (`serverBad`: Server down says it, and
// a34 must not say it again), while the helper is silent, and in a quiet window (said after it, if still true). Off:
// nothing kept, nothing said. A report with no word on Headplane (helper 1.3.24: Docker not answering in time, or a
// helper that no longer knows Headplane here) starts the tick count again but keeps a Down already said: it's ended
// only by Headplane seen up again, never dropped quietly.
export async function checkHeadplane({ state, box, now, on, quiet = false, serverBad = false, adminDown = false, path = "/admin", named = {}, send }) {
  const h = box && box.health;
  const hp = h && h.hpl && HPL_STATES.includes(h.hpl.s) ? h.hpl : null;
  if (!on) { delete state.hpRun; delete state.hpDown; return; }
  if (h && !hp) { delete state.hpRun; return; }
  if (serverBad || !hp) return;
  const at = box.helperAt;
  if (!Number.isFinite(at) || now - at > HP_FRESH_MS) return;
  const inside = hp.s !== "up" && hp.s !== "starting";
  const run = state.hpRun && Number.isFinite(state.hpRun.at) ? state.hpRun : null;
  if (inside) {
    if (!run || run.at !== at) state.hpRun = { at, n: Math.min(((run && run.n) || 0) + 1, 9) };
  } else delete state.hpRun;
  const insideDown = inside && state.hpRun && state.hpRun.n >= HP_TICKS;
  if (quiet) return;
  if (state.hpDown) {
    if (!inside && !adminDown) {
      const since = Number.isFinite(state.hpDown.since) ? state.hpDown.since : now;
      delete state.hpDown;
      await send({ type: "hp.up", since, until: now, ...named });
    }
    return;
  }
  if (!insideDown && !adminDown) return;
  state.hpDown = { since: now };
  // In the helper's words when it says why (one tick is enough once the outside check agrees), else the outside's.
  await send({ type: "hp.down", s: inside ? hp.s : "up", ...(inside && Number.isInteger(hp.x) ? { x: hp.x } : {}),
    ...(hp.w === "unit" ? { unit: true } : {}), ...(!inside ? { outside: true, path } : {}), since: now, ...named });
}

// ------------------------------------------------------------------ a35 Access rules changed

export const RULES_ROW = "a35";
const POL_FRESH_MS = 25 * 60e3;

// Whether a35 speaks for the access rules here: on, and the helper reports them lately as a real digest (a12 then
// leaves out its own "ACL policy edited.", so one edit isn't said twice; index.js checkAccessPublic). A reading of
// "none" never hides a12's line (1.3.7: a helper that can't see the rules mustn't silence the one that can).
export function rulesCovers(on, box, now) {
  const p = box && box.health && box.health.pol;
  return !!(on && p && typeof p.d === "string" && /^[0-9a-f]{16}$/.test(p.d) && Number.isFinite(box.helperAt) && now - box.helperAt <= POL_FRESH_MS);
}

// a35 for one cron tick, from the helper's `pol`. `state.rules`: {d, bad?}, the digest last seen ("" for none) and the
// one headscale turned away. The first reading is learned quietly. A new digest is said once, unless it's pingaling's
// own rollback (`by`: its job already said so); a digest this headscale turns away is said once too, changed or not.
// Held while the helper is silent and in a quiet window (said after it, if still so). Off, or a helper that reads no
// headscale here: nothing kept, nothing said.
export async function checkRules({ state, box, now, on, quiet = false, named = {}, send }) {
  const h = box && box.health;
  const p = h && h.pol;
  if (!on || (h && !p)) { delete state.rules; return; }
  if (!p || !Number.isFinite(box.helperAt) || now - box.helperAt > POL_FRESH_MS || quiet) return;
  const d = p.none ? "" : p.d;
  const was = state.rules && typeof state.rules.d === "string" ? state.rules : null;
  const next = { d, ...(p.ok === false ? { bad: d } : {}) };
  if (!was || was.d !== next.d || was.bad !== next.bad) state.rules = next;
  if (!was) return;
  const changed = was.d !== d;
  const rejected = p.ok === false && was.bad !== d;
  if (!rejected && (!changed || p.by === "pingaling")) return;
  await send({ type: "rules.changed", changed, m: p.m, ...(p.none ? { none: true } : {}),
    at: changed && Number.isFinite(p.ch) ? p.ch * 1000 : now,
    ...(p.ok === false ? { ok: false, ...(p.why ? { why: p.why } : {}) } : {}),
    // Roll back offers the nightly copy from before the change while they differ from it.
    ...(p.bk && p.bk.d !== d ? { back: true } : {}), ...named });
}

// Upkeep's Access rules row (1.3.7), for an app that knows `rules137` (appapi.js): from the helper's `pol`,
// never the rules themselves. Tier 0 (amber) while this headscale doesn't accept them, 1 while they differ from the
// nightly copy from before the change (Roll back: actions.js rulesOneTap), else 2. None while the helper is silent,
// or where it reads no headscale.
export function rulesRow(m, now, c) {
  const p = m && !m.stale ? m.pol : null;
  if (!p) return null;
  const host = c.name;
  const where = p.m === "db" ? "kept in headscale's database" : "kept in a file headscale reads";
  const differs = !!(p.bk && p.bk.d !== (p.d || ""));
  const night = p.bk ? clockText(p.bk.at * 1000, now, c) : "";
  const recent = Number.isFinite(p.ch) && now - p.ch * 1000 < 864e5;
  const row = (tier, value, what, warn = false) => ({ id: "rules", tier, name: "Access rules", value, badge: warn ? "failed" : "", warn, what });
  if (p.ok === false) {
    const why = p.why ? `: ${p.why.replace(/[.!?]?$/, ".")}` : ".";
    return row(0, "not accepted", `headscale on ${host} doesn't accept its access rules${why} It won't start on them, so fix them${differs ? " or roll back to the nightly copy from before the change," : ""} before it next restarts.`, true);
  }
  if (p.none) {
    return row(differs ? 1 : 2, "none set", `headscale on ${host} has no access rules, so every device can reach every other.${differs ? ` The nightly copy from before the change has the ones it had then (${night}).` : ""}`);
  }
  if (differs) {
    return row(1, Number.isFinite(p.ch) ? `changed ${clockText(p.ch * 1000, now, c)}` : "changed",
      `They've changed since the nightly copy kept on ${host} (${night}). If that wasn't you, roll them back.`);
  }
  if (p.by === "pingaling" && recent) {
    return row(2, `rolled back ${clockText(p.ch * 1000, now, c)}`, `Back to the nightly copy from before the change, kept on ${host}, from pingaling. Today's are kept on ${host} too.`);
  }
  if (!p.bk) {
    return row(2, recent ? `changed ${clockText(p.ch * 1000, now, c)}` : "watched", `headscale's access rules on ${host}, ${where}. The nightly backup keeps a copy of them from tonight, so you can roll back to it.`);
  }
  return row(2, "same as last night", `headscale's access rules on ${host}, ${where}. Each night's backup keeps a copy of them there.`);
}

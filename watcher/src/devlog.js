// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The Device page's 7 days (pingaling 1.1): when each device came online and went offline.
//
// Kept in `recent.devlog`, which the cron writes every tick anyway, so it costs no KV write of
// its own. Each device is one list of whole minutes since 1970: positive when it came online then, negative when
// it went offline. The first entry is what the watcher first saw (or the state at the week's start, once older
// entries are trimmed), so the page can tell "off" from "not watched yet".
//
//   { v: 1, sig: "headscale|https://hs.example.net", d: { "4": [29371200, -29371815, 29371990] } }
//
// `sig` is the network's (config netSigOf, as src:nodes keeps it): another network starts a new record.
//
// Only the public watcher keeps it (the personal edition's page has no Device page), only from a fresh read of
// the device list (a list that couldn't be read says nothing about who left), and never on the demo, whose week
// is made up here from its made-up devices (demoLog).
import { demoNodes } from "./sources/demo.js";

export const DEVLOG_DAYS = 7;
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const WINDOW = DEVLOG_DAYS * DAY;
// A device that comes and goes every 5-minute check for a week makes 2,016 entries; it keeps its last 400
// (about 3,600 bytes, the newest 2.8 days of it), and the page says "watched since" where they start.
export const MAX_ENTRIES = 400;
// A tailnet bigger than this keeps the first 300 by id (the watcher lists at most a few hundred).
export const MAX_DEVICES = 300;

const minute = (ms) => Math.floor(ms / MIN);
const ms = (v) => (typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN);

// When it really changed, if the source says so: the device's own `since` (coming online) or its last-seen time
// (going offline), when that falls after the last entry and isn't in the future; else this check's time.
function flipAt(n, on, lastMin, now) {
  const fits = (t) => Number.isFinite(t) && t <= now && minute(t) > lastMin;
  const said = on ? [ms(n.since)] : [ms(n.lastSeen), ms(n.since)];
  for (const t of said) if (fits(t)) return minute(t);
  return Math.max(minute(now), lastMin);
}

// The first entry for a device first seen now: online since its `since`, offline since it was last seen, at most
// a week back; this check's time when the source says neither.
function firstAt(n, on, now) {
  const t = on ? ms(n.since) : ms(n.lastSeen);
  const at = Number.isFinite(t) && t <= now ? Math.max(t, now - WINDOW) : now;
  return minute(at);
}

// A week back from now, the first entry moved up to it and anything older dropped.
function trim(list, cutoff) {
  let i = 0;
  while (i + 1 < list.length && Math.abs(list[i + 1]) <= cutoff) i++;
  const out = i ? list.slice(i) : list.slice();
  if (out.length && Math.abs(out[0]) < cutoff) out[0] = Math.sign(out[0]) * cutoff;
  return out.length > MAX_ENTRIES ? out.slice(-MAX_ENTRIES) : out;
}

const valid = (list) => Array.isArray(list) && list.length > 0 && list.every((x) => Number.isInteger(x) && x !== 0);

// This check's devlog from the last one and the merged device map ({id: {online, since?, lastSeen?}}). A device
// no longer listed keeps its week until its last entry is a week old.
export function devlogTick(prev, nodes, now, sig = null) {
  const before = (prev && prev.v === 1 && (prev.sig ?? null) === sig && prev.d && typeof prev.d === "object") ? prev.d : {};
  const cutoff = minute(now - WINDOW);
  const d = {};
  const ids = Object.keys(nodes || {}).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).slice(0, MAX_DEVICES);
  for (const id of ids) {
    const n = nodes[id] || {};
    const on = !!n.online;
    const old = valid(before[id]) ? before[id] : null;
    let list;
    if (!old) list = [on ? firstAt(n, on, now) : -firstAt(n, on, now)];
    else {
      list = old.slice();
      const last = list[list.length - 1];
      if (last > 0 !== on) {
        const at = flipAt(n, on, Math.abs(last), now);
        list.push(on ? at : -at);
      }
    }
    d[id] = trim(list, cutoff);
  }
  for (const [id, list] of Object.entries(before)) {
    if (d[id] || !valid(list) || Object.keys(d).length >= MAX_DEVICES) continue;
    if (Math.abs(list[list.length - 1]) > cutoff) d[id] = trim(list, cutoff);
  }
  return sig === null ? { v: 1, d } : { v: 1, sig, d };
}

// GET /api/v1/devices/{id}/history's answer from one device's list: its online spans inside the
// week, oldest first (`off` null while it's still on), where the record starts (`known`), and the last time it
// came online and went offline that the watcher saw happen (the first entry is a sighting, not a change).
export function historyAnswer(id, list, now) {
  const from = now - WINDOW;
  const base = { id: String(id), days: DEVLOG_DAYS, from, until: now };
  if (!valid(list)) return { ...base, known: null, spans: [], cameOnline: null, wentOffline: null };
  const at = (x) => Math.min(now, Math.max(from, Math.abs(x) * MIN));
  const spans = [];
  let open = null;
  for (const x of list) {
    if (x > 0 && open === null) open = at(x);
    else if (x < 0 && open !== null) {
      spans.push({ on: open, off: at(x) });
      open = null;
    }
  }
  if (open !== null) spans.push({ on: open, off: null });
  let cameOnline = null, wentOffline = null;
  for (let i = 1; i < list.length; i++) {
    if (list[i] > 0) cameOnline = Math.abs(list[i]) * MIN; else wentOffline = Math.abs(list[i]) * MIN;
  }
  return { ...base, known: at(list[0]), spans: spans.filter((s) => s.off === null || s.off > s.on), cameOnline, wentOffline };
}

// The demo's made-up week for one of its devices: the current state from its `since`, and before it, turns
// off and on whose lengths come from its id (the same every time), back past the week's start. A device on for
// more than a week is one entry.
export function demoLog(id, now = Date.now()) {
  const n = demoNodes(now).nodes[String(id)];
  if (!n) return null;
  let seed = 0;
  for (const ch of String(id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const from = now - WINDOW;
  const out = [];
  let on = !!n.online;
  let t = on ? n.since : n.lastSeen || n.since;
  // Servers and exit nodes rarely go; phones, laptops and tablets come and go most days.
  const steady = /linux/.test(n.os || "") || n.exit;
  while (t > from && out.length < 40) {
    out.unshift(on ? minute(t) : -minute(t));
    on = !on;
    // Back to the change before this one: an off span of 20 minutes to 9 hours, an on span of 3 to 40 hours.
    t -= on ? (steady ? 2 : 3) * HOUR + rnd() * (steady ? 60 : 37) * HOUR : (steady ? 4 : 20) * MIN + rnd() * (steady ? 40 * MIN : 9 * HOUR);
  }
  out.unshift(on ? minute(from) : -minute(from));
  return out;
}

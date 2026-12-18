// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// a41 Exit IP changed (1.3.8). Where an exit node's traffic leaves for the internet (its way out), read from the app's own requests
// through it, and said once when it changes: "office-exit's IP changed 🔁", the network before and after, and that
// sites may ask you to verify again. Its own row, not a28's: a28 reads where devices connect from (headscale's
// endpoints), which for an exit whose traffic leaves through a VPN or a second line is another address altogether.
//
// The reading (readExitIp, on the app's route read, GET /devices; index.js noteExitIp): an app of 1.3.8 or later that
// goes out through exit X names it (`Pingaling-Exit: X`), only while a41 is on and only once its way out has held about
// 10 minutes (a switch of exit can take the watcher that long to hear). The watcher hashes the address the request came
// from with the endpoint salt (digest16, as the helper's `ep`; never the address itself) and keeps, per exit
// and per family (IPv4, or an IPv6 /64), the last one read: `{h, at, k, org?, city?, own?}` in KV `exitip`. `k` is 2
// once the same address is read again EXITIP_HOLD_MIN minutes or more after the first ("and the next reading still says
// so"); `own` when it is X's own address as headscale sees it connect (an ordinary exit). Written only when the address
// read differs, or on that second reading: never in steady state, and at most EXITIP_WRITES_DAY times a UTC day (a VPN
// that hands out a new address on every connection never settles, so it is never said, and never costs more).
// Not read as X's way out: X isn't an approved exit online now; the address is another device's own and not X's (going
// out directly, or through another exit before the watcher heard of the switch); it is another exit's settled way out.
//
// The judging (checkExitIp, each cron tick while a41 is on): each exit's settled way out (its IPv4 when one was ever
// read, else its IPv6) against the one last said or learned, `state.exitIp` ({id: {f, h, org?, city?, own?}}, lasting,
// written only on the tick that changes it). The first is learned quietly; a new one is said once. Said once with a28:
// when the old and the new way out are both the exit's own address (an ordinary exit, whose way out is where it
// connects from) and a28 is on, a28 says it (sooner, no phone needed) and a41 learns it quietly. Held while a quiet
// window is on; said after it. An exit removed, or no longer one, is forgotten. Off forgets both memos.
//
// The gap, said in the row's own words: it learns an exit's address only while a device with pingaling goes out through
// it, not on a clock; an exit nobody with pingaling uses is never read, and a change shows the next time someone does.
// 1.3.8 (exits.js clockReadings): except an exit running on the server itself, which its helper reads every 15 minutes
// from inside its own network (`clock`, its settled readings in this file's words). There a settled clock reading
// stands in for the app's: fresher, and there with nobody riding.
import { digest16 } from "./sources/merge.js";
import { isId } from "./ids.js";

export const EXITIP_KEY = "exitip";
export const EXITIP_HOLD_MIN = 5;
export const EXITIP_WRITES_DAY = 24;
const EXITS_MAX = 32;
const H16 = /^[0-9a-f]{16}$/;
const DAY_MS = 864e5;

// A reading slot, checked: anything malformed is dropped.
function slotOf(s) {
  if (!s || typeof s !== "object" || !H16.test(String(s.h)) || !Number.isFinite(s.at)) return null;
  return { h: s.h, at: s.at, k: s.k === 2 ? 2 : 1, ...(typeof s.org === "string" && s.org ? { org: s.org.slice(0, 24) } : {}),
    ...(typeof s.city === "string" && s.city ? { city: s.city.slice(0, 48) } : {}), ...(s.own === true ? { own: true } : {}) };
}

// KV `exitip`, checked: {v, d, n, x: {id: {"4"?, "6"?}}}.
export function exitIpMemo(m) {
  const out = { v: 1, d: 0, n: 0, x: {} };
  if (!m || typeof m !== "object") return out;
  if (Number.isInteger(m.d) && Number.isInteger(m.n) && m.n >= 0) { out.d = m.d; out.n = m.n; }
  for (const [id, r] of Object.entries(m.x && typeof m.x === "object" ? m.x : {}).slice(0, EXITS_MAX)) {
    if (!isId(id) || !r || typeof r !== "object") continue;
    const four = slotOf(r["4"]), six = slotOf(r["6"]);
    if (four || six) out.x[id] = { ...(four ? { 4: four } : {}), ...(six ? { 6: six } : {}) };
  }
  return out;
}

// state.exitIp, checked.
export function exitSaid(m) {
  const out = {};
  if (!m || typeof m !== "object" || Array.isArray(m)) return out;
  for (const [id, s] of Object.entries(m).slice(0, EXITS_MAX)) {
    if (!isId(id) || !s || (s.f !== "4" && s.f !== "6") || !H16.test(String(s.h))) continue;
    out[id] = { f: s.f, h: s.h, ...(typeof s.org === "string" && s.org ? { org: s.org.slice(0, 24) } : {}),
      ...(typeof s.city === "string" && s.city ? { city: s.city.slice(0, 48) } : {}), ...(s.own === true ? { own: true } : {}) };
  }
  return out;
}

// One reading: exit `x` named by the app, the request's address as addrKey has it (`key`), the endpoint salt, the
// stored devices, the network Cloudflare placed the address on (`org` short, `city`). Answers the memo to write, or
// null when nothing changed (or nothing may be read).
export async function readExitIp({ x, key, salt, box, org = "", city = "", now, memo }) {
  if (!isId(x) || !key || !/^[0-9a-f]{32}$/.test(String(salt || "")) || !box || !box.nodes) return null;
  const n = box.nodes[x];
  if (!n || !n.exit || !n.online) return null;
  const h = await digest16(salt, key);
  const f = key.includes(":") ? "6" : "4";
  const own = Array.isArray(n.ep) && n.ep.includes(h);
  if (!own && Object.entries(box.nodes).some(([id, d]) => id !== String(x) && d && d.online && Array.isArray(d.ep) && d.ep.includes(h))) return null;
  const m = exitIpMemo(memo);
  if (Object.entries(m.x).some(([id, r]) => id !== String(x) && r[f] && r[f].k === 2 && r[f].h === h)) return null;
  const slot = (m.x[x] || {})[f];
  let next;
  if (!slot || slot.h !== h) next = { h, at: now, k: 1 };
  else if (slot.k < 2 && now - slot.at >= EXITIP_HOLD_MIN * 60e3) next = { h, at: slot.at, k: 2 };
  else return null;
  const day = Math.floor(now / DAY_MS);
  const used = m.d === day ? m.n : 0;
  if (used >= EXITIP_WRITES_DAY) return null;
  if (org) next.org = String(org).slice(0, 24);
  if (city) next.city = String(city).slice(0, 48);
  if (own) next.own = true;
  m.x[x] = { ...(m.x[x] || {}), [f]: next };
  // The newest EXITS_MAX exits read.
  const ids = Object.keys(m.x);
  if (ids.length > EXITS_MAX) {
    const last = (r) => Math.max(...Object.values(r).map((s) => s.at));
    for (const id of ids.sort((a, b) => last(m.x[a]) - last(m.x[b])).slice(0, ids.length - EXITS_MAX)) delete m.x[id];
  }
  m.d = day;
  m.n = used + 1;
  return m;
}

// One cron tick, while a41 is on (`on`): `seen` is KV `exitip` as read this tick; `a28on`, whether a28 says an exit's own
// address changing; `label(org, city)` the network's words ("Metro ISP · Tidemoor"); `send(event)` fires a41. Answers
// whether `state.exitIp` changed (the tick's state write carries it). Off: forgotten (the caller deletes `exitip`).
export async function checkExitIp({ state, box, seen, clock = {}, on, quiet = false, a28on = false, label, send }) {
  const said = exitSaid(state.exitIp);
  if (!on) { delete state.exitIp; return Object.keys(said).length > 0; }
  if (!box || !box.nodes) return false;
  const nodes = box.nodes;
  const next = {};
  for (const [id, s] of Object.entries(said)) if (nodes[id] && nodes[id].exit) next[id] = s;
  const m = exitIpMemo(seen);
  // The helper's clock readings (exits.js), each as the exit's one settled reading.
  for (const [id, c] of Object.entries(clock && typeof clock === "object" ? clock : {})) {
    if (isId(id) && c && H16.test(String(c.h)) && (c.f === "4" || c.f === "6")) m.x[id] = { [c.f]: { h: c.h, at: 0, k: 2, ...(c.org ? { org: c.org } : {}), ...(c.city ? { city: c.city } : {}), ...(c.own ? { own: true } : {}) } };
  }
  for (const [id, r] of Object.entries(m.x)) {
    const n = nodes[id];
    if (!n || !n.exit) continue;
    const f = r["4"] ? "4" : "6";
    const s = r[f];
    if (!s || s.k !== 2) continue;
    const was = next[id];
    const now = { f, h: s.h, ...(s.org ? { org: s.org } : {}), ...(s.city ? { city: s.city } : {}), ...(s.own ? { own: true } : {}) };
    // The first way out read (or the first of its kind: an IPv4 after only IPv6), learned quietly.
    if (!was || was.f !== f) { next[id] = now; continue; }
    if (was.h === s.h) continue;
    if (quiet) continue;
    if (!(a28on && was.own && s.own)) {
      const name = n.name || `node ${id}`;
      await send({ type: "exit.ip", id: String(id), name, was: label(was.org, was.city) || null, now: label(s.org, s.city) || null,
        nodes: [{ id: String(id), name }] });
    }
    next[id] = now;
  }
  const moved = JSON.stringify(next) !== JSON.stringify(said);
  if (Object.keys(next).length) state.exitIp = next; else delete state.exitIp;
  return moved;
}

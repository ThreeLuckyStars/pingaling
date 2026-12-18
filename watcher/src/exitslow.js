// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.7's a37, Exit node slow: an exit node whose round trip from the server stays well above its
// own normal. pingaling Pro as every alert, off until switched on, as a23 Relay only and a26 Packet loss, and built
// the way they are (index.js checkRelayed, checkLoss).
//
// The readings are the helper's own: its `tailscale ping` of each device from the server every five minutes (`ping.ms`),
// counted once per stored report (`helperAt`, which moves at most every 10 minutes for a changed round trip and every
// 20 for an unchanged one), so a tick that reads the same report adds nothing. Each exit node's typical is the median
// of its last SLOW_KEEP readings, slow ones included (a spell that lasts hours becomes its new normal, and quietly
// ends); it's judged only once SLOW_LEARN readings are kept (about an hour after switching it on, or after the node
// first shows up). Slow: SLOW_X times its typical or more AND SLOW_PLUS_MS or more over it (alerts.js), so a 2 ms LAN
// exit node at 5 ms isn't slow, nor a 120 ms far one at 165. Said once it has been slow on every reading for SLOW_MIN
// minutes (at least 2 readings, as a26's), several that crossed in one tick in one push; once per spell: nothing again
// until a reading isn't slow. 1.3.39: a spell said ends only after CONN_GOOD readings in a row that aren't slow (the
// demo's one), and the push goes through index.js sayConnTrouble (`out`): with a26 and a23 for the same device in the
// same tick one Connection trouble push, none while another of the three has a spell said for it, at most one in
// CONN_QUIET_H hours for a device.
//
// Only exit nodes (a node that offers the internet, approved: `exit`), never the server's own node, only while online
// with a round trip (offline is a9's Exit node offline). A tick with no fresh reading (offline, not pinged, the helper's
// report older than FRESH_MS) keeps the typical, starts a run again and keeps a spell already said. Held while the
// server's outage is open (a1). In maintenance it counts but says nothing; still slow when the window ends, it's said
// at the next reading. Off, or where the row can't apply: nothing kept, so switching it on learns afresh.
//
// Nothing here writes KV: the memo, `state.slowRun` ({id: {r, at, first?, n?, said?, g?}}; `g`, 1.3.39: good readings in
// a row while a spell is said), is the state's volatile part
// (index.js volatileOf), which rides in `recent`, written every tick anyway; the alert adds no event. So it costs no
// KV write at all, in steady state or when it speaks. The demo judges against its made-up round trips (`demoTyp`), and
// says it on its first slow reading ("Demo: network trouble" slows office-exit).
import { SLOW_MIN, SLOW_PLUS_MS, SLOW_X, connGood } from "./alerts.js";
import { exitSaid } from "./exitip.js";
import { standbyFor } from "./exits.js";

export const SLOW_ROW = "a37";
// Each exit node's last readings, for its typical: 2 to 4 hours of the helper's stored reports.
export const SLOW_KEEP = 12;
// The readings it needs before it judges a node at all: about an hour.
export const SLOW_LEARN = 6;
// As a26's LOSS_READINGS: at least this many slow readings, SLOW_MIN minutes from the first.
export const SLOW_READINGS = 2;
// As index.js RELAY_FRESH_MS: boxnodes is rewritten at least every 20 minutes while the helper reports.
const FRESH_MS = 25 * 60e3;

// The typical round trip: the median of the readings kept, the lower of the middle two of an even count (so one slow
// reading among a few never lifts it). null with none.
export function typicalOf(r) {
  const xs = (Array.isArray(r) ? r : []).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return xs.length ? xs[Math.floor((xs.length - 1) / 2)] : null;
}
export const isSlow = (ms, typ) => Number.isFinite(ms) && Number.isFinite(typ) && ms >= typ * SLOW_X && ms >= typ + SLOW_PLUS_MS;

const memoOk = (m) => !!m && typeof m === "object" && !Array.isArray(m) && Object.keys(m).length > 0;
// One node's memo as kept: its readings, the report last counted, a run (first, n) or a spell said, each only if sound.
function entryOf(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return {};
  const r = Array.isArray(m.r) ? m.r.filter((x) => Number.isInteger(x) && x >= 0 && x <= 60000).slice(-SLOW_KEEP) : [];
  return {
    ...(r.length ? { r } : {}),
    ...(Number.isFinite(m.at) ? { at: m.at } : {}),
    ...(Number.isFinite(m.said) ? { said: m.said, ...(Number.isInteger(m.g) && m.g > 0 ? { g: m.g } : {}) }
      : Number.isFinite(m.first) && Number.isInteger(m.n) && m.n > 0 ? { first: m.first, n: m.n } : {}),
  };
}

// a37 for one cron tick. `on`: the row is on and applies here (public, a network whose helper pings its devices).
// `serverDown`: a1's outage is open. `quiet`: a maintenance window. `out` (1.3.39): where the exit nodes that crossed
// this tick go ({row, id, name, ms, typ}), for index.js sayConnTrouble to say; each is marked said here.
export async function checkExitSlow({ state, box, now, on, quiet = false, serverDown = false, demoTyp = null, out = [] }) {
  if (!on) { delete state.slowRun; return; }
  if (serverDown) return;
  const run = memoOk(state.slowRun) ? state.slowRun : {};
  const nodes = (box && box.nodes) || {};
  const fresh = !!box && Number.isFinite(box.helperAt) && now - box.helperAt < FRESH_MS;
  const at = fresh ? box.helperAt : null;
  const self = box && box.self ? String(box.self) : "";
  const good = connGood(!!demoTyp);
  const next = {}, crossed = [];
  for (const [id, n] of Object.entries(nodes)) {
    if (!n || !n.exit || id === self) continue;
    const m = entryOf(run[id]);
    const ms = fresh && n.online && n.ping && Number.isFinite(n.ping.ms) ? n.ping.ms : null;
    if (ms === null) {
      // No fresh reading: the typical kept, a run starts again, a spell already said stays said.
      const { first, n: count, ...kept } = m;
      if (memoOk(kept)) next[id] = kept;
      continue;
    }
    // The same report as a tick before: nothing new to count.
    if (m.at === at) { next[id] = m; continue; }
    const r = m.r || [];
    const typ = demoTyp ? (Number.isFinite(demoTyp[id]) ? demoTyp[id] : null) : r.length >= SLOW_LEARN ? typicalOf(r) : null;
    const e = { r: [...r, Math.min(60000, Math.round(ms))].slice(-SLOW_KEEP), at };
    if (isSlow(ms, typ)) {
      if (Number.isFinite(m.said)) e.said = m.said;
      else {
        Object.assign(e, Number.isFinite(m.first) ? { first: m.first, n: Math.min(m.n + 1, 99) } : { first: at, n: 1 });
        if (demoTyp || (e.n >= SLOW_READINGS && at - e.first >= SLOW_MIN * 60e3)) {
          // 1.3.8 (Switch to this exit, exits.js standbyFor): the best standby, for its words.
          const alt = standbyFor({ box, id, said: exitSaid(state.exitIp), self });
          crossed.push({ row: SLOW_ROW, id, name: n.name || `node ${id}`, ms: Math.round(ms), typ: Math.max(1, Math.round(typ)), ...(alt ? { alt } : {}) });
        }
      }
    } else if (Number.isFinite(m.said) && (m.g || 0) + 1 < good) {
      // Not slow while a spell is said: one more good reading in a row; the spell ends at CONN_GOOD (1.3.39).
      Object.assign(e, { said: m.said, g: (m.g || 0) + 1 });
    }
    // Not slow, a run (or a spell after its good readings) is over: nothing but its readings kept.
    next[id] = e;
  }
  if (crossed.length && !quiet) {
    for (const x of crossed) {
      out.push(x);
      const { first, n: count, ...e } = next[x.id];
      next[x.id] = { ...e, said: now };
    }
  }
  if (memoOk(next)) state.slowRun = next; else delete state.slowRun;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.8's server control, the watcher's part:
//
//   Network speed             Upkeep's Network speed row, from the helper's `tn` (helper source after 1.3.25): the
//                             kernel's TCP congestion control and queue, and UDP GRO forwarding on the server's internet
//                             card. Turn on (pingaling Pro): BBR with fq and GRO forwarding, kept across reboots
//                             (actions.js tuneOneTap, kind `tune`, to `speed`).
//   Offline delay             Upkeep's "Devices show offline" row: how long a device that drops off silently still shows
//                             online (the kernel's tcp_retries2: 15 means about 15 minutes). Show sooner (Pro): 8, about
//                             2 minutes, with its trade said (kind `tune`, to `offline`).
//   Peer relay                Upkeep's Peer relay row (free) and a device's partners on its own page, from the helper's
//                             `pr`: Tailscale's peer relay on the server and the pairs of devices it carries. a70 Peer
//                             relay (Pro, off until switched on): a new pair, the relay off for 10 minutes, and back.
//   Backups                   Upkeep's Backups row, from the helper's `bl`: the nightly backups kept, each listed with
//                             Put this back… (restore.js, Pro: kind `restore`), and how to move headscale to a new
//                             machine. PostgreSQL's: the steps by hand.
//
// The restarts and relay settings are One-taps only (actions.js serviceOneTap, exitOneTap,
// relayOneTap); what the helper can do here comes in its report's `onetap.sc`.
//
// Nothing here writes KV itself: a70's memo rides in `state` (`prelay`, lasting, written only on a tick where it moves:
// a pair new or gone, the relay going off or back). The report's `pr` is written at once only when the relay goes on or
// off or carries a pair it didn't (prNews); its byte counts ride along (ctlQuiet).
import { clockText, dateText, durText } from "./time.js";
import { blHealth, demoBl, pgWhat, roRowBits } from "./restore.js";

// Upkeep's rows, for an app that knows `ctl138` (appapi.js).
export const CTL_ROWS = ["speed", "offline", "peerrelay", "backups"];
export const PR_ROW = "a70";

const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
const epoch = (x) => int(x, 1e9, 4e9);
const ID_RE = /^\d{1,10}$/;
const KNAME_RE = /^[a-z0-9_]{1,16}$/;
const IFACE_RE = /^[A-Za-z0-9_.:@-]{1,15}$/;
// The most pairs the helper lists (its PR_MAX).
export const PR_PAIRS_MAX = 16;

// ------------------------------------------------------------------ the report

// The helper's `tn`, `pr` and `bl`, bounded into the stored health (vitals.js helperHealth calls this).
//   tn  {cc, qd, r2?, bbr, if?, gro?, f?, can}: the congestion control and queue now, tcp_retries2, BBR there, the
//       internet card and its UDP GRO forwarding ("on", "off"; absent where the card can't), the settings pingaling
//       wrote (`f`: speed, offline), and whether the helper can change them here (never in a container).
//   pr  {port, pairs: [{a, b, by}]}: Tailscale's peer relay on its UDP port (0: off), each pair of devices it carried
//       30 packets or more each way since its last look (headscale ids, a < b; `by`: bytes since then). Absent where the
//       server's Tailscale doesn't say (none here, or older than the peer relay).
//   bl  {n, new?, old?, now?, l?, pg?}: the nightly backups kept, the newest and oldest (epoch seconds), and Back up now's;
//       (restore.js blHealth) each by the name Put back takes, and `pg` for headscale's database in PostgreSQL.
export function ctlHealth(v, out) {
  const t = v && v.tn;
  const kname = (x) => typeof x === "string" && KNAME_RE.test(x);
  if (t && typeof t === "object" && typeof t.can === "boolean" && kname(t.cc)) {
    const tn = { cc: t.cc, ...(kname(t.qd) ? { qd: t.qd } : {}), bbr: t.bbr === true, can: t.can };
    if (int(t.r2, 1, 100) != null) tn.r2 = t.r2;
    if (typeof t.if === "string" && IFACE_RE.test(t.if)) tn.if = t.if;
    if (t.gro === "on" || t.gro === "off") tn.gro = t.gro;
    const f = Array.isArray(t.f) ? ["speed", "offline"].filter((w) => t.f.includes(w)) : [];
    if (f.length) tn.f = f;
    out.tn = tn;
  }
  const p = v && v.pr;
  if (p && typeof p === "object" && int(p.port, 0, 65535) != null) {
    if (!p.port) out.pr = { port: 0 };
    else {
      const seen = new Set();
      const pairs = (Array.isArray(p.pairs) ? p.pairs : [])
        .filter((x) => x && ID_RE.test(String(x.a)) && ID_RE.test(String(x.b)) && String(x.a) !== String(x.b))
        .map((x) => { const [a, b] = [String(x.a), String(x.b)].sort((m, n) => Number(m) - Number(n)); return { a, b, by: int(x.by, 0, 1e15) ?? 0 }; })
        .filter((x) => !seen.has(`${x.a},${x.b}`) && seen.add(`${x.a},${x.b}`))
        .slice(0, PR_PAIRS_MAX);
      out.pr = { port: p.port, pairs };
    }
  }
  const bl = blHealth(v && v.bl);
  if (bl) out.bl = bl;
}

const prKeys = (pr) => (pr && pr.port ? (pr.pairs || []).map((x) => `${x.a},${x.b}`) : []);
// receiveReport's quiet view of them (index.js): the pairs without their bytes, which move every 5 minutes and ride
// along on the next write.
export function ctlQuiet(h) {
  return h && h.pr ? { pr: { port: h.pr.port, pairs: prKeys(h.pr) } } : {};
}
// Written at once (index.js receiveReport): the relay going on or off, or carrying a pair it didn't, so a70 says it on
// the next tick. A pair gone waits like any minor change.
export function prNews(prev, next) {
  const a = prev && prev.pr, b = next && next.pr;
  if (!b) return false;
  if (!a || !!a.port !== !!b.port) return true;
  const was = new Set(prKeys(a));
  return prKeys(b).some((k) => !was.has(k));
}

// ------------------------------------------------------------------ the rows

// About how long a device that dropped off silently still shows online: the kernel gives up on its connection after
// tcp_retries2 retries, each waiting twice as long as the one before (from 200 ms, at most 2 minutes). 15: about 15
// minutes; 8: about 2.
export function offlineSecs(r2) {
  let s = 0;
  for (let i = 0; i <= r2; i++) s += Math.min(0.2 * 2 ** i, 120);
  return Math.round(s);
}
const minText = (s) => `${Math.max(1, Math.round(s / 60))} min`;

// A device's name from the stored list; `node <id>` for one it doesn't know.
const nameOf = (box, id) => (box && box.nodes && box.nodes[id] && box.nodes[id].name) || `node ${id}`;
// The server's own peer relay, as pingaling says a relayed leg: "relay · <server>".
export const ownRelay = (host) => `relay · ${host}`;

// Upkeep's server-control rows (1.3.8), after the server's own rows, for an app that knows `ctl138`. `m` the vitals
// model (helper health and its time), `c` the network's config, `box` for device names. None while the helper is
// silent (stale), and each only where the helper reports it.
export function ctlRows(m, now, c, box) {
  if (!m || m.stale) return [];
  const host = c.name;
  const rows = [];
  const row = (id, name, value, what, extra = {}) => ({ id, tier: 2, name, value, badge: "", warn: false, what, ...extra });
  const t = m.tn;
  if (t) {
    const fast = t.cc === "bbr" && t.qd === "fq";
    const gro = t.gro === "on";
    const now2 = `${host} uses ${t.cc === "bbr" ? "BBR" : t.cc}${t.qd ? ` with ${t.qd}` : ""}${fast ? "" : ", Linux's default"}`;
    let what;
    if (fast && (gro || !t.if || !t.gro)) {
      what = `${now2}, which keeps traffic through its relay and exit node quick on a busy or lossy line.${gro ? ` UDP GRO forwarding is on for ${t.if}, so Tailscale's traffic passes in bigger batches.` : ""}${(t.f || []).includes("speed") ? " Set from pingaling: to undo, run sudo pingaling-helper tune --undo speed there." : ""}`;
    } else if (!t.bbr) {
      what = `${now2}. Its kernel has no BBR, which keeps traffic through a relay or exit node quick on a busy or lossy line, so pingaling leaves it as it is.`;
    } else {
      what = `${now2}. BBR with fq keeps traffic through its relay and exit node quick on a busy or lossy line${t.if && t.gro === "off" ? `, and UDP GRO forwarding on ${t.if} lets Tailscale's traffic pass in bigger batches, as Tailscale recommends for exit nodes and subnet routers` : ""}. Nothing else changes, and it's kept across reboots.`;
    }
    rows.push(row("speed", "Network speed", fast && (gro || t.gro !== "off") ? "tuned" : "standard", what));
    // Offline delay: where headscale itself runs here, whose devices hold one connection to it each.
    if ((c.kind === "headscale" || c.kind === "demo") && Number.isInteger(t.r2)) {
      const s = offlineSecs(t.r2);
      const mine = (t.f || []).includes("offline");
      const late = t.r2 >= 12;
      rows.push(row("offline", "Devices show offline", late ? `about ${minText(s)} late` : `within about ${minText(s)}`,
        late ? `When a device drops off without saying so (out of signal, its battery dead), headscale on ${host} keeps showing it online for about ${minText(s)}, until ${host}'s kernel gives up on its connection (tcp_retries2 is ${t.r2}). With 8, it shows offline in about 2 minutes. The trade: a device whose network drops out for over 2 minutes reconnects instead of carrying on, which takes a few seconds.`
          : `A device that drops off without saying so shows offline on ${host} within about ${minText(s)} (tcp_retries2 is ${t.r2}). A device whose network drops out for longer than that reconnects, which takes a few seconds.${mine ? " Set from pingaling: to undo, run sudo pingaling-helper tune --undo offline there." : ""}`));
    }
  }
  const pr = m.pr;
  if (pr) {
    if (!pr.port) {
      rows.push(row("peerrelay", "Peer relay", "off", `Tailscale's peer relay is off on ${host}. Devices whose network blocks a direct path go through Tailscale's relays over TCP instead, which is slower. To turn it on, run sudo tailscale set --relay-server-port=40000 there and let UDP 40000 in.`));
    } else {
      const pairs = (pr.pairs || []).map((x) => `${nameOf(box, x.a)} ↔\uFE0E ${nameOf(box, x.b)}`);
      rows.push(row("peerrelay", "Peer relay", pairs.length ? `${pairs.length} pair${pairs.length === 1 ? "" : "s"} on it` : `on · UDP ${pr.port}`,
        `${ownRelay(host)}: Tailscale's peer relay on UDP ${pr.port}. When the network a device is on blocks a direct path, Tailscale carries it through here over UDP before its slower TCP relays.${pairs.length ? ` Carrying ${pairs.join(", ")} now.` : " Nothing goes through it now."}`,
        { pairs: (pr.pairs || []).map((x) => ({ a: x.a, b: x.b, an: nameOf(box, x.a), bn: nameOf(box, x.b) })) }));
    }
  }
  const bl = m.bl;
  // headscale's database in PostgreSQL: nothing kept here to put back, so the steps by hand (1.3.8, restore.js).
  if (bl && !bl.n && bl.pg && (c.kind === "headscale" || c.kind === "demo")) {
    rows.push(row("backups", "Backups", "by hand", pgWhat(host), roRowBits(bl, null, c, now)));
  } else if (bl && bl.n && (c.kind === "headscale" || c.kind === "demo")) {
    const when = (s) => clockText(s * 1000, now, c);
    const span = bl.old && bl.new && bl.n > 1 ? `, the oldest from ${dateText(bl.old * 1000, now, c)} and the newest at ${when(bl.new)}` : bl.new ? `, made at ${when(bl.new)}` : "";
    rows.push(row("backups", "Backups", `${bl.n} nightly${bl.now ? ` · ${bl.now} now` : ""}`,
      `${host} keeps ${bl.n} nightly backup${bl.n === 1 ? "" : "s"}${span}${bl.now ? `, and ${bl.now} from Back up now` : ""}, in /var/backups/pingaling-helper, never sent anywhere. Each holds headscale's database, its config, its keys and the access rules.${bl.l ? " Any one below can go back as headscale's database: headscale stops for a minute, devices that joined after it sign in again, and today's database is kept first." : ""}`,
      { guide: MOVE_STEPS, ...roRowBits(bl, box && box.onetap && Number.isInteger(box.onetap.tz) ? box.onetap.tz : null, c, now) }));
  }
  return rows;
}

// Moving headscale to a new machine (the lessons from a real move): the steps the Backups row shows,
// each with the command to run where it says. Nothing here runs them.
export const MOVE_STEPS = [
  { label: "On the old server, back up now and copy it over", command: "sudo pingaling-helper backup" },
  { label: "On the new one, install the same headscale version first, never a newer one in the same move", command: "headscale version" },
  { label: "Stop headscale there before anything goes in", command: "sudo systemctl stop headscale" },
  { label: "Unpack the backup: the database, config.yaml and the keys go back where the config says, owned by headscale", command: "sudo mkdir -p /tmp/restore && sudo tar -xzf headscale-*.tar.gz -C /tmp/restore" },
  { label: "Keep server_url exactly as it was, and point its DNS name at the new machine: devices find it by that name", command: "grep server_url /etc/headscale/config.yaml" },
  { label: "Start headscale and check every device is listed", command: "sudo systemctl start headscale && sudo headscale nodes list" },
  { label: "Install the helper there, then stop headscale on the old server so only one answers", command: "sudo systemctl disable --now headscale" },
];

// ------------------------------------------------------------------ a70 Peer relay

const PR_FRESH_MS = 25 * 60e3;
// a13's rules: a pair said again only after it's been off the relay this long; the relay said off once it
// has been off this long, after the tick has seen it on.
export const PR_AGAIN_MS = 30 * 60e3;
export const PR_OFF_MS = 10 * 60e3;

// The memo as kept (`state.prelay`): {on, port, off, told, pairs: {"a,b": 0 | since}}. null for anything else.
export function prelayMemo(v) {
  if (!v || typeof v !== "object" || !v.pairs || typeof v.pairs !== "object" || Array.isArray(v.pairs)) return null;
  const pairs = Object.fromEntries(Object.entries(v.pairs).filter(([k, t]) => /^\d{1,10},\d{1,10}$/.test(k) && Number.isFinite(t)).slice(0, 64));
  return { on: v.on === true, port: int(v.port, 0, 65535) ?? 0, off: Number.isFinite(v.off) ? v.off : 0, told: Number.isFinite(v.told) ? v.told : 0, pairs };
}

// a70 for one cron tick, from the helper's `pr`. The first reading is learned quietly. A pair new to the relay is said
// once, and again only after it has been off the relay PR_AGAIN_MS; the relay off (port 0) is said once it has been
// off PR_OFF_MS, if the tick has seen it on, and its return after (off and back share a collapse). Held while the
// helper is silent and in a quiet window (said after it, if still so). Off, or a helper whose Tailscale doesn't say:
// nothing kept, nothing said. The memo moves only when they do.
export async function checkPeerRelay({ state, box, now, on, quiet = false, named = {}, send }) {
  const h = box && box.health;
  const r = h && h.pr;
  if (!on || (h && !r)) { delete state.prelay; return; }
  if (!r || !Number.isFinite(box.helperAt) || now - box.helperAt > PR_FRESH_MS || quiet) return;
  const was = prelayMemo(state.prelay);
  const memo = was ? { ...was, pairs: { ...was.pairs } } : { on: false, port: 0, off: 0, told: 0, pairs: {} };
  const cur = new Map((r.port ? r.pairs || [] : []).map((x) => [`${x.a},${x.b}`, x]));
  const fresh = [...cur].filter(([k]) => !(k in memo.pairs)).map(([, x]) => x);
  for (const k of cur.keys()) memo.pairs[k] = 0;
  for (const [k, off] of Object.entries(memo.pairs)) {
    if (cur.has(k)) continue;
    if (!off) memo.pairs[k] = now;
    else if (now - off >= PR_AGAIN_MS) delete memo.pairs[k];
  }
  const told = memo.told, since = memo.off;
  if (r.port) Object.assign(memo, { on: true, port: r.port, off: 0, told: 0 });
  else if (!memo.off) memo.off = now;
  const sayOff = !r.port && memo.on && !told && memo.off && now - memo.off >= PR_OFF_MS;
  if (sayOff) memo.told = memo.off;
  if (!was || JSON.stringify(was) !== JSON.stringify(memo)) state.prelay = memo;
  if (!was) return;
  const name = (id) => nameOf(box, id);
  if (fresh.length && r.port) {
    // The roaming device first, the exit node it reaches second.
    const exit = (id) => Number(!!(box.nodes && box.nodes[id] && box.nodes[id].exit));
    const pairs = fresh.map((x) => [x.a, x.b].sort((p, q) => exit(p) - exit(q)).map((id) => ({ id, name: name(id) })));
    await send({ type: "prelay.pair", pairs, port: r.port, nodes: pairs[0], ...named });
  }
  if (sayOff) await send({ type: "prelay.off", since: memo.off, port: was.port || 0, ...named });
  else if (r.port && told) await send({ type: "prelay.back", since: told, until: now, port: r.port, ...named });
}

// A device's partners through the server's peer relay, by id, from the pairs its helper last reported: {"7": ["5"]}.
// None while the helper is silent or the relay is off. For the device's own page (appapi.js devices).
export function prPartners(box, now) {
  const out = {};
  const r = box && box.health && box.health.pr;
  if (!r || !r.port || !Number.isFinite(box.helperAt) || now - box.helperAt > PR_FRESH_MS) return out;
  for (const x of r.pairs || []) {
    (out[x.a] = out[x.a] || []).push(x.b);
    (out[x.b] = out[x.b] || []).push(x.a);
  }
  return out;
}

// ------------------------------------------------------------------ the demo

// The demo's (App Review guideline 2.1), for an app that knows `ctl138`: cubic with fq_codel on eth0 with GRO off, 15 retries,
// BBR there; the peer relay on UDP 40000 carrying a laptop to the office's exit node; 14 nightly backups. A made-up
// Turn on (actions.js demoActionJob, `tune`) moves them.
export function demoCtl(now, done = null, nodes = {}, off = 0) {
  const s = Math.floor(now / 1000);
  const night = Math.floor((s - 3 * 3600 - 41 * 60) / 86400) * 86400 + 3 * 3600 + 41 * 60;
  const speed = done && done.kind === "tune" && done.to === "speed";
  const offline = done && done.kind === "tune" && done.to === "offline";
  const ids = Object.keys(nodes || {});
  const find = (re) => ids.find((id) => re.test(String(nodes[id] && nodes[id].name)));
  const a = find(/laptop|macbook/i) || ids[0], b = find(/office-exit/i) || ids[1];
  return {
    tn: { cc: speed ? "bbr" : "cubic", qd: speed ? "fq" : "fq_codel", bbr: true, can: true, r2: offline ? 8 : 15, if: "eth0", gro: speed ? "on" : "off",
      ...(speed || offline ? { f: [speed ? "speed" : "offline"] } : {}) },
    pr: a && b && a !== b ? { port: 40000, pairs: [{ a: String(Math.min(a, b)), b: String(Math.max(a, b)), by: 18400000 }] } : { port: 40000, pairs: [] },
    bl: { n: 14, new: night, old: night - 13 * 86400, now: 1, l: demoBl(s, off) },
  };
}

export { durText };

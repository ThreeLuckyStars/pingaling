// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Home-network gadgets (watcher 1.3.36, helper 1.3.19, app 1.3.7): the things on the
// server's own home network that aren't on the tailnet (a printer, cameras, smart plugs, an old NAS), watched from
// the server, with a39 Gadget offline when one you watch drops off.
//
// The helper (its `gadgets` part, helper 1.3.19) lists the LAN neighbors the server's own neighbor table knows, at most
// GADGET_MAX: each one's id (the salted digest of its hardware address, made with the network's EPSALT as `wk` and
// `ep` are; never the address itself), its private address and the name the network gives it, if any. The ones the
// watcher's answer names (its `gadgets`: the ids you watch, from the config doc's picks) it pings once a report, and
// says up or not, ms, and `miss`: the misses in a row, at most one counted each 50 s (helper 1.3.24: while a One-tap
// ask waits it reports every 5 s, and 1.3.23 counted each, so a gadget that dozed 10 s read as off), and `ago`, the
// seconds since the first of them (1.3.24; its own clock, so a server's clock running off never moves it). Off after
// GADGET_MISSES of them.
//
// Kept on the box (boxnodes' `gadgets`, gadgetsInto): {n, part?, gs: {id: {ip, name?, st?, since?, ms?, miss?}}},
// `st` "up" or "down" for a watched one once judged, `since` when it became so. A watched gadget going off or coming
// back is written at once (within the helper's own limits, index.js HELPER_GAP_MS and HELPER_BURST); the rest (a new
// neighbor, a name, a round trip) rides the next write. A gadget's own address moving (the router's DHCP) waits
// BOX_MINOR_MS, as a renamed device does.
//
// Your picks live in the config doc (`gadgets`: {id: {name?, watch?: true}}, validGadgets), written only by PATCH
// /api/v1/gadgets/<id>; the helper's report and the tick only read them. a39's memo (`state.gadRun`: {a: {id: since},
// s: [sets said together]}) is the state's volatile part (index.js volatileOf), which rides in `recent`, written every
// tick anyway: an alert costs no KV write of its own.
import { idCmp, idList } from "./ids.js";

export const GADGET_ROW = "a39";
// The helper's list, at most, and the most you can watch.
export const GADGET_MAX = 64;
// Misses in a row before a watched gadget is off: about two minutes, so one lost ping is never an alert.
export const GADGET_MISSES = 2;
// Your own name for one, at most (as a device's label).
export const GADGET_NAME_MAX = 32;
// The picks kept: the watched ones and the ones you named.
export const GADGET_PICKS_MAX = 128;
// As index.js RELAY_FRESH_MS: boxnodes is rewritten at least every 20 minutes while the helper reports. Past this the
// helper is quiet, and nothing is said either way.
export const GADGET_FRESH_MS = 25 * 60e3;
// Back online once it has answered this long (a22's DEV_STEADY_MS): a blip back and off again sends no pair.
export const GADGET_STEADY_MS = 5 * 60e3;
// The helper reports every minute: a miss is a minute (a helper before 1.3.24, which sends no `ago`).
const REPORT_MS = 60e3;
// `ago`, at most: a year.
const AGO_MAX_S = 366 * 86400;

const ID = /^[0-9a-f]{16}$/;
export const gadgetId = (s) => typeof s === "string" && ID.test(s);
// A private IPv4 (RFC 1918), as the helper keeps them.
export function privateIp(s) {
  if (typeof s !== "string" || !/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return false;
  const o = s.split(".").map(Number);
  if (o.some((x) => x > 255)) return false;
  return o[0] === 10 || (o[0] === 192 && o[1] === 168) || (o[0] === 172 && o[1] >= 16 && o[1] <= 31);
}
// The network's own name for one, as the helper keeps it (a host name's first label).
const foundName = (s) => (typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(s) && /[A-Za-z]/.test(s) ? s : null);
// Your name for one: printable, one line, at most GADGET_NAME_MAX characters; null clears it.
export function gadgetName(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, GADGET_NAME_MAX).join("") : null;
}

// The config doc's picks, as kept (config.js cfg's `gadgets`): {id: {name?, watch?: true}}, the watched ones first,
// at most GADGET_MAX watched and GADGET_PICKS_MAX in all.
export function validGadgets(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return {};
  const out = {};
  let watched = 0;
  const entries = Object.entries(doc).filter(([id, p]) => gadgetId(id) && p && typeof p === "object");
  for (const [id, p] of [...entries.filter(([, p]) => p.watch === true), ...entries.filter(([, p]) => p.watch !== true)]) {
    if (Object.keys(out).length >= GADGET_PICKS_MAX) break;
    const name = gadgetName(p.name);
    const watch = p.watch === true && watched < GADGET_MAX;
    if (watch) watched++;
    if (!name && !watch) continue;
    out[id] = { ...(name ? { name } : {}), ...(watch ? { watch: true } : {}) };
  }
  return out;
}

// The ids the helper pings: the answer's `gadgets` (helper.js), sorted.
export const gadgetsWanted = (picks) => Object.entries(picks || {}).filter(([, p]) => p && p.watch === true).map(([id]) => id).sort();

// The report's part, checked: {n, part, gs: [{id, ip, name, up, ms, miss, ago}]}; null for none (an older helper, or no
// `ip` command there). A gadget whose id or address doesn't pass is left out.
export function readGadgets(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.gs)) return null;
  const gs = [];
  const seen = new Set();
  for (const g of raw.gs.slice(0, GADGET_MAX)) {
    if (!g || typeof g !== "object" || !gadgetId(g.id) || seen.has(g.id) || !privateIp(g.ip)) continue;
    seen.add(g.id);
    const x = { id: g.id, ip: g.ip };
    const name = foundName(g.name);
    if (name) x.name = name;
    if (typeof g.up === "boolean") {
      x.up = g.up;
      if (g.up && Number.isFinite(g.ms) && g.ms >= 0) x.ms = Math.min(60000, Math.round(g.ms * 10) / 10);
      x.miss = g.up ? 0 : Number.isInteger(g.miss) && g.miss > 0 ? Math.min(g.miss, 1000) : 1;
      if (!g.up && Number.isInteger(g.ago) && g.ago >= 0) x.ago = Math.min(g.ago, AGO_MAX_S);
    }
    gs.push(x);
  }
  const n = Number.isInteger(raw.n) && raw.n >= gs.length ? Math.min(raw.n, 10000) : gs.length;
  return { n, part: raw.part === true, gs };
}

// The box's `gadgets` from this report (index.js receiveReport): `watched`, the ids this watcher's answer named (null:
// it doesn't ask, as the personal edition's, and nothing is kept). Returns {next, changed, minor}: `changed`, a watched
// one went off or came back (written at once); `minor`, a watched one's address moved, or the part came or went.
export function gadgetsInto(prev, raw, watched, now) {
  if (!Array.isArray(watched)) return { next: null, changed: false, minor: false };
  const read = readGadgets(raw);
  const was = (prev && prev.gs && typeof prev.gs === "object" && !Array.isArray(prev.gs)) ? prev.gs : {};
  if (!read) return { next: null, changed: false, minor: !!prev };
  const w = new Set(watched);
  const gs = {};
  // The part's first report is written at once, so the app's Home network has it within the minute.
  let changed = !prev, minor = false;
  for (const g of read.gs) {
    const p = was[g.id] || null;
    const x = { ip: g.ip, ...(g.name ? { name: g.name } : {}) };
    if (w.has(g.id) && g.up !== undefined) {
      // Judged: up on an answer, off after GADGET_MISSES misses in a row, else as it was (null before its first).
      const st = g.up ? "up" : g.miss >= GADGET_MISSES ? "down" : (p && p.st) || null;
      if (st) {
        x.st = st;
        // Off since its first miss (the helper's `ago`; before 1.3.24, a minute a miss), on since this report.
        const off = g.ago !== undefined ? g.ago * 1000 : (g.miss - 1) * REPORT_MS;
        x.since = p && p.st === st && Number.isFinite(p.since) ? p.since : st === "down" ? now - off : now;
      }
      if (x.st && g.up && g.ms !== undefined) x.ms = g.ms;
      if (!g.up) x.miss = g.miss;
      // A watched one judged anew (off, back, or its first answer after Watch was switched on) is written at once.
      const ps = (p && p.st) || null;
      if (ps !== (x.st || null)) { if (x.st) changed = true; else minor = true; }
      else if (p && p.ip !== x.ip) minor = true;
    } else if (w.has(g.id) && p && p.st) {
      // Watched, but not pinged this report (its address unknown to the helper yet): as it was.
      Object.assign(x, { st: p.st, since: p.since });
    } else if (p && p.st) {
      // No longer watched: its state goes with the next write.
      minor = true;
    }
    gs[g.id] = x;
  }
  // A watched one the helper no longer lists (forgotten there after 30 days unseen): kept as it was last said.
  for (const id of w) if (!gs[id] && was[id] && was[id].st) gs[id] = was[id];
  return { next: { n: read.n, ...(read.part ? { part: true } : {}), gs }, changed, minor };
}

// a39's memo (`state.gadRun`), checked.
function memoOf(m) {
  const ok = m && typeof m === "object" && !Array.isArray(m);
  const a = ok && m.a && typeof m.a === "object" && !Array.isArray(m.a) ? Object.fromEntries(Object.entries(m.a).filter(([id, t]) => gadgetId(id) && Number.isFinite(t))) : {};
  const s = ok && Array.isArray(m.s) ? m.s.filter((set) => typeof set === "string" && set.split(",").some((id) => a[id])) : [];
  return { a, s };
}
function keepMemo(state, m) {
  if (Object.keys(m.a).length) state.gadRun = { a: m.a, ...(m.s.length ? { s: m.s } : {}) };
  else delete state.gadRun;
}

// The name a gadget goes by: yours, else the network's, else its address.
export const gadgetLabel = (id, x, picks) => (picks && picks[id] && picks[id].name) || (x && x.name) || (x && x.ip) || `gadget ${id.slice(0, 4)}`;

// a39 in the tick (index.js): a watched gadget the helper judged off (`st` "down") is said once, several that crossed
// in one tick in one push; once it has answered GADGET_STEADY_MS it's said back, replacing its alert when the whole set
// is back. `on`: the row is on and applies. Unwatched while off: dropped quietly. Maintenance (`quiet`): nothing goes
// out, and what was said is forgotten, so one still off when it ends is said then; in quiet hours' window (`keep`,
// watcher 1.3.43) what was said is kept, so one still off when it ends isn't said again. Held, with what was said kept,
// while the server's outage is open (a1: the helper's word goes with it) and while the helper is quiet (its report
// older than GADGET_FRESH_MS) or reports no gadgets at all.
export async function checkGadgets({ state, box, now, on, quiet = false, keep = false, serverDown = false, picks = {}, send }) {
  if (!on) { delete state.gadRun; return; }
  const m = memoOf(state.gadRun);
  const watched = new Set(gadgetsWanted(picks));
  for (const id of Object.keys(m.a)) if (!watched.has(id)) delete m.a[id];
  if (quiet) { keepMemo(state, keep ? memoOf({ a: m.a, s: m.s }) : { a: {}, s: [] }); return; }
  const g = box && box.gadgets;
  const fresh = !!box && Number.isFinite(box.helperAt) && now - box.helperAt < GADGET_FRESH_MS;
  if (serverDown || !fresh || !g || !g.gs || typeof g.gs !== "object") { keepMemo(state, memoOf({ a: m.a, s: m.s })); return; }
  const down = [], back = [];
  for (const id of [...watched].sort(idCmp)) {
    const x = g.gs[id];
    if (!x || !x.st || !Number.isFinite(x.since)) continue;
    if (x.st === "down" && !m.a[id]) down.push(id);
    else if (x.st === "up" && m.a[id] && now - x.since >= GADGET_STEADY_MS) back.push(id);
  }
  const one = (id, extra) => ({ id, name: gadgetLabel(id, g.gs[id], picks), ip: g.gs[id].ip, ...extra });
  if (down.length) {
    await send({ type: "gadget.offline", since: Math.min(...down.map((id) => g.gs[id].since)), gadgets: down.map((id) => one(id, { since: g.gs[id].since })) });
    for (const id of down) m.a[id] = g.gs[id].since;
    m.s = [...m.s, idList(down)].slice(-16);
  }
  if (back.length) {
    const ids = idList(back);
    const whole = m.s.find((set) => set === ids) || null;
    // Back from when it answered again, not this tick.
    await send({ type: "gadget.online", whole, gadgets: back.map((id) => one(id, { since: m.a[id], until: g.gs[id].since })) });
    for (const id of back) delete m.a[id];
  }
  keepMemo(state, memoOf({ a: m.a, s: m.s }));
}

// The emoji a gadget's alert ends with, by the words in its name (yours, else the network's): a short word (3 letters
// or fewer) only as a word of its own ("tv-den", "cam-porch"), a longer one anywhere in a word ("officeprinter"). 🛜
// for a name that says nothing, as every alert has one. The app draws the same table as SF Symbols.
const EMOJI = [
  ["🖨️", ["print", "scanner", "mfp", "laserjet", "officejet", "deskjet", "epson", "brother", "canon"]],
  ["🔔", ["doorbell"]],
  ["📷", ["cam", "camera", "webcam", "ipcam", "nvr", "dvr", "cctv", "reolink", "hikvision", "wyze", "arlo"]],
  ["🔌", ["plug", "outlet", "socket", "kasa", "shelly", "tasmota"]],
  ["📺", ["tv", "television", "roku", "chromecast", "firetv", "appletv", "bravia", "vizio"]],
  ["🗄️", ["nas", "storage", "synology", "diskstation", "qnap", "truenas", "unraid"]],
  ["🔊", ["speaker", "sonos", "soundbar", "homepod", "echo", "audio"]],
  ["💡", ["light", "bulb", "lamp", "hue", "lifx", "wled"]],
  ["🌡️", ["thermostat", "nest", "ecobee"]],
  ["📶", ["router", "ap", "mesh", "wifi", "modem", "gateway", "unifi", "eero", "orbi", "switch"]],
  ["🧹", ["vacuum", "roomba", "roborock"]],
  ["📱", ["phone", "android", "pixel", "galaxy"]],
  ["💻", ["laptop", "macbook", "desktop", "pc", "imac", "macmini", "workstation"]],
  ["🎮", ["xbox", "playstation", "ps4", "ps5", "nintendo", "console"]],
  ["🔋", ["car", "tesla", "charger", "wallbox"]],
  ["🖥️", ["pi", "raspberry", "homeassistant", "hass", "server", "proxmox", "vm"]],
];
export function gadgetEmoji(name) {
  const words = String(name || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const [e, keys] of EMOJI) if (keys.some((k) => words.some((w) => (k.length <= 3 ? w === k : w.includes(k))))) return e;
  return "🛜";
}

// The demo's gadgets (App Review guideline 2.1(a)): homelab's own network. cam-garage is watched and off.
const DEMO = [
  ["d1a2b3c4e5f60718", "192.168.1.20", "printer", true, 3.4],
  ["d1a2b3c4e5f60719", "192.168.1.31", "cam-porch", true, 6.2],
  ["d1a2b3c4e5f6071a", "192.168.1.32", "cam-garage", true, null],
  ["d1a2b3c4e5f6071b", "192.168.1.40", "smart-plug", false, null],
  ["d1a2b3c4e5f6071c", "192.168.1.50", "tv-den", false, null],
  ["d1a2b3c4e5f6071d", "192.168.1.60", "nas-old", false, null],
];
export const DEMO_GADGET_IDS = DEMO.map(([id]) => id);
// The demo's box part, as the helper would leave it: its watched ones as its picks say (the made-up defaults until a
// pick is saved), cam-garage off for 40 minutes, any other one watched there up.
export function demoGadgets(now, picks = {}) {
  const any = Object.keys(picks).length > 0;
  const gs = {};
  for (const [id, ip, name, watch, ms] of DEMO) {
    const w = any ? !!(picks[id] && picks[id].watch) : watch;
    gs[id] = { ip, name, ...(w ? (name === "cam-garage" ? { st: "down", since: now - 40 * 60e3, miss: 40 } : { st: "up", since: now - 3 * 3600e3, ms: ms || 4.1 }) : {}) };
  }
  return { n: DEMO.length, gs };
}
// The demo's picks until one is saved: the three it watches.
export const demoPicks = () => Object.fromEntries(DEMO.filter(([, , , w]) => w).map(([id]) => [id, { watch: true }]));

// GET /api/v1/gadgets's answer (appapi.js): whether a helper reports them (`helper`), whose network (`host`), when it
// last said (`at`), and each gadget, watched first: {id, name (yours, or null), found (the network's own name, or
// null), ip (null for a watched one the helper doesn't list now), watch, up (a watched one's: true, false, or null
// until its first answer), ms, since, miss}.
export function gadgetsDoc({ part, picks = {}, at = null, host = "", now = Date.now() }) {
  const gs = (part && part.gs) || {};
  const fresh = Number.isFinite(at) && now - at < GADGET_FRESH_MS;
  const ids = [...new Set([...Object.keys(gs), ...Object.keys(picks).filter((id) => picks[id].watch)])];
  const list = ids.map((id) => {
    const x = gs[id] || null, p = picks[id] || {};
    const watch = !!p.watch;
    const up = watch && x && x.st ? x.st === "up" : null;
    return { id, name: p.name || null, found: (x && x.name) || null, ip: (x && x.ip) || null, watch,
      ...(watch ? { up: fresh ? up : null } : {}),
      ...(watch && fresh && x && x.st && Number.isFinite(x.since) ? { since: x.since } : {}),
      ...(watch && fresh && up && Number.isFinite(x.ms) ? { ms: x.ms } : {}),
      ...(watch && fresh && x && x.miss ? { miss: x.miss } : {}) };
  });
  list.sort((a, b) => (b.watch - a.watch) || ipCmp(a.ip, b.ip) || a.id.localeCompare(b.id));
  return { helper: !!part, fresh, at: Number.isFinite(at) ? at : null, host, n: part ? part.n || Object.keys(gs).length : 0,
    ...(part && part.part ? { part: true } : {}), max: GADGET_MAX, gadgets: list };
}
const ipNum = (ip) => (ip ? ip.split(".").reduce((n, o) => n * 256 + Number(o), 0) : Infinity);
const ipCmp = (a, b) => ipNum(a) - ipNum(b);

// PATCH /api/v1/gadgets/<id>'s change to the picks: {name} (a string, or null or "" to clear it) and {watch} (a
// boolean). Returns {picks} or {error: [status, code, message]}. `known`: the gadget is listed now, or already picked.
export function pickChange(picks, id, body, known) {
  const b = body && typeof body === "object" ? body : {};
  if (b.name === undefined && b.watch === undefined) return { error: [400, "bad_request", "Send a name or watch."] };
  if (b.watch !== undefined && typeof b.watch !== "boolean") return { error: [400, "bad_request", "watch is true or false."] };
  if (b.name !== undefined && b.name !== null && typeof b.name !== "string") return { error: [400, "bad_request", "name is text, or null to clear it."] };
  if (!known) return { error: [404, "not_found", "That gadget isn't on the server's network now."] };
  const was = picks[id] || {};
  const name = b.name === undefined ? was.name || null : gadgetName(b.name);
  const watch = b.watch === undefined ? !!was.watch : b.watch;
  if (watch && !was.watch && gadgetsWanted(picks).length >= GADGET_MAX) return { error: [409, "full", `You can watch ${GADGET_MAX} gadgets at most.`] };
  const next = { ...picks };
  if (name || watch) {
    if (!picks[id] && Object.keys(picks).length >= GADGET_PICKS_MAX) return { error: [409, "full", "That's as many gadgets as pingaling keeps."] };
    next[id] = { ...(name ? { name } : {}), ...(watch ? { watch: true } : {}) };
  } else delete next[id];
  return { picks: next };
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The open VPN list, kept current by the watcher itself (watcher 1.3.16), so users stay current without a new
// app release each time the list changes. Once a week the public
// daily run fetches X4BNet lists_vpn's ipv4.txt and ipv6.txt (MIT; built partly from IPLocate, CC BY-SA 4.0: both
// credited in the app) and keeps them as one plain-text KV value in the app's own file format
// (the list the app ships with: a dated `#` line, then one range a line). The app asks for it (GET /api/v1/vpnlist)
// and looks addresses up on the phone, so they still go to no one; this watcher's own leak test page (seen.js) looks
// up the one address it was reached from. Before the first fetch, and on the demo (which asks nothing outside), both
// keep the copy they were built with.
//
// Never parsed whole here: a full parse takes 5-15 ms of CPU and the free plan allows 10 a run. Checking the fetched
// list is counting its lines and testing a sample; a lookup scans for the one address.
import { UA } from "./weather.js";

export const VPN_KEY = "vpnlist";
const RAW = "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/";
const HOUR = 3600000;
const WEEK = 7 * 24 * HOUR;
// The daily run lands within minutes of the same time each morning: a week is "6 days and 23 hours on".
const DUE_MS = WEEK - HOUR;
// A fetch that failed is tried again on the next morning's run, not on a second daily run the same day.
const RETRY_MS = 20 * HOUR;
const MAX_CHARS = 4 << 20;
// As scripts/vpn-list.mjs: fewer than this many IPv4 ranges is a broken list, and the one kept stays.
export const MIN_V4 = 1000;
const CIDR4 = /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/;
const CIDR6 = /^[0-9a-f:]+\/\d{1,3}$/i;

// Due once a week, and once a day at most while it fails.
export function vpnDue(state, now) {
  const v = (state && state.vpn) || {};
  if (v.tried && now - v.tried < RETRY_MS) return false;
  return !v.at || now - v.at >= DUE_MS;
}

async function grab(name) {
  const r = await fetch(RAW + name, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const t = await r.text();
  if (t.length > MAX_CHARS) throw new Error(`${name}: ${t.length} characters`);
  return t;
}

// The list's ranges, with a sample of them (the first, every 500th and the last) checked for shape.
function rangesOf(text, re, name) {
  const rows = text.split("\n").map((l) => l.trim()).filter((l) => l && l[0] !== "#");
  const sample = rows.filter((_, i) => i % 500 === 0 || i === rows.length - 1);
  const bad = sample.find((r) => !re.test(r));
  if (bad !== undefined) throw new Error(`${name}: "${bad.slice(0, 60)}" isn't a range`);
  return rows;
}

// The weekly fetch, from the public daily run. Throws when it didn't take (the kept list stays); `state` is saved by
// the daily run however it ends.
export async function refreshVPNList(env, state, now) {
  if (!vpnDue(state, now)) return false;
  state.vpn = { ...(state.vpn || {}), tried: now };
  const [t4, t6] = await Promise.all([grab("ipv4.txt"), grab("ipv6.txt")]);
  const v4 = rangesOf(t4, CIDR4, "ipv4.txt"), v6 = rangesOf(t6, CIDR6, "ipv6.txt");
  if (v4.length < MIN_V4) throw new Error(`only ${v4.length} IPv4 ranges: the kept list stays`);
  const day = new Date(now).toISOString().slice(0, 10);
  const text = [`# VPN networks: X4BNet lists_vpn (MIT), built partly from IPLocate (CC BY-SA 4.0). ${day}.`, ...v4, ...v6, ""].join("\n");
  await env.STATE.put(VPN_KEY, text);
  state.vpn = { at: now, tried: now, day, v4: v4.length, v6: v6.length };
  memo = null;
  return true;
}

// The kept list's text, read at most once an hour per isolate; null before the first fetch.
let memo = null;
export async function keptList(env, now = Date.now()) {
  if (memo && memo.env === env && now - memo.read < HOUR) return memo.text;
  let text = null;
  try { text = await env.STATE.get(VPN_KEY); } catch { text = null; }
  memo = { env, text, read: now };
  return text;
}

// The kept list's day ("2026-11-30"), from its first line.
export function listDay(text) {
  const nl = text.indexOf("\n");
  const m = /(\d{4}-\d{2}-\d{2})\.\s*$/.exec(nl < 0 ? text : text.slice(0, nl));
  return m ? m[1] : null;
}

function v4num(s) {
  const p = String(s).split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || Number(x) > 255) return null;
    n = n * 256 + Number(x);
  }
  return n;
}

// An IPv6 address's top 64 bits (the list's ranges are /64 or wider), as a BigInt; null when it isn't one.
function v6top(s) {
  s = String(s).toLowerCase();
  if (!s.includes(":") || !/^[0-9a-f:.]+$/.test(s)) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  let n = 0n;
  for (const g of groups.slice(0, 4)) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

// Whether `ip` is in a range on the kept list's text; null when it isn't an address. One pass over the text, nothing
// kept: an IPv4 range of /8 or longer can only hold an address with its first number, so the rest are passed over
// unread, and IPv6 lines are read only for an IPv6 address.
export function listedIn(text, ip) {
  const a = v4num(ip);
  const b = a === null ? v6top(ip) : null;
  if (a === null && b === null) return null;
  const first = a !== null ? String(ip).split(".")[0] + "." : "";
  for (let i = 0; i < text.length;) {
    let j = text.indexOf("\n", i);
    if (j < 0) j = text.length;
    const start = i;
    i = j + 1;
    if (j === start || text.charCodeAt(start) === 35 /* # */) continue;
    const k = text.indexOf("/", start);
    if (k < 0 || k > j) continue;
    // An IPv6 range has a colon in its first five characters (a group is at most four); an IPv4 one has none.
    let six = false;
    for (let c = start, end = Math.min(k, start + 5); c < end && !six; c++) six = text.charCodeAt(c) === 58;
    if (a !== null) {
      // Another first number: only a range shorter than /8 (one digit under 8 after the slash) could hold it.
      if (six || (!text.startsWith(first, start) && !(j - k === 2 && text.charCodeAt(k + 1) < 56))) continue;
      const len = Number(text.slice(k + 1, j).trim());
      const n = v4num(text.slice(start, k));
      if (n === null || !Number.isInteger(len) || len > 32) continue;
      const size = 2 ** (32 - len);
      if (Math.floor(n / size) === Math.floor(a / size)) return true;
    } else {
      if (!six) continue;
      const len = Number(text.slice(k + 1, j).trim());
      const n = v6top(text.slice(start, k));
      if (n === null || !Number.isInteger(len)) continue;
      const shift = BigInt(64 - Math.min(64, len));
      if (n >> shift === b >> shift) return true;
    }
  }
  return false;
}

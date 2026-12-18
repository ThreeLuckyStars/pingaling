// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// What sites see, from the watcher's side (the leak test's checks): the address a request
// reached Cloudflare from, whether that address is on the open VPN list, and any proxy's headers on the way. For
// GET /api/v1/seen (appapi.js), which the app's leak test and the page's (leaks.js) ask.
//
// The VPN list is X4BNet lists_vpn (MIT), built partly from IPLocate (CC BY-SA 4.0): the one this watcher fetches each
// week (vpnlist.js, 1.3.16), or before its first fetch the one it was built with (generated/vpnlist.js, which
// scripts/vpn-list.mjs refreshes; parsed the first time it's asked, once per isolate).
import { VPN_V4, VPN_V6 } from "./generated/vpnlist.js";
import { keptList, listedIn } from "./vpnlist.js";

let lists = null;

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

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// The packed lists (scripts/vpn-list.mjs): IPv4 as 4 bytes of start and 1 of prefix length; IPv6 as 8 bytes of its
// top 64 bits and 1 of prefix length (at most 64). As [start, end] pairs, sorted by start.
function unpack() {
  const v4 = [], v6 = [];
  const a = bytes(VPN_V4), b = bytes(VPN_V6);
  for (let i = 0; i + 5 <= a.length; i += 5) {
    const n = ((a[i] << 24) >>> 0) + (a[i + 1] << 16) + (a[i + 2] << 8) + a[i + 3], size = 2 ** (32 - a[i + 4]);
    const start = Math.floor(n / size) * size;
    v4.push([start, start + size - 1]);
  }
  for (let i = 0; i + 9 <= b.length; i += 9) {
    let n = 0n;
    for (let j = 0; j < 8; j++) n = (n << 8n) | BigInt(b[i + j]);
    const host = (1n << BigInt(64 - b[i + 8])) - 1n;
    v6.push([n & ~host & 0xffffffffffffffffn, (n & ~host) | host]);
  }
  const by = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
  return { v4: v4.sort(by), v6: v6.sort(by) };
}

// The last range starting at or before x, and whether it reaches x (the list's ranges don't nest).
function within(list, x) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= x) lo = mid + 1; else hi = mid;
  }
  return lo > 0 && x <= list[lo - 1][1];
}

// Whether this address is in a known VPN network; null when it isn't an address.
export function vpnListed(ip) {
  if (!ip) return null;
  lists = lists || unpack();
  const a = v4num(ip);
  if (a !== null) return within(lists.v4, a);
  const b = v6top(ip);
  return b === null ? null : within(lists.v6, b);
}

// Headers a carrier or a proxy adds that name the device or its subscriber, or say a proxy is reading the traffic.
const NAMED = ["x-msisdn", "x-up-calling-line-id", "x-nokia-msisdn", "x-wap-msisdn", "x-uidh", "x-acr", "x-imsi",
  "x-network-info", "x-proxy-id", "x-bluecoat-via", "client-ip", "x-client-ip", "x-cluster-client-ip",
  "x-real-ip", "true-client-ip"];

// A proxy's traces on this request. Cloudflare's own are never findings: it appends the address it was reached
// from to X-Forwarded-For, and sets X-Real-IP / True-Client-IP to it; a Via naming Cloudflare is its own too.
// Values stay in the answer to the device that sent them; nothing is logged.
export function proxyOf(headers, ip) {
  const via = headers.get("via");
  const forwarded = headers.get("forwarded");
  const xff = String(headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const before = xff.length && xff[xff.length - 1] === ip ? xff.slice(0, -1) : xff.filter((x) => x !== ip);
  return {
    via: via && !/cloudflare/i.test(via) ? via : null,
    forwarded: forwarded || null,
    forwardedFor: before,
    headers: NAMED.filter((n) => headers.has(n) && !((n === "x-real-ip" || n === "true-client-ip") && headers.get(n) === ip)),
  };
}

// GET http://<watcher>/carrier-check: the watcher's one plain-HTTP
// answer. A carrier or a network adds its headers (a phone number, a subscriber ID) only to plain web requests, so
// the app asks here over plain HTTP and hears back what arrived. No key travels here; nothing about the watcher or
// anyone else is said: only the asking request's own headers go back to it.
export function carrierAnswer(request, env) {
  if (env.PLATFORM) return { available: false };
  const ip = request.headers.get("cf-connecting-ip") || null;
  return { available: true, proxy: proxyOf(request.headers, ip) };
}

// GET /api/v1/seen's answer. A Docker watcher is reached over the tailnet, which says nothing about what sites see.
export async function seenAnswer(request, env) {
  if (env.PLATFORM) return { available: false };
  const ip = request.headers.get("cf-connecting-ip") || null;
  const kept = ip ? await keptList(env) : null;
  return { available: true, ip, listed: ip ? (kept ? listedIn(kept, ip) : vpnListed(ip)) : null, proxy: proxyOf(request.headers, ip) };
}

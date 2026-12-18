// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The Tailscale source: one read-only OAuth client secret
// (tskey-client-<clientId>-<secret>, scope devices:core:read, sealed in KV
// `source.ts` by PUT /api/v1/network) lets the watcher list
// every device, the address each connects from (as a salted digest, `ep`)
// and which ones have an update. The access token lives in this isolate's
// memory only. Where an address is, the phone looks up (GET and POST
// /api/v1/geo, 1.0.7: geo-IP services refuse Workers), and its answers live
// in KV `places`, keyed by the same digest, so no address is ever written
// to KV (pub-4).
import { unseal } from "../auth.js";
import { conf } from "../config.js";
import { plainLine } from "../plain.js";
import { isId } from "../ids.js";
import { digest16 } from "./merge.js";
import { demoTailnetDevices } from "./demo.js";

export const TS_API = "https://api.tailscale.com/api/v2";
const TIMEOUT_MS = 10_000;
const RENEW_BEFORE_MS = 5 * 60 * 1000;
const ONLINE_WINDOW_MS = 3 * 60 * 1000;

// The client id: the part after tskey-client- up to the next "-". Only this
// form is accepted; turning an API token into an OAuth
// client is the app's job (in its setup).
export function tsClientId(secret) {
  const m = /^tskey-client-([A-Za-z0-9]+)-[A-Za-z0-9]+$/.exec(String(secret || "").trim());
  return m ? m[1] : null;
}

export async function tsSecretOf(env, src) {
  if (!src || typeof src.ts !== "string" || !src.ts) return null;
  try {
    return await unseal(env, src.ts, "ts-secret");
  } catch {
    console.error("source: the stored Tailscale secret can't be opened");
    return null;
  }
}

// Per isolate, by client id: {token, exp}. Renewed with under 5 minutes left.
const tokens = new Map();
export const forgetTokens = () => tokens.clear();

async function token(secret, now) {
  const id = tsClientId(secret);
  if (!id) { const e = new Error("not an OAuth client secret"); e.status = 401; throw e; }
  if (conf().demoTailnet) return "demo";
  const t = tokens.get(id);
  if (t && t.exp - now > RENEW_BEFORE_MS) return t.token;
  const res = await fetch(`${TS_API}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": conf().ua },
    body: new URLSearchParams({ client_id: id, client_secret: secret }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) { const e = new Error(`oauth/token HTTP ${res.status}`); e.status = res.status; throw e; }
  const body = await res.json();
  if (!body || typeof body.access_token !== "string") throw new Error("oauth/token: no access_token");
  tokens.set(id, { token: body.access_token, exp: now + (Number(body.expires_in) || 3600) * 1000 });
  return body.access_token;
}

export async function tsDevicesRaw(secret, now = Date.now()) {
  const t = await token(secret, now);
  // The screenshot tailnet: Tailscale's own answer shape, made up (demo.js).
  if (conf().demoTailnet) return demoTailnetDevices(now);
  const res = await fetch(`${TS_API}/tailnet/-/devices?fields=all`, {
    headers: { Authorization: `Bearer ${t}`, "user-agent": conf().ua, accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    if (res.status === 401) tokens.delete(tsClientId(secret));
    const e = new Error(`devices HTTP ${res.status}`); e.status = res.status; throw e;
  }
  const body = await res.json();
  return Array.isArray(body && body.devices) ? body.devices : [];
}

const DEFAULT4 = "0.0.0.0/0", DEFAULT6 = "::/0";
const hasBoth = (list) => Array.isArray(list) && list.includes(DEFAULT4) && list.includes(DEFAULT6);
const PRIVATE4 = /^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./;

// An endpoint "203.0.113.7:41641" or "[2001:db8::1]:41641" without its port.
const hostOf = (ep) => String(ep || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");

// The address a device meets the internet from: the first public IPv4, else
// the first global IPv6 (the helper's rule). In memory only.
export function publicEndpoint(endpoints) {
  const hosts = (Array.isArray(endpoints) ? endpoints : []).map(hostOf);
  const v4 = hosts.find((h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) && !PRIVATE4.test(h));
  if (v4) return v4;
  return hosts.find((h) => h.includes(":") && /^[23]/.test(h)) || "";
}

// One Tailscale device in the node model (merge.js), plus `endpoint`,
// which is digested and dropped, never stored (GET /api/v1/geo hands it to
// the phone, from a read of its own). null for a shared-in device
// (isExternal: skipped entirely) or one with no usable id.
export function tsNode(d, now = Date.now()) {
  if (!d || d.isExternal === true) return null;
  const id = String(d.nodeId || "");
  if (!isId(id)) return null;
  const seen = d.lastSeen ? Date.parse(d.lastSeen) : NaN;
  const online = typeof d.connectedToControl === "boolean" ? d.connectedToControl : Number.isFinite(seen) && now - seen < ONLINE_WINDOW_MS;
  const cc = d.clientConnectivity || {};
  const sup = cc.clientSupports || {};
  const map = [sup.upnp, sup.pmp, sup.pcp].some((x) => x === true);
  const pref = Object.entries(cc.latency || {}).find(([, v]) => v && v.preferred === true);
  const exp = d.expires ? Date.parse(d.expires) : NaN;
  const ver = /^(\d+\.\d+\.\d+)/.exec(String(d.clientVersion || ""));
  return {
    id,
    online,
    name: plainLine(String(d.name || d.hostname || "").split(".")[0], 63) || "unnamed",
    user: plainLine(String(d.user || "").split("@")[0], 32),
    exit: hasBoth(d.enabledRoutes) && hasBoth(d.advertisedRoutes),
    ips: Array.isArray(d.addresses) ? d.addresses.filter((a) => typeof a === "string" && a.length <= 45).slice(0, 4) : undefined,
    lastSeen: Number.isFinite(seen) ? seen : undefined,
    os: typeof d.os === "string" ? d.os.slice(0, 24) : undefined,
    client: ver ? ver[1] : undefined,
    update: d.updateAvailable === true || undefined,
    expires: d.keyExpiryDisabled !== true && Number.isFinite(exp) ? exp : undefined,
    u: typeof sup.udp === "boolean" ? sup.udp : undefined,
    h: typeof cc.mappingVariesByDestIP === "boolean" ? cc.mappingVariesByDestIP && !map : undefined,
    dn: pref ? String(pref[0]).slice(0, 48) : undefined,
    eph: d.isEphemeral === true || undefined,
    endpoint: publicEndpoint(cc.endpoints),
  };
}

// The /64 an IPv6 counts by, or the IPv4 itself (index.js addrKey's rule).
function addrKey(ip) {
  if (!ip.includes(":")) return ip;
  const [a, b] = ip.toLowerCase().split("::");
  const h = a ? a.split(":") : [], t = b ? b.split(":") : [];
  const all = b == null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

// An endpoint's key: the salted digest its place is kept under (`places`)
// and the node's `ep` names, never the address.
export const endpointKey = (salt, addr) => digest16(salt, addrKey(addr));

// One read: {ok, nodes: Map (no endpoints left in it), addrs} or {ok: false,
// rejected} (ts_secret_rejected) or {ok: false, error}. No geo-IP lookup:
// the phone places each `ep`. `addrs` (1.3.25): each address by its
// key, for a28's words this tick only (index.js homeAddr); never kept.
export async function pollTailscale(secret, salt, now = Date.now()) {
  let raw;
  try {
    raw = await tsDevicesRaw(secret, now);
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { ok: false, rejected: true };
    return { ok: false, error: String(err.message || err) };
  }
  const nodes = new Map();
  const addrs = {};
  for (const d of raw) {
    const n = tsNode(d, now);
    if (!n || nodes.has(n.id)) continue;
    const addr = n.endpoint;
    delete n.endpoint;
    if (addr) {
      n.ep = [await endpointKey(salt, addr)];
      addrs[n.ep[0]] = addr;
    }
    nodes.set(n.id, n);
    if (nodes.size >= 256) break;
  }
  return { ok: true, nodes, addrs };
}

// What the phone may place (GET /api/v1/geo): each device's address beside
// its key, from a read of its own, held in memory for that answer only.
export async function tsEndpoints(secret, salt, now = Date.now()) {
  const out = [];
  for (const d of await tsDevicesRaw(secret, now)) {
    const n = tsNode(d, now);
    if (!n || !n.endpoint || out.some((x) => x.id === n.id)) continue;
    out.push({ id: n.id, key: await endpointKey(salt, n.endpoint), ip: n.endpoint });
    if (out.length >= 256) break;
  }
  return out;
}

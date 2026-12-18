// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The NetBird source: one personal access
// token (nbp_…, best a service user's with NetBird's read-only Auditor role),
// sealed in KV `source.nb` by PUT /api/v1/network, lets the watcher list every
// peer of a NetBird network, on NetBird Cloud (api.netbird.io) or the user's
// own management server (`cfg.nbApi`). Only GETs, with `Authorization: Token
// …` (docs.netbird.io/api/guides/authentication). Like a Tailscale tailnet's:
// the address each peer connects from is kept as a salted digest (`ep`) and
// placed by the phone (GET and POST /api/v1/geo); no address is ever written
// to KV, and NetBird's own city and country for it are not used either (the
// phone's lookup, after the user's OK, is the one source of places).
import { unseal } from "../auth.js";
import { cappedJson } from "../capped.js";
import { NB_CLOUD, conf } from "../config.js";
import { plainLine } from "../plain.js";
import { isId } from "../ids.js";
import { endpointKey, publicEndpoint } from "./tailscale.js";
import { demoNetbirdAnswer } from "./demo.js";

const TIMEOUT_MS = 10_000;
const ONLINE_WINDOW_MS = 3 * 60 * 1000;
// Routes, users and the account's settings change rarely: read once in five
// minutes per isolate, so the live list (every 15 s, behind its 10 s edge
// cache) costs one call, far under NetBird Cloud's 120 a minute.
const AUX_MS = 5 * 60 * 1000;

// A NetBird personal access token: "nbp_", 30 characters of secret and 6 of
// checksum (40 in all, NetBird's management/server/types/personal_access_token.go).
export const nbTokenOk = (t) => /^nbp_[A-Za-z0-9]{36}$/.test(String(t || "").trim());

// The API's origin from what the user pasted: NetBird Cloud for any of its own
// hosts (the dashboard's app.netbird.io too), else that server's origin.
// null: not a web address.
export function nbApiOf(address) {
  const a = String(address || "").trim();
  if (!a) return NB_CLOUD;
  let u;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(a) ? a : `https://${a}`);
  } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (/(^|\.)netbird\.io$/i.test(u.hostname)) return NB_CLOUD;
  return u.origin;
}

export async function nbTokenOf(env, src) {
  if (!src || typeof src.nb !== "string" || !src.nb) return null;
  try {
    return await unseal(env, src.nb, "nb-token");
  } catch {
    console.error("source: the stored NetBird token can't be opened");
    return null;
  }
}

export const NB_JSON_MAX = 16 * 1024 * 1024;
async function nbGet(api, token, path, timeoutMs = TIMEOUT_MS) {
  if (conf().demoNetbird) return demoNetbirdAnswer(path);
  // No redirect followed with the token; the answer read up to NB_JSON_MAX.
  const res = await fetch(`${api}/api/${path}`, {
    headers: { Authorization: `Token ${token}`, accept: "application/json", "user-agent": conf().ua },
    redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    try { if (res.body) await res.body.cancel(); } catch { /* nothing to read */ }
    const e = new Error(`${path} HTTP ${res.status}`); e.status = res.status; throw e;
  }
  let body;
  try { body = await cappedJson(res, NB_JSON_MAX); } catch (err) {
    const e = new Error(err && err.tooBig ? `${path}: ${err.message}` : `${path}: not JSON`);
    if (err && err.tooBig) e.tooBig = true; else e.notNetbird = true;
    throw e;
  }
  return body;
}

// What the token is (GET /api/users/current): its role and whether it sees
// only its own peers (NetBird's User role, "is_restricted"). Throws as nbGet.
// Newer NetBird (v0.84) 403s a service user there: its role is then its own
// (`is_current`) entry in the user list; a 403 there too is restricted.
export async function nbWhoAmI(api, token, timeoutMs) {
  // Any failure there is asked again of the list, which throws the same way (401, not NetBird, unreachable).
  const me = await nbGet(api, token, "users/current", timeoutMs).catch(async () => {
    const l = await nbGet(api, token, "users?service_user=true", timeoutMs).catch((f) => { if (f.status != 403) throw f; });
    return (l && l.find && l.find((u) => u && u.is_current)) || { id: "", role: "user" };
  });
  if (!me || typeof me !== "object" || typeof me.id !== "string") { const e = new Error("users/current: not NetBird's answer"); e.notNetbird = true; throw e; }
  const role = typeof me.role === "string" ? me.role.toLowerCase() : "";
  const restricted = role === "user" || !!(me.permissions && me.permissions.is_restricted === true);
  // Read only: NetBird's Auditor (docs.netbird.io/manage/team/user-roles); the
  // rest can change the network, which pingaling never does.
  return { role, restricted, readOnly: role === "auditor" };
}

// Per isolate, by API and token: {at, routes, users, account}.
const aux = new Map();
export const forgetNetbird = () => aux.clear();

// Read what it can of one optional part: a 403 (a role that can't read it)
// or a 404 (an older server) is "not known" (null), and any other failure is
// "not this time" (undefined, read again next time); never a failure of the list.
async function optional(api, token, path, timeoutMs) {
  try {
    return await nbGet(api, token, path, timeoutMs);
  } catch (err) {
    if (err.status === 403 || err.status === 404) return null;
    console.error(`NetBird ${err.message || err}`);
    return undefined;
  }
}

// One read of the network: peers always, the rest at most every 5 minutes.
// Throws with `status` on the peers' read (401: the token is rejected).
export async function nbRead(api, token, now = Date.now(), timeoutMs = TIMEOUT_MS) {
  const k = `${api}|${String(token).slice(0, 12)}`;
  const kept = aux.get(k);
  const fresh = kept && now - kept.at < AUX_MS && !conf().demoNetbird;
  const [peers, more] = await Promise.all([
    nbGet(api, token, "peers", timeoutMs),
    fresh ? kept : Promise.all([optional(api, token, "routes", timeoutMs), optional(api, token, "users", timeoutMs), optional(api, token, "accounts", timeoutMs)])
      .then(([routes, users, accounts]) => ({ at: now, routes, users, account: Array.isArray(accounts) ? accounts[0] || null : accounts })),
  ]);
  if (!Array.isArray(peers)) { const e = new Error("peers: not NetBird's answer"); e.notNetbird = true; throw e; }
  if (!fresh && more.routes !== undefined && more.users !== undefined && more.account !== undefined) aux.set(k, more);
  return { peers, routes: more.routes, users: more.users, account: more.account };
}

const DEFAULT4 = "0.0.0.0/0", DEFAULT6 = "::/0";

// The peers that offer the internet now: an enabled exit-node route (a
// default route, docs.netbird.io/use-cases/remote-access/exit-nodes) served
// by that peer, or by a group it is in.
export function exitPeers(routes, peers) {
  const out = new Set();
  const groups = new Map();
  for (const p of Array.isArray(peers) ? peers : []) {
    for (const g of Array.isArray(p && p.groups) ? p.groups : []) {
      if (!g || typeof g.id !== "string") continue;
      if (!groups.has(g.id)) groups.set(g.id, []);
      groups.get(g.id).push(String(p.id));
    }
  }
  for (const r of Array.isArray(routes) ? routes : []) {
    if (!r || r.enabled === false || (r.network !== DEFAULT4 && r.network !== DEFAULT6)) continue;
    if (typeof r.peer === "string" && r.peer) out.add(r.peer);
    for (const g of Array.isArray(r.peer_groups) ? r.peer_groups : []) for (const id of groups.get(g) || []) out.add(id);
  }
  return out;
}

// The user who added a peer, as a short name: the part of the email before
// "@", else the name. None for a peer added with a setup key.
function userNames(users) {
  const m = new Map();
  for (const u of Array.isArray(users) ? users : []) {
    if (!u || typeof u.id !== "string") continue;
    const mail = typeof u.email === "string" && u.email.includes("@") ? u.email.split("@")[0] : "";
    const name = plainLine(mail || String(u.name || ""), 32);
    if (name) m.set(u.id, name);
  }
  return m;
}

// NetBird's "darwin 14.2.1" (the client's OS, then its version) in the words
// the page and the app use (Tailscale's spelling): macOS, iOS, linux…
const OS_WORDS = { darwin: "macOS", macos: "macOS", ios: "iOS", ipados: "iPadOS", tvos: "tvOS", linux: "linux", windows: "windows", android: "android", freebsd: "freebsd" };
export function nbOs(os) {
  const first = String(os || "").trim().split(/\s+/)[0].toLowerCase();
  return OS_WORDS[first] || (first ? first.slice(0, 24) : undefined);
}

const cut = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || "")); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const newer = (a, b) => { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; } return false; };

// One NetBird peer in the node model (merge.js), plus `endpoint`,
// which is digested and dropped, never stored. `ctx`: {exits, users, expiry
// (the account's login expiry in ms, or 0), latest (NetBird's newest client,
// "0.60.2", or null)}. null for a peer with no usable id.
export function nbNode(p, ctx = {}, now = Date.now()) {
  if (!p || typeof p !== "object") return null;
  const id = String(p.id || "");
  if (!isId(id)) return null;
  const seen = p.last_seen ? Date.parse(p.last_seen) : NaN;
  const online = typeof p.connected === "boolean" ? p.connected : Number.isFinite(seen) && now - seen < ONLINE_WINDOW_MS;
  const ver = cut(p.version);
  const latest = cut(ctx.latest);
  const login = p.last_login ? Date.parse(p.last_login) : NaN;
  const conn = typeof p.connection_ip === "string" ? p.connection_ip.trim() : "";
  const ips = [p.ip, p.ipv6].filter((a) => typeof a === "string" && a && a.length <= 45);
  return {
    id,
    online,
    name: plainLine(String(p.name || p.hostname || ""), 63) || "unnamed",
    user: (ctx.users && ctx.users.get(String(p.user_id || ""))) || undefined,
    // Routes that couldn't be read this time: not known (null keeps the last), not "no exit node" for all.
    exit: ctx.exitsUnread ? null : !!(ctx.exits && ctx.exits.has(id)),
    ips: ips.length ? ips : undefined,
    lastSeen: Number.isFinite(seen) ? seen : undefined,
    os: nbOs(p.os),
    client: ver ? ver.join(".") : undefined,
    update: (ver && latest && newer(latest, ver)) || undefined,
    // Login expiry: only on a peer that has it on (added by a user's sign-in),
    // when the account turns it on; it lapses its period after the last login.
    expires: ctx.expiry && p.login_expiration_enabled === true && Number.isFinite(login) ? login + ctx.expiry : undefined,
    eph: p.ephemeral === true || undefined,
    endpoint: conn ? publicEndpoint([conn.includes(":") ? `[${conn}]` : conn]) : "",
  };
}

// The account's login expiry, in ms, or 0 when it is off or not known.
export function loginExpiry(account) {
  const s = account && account.settings;
  if (!s || s.peer_login_expiration_enabled !== true) return 0;
  const sec = Number(s.peer_login_expiration);
  return Number.isFinite(sec) && sec > 0 ? sec * 1000 : 0;
}

// The read as nodes (endpoints still on them), deduplicated, at most 256.
export function nbNodes(read, latest = null, now = Date.now()) {
  const ctx = { exits: exitPeers(read.routes, read.peers), exitsUnread: read.routes === undefined, users: userNames(read.users), expiry: loginExpiry(read.account), latest };
  const out = [];
  const ids = new Set();
  for (const p of read.peers) {
    const n = nbNode(p, ctx, now);
    if (!n || ids.has(n.id)) continue;
    ids.add(n.id);
    out.push(n);
    if (out.length >= 256) break;
  }
  return out;
}

// One read: {ok, nodes: Map (no endpoints left in it)} or {ok: false,
// rejected} (nb_token_rejected) or {ok: false, error}. No geo-IP lookup:
// the phone places each `ep`, as on a tailnet.
export async function pollNetbird(api, token, salt, latest = null, now = Date.now()) {
  let read;
  try {
    read = await nbRead(api, token, now);
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { ok: false, rejected: true };
    return { ok: false, error: String(err.message || err) };
  }
  const nodes = new Map();
  for (const n of nbNodes(read, latest, now)) {
    const addr = n.endpoint;
    delete n.endpoint;
    if (addr) n.ep = [await endpointKey(salt, addr)];
    nodes.set(n.id, n);
  }
  return { ok: true, nodes };
}

// What the phone may place (GET /api/v1/geo): each peer's address beside its
// key, from a read of its own, held in memory for that answer only.
export async function nbEndpoints(api, token, salt, now = Date.now()) {
  const out = [];
  for (const n of nbNodes(await nbRead(api, token, now), null, now)) {
    if (!n.endpoint) continue;
    out.push({ id: n.id, key: await endpointKey(salt, n.endpoint), ip: n.endpoint });
  }
  return out;
}

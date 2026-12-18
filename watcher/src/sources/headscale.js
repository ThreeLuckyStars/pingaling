// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The headscale API source: with the API key the user pastes
// in the app's setup, the watcher reads the device list from headscale every five minutes
// itself, so exit node offline, new device and key expiring work with no
// script on the server. The key is kept sealed in KV `source` (sealed by
// PUT /api/v1/network), never logged, never sent to the page.
// The personal edition keeps no key (hslogin): this module is the public
// edition's.
import { unseal } from "../auth.js";
import { cappedJson, headText } from "../capped.js";
import { conf } from "../config.js";
import { plainLine } from "../plain.js";
import { isId } from "../ids.js";

// A device's owner as the stored list keeps it (and the People page matches it, hstools.js peopleView): cut here, once.
export const NODE_USER_MAX = 32;

export const API_TIMEOUT_MS = 10_000;
// The most of an answer read: a node list for thousands of devices fits many times over, and a
// server that sends more can't fill the watcher's memory every tick.
export const HS_JSON_MAX = 16 * 1024 * 1024;

// headscale 0.26+ issues hskey-api-<12-character prefix>-<secret>; older
// builds <prefix>.<secret>. headscale lists a key as the same with *** for the
// secret, so both go through this (hslogin's rule).
export function keyPrefix(key) {
  const k = String(key || "").trim();
  const m = /^hskey-api-(.{12})/.exec(k);
  if (m) return m[1];
  if (k.includes(".")) return k.split(".")[0];
  return k.slice(0, 12);
}

// The stored key, or null when there is none or it can't be opened (a
// different KEY_ENC_SECRET): then it is as if no key were stored.
export async function hsKeyOf(env, src) {
  if (!src || typeof src.hsKey !== "string" || !src.hsKey) return null;
  try {
    return await unseal(env, src.hsKey, "hs-key");
  } catch {
    console.error("source: the stored headscale key can't be opened");
    return null;
  }
}

const headers = (key) => ({ Authorization: `Bearer ${key}`, "user-agent": conf().ua, accept: "application/json" });

// What headscale's own API says when it refuses (1.3.7): its gRPC gateway answers every error under /api/v1 as JSON
// {code (a gRPC code, 1-16), message, details}: 400 for a bad field, 404 for a node it can't find, 500 for most else
// ("user not found" included, headscale 0.26-0.29). Its key check answers 401 in plain text. So a JSON answer of that
// shape is headscale's own; anything else (an HTML page, plain text, an empty body, JSON of another shape) came from
// something in front of it. `{code, message}` (the message on one line, 200 characters at most) or null.
export function hsSaid(text) {
  let o;
  try { o = JSON.parse(String(text || "")); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o) || typeof o.message !== "string" || !Number.isInteger(o.code) || o.code < 1 || o.code > 16) return null;
  const message = o.message.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return { code: o.code, message };
}

// The error for an answer that isn't 2xx: `.status`; `.route` ("POST /api/v1/preauthkey", never the query); `.hs`
// when headscale itself said it (hsSaid); `.blocked` when it didn't and the answer is a 403/404/405: something in front
// of headscale (a proxy that lets only reads, or only some paths, through) stopped it before headscale saw it.
async function hsFailure(res, method, path) {
  const err = new Error(`${method === "GET" ? "" : `${method} `}/api/v1/${path} HTTP ${res.status}`);
  err.status = res.status;
  err.route = `${method} /api/v1/${String(path).split("?")[0]}`;
  let text = "";
  text = await headText(res, 8192);
  const said = hsSaid(text);
  if (said) err.hs = said;
  err.blocked = !said && [403, 404, 405].includes(res.status);
  return err;
}

// GET {host}/api/v1/<path> with the key. Throws with .status on an answer
// that is not 200, so a 401/403 (the key) reads apart from a server that
// can't be reached; `.hs` and `.blocked` as hsFailure says.
// No call with the key follows a redirect: a 3xx is an answer that isn't 200, so the key (and a
// write's body) never goes on to another address.
export async function hsGet(c, key, path, timeoutMs = API_TIMEOUT_MS) {
  const res = await fetch(`${c.host}/api/v1/${path}`, { headers: headers(key), redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw await hsFailure(res, "GET", path);
  return cappedJson(res, HS_JSON_MAX);
}

// A write to headscale (1.0.17: approve an exit node, expire a device,
// approve a waiting sign-in), only ever from an app request. `.blocked`: a
// 403/404/405 that isn't headscale's own answer, so a proxy in front of it
// that lets reads through and not writes, and the app can say what to open.
// `.hs`: headscale's own refusal, in its words (1.3.7: headscale's gateway
// answers 404 and 403 too, so the status alone can't tell the two apart).
export async function hsPost(c, key, path, body = {}, timeoutMs = API_TIMEOUT_MS) {
  const res = await fetch(`${c.host}/api/v1/${path}`, {
    method: "POST", headers: { ...headers(key), "content-type": "application/json" }, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw await hsFailure(res, "POST", path);
  return cappedJson(res, HS_JSON_MAX).catch(() => ({}));
}

// A DELETE (1.3.7, Clean up devices' Remove: DELETE /api/v1/node/{id}), refused as hsPost's are.
export async function hsDelete(c, key, path, timeoutMs = API_TIMEOUT_MS) {
  const res = await fetch(`${c.host}/api/v1/${path}`, { method: "DELETE", headers: headers(key), redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    try { if (res.body) await res.body.cancel(); } catch { /* nothing to read */ }
    const err = new Error(`DELETE /api/v1/${path} HTTP ${res.status}`);
    err.status = res.status;
    err.blocked = [403, 404, 405].includes(res.status);
    throw err;
  }
  return cappedJson(res, HS_JSON_MAX).catch(() => ({}));
}

export const DEFAULT4 = "0.0.0.0/0", DEFAULT6 = "::/0";
// Every route that carries all traffic: the default routes, and their halves (0.0.0.0/1 + 128.0.0.0/1,
// ::/1 + 8000::/1), which together route everything too. Never a shared network.
const EXIT_ROUTES = new Set([DEFAULT4, DEFAULT6, "0.0.0.0/1", "128.0.0.0/1", "::/1", "8000::/1"]);
export const exitRoute = (r) => EXIT_ROUTES.has(String(r).toLowerCase());
const JOINED = { REGISTER_METHOD_AUTH_KEY: "key", REGISTER_METHOD_CLI: "cli", REGISTER_METHOD_OIDC: "login" };
const ZERO_TIME = 946684800000;   // headscale's "never expires" is a zero time, decades old

// One headscale node in the node model. Exit: the default route is
// served, approved AND still advertised (subnetRoutes, or approved ∩
// available, as normalizeNode reads it); null when this headscale says
// nothing about routes (before 0.26), so what was known stands.
export function hsNode(n) {
  const id = String(n && n.id != null ? n.id : "");
  if (!isId(id)) return null;
  const approved = Array.isArray(n.approvedRoutes) ? n.approvedRoutes : null;
  const available = Array.isArray(n.availableRoutes) ? n.availableRoutes : null;
  const subnet = Array.isArray(n.subnetRoutes) ? n.subnetRoutes : null;
  let exit = null;
  if (subnet || (approved && available)) {
    const routes = new Set([...(subnet || []), ...(approved && available ? approved.filter((r) => available.includes(r)) : [])]);
    exit = routes.has(DEFAULT4) || routes.has(DEFAULT6);
  }
  const exp = n.expiry ? Date.parse(n.expiry) : NaN;
  const host = n.hostinfo || n.hostInfo || {};
  const seen = n.lastSeen ? Date.parse(n.lastSeen) : NaN;
  const created = n.createdAt ? Date.parse(n.createdAt) : NaN;
  const user = n.user && (n.user.name || n.user.displayName);
  return {
    id,
    online: !!n.online,
    name: plainLine(String(n.givenName || n.name || ""), 63) || "unnamed",
    user: plainLine(user, NODE_USER_MAX),
    exit,
    ips: Array.isArray(n.ipAddresses) ? n.ipAddresses.filter((a) => typeof a === "string" && a.length <= 45).slice(0, 4) : undefined,
    expires: Number.isFinite(exp) && exp > ZERO_TIME ? exp : undefined,
    lastSeen: Number.isFinite(seen) ? seen : undefined,
    os: typeof host.os === "string" ? host.os.slice(0, 24) : undefined,
    client: typeof (host.ipnVersion || host.IPNVersion) === "string" ? String(host.ipnVersion || host.IPNVersion).split("-")[0].slice(0, 24) : undefined,
    // Ephemeral nodes come and go by design: no New device for them.
    eph: n.ephemeral === true || (n.preAuthKey && n.preAuthKey.ephemeral === true) || undefined,
    // 1.0.17, what Devices shows besides: when it joined and how,
    // headscale's own tags, the subnets it shares, and whether it offers to
    // be an exit node that nobody has approved yet (`pend`, alert a14).
    added: Number.isFinite(created) && created > ZERO_TIME ? created : undefined,
    via: JOINED[n.registerMethod] || undefined,
    htags: Array.isArray(n.tags) && n.tags.length ? n.tags.filter((t) => typeof t === "string" && t.length <= 40).slice(0, 8) : undefined,
    subnets: approved && available ? nonDefault(approved.filter((r) => available.includes(r))) : subnet ? nonDefault(subnet) : undefined,
    pend: available ? (available.includes(DEFAULT4) || available.includes(DEFAULT6)) && !(approved || []).some((r) => r === DEFAULT4 || r === DEFAULT6) || undefined : undefined,
    // 1.3.21: the subnet routes it offers that nobody has approved yet (never the default routes, which
    // are `pend`'s), for the Devices row's "Offers to share 192.168.1.0/24" and its Approve.
    subp: available ? nonDefault(available.filter((r) => !(approved || []).includes(r))) : undefined,
  };
}
const nonDefault = (list) => { const l = list.filter((r) => typeof r === "string" && !exitRoute(r) && r.length <= 43).slice(0, 8); return l.length ? l : undefined; };

// One read of the device list: {ok, nodes: Map} or {ok: false, rejected} on a
// 401/403 (hs_key_rejected), or {ok: false, error} when headscale can't be
// reached (kept apart: a server that is down is not a rejected key).
export async function pollHeadscale(c, key, timeoutMs = API_TIMEOUT_MS) {
  try {
    const body = await hsGet(c, key, "node", timeoutMs);
    const nodes = new Map();
    for (const raw of Array.isArray(body && body.nodes) ? body.nodes : []) {
      const n = hsNode(raw);
      if (n && !nodes.has(n.id)) nodes.set(n.id, n);
      if (nodes.size >= 256) break;
    }
    return { ok: true, nodes };
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { ok: false, rejected: true };
    return { ok: false, error: String(err.message || err) };
  }
}

// The stored key's own expiry (the daily run's Key expiry): GET
// /api/v1/apikey and the entry with the stored prefix. null when it isn't
// listed or has no date.
export async function hsKeyExpiry(c, key, prefix) {
  const body = await hsGet(c, key, "apikey");
  const keys = (body && (body.apiKeys || body.api_keys)) || [];
  const mine = keys.find((k) => k && keyPrefix(k.prefix || "") === prefix);
  const at = mine && mine.expiration ? Date.parse(mine.expiration) : NaN;
  return Number.isFinite(at) && at > ZERO_TIME ? at : null;
}

// A version as Upkeep compares them, "0.29.6", or null. A leading "v" and
// build metadata after "+" go: a server built from source answers
// "v0.29.6+dirty", which is 0.29.6. A pre-release
// ("0.30.0-beta.1") is not its release and isn't read: null, so the callers
// keep the last release they read (a known limit for servers on a beta).
export function plainVersion(s) {
  const v = String(s || "").trim().replace(/^v/, "").replace(/\+[0-9A-Za-z.-]*$/, "");
  return /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v) ? v : null;
}

// The running version from GET {host}/version ({"version":"v0.29.5",…},
// headscale 0.29.5 checked 2026-10-23): "0.29.5", or null.
export async function hsVersion(c) {
  try {
    const res = await fetch(`${c.host}/version`, { headers: { "user-agent": conf().ua, accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = await cappedJson(res, 64 * 1024);
    return plainVersion(body && body.version);
  } catch {
    return null;
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// a12 in public, keys or access changed: once an
// hour the watcher reads headscale's API keys, pre-auth keys, users and ACL
// policy with the stored key, and compares them with what it saw last (the
// personal access extra's checkAccess reads the same from the box's report).
// The first read of each part learns it quietly; from then on a new API key,
// a new pre-auth key that is reusable or lasts a week or more, a new user or
// an edited policy is news. What is kept (`state.access`) is ids, creation
// times and a digest of the policy, never a key, a name or the policy
// itself, and it is written only when it changes. Root SSH sign-ins need the
// box and stay in the personal edition (the access extra).
//
// A path that answers 404 (a proxy in front of headscale that lets only some
// of its API through) is "blocked": that part is left as it was, nothing is
// said about it in an alert, and the watcher reports the problem
// hs_access_blocked once, for the app to show. A 401 or 403 for some of the
// paths is the same (a gate that refuses rather than hides them); only all
// four refusing is a key headscale won't take, which the node poll raises.
//
// Tailscale: its API has keys, users and the policy file, but the source's
// OAuth client is read-only for devices (devices:core:read), so
// there is nothing to read them with; a12 doesn't apply to a tailnet anyway
// (no server of the user's).
import { hsGet, keyPrefix } from "./headscale.js";

export const ACCESS_MAX = 64;            // the newest per list, as the box keeps them
export const ACCESS_PATHS = ["apikey", "preauthkey", "user", "policy"];
const ZERO_TIME = 946684800000;          // headscale's "no date" is a zero time
const DAY = 86400e3;
const LONG_MS = 7 * DAY;                 // a pre-auth key this long or longer is news
// headscale before 0.28 lists pre-auth keys one user at a time; past this
// many users the part is left unread rather than read in part.
const PRE_USERS_MAX = 6;
const MAX_LINES = 6;

const when = (t) => {
  const v = typeof t === "string" ? Date.parse(t) : t && typeof t === "object" && t.seconds != null ? Number(t.seconds) * 1000 : NaN;
  return Number.isFinite(v) && v > ZERO_TIME ? v : 0;
};
const idOf = (x) => (/^\d{1,20}$/.test(String(x ?? "")) ? String(x) : "");
const text = (x, max = 32) => (typeof x === "string" ? x.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "");
const newest = (list) => list.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0)).slice(-ACCESS_MAX);

// Each list as the comparison and the words need it.
export function apiKeys(body) {
  const list = (body && (body.apiKeys || body.api_keys)) || [];
  return newest((Array.isArray(list) ? list : []).filter((k) => k && idOf(k.id)).map((k) => ({
    id: idOf(k.id), prefix: keyPrefix(text(k.prefix, 64)), created: when(k.createdAt ?? k.created_at), exp: when(k.expiration),
  })));
}
export function preAuthKeys(body) {
  const list = (body && (body.preAuthKeys || body.pre_auth_keys)) || [];
  return newest((Array.isArray(list) ? list : []).filter((k) => k && idOf(k.id)).map((k) => ({
    id: idOf(k.id), user: text(k.user && typeof k.user === "object" ? k.user.name || k.user.displayName || k.user.display_name : k.user),
    reusable: k.reusable === true, created: when(k.createdAt ?? k.created_at), exp: when(k.expiration),
  })));
}
export function users(body) {
  const list = (body && body.users) || [];
  return newest((Array.isArray(list) ? list : []).filter((u) => u && idOf(u.id)).map((u) => ({
    id: idOf(u.id), name: text(u.name) || text(u.displayName ?? u.display_name) || `user ${idOf(u.id)}`, created: when(u.createdAt ?? u.created_at),
  })));
}
async function digest16(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// One read of the four, in parallel: {parts: {keys?, pre?, users?, policy?},
// blocked: [paths that answered 404, or 401/403 while another didn't],
// rejected: all four answered 401/403}. A part that couldn't be read
// (another status, no answer, not JSON) is missing, and what was stored
// for it stands.
export async function readAccess(c, key) {
  const get = async (path) => {
    try { return { ok: true, body: await hsGet(c, key, path) }; } catch (err) { return { ok: false, status: err.status || 0 }; }
  };
  const [k, p, u, pol] = await Promise.all(ACCESS_PATHS.map(get));
  const rs = [k, p, u, pol];
  const denied = (r) => r.status === 401 || r.status === 403;
  const out = { parts: {}, blocked: [], rejected: rs.every(denied) };
  ACCESS_PATHS.forEach((path, i) => {
    if (rs[i].status === 404 || (denied(rs[i]) && !out.rejected)) out.blocked.push(path);
  });
  if (out.rejected) return out;
  if (k.ok) out.parts.keys = apiKeys(k.body);
  if (u.ok) out.parts.users = users(u.body);
  if (p.ok) out.parts.pre = preAuthKeys(p.body);
  else if (p.status && !out.blocked.includes("preauthkey") && u.ok && out.parts.users.length <= PRE_USERS_MAX) {
    // headscale 0.26 and 0.27 want a user (by id): one read each.
    const each = await Promise.all(out.parts.users.map((x) => get(`preauthkey?user=${encodeURIComponent(x.id)}`)));
    if (each.every((r) => r.ok)) out.parts.pre = newest(each.flatMap((r) => preAuthKeys(r.body)).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i));
  }
  if (pol.ok && pol.body && typeof pol.body.policy === "string") out.parts.policy = await digest16(pol.body.policy);
  return out;
}

// "90 days", "1 year", "no end date": how long a key is good for.
function lifeText(k, now) {
  if (!k.exp) return "with no end date";
  const d = Math.round((k.exp - (k.created || now)) / DAY);
  if (d < 1) return "good for less than a day";
  if (d < 365) return `good for ${d} day${d === 1 ? "" : "s"}`;
  const y = Math.round(d / 365);
  return `good for ${y} year${y === 1 ? "" : "s"}`;
}
// A key is its id and when it was made: SQLite can hand a deleted key's id
// to the next one (the access extra's rule).
const keyId = (k) => `${k.id}:${k.created}`;
// The same, for a pre-auth key as headscale hands it back when it's made (1.3.21: the app's one-time key), so People
// can tell it's pingaling's own. Its id and creation time only, never the key.
export const preKeyId = (raw) => (raw && idOf(raw.id) ? `${idOf(raw.id)}:${when(raw.createdAt ?? raw.created_at)}` : "");
// The ones pingaling made, as KV keeps them ([{k: preKeyId, at}], the newest 16, a month each), for People's `own`.
export const OWN_KEYS_KEY = "access:ours";
const OWN_KEEP_MS = 30 * DAY;
const ownList = (a, now) => (Array.isArray(a) ? a : []).filter((x) => x && typeof x.k === "string" && Number.isFinite(x.at) && now - x.at < OWN_KEEP_MS);
export async function ownAuthKeys(env, now = Date.now()) {
  try { return ownList(await env.STATE.get(OWN_KEYS_KEY, "json"), now).map((x) => x.k); } catch { return []; }
}
export async function rememberOwnAuthKey(env, raw, now = Date.now()) {
  const k = preKeyId(raw);
  if (!k) return;
  let was = null;
  try { was = await env.STATE.get(OWN_KEYS_KEY, "json"); } catch { was = null; }
  await env.STATE.put(OWN_KEYS_KEY, JSON.stringify([...ownList(was, now).filter((x) => x.k !== k), { k, at: now }].slice(-16)));
}

// The policy's line (a12). 1.3.7: left out where a35 says the access rules' changes (index.js checkAccessPublic).
export const POLICY_LINE = "ACL policy edited.";

// What changed, as the alert's lines, and what to keep. `known`: state.access
// (or null); `got`: readAccess's parts; `own`: the stored key's prefix (the
// key pingaling reads with is the user's own doing, never news). A part
// read for the first time is learned quietly. Only the pre-auth keys that
// count are kept: a throwaway one (CI makes one an hour) is neither news nor
// a change, so it never costs a state write. A pre-auth key pingaling made itself is news like any other (index.js
// sayKeyMade also says it as it's made).
export function accessNews(known, got, { now = Date.now(), own = "" } = {}) {
  const next = { ...(known || {}) };
  const lines = [];
  const added = (part, idf, keep = () => true) => {
    const list = Array.isArray(got[part]) ? got[part].filter(keep) : null;
    if (!list) return [];
    const had = Array.isArray(next[part]) ? next[part] : null;
    next[part] = list.map(idf);
    return had ? list.filter((x) => !had.includes(idf(x))) : [];
  };
  for (const k of added("keys", keyId)) {
    if (own && k.prefix === own) continue;
    lines.push(`New API key ${k.prefix || `#${k.id}`}…, ${lifeText(k, now)}.`);
  }
  for (const k of added("pre", keyId, (k) => k.reusable || !k.exp || k.exp - (k.created || now) >= LONG_MS)) {
    lines.push(`New pre-auth key for ${k.user || "no user"}${k.reusable ? ", reusable" : ""}, ${lifeText(k, now)}.`);
  }
  for (const u of added("users", keyId)) lines.push(`New user: ${u.name}.`);
  if (typeof got.policy === "string") {
    if (typeof next.policy === "string" && next.policy !== got.policy) lines.push(POLICY_LINE);
    next.policy = got.policy;
  }
  const shown = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES - 1), `And ${lines.length - MAX_LINES + 1} more changes.`] : lines;
  return { next, lines: shown };
}

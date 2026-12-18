// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Sessions, sealing, login throttling. Signing in with a headscale key, and
// the headscale API calls a session's key makes, are the hslogin extra's;
// the session still carries that key, sealed, when it has one.
//
// Headscale API keys are UNSCOPED — any valid key is full admin — so the raw key
// is never stored server-side. Two things are kept instead:
//   • SHA-256(key) in KV, so login still works while headscale is unreachable
//   • AES-GCM(key) inside the session cookie, so the Devices panel can call
//     headscale as the person who logged in. Only their browser holds it.

import { cfg, conf } from "./config.js";

// The cookie's name is the deploy's (COOKIE, so a deploy can keep its own
// sessions across a move); pl_session in public. The app's
// session (POST /api/v1/session) is always pl_session, and a
// deploy with a cookie of its own reads that one too.
const cookieName = () => conf().cookie;
export const APP_COOKIE = "pl_session";
// The public watcher's session is set as __Host-pl_session (https only, this host only, path /),
// so nothing on another name under the same domain can set or shadow it. A pl_session from before is still read, and
// the page moves it (session.moved: renew sets the new one, and the old one is cleared). A deploy with a cookie of its
// own (COOKIE) keeps its names.
export const HOST_COOKIE = "__Host-pl_session";
const hostOnly = () => cookieName() === APP_COOKIE;
// The name a session is set under: the page's, and the app's (POST /api/v1/session, the link sign-in).
export const pageCookie = () => (hostOnly() ? HOST_COOKIE : cookieName());
export const appCookie = () => (hostOnly() ? HOST_COOKIE : APP_COOKIE);
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = 3 * 24 * 60 * 60 * 1000;   // sliding renewal, see readSession
export const MAX_FAILS = 8;
const FAIL_TTL = 15 * 60;

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(str) {
  const s = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signingKey(secret) {
  return crypto.subtle.importKey("raw", enc(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function cipherKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", enc(secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptKey(env, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cipherKey(env.KEY_ENC_SECRET), enc(key));
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), iv.length);
  return b64url(out);
}

async function decryptKey(env, blob) {
  const raw = unb64url(blob);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(0, 12) },
    await cipherKey(env.KEY_ENC_SECRET),
    raw.slice(12),
  );
  return dec(pt);
}

// A secret this Worker keeps in KV itself (the personal edition's Bark keys of
// iPhones added from the dashboard), sealed the way the cookie seals the headscale key:
// AES-GCM under KEY_ENC_SECRET, a fresh IV each time. `purpose` goes in as
// additional data, so a blob sealed for one use cannot be opened as another's.
export async function seal(env, text, purpose) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc(purpose) }, await cipherKey(env.KEY_ENC_SECRET), enc(text));
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), iv.length);
  return b64url(out);
}

// Throws on a blob that was not sealed here for this purpose, or under another
// KEY_ENC_SECRET.
export async function unseal(env, blob, purpose) {
  const raw = unb64url(blob);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(0, 12), additionalData: enc(purpose) },
    await cipherKey(env.KEY_ENC_SECRET),
    raw.slice(12),
  );
  return dec(pt);
}

/* --------------------------------------------------------------- cookies */

// Every session is stamped with the session epoch it was made in (`e`, see sessionLive), unless it already carries one
// (a renewal keeps its own). At epoch 0 nothing is stamped, so a cookie reads as it did before the epoch existed.
export async function sign(env, payload) {
  const e = sessionEpoch(env);
  const body = b64url(enc(JSON.stringify(e && payload.e === undefined ? { ...payload, e } : payload)));
  const sig = await crypto.subtle.sign("HMAC", await signingKey(env.SESSION_SECRET), enc(body));
  return `${body}.${b64url(sig)}`;
}

// A mangled cookie is no session, never an exception: atob throws on bad
// base64, and that used to turn the sign-in page into an error page for the
// browser carrying it.
async function unsign(env, token) {
  try {
    const [body, sig] = String(token).split(".");
    if (!body || !sig) return null;
    const ok = await crypto.subtle.verify("HMAC", await signingKey(env.SESSION_SECRET), unb64url(sig), enc(body));
    if (!ok) return null;
    return JSON.parse(dec(unb64url(body)));
  } catch {
    return null;
  }
}

export function cookieHeader(value, maxAgeSec, name = pageCookie()) {
  // Lax, not Strict: a tap on a push notification is a top-level GET and must
  // land logged in.
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export function clearCookie() {
  return cookieHeader("", 0);
}
// Every name a session may sit under here, each cleared (sign out, a session that no longer counts).
export function clearCookies() {
  return [...new Set([pageCookie(), cookieName(), appCookie(), APP_COOKIE])].map((n) => cookieHeader("", 0, n));
}
// A response with these Set-Cookie headers added, each its own.
export function withCookies(res, list) {
  for (const c of list) res.headers.append("set-cookie", c);
  return res;
}

function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

// The deploy's own cookie first, then the app's. A session is one of three:
// a headscale-key sign-in (hslogin: u, p, k, d degraded), an app device's
// (d: its device id), or a browser signed in with the watcher link
// (b). The last two carry no key. `keyFp`: the watcher key's
// fingerprint (appapi.js sessionKeyFp; readLiveSession passes it).
export async function readSession(env, request, keyFp = "") {
  for (const name of [...new Set([pageCookie(), cookieName(), APP_COOKIE])]) {
    const token = readCookie(request, name);
    if (!token) continue;
    const s = await unsign(env, token);
    if (!s || !s.exp || s.exp < Date.now()) continue;
    if (!(await sessionLive(env, s, keyFp))) continue;
    const moved = hostOnly() && name !== HOST_COOKIE;
    return sessionOf(env, s, moved ? HOST_COOKIE : name, keyFp, moved);
  }
  return null;
}

// Whether a signed, unexpired session still counts. Three things end one early:
//   - the session epoch (config `sessEpoch`, 0 when unset) moved past the one it was made in: Removing a device and
//     Sign out everywhere (DELETE /api/v1/session) move it on (appapi.js bumpSessions). A cookie made before epochs
//     existed carries none and counts as 0, so it keeps working until the first move;
//   - it was made under another watcher key (`kf`, the key's fingerprint; none on a cookie from before it);
//   - an app device's session (`d`) whose device isn't paired any more (KV `appdevices`, appchan.js DEVICES_KEY).
//     A read that fails refuses the session.
const APP_DEVICES_KEY = "appdevices";
export const sessionEpoch = (env) => cfg(env).sessEpoch || 0;
async function sessionLive(env, s, keyFp) {
  if ((Number.isSafeInteger(s.e) ? s.e : 0) < sessionEpoch(env)) return false;
  if (keyFp && typeof s.kf === "string" && s.kf && s.kf !== keyFp) return false;
  if (typeof s.d !== "string") return true;
  try {
    const doc = await env.STATE.get(APP_DEVICES_KEY, "json");
    return !!(doc && doc.devices && typeof doc.devices === "object" && Object.hasOwn(doc.devices, s.d));
  } catch {
    return false;
  }
}

function sessionOf(env, s, name, keyFp = "", moved = false) {
  const device = typeof s.d === "string" ? s.d : null;
  return {
    // Read from pl_session on the public watcher: renew sets it again as __Host-pl_session, as it is.
    moved,
    user: s.u || (device ? `app:${device}` : s.b ? "browser" : undefined),
    prefix: s.p,
    degraded: s.d === true,
    device,
    app: !s.k,
    inBrowser: !!s.b,
    key: async () => decryptKey(env, s.k),
    // Thirty days since last use, not since sign-in: the dashboard asks for
    // this once headscale has accepted the key on that same load, and gets the
    // same session with a fresh thirty days once it is a few days old (null
    // before then, so not every load sets a cookie). A session made while
    // headscale was down (d) was never checked, so it keeps its hard stop.
    // A session from before `kf` gets this key's fingerprint as it's renewed.
    renew: async () => {
      const due = s.d !== true && s.exp - Date.now() <= SESSION_MS - RENEW_AFTER_MS;
      if (!due && !moved) return null;
      const exp = due ? Date.now() + SESSION_MS : s.exp;
      return cookieHeader(await sign(env, { ...s, ...(keyFp && !s.kf ? { kf: keyFp } : {}), exp }), Math.max(1, Math.floor((exp - Date.now()) / 1000)), name);
    },
  };
}

// Failed sign-ins are counted in Cloudflare's edge cache, not in KV. Every KV
// write comes out of the free plan's 1,000 a day, and the uptime check needs
// those: a bot hammering this public page could otherwise spend the day's
// budget and leave the next outage unable to save its state. The cache is per
// Cloudflare location, which is where one bot's requests land anyway, and it
// costs nothing. An IPv6 visitor holds a whole /64, so that is what is counted.
// The /64 is taken from the address written out in full: "2001:db8::1" and "2001:db8:0:0:1::"
// share theirs, which the compressed text's first four groups didn't say. An IPv4-mapped one counts as its IPv4.
export function failWho(ip) {
  const s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!s.includes(":")) return s;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (mapped) return mapped[1];
  const halves = s.split("::");
  if (halves.length > 2) return s;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (groups.length < 4 || !groups.slice(0, 4).every((g) => /^[0-9a-f]{1,4}$/.test(g))) return s;
  return groups.slice(0, 4).map((g) => g.padStart(4, "0")).join(":");
}
function failKey(origin, ip) {
  return new Request(`${origin}/__login-fails/${encodeURIComponent(failWho(ip))}`);
}

export async function readFails(origin, ip) {
  try {
    const hit = await caches.default.match(failKey(origin, ip));
    return hit ? Number(await hit.text()) || 0 : 0;
  } catch {
    return 0;
  }
}

export async function bumpFails(origin, ip, fails) {
  try {
    await caches.default.put(failKey(origin, ip), new Response(String(fails + 1), {
      headers: { "cache-control": `max-age=${FAIL_TTL}` },
    }));
  } catch (err) {
    console.error(`login throttle: ${err.message || err}`);
  }
}

export async function clearFails(origin, ip) {
  try {
    await caches.default.delete(failKey(origin, ip));
  } catch {
    // Nothing to clear is fine.
  }
}

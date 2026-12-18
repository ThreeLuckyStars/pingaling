// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// APNs: the provider JWT, the request for one message, one send,
// and how Apple's answer maps onto the per-message result.

import { b64Decode, b64urlEncode, utf8 } from "./b64.js";

export const APNS_ORIGIN = { p: "https://api.push.apple.com", s: "https://api.sandbox.push.apple.com" };

/* ------------------------------------------------------------ provider JWT */

// Apple rejects tokens older than an hour and pushes back on new ones more
// often than every 20 minutes, so iat is bucketed to 30 minutes: every isolate
// in every location signs the same claims, and each token is used 0-31 minutes.
export const bucket = (nowMs) => Math.floor(nowMs / 1000 / 1800) * 1800;

// The .p8 as PEM or as its one-line base64 body; both are accepted.
export function pkcs8FromP8(text) {
  const body = String(text)
    .replace(/-----[A-Z ]+-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  return b64Decode(body);
}

// Module scope, per slot ("apns", "devicecheck"): the imported CryptoKey and
// the current bucket's JWT. A cache, not storage; re-signed only when the
// bucket (or the key) changes.
const jwtCache = new Map();

export function providerToken(slot, { p8, kid, iss }, nowMs) {
  if (!p8 || !kid || !iss) return Promise.reject(new Error("key not configured"));
  let c = jwtCache.get(slot);
  if (!c || c.p8 !== p8 || c.kid !== kid || c.iss !== iss) {
    let keyP;
    try {
      keyP = crypto.subtle.importKey("pkcs8", pkcs8FromP8(p8), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    } catch (err) {
      keyP = Promise.reject(err);
    }
    c = { p8, kid, iss, keyP, T: -1, jwtP: null };
    jwtCache.set(slot, c);
  }
  const T = bucket(nowMs);
  if (c.T !== T || !c.jwtP) {
    const entry = c;
    entry.T = T;
    entry.jwtP = signJwt(entry.keyP, kid, iss, T);
    // A bad key fails every caller of this bucket, then is forgotten so a fixed
    // secret (new deployment) or a retry starts clean.
    entry.jwtP.catch(() => {
      if (jwtCache.get(slot) === entry) jwtCache.delete(slot);
    });
  }
  return c.jwtP;
}

async function signJwt(keyP, kid, iss, iat) {
  const head = b64urlEncode(utf8(JSON.stringify({ alg: "ES256", kid })));
  const claims = b64urlEncode(utf8(JSON.stringify({ iss, iat })));
  // Web Crypto's ECDSA output is already the raw 64-byte r||s that JWT wants.
  // Do NOT convert it from DER (the same trap noted in the watcher's push.js).
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await keyP, utf8(`${head}.${claims}`));
  if (sig.byteLength !== 64) throw new Error("ES256 signature must be 64 bytes");
  return `${head}.${claims}.${b64urlEncode(sig)}`;
}

/* ---------------------------------------------------------------- request */

const TOPIC_SUFFIX = { widgets: ".push-type.widgets", controls: ".push-type.controls", liveactivity: ".push-type.liveactivity" };

// Live Activity times the relay will pass on, measured from its own clock.
// A timestamp far in the future would make iOS ignore every later update
// (APNs drops one older than what it already applied), so it is held to a few
// minutes ahead: room for a watcher clock that runs a little fast. The stale
// and dismissal dates are held to what iOS itself honors (8 hours active,
// 4 hours on the Lock Screen after the end). A watcher's own values (now,
// +5 or +20 minutes) are never touched.
export const LA_AHEAD_S = 300;
export const LA_STALE_MAX_S = 8 * 3600;
export const LA_DISMISS_MAX_S = 4 * 3600;

// Everything but the authorization header, for one validated message.
export function apnsRequest(m, bundleId, nowSec) {
  const t = m.type;
  const headers = {
    "apns-push-type": t === "notice" ? "alert" : t,
    "apns-topic": bundleId + (TOPIC_SUFFIX[t] || ""),
    "apns-priority": String(t === "background" ? 5 : t === "notice" ? 10 : m.priority),
    "apns-expiration": String(t === "notice" ? nowSec + 86400 : m.expires),
    "content-type": "application/json",
  };
  if (t === "alert" && m.collapse !== undefined) headers["apns-collapse-id"] = m.collapse;
  if (t === "notice") headers["apns-collapse-id"] = "pingaling-paused";
  return { url: `${APNS_ORIGIN[m.env]}/3/device/${m.token}`, headers, body: JSON.stringify(apnsPayload(m, nowSec)) };
}

// The relay builds every payload itself. Only activity.state and
// activity.attributes pass through (they must match the app's Swift types), so
// an unmodified relay never forwards alert text in the clear.
export function apnsPayload(m, nowSec = Math.floor(Date.now() / 1000)) {
  switch (m.type) {
    case "alert": {
      const a = m.alert;
      const aps = {
        alert: { "title-loc-key": "PUSH_FALLBACK_TITLE", "loc-key": "PUSH_FALLBACK_BODY" },
        "mutable-content": 1,
        "interruption-level": a.level,
      };
      if (a.sound === true && a.level !== "passive") aps.sound = "default";
      return { aps, w: a.w, e: a.e };
    }
    case "background":
      return { aps: { "content-available": 1 }, r: "renew" };
    case "widgets":
    case "controls":
      return { aps: { "content-changed": true } };
    case "liveactivity": {
      const a = m.activity;
      const aps = { timestamp: Math.min(a.timestamp, nowSec + LA_AHEAD_S), event: a.event };
      if (a.event === "start") {
        aps["attributes-type"] = "OutageActivityAttributes";
        aps.attributes = a.attributes;
      }
      aps["content-state"] = a.state;
      if (a.stale !== undefined) aps["stale-date"] = Math.min(a.stale, nowSec + LA_STALE_MAX_S);
      if (a.relevance !== undefined) aps["relevance-score"] = a.relevance;
      if (a.event === "end" && a.dismiss !== undefined) aps["dismissal-date"] = Math.min(a.dismiss, nowSec + LA_DISMISS_MAX_S);
      if (a.event === "start") {
        aps["input-push-token"] = 1;
        // No sound: the Server down notification carries it, never both.
        aps.alert = { title: { "loc-key": "LA_DOWN_TITLE" }, body: { "loc-key": "LA_DOWN_BODY" } };
      }
      return { aps };
    }
    case "notice":
      // No mutable-content: the extension doesn't run; iOS shows the app's own words.
      // No sound: a service notice, sent twice at most.
      return {
        aps: {
          alert: { "title-loc-key": "NOTICE_PAUSED_TITLE", "loc-key": "NOTICE_PAUSED_BODY" },
          "interruption-level": "active",
        },
      };
  }
  throw new Error("unknown type");
}

/* ------------------------------------------------------------------- send */

export const relayFail = (status, reason, retry = false) => ({ ok: false, status, reason, gone: false, retry });

const AUTH_REASONS = new Set(["InvalidProviderToken", "ExpiredProviderToken", "MissingProviderToken", "TooManyProviderTokenUpdates"]);

// A token that doesn't belong to the relay's topic, or a topic its key may
// not use, says the relay's BUNDLE_ID (or its key) is wrong, not that the
// device left: one config slip would otherwise have every watcher drop every
// device. So it is the relay's problem, like a broken key: retry, never gone.
const TOPIC_REASONS = new Set(["DeviceTokenNotForTopic", "TopicDisallowed"]);

// gone only for 410 and 400 BadDeviceToken; never for 403 (the watcher's web
// push rule). retry for 429 TooManyRequests and any 5xx.
export function mapApnsError(status, reason) {
  if (AUTH_REASONS.has(reason)) return relayFail(503, "apns_auth", true);
  if (TOPIC_REASONS.has(reason)) return relayFail(503, "apns_topic", true);
  const gone = status === 410 || (status === 400 && reason === "BadDeviceToken");
  const retry = status === 429 || status >= 500;
  return { ok: false, status, reason: reason || "Unknown", gone, retry };
}

export async function sendToApns(req, jwt, timeoutMs) {
  let res;
  try {
    res = await fetch(req.url, {
      method: "POST",
      headers: { authorization: `bearer ${jwt}`, ...req.headers },
      body: req.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return relayFail(502, "apns_unreachable", true);
  }
  if (res.status === 200) {
    try { await res.body?.cancel(); } catch {}
    return { ok: true, apnsId: res.headers.get("apns-id") || "" };
  }
  let reason = "";
  try {
    const j = await res.json();
    // Echo Apple's reason only when it looks like one of Apple's reason words.
    if (j && typeof j.reason === "string" && /^[A-Za-z0-9_]{1,64}$/.test(j.reason)) reason = j.reason;
  } catch {}
  return mapApnsError(res.status, reason);
}

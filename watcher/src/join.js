// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// One scan to join (1.3.7, the two-admin pass): a code shown on a phone that already has this watcher,
// which pairs a new phone for alerts and starts its One-tap ask, so the phone showing it can approve it right there.
//
// The code is a one-time join token, never the watcher's key: 16 random bytes (22 base64url characters) in the
// pairing link's fragment (`v=2&j=…`), beside the watcher's addresses and certificate pin as the v1 link carries them.
// It lasts 10 minutes and pairs one device: the new phone hands it to POST /api/v1/join/redeem, which pairs it and
// answers the watcher's key, once (the same device again gets the same answer, so a dropped answer can be asked
// again; any other device is refused). A photo of the code is worth nothing after that.
//
// What it does not change: One-tap trusts a new phone's key only once a device the helper already trusts signs a
// `trust` ask for it (Face ID or the passcode on that device, actions.js), after the person compares the code both
// screens show. The join only says which phone showed the code, so that phone can show the ask; the watcher keeps a
// hash of the token, never the token itself.
//
// KV `join:<id>`: {by, at, until, used?: {dev, at}, ask?: {key, fp, name, who?, at}}, id = the first 16 hex of
// SHA-256 over the token. Written when shown (one), when redeemed (one) and when the new phone asks for One-tap (one),
// gone with KV's own expiry 5 minutes after it runs out. Nothing in steady state.

export const JOIN_MS = 10 * 60e3;
export const JOIN_PREFIX = "join:";
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const ID_RE = /^[0-9a-f]{16}$/;
export const tokenOk = (t) => typeof t === "string" && TOKEN_RE.test(t);
export const idOk = (i) => typeof i === "string" && ID_RE.test(i);

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const newToken = () => b64u(crypto.getRandomValues(new Uint8Array(16)));

// The record's id: the token's SHA-256, first 16 hex. What the showing phone follows (GET /api/v1/join/<id>).
export async function joinId(token) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(token))));
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loadJoin(env, id) {
  if (!idOk(id)) return null;
  try {
    const r = await env.STATE.get(JOIN_PREFIX + id, "json");
    return r && typeof r === "object" && Number.isFinite(r.until) ? r : null;
  } catch { return null; }
}

export async function saveJoin(env, id, rec, now = Date.now()) {
  // KV's expiry is from now, at least a minute: the record goes 5 minutes after the code runs out.
  const ttl = Math.max(60, Math.ceil((rec.until - now) / 1000) + 300);
  await env.STATE.put(JOIN_PREFIX + id, JSON.stringify(rec), { expirationTtl: ttl });
}

export const live = (rec, now = Date.now()) => !!rec && now < rec.until;

// The demo's made-up second phone (App Review guideline 2.1, the demo can show the whole join): 6 seconds after the code shows,
// Sam's iPhone joins; 3 seconds later it asks for One-tap with its own made-up key. Approving it runs the demo's
// made-up trust job by the clock (actions.js DEMO_ACT). Nothing is paired: the made-up phone is only in the answer.
export const DEMO_JOIN = {
  device: { id: "de0de0de-0000-4000-8000-00000000005a", label: "iPhone 2", name: "Sam" },
  key: "p256:A+urBzz6lHFtlLPt1zu7C4i8XrKyz9HYC127xiJzXk3R", fp: "5788e49e5703fe56",
  joinedMs: 6e3, askedMs: 9e3,
};
export function demoJoin(rec, now = Date.now()) {
  const t = now - rec.at;
  if (t < DEMO_JOIN.joinedMs) return rec;
  const out = { ...rec, used: { dev: DEMO_JOIN.device.id, at: rec.at + DEMO_JOIN.joinedMs, demo: true } };
  if (t >= DEMO_JOIN.askedMs) out.ask = { key: DEMO_JOIN.key, fp: DEMO_JOIN.fp, name: "iPhone", who: DEMO_JOIN.device.name, at: rec.at + DEMO_JOIN.askedMs };
  return out;
}

// What the showing phone sees (GET /api/v1/join/<id>): `waiting` until a phone uses the code, `joined` once one has
// (with the device as the watcher lists it, and its One-tap ask once it asks), `gone` when the code ran out unused or
// isn't one this watcher made. `device`: the paired device's list entry (deviceList's), when it's still paired.
export function joinView(rec, now, device = null) {
  if (!rec) return { state: "gone" };
  if (!rec.used) return live(rec, now) ? { state: "waiting", until: rec.until } : { state: "gone" };
  return {
    state: "joined", until: rec.until, at: rec.used.at,
    ...(device ? { device } : {}),
    ...(rec.ask ? { ask: { key: rec.ask.key, fp: rec.ask.fp, name: rec.ask.name, ...(rec.ask.who ? { who: rec.ask.who } : {}), at: rec.ask.at } } : {}),
  };
}

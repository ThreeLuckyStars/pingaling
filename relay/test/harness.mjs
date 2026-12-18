// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Shared test harness for the relay (Node 24, no npm). Imported by test/*.test.mjs.
//
// - a fake APNs and a fake DeviceCheck behind a stubbed global fetch; any other
//   host throws, so no test can reach a real service
// - fake Rate Limiting bindings
// - throwaway .p8 keys made on the spot (no real key anywhere)
// - an independent ticket minter and a fake X.509 chain + StoreKit JWS builder
// - a frozen clock (node:test mock timers, Date only)

import { mock } from "node:test";
import { createRelay } from "../src/index.js";

// The code's placeholders (src/index.js DEFAULTS); the real ones are deploy vars.
export const BUNDLE = "com.example.pingaling";
export const TEAM = "TEAMID0000";
export const PRODUCT = "pingaling.alerts";
export const T0 = 1792800000; // 2026-10-24 00:00 UTC, the ticket test vector's `i`

// The ticket's test vector.
export const VECTOR = {
  key: "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8",
  token: "a1".repeat(32),
  s: "Uv5glHQ7_U-b5DIdmK3H4g",
  payload: '{"v":1,"k":"a","s":"Uv5glHQ7_U-b5DIdmK3H4g","e":"p","i":1792800000,"x":1797984000,"r":1}',
  ticket: "pt1.eyJ2IjoxLCJrIjoiYSIsInMiOiJVdjVnbEhRN19VLWI1RElkbUszSDRnIiwiZSI6InAiLCJpIjoxNzkyODAwMDAwLCJ4IjoxNzk3OTg0MDAwLCJyIjoxfQ.-Rx76mP8xeRfFGgj9qAwMqPz8WIo7ARuV7AxP2i4t-I",
};

// The seal's test vector (the relay never opens it; the harness checks the contract holds).
export const SEAL = {
  key: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  plain: '{"v":1,"k":"first","t":"First ping · homelab","b":"pingaling is watching homelab. I\'ll ping you if anything goes down.","th":"setup","cat":"info","rel":0.2,"at":1792800000}',
  e: "oKGio6SlpqeoqaqrnToKD3_6Lp0JR73xYROyrQSOdTLmlXhO2mdU9QuLBWi8EWc9GAI7UjL5aKlrWK_bJTl8ahK5dBkgMmIww1Dsw5TL5BtTzY2Ok8KXd-KroNuvJYvt4q31Wp4cUP2R4yLhr-1Ni2LA9u_2smg3pe-CTVdwBcGpW7UeA-2qzJZv0D6gZcUP8W6idFYt3LEwI_-w5_uBScy1lq7H_ZPHg-VVX-QiLoaPWHgmsjobEhL_61DLAeErmfBiO36f0JZj",
};

// Demo device tokens (made up). iphone = the vector's token.
export const TOK = {
  iphone: "a1".repeat(32),
  ipad: "b2".repeat(32),
  widgets: "c3".repeat(32),
  controls: "d4".repeat(32),
  start: "e5".repeat(32),
  activity: "f6".repeat(32),
};
export const W = "w7Hk2pQa";
export const COLLAPSE = "c1Q2xvTm9kZTpzZXJ2ZXIx";

export const b64u = (b) => Buffer.from(typeof b === "string" ? Buffer.from(b) : b).toString("base64url");
export const fromB64u = (s) => new Uint8Array(Buffer.from(s, "base64url"));
const utf8 = (s) => new TextEncoder().encode(s);

/* ------------------------------------------------------------------- logs */

// The relay's one log line per request is collected here (and checked by the
// log tests) instead of cluttering the test output.
export const logs = [];
console.log = (...a) => logs.push(a.map(String).join(" "));

/* ----------------------------------------------------------------- clock */

export function useClock(sec = T0) {
  mock.timers.enable({ apis: ["Date"], now: sec * 1000 });
}
export function at(sec) {
  mock.timers.setTime(sec * 1000);
}
export const nowSec = () => Math.floor(Date.now() / 1000);

/* ------------------------------------------------------------------ keys */

export async function makeP8() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const b64 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64");
  const pem = "-----BEGIN PRIVATE KEY-----\n" + b64.match(/.{1,64}/g).join("\n") + "\n-----END PRIVATE KEY-----\n";
  return { pem, oneLine: b64, publicKey: kp.publicKey };
}

let keysP = null;
export function testKeys() {
  keysP ||= Promise.all([makeP8(), makeP8()]).then(([apns, dc]) => ({ apns, dc }));
  return keysP;
}

/* ----------------------------------------------------------- rate limits */

export class FakeLimiter {
  constructor(max) {
    this.max = max;
    this.counts = new Map();
    this.calls = [];
  }
  async limit({ key }) {
    this.calls.push(key);
    const n = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, n);
    return { success: n <= this.max };
  }
  reset() {
    this.counts.clear();
    this.calls = [];
  }
}

/* ------------------------------------------------------------------- env */

export async function makeEnv(over = {}) {
  const { apns, dc } = await testKeys();
  return {
    BUNDLE_ID: BUNDLE,
    TEAM_ID: TEAM,
    PRODUCT_ID: PRODUCT,
    ALLOW_UNVERIFIED_SANDBOX: "1", // as deployed during development; sandbox-gate tests turn it off
    APNS_KEY_P8: apns.pem,
    APNS_KEY_ID: "APNSKEY001",
    DEVICECHECK_KEY_P8: dc.pem,
    DEVICECHECK_KEY_ID: "DCKEY00001",
    TICKET_KEY_1: VECTOR.key,
    SEND_LIMIT: new FakeLimiter(30),
    FIRST_LIMIT: new FakeLimiter(3),
    TICKET_LIMIT: new FakeLimiter(20),
    NOTICE_LIMIT: new FakeLimiter(1),
    MINT_LIMIT: new FakeLimiter(10),
    PURCHASE_LIMIT: new FakeLimiter(150),
    ...over,
  };
}

/* --------------------------------------------------------- fake network */

// apns: token → response; devicecheck: one response. A response is
// { status, reason?, apnsId? } | "hang" (never answers; aborts with the signal)
// | "fail" (connection error) | (call) => Response.
export const net = { calls: [], apns: new Map(), apnsDefault: { status: 200 }, devicecheck: { status: 200 } };

export function resetNet() {
  net.calls = [];
  net.apns = new Map();
  net.apnsDefault = { status: 200 };
  net.devicecheck = { status: 200 };
}

let apnsSeq = 0;
function respond(r, call) {
  if (typeof r === "function") return r(call);
  if (r === "fail") return Promise.reject(new TypeError("fetch failed: connection reset"));
  if (r === "hang") {
    return new Promise((_, reject) => {
      call.signal?.addEventListener("abort", () => reject(call.signal.reason));
    });
  }
  if (r.status === 200) {
    return new Response(null, { status: 200, headers: { "apns-id": r.apnsId || `7F3A0000-0000-4000-8000-${String(++apnsSeq).padStart(12, "0")}` } });
  }
  return Response.json(r.reason === undefined ? {} : { reason: r.reason }, { status: r.status });
}

export function installFakeNetwork() {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(typeof input === "string" ? input : input.url);
    const u = new URL(url);
    const call = {
      url,
      host: u.host,
      path: u.pathname, // what HTTP/2 sends as :path
      method: init.method || "GET",
      headers: Object.fromEntries(new Headers(init.headers)),
      body: init.body,
      signal: init.signal,
    };
    net.calls.push(call);
    if (u.host === "api.push.apple.com" || u.host === "api.sandbox.push.apple.com") {
      const token = u.pathname.replace(/^\/3\/device\//, "");
      return respond(net.apns.get(token) || net.apnsDefault, call);
    }
    if (u.host === "api.devicecheck.apple.com") return respond(net.devicecheck, call);
    throw new Error("unexpected network call to " + u.host);
  };
}

export const apnsCalls = () => net.calls.filter((c) => c.host.endsWith("push.apple.com"));
export const dcCalls = () => net.calls.filter((c) => c.host === "api.devicecheck.apple.com");

/* -------------------------------------------------------------- requests */

export const relay = createRelay({ timeoutMs: 200 });

export function post(path, body, headers = {}) {
  return new Request("https://relay.test" + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
export const get = (path, method = "GET") => new Request("https://relay.test" + path, { method });

export async function call(worker, env, request) {
  const res = await worker.fetch(request, env, { waitUntil() {}, passThroughOnException() {} });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { res, status: res.status, body, text };
}

export const send = (env, messages, worker = relay) => call(worker, env, post("/v1/send", { v: 1, messages }));

/* ---------------------------------------------------------------- tickets */

export async function subject(tokenHex) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", Buffer.from(tokenHex, "hex")));
  return b64u(h.slice(0, 16));
}

// Independent of src/ticket.js, so the two cross-check each other.
export async function makeTicket(secret, payloadJson) {
  const p64 = b64u(payloadJson);
  const k = await crypto.subtle.importKey("raw", fromB64u(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, utf8("pt1." + p64)));
  return "pt1." + p64 + "." + b64u(sig);
}

// p: a purchase tag (tickets minted since 2026-12); none by default, like every ticket minted before.
export async function ticketFor(token, { k = "a", e = "p", i = T0, x, r = 1, secret = VECTOR.key, s, p } = {}) {
  const exp = x ?? i + (k === "a" ? 60 * 86400 : 600);
  return makeTicket(secret, JSON.stringify({ v: 1, k, s: s ?? (await subject(token)), e, i, x: exp, r, ...(p !== undefined ? { p } : {}) }));
}

/* ---------------------------------------------------------------- messages */

export function alertMsg(ticket, over = {}) {
  return {
    id: "m1", ticket, token: TOK.iphone, env: "p", type: "alert", priority: 10, expires: nowSec() + 86400,
    collapse: COLLAPSE, alert: { level: "time-sensitive", sound: true, w: W, e: SEAL.e }, ...over,
  };
}
export const simpleMsg = (type, ticket, token, over = {}) => ({
  id: type.slice(0, 16), ticket, token, env: "p", type, priority: type === "background" ? 5 : 10, expires: nowSec() + 3600, ...over,
});
export function activityMsg(ticket, event, over = {}) {
  const t = nowSec();
  const activity = event === "start"
    ? { event, timestamp: t, attributes: { watcher: W }, state: { phase: "down", since: t, checked: t, sealed: SEAL.e.slice(0, 64) }, stale: t + 1200, relevance: 100 }
    : event === "update"
      ? { event, timestamp: t, state: { phase: "down", since: t - 900, checked: t, sealed: SEAL.e.slice(0, 64) }, stale: t + 1200 }
      : { event, timestamp: t, state: { phase: "up", since: t - 1080, until: t, checked: t, sealed: SEAL.e.slice(0, 64) }, dismiss: t + 1200 };
  return { id: "la-" + event, ticket, token: event === "start" ? TOK.start : TOK.activity, env: "p", type: "liveactivity", priority: 10, expires: t + 3600, activity, ...over };
}

/* ------------------------------------------------------------------- JWT */

export function decodeJwt(jwt) {
  const [h, c, s] = jwt.split(".");
  return {
    headerRaw: Buffer.from(h, "base64url").toString(),
    claimsRaw: Buffer.from(c, "base64url").toString(),
    header: JSON.parse(Buffer.from(h, "base64url")),
    claims: JSON.parse(Buffer.from(c, "base64url")),
    sig: fromB64u(s),
    input: `${h}.${c}`,
  };
}
export async function jwtVerifies(jwt, publicKey) {
  const d = decodeJwt(jwt);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, d.sig, utf8(d.input));
}

/* --------------------------------------------- fake X.509 chain + JWS */

export const OIDS = {
  sha256: "1.2.840.10045.4.3.2",
  sha384: "1.2.840.10045.4.3.3",
  inter: "1.2.840.113635.100.6.2.1",
  leaf: "1.2.840.113635.100.6.11.1",
  rsaSha256: "1.2.840.113549.1.1.11",
};

const lenBytes = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]);
export const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([Buffer.from([tag, ...lenBytes(body.length)]), body]);
};
const seq = (...p) => der(0x30, ...p);
const set = (...p) => der(0x31, ...p);
function int(bytes) {
  let b = Buffer.from(bytes);
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return der(0x02, b);
}
function oid(s) {
  const a = s.split(".").map(Number);
  const out = [40 * a[0] + a[1]];
  for (const v of a.slice(2)) {
    const st = [v & 0x7f];
    for (let x = Math.floor(v / 128); x; x = Math.floor(x / 128)) st.unshift((x & 0x7f) | 0x80);
    out.push(...st);
  }
  return der(0x06, Buffer.from(out));
}
function time(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  const rest = p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + "Z";
  const y = d.getUTCFullYear();
  return y < 2050 ? der(0x17, Buffer.from(p(y % 100) + rest)) : der(0x18, Buffer.from(y + rest));
}
const name = (cn) => seq(set(seq(oid("2.5.4.3"), der(0x0c, Buffer.from(cn)))));
const marker = (o) => seq(oid(o), der(0x04, der(0x05)));

export const gen = (curve) => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: curve }, true, ["sign", "verify"]);

export async function makeCert({ cn, issuerCn, publicKey, signer, sigOid = OIDS.sha384, notBefore, notAfter, exts = [], serial = 1 }) {
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", publicKey));
  const algId = seq(oid(sigOid));
  const tbs = seq(
    der(0xa0, int([2])), int([serial]), algId, name(issuerCn),
    seq(time(notBefore), time(notAfter)), name(cn), spki,
    der(0xa3, seq(...exts.map(marker))),
  );
  const hash = sigOid === OIDS.sha256 ? "SHA-256" : "SHA-384";
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash }, signer, tbs));
  const w = raw.length / 2;
  const sig = seq(int(raw.subarray(0, w)), int(raw.subarray(w)));
  return seq(tbs, algId, der(0x03, Buffer.concat([Buffer.from([0]), sig])));
}

const Y = (y) => Date.UTC(y, 0, 1);

// root (P-384, valid to 2055 so its notAfter is a GeneralizedTime) →
// intermediate (P-384 by default) → leaf (P-256). Every part can be broken.
export async function makeChain(o = {}) {
  const rootKeys = await gen("P-384");
  const interKeys = await gen(o.interCurve || "P-384");
  const leafKeys = await gen(o.leafCurve || "P-256");
  const other = await gen("P-384");
  const root = await makeCert({
    cn: "Test Root CA", issuerCn: "Test Root CA", publicKey: rootKeys.publicKey, signer: rootKeys.privateKey,
    notBefore: Y(2014), notAfter: Y(2055),
  });
  const inter = await makeCert({
    cn: "Test Intermediate", issuerCn: "Test Root CA", publicKey: interKeys.publicKey,
    signer: o.interSignedByOther ? other.privateKey : rootKeys.privateKey,
    sigOid: o.interSigOid || OIDS.sha384, notBefore: Y(2020), notAfter: o.interNotAfter ?? Y(2030),
    exts: o.interExts ?? [OIDS.inter], serial: 2,
  });
  const leaf = await makeCert({
    cn: "Test Receipt Signing", issuerCn: "Test Intermediate", publicKey: leafKeys.publicKey,
    signer: o.leafSignedByOther ? other.privateKey : interKeys.privateKey,
    sigOid: o.leafSigOid || (o.interCurve === "P-256" ? OIDS.sha256 : OIDS.sha384),
    notBefore: o.leafNotBefore ?? Y(2024), notAfter: o.leafNotAfter ?? Y(2028),
    exts: o.leafExts ?? [OIDS.leaf], serial: 3,
  });
  return { root, inter, leaf, rootKeys, interKeys, leafKeys };
}

export const txFor = (over = {}) => ({
  transactionId: "2000000123456789",
  originalTransactionId: "2000000123456789",
  bundleId: BUNDLE,
  productId: PRODUCT,
  purchaseDate: Date.UTC(2026, 9, 23, 18, 0),
  originalPurchaseDate: Date.UTC(2026, 9, 23, 18, 0),
  quantity: 1,
  type: "Non-Consumable",
  inAppOwnershipType: "PURCHASED",
  signedDate: Date.UTC(2026, 9, 24),
  environment: "Production",
  transactionReason: "PURCHASE",
  storefront: "USA",
  price: 2990,
  currency: "USD",
  ...over,
});

export async function makeJWS(tx, chain, { alg = "ES256", x5c, signer, header } = {}) {
  const h = b64u(JSON.stringify(header ?? { alg, x5c: x5c ?? [chain.leaf, chain.inter, chain.root].map((b) => Buffer.from(b).toString("base64")) }));
  const p = b64u(JSON.stringify(tx));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer || chain.leafKeys.privateKey, utf8(`${h}.${p}`)));
  return `${h}.${p}.${b64u(sig)}`;
}

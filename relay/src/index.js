// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Pingaling push relay. A Cloudflare Worker with three routes:
//
//   GET  /v1/ping    204, for the cockpit's Connection test and "Didn't get it?"
//   POST /v1/ticket  the app trades a StoreKit JWS (or a DeviceCheck token) for a ticket
//   POST /v1/send    a watcher hands over up to 10 sealed messages; each goes to APNs
//
// It reads the request, checks the ticket, builds the APNs request, sends it,
// returns Apple's answer and forgets. No KV, D1, R2, Durable Object, Queue or
// stored logs. Module-scope values are caches (imported keys, the current JWT).

import { apnsRequest, providerToken, relayFail, sendToApns } from "./apns.js";
import { validateDeviceToken } from "./devicecheck.js";
import { APPLE_ROOT_CA_G3, verifyTransaction } from "./storekit.js";
import { mintKeyNumber, mintTicket, purchaseTag, subjectOf, ticketRule, verifyTicket } from "./ticket.js";

// Placeholders only. The deployed relay takes the app's real bundle ID and
// Apple team ID from its deploy config (wrangler.jsonc "vars"), which also
// keeps them out of the code.
export const DEFAULTS = {
  BUNDLE_ID: "com.example.pingaling",
  TEAM_ID: "TEAMID0000",
  PRODUCT_ID: "pingaling.alerts",
};

export const MAX_BODY = 16 * 1024;
export const MAX_MESSAGES = 10;
const APPLE_TIMEOUT_MS = 8000;
// The whole /v1/send answers inside this, under the watcher's 10 s wait
// (watcher/src/appchan.js RELAY_TIMEOUT_MS), so it never gives up on a batch
// Apple already took and sends it twice.
const SEND_BUDGET_MS = 9000;
const BASE_HEADERS = { "cache-control": "no-store", "x-relay-version": "1" };
const ROOT_TEXT = "pingaling relay. Forwards alerts to Apple and keeps nothing.";

// opts (tests only; the deployed Worker is the default export below):
//   appleRoot  DER of the trusted root (default: Apple Root CA - G3)
//   timeoutMs  how long Apple gets to answer (default 8000)
//   budgetMs   how long a whole /v1/send may take (default 9000)
export function createRelay(opts = {}) {
  const root = opts.appleRoot || APPLE_ROOT_CA_G3;
  const timeoutMs = opts.timeoutMs ?? APPLE_TIMEOUT_MS;
  const budgetMs = opts.budgetMs ?? SEND_BUDGET_MS;

  return {
    async fetch(request, env) {
      const log = { route: "-", status: 0, detail: "", down: new Set() };
      let res;
      try {
        res = await route(request, env || {}, log, { root, timeoutMs, budgetMs });
      } catch {
        res = json(500, { error: "server_error" });
      }
      log.status = res.status;
      // One line per request: route, status, counts by type and outcome. Never a
      // token, ticket, IP, receipt or ciphertext.
      // A rate limit that couldn't be checked is named here (never its key).
      const down = log.down.size ? " limit_down=" + [...log.down].sort().join(",") : "";
      console.log(`relay ${log.route} ${log.status}${log.detail ? " " + log.detail : ""}${down}`);
      return res;
    },
  };
}

export default createRelay();

/* ---------------------------------------------------------------- router */

async function route(request, env, log, opts) {
  const { pathname } = new URL(request.url);
  const method = request.method;
  switch (pathname) {
    case "/":
      log.route = "root";
      if (method !== "GET" && method !== "HEAD") return notAllowed("GET, HEAD");
      return new Response(method === "HEAD" ? null : ROOT_TEXT, {
        status: 200,
        headers: { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" },
      });
    case "/v1/ping":
      log.route = "ping";
      if (method !== "GET" && method !== "HEAD") return notAllowed("GET, HEAD");
      return new Response(null, {
        status: 204,
        headers: { ...BASE_HEADERS, "access-control-allow-origin": "*", "timing-allow-origin": "*" },
      });
    case "/v1/ticket":
      log.route = "ticket";
      if (method !== "POST") return notAllowed("POST");
      return handleTicket(request, env, log, opts);
    case "/v1/send":
      log.route = "send";
      if (method !== "POST") return notAllowed("POST");
      return handleSend(request, env, log, opts);
    default:
      return json(404, { error: "not_found" });
  }
}

function json(status, obj, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8", ...extra },
  });
}

const notAllowed = (allow) => json(405, { error: "method_not_allowed" }, { allow });

const config = (env) => ({
  bundleId: env.BUNDLE_ID || DEFAULTS.BUNDLE_ID,
  teamId: env.TEAM_ID || DEFAULTS.TEAM_ID,
  productId: env.PRODUCT_ID || DEFAULTS.PRODUCT_ID,
});

/* ------------------------------------------------------------ body limit */

// Refuses a body over 16 KB before reading it (Content-Length), and stops
// reading a body without one as soon as it passes 16 KB.
// → { value } | { error: 413 } | { error: 400 }
async function readJson(request) {
  const cl = request.headers.get("content-length");
  if (cl !== null && Number(cl) > MAX_BODY) return { error: 413 };
  const chunks = [];
  let n = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_BODY) {
        try { await reader.cancel(); } catch {}
        return { error: 413 };
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(n);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.byteLength;
  }
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { error: 400 };
  }
}

/* ---------------------------------------------------------------- shapes */

const isObj = (o) => o !== null && typeof o === "object" && !Array.isArray(o);
const isUnix = (n) => Number.isSafeInteger(n) && n >= 0;
const jsonBytes = (o) => new TextEncoder().encode(JSON.stringify(o)).length;
const validId = (id) => typeof id === "string" && id.length >= 1 && id.length <= 16;
// Lowercase hex, 64-200 characters, whole bytes.
export const validToken = (t) => typeof t === "string" && t.length >= 64 && t.length <= 200 && t.length % 2 === 0 && /^[0-9a-f]+$/.test(t);
const validEnv = (e) => e === "p" || e === "s";

const TYPES = new Set(["alert", "background", "widgets", "controls", "liveactivity", "notice"]);
const PRIORITIES = { alert: [10, 5], background: [5], widgets: [10, 5], controls: [10, 5], liveactivity: [10, 5], notice: [10] };
const LEVELS = new Set(["time-sensitive", "active", "passive"]);
const EVENTS = new Set(["start", "update", "end"]);
const COLLAPSE_RE = /^[\x21-\x7e]{1,64}$/; // ASCII, so at most 64 bytes; opaque (the watcher makes "c1…")
const W_RE = /^[A-Za-z0-9]{8}$/;
const E_RE = /^[A-Za-z0-9_-]{1,3400}$/;
const WEEK = 7 * 86400;

// The field rules of a /v1/send message. true = well formed. Unknown extra fields are
// ignored; a documented field in the wrong place (collapse on a widget push,
// attributes on an update) breaks the rules.
export function validMessage(m, nowSec) {
  if (!isObj(m) || !validId(m.id) || typeof m.ticket !== "string" || !validToken(m.token) || !validEnv(m.env) || !TYPES.has(m.type)) return false;
  const t = m.type;
  const fixed = t === "background" || t === "notice"; // priority and (for notice) expiry are the relay's
  if (m.priority === undefined ? !fixed : !PRIORITIES[t].includes(m.priority)) return false;
  if (m.expires === undefined ? t !== "notice" : !isUnix(m.expires) || m.expires > nowSec + WEEK) return false;
  if (m.collapse !== undefined && (t !== "alert" || typeof m.collapse !== "string" || !COLLAPSE_RE.test(m.collapse))) return false;
  if (t !== "alert" && m.alert !== undefined) return false;
  if (t !== "liveactivity" && m.activity !== undefined) return false;
  if (t === "alert") {
    const a = m.alert;
    if (!isObj(a) || !LEVELS.has(a.level) || typeof a.sound !== "boolean" ||
      typeof a.w !== "string" || !W_RE.test(a.w) || typeof a.e !== "string" || !E_RE.test(a.e)) return false;
  }
  if (t === "liveactivity") {
    const a = m.activity;
    if (!isObj(a) || !EVENTS.has(a.event) || !isUnix(a.timestamp)) return false;
    if (a.event === "start" ? !isObj(a.attributes) || jsonBytes(a.attributes) > 512 : a.attributes !== undefined) return false;
    if (!isObj(a.state) || jsonBytes(a.state) > 2000) return false;
    if (a.stale !== undefined && !isUnix(a.stale)) return false;
    if (a.dismiss !== undefined && (a.event !== "end" || !isUnix(a.dismiss))) return false;
    if (a.relevance !== undefined && !(typeof a.relevance === "number" && a.relevance >= 0 && a.relevance <= 100)) return false;
  }
  return true;
}

/* ----------------------------------------------------------- rate limits */

// Workers Rate Limiting binding: counters Cloudflare keeps per location, not
// storage the relay owns. A missing or failing binding fails closed: the
// message comes back 429 rate_limited with retry (a watcher holds it and tries
// again, the app asks again later) and the request's log line names the
// binding. A config slip then shows at once instead of quietly lifting every
// limit.
async function allowed(env, name, key, log) {
  const binding = env[name];
  try {
    if (!binding || typeof binding.limit !== "function") throw new Error("no binding");
    const r = await binding.limit({ key });
    if (r && typeof r.success === "boolean") return r.success;
    throw new Error("unexpected answer");
  } catch {
    log.down.add(name);
    return false;
  }
}

// Keys carry the environment, so a sandbox ticket never spends a production
// device's budget. Widget, control and Live Activity tokens aren't the
// ticket's own device, so they also get a budget of their own as a
// destination: holding many tickets doesn't buy more pushes to one token.
// An alerts ticket that names its purchase (p) also counts against that
// purchase: however many tickets one purchase mints, together they send no
// more than PURCHASE_LIMIT a minute.
const UNBOUND = new Set(["widgets", "controls", "liveactivity"]);

async function messageAllowed(env, p, m, log) {
  const dev = p.e + ":" + p.s;
  if (p.k === "f" && !(await allowed(env, "FIRST_LIMIT", "f:" + dev, log))) return false;
  if (m.type === "notice" && !(await allowed(env, "NOTICE_LIMIT", "n:" + dev, log))) return false;
  if (!(await allowed(env, "SEND_LIMIT", dev, log))) return false; // every message counts once against its device
  if (p.p !== undefined && !(await allowed(env, "PURCHASE_LIMIT", "p:" + p.p, log))) return false;
  return !UNBOUND.has(m.type) || allowed(env, "SEND_LIMIT", "d:" + m.env + ":" + (await subjectOf(m.token)), log);
}

// IPv4 as is; IPv6 by its /64, the block one connection usually has to itself.
export function ipKey(ip) {
  if (typeof ip !== "string" || ip === "") return "unknown";
  const v4 = ip.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/); // also an IPv4-mapped ::ffff:a.b.c.d
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const halves = ip.toLowerCase().split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

// A Worker invocation keeps at most 6 connections open; a seventh fetch waits
// in the runtime's queue with its timeout already running. So messages go to
// Apple 6 at a time, answers kept in request order.
const APPLE_PARALLEL = 6;

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// Proof-free sandbox paths (a first ticket for an "s" token, an Xcode-signed
// receipt) exist only for testing development builds against a relay of your
// own. Off unless the var is "1", and it stays off on the live relay: with it
// on, anyone can mint sandbox tickets with no proof at all. TestFlight, App
// Review and the App Store use production tokens and never need it.
const unverifiedSandbox = (env) => env.ALLOW_UNVERIFIED_SANDBOX === "1";

/* ------------------------------------------------------------ /v1/send */

async function handleSend(request, env, log, { timeoutMs, budgetMs }) {
  const body = await readJson(request);
  if (body.error === 413) return json(413, { error: "too_large" });
  if (body.error) return json(400, { error: "bad_request" });
  const req = body.value;
  if (!isObj(req) || req.v !== 1 || !Array.isArray(req.messages) || req.messages.length === 0 || req.messages.length > MAX_MESSAGES) {
    return json(400, { error: "bad_request" });
  }
  const cfg = config(env);
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  // Up to 10 per request, 6 at a time (mapLimit), all inside the send budget:
  // a message that can't start in time comes back unsent with retry, before
  // it spends any rate limit. Cheap rejection order per message: field rules,
  // ticket HMAC, ticket rules, budget, rate limits, then Apple.
  const deadline = nowMs + budgetMs;
  const late = (id) => ({ id, ...relayFail(502, "apns_unreachable", true) });
  const results = await mapLimit(req.messages, APPLE_PARALLEL, async (m) => {
    const id = isObj(m) && validId(m.id) ? m.id : null;
    if (!validMessage(m, nowSec)) return { id, ...relayFail(400, "bad_message") };
    const p = await verifyTicket(env, m.ticket);
    if (!p) return { id, ...relayFail(401, "ticket_invalid") };
    const rule = await ticketRule(p, m, nowSec);
    if (rule) return { id, ...relayFail(rule.status, rule.reason) };
    if (Date.now() >= deadline) return late(id);
    if (!(await messageAllowed(env, p, m, log))) return { id, ...relayFail(429, "rate_limited", true) };
    let jwt;
    try {
      jwt = await providerToken("apns", { p8: env.APNS_KEY_P8, kid: env.APNS_KEY_ID, iss: cfg.teamId }, nowMs);
    } catch {
      return { id, ...relayFail(503, "apns_auth", true) }; // the relay's key is missing or broken
    }
    const left = Math.min(timeoutMs, deadline - Date.now());
    if (left <= 0) return late(id);
    return { id, ...(await sendToApns(apnsRequest(m, cfg.bundleId, nowSec), jwt, left)) };
  });

  const counts = new Map();
  results.forEach((r, i) => {
    const m = req.messages[i];
    const k = `${isObj(m) && TYPES.has(m.type) ? m.type : "bad"}:${r.ok ? "ok" : r.status}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  });
  log.detail = `n=${results.length} ` + [...counts].map(([k, n]) => `${k}=${n}`).join(" ");
  return json(200, { results });
}

/* ---------------------------------------------------------- /v1/ticket */

const DC_RE = /^[A-Za-z0-9+/]{1,12000}={0,2}$/;

async function handleTicket(request, env, log, { root, timeoutMs }) {
  const body = await readJson(request);
  if (body.error === 413) return json(413, { error: "too_large" });
  if (body.error) return json(400, { error: "bad_request" });
  const b = body.value;
  if (!isObj(b) || b.v !== 1 || !validToken(b.token) || !validEnv(b.env)) return json(400, { error: "bad_request" });
  if (b.kind === "alerts") {
    if (typeof b.jws !== "string" || b.jws.length === 0) return json(400, { error: "bad_request" });
  } else if (b.kind === "first") {
    // dc is omitted for sandbox tokens (no DeviceCheck in the Simulator).
    if (b.env === "p" && !(typeof b.dc === "string" && DC_RE.test(b.dc))) return json(400, { error: "bad_request" });
  } else {
    return json(400, { error: "bad_request" });
  }
  log.detail = b.kind;

  if (!(await allowed(env, "TICKET_LIMIT", ipKey(request.headers.get("cf-connecting-ip")), log))) {
    return json(429, { error: "rate_limited" });
  }
  if (!mintKeyNumber(env)) return json(500, { error: "server_error" }); // no TICKET_KEY_r set

  const cfg = config(env);
  const nowMs = Date.now();
  let p;
  if (b.kind === "alerts") {
    const v = await verifyTransaction(b.jws, {
      tokenEnv: b.env, bundleId: cfg.bundleId, productId: cfg.productId, root, allowXcode: unverifiedSandbox(env),
    });
    if (!v.ok) return v.error === "not_purchased" ? json(402, { error: "not_purchased" }) : json(401, { error: "bad_receipt" });
    // One signed purchase can be replayed, so mints are capped per purchase
    // (MINT_LIMIT), and the ticket names the purchase for the send limits.
    const otx = purchaseId(v.tx);
    if (!otx) return json(401, { error: "bad_receipt" });
    p = await purchaseTag(env, v.tx.environment, otx);
    if (!(await allowed(env, "MINT_LIMIT", "m:" + p, log))) return json(429, { error: "rate_limited" });
  } else if (b.env === "p") {
    const d = await validateDeviceToken(env, cfg.teamId, b.dc, nowMs, timeoutMs);
    if (!d.ok) return d.error === "apple_unreachable" ? json(502, { error: "apple_unreachable" }) : json(403, { error: "device_check_failed" });
  } else if (!unverifiedSandbox(env)) {
    return json(403, { error: "device_check_failed" }); // a sandbox first ticket has nothing to check
  }

  const { ticket, exp } = await mintTicket(env, {
    k: b.kind === "alerts" ? "a" : "f",
    s: await subjectOf(b.token),
    e: b.env,
    i: Math.floor(nowMs / 1000),
    p,
  });
  return json(200, { ticket, exp });
}

// The purchase a transaction belongs to: originalTransactionId, the same for
// every restore and every device of that purchase (transactionId only if a
// receipt somehow lacks it). A string of digits in Apple's receipts.
function purchaseId(tx) {
  const id = tx.originalTransactionId ?? tx.transactionId;
  const s = typeof id === "string" ? id : Number.isSafeInteger(id) ? String(id) : "";
  return /^[0-9A-Za-z_-]{1,64}$/.test(s) ? s : "";
}

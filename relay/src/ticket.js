// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The ticket: "this phone bought Alerts, as of the last renewal".
//
//   pt1.<base64url(payload JSON)>.<base64url(HMAC-SHA256(TICKET_KEY_r, "pt1." + base64url(payload JSON)))>
//
// payload keys, in exactly this order: v, k, s, e, i, x, r, then p on an
// alerts ticket minted since 2026-12 (the purchase it came from, below).
// Nothing is stored: a ticket carries everything needed to check it.

import { b64urlDecode, b64urlEncode, fromUtf8, hexDecode, utf8 } from "./b64.js";

export const PAID_LIFETIME = 60 * 86400; // k "a": 60 days
export const FIRST_LIFETIME = 600; // k "f": 10 minutes
export const GRACE = 30 * 86400; // background and notice only

const S_RE = /^[A-Za-z0-9_-]{22}$/;
const P_RE = /^[A-Za-z0-9_-]{16}$/;
const MAX_TICKET = 512;

// One imported HMAC key per secret value (module scope, a cache, never storage).
const keyCache = new Map();

function hmacKey(secret) {
  let p = keyCache.get(secret);
  if (!p) {
    if (keyCache.size > 8) keyCache.clear();
    p = crypto.subtle.importKey("raw", b64urlDecode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keyCache.set(secret, p);
  }
  return p;
}

// TICKET_KEY_r as configured, or null. A key shorter than 32 bytes counts as not configured.
function secretFor(env, r) {
  if (!Number.isSafeInteger(r) || r < 1 || r > 99) return null;
  const raw = env["TICKET_KEY_" + r];
  if (typeof raw !== "string") return null;
  const secret = raw.trim().replace(/=+$/, "");
  try {
    if (b64urlDecode(secret).length < 32) return null;
  } catch {
    return null;
  }
  return secret;
}

// New tickets are signed with the highest-numbered configured key (rotation).
export function mintKeyNumber(env) {
  let best = 0;
  for (const name of Object.keys(env)) {
    const m = /^TICKET_KEY_([1-9][0-9]?)$/.exec(name);
    if (m && Number(m[1]) > best && secretFor(env, Number(m[1]))) best = Number(m[1]);
  }
  return best;
}

// s: base64url of the first 16 bytes of SHA-256 over the raw (hex-decoded) device token.
export async function subjectOf(tokenHex) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", hexDecode(tokenHex)));
  return b64urlEncode(h.slice(0, 16));
}

// p: which purchase an alerts ticket came from, as an opaque tag. The first 12
// bytes of HMAC-SHA256(TICKET_KEY_r, "purchase:" + environment + ":" +
// originalTransactionId), base64url, so a watcher reading the payload learns
// nothing about the purchase. Every ticket minted from one purchase carries
// the same tag, and the relay's per-purchase limits (index.js) count by it:
// replaying one signed purchase to mint tickets for many tokens buys no more
// pushes than the purchase already had.
export async function purchaseTag(env, environment, originalTransactionId) {
  const r = mintKeyNumber(env);
  if (!r) throw new Error("no ticket key configured");
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secretFor(env, r)), utf8(`purchase:${environment}:${originalTransactionId}`));
  return b64urlEncode(new Uint8Array(mac).slice(0, 12));
}

export async function mintTicket(env, { k, s, e, i, p }) {
  const r = mintKeyNumber(env);
  if (!r) throw new Error("no ticket key configured");
  const x = i + (k === "a" ? PAID_LIFETIME : FIRST_LIFETIME);
  const body = "pt1." + b64urlEncode(utf8(JSON.stringify({ v: 1, k, s, e, i, x, r, ...(p !== undefined ? { p } : {}) })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secretFor(env, r)), utf8(body));
  return { ticket: body + "." + b64urlEncode(sig), exp: x };
}

// Checking a message's ticket, step 1: format, known r, HMAC (constant time).
// Returns the payload, or null for anything that is not a genuine ticket (ticket_invalid).
export async function verifyTicket(env, ticket) {
  if (typeof ticket !== "string" || ticket.length > MAX_TICKET) return null;
  const parts = ticket.split(".");
  if (parts.length !== 3 || parts[0] !== "pt1") return null;
  let p, sig;
  try {
    p = JSON.parse(fromUtf8(b64urlDecode(parts[1])));
    sig = b64urlDecode(parts[2]);
  } catch {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  const secret = secretFor(env, p.r);
  if (!secret || sig.length !== 32) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sig, utf8("pt1." + parts[1]));
  if (!ok) return null;
  // A genuine ticket always has this shape; anything else is a minting bug, still invalid.
  if (p.v !== 1 || (p.k !== "a" && p.k !== "f") || typeof p.s !== "string" || !S_RE.test(p.s) ||
    (p.e !== "p" && p.e !== "s") || !Number.isSafeInteger(p.i) || !Number.isSafeInteger(p.x)) return null;
  // p is optional (tickets minted before it existed have none) and only ever on an alerts ticket.
  if (p.p !== undefined && (p.k !== "a" || typeof p.p !== "string" || !P_RE.test(p.p))) return null;
  return p;
}

// Steps 2 and 3: environment, then the rules by message type. null = accepted.
//
// | type                            | kind   | token hash = s | accepted after x |
// | alert                           | a or f | yes            | no               |
// | background, notice              | a      | yes            | up to 30 days    |
// | widgets, controls, liveactivity | a      | no             | no               |
export async function ticketRule(p, m, nowSec) {
  if (p.e !== m.env) return { status: 403, reason: "ticket_mismatch" };
  if (p.k === "f" && m.type !== "alert") return { status: 403, reason: "ticket_kind" };
  const bound = m.type === "alert" || m.type === "background" || m.type === "notice";
  if (bound && (await subjectOf(m.token)) !== p.s) return { status: 403, reason: "ticket_mismatch" };
  const grace = m.type === "background" || m.type === "notice" ? GRACE : 0;
  if (nowSec > p.x + grace) return { status: 401, reason: "ticket_expired" };
  return null;
}

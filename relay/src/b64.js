// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// base64url helpers, the same as the watcher's own (watcher/src/seal.js), plus
// the few byte helpers the relay needs. Web Crypto and atob/btoa only; no npm.

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export const utf8 = (s) => enc.encode(s);
export const fromUtf8 = (bytes) => dec.decode(bytes);

export function b64urlEncode(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Strict: only the base64url alphabet, no padding. Throws on anything else.
export function b64urlDecode(str) {
  if (typeof str !== "string" || /[^A-Za-z0-9_-]/.test(str)) throw new Error("not base64url");
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  return binToBytes(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
}

// Standard base64 (x5c certificates, DeviceCheck tokens, .p8 bodies). Throws on bad input.
export function b64Decode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(str)) throw new Error("not base64");
  return binToBytes(atob(str));
}

function binToBytes(bin) {
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hexDecode(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

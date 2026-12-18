// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// End-to-end sealing of alert text. Each app device makes its own
// 32-byte key and hands it to this watcher once, in its registration; the
// relay never sees it. AES-256-GCM, a fresh 12-byte nonce per message, AAD
// the 11 bytes "pingaling/1". Wire form: base64url (no padding) of
// nonce || ciphertext || tag, which is CryptoKit's SealedBox.combined.
// Web Crypto only, so the same code runs on Cloudflare and in Node 24.

const AAD = new TextEncoder().encode("pingaling/1");

export function b64urlEncode(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Strict: the base64url alphabet only. Throws on anything else.
export function b64urlDecode(str) {
  if (typeof str !== "string" || /[^A-Za-z0-9_-]/.test(str)) throw new Error("not base64url");
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// A device's alert key: exactly 32 bytes of base64url.
export function validAlertKey(k) {
  try { return b64urlDecode(k).length === 32; } catch { return false; }
}

const keyCache = new Map();
function aesKey(keyB64u) {
  let p = keyCache.get(keyB64u);
  if (!p) {
    if (keyCache.size > 32) keyCache.clear();
    p = crypto.subtle.importKey("raw", b64urlDecode(keyB64u), "AES-GCM", false, ["encrypt", "decrypt"]);
    keyCache.set(keyB64u, p);
  }
  return p;
}

// `iv` is for the test vector only; every real call gets a random one.
export async function seal(keyB64u, obj, iv = crypto.getRandomValues(new Uint8Array(12))) {
  const plain = typeof obj === "string" ? obj : JSON.stringify(obj);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, await aesKey(keyB64u),
    new TextEncoder().encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64urlEncode(out);   // Web Crypto returns ciphertext || tag
}

// The phone's side (as the app opens it), for tests: the plain text back.
export async function open(keyB64u, e) {
  const raw = b64urlDecode(e);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: AAD }, await aesKey(keyB64u), raw.slice(12));
  return new TextDecoder().decode(pt);
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// StoreKit 2 JWS verification, offline, with no outside library:
// a tiny DER reader, the x5c chain up to Apple Root CA - G3, and the ES256
// signature over header.payload, all with Web Crypto.

import { b64Decode, b64urlDecode, bytesEqual, fromUtf8, utf8 } from "./b64.js";

// Apple Root CA - G3, DER, from https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
// SHA-256 63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179
// (the test suite checks this fingerprint; it also matches macOS's own system root store).
const APPLE_ROOT_CA_G3_B64 =
  "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9v" +
  "dCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UE" +
  "CgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2" +
  "WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmlj" +
  "YXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqG" +
  "SM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxE" +
  "tX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNC" +
  "MEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0P" +
  "AQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3m" +
  "eoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkL" +
  "F1vLUagM6BgD56KyKA==";
export const APPLE_ROOT_CA_G3 = b64Decode(APPLE_ROOT_CA_G3_B64);

export const OID = {
  ecPublicKey: "1.2.840.10045.2.1",
  p256: "1.2.840.10045.3.1.7",
  p384: "1.3.132.0.34",
  ecdsaSha256: "1.2.840.10045.4.3.2",
  ecdsaSha384: "1.2.840.10045.4.3.3",
  appleIntermediate: "1.2.840.113635.100.6.2.1", // Apple WWDR intermediate marker
  appleReceiptLeaf: "1.2.840.113635.100.6.11.1", // App Store receipt signing marker
};
const CURVE = { [OID.p256]: { name: "P-256", width: 32 }, [OID.p384]: { name: "P-384", width: 48 } };
const HASH = { [OID.ecdsaSha256]: "SHA-256", [OID.ecdsaSha384]: "SHA-384" };

/* ------------------------------------------------------------ DER reader */

class DerError extends Error {}

// One TLV at off: { tag, off, start, end } (value bytes are start..end).
export function tlv(b, off, end = b.length) {
  if (off + 2 > end) throw new DerError("short");
  const tag = b[off];
  if ((tag & 0x1f) === 0x1f) throw new DerError("long tag");
  let len = b[off + 1];
  let p = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 3 || p + n > end) throw new DerError("length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p++];
  }
  if (p + len > end) throw new DerError("overrun");
  return { tag, off, start: p, end: p + len };
}

export function children(b, node) {
  const out = [];
  for (let p = node.start; p < node.end; ) {
    const c = tlv(b, p, node.end);
    out.push(c);
    p = c.end;
  }
  return out;
}

function expect(node, tag) {
  if (!node || node.tag !== tag) throw new DerError("tag");
  return node;
}

export function readOid(b, node) {
  expect(node, 0x06);
  const arcs = [];
  let v = 0;
  for (let i = node.start; i < node.end; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) {
      if (arcs.length === 0) arcs.push(v < 80 ? Math.floor(v / 40) : 2, v < 80 ? v % 40 : v - 80);
      else arcs.push(v);
      v = 0;
    }
  }
  if (node.end === node.start || b[node.end - 1] & 0x80) throw new DerError("oid");
  return arcs.join(".");
}

// UTCTime (YYMMDDHHMMSSZ) or GeneralizedTime (YYYYMMDDHHMMSSZ) → Unix ms.
export function readTime(b, node) {
  const s = fromUtf8(b.subarray(node.start, node.end));
  let m;
  if (node.tag === 0x17 && (m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s))) {
    const yy = Number(m[1]);
    return Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, m[2] - 1, m[3], m[4], m[5], m[6]);
  }
  if (node.tag === 0x18 && (m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s))) {
    return Date.UTC(Number(m[1]), m[2] - 1, m[3], m[4], m[5], m[6]);
  }
  throw new DerError("time");
}

// The parts of an X.509 certificate this check needs.
export function parseCert(der) {
  const cert = expect(tlv(der, 0), 0x30);
  if (cert.end !== der.length) throw new DerError("trailing");
  const [tbs, sigAlg, sigVal, extra] = children(der, cert);
  if (extra) throw new DerError("cert");
  expect(tbs, 0x30);
  expect(sigAlg, 0x30);
  expect(sigVal, 0x03);
  const f = children(der, tbs);
  let i = f[0] && f[0].tag === 0xa0 ? 1 : 0; // [0] version
  expect(f[i++], 0x02); // serialNumber
  const innerAlg = readOid(der, children(der, expect(f[i++], 0x30))[0]);
  expect(f[i++], 0x30); // issuer
  const [nb, na] = children(der, expect(f[i++], 0x30));
  expect(f[i++], 0x30); // subject
  const spki = expect(f[i++], 0x30);
  const extOids = new Set();
  for (; i < f.length; i++) {
    if (f[i].tag !== 0xa3) continue; // [1]/[2] unique IDs are skipped
    for (const ext of children(der, expect(children(der, f[i])[0], 0x30))) {
      extOids.add(readOid(der, children(der, expect(ext, 0x30))[0]));
    }
  }
  const [keyAlg] = children(der, spki);
  const [keyOid, curveOid] = children(der, expect(keyAlg, 0x30));
  const sigOid = readOid(der, children(der, sigAlg)[0]);
  if (sigOid !== innerAlg) throw new DerError("alg mismatch");
  if (der[sigVal.start] !== 0) throw new DerError("bitstring");
  return {
    tbs: der.subarray(tbs.off, tbs.end),
    sigOid,
    sig: der.subarray(sigVal.start + 1, sigVal.end),
    spki: der.subarray(spki.off, spki.end),
    keyOid: readOid(der, keyOid),
    curveOid: curveOid && curveOid.tag === 0x06 ? readOid(der, curveOid) : "",
    notBefore: readTime(der, nb),
    notAfter: readTime(der, na),
    extOids,
  };
}

// X.509 signatures are DER SEQUENCE { r, s }; Web Crypto wants raw fixed-width
// r||s (the opposite of the JWT rule in apns.js).
export function derSigToRaw(sig, width) {
  const seq = expect(tlv(sig, 0), 0x30);
  if (seq.end !== sig.length) throw new DerError("sig");
  const ints = children(sig, seq);
  if (ints.length !== 2) throw new DerError("sig");
  const out = new Uint8Array(width * 2);
  ints.forEach((n, k) => {
    expect(n, 0x02);
    let v = sig.subarray(n.start, n.end);
    while (v.length > 1 && v[0] === 0) v = v.subarray(1);
    if (v.length > width) throw new DerError("int");
    out.set(v, k * width + (width - v.length));
  });
  return out;
}

/* ---------------------------------------------------------- verification */

function importCertKey(c) {
  const curve = CURVE[c.curveOid];
  if (c.keyOid !== OID.ecPublicKey || !curve) throw new DerError("key");
  return crypto.subtle.importKey("spki", c.spki, { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
}

// child signed by issuer: hash from the child's signature OID, curve (and so
// r||s width) from the issuer's key.
async function signedBy(child, issuer) {
  const hash = HASH[child.sigOid];
  const curve = CURVE[issuer.curveOid];
  if (!hash || !curve) return false;
  const key = await importCertKey(issuer);
  return crypto.subtle.verify({ name: "ECDSA", hash }, key, derSigToRaw(child.sig, curve.width), child.tbs);
}

const ENVIRONMENTS = new Set(["Production", "Sandbox"]);
const OWNERSHIP = new Set(["PURCHASED", "FAMILY_SHARED"]);
const BAD = { ok: false, error: "bad_receipt" };
const NOT = { ok: false, error: "not_purchased" };

// { ok: true, tx } | { ok: false, error: "bad_receipt" (401) | "not_purchased" (402) }
// tokenEnv is the APNs environment of the token asking ("p" or "s");
// allowXcode is the relay's ALLOW_UNVERIFIED_SANDBOX (development builds only).
export async function verifyTransaction(jws, { tokenEnv, bundleId, productId, root = APPLE_ROOT_CA_G3, allowXcode = false }) {
  // 1. Three parts; header alg ES256.
  if (typeof jws !== "string") return BAD;
  const parts = jws.split(".");
  if (parts.length !== 3) return BAD;
  let header, tx;
  try {
    header = JSON.parse(fromUtf8(b64urlDecode(parts[0])));
    tx = JSON.parse(fromUtf8(b64urlDecode(parts[1])));
  } catch {
    return BAD;
  }
  if (!header || typeof header !== "object" || header.alg !== "ES256") return BAD;
  if (!tx || typeof tx !== "object" || Array.isArray(tx)) return BAD;

  // 9. Xcode's StoreKit testing signs with a local certificate: accepted only
  // for a sandbox token while allowXcode is on, with steps 2-7 skipped.
  if (tx.environment === "Xcode") {
    if (tokenEnv !== "s" || !allowXcode) return BAD;
  } else {
    if (!ENVIRONMENTS.has(tx.environment)) return BAD;
    if (!(await chainAndSignatureOk(header, parts, tx, root))) return BAD;
  }

  // 8. What was bought.
  if (tx.bundleId !== bundleId || tx.productId !== productId || tx.type !== "Non-Consumable" ||
    tx.revocationDate != null || !OWNERSHIP.has(tx.inAppOwnershipType)) return NOT;
  return { ok: true, tx };
}

// Steps 1 (x5c) to 7. Any parse failure is simply "not verified".
async function chainAndSignatureOk(header, parts, tx, root) {
  try {
    const x5c = header.x5c;
    if (!Array.isArray(x5c) || x5c.length !== 3 || !x5c.every((s) => typeof s === "string")) return false;
    const ders = x5c.map((s) => b64Decode(s));
    // 3. The root must be Apple Root CA - G3, byte for byte.
    if (!bytesEqual(ders[2], root)) return false;
    // 2. Parse.
    const [leaf, inter, top] = ders.map(parseCert);
    // 4. Apple's marker extensions.
    if (!inter.extOids.has(OID.appleIntermediate) || !leaf.extOids.has(OID.appleReceiptLeaf)) return false;
    // 6. Each validity covers the transaction's signedDate (what Apple's libraries check offline).
    const t = tx.signedDate;
    if (!Number.isFinite(t)) return false;
    for (const c of [leaf, inter, top]) if (t < c.notBefore || t > c.notAfter) return false;
    // 5. intermediate by root, leaf by intermediate.
    if (!(await signedBy(inter, top))) return false;
    if (!(await signedBy(leaf, inter))) return false;
    // 7. The JWS itself: ES256 (P-256, SHA-256), raw r||s, over "header.payload".
    if (leaf.curveOid !== OID.p256) return false;
    const sig = b64urlDecode(parts[2]);
    if (sig.length !== 64) return false;
    const key = await importCertKey(leaf);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, utf8(`${parts[0]}.${parts[1]}`));
  } catch {
    return false;
  }
}

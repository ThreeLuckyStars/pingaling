// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The watcher's own certificate: a P-256 key made
// once, and a self-signed X.509 v3 certificate built here in DER by hand (no
// openssl in the image). The app trusts it by its public key alone: the
// SHA-256 of its SubjectPublicKeyInfo, base64url, the pairing link's `c`.
// A new address gets a new certificate with the SAME key, so the
// pin never changes.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";

const len = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255]);
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([Buffer.from([tag, ...len(body.length)]), body]);
};
const seq = (...p) => tlv(0x30, ...p);
const set = (...p) => tlv(0x31, ...p);
const explicit = (n, ...p) => tlv(0xa0 + n, ...p);
const octets = (...p) => tlv(0x04, ...p);
const bitString = (buf) => tlv(0x03, [0], buf);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, "utf8"));
const TRUE = Buffer.from([0x01, 0x01, 0xff]);

function oid(dotted) {
  const a = dotted.split(".").map(Number);
  const out = [40 * a[0] + a[1]];
  for (const n of a.slice(2)) {
    const b = [n & 0x7f];
    for (let v = n >>> 7; v; v >>>= 7) b.unshift((v & 0x7f) | 0x80);
    out.push(...b);
  }
  return tlv(0x06, out);
}

function int(bytes) {
  let b = Buffer.from(bytes);
  let i = 0;
  while (i < b.length - 1 && b[i] === 0 && !(b[i + 1] & 0x80)) i++;
  b = b.subarray(i);
  return tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
}

// UTCTime through 2049, GeneralizedTime after (RFC 5280 §4.1.2.5).
function time(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(String(y).slice(2) + rest)) : tlv(0x18, Buffer.from(String(y) + rest));
}

export function ipBytes(addr) {
  if (net.isIPv4(addr)) return Buffer.from(addr.split(".").map(Number));
  if (!net.isIPv6(addr)) throw new Error(`not an IP address: ${addr}`);
  const [head, tail = ""] = addr.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const groups = addr.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2));
  return out;
}

const ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const NAME = seq(set(seq(oid("2.5.4.3"), utf8("Pingaling watcher"))));
export const DNS_NAME = "pingaling.local";
const DAY = 864e5;

export const newKey = () => crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;

export const spkiDer = (key) => crypto.createPublicKey(key).export({ type: "spki", format: "der" });

// The pin: base64url, no padding, 43 characters.
export const spkiPin = (key) => crypto.createHash("sha256").update(spkiDer(key)).digest("base64url");

// A certificate for `addrs` (IP addresses) plus DNS:pingaling.local, valid
// from a day ago for ten years: CA false, digital signature, server auth.
export function issue(key, addrs, now = Date.now()) {
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x01;
  const names = [...addrs.map((a) => tlv(0x87, ipBytes(a))), tlv(0x82, Buffer.from(DNS_NAME))];
  const exts = seq(
    seq(oid("2.5.29.19"), TRUE, octets(seq())),
    seq(oid("2.5.29.15"), TRUE, octets(tlv(0x03, [0x07, 0x80]))),
    seq(oid("2.5.29.37"), octets(seq(oid("1.3.6.1.5.5.7.3.1")))),
    seq(oid("2.5.29.17"), octets(seq(...names))),
  );
  const tbs = seq(
    explicit(0, int([2])),
    int(serial),
    seq(oid(ECDSA_SHA256)),
    NAME,
    seq(time(now - DAY), time(now + 3652 * DAY)),
    NAME,
    spkiDer(key),
    explicit(3, exts),
  );
  const sig = crypto.sign("sha256", tbs, key);
  const der = seq(tbs, seq(oid(ECDSA_SHA256)), bitString(sig));
  const b64 = der.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n$/, "");
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

// Whether a certificate names every one of `addrs`.
export function covers(pem, addrs) {
  try {
    const x = new crypto.X509Certificate(pem);
    return addrs.every((a) => x.checkIP(a) !== undefined);
  } catch { return false; }
}

// The key from /data/tls/key.pem, made once; the certificate reissued with it
// when an address is missing from it. Returns {key, cert, pin, reissued}.
export function ensureCert(p, addrs, now = Date.now()) {
  fs.mkdirSync(p.tls, { recursive: true, mode: 0o700 });
  let key;
  try { key = crypto.createPrivateKey(fs.readFileSync(p.key)); } catch { key = null; }
  if (!key) {
    if (fs.existsSync(p.key)) throw new Error(`${p.key} is damaged. Move it away to make a new one (devices then pair again).`);
    key = newKey();
    fs.writeFileSync(p.key, key.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  }
  let cert = null;
  try { cert = fs.readFileSync(p.cert, "utf8"); } catch { cert = null; }
  let reissued = false;
  if (!cert || !covers(cert, addrs) || !samePublicKey(cert, key)) {
    cert = issue(key, addrs, now);
    const tmp = `${p.cert}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, cert, { mode: 0o644 });
    fs.renameSync(tmp, p.cert);
    reissued = true;
  }
  return { key, cert, pin: spkiPin(key), reissued };
}

function samePublicKey(pem, key) {
  try { return new crypto.X509Certificate(pem).publicKey.equals(crypto.createPublicKey(key)); } catch { return false; }
}

// The pin from key.pem alone, for `pair` and the health check.
export const pinOf = (p) => spkiPin(crypto.createPrivateKey(fs.readFileSync(p.key)));

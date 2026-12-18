// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The certificate and its pin.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DNS_NAME, ensureCert, issue, newKey, pinOf, spkiDer, spkiPin } from "../cert.mjs";
import { paths } from "../data.mjs";
import { tmpDir } from "./util.mjs";

const ADDRS = ["127.0.0.1", "::1", "100.64.0.7", "fd7a:115c:a1e0::7"];
const DAY = 864e5;

test("a self-signed P-256 certificate that X509Certificate parses", () => {
  const key = newKey();
  const now = Date.UTC(2026, 9, 26, 12);
  const x = new crypto.X509Certificate(issue(key, ADDRS, now));
  assert.equal(x.subject, "CN=Pingaling watcher");
  assert.equal(x.issuer, "CN=Pingaling watcher");
  assert.equal(x.ca, false);
  assert.equal(x.verify(x.publicKey), true, "signed by its own key");
  assert.equal(x.publicKey.asymmetricKeyDetails.namedCurve, "prime256v1");
  for (const a of ADDRS) assert.equal(x.checkIP(a), a);
  assert.equal(x.checkIP("192.168.1.20"), undefined, "no LAN address in it");
  assert.equal(x.checkHost(DNS_NAME), DNS_NAME);
  assert.deepEqual(x.keyUsage, ["1.3.6.1.5.5.7.3.1"], "server auth");
  assert.equal(Date.parse(x.validFrom), now - DAY);
  assert.equal(Date.parse(x.validTo), now + 3652 * DAY, "ten years");
  assert.equal(x.serialNumber.length, 32, "16 random bytes");
  // Past 2049 the dates are GeneralizedTime.
  const late = new crypto.X509Certificate(issue(key, ADDRS, Date.UTC(2045, 0, 1)));
  assert.equal(new Date(late.validTo).getUTCFullYear(), 2055);
});

test("openssl reads it too", { skip: spawnSync("openssl", ["version"]).status !== 0 && "no openssl here" }, () => {
  const file = path.join(tmpDir(), "cert.pem");
  fs.writeFileSync(file, issue(newKey(), ADDRS));
  const r = spawnSync("openssl", ["x509", "-in", file, "-noout", "-text"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Signature Algorithm: ecdsa-with-SHA256/);
  assert.match(r.stdout, /CA:FALSE/);
  assert.match(r.stdout, /IP Address:100\.64\.0\.7/);
  assert.match(r.stdout, /DNS:pingaling\.local/);
});

test("the pin is the app's: SHA-256 of the SPKI, base64url, 43 characters", () => {
  const key = newKey();
  const der = spkiDer(key);
  // The app rebuilds the SPKI from the 65-byte point after this prefix.
  const PREFIX = "3059301306072a8648ce3d020106082a8648ce3d030107034200";
  assert.equal(der.length, 91);
  assert.equal(der.subarray(0, 26).toString("hex"), PREFIX);
  const jwk = crypto.createPublicKey(key).export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  const asTheAppDoes = crypto.createHash("sha256").update(Buffer.concat([Buffer.from(PREFIX, "hex"), point])).digest("base64url");
  assert.equal(spkiPin(key), asTheAppDoes);
  assert.match(spkiPin(key), /^[A-Za-z0-9_-]{43}$/);
});

test("first start makes the key once; a new address reissues with the same key and pin", () => {
  const p = paths(tmpDir());
  const first = ensureCert(p, ["127.0.0.1", "100.64.0.7"]);
  assert.equal(first.reissued, true);
  assert.equal(fs.statSync(p.key).mode & 0o777, 0o600);
  assert.equal(first.pin, pinOf(p));
  const again = ensureCert(p, ["127.0.0.1", "100.64.0.7"]);
  assert.equal(again.reissued, false, "nothing new, nothing reissued");
  assert.equal(again.cert, first.cert);
  const moved = ensureCert(p, ["127.0.0.1", "100.64.0.7", "fd7a:115c:a1e0::9"]);
  assert.equal(moved.reissued, true);
  assert.equal(moved.pin, first.pin, "the pin never changes");
  const a = new crypto.X509Certificate(first.cert), b = new crypto.X509Certificate(moved.cert);
  assert.notEqual(a.serialNumber, b.serialNumber);
  assert.equal(b.checkIP("fd7a:115c:a1e0::9"), "fd7a:115c:a1e0::9");
  assert.ok(a.publicKey.equals(b.publicKey));
  // An address that goes away doesn't reissue.
  assert.equal(ensureCert(p, ["127.0.0.1"]).reissued, false);
});

test("a damaged key is never quietly replaced (that would change the pin)", () => {
  const p = paths(tmpDir());
  ensureCert(p, ["127.0.0.1"]);
  fs.writeFileSync(p.key, "not a key");
  assert.throws(() => ensureCert(p, ["127.0.0.1"]), /damaged/);
});

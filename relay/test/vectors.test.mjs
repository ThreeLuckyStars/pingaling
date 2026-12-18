// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Both test vectors (the ticket and the seal), the JWT bucket, and the
// embedded Apple Root CA - G3 (fingerprint, parse, its own real signature).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, test } from "node:test";
import { bucket, pkcs8FromP8 } from "../src/apns.js";
import { b64Decode } from "../src/b64.js";
import { createRelay } from "../src/index.js";
import { APPLE_ROOT_CA_G3, OID, derSigToRaw, parseCert } from "../src/storekit.js";
import { mintTicket, subjectOf, verifyTicket } from "../src/ticket.js";
import {
  SEAL, T0, VECTOR, alertMsg, apnsCalls, call, fromB64u, installFakeNetwork, makeChain, makeEnv, makeJWS,
  makeP8, makeTicket, post, resetNet, send, txFor, useClock,
} from "./harness.mjs";

installFakeNetwork();
useClock(T0);
beforeEach(resetNet);

test("ticket vector: subject of the vector token", async () => {
  assert.equal(await subjectOf(VECTOR.token), VECTOR.s);
});

test("ticket vector: minting at i reproduces the spec's ticket byte for byte", async () => {
  const env = await makeEnv();
  const { ticket, exp } = await mintTicket(env, { k: "a", s: VECTOR.s, e: "p", i: T0 });
  assert.equal(ticket, VECTOR.ticket);
  assert.equal(exp, 1797984000);
  assert.equal(Buffer.from(ticket.split(".")[1], "base64url").toString(), VECTOR.payload);
});

test("ticket vector: POST /v1/ticket with a verified purchase at i returns the vector plus its purchase tag", async () => {
  const chain = await makeChain();
  const worker = createRelay({ appleRoot: chain.root, timeoutMs: 200 });
  const env = await makeEnv();
  const jws = await makeJWS(txFor(), chain);
  const r = await call(worker, env, post("/v1/ticket", { v: 1, kind: "alerts", token: VECTOR.token, env: "p", jws }));
  assert.equal(r.status, 200);
  // p, computed here independently: HMAC-SHA256(TICKET_KEY_1, "purchase:Production:<originalTransactionId>"), 12 bytes
  const p = createHmac("sha256", Buffer.from(VECTOR.key, "base64url")).update("purchase:Production:2000000123456789").digest().subarray(0, 12).toString("base64url");
  assert.equal(p, "tRfL13KipJO-koZZ");
  const payload = VECTOR.payload.slice(0, -1) + `,"p":"${p}"}`;
  assert.deepEqual(r.body, { ticket: await makeTicket(VECTOR.key, payload), exp: 1797984000 });
  assert.equal(Buffer.from(r.body.ticket.split(".")[1], "base64url").toString(), payload);
});

test("ticket vector: verifies, and an alert with it reaches APNs", async () => {
  const env = await makeEnv();
  const p = await verifyTicket(env, VECTOR.ticket);
  assert.deepEqual(p, JSON.parse(VECTOR.payload));
  const r = await send(env, [alertMsg(VECTOR.ticket)]);
  assert.equal(r.status, 200);
  assert.equal(r.body.results[0].ok, true);
  assert.equal(apnsCalls().length, 1);
});

test("seal vector: e opens with the key and AAD pingaling/1 to the 173-byte plain text", async () => {
  const e = fromB64u(SEAL.e);
  const key = await crypto.subtle.importKey("raw", fromB64u(SEAL.key), "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: e.subarray(0, 12), additionalData: new TextEncoder().encode("pingaling/1") }, key, e.subarray(12)));
  assert.equal(new TextDecoder().decode(plain), SEAL.plain);
  assert.equal(plain.length, 173);
  assert.equal(Buffer.from(e.subarray(0, 12)).toString("hex"), "a0a1a2a3a4a5a6a7a8a9aaab");
});

test("seal vector: the relay forwards e untouched inside the alert payload", async () => {
  const env = await makeEnv();
  await send(env, [alertMsg(VECTOR.ticket)]);
  assert.equal(JSON.parse(apnsCalls()[0].body).e, SEAL.e);
});

test("JWT iat bucket is floor(now / 1800) * 1800", () => {
  assert.equal(bucket(T0 * 1000), T0);
  assert.equal(bucket((T0 + 1799) * 1000 + 999), T0);
  assert.equal(bucket((T0 + 1800) * 1000), T0 + 1800);
  assert.equal(bucket((T0 - 1) * 1000), T0 - 1800);
});

test(".p8 is read as PEM, one-line base64, or PEM with literal \\n", async () => {
  const k = await makeP8();
  const want = Buffer.from(k.oneLine, "base64");
  assert.deepEqual(Buffer.from(pkcs8FromP8(k.pem)), want);
  assert.deepEqual(Buffer.from(pkcs8FromP8(k.oneLine)), want);
  assert.deepEqual(Buffer.from(pkcs8FromP8(k.pem.replace(/\n/g, "\\n"))), want);
  assert.deepEqual(Buffer.from(pkcs8FromP8(k.pem.replace(/\n/g, "\r\n"))), want);
});

test("Apple Root CA - G3: embedded bytes match the spec's SHA-256 fingerprint", async () => {
  const h = Buffer.from(await crypto.subtle.digest("SHA-256", APPLE_ROOT_CA_G3)).toString("hex").toUpperCase();
  assert.equal(h, "63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179");
  assert.equal(APPLE_ROOT_CA_G3.length, 583);
});

test("Apple Root CA - G3: the DER reader parses the real certificate", () => {
  const c = parseCert(APPLE_ROOT_CA_G3);
  assert.equal(c.keyOid, OID.ecPublicKey);
  assert.equal(c.curveOid, OID.p384);
  assert.equal(c.sigOid, OID.ecdsaSha384);
  assert.equal(new Date(c.notBefore).toISOString(), "2014-04-30T18:19:06.000Z");
  assert.equal(new Date(c.notAfter).toISOString(), "2039-04-30T18:19:06.000Z");
  // subjectKeyIdentifier, basicConstraints, keyUsage
  assert.deepEqual([...c.extOids].sort(), ["2.5.29.14", "2.5.29.15", "2.5.29.19"]);
});

test("Apple Root CA - G3: its real self-signature verifies through the same DER → r||s path (P-384, SHA-384)", async () => {
  const c = parseCert(APPLE_ROOT_CA_G3);
  const key = await crypto.subtle.importKey("spki", c.spki, { name: "ECDSA", namedCurve: "P-384" }, false, ["verify"]);
  const raw = derSigToRaw(c.sig, 48);
  assert.equal(raw.length, 96);
  assert.equal(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, key, raw, c.tbs), true);
  // and one flipped byte in the signed part fails
  const tbs = Uint8Array.from(c.tbs);
  tbs[tbs.length - 5] ^= 1;
  assert.equal(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, key, raw, tbs), false);
});

test("b64Decode refuses bad base64", () => {
  assert.throws(() => b64Decode("abc$"));
  assert.throws(() => b64Decode("a-b_"));
});

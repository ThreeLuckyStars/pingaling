// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// StoreKit 2 JWS verification through POST /v1/ticket, with a fake
// root → intermediate → leaf chain built here. The relay under test trusts the
// fake root (createRelay's test option); the deployed default trusts only
// Apple Root CA - G3, which is checked too. A real Apple-signed JWS has not
// been run through this yet (see BUILD-LOG.md).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createRelay } from "../src/index.js";
import { APPLE_ROOT_CA_G3, verifyTransaction } from "../src/storekit.js";
import {
  BUNDLE, FakeLimiter, OIDS, PRODUCT, T0, TOK, activityMsg, alertMsg, b64u, call, gen, installFakeNetwork, logs, makeChain,
  makeEnv, makeJWS, post, relay as appleRelay, resetNet, send, simpleMsg, subject, txFor, useClock,
} from "./harness.mjs";
import { purchaseTag } from "../src/ticket.js";

installFakeNetwork();
useClock(T0);
beforeEach(resetNet);

// Unlimited limiters: these tests make many calls with one purchase. The caps have tests of their own below.
const unlimited = () => ({ TICKET_LIMIT: new FakeLimiter(Infinity), MINT_LIMIT: new FakeLimiter(Infinity) });
const env = await makeEnv(unlimited());
const chain = await makeChain();
const worker = createRelay({ appleRoot: chain.root, timeoutMs: 200 });

async function ticketWith(jws, { tokenEnv = "p", w = worker } = {}) {
  const r = await call(w, env, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: tokenEnv, jws }));
  return r;
}
const outcome = async (jws, opts) => {
  const r = await ticketWith(jws, opts);
  return r.status === 200 ? "ok" : `${r.status} ${r.body.error}`;
};

/* ------------------------------------------------------------- accepted */

test("a Production purchase gets a 60-day ticket bound to the token, naming its purchase", async () => {
  const r = await ticketWith(await makeJWS(txFor(), chain));
  assert.equal(r.status, 200);
  const raw = Buffer.from(r.body.ticket.split(".")[1], "base64url").toString();
  const p = JSON.parse(raw);
  const tag = await purchaseTag(env, "Production", "2000000123456789");
  assert.deepEqual(p, { v: 1, k: "a", s: await subject(TOK.iphone), e: "p", i: T0, x: T0 + 60 * 86400, r: 1, p: tag });
  assert.deepEqual(Object.keys(p), ["v", "k", "s", "e", "i", "x", "r", "p"], "spec order, p last");
  assert.match(tag, /^[A-Za-z0-9_-]{16}$/);
  assert.equal(raw.includes("2000000123456789"), false, "the purchase itself is never in the ticket");
  assert.equal(r.body.exp, T0 + 60 * 86400);
  assert.ok(r.body.ticket.length <= 512, "still fits the watcher's and the relay's 512-character ticket limit");
});

test("Sandbox purchases are accepted for production tokens (App Review, TestFlight) and sandbox tokens", async () => {
  const jws = await makeJWS(txFor({ environment: "Sandbox" }), chain);
  assert.equal(await outcome(jws), "ok");
  assert.equal(await outcome(jws, { tokenEnv: "s" }), "ok");
});

test("Production purchases also work with a sandbox token; the ticket carries e s", async () => {
  const r = await ticketWith(await makeJWS(txFor(), chain), { tokenEnv: "s" });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(Buffer.from(r.body.ticket.split(".")[1], "base64url")).e, "s");
});

test("Family Sharing is accepted", async () => {
  assert.equal(await outcome(await makeJWS(txFor({ inAppOwnershipType: "FAMILY_SHARED" }), chain)), "ok");
});

test("hash from the signature OID and curve from the issuer key: a P-256 intermediate signing with SHA-256", async () => {
  const c = await makeChain({ interCurve: "P-256", leafSigOid: OIDS.sha256, interSigOid: OIDS.sha256 });
  const w = createRelay({ appleRoot: c.root });
  assert.equal(await outcome(await makeJWS(txFor(), c), { w }), "ok");
});

test("mixed: P-384 intermediate signing the leaf with SHA-256", async () => {
  const c = await makeChain({ leafSigOid: OIDS.sha256 });
  const w = createRelay({ appleRoot: c.root });
  assert.equal(await outcome(await makeJWS(txFor(), c), { w }), "ok");
});

/* ----------------------------------------------------- 401 bad_receipt */

test("the deployed relay trusts only Apple's root: the fake chain is a bad receipt there", async () => {
  assert.equal(await outcome(await makeJWS(txFor(), chain), { w: appleRelay }), "401 bad_receipt");
});

test("a chain whose root is Apple's bytes but whose intermediate isn't signed by it", async () => {
  const jws = await makeJWS(txFor(), chain, {
    x5c: [chain.leaf, chain.inter, APPLE_ROOT_CA_G3].map((b) => Buffer.from(b).toString("base64")),
  });
  assert.equal(await outcome(jws, { w: appleRelay }), "401 bad_receipt");
});

test("bad_receipt: JWS shape and header", async () => {
  const good = await makeJWS(txFor(), chain);
  const [h, p, s] = good.split(".");
  const header = JSON.parse(Buffer.from(h, "base64url"));
  const x5c = header.x5c;
  const cases = {
    "two parts": `${h}.${p}`,
    "four parts": `${good}.x`,
    "header not base64url": `@@.${p}.${s}`,
    "header not JSON": `${b64u("nope")}.${p}.${s}`,
    "payload not JSON": `${h}.${b64u("nope")}.${s}`,
    "payload an array": await makeJWS([1, 2], chain),
    "alg ES384": await makeJWS(txFor(), chain, { header: { ...header, alg: "ES384" } }),
    "alg none": await makeJWS(txFor(), chain, { header: { ...header, alg: "none" } }),
    "x5c missing": await makeJWS(txFor(), chain, { header: { alg: "ES256" } }),
    "x5c 2 certificates": await makeJWS(txFor(), chain, { x5c: x5c.slice(0, 2) }),
    "x5c 4 certificates": await makeJWS(txFor(), chain, { x5c: [...x5c, x5c[2]] }),
    "x5c not base64": await makeJWS(txFor(), chain, { x5c: ["@@", x5c[1], x5c[2]] }),
    "x5c entry a number": await makeJWS(txFor(), chain, { x5c: [1, x5c[1], x5c[2]] }),
    "leaf not DER": await makeJWS(txFor(), chain, { x5c: [b64u("garbage").replace(/-/g, "+"), x5c[1], x5c[2]] }),
    "leaf truncated": await makeJWS(txFor(), chain, { x5c: [Buffer.from(chain.leaf.subarray(0, 100)).toString("base64"), x5c[1], x5c[2]] }),
    "leaf and intermediate swapped": await makeJWS(txFor(), chain, { x5c: [x5c[1], x5c[0], x5c[2]] }),
    "signature changed": `${h}.${p}.${s.slice(0, -4)}AAAA`,
    "signature 63 bytes": `${h}.${p}.${b64u(Buffer.from(s, "base64url").subarray(0, 63))}`,
    "signature DER-encoded instead of raw": `${h}.${p}.${b64u(Buffer.concat([Buffer.from([0x30, 0x44, 0x02, 0x20]), Buffer.from(s, "base64url").subarray(0, 32), Buffer.from([0x02, 0x20]), Buffer.from(s, "base64url").subarray(32)]))}`,
    "payload changed after signing": `${h}.${b64u(JSON.stringify(txFor({ productId: PRODUCT, quantity: 2 })))}.${s}`,
  };
  for (const [label, jws] of Object.entries(cases)) {
    assert.equal(await outcome(jws), "401 bad_receipt", label);
  }
});

test("bad_receipt: the chain", async () => {
  const cases = {
    "intermediate missing Apple's OID": await makeChain({ interExts: [] }),
    "intermediate has the leaf's OID instead": await makeChain({ interExts: [OIDS.leaf] }),
    "leaf missing Apple's OID": await makeChain({ leafExts: [] }),
    "intermediate not signed by the root": await makeChain({ interSignedByOther: true }),
    "leaf not signed by the intermediate": await makeChain({ leafSignedByOther: true }),
    "leaf with a P-384 key (not ES256)": await makeChain({ leafCurve: "P-384" }),
    "unknown signature algorithm OID": await makeChain({ leafSigOid: OIDS.rsaSha256 }),
  };
  for (const [label, c] of Object.entries(cases)) {
    const w = createRelay({ appleRoot: c.root });
    assert.equal(await outcome(await makeJWS(txFor(), c), { w }), "401 bad_receipt", label);
  }
});

test("bad_receipt: signed by a key that isn't the leaf's", async () => {
  const stranger = await gen("P-256");
  assert.equal(await outcome(await makeJWS(txFor(), chain, { signer: stranger.privateKey })), "401 bad_receipt");
});

test("bad_receipt: every certificate must be valid at signedDate", async () => {
  const leafExpired = await makeChain({ leafNotAfter: Date.UTC(2026, 0, 1) });
  const leafNotYet = await makeChain({ leafNotBefore: Date.UTC(2027, 0, 1) });
  const interExpired = await makeChain({ interNotAfter: Date.UTC(2026, 5, 1) });
  for (const [label, c] of Object.entries({ leafExpired, leafNotYet, interExpired })) {
    const w = createRelay({ appleRoot: c.root });
    assert.equal(await outcome(await makeJWS(txFor(), c), { w }), "401 bad_receipt", label);
  }
  // signedDate, not the relay's clock: an old purchase signed while the leaf was valid still passes
  const c = await makeChain({ leafNotAfter: Date.UTC(2026, 9, 25) });
  const w = createRelay({ appleRoot: c.root });
  assert.equal(await outcome(await makeJWS(txFor({ signedDate: Date.UTC(2026, 9, 24) }), c), { w }), "ok");
  assert.equal(await outcome(await makeJWS(txFor({ signedDate: Date.UTC(2026, 9, 26) }), c), { w }), "401 bad_receipt");
  for (const signedDate of [undefined, "2026-10-24", null]) {
    assert.equal(await outcome(await makeJWS(txFor({ signedDate }), chain)), "401 bad_receipt", String(signedDate));
  }
});

test("bad_receipt: an environment that isn't Production or Sandbox", async () => {
  for (const environment of ["Staging", "production", undefined]) {
    assert.equal(await outcome(await makeJWS(txFor({ environment }), chain)), "401 bad_receipt", String(environment));
  }
});

/* ---------------------------------------------------- 402 not_purchased */

test("not_purchased: valid JWS for something else, or refunded", async () => {
  const cases = {
    "another app": txFor({ bundleId: "com.example.otherapp" }),
    "another product": txFor({ productId: "pingaling.tipjar" }),
    "a consumable": txFor({ type: "Consumable" }),
    "a subscription": txFor({ type: "Auto-Renewable Subscription" }),
    "refunded": txFor({ revocationDate: Date.UTC(2026, 9, 23, 20, 0), revocationReason: 0 }),
    "ownership unknown": txFor({ inAppOwnershipType: "BORROWED" }),
    "ownership missing": txFor({ inAppOwnershipType: undefined }),
  };
  for (const [label, tx] of Object.entries(cases)) {
    assert.equal(await outcome(await makeJWS(tx, chain)), "402 not_purchased", label);
  }
});

/* ------------------------------------------------------------ Xcode */

const xcodeJWS = (tx) => {
  // Xcode's StoreKit testing signs with a local certificate: nothing here is Apple's.
  const h = b64u(JSON.stringify({ alg: "ES256", kid: "Apple_Xcode_Key", x5c: ["MIIBlocal"] }));
  return `${h}.${b64u(JSON.stringify(tx))}.${b64u(new Uint8Array(64).fill(9))}`;
};

test("Xcode receipts: accepted for sandbox tokens only, without the chain check", async () => {
  assert.equal(await outcome(xcodeJWS(txFor({ environment: "Xcode" })), { tokenEnv: "s" }), "ok");
  assert.equal(await outcome(xcodeJWS(txFor({ environment: "Xcode" })), { tokenEnv: "s", w: appleRelay }), "ok");
  assert.equal(await outcome(xcodeJWS(txFor({ environment: "Xcode" })), { tokenEnv: "p" }), "401 bad_receipt");
});

test("Xcode receipts: refused while ALLOW_UNVERIFIED_SANDBOX isn't \"1\" (launch); Apple-signed Sandbox ones still pass", async () => {
  for (const flag of [undefined, "0", "true"]) {
    const off = await makeEnv({ ...unlimited(), ALLOW_UNVERIFIED_SANDBOX: flag });
    const r = await call(worker, off, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: "s", jws: xcodeJWS(txFor({ environment: "Xcode" })) }));
    assert.deepEqual([r.status, r.body], [401, { error: "bad_receipt" }], String(flag));
    const s = await call(worker, off, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: "s", jws: await makeJWS(txFor({ environment: "Sandbox" }), chain) }));
    assert.equal(s.status, 200, String(flag));
  }
  const tx = txFor({ environment: "Xcode" });
  const direct = (allowXcode) => verifyTransaction(xcodeJWS(tx), { tokenEnv: "s", bundleId: BUNDLE, productId: PRODUCT, allowXcode });
  assert.deepEqual(await direct(undefined), { ok: false, error: "bad_receipt" }, "off unless asked for");
  assert.equal((await direct(true)).ok, true);
});

test("Xcode receipts still go through the purchase checks", async () => {
  assert.equal(await outcome(xcodeJWS(txFor({ environment: "Xcode", productId: "other" })), { tokenEnv: "s" }), "402 not_purchased");
  assert.equal(await outcome(xcodeJWS(txFor({ environment: "Xcode", revocationDate: 1 })), { tokenEnv: "s" }), "402 not_purchased");
  const h = b64u(JSON.stringify({ alg: "HS256" }));
  assert.equal(await outcome(`${h}.${b64u(JSON.stringify(txFor({ environment: "Xcode" })))}.x`, { tokenEnv: "s" }), "401 bad_receipt");
});

/* ------------------------------------------------------------ direct */

test("verifyTransaction returns the transaction when it passes", async () => {
  const v = await verifyTransaction(await makeJWS(txFor(), chain), { tokenEnv: "p", bundleId: BUNDLE, productId: PRODUCT, root: chain.root });
  assert.equal(v.ok, true);
  assert.equal(v.tx.transactionId, "2000000123456789");
  assert.deepEqual(await verifyTransaction(42, { tokenEnv: "p", bundleId: BUNDLE, productId: PRODUCT }), { ok: false, error: "bad_receipt" });
});

/* ------------------------------------------------ per purchase */

test("the purchase tag: the same for every device and restore of one purchase, different for another purchase or environment", async () => {
  const tagOf = async (over, token = TOK.iphone) => {
    const r = await call(worker, env, post("/v1/ticket", { v: 1, kind: "alerts", token, env: "p", jws: await makeJWS(txFor(over), chain) }));
    assert.equal(r.status, 200, JSON.stringify(over));
    return JSON.parse(Buffer.from(r.body.ticket.split(".")[1], "base64url")).p;
  };
  const base = await tagOf({});
  assert.equal(await tagOf({}, TOK.ipad), base, "another device");
  assert.equal(await tagOf({ transactionId: "2000000999999999", transactionReason: "PURCHASE" }), base, "a restore: new transactionId, same original");
  assert.notEqual(await tagOf({ originalTransactionId: "2000000555555555" }), base, "another purchase");
  assert.notEqual(await tagOf({ environment: "Sandbox" }), base, "a sandbox purchase with the same number");
  // keyed with the ticket key: nobody without it can make or predict a tag
  const other = await makeEnv({ TICKET_KEY_1: b64u(new Uint8Array(32).fill(7)) });
  assert.notEqual(await purchaseTag(other, "Production", "2000000123456789"), base);
});

test("MINT_LIMIT: 10 tickets a minute per purchase, whatever the token or address, key m:<tag>", async () => {
  const e2 = await makeEnv({ TICKET_LIMIT: new FakeLimiter(Infinity) });
  const jws = await makeJWS(txFor(), chain);
  const mint = (i) => call(worker, e2, post("/v1/ticket", {
    v: 1, kind: "alerts", token: (i % 250 + 1).toString(16).padStart(2, "0").repeat(32), env: "p", jws,
  }, { "cf-connecting-ip": `198.51.100.${i}` }));
  for (let i = 1; i <= 10; i++) assert.equal((await mint(i)).status, 200, `mint ${i}`);
  const r = await mint(11);
  assert.deepEqual([r.status, r.body], [429, { error: "rate_limited" }]);
  const tag = await purchaseTag(e2, "Production", "2000000123456789");
  assert.deepEqual([...new Set(e2.MINT_LIMIT.calls)], ["m:" + tag]);
  // another purchase is unaffected; a first-ping ticket never touches MINT_LIMIT
  const other = await call(worker, e2, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: "p", jws: await makeJWS(txFor({ originalTransactionId: "2000000555555555" }), chain) }));
  assert.equal(other.status, 200);
  e2.MINT_LIMIT.reset();
  assert.equal((await call(worker, e2, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }))).status, 200);
  assert.equal(e2.MINT_LIMIT.calls.length, 0);
});

test("MINT_LIMIT is checked only after the purchase verifies, and fails closed with a log line", async () => {
  const e2 = await makeEnv({ TICKET_LIMIT: new FakeLimiter(Infinity) });
  assert.equal(await outcome(await makeJWS(txFor({ productId: "other" }), chain)), "402 not_purchased");
  await call(worker, e2, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: "p", jws: "a.b.c" }));
  assert.equal(e2.MINT_LIMIT.calls.length, 0, "a bad receipt never spends a purchase's mints");
  logs.length = 0;
  const down = await makeEnv({ TICKET_LIMIT: new FakeLimiter(Infinity), MINT_LIMIT: { limit: async () => { throw new Error("down"); } } });
  const r = await call(worker, down, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.iphone, env: "p", jws: await makeJWS(txFor(), chain) }));
  assert.deepEqual([r.status, r.body], [429, { error: "rate_limited" }]);
  assert.deepEqual(logs, ["relay ticket 429 alerts limit_down=MINT_LIMIT"]);
});

test("a receipt with no purchase number is a bad receipt", async () => {
  assert.equal(await outcome(await makeJWS(txFor({ originalTransactionId: undefined, transactionId: undefined }), chain)), "401 bad_receipt");
  assert.equal(await outcome(await makeJWS(txFor({ originalTransactionId: "" , transactionId: undefined }), chain)), "401 bad_receipt");
  assert.equal(await outcome(await makeJWS(txFor({ originalTransactionId: undefined }), chain)), "ok", "transactionId alone still names it");
});

test("a minted, tagged ticket works for every push kind the watcher sends with it (one ticket, the device's other tokens)", async () => {
  const r = await ticketWith(await makeJWS(txFor(), chain));
  const t = r.body.ticket;
  const res = await send(env, [
    alertMsg(t, { id: "alert" }), simpleMsg("background", t, TOK.iphone), simpleMsg("notice", t, TOK.iphone),
    simpleMsg("widgets", t, TOK.widgets), simpleMsg("controls", t, TOK.controls),
    activityMsg(t, "start"), activityMsg(t, "update"), { ...activityMsg(t, "end"), id: "la-end" },
  ]);
  assert.deepEqual(res.body.results.map((x) => [x.id, x.ok]), [
    ["alert", true], ["background", true], ["notice", true], ["widgets", true], ["controls", true],
    ["la-start", true], ["la-update", true], ["la-end", true],
  ]);
});

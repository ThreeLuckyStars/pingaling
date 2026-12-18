// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The free first-ping ticket against a fake DeviceCheck.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { DEVICECHECK_URL } from "../src/devicecheck.js";
import {
  T0, TEAM, TOK, alertMsg, apnsCalls, at, call, dcCalls, decodeJwt, installFakeNetwork, jwtVerifies, makeEnv,
  net, post, relay, resetNet, send, simpleMsg, subject, testKeys, useClock,
} from "./harness.mjs";

installFakeNetwork();
useClock(T0 + 900); // 15 minutes into a JWT bucket
const env = await makeEnv();
beforeEach(() => {
  resetNet();
  at(T0 + 900);
  for (const l of Object.values(env).filter((v) => v && v.calls)) l.reset();
});

const DC = "AgAAAMx3c8Y0ZGV2aWNlY2hlY2t0b2tlbmZvcnRlc3Rpbmdvbmx5+/AAAA==";
const first = (over = {}) => post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "p", dc: DC, ...over });
const payloadOf = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url"));

test("env p: DeviceCheck says 200 → a 10-minute k f ticket", async () => {
  const r = await call(relay, env, first());
  assert.equal(r.status, 200);
  assert.deepEqual(payloadOf(r.body.ticket), { v: 1, k: "f", s: await subject(TOK.iphone), e: "p", i: T0 + 900, x: T0 + 1500, r: 1 });
  assert.equal(r.body.exp, T0 + 1500);
});

test("the DeviceCheck request is exact: URL, bearer JWT (DeviceCheck key, team, bucketed iat), body", async () => {
  await call(relay, env, first());
  const [c] = dcCalls();
  assert.equal(c.url, DEVICECHECK_URL);
  assert.equal(c.url, "https://api.devicecheck.apple.com/v1/validate_device_token");
  assert.equal(c.method, "POST");
  assert.equal(c.headers["content-type"], "application/json");
  const jwt = c.headers.authorization.replace(/^Bearer /, "");
  const d = decodeJwt(jwt);
  assert.equal(d.headerRaw, '{"alg":"ES256","kid":"DCKEY00001"}');
  assert.equal(d.claimsRaw, `{"iss":"${TEAM}","iat":${T0}}`);
  assert.equal(await jwtVerifies(jwt, (await testKeys()).dc.publicKey), true);
  const body = JSON.parse(c.body);
  assert.deepEqual(Object.keys(body), ["device_token", "transaction_id", "timestamp"]);
  assert.equal(body.device_token, DC);
  assert.match(body.transaction_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(body.timestamp, (T0 + 900) * 1000);
  assert.equal(apnsCalls().length, 0);
});

test("a fresh transaction_id every call", async () => {
  await call(relay, env, first());
  await call(relay, env, first());
  const [a, b] = dcCalls().map((c) => JSON.parse(c.body).transaction_id);
  assert.notEqual(a, b);
});

for (const status of [400, 401, 403, 429, 500, 503]) {
  test(`DeviceCheck ${status} → 403 device_check_failed, no ticket`, async () => {
    net.devicecheck = { status, reason: "Missing or incorrectly formatted device token payload" };
    const r = await call(relay, env, first());
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, { error: "device_check_failed" });
  });
}

test("DeviceCheck doesn't answer in time → 502 apple_unreachable", async () => {
  net.devicecheck = "hang";
  const r = await call(relay, env, first());
  assert.equal(r.status, 502);
  assert.deepEqual(r.body, { error: "apple_unreachable" });
});

test("DeviceCheck connection fails → 502 apple_unreachable", async () => {
  net.devicecheck = "fail";
  const r = await call(relay, env, first());
  assert.equal(r.status, 502);
  assert.deepEqual(r.body, { error: "apple_unreachable" });
});

test("the relay's DeviceCheck key missing or broken → 502 apple_unreachable, Apple never asked", async () => {
  for (const over of [{ DEVICECHECK_KEY_P8: undefined }, { DEVICECHECK_KEY_ID: undefined }, { DEVICECHECK_KEY_P8: "QUJDRA==" }]) {
    resetNet();
    const e2 = await makeEnv(over);
    const r = await call(relay, e2, first());
    assert.equal(r.status, 502, JSON.stringify(over));
    assert.equal(dcCalls().length, 0);
  }
});

test("env s: no DeviceCheck (Simulator, development builds); the ticket says e s", async () => {
  const r = await call(relay, env, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }));
  assert.equal(r.status, 200);
  assert.equal(payloadOf(r.body.ticket).e, "s");
  assert.equal(payloadOf(r.body.ticket).k, "f");
  assert.equal(dcCalls().length, 0);
  // a dc sent anyway with env s is ignored
  const r2 = await call(relay, env, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s", dc: "not base64!" }));
  assert.equal(r2.status, 200);
  assert.equal(dcCalls().length, 0);
});

test("env s while ALLOW_UNVERIFIED_SANDBOX isn't \"1\" (launch): 403 device_check_failed, no ticket; env p unaffected", async () => {
  for (const flag of [undefined, "0", "yes"]) {
    resetNet();
    const off = await makeEnv({ ALLOW_UNVERIFIED_SANDBOX: flag });
    const r = await call(relay, off, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }));
    assert.deepEqual([r.status, r.body], [403, { error: "device_check_failed" }], String(flag));
    assert.equal(dcCalls().length, 0);
    assert.equal((await call(relay, off, first())).status, 200, "a production first ping still works");
  }
});

test("the first-ping ticket end to end: one alert out, 3 a minute, nothing but alerts, dead after 10 minutes", async () => {
  const { ticket } = (await call(relay, env, first())).body;
  const r = await send(env, [alertMsg(ticket, { id: "p1" }), alertMsg(ticket, { id: "p2" }), alertMsg(ticket, { id: "p3" }), alertMsg(ticket, { id: "p4" })]);
  // The four go out at once, so which one meets the limit first varies from run to run: three out, one held.
  assert.deepEqual(r.body.results.map((x) => (x.ok ? "ok" : x.reason)).sort(), ["ok", "ok", "ok", "rate_limited"]);
  const held = r.body.results.find((x) => !x.ok);
  assert.ok(["p1", "p2", "p3", "p4"].includes(held.id));
  assert.deepEqual({ ...held, id: "p?" }, { id: "p?", ok: false, status: 429, reason: "rate_limited", gone: false, retry: true });
  const w = await send(env, [simpleMsg("widgets", ticket, TOK.widgets)]);
  assert.equal(w.body.results[0].reason, "ticket_kind");
  env.FIRST_LIMIT.reset();
  at(T0 + 900 + 601);
  const late = await send(env, [alertMsg(ticket)]);
  assert.equal(late.body.results[0].reason, "ticket_expired");
});

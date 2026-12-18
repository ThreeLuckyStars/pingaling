// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// POST /v1/send against a fake APNs: the exact request per push type, the
// provider JWT, Apple's answers mapped per message, and every field rule.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  BUNDLE, COLLAPSE, SEAL, T0, TEAM, TOK, W, activityMsg, alertMsg, apnsCalls, at, decodeJwt, installFakeNetwork,
  jwtVerifies, makeEnv, net, nowSec, resetNet, send, simpleMsg, testKeys, ticketFor, useClock,
} from "./harness.mjs";

installFakeNetwork();
useClock(T0);
beforeEach(() => {
  resetNet();
  at(T0);
  for (const l of Object.values(env).filter((v) => v && v.calls)) l.reset();
});

const env = await makeEnv();
const tA = await ticketFor(TOK.iphone); // paid ticket for the iPhone
const headersOf = (c) => {
  const { authorization, ...rest } = c.headers;
  return rest;
};

/* ---------------------------------------------------------- exact requests */

test("alert: :path, host, headers and payload are exact", async () => {
  const r = await send(env, [alertMsg(tA)]);
  assert.equal(r.status, 200);
  assert.equal(r.body.results[0].ok, true);
  const [c] = apnsCalls();
  assert.equal(c.method, "POST");
  assert.equal(c.host, "api.push.apple.com");
  assert.equal(c.path, `/3/device/${TOK.iphone}`);
  assert.deepEqual(headersOf(c), {
    "apns-push-type": "alert",
    "apns-topic": BUNDLE,
    "apns-priority": "10",
    "apns-expiration": String(T0 + 86400),
    "apns-collapse-id": COLLAPSE,
    "content-type": "application/json",
  });
  assert.match(c.headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(c.body,
    '{"aps":{"alert":{"title-loc-key":"PUSH_FALLBACK_TITLE","loc-key":"PUSH_FALLBACK_BODY"},' +
    '"mutable-content":1,"interruption-level":"time-sensitive","sound":"default"},' +
    `"w":"${W}","e":"${SEAL.e}"}`);
});

test("alert: priority 5, no collapse header without collapse, expires 0 means now-or-never", async () => {
  const m = alertMsg(tA, { priority: 5, expires: 0 });
  delete m.collapse;
  await send(env, [m]);
  const h = headersOf(apnsCalls()[0]);
  assert.equal(h["apns-priority"], "5");
  assert.equal(h["apns-expiration"], "0");
  assert.equal("apns-collapse-id" in h, false);
});

test("alert: sound only when asked and never on passive", async () => {
  const cases = [
    [{ level: "active", sound: true }, "default"],
    [{ level: "active", sound: false }, undefined],
    [{ level: "passive", sound: true }, undefined],
    [{ level: "passive", sound: false }, undefined],
    [{ level: "time-sensitive", sound: false }, undefined],
  ];
  for (const [a, sound] of cases) {
    resetNet();
    await send(env, [alertMsg(tA, { alert: { ...a, w: W, e: SEAL.e } })]);
    const aps = JSON.parse(apnsCalls()[0].body).aps;
    assert.equal(aps.sound, sound, JSON.stringify(a));
    assert.equal(aps["interruption-level"], a.level);
    assert.equal(aps["mutable-content"], 1);
    for (const k of ["badge", "thread-id", "category", "relevance-score"]) assert.equal(k in aps, false, k);
  }
});

test("env s goes to the sandbox host", async () => {
  const ts = await ticketFor(TOK.iphone, { e: "s" });
  await send(env, [alertMsg(ts, { env: "s" })]);
  const [c] = apnsCalls();
  assert.equal(c.url, `https://api.sandbox.push.apple.com/3/device/${TOK.iphone}`);
});

test("background: priority 5, bundle topic, renew payload, no collapse", async () => {
  const m = simpleMsg("background", tA, TOK.iphone, { expires: T0 + 43200 });
  delete m.priority; // optional: the relay always sends 5
  const r = await send(env, [m]);
  assert.equal(r.body.results[0].ok, true);
  const [c] = apnsCalls();
  assert.equal(c.path, `/3/device/${TOK.iphone}`);
  assert.deepEqual(headersOf(c), {
    "apns-push-type": "background",
    "apns-topic": BUNDLE,
    "apns-priority": "5",
    "apns-expiration": String(T0 + 43200),
    "content-type": "application/json",
  });
  assert.equal(c.body, '{"aps":{"content-available":1},"r":"renew"}');
});

for (const type of ["widgets", "controls"]) {
  test(`${type}: .push-type.${type} topic, priority from the message, content-changed`, async () => {
    for (const priority of [10, 5]) {
      resetNet();
      const r = await send(env, [simpleMsg(type, tA, TOK[type], { priority })]);
      assert.equal(r.body.results[0].ok, true);
      const [c] = apnsCalls();
      assert.equal(c.path, `/3/device/${TOK[type]}`);
      assert.deepEqual(headersOf(c), {
        "apns-push-type": type,
        "apns-topic": `${BUNDLE}.push-type.${type}`,
        "apns-priority": String(priority),
        "apns-expiration": String(T0 + 3600),
        "content-type": "application/json",
      });
      assert.equal(c.body, '{"aps":{"content-changed":true}}');
    }
  });
}

test("liveactivity start: topic, headers and the full start payload in spec order", async () => {
  const m = activityMsg(tA, "start");
  const r = await send(env, [m]);
  assert.equal(r.body.results[0].ok, true);
  const [c] = apnsCalls();
  assert.equal(c.path, `/3/device/${TOK.start}`);
  assert.deepEqual(headersOf(c), {
    "apns-push-type": "liveactivity",
    "apns-topic": `${BUNDLE}.push-type.liveactivity`,
    "apns-priority": "10",
    "apns-expiration": String(T0 + 3600),
    "content-type": "application/json",
  });
  const aps = JSON.parse(c.body).aps;
  assert.deepEqual(Object.keys(JSON.parse(c.body)), ["aps"]);
  assert.deepEqual(Object.keys(aps), ["timestamp", "event", "attributes-type", "attributes", "content-state", "stale-date", "relevance-score", "input-push-token", "alert"]);
  assert.deepEqual(aps, {
    timestamp: T0, event: "start", "attributes-type": "OutageActivityAttributes", attributes: { watcher: W },
    "content-state": m.activity.state, "stale-date": T0 + 1200, "relevance-score": 100, "input-push-token": 1,
    alert: { title: { "loc-key": "LA_DOWN_TITLE" }, body: { "loc-key": "LA_DOWN_BODY" } },
  });
  assert.equal("sound" in aps.alert, false);
});

test("liveactivity update: low priority, no start-only keys", async () => {
  const m = activityMsg(tA, "update", { priority: 5 });
  await send(env, [m]);
  const [c] = apnsCalls();
  assert.equal(c.headers["apns-priority"], "5");
  assert.equal(c.path, `/3/device/${TOK.activity}`);
  const aps = JSON.parse(c.body).aps;
  assert.deepEqual(aps, { timestamp: T0, event: "update", "content-state": m.activity.state, "stale-date": T0 + 1200 });
});

test("liveactivity end: dismissal-date, state passed through unchanged", async () => {
  const m = activityMsg(tA, "end");
  await send(env, [m]);
  const aps = JSON.parse(apnsCalls()[0].body).aps;
  assert.deepEqual(aps, { timestamp: T0, event: "end", "content-state": m.activity.state, "dismissal-date": T0 + 1200 });
  assert.deepEqual(aps["content-state"], { phase: "up", since: T0 - 1080, until: T0, checked: T0, sealed: m.activity.state.sealed });
});

test("liveactivity: a far-future timestamp, stale or dismissal date is held to the relay's caps", async () => {
  const far = 2 ** 53 - 1; // would freeze the card: iOS drops every update older than one it applied
  const upd = activityMsg(tA, "update", { id: "u" });
  upd.activity.timestamp = far;
  upd.activity.stale = far;
  const end = activityMsg(tA, "end", { id: "e" });
  end.activity.timestamp = T0 + 86400;
  end.activity.dismiss = T0 + 30 * 86400;
  const r = await send(env, [upd, end]);
  assert.deepEqual(r.body.results.map((x) => x.ok), [true, true], "clamped, not refused: a fast watcher clock keeps working");
  // The two go out at once, in either order: each found by its event.
  const sent = apnsCalls().map((c) => JSON.parse(c.body).aps);
  const u = sent.find((a) => a.event === "update"), e = sent.find((a) => a.event === "end");
  assert.deepEqual([u.timestamp, u["stale-date"]], [T0 + 300, T0 + 8 * 3600]);
  assert.deepEqual([e.timestamp, e["dismissal-date"]], [T0 + 300, T0 + 4 * 3600]);
  // what a watcher sends (now, +5 or +20 minutes; a clock up to 5 minutes fast) passes through untouched
  resetNet();
  const ok = activityMsg(tA, "update", { id: "w" });
  ok.activity.timestamp = T0 + 299;
  ok.activity.stale = T0 + 299 + 1200;
  await send(env, [ok]);
  const w = JSON.parse(apnsCalls()[0].body).aps;
  assert.deepEqual([w.timestamp, w["stale-date"]], [T0 + 299, T0 + 1499]);
  // past values are left alone (an old timestamp is simply ignored by iOS)
  resetNet();
  const old = activityMsg(tA, "end", { id: "o" });
  old.activity.timestamp = T0 - 3600;
  old.activity.dismiss = T0 - 60;
  await send(env, [old]);
  const o = JSON.parse(apnsCalls()[0].body).aps;
  assert.deepEqual([o.timestamp, o["dismissal-date"]], [T0 - 3600, T0 - 60]);
});

test("notice: relay-built alert, no sound, priority 10, now + 1 day, collapse pingaling-paused", async () => {
  const expired = await ticketFor(TOK.iphone, { i: T0 - 70 * 86400 }); // expired 10 days ago, inside the grace
  const m = simpleMsg("notice", expired, TOK.iphone, { expires: T0 + 60 });
  const r = await send(env, [m]);
  assert.equal(r.body.results[0].ok, true);
  const [c] = apnsCalls();
  assert.deepEqual(headersOf(c), {
    "apns-push-type": "alert",
    "apns-topic": BUNDLE,
    "apns-priority": "10",
    "apns-expiration": String(T0 + 86400),
    "apns-collapse-id": "pingaling-paused",
    "content-type": "application/json",
  });
  assert.equal(c.body,
    '{"aps":{"alert":{"title-loc-key":"NOTICE_PAUSED_TITLE","loc-key":"NOTICE_PAUSED_BODY"},"interruption-level":"active"}}');
});

test("notice: expires and priority may be left out", async () => {
  const m = simpleMsg("notice", tA, TOK.iphone);
  delete m.expires;
  delete m.priority;
  const r = await send(env, [m]);
  assert.equal(r.body.results[0].ok, true);
});

test("the relay never forwards text a watcher adds: only its own payload goes out", async () => {
  const m = alertMsg(tA, { title: "Server down · homelab", body: "Not answering", aps: { alert: "hi" } });
  m.alert.t = "Server down · homelab";
  await send(env, [m]);
  const body = apnsCalls()[0].body;
  assert.equal(body.includes("homelab"), false);
  assert.equal(body.includes("Not answering"), false);
});

/* -------------------------------------------------------------- the JWT */

test("JWT: exact header and claims, iat bucketed, 64-byte raw signature that verifies", async () => {
  at(T0 + 1000);
  await send(env, [alertMsg(tA)]);
  const jwt = apnsCalls()[0].headers.authorization.slice("bearer ".length);
  const d = decodeJwt(jwt);
  assert.equal(d.headerRaw, '{"alg":"ES256","kid":"APNSKEY001"}');
  assert.equal(d.claimsRaw, `{"iss":"${TEAM}","iat":${T0}}`);
  assert.equal(d.sig.length, 64);
  assert.equal(await jwtVerifies(jwt, (await testKeys()).apns.publicKey), true);
});

test("JWT: one token per bucket, shared by a batch and later requests; re-signed when the bucket changes", async () => {
  const msgs = [alertMsg(tA, { id: "a" }), simpleMsg("widgets", tA, TOK.widgets), simpleMsg("controls", tA, TOK.controls)];
  await send(env, msgs);
  at(T0 + 1799);
  await send(env, [alertMsg(tA, { id: "b" })]);
  const jwts = apnsCalls().map((c) => c.headers.authorization);
  assert.equal(new Set(jwts).size, 1, "same JWT for the whole bucket");
  at(T0 + 1800);
  await send(env, [alertMsg(tA, { id: "c" })]);
  const next = apnsCalls().at(-1).headers.authorization.slice(7);
  assert.notEqual("bearer " + next, jwts[0]);
  assert.equal(decodeJwt(next).claims.iat, T0 + 1800);
});

test("JWT: a one-line base64 .p8 works the same as PEM", async () => {
  const { apns } = await testKeys();
  const e2 = await makeEnv({ APNS_KEY_P8: apns.oneLine });
  await send(e2, [alertMsg(tA)]);
  const jwt = apnsCalls()[0].headers.authorization.slice(7);
  assert.equal(await jwtVerifies(jwt, apns.publicKey), true);
});

test("a missing or broken APNs key is the relay's problem: 503 apns_auth, retry, never gone, no APNs call", async () => {
  for (const over of [{ APNS_KEY_P8: undefined }, { APNS_KEY_ID: undefined }, { APNS_KEY_P8: "not a key at all" }, { APNS_KEY_P8: "QUJDRA==" }]) {
    resetNet();
    const e2 = await makeEnv(over);
    const r = await send(e2, [alertMsg(tA)]);
    assert.deepEqual(r.body.results, [{ id: "m1", ok: false, status: 503, reason: "apns_auth", gone: false, retry: true }], JSON.stringify(over));
    assert.equal(apnsCalls().length, 0);
  }
  // fixed key: works again straight away (the failure was not cached)
  resetNet();
  const r = await send(env, [alertMsg(tA)]);
  assert.equal(r.body.results[0].ok, true);
});

/* -------------------------------------------------- Apple's answer, mapped */

const MAP = [
  [{ status: 200, apnsId: "7F3A-OK" }, { ok: true, apnsId: "7F3A-OK" }],
  [{ status: 410, reason: "Unregistered" }, { ok: false, status: 410, reason: "Unregistered", gone: true, retry: false }],
  [{ status: 410, reason: "ExpiredToken" }, { ok: false, status: 410, reason: "ExpiredToken", gone: true, retry: false }],
  [{ status: 400, reason: "BadDeviceToken" }, { ok: false, status: 400, reason: "BadDeviceToken", gone: true, retry: false }],
  // the relay's BUNDLE_ID or key is wrong, not the device: retry, never gone
  [{ status: 400, reason: "DeviceTokenNotForTopic" }, { ok: false, status: 503, reason: "apns_topic", gone: false, retry: true }],
  [{ status: 400, reason: "BadCollapseId" }, { ok: false, status: 400, reason: "BadCollapseId", gone: false, retry: false }],
  [{ status: 400, reason: "TopicDisallowed" }, { ok: false, status: 503, reason: "apns_topic", gone: false, retry: true }],
  [{ status: 403, reason: "InvalidProviderToken" }, { ok: false, status: 503, reason: "apns_auth", gone: false, retry: true }],
  [{ status: 403, reason: "ExpiredProviderToken" }, { ok: false, status: 503, reason: "apns_auth", gone: false, retry: true }],
  [{ status: 403, reason: "MissingProviderToken" }, { ok: false, status: 503, reason: "apns_auth", gone: false, retry: true }],
  [{ status: 429, reason: "TooManyProviderTokenUpdates" }, { ok: false, status: 503, reason: "apns_auth", gone: false, retry: true }],
  [{ status: 403, reason: "BadCertificate" }, { ok: false, status: 403, reason: "BadCertificate", gone: false, retry: false }],
  [{ status: 403, reason: "Forbidden" }, { ok: false, status: 403, reason: "Forbidden", gone: false, retry: false }],
  [{ status: 413, reason: "PayloadTooLarge" }, { ok: false, status: 413, reason: "PayloadTooLarge", gone: false, retry: false }],
  [{ status: 429, reason: "TooManyRequests" }, { ok: false, status: 429, reason: "TooManyRequests", gone: false, retry: true }],
  [{ status: 500, reason: "InternalServerError" }, { ok: false, status: 500, reason: "InternalServerError", gone: false, retry: true }],
  [{ status: 503, reason: "ServiceUnavailable" }, { ok: false, status: 503, reason: "ServiceUnavailable", gone: false, retry: true }],
  [{ status: 503, reason: "Shutdown" }, { ok: false, status: 503, reason: "Shutdown", gone: false, retry: true }],
  [{ status: 502 }, { ok: false, status: 502, reason: "Unknown", gone: false, retry: true }],
  [{ status: 410, reason: "<b>odd</b>" }, { ok: false, status: 410, reason: "Unknown", gone: true, retry: false }],
  ["fail", { ok: false, status: 502, reason: "apns_unreachable", gone: false, retry: true }],
  ["hang", { ok: false, status: 502, reason: "apns_unreachable", gone: false, retry: true }],
];

for (const [apple, want] of MAP) {
  const label = typeof apple === "string" ? apple : `${apple.status} ${apple.reason ?? "(no body)"}`;
  test(`APNs ${label} → ${want.ok ? "ok" : `${want.status} ${want.reason} gone=${want.gone} retry=${want.retry}`}`, async () => {
    net.apns.set(TOK.iphone, apple);
    const r = await send(env, [alertMsg(tA)]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results, [{ id: "m1", ...want }]);
  });
}

test("403 is never gone, whatever the reason", async () => {
  for (const reason of ["BadCertificate", "BadCertificateEnvironment", "Forbidden", "InvalidProviderToken", undefined]) {
    net.apns.set(TOK.iphone, { status: 403, reason });
    const r = await send(env, [alertMsg(tA)]);
    assert.equal(r.body.results[0].gone, false, String(reason));
  }
});

test("the spec's example batch: one result per message, in order", async () => {
  const expiredA = await ticketFor(TOK.iphone, { i: T0 - 61 * 86400 });
  net.apns.set(TOK.iphone, { status: 200, apnsId: "7F3A-M1" });
  net.apns.set(TOK.start, { status: 410, reason: "Unregistered" });
  net.apns.set(TOK.controls, { status: 503, reason: "ServiceUnavailable" });
  const r = await send(env, [
    alertMsg(tA, { id: "m1" }),
    activityMsg(tA, "start", { id: "m2" }),
    simpleMsg("widgets", expiredA, TOK.widgets, { id: "m3" }),
    simpleMsg("controls", tA, TOK.controls, { id: "m4" }),
  ]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { results: [
    { id: "m1", ok: true, apnsId: "7F3A-M1" },
    { id: "m2", ok: false, status: 410, reason: "Unregistered", gone: true, retry: false },
    { id: "m3", ok: false, status: 401, reason: "ticket_expired", gone: false, retry: false },
    { id: "m4", ok: false, status: 503, reason: "ServiceUnavailable", gone: false, retry: true },
  ] });
  assert.equal(apnsCalls().length, 3, "the expired ticket never reaches Apple");
});

test("ten messages go to APNs six at a time, answers in request order", async () => {
  // A Worker keeps 6 connections open; a 7th fetch would wait with its timeout running.
  let open = 0, most = 0, calls = 0, waiting = [];
  net.apnsDefault = () => new Promise((resolve) => {
    most = Math.max(most, ++open);
    calls++;
    waiting.push(() => { open--; resolve(new Response(null, { status: 200, headers: { "apns-id": "x" } })); });
    if (waiting.length === 6 || calls === 10) for (const w of waiting.splice(0)) w(); // answer only full rounds, then the rest
  });
  const msgs = Array.from({ length: 10 }, (_, i) => simpleMsg("widgets", tA, TOK.widgets, { id: "w" + i }));
  const r = await send(env, msgs);
  assert.equal(most, 6, "six in flight at once, never more");
  assert.deepEqual(r.body.results.map((x) => x.ok), Array(10).fill(true));
  assert.deepEqual(r.body.results.map((x) => x.id), msgs.map((m) => m.id));
});

test("a message waiting for a free slot doesn't spend its Apple timeout while it waits", async () => {
  // The harness relay gives Apple 200 ms and each answer takes 120 ms: two rounds
  // only fit if each message's timer starts with its own fetch, not with the batch.
  // (The 9 s send budget is Date-based and Date is frozen here.)
  net.apnsDefault = () => new Promise((resolve) => setTimeout(() => resolve(new Response(null, { status: 200, headers: { "apns-id": "x" } })), 120));
  const msgs = Array.from({ length: 10 }, (_, i) => simpleMsg("widgets", tA, TOK.widgets, { id: "t" + i }));
  const r = await send(env, msgs);
  assert.deepEqual(r.body.results.map((x) => x.ok), Array(10).fill(true));
});

test("the whole send answers inside 9 s (the watcher waits 10): what can't start in time comes back unsent, retry", async () => {
  // Apple takes 10 s over the first round of six, so the other four would push the
  // answer past the watcher's wait and it would resend six alerts Apple already took.
  let waiting = [];
  net.apnsDefault = () => new Promise((resolve) => {
    waiting.push(resolve);
    if (waiting.length === 6) {
      at(T0 + 10);
      for (const w of waiting.splice(0)) w(new Response(null, { status: 200, headers: { "apns-id": "x" } }));
    }
  });
  const msgs = Array.from({ length: 10 }, (_, i) => alertMsg(tA, { id: "b" + i }));
  const r = await send(env, msgs);
  const late = { ok: false, status: 502, reason: "apns_unreachable", gone: false, retry: true };
  assert.deepEqual(r.body.results.slice(0, 6).map((x) => x.ok), Array(6).fill(true));
  assert.deepEqual(r.body.results.slice(6), msgs.slice(6).map((m) => ({ id: m.id, ...late })));
  assert.equal(apnsCalls().length, 6);
  assert.equal(env.SEND_LIMIT.calls.length, 6, "the unsent four spent no rate limit");
});

/* ------------------------------------------------------------ field rules */

const BAD = (m) => ({ id: m && typeof m === "object" && typeof m.id === "string" && m.id.length >= 1 && m.id.length <= 16 ? m.id : null, ok: false, status: 400, reason: "bad_message", gone: false, retry: false });
const without = (o, k) => {
  const c = structuredClone(o);
  delete c[k];
  return c;
};
const withAlert = (over) => alertMsg(tA, { alert: { level: "active", sound: true, w: W, e: SEAL.e, ...over } });
const withActivity = (event, over) => {
  const m = activityMsg(tA, event);
  Object.assign(m.activity, over);
  for (const [k, v] of Object.entries(over)) if (v === undefined) delete m.activity[k];
  return m;
};

const BAD_MESSAGES = {
  "not an object": null,
  "a string": "m1",
  "an array": [alertMsg(tA)],
  "id empty": alertMsg(tA, { id: "" }),
  "id 17 characters": alertMsg(tA, { id: "x".repeat(17) }),
  "id a number": alertMsg(tA, { id: 7 }),
  "ticket missing": without(alertMsg(tA), "ticket"),
  "token uppercase": alertMsg(tA, { token: TOK.iphone.toUpperCase() }),
  "token 62 characters": alertMsg(tA, { token: "a1".repeat(31) }),
  "token 202 characters": alertMsg(tA, { token: "ab".repeat(101) }),
  "token odd length": alertMsg(tA, { token: TOK.iphone + "a" }),
  "token not hex": alertMsg(tA, { token: "zz".repeat(32) }),
  "env x": alertMsg(tA, { env: "x" }),
  "type unknown": alertMsg(tA, { type: "email" }),
  "alert priority 1": alertMsg(tA, { priority: 1 }),
  "alert priority missing": without(alertMsg(tA), "priority"),
  "alert priority as a string": alertMsg(tA, { priority: "10" }),
  "background priority 10": simpleMsg("background", tA, TOK.iphone, { priority: 10 }),
  "notice priority 5": simpleMsg("notice", tA, TOK.iphone, { priority: 5 }),
  "widgets priority 1": simpleMsg("widgets", tA, TOK.widgets, { priority: 1 }),
  "expires past now + 7 days": alertMsg(tA, { expires: T0 + 7 * 86400 + 1 }),
  "expires negative": alertMsg(tA, { expires: -1 }),
  "expires a fraction": alertMsg(tA, { expires: T0 + 0.5 }),
  "expires missing": without(alertMsg(tA), "expires"),
  "collapse 65 bytes": alertMsg(tA, { collapse: "c".repeat(65) }),
  "collapse empty": alertMsg(tA, { collapse: "" }),
  "collapse with a newline": alertMsg(tA, { collapse: "c1\nx" }),
  "collapse not ASCII": alertMsg(tA, { collapse: "c1·x" }),
  "collapse on a widget push": simpleMsg("widgets", tA, TOK.widgets, { collapse: COLLAPSE }),
  "alert object missing": without(alertMsg(tA), "alert"),
  "alert level critical": withAlert({ level: "critical" }),
  "alert sound missing": withAlert({ sound: undefined }),
  "alert sound a string": withAlert({ sound: "default" }),
  "alert w 7 characters": withAlert({ w: "w7Hk2pQ" }),
  "alert w with a dash": withAlert({ w: "w7Hk-pQa" }),
  "alert e over 3,400 characters": withAlert({ e: "A".repeat(3401) }),
  "alert e standard base64": withAlert({ e: "ab+/cd==" }),
  "alert e empty": withAlert({ e: "" }),
  "alert object on a widget push": simpleMsg("widgets", tA, TOK.widgets, { alert: { level: "active", sound: true, w: W, e: SEAL.e } }),
  "activity on an alert": alertMsg(tA, { activity: activityMsg(tA, "start").activity }),
  "activity missing": without(activityMsg(tA, "start"), "activity"),
  "activity event pause": withActivity("update", { event: "pause" }),
  "activity timestamp missing": withActivity("update", { timestamp: undefined }),
  "activity attributes missing on start": withActivity("start", { attributes: undefined }),
  "activity attributes on update": withActivity("update", { attributes: { watcher: W } }),
  "activity attributes over 512 bytes": withActivity("start", { attributes: { watcher: W, pad: "x".repeat(500) } }),
  "activity attributes an array": withActivity("start", { attributes: [W] }),
  "activity state missing": withActivity("update", { state: undefined }),
  "activity state over 2,000 bytes": withActivity("update", { state: { phase: "down", sealed: "x".repeat(2000) } }),
  "activity stale a fraction": withActivity("update", { stale: T0 + 0.5 }),
  "activity dismiss on start": withActivity("start", { dismiss: T0 + 60 }),
  "activity dismiss on update": withActivity("update", { dismiss: T0 + 60 }),
  "activity relevance 101": withActivity("start", { relevance: 101 }),
  "activity relevance negative": withActivity("start", { relevance: -1 }),
};

for (const [label, m] of Object.entries(BAD_MESSAGES)) {
  test(`bad_message: ${label}`, async () => {
    for (const l of Object.values(env).filter((v) => v && v.calls)) l.reset();
    const r = await send(env, [m]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results, [BAD(m)]);
    assert.equal(apnsCalls().length, 0, "never reaches Apple");
    assert.equal(env.SEND_LIMIT.calls.length, 0, "never touches a rate limit");
  });
}

test("edge values that are allowed", async () => {
  const ok = [
    alertMsg(tA, { id: "x".repeat(16), collapse: "c".repeat(64), expires: T0 + 7 * 86400 }),
    alertMsg(tA, { token: "ab".repeat(100) }), // a 200-character token
    withAlert({ e: "A".repeat(3400) }),
    withActivity("start", { relevance: 0, stale: undefined }),
    withActivity("start", { relevance: 55.5 }),
    withActivity("end", { dismiss: undefined }),
    { ...alertMsg(tA), extra: "ignored", v2field: { any: 1 } },
  ];
  ok[1].ticket = await ticketFor("ab".repeat(100));
  env.SEND_LIMIT.reset();
  const r = await send(env, ok);
  assert.deepEqual(r.body.results.map((x) => x.ok), ok.map(() => true), JSON.stringify(r.body.results));
});

test("one bad message never spoils the others in its request", async () => {
  env.SEND_LIMIT.reset();
  const r = await send(env, [alertMsg(tA, { id: "good1" }), alertMsg(tA, { id: "bad", priority: 7 }), simpleMsg("widgets", tA, TOK.widgets, { id: "good2" })]);
  assert.deepEqual(r.body.results.map((x) => [x.id, x.ok]), [["good1", true], ["bad", false], ["good2", true]]);
  assert.equal(apnsCalls().length, 2);
});

test("rejection order: a junk ticket costs no rate limit and no APNs call", async () => {
  env.SEND_LIMIT.reset();
  const r = await send(env, [alertMsg("pt1.junk.junk")]);
  assert.equal(r.body.results[0].reason, "ticket_invalid");
  assert.equal(env.SEND_LIMIT.calls.length, 0);
  assert.equal(apnsCalls().length, 0);
});

test("rejection order: a ticket that breaks the type rules costs no rate limit", async () => {
  env.SEND_LIMIT.reset();
  const r = await send(env, [alertMsg(tA, { token: TOK.ipad })]);
  assert.equal(r.body.results[0].reason, "ticket_mismatch");
  assert.equal(env.SEND_LIMIT.calls.length, 0);
});

test("results echo ids and keep order; a message without a valid id gets id null", async () => {
  env.SEND_LIMIT.reset();
  const r = await send(env, [alertMsg(tA, { id: "z" }), alertMsg(tA, { id: "" }), alertMsg(tA, { id: "a" })]);
  assert.deepEqual(r.body.results.map((x) => x.id), ["z", null, "a"]);
});

test("nowSec stays frozen for the suite", () => {
  assert.equal(nowSec(), T0);
});

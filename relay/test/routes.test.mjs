// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Routes: GET /, GET /v1/ping, 404, 405, headers on every response,
// no CORS on ticket/send, the 16 KB body limit, whole-request errors, and the
// one-line log that never carries a token, ticket, IP, receipt or ciphertext.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  COLLAPSE, SEAL, T0, TOK, W, alertMsg, apnsCalls, call, get, installFakeNetwork, logs, makeEnv, post, relay,
  resetNet, send, simpleMsg, ticketFor, useClock,
} from "./harness.mjs";

installFakeNetwork();
useClock(T0);
const env = await makeEnv();
beforeEach(() => {
  resetNet();
  for (const l of Object.values(env).filter((v) => v && v.calls)) l.reset();
});
const tA = await ticketFor(TOK.iphone);

const expectBase = (res, label) => {
  assert.equal(res.headers.get("cache-control"), "no-store", label);
  assert.equal(res.headers.get("x-relay-version"), "1", label);
};

test("GET / says what it is, in plain text", async () => {
  const r = await call(relay, env, get("/"));
  assert.equal(r.status, 200);
  assert.equal(r.text, "pingaling relay. Forwards alerts to Apple and keeps nothing.");
  assert.equal(r.res.headers.get("content-type"), "text/plain; charset=utf-8");
  expectBase(r.res);
});

test("GET /v1/ping: 204, empty, CORS and Timing-Allow-Origin open", async () => {
  const r = await call(relay, env, get("/v1/ping"));
  assert.equal(r.status, 204);
  assert.equal(r.text, "");
  assert.equal(r.res.headers.get("access-control-allow-origin"), "*");
  assert.equal(r.res.headers.get("timing-allow-origin"), "*");
  expectBase(r.res);
  assert.equal(apnsCalls().length, 0);
});

test("HEAD works on the two GET routes", async () => {
  assert.equal((await call(relay, env, get("/", "HEAD"))).status, 200);
  assert.equal((await call(relay, env, get("/v1/ping", "HEAD"))).status, 204);
});

test("unknown paths are 404", async () => {
  for (const path of ["/v1", "/v1/ping/", "/v1/Send", "/v2/send", "/favicon.ico", "/v1/send/x", "/index.html"]) {
    const r = await call(relay, env, get(path));
    assert.equal(r.status, 404, path);
    assert.deepEqual(r.body, { error: "not_found" }, path);
    expectBase(r.res, path);
  }
});

test("wrong methods are 405 with Allow", async () => {
  const cases = [
    ["/", "POST", "GET, HEAD"], ["/", "PUT", "GET, HEAD"], ["/v1/ping", "POST", "GET, HEAD"], ["/v1/ping", "OPTIONS", "GET, HEAD"],
    ["/v1/send", "GET", "POST"], ["/v1/send", "PUT", "POST"], ["/v1/send", "OPTIONS", "POST"], ["/v1/ticket", "GET", "POST"],
    ["/v1/ticket", "DELETE", "POST"],
  ];
  for (const [path, method, allow] of cases) {
    const r = await call(relay, env, new Request("https://relay.test" + path, { method }));
    assert.equal(r.status, 405, `${method} ${path}`);
    assert.deepEqual(r.body, { error: "method_not_allowed" });
    assert.equal(r.res.headers.get("allow"), allow);
    expectBase(r.res);
    assert.equal(r.res.headers.get("access-control-allow-origin"), null, "no CORS, even on a preflight");
  }
});

test("/v1/send and /v1/ticket send no CORS headers and are JSON, no-store, versioned", async () => {
  const rs = [
    await send(env, [alertMsg(tA)]),
    await call(relay, env, post("/v1/send", "{")),
    await call(relay, env, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }, { origin: "https://evil.example" })),
    await call(relay, env, post("/v1/ticket", "{")),
  ];
  for (const r of rs) {
    for (const [k] of r.res.headers) assert.equal(k.startsWith("access-control-") || k === "timing-allow-origin", false, k);
    assert.equal(r.res.headers.get("content-type"), "application/json; charset=utf-8");
    expectBase(r.res);
  }
});

/* --------------------------------------------------------- body limits */

test("413 too_large from Content-Length alone, before the body is read", async () => {
  for (const path of ["/v1/send", "/v1/ticket"]) {
    let touched = false;
    const fake = {
      url: "https://relay.test" + path,
      method: "POST",
      headers: new Headers({ "content-length": String(16 * 1024 + 1) }),
      get body() {
        touched = true;
        throw new Error("the body must not be read");
      },
    };
    const r = await call(relay, env, fake);
    assert.equal(r.status, 413, path);
    assert.deepEqual(r.body, { error: "too_large" });
    expectBase(r.res);
    assert.equal(touched, false);
  }
});

test("413 too_large for a streamed body with no Content-Length; reading stops just past 16 KB", async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(c) {
      pulled++;
      c.enqueue(new Uint8Array(1024).fill(0x20));
      if (pulled > 200) c.close();
    },
  });
  const req = new Request("https://relay.test/v1/send", { method: "POST", body: stream, duplex: "half" });
  assert.equal(req.headers.get("content-length"), null);
  const r = await call(relay, env, req);
  assert.equal(r.status, 413);
  assert.ok(pulled <= 20, `pulled ${pulled} KB`);
});

test("exactly 16 KB is accepted; one byte more is not", async () => {
  const body = (n) => {
    const base = JSON.stringify({ v: 1, messages: [alertMsg(tA)], pad: "" });
    return base.replace('"pad":""', `"pad":"${"x".repeat(n - base.length)}"`);
  };
  const ok = await call(relay, env, post("/v1/send", body(16 * 1024)));
  assert.equal(Buffer.byteLength(body(16 * 1024)), 16384);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.results[0].ok, true);
  const over = await call(relay, env, post("/v1/send", body(16 * 1024 + 1)));
  assert.equal(over.status, 413);
});

/* ------------------------------------------------- whole-request errors */

test("POST /v1/send: 400 bad_request for a request that isn't a batch", async () => {
  const msg = alertMsg(tA);
  const cases = {
    "not JSON": "{",
    "empty body": "",
    "invalid UTF-8": Buffer.from([0x7b, 0xff, 0x7d]),
    "a JSON array": "[]",
    "null": "null",
    "v missing": JSON.stringify({ messages: [msg] }),
    "v 2": JSON.stringify({ v: 2, messages: [msg] }),
    "no messages": JSON.stringify({ v: 1 }),
    "messages not an array": JSON.stringify({ v: 1, messages: msg }),
    "messages empty": JSON.stringify({ v: 1, messages: [] }),
    "11 messages": JSON.stringify({ v: 1, messages: Array.from({ length: 11 }, (_, i) => ({ ...msg, id: "m" + i })) }),
  };
  for (const [label, body] of Object.entries(cases)) {
    const r = await call(relay, env, new Request("https://relay.test/v1/send", { method: "POST", body }));
    assert.equal(r.status, 400, label);
    assert.deepEqual(r.body, { error: "bad_request" }, label);
  }
  assert.equal(apnsCalls().length, 0);
  const ten = await send(env, Array.from({ length: 10 }, (_, i) => ({ ...msg, id: "m" + i })));
  assert.equal(ten.status, 200, "10 is fine");
});

test("an unexpected failure is a bare 500 that leaks nothing", async () => {
  const e2 = await makeEnv();
  Object.defineProperty(e2, "BUNDLE_ID", { get() { throw new Error("internal detail " + TOK.iphone); } });
  const r = await call(relay, e2, post("/v1/send", { v: 1, messages: [alertMsg(tA)] }));
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: "server_error" });
  expectBase(r.res);
  assert.equal(r.text.includes("internal"), false);
});

/* -------------------------------------------------------------- logging */

test("one log line per request, counts only: never a token, ticket, IP, receipt, DeviceCheck token or ciphertext", async () => {
  logs.length = 0;
  const ip = "203.0.113.99";
  const dc = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
  const ticketRes = await call(relay, env, post("/v1/ticket", { v: 1, kind: "first", token: TOK.ipad, env: "p", dc }, { "cf-connecting-ip": ip }));
  const jws = "eyJhbGciOiJFUzI1NiJ9.eyJidW5kbGVJZCI6ImNvbS5leGFtcGxlIn0.c2lnbmF0dXJl";
  await call(relay, env, post("/v1/ticket", { v: 1, kind: "alerts", token: TOK.ipad, env: "p", jws }, { "cf-connecting-ip": ip }));
  await call(relay, env, post("/v1/send", { v: 1, messages: [
    alertMsg(tA), simpleMsg("widgets", tA, TOK.widgets), alertMsg("pt1.forged.ticket"), alertMsg(tA, { priority: 3 }),
  ] }, { "cf-connecting-ip": ip }));
  await call(relay, env, get("/v1/ping"));
  await call(relay, env, get("/"));
  await call(relay, env, get("/nope"));
  assert.equal(logs.length, 6, logs.join("\n"));
  assert.deepEqual(logs, [
    "relay ticket 200 first",
    "relay ticket 401 alerts",
    "relay send 200 n=4 alert:ok=1 widgets:ok=1 alert:401=1 alert:400=1",
    "relay ping 204",
    "relay root 200",
    "relay - 404",
  ]);
  const secrets = [TOK.iphone, TOK.ipad, TOK.widgets, tA, ...tA.split("."), ticketRes.body.ticket, ip, dc, jws, SEAL.e, COLLAPSE, W, "pt1."];
  for (const line of logs) for (const s of secrets) assert.equal(line.includes(s), false, `log line has ${s.slice(0, 12)}…`);
});

test("the clock is frozen at T0 for the suite", () => {
  assert.equal(Math.floor(Date.now() / 1000), T0);
});

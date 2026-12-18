// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Rate limits through fake Rate Limiting bindings. Zero storage: the
// counters are Cloudflare's per-location ones, faked here.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  FakeLimiter, T0, TOK, alertMsg, apnsCalls, at, call, dcCalls, installFakeNetwork, logs, makeEnv, post, relay, resetNet, send,
  simpleMsg, subject, ticketFor, useClock,
} from "./harness.mjs";
import { ipKey } from "../src/index.js";

installFakeNetwork();
useClock(T0);
let env;
beforeEach(async () => {
  resetNet();
  at(T0);
  env = await makeEnv();
});

const tenAlerts = (ticket, prefix) => Array.from({ length: 10 }, (_, i) => alertMsg(ticket, { id: `${prefix}${i}` }));
const reasons = (r) => r.body.results.map((x) => (x.ok ? "ok" : x.reason));

test("SEND_LIMIT: 30 messages a minute per device, every message counts once, keyed <env>:<s>", async () => {
  const t = await ticketFor(TOK.iphone);
  for (const p of ["a", "b", "c"]) assert.deepEqual(reasons(await send(env, tenAlerts(t, p))), Array(10).fill("ok"));
  const r = await send(env, [alertMsg(t, { id: "d" })]);
  assert.deepEqual(r.body.results, [{ id: "d", ok: false, status: 429, reason: "rate_limited", gone: false, retry: true }]);
  assert.equal(apnsCalls().length, 30, "the 31st never reaches Apple");
  const s = await subject(TOK.iphone);
  assert.deepEqual([...new Set(env.SEND_LIMIT.calls)], ["p:" + s]);
  assert.equal(env.SEND_LIMIT.calls.length, 31);
});

test("SEND_LIMIT: widget, control and Live Activity pushes count against the ticket's device too", async () => {
  const t = await ticketFor(TOK.iphone);
  env.SEND_LIMIT = new FakeLimiter(2);
  const r = await send(env, [simpleMsg("widgets", t, TOK.widgets), simpleMsg("controls", t, TOK.controls), alertMsg(t)]);
  assert.equal(reasons(r).filter((x) => x === "rate_limited").length, 1);
});

test("SEND_LIMIT: a sandbox ticket never spends a production device's budget", async () => {
  env.SEND_LIMIT = new FakeLimiter(1);
  const ts = await ticketFor(TOK.iphone, { e: "s" });
  assert.deepEqual(reasons(await send(env, [alertMsg(ts, { id: "s1", env: "s" }), alertMsg(ts, { id: "s2", env: "s" })])).sort(), ["ok", "rate_limited"]);
  assert.deepEqual(reasons(await send(env, [alertMsg(await ticketFor(TOK.iphone), { id: "p1" })])), ["ok"]);
  const s = await subject(TOK.iphone);
  assert.deepEqual([...new Set(env.SEND_LIMIT.calls)].sort(), ["p:" + s, "s:" + s]);
});

test("SEND_LIMIT: widget, control and Live Activity tokens also have a budget of their own, whatever the ticket", async () => {
  const tickets = await Promise.all([TOK.iphone, TOK.ipad, "ab".repeat(32)].map((t) => ticketFor(t)));
  env.SEND_LIMIT = new FakeLimiter(2);
  const msgs = tickets.map((t, i) => simpleMsg("widgets", t, TOK.widgets, { id: "w" + i }));
  assert.deepEqual(reasons(await send(env, msgs)).filter((x) => x === "ok").length, 2, "three tickets, one widget token: still 2");
  const w = await subject(TOK.widgets);
  assert.equal(env.SEND_LIMIT.calls.filter((k) => k === "d:p:" + w).length, 3);
  // alerts, background and notice go to the ticket's own device, so they get no second key
  env.SEND_LIMIT = new FakeLimiter(30);
  await send(env, [alertMsg(tickets[0])]);
  assert.deepEqual(env.SEND_LIMIT.calls, ["p:" + (await subject(TOK.iphone))]);
});

test("SEND_LIMIT: one device's limit never touches another's", async () => {
  const a = await ticketFor(TOK.iphone);
  const b = await ticketFor(TOK.ipad);
  env.SEND_LIMIT = new FakeLimiter(1);
  const r = await send(env, [alertMsg(a, { id: "a1" }), alertMsg(a, { id: "a2" }), alertMsg(b, { id: "b1", token: TOK.ipad })]);
  assert.equal(r.body.results.find((x) => x.id === "b1").ok, true);
  assert.equal(r.body.results.filter((x) => x.id.startsWith("a") && x.ok).length, 1);
});

test("FIRST_LIMIT: 3 a minute for a first-ping ticket, key f:<env>:<s>", async () => {
  const f = await ticketFor(TOK.iphone, { k: "f" });
  const r = await send(env, [1, 2, 3, 4].map((i) => alertMsg(f, { id: "f" + i })));
  assert.deepEqual(reasons(r).sort(), ["ok", "ok", "ok", "rate_limited"]);
  assert.deepEqual([...new Set(env.FIRST_LIMIT.calls)], ["f:p:" + (await subject(TOK.iphone))]);
  // a paid ticket for the same device never touches FIRST_LIMIT
  env.FIRST_LIMIT.reset();
  await send(env, [alertMsg(await ticketFor(TOK.iphone))]);
  assert.equal(env.FIRST_LIMIT.calls.length, 0);
});

test("NOTICE_LIMIT: 1 a minute, key n:<env>:<s>", async () => {
  const t = await ticketFor(TOK.iphone, { i: T0 - 65 * 86400 }); // expired, inside the grace
  const r = await send(env, [simpleMsg("notice", t, TOK.iphone, { id: "n1" }), simpleMsg("notice", t, TOK.iphone, { id: "n2" })]);
  assert.deepEqual(reasons(r).sort(), ["ok", "rate_limited"]);
  assert.deepEqual([...new Set(env.NOTICE_LIMIT.calls)], ["n:p:" + (await subject(TOK.iphone))]);
});

test("TICKET_LIMIT: 20 ticket calls a minute per IPv4 address or IPv6 /64", async () => {
  const req = (ip) => post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }, { "cf-connecting-ip": ip });
  for (let i = 0; i < 20; i++) assert.equal((await call(relay, env, req("203.0.113.7"))).status, 200, `call ${i + 1}`);
  const r = await call(relay, env, req("203.0.113.7"));
  assert.equal(r.status, 429);
  assert.deepEqual(r.body, { error: "rate_limited" });
  assert.equal((await call(relay, env, req("2001:db8::1"))).status, 200, "another IP is unaffected");
  // every address in one /64 shares a counter
  for (let i = 2; i <= 20; i++) assert.equal((await call(relay, env, req(`2001:db8:0:0:${i.toString(16)}::9`))).status, 200, `v6 call ${i}`);
  assert.equal((await call(relay, env, req("2001:0db8:0000:0000:ffff:1:2:3"))).status, 429, "21st from the same /64");
  assert.equal((await call(relay, env, req("2001:db8:0:1::1"))).status, 200, "the next /64 is separate");
  assert.deepEqual([...new Set(env.TICKET_LIMIT.calls)], ["203.0.113.7", "2001:db8:0:0::/64", "2001:db8:0:1::/64"]);
});

test("ipKey: IPv4 as is, IPv6 by /64, odd input kept whole", () => {
  for (const [ip, key] of [
    ["198.51.100.2", "198.51.100.2"],
    ["::ffff:198.51.100.2", "198.51.100.2"],
    ["2001:DB8::", "2001:db8:0:0::/64"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["fe80::1%en0", "fe80::1%en0"],
    ["::1", "0:0:0:0::/64"],
    ["1::2::3", "1::2::3"],
    ["", "unknown"],
    [null, "unknown"],
  ]) assert.equal(ipKey(ip), key, String(ip));
});

test("TICKET_LIMIT is checked before any Apple call", async () => {
  env.TICKET_LIMIT = new FakeLimiter(0);
  const r = await call(relay, env, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "p", dc: "QUJD" }, { "cf-connecting-ip": "198.51.100.2" }));
  assert.equal(r.status, 429);
  assert.equal(dcCalls().length, 0);
});

/* ------------------------------------------------- fail closed */

const broken = { limit: async () => { throw new Error("binding down"); } };
const odd = { limit: async () => ({}) };

test("a missing or failing limiter binding fails closed: 429 rate_limited with retry, Apple never asked, the log names it", async () => {
  const t = await ticketFor(TOK.iphone);
  for (const [label, b] of [["missing", undefined], ["throws", broken], ["no limit()", {}], ["odd answer", odd]]) {
    resetNet();
    logs.length = 0;
    const e2 = await makeEnv({ SEND_LIMIT: b });
    const r = await send(e2, [alertMsg(t)]);
    assert.deepEqual(r.body.results, [{ id: "m1", ok: false, status: 429, reason: "rate_limited", gone: false, retry: true }], label);
    assert.equal(apnsCalls().length, 0, label);
    assert.deepEqual(logs, ["relay send 200 n=1 alert:429=1 limit_down=SEND_LIMIT"], label);
  }
  // each binding a message uses: first-ping, notice, purchase
  const cases = [
    ["FIRST_LIMIT", alertMsg(await ticketFor(TOK.iphone, { k: "f" }))],
    ["NOTICE_LIMIT", simpleMsg("notice", t, TOK.iphone)],
    ["PURCHASE_LIMIT", alertMsg(await ticketFor(TOK.iphone, { p: "AAAAAAAAAAAAAAAA" }))],
  ];
  for (const [name, m] of cases) {
    logs.length = 0;
    const r = await send(await makeEnv({ [name]: broken }), [m]);
    assert.equal(r.body.results[0].reason, "rate_limited", name);
    assert.match(logs[0], new RegExp(` limit_down=${name}$`), name);
  }
  // a binding a message doesn't use can't block it: a ticket without p never asks PURCHASE_LIMIT
  const r = await send(await makeEnv({ PURCHASE_LIMIT: undefined, FIRST_LIMIT: undefined, NOTICE_LIMIT: undefined, TICKET_LIMIT: undefined, MINT_LIMIT: undefined }), [alertMsg(t)]);
  assert.equal(r.body.results[0].ok, true);
});

test("TICKET_LIMIT fails closed too: 429, nothing minted, the log names it, never the IP", async () => {
  logs.length = 0;
  const r = await call(relay, await makeEnv({ TICKET_LIMIT: broken }), post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "s" }, { "cf-connecting-ip": "203.0.113.7" }));
  assert.deepEqual([r.status, r.body], [429, { error: "rate_limited" }]);
  assert.deepEqual(logs, ["relay ticket 429 first limit_down=TICKET_LIMIT"]);
  assert.equal(logs[0].includes("203.0.113.7"), false);
});

/* ------------------------------------------------- per purchase */

test("PURCHASE_LIMIT: every ticket minted from one purchase shares one budget, key p:<tag>", async () => {
  const P = "QUJDREVGR0hJSktM"; // a purchase tag (16 base64url characters)
  env.PURCHASE_LIMIT = new FakeLimiter(4);
  // six tickets for six different tokens, all from the same purchase: still 4 messages a minute together
  const toks = Array.from({ length: 6 }, (_, i) => (i + 10).toString(16).repeat(64).slice(0, 64));
  const tickets = await Promise.all(toks.map((tok) => ticketFor(tok, { p: P })));
  const r = await send(env, tickets.map((t, i) => alertMsg(t, { id: "t" + i, token: toks[i] })));
  assert.deepEqual(reasons(r).filter((x) => x === "ok").length, 4);
  assert.deepEqual([...new Set(env.PURCHASE_LIMIT.calls)], ["p:" + P]);
  // another purchase has its own budget; a ticket minted before tags existed has none
  assert.deepEqual(reasons(await send(env, [alertMsg(await ticketFor(TOK.iphone, { p: "WFlaV1hZWldYWVpX" }))])), ["ok"]);
  env.PURCHASE_LIMIT.reset();
  await send(env, [alertMsg(await ticketFor(TOK.iphone))]);
  assert.equal(env.PURCHASE_LIMIT.calls.length, 0);
});

test("PURCHASE_LIMIT: widget, control and Live Activity pushes on a tagged ticket count against the purchase too", async () => {
  const t = await ticketFor(TOK.iphone, { p: "QUJDREVGR0hJSktM" });
  env.PURCHASE_LIMIT = new FakeLimiter(2);
  const r = await send(env, [simpleMsg("widgets", t, TOK.widgets), simpleMsg("controls", t, TOK.controls), alertMsg(t)]);
  assert.equal(reasons(r).filter((x) => x === "rate_limited").length, 1);
});

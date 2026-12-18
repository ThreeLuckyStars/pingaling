// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The ticket: every row of the rules table, every way a ticket is
// invalid, key rotation, and POST /v1/ticket's request errors.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mintKeyNumber, mintTicket, verifyTicket } from "../src/ticket.js";
import {
  T0, TOK, VECTOR, activityMsg, alertMsg, apnsCalls, at, b64u, call, dcCalls, installFakeNetwork, makeEnv, makeTicket,
  post, relay, resetNet, send, simpleMsg, subject, ticketFor, useClock,
} from "./harness.mjs";

installFakeNetwork();
useClock(T0);
const env = await makeEnv();
beforeEach(() => {
  resetNet();
  at(T0);
  for (const l of Object.values(env).filter((v) => v && v.calls)) l.reset();
});

const DAY = 86400;
const outcome = async (m) => {
  const r = await send(env, [m]);
  const x = r.body.results[0];
  return x.ok ? "ok" : `${x.status} ${x.reason}`;
};

// A message of each type for the iPhone (or, for unbound types, another token).
const msgFor = (type, ticket, token) => {
  if (type === "alert") return alertMsg(ticket, { token: token ?? TOK.iphone });
  if (type === "liveactivity") return activityMsg(ticket, "update", { token: token ?? TOK.activity });
  return simpleMsg(type, ticket, token ?? (type === "widgets" || type === "controls" ? TOK[type] : TOK.iphone));
};

/* ------------------------------------------------------- the rules table */

// [type, ticket kind, token hash must equal s, grace after x]
const RULES = [
  ["alert", ["a", "f"], true, 0],
  ["background", ["a"], true, 30],
  ["notice", ["a"], true, 30],
  ["widgets", ["a"], false, 0],
  ["controls", ["a"], false, 0],
  ["liveactivity", ["a"], false, 0],
];

for (const [type, kinds, bound, graceDays] of RULES) {
  test(`${type}: kinds ${kinds.join("/")}`, async () => {
    for (const k of ["a", "f"]) {
      const t = await ticketFor(TOK.iphone, { k });
      const want = kinds.includes(k) ? "ok" : "403 ticket_kind";
      assert.equal(await outcome(msgFor(type, t, type === "alert" || bound ? TOK.iphone : undefined)), want, `kind ${k}`);
      for (const l of [env.SEND_LIMIT, env.FIRST_LIMIT, env.NOTICE_LIMIT]) l.reset();
    }
  });

  test(`${type}: token ${bound ? "must" : "need not"} match the ticket's subject`, async () => {
    const t = await ticketFor(TOK.iphone);
    const other = "9f".repeat(32);
    assert.equal(await outcome(msgFor(type, t, other)), bound ? "403 ticket_mismatch" : "ok");
  });

  test(`${type}: accepted ${graceDays ? `up to ${graceDays} days` : "not at all"} after x`, async () => {
    const t = await ticketFor(TOK.iphone, { i: T0 - 60 * DAY, x: T0 }); // x is exactly now
    assert.equal(await outcome(msgFor(type, t)), "ok", "at x");
    for (const l of [env.SEND_LIMIT, env.NOTICE_LIMIT]) l.reset();
    at(T0 + 1);
    assert.equal(await outcome(msgFor(type, t)), graceDays ? "ok" : "401 ticket_expired", "one second past x");
    for (const l of [env.SEND_LIMIT, env.NOTICE_LIMIT]) l.reset();
    if (graceDays) {
      at(T0 + graceDays * DAY);
      assert.equal(await outcome(msgFor(type, t)), "ok", "last second of the grace");
      for (const l of [env.SEND_LIMIT, env.NOTICE_LIMIT]) l.reset();
    }
    at(T0 + graceDays * DAY + 1);
    assert.equal(await outcome(msgFor(type, t)), "401 ticket_expired", "past the grace");
  });
}

test("the ticket's environment must equal the message's env", async () => {
  const tp = await ticketFor(TOK.iphone, { e: "p" });
  const ts = await ticketFor(TOK.iphone, { e: "s" });
  assert.equal(await outcome(alertMsg(tp, { env: "s" })), "403 ticket_mismatch");
  assert.equal(await outcome(alertMsg(ts, { env: "p" })), "403 ticket_mismatch");
  assert.equal(await outcome(simpleMsg("widgets", ts, TOK.widgets)), "403 ticket_mismatch");
  assert.equal(await outcome(alertMsg(ts, { env: "s" })), "ok");
});

test("a first-ping ticket: alerts for 10 minutes, nothing else", async () => {
  const f = await ticketFor(TOK.iphone, { k: "f" });
  assert.equal(await outcome(alertMsg(f)), "ok");
  for (const type of ["background", "notice", "widgets", "controls", "liveactivity"]) {
    assert.equal(await outcome(msgFor(type, f)), "403 ticket_kind", type);
  }
  at(T0 + 601);
  assert.equal(await outcome(alertMsg(f)), "401 ticket_expired");
});

/* ------------------------------------------------------- invalid tickets */

test("ticket_invalid: every malformed, forged or unknown-key ticket, and none reaches Apple", async () => {
  const good = await ticketFor(TOK.iphone);
  const [, p64, sig] = good.split(".");
  const payload = JSON.parse(Buffer.from(p64, "base64url"));
  const forged = { ...payload, x: payload.x + 365 * DAY };
  const otherKey = b64u(new Uint8Array(32).fill(7));
  const cases = {
    "empty": "",
    "not a string": 42,
    "wrong prefix": "pt2." + p64 + "." + sig,
    "two parts": "pt1." + p64,
    "four parts": good + ".x",
    "payload not base64url": "pt1.@@@." + sig,
    "payload not JSON": "pt1." + b64u("nope") + "." + sig,
    "payload JSON null": await makeTicket(VECTOR.key, "null"),
    "signature not base64url": "pt1." + p64 + ".+/+/",
    "signature truncated": "pt1." + p64 + "." + sig.slice(0, 20),
    "signature from another key": await makeTicket(otherKey, JSON.stringify(payload)),
    "payload changed after signing": "pt1." + b64u(JSON.stringify(forged)) + "." + sig,
    "unknown r": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, r: 2 })),
    "r not a number": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, r: "1" })),
    "kind z": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, k: "z" })),
    "v 2": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, v: 2 })),
    "s too short": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, s: "abc" })),
    "e x": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, e: "x" })),
    "x a string": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, x: "soon" })),
    "p too short": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, p: "abc" })),
    "p a number": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, p: 1234567890123456 })),
    "p null": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, p: null })),
    "p on a first-ping ticket": await makeTicket(VECTOR.key, JSON.stringify({ ...payload, k: "f", p: "QUJDREVGR0hJSktM" })),
    "too long": "pt1." + "A".repeat(600) + "." + sig,
  };
  for (const [label, t] of Object.entries(cases)) {
    const m = alertMsg(t);
    if (typeof t !== "string") {
      // a non-string ticket is a field rule (bad_message), checked before the HMAC
      assert.equal(await outcome(m), "400 bad_message", label);
      continue;
    }
    assert.equal(await outcome(m), "401 ticket_invalid", label);
    assert.equal(await verifyTicket(env, t), null, label);
  }
  assert.equal(apnsCalls().length, 0);
});

/* --------------------------------------------------------------- rotation */

test("rotation: with TICKET_KEY_2 set, new tickets use r 2 and r 1 tickets keep working", async () => {
  const key2 = b64u(new Uint8Array(32).fill(0x22));
  const e2 = await makeEnv({ TICKET_KEY_2: key2 });
  assert.equal(mintKeyNumber(e2), 2);
  const { ticket } = await mintTicket(e2, { k: "a", s: VECTOR.s, e: "p", i: T0 });
  assert.equal(JSON.parse(Buffer.from(ticket.split(".")[1], "base64url")).r, 2);
  assert.ok(await verifyTicket(e2, ticket));
  assert.ok(await verifyTicket(e2, VECTOR.ticket), "r 1 still accepted");
  // once TICKET_KEY_1 is deleted, r 1 tickets are invalid
  const e3 = await makeEnv({ TICKET_KEY_1: undefined, TICKET_KEY_2: key2 });
  assert.equal(await verifyTicket(e3, VECTOR.ticket), null);
  assert.ok(await verifyTicket(e3, ticket));
});

test("a ticket key shorter than 32 bytes counts as not configured; padding and whitespace are tolerated", async () => {
  const short = await makeEnv({ TICKET_KEY_1: b64u(new Uint8Array(16).fill(1)) });
  assert.equal(mintKeyNumber(short), 0);
  assert.equal(await verifyTicket(short, VECTOR.ticket), null);
  const padded = await makeEnv({ TICKET_KEY_1: VECTOR.key + "=\n" });
  assert.ok(await verifyTicket(padded, VECTOR.ticket));
});

test("mint: k a lasts 60 days, k f 10 minutes; payload keys in spec order", async () => {
  const s = await subject(TOK.ipad);
  const a = await mintTicket(env, { k: "a", s, e: "s", i: T0 });
  const f = await mintTicket(env, { k: "f", s, e: "p", i: T0 });
  assert.equal(a.exp, T0 + 60 * DAY);
  assert.equal(f.exp, T0 + 600);
  assert.equal(Buffer.from(a.ticket.split(".")[1], "base64url").toString(),
    `{"v":1,"k":"a","s":"${s}","e":"s","i":${T0},"x":${T0 + 60 * DAY},"r":1}`);
  // with a purchase tag (every alerts ticket POST /v1/ticket mints since 2026-12): p comes last
  const tagged = await mintTicket(env, { k: "a", s, e: "p", i: T0, p: "QUJDREVGR0hJSktM" });
  assert.equal(Buffer.from(tagged.ticket.split(".")[1], "base64url").toString(),
    `{"v":1,"k":"a","s":"${s}","e":"p","i":${T0},"x":${T0 + 60 * DAY},"r":1,"p":"QUJDREVGR0hJSktM"}`);
  assert.equal((await verifyTicket(env, tagged.ticket)).p, "QUJDREVGR0hJSktM");
});

test("a ticket minted before purchase tags existed (no p) still checks out, for every push kind (rollout)", async () => {
  assert.equal((await verifyTicket(env, VECTOR.ticket)).p, undefined);
  const old = await ticketFor(TOK.iphone);
  for (const type of ["alert", "background", "notice", "widgets", "controls", "liveactivity"]) {
    assert.equal(await outcome(msgFor(type, old)), "ok", type);
  }
});

/* ---------------------------------------------- POST /v1/ticket: requests */

test("POST /v1/ticket: 400 bad_request for every malformed request", async () => {
  const base = { v: 1, kind: "alerts", token: TOK.iphone, env: "p", jws: "a.b.c" };
  const cases = {
    "not JSON": "{",
    "empty body": "",
    "a JSON array": [],
    "a JSON string": "\"hi\"",
    "v missing": { ...base, v: undefined },
    "v 2": { ...base, v: 2 },
    "kind missing": { ...base, kind: undefined },
    "kind gift": { ...base, kind: "gift" },
    "token missing": { ...base, token: undefined },
    "token 62 characters": { ...base, token: "a1".repeat(31) },
    "token 202 characters": { ...base, token: "ab".repeat(101) },
    "token uppercase": { ...base, token: TOK.iphone.toUpperCase() },
    "token not hex": { ...base, token: "zz".repeat(32) },
    "env missing": { ...base, env: undefined },
    "env production": { ...base, env: "production" },
    "jws missing": { ...base, jws: undefined },
    "jws empty": { ...base, jws: "" },
    "jws not a string": { ...base, jws: { a: 1 } },
    "first, p, dc missing": { v: 1, kind: "first", token: TOK.iphone, env: "p" },
    "first, p, dc not base64": { v: 1, kind: "first", token: TOK.iphone, env: "p", dc: "not base64!" },
    "first, p, dc a number": { v: 1, kind: "first", token: TOK.iphone, env: "p", dc: 5 },
  };
  for (const [label, body] of Object.entries(cases)) {
    const r = await call(relay, env, post("/v1/ticket", typeof body === "string" ? body : JSON.stringify(body)));
    assert.equal(r.status, 400, label);
    assert.deepEqual(r.body, { error: "bad_request" }, label);
  }
  assert.equal(env.TICKET_LIMIT.calls.length, 0, "malformed requests never touch the rate limit");
});

test("POST /v1/ticket: 500 server_error when no ticket key is configured (and Apple is never asked)", async () => {
  const e2 = await makeEnv({ TICKET_KEY_1: undefined });
  const r = await call(relay, e2, post("/v1/ticket", { v: 1, kind: "first", token: TOK.iphone, env: "p", dc: "QUJD" }));
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: "server_error" });
  assert.equal(r.text.includes("TICKET"), false);
  assert.equal(dcCalls().length, 0);
});

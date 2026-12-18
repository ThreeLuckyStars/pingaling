// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// caches.default stand-in: max-age and least recently used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryCache, cacheStorage } from "../caches.mjs";

const res = (body, maxAge, more = {}) => new Response(body, { headers: { "cache-control": maxAge == null ? "" : `max-age=${maxAge}`, ...more } });

test("match, put and delete, by Request or URL, as the watcher calls them", async () => {
  const c = new MemoryCache();
  const key = new Request("https://watcher.invalid/__live/devices");
  assert.equal(await c.match(key), undefined);
  await c.put(key, Response.json({ ok: true, n: 3 }, { headers: { "cache-control": "max-age=10" } }));
  const hit = await c.match(key);
  assert.deepEqual(await hit.json(), { ok: true, n: 3 });
  assert.equal(hit.headers.get("content-type"), "application/json");
  // Each match is a fresh body.
  assert.equal(await (await c.match("https://watcher.invalid/__live/devices")).text(), '{"ok":true,"n":3}');
  assert.equal(await c.delete(key), true);
  assert.equal(await c.delete(key), false);
  assert.equal(await c.match(key), undefined);
});

test("kept for max-age, never for no-store or private, GET only", async () => {
  let now = 1_000_000;
  const c = new MemoryCache({ now: () => now });
  await c.put("https://w/__login-fails/203.0.113.7", res("3", 900));
  now += 899_999;
  assert.equal(await (await c.match("https://w/__login-fails/203.0.113.7")).text(), "3");
  now += 1;
  assert.equal(await c.match("https://w/__login-fails/203.0.113.7"), undefined);
  await c.put("https://w/a", new Response("x", { headers: { "cache-control": "no-store, max-age=60" } }));
  await c.put("https://w/b", new Response("x", { headers: { "cache-control": "private, max-age=60" } }));
  await c.put("https://w/c", res("x", 0));
  for (const u of ["a", "b", "c"]) assert.equal(await c.match(`https://w/${u}`), undefined);
  await assert.rejects(c.put(new Request("https://w/p", { method: "POST" }), res("x", 60)), TypeError);
  await c.put("https://w/g", res("x", 60));
  assert.equal(await c.match(new Request("https://w/g", { method: "POST" })), undefined);
});

test("oldest-used out first, by count and by bytes", async () => {
  const c = new MemoryCache({ maxEntries: 3, maxBytes: 10 });
  await c.put("https://w/1", res("a", 60));
  await c.put("https://w/2", res("b", 60));
  await c.put("https://w/3", res("c", 60));
  await c.match("https://w/1");          // used: now the newest
  await c.put("https://w/4", res("d", 60));
  assert.equal(await c.match("https://w/2"), undefined, "least recently used went");
  for (const u of [1, 3, 4]) assert.ok(await c.match(`https://w/${u}`));
  await c.put("https://w/big", res("123456789", 60));   // 9 bytes: 1+1+1+9 > 10
  assert.equal(c.bytes <= 10, true);
  assert.ok(await c.match("https://w/big"));
  assert.equal(c.m.size, 2);
});

test("caches.open(name) is a store of its own", async () => {
  const caches = cacheStorage();
  const named = await caches.open("other");
  assert.equal(await caches.open("other"), named);
  await named.put("https://w/x", res("1", 60));
  assert.equal(await caches.default.match("https://w/x"), undefined);
  assert.ok(await named.match("https://w/x"));
});

test("keyed by path and query, never the host a client named (the wrong-key count can't be dodged)", async () => {
  const c = new MemoryCache();
  await c.put(new Request("https://100.64.0.7:8443/__login-fails/100.64.0.9"), new Response("8", { headers: { "cache-control": "max-age=600" } }));
  const other = await c.match(new Request("https://anything.example:8443/__login-fails/100.64.0.9"));
  assert.equal(await other.text(), "8");
  assert.equal(await c.match(new Request("https://100.64.0.7:8443/__login-fails/100.64.0.10")), undefined);
});

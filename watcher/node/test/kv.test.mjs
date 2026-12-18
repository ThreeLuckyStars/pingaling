// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// KV over SQLite: the calls as the watcher makes them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SqliteKV } from "../kv.mjs";
import { tmpDir } from "./util.mjs";

const fresh = (opts) => new SqliteKV(path.join(tmpDir(), "kv.sqlite"), opts);

test("get and put: text, json, arrayBuffer, stream, typed arrays", async () => {
  const kv = fresh();
  await kv.put("a", "héllo ✓");
  assert.equal(await kv.get("a"), "héllo ✓");
  assert.equal(await kv.get("a", "text"), "héllo ✓");
  assert.equal(await kv.get("a", { type: "text" }), "héllo ✓");
  await kv.put("j", JSON.stringify({ x: 1, y: [2] }));
  assert.deepEqual(await kv.get("j", "json"), { x: 1, y: [2] });
  assert.deepEqual(await kv.get("j", { type: "json" }), { x: 1, y: [2] });
  const bytes = new Uint8Array([0, 255, 1, 2, 0]);
  await kv.put("b", bytes.buffer);
  assert.deepEqual(new Uint8Array(await kv.get("b", "arrayBuffer")), bytes);
  await kv.put("t", bytes.subarray(1, 3));
  assert.deepEqual([...new Uint8Array(await kv.get("t", "arrayBuffer"))], [255, 1]);
  // A string read as bytes, and bytes read as text, as on Cloudflare.
  assert.deepEqual([...new Uint8Array(await kv.get("a", "arrayBuffer"))], [...new TextEncoder().encode("héllo ✓")]);
  assert.equal(await new Response(await kv.get("a", "stream")).text(), "héllo ✓");
  assert.equal(await kv.get("missing"), null);
  assert.equal(await kv.get("missing", "json"), null);
  await kv.put("a", "again");
  assert.equal(await kv.get("a"), "again");
  await kv.delete("a");
  await kv.delete("never-there");
  assert.equal(await kv.get("a"), null);
});

test("refuses what Cloudflare refuses", async () => {
  const kv = fresh();
  await assert.rejects(kv.get("a", "blob"), TypeError);
  await assert.rejects(kv.put("", "x"), TypeError);
  await assert.rejects(kv.put("k".repeat(513), "x"), TypeError);
  await kv.put("k".repeat(512), "x");
  await assert.rejects(kv.put("k", 5), TypeError);
  await assert.rejects(kv.put("k", null), TypeError);
  await assert.rejects(kv.put("k", "x", { expirationTtl: 30 }), TypeError);
});

test("expirationTtl and expiration: gone when due, listed with their time, swept", async () => {
  let now = Date.UTC(2026, 9, 26, 12, 0, 0);
  const kv = fresh({ now: () => now });
  await kv.put("cooldown", "1", { expirationTtl: 60 });
  await kv.put("abs", "1", { expiration: now / 1000 + 120 });
  await kv.put("keep", "1");
  assert.equal(await kv.get("cooldown"), "1");
  const listed = (await kv.list()).keys;
  assert.deepEqual(listed, [{ name: "abs", expiration: now / 1000 + 120 }, { name: "cooldown", expiration: now / 1000 + 60 }, { name: "keep" }]);
  now += 59_999;
  assert.equal(await kv.get("cooldown"), "1");
  now += 1;
  assert.equal(await kv.get("cooldown"), null, "due means gone");
  assert.deepEqual((await kv.list()).keys.map((k) => k.name), ["abs", "keep"]);
  assert.equal(kv.sweep(), 1);
  now += 60_000;
  assert.equal(await kv.get("abs"), null);
  assert.equal(kv.sweep(), 1);
  assert.equal(kv.sweep(), 0);
  assert.equal(await kv.get("keep"), "1");
  // A put without a TTL clears one an earlier put set.
  await kv.put("x", "1", { expirationTtl: 60 });
  await kv.put("x", "2");
  now += 3600_000;
  assert.equal(await kv.get("x"), "2");
});

test("list: prefix, byte order, limit and cursor", async () => {
  const kv = fresh();
  const names = ["test-cooldown:a1", "test-cooldown:a10", "test-cooldown:a2", "state", "src:nodes", "test-cooldownX", "Z", "é"];
  for (const n of names) await kv.put(n, "1");
  const all = (await kv.list()).keys.map((k) => k.name);
  assert.deepEqual(all, [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  const pre = await kv.list({ prefix: "test-cooldown:" });
  assert.deepEqual(pre.keys.map((k) => k.name), ["test-cooldown:a1", "test-cooldown:a10", "test-cooldown:a2"]);
  assert.equal(pre.list_complete, true);
  assert.equal(pre.cursor, undefined);
  const p1 = await kv.list({ prefix: "test-cooldown", limit: 2 });
  assert.deepEqual(p1.keys.map((k) => k.name), ["test-cooldown:a1", "test-cooldown:a10"]);
  assert.equal(p1.list_complete, false);
  assert.equal(typeof p1.cursor, "string");
  const p2 = await kv.list({ prefix: "test-cooldown", limit: 2, cursor: p1.cursor });
  assert.deepEqual(p2.keys.map((k) => k.name), ["test-cooldown:a2", "test-cooldownX"]);
  assert.equal(p2.list_complete, true);
  assert.deepEqual((await kv.list({ prefix: "nothing" })).keys, []);
  // A prefix is matched as text, not as a pattern.
  await kv.put("a%b", "1");
  await kv.put("axb", "1");
  assert.deepEqual((await kv.list({ prefix: "a%" })).keys.map((k) => k.name), ["a%b"]);
});

test("kept across a restart, and readable by a second, read-only reader (pair)", async () => {
  const file = path.join(tmpDir(), "kv.sqlite");
  const a = new SqliteKV(file);
  await a.put("appdevices", JSON.stringify({ v: 1, devices: {} }));
  const reader = new SqliteKV(file, { readOnly: true });
  assert.deepEqual(await reader.get("appdevices", "json"), { v: 1, devices: {} });
  await a.put("appdevices", JSON.stringify({ v: 1, devices: { x: { label: "iPhone", at: 1 } } }));
  assert.equal((await reader.get("appdevices", "json")).devices.x.label, "iPhone");
  await assert.rejects(reader.put("x", "1"));
  reader.close();
  a.close();
  const b = new SqliteKV(file);
  assert.equal((await b.get("appdevices", "json")).devices.x.label, "iPhone");
  assert.equal(fs.existsSync(file), true);
  b.close();
});

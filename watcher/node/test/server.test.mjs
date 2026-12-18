// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The adapter end to end: the real bundle behind HTTPS, the pin
// the app checks, the port, the 5-minute check and shutdown.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pinOf } from "../cert.mjs";
import { paths, readJson, readRun } from "../data.mjs";
import { start } from "../launcher.mjs";
import { allowedLocal, cloudVendor, readDmi } from "../platform.mjs";
import { runPair } from "../pair.mjs";
import { BODY_MAX, TooLarge, createServer, logPath, toRequest } from "../server.mjs";
import { BUNDLE, HOME, NODE_DIR, freePort, ifaces, quietLog, request, tmpDir } from "./util.mjs";

// Nothing here may reach the internet.
const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = async (u) => { throw new Error(`unexpected fetch ${u && (u.url || u)}`); }; });
after(() => { globalThis.fetch = realFetch; });

async function boot(opts = {}) {
  const dataDir = opts.dataDir || tmpDir();
  const w = await start({ dataDir, ifaces: () => HOME, log: quietLog, envPort: 0, ports: [await freePort()], ...opts });
  return { w, p: paths(dataDir), dataDir };
}
const bearer = (p) => ({ authorization: `Bearer ${readJson(p.secrets).watcherKey}` });

test("the bundle is the one the app uploads to Cloudflare, and imports nothing from cloudflare:", () => {
  const code = fs.readFileSync(BUNDLE, "utf8");
  assert.doesNotMatch(code, /(?:\bfrom\s*|\bimport\s*\(?\s*)["']cloudflare:/);
  assert.match(code, /export\s*\{[^}]*\bas default\b|export default/);
});

test("first start, hello over HTTPS with the pin pair prints, and pairing a device", async () => {
  const { w, p, dataDir } = await boot();
  try {
    const s = readJson(p.secrets);
    assert.equal(fs.statSync(p.secrets).mode & 0o777, 0o600);
    for (const k of ["watcherKey", "sessionSecret", "keyEncSecret"]) assert.match(s[k], /^[A-Za-z0-9_-]{43}$/);
    assert.match(s.watcherId, /^w_[A-Za-z0-9]{22}$/);
    assert.ok(fs.existsSync(p.ready));
    assert.equal(fs.statSync(p.kv).mode & 0o777, 0o600);

    const open = await request(w.port, "/api/v1/hello");
    assert.equal(open.status, 200);
    assert.deepEqual(open.json, { app: "pingaling-watcher", api: 1 });
    assert.equal(open.pin, pinOf(p), "served with the key the pin names");
    assert.equal(open.headers["strict-transport-security"], "max-age=31536000");

    // pair, as `docker exec … pair` runs it next to the server.
    const lines = [];
    const pairing = runPair({ dataDir, ifaces: () => HOME, out: (l) => lines.push(l), columns: 120, tty: false, pairWaitMs: 10_000, pollMs: 20 });
    await new Promise((r) => setTimeout(r, 100));
    const link = lines.join("\n").match(/https:\/\/www\.threeluckystars\.com\/pingaling\/pair#\S+/)[0];
    const q = new URLSearchParams(new URL(link).hash.slice(1));
    assert.equal(q.get("c"), open.pin, "the QR's pin is the served key's");
    assert.deepEqual(q.getAll("u"), [`https://100.64.0.7:${w.port}`, `https://[fd7a:115c:a1e0::7]:${w.port}`]);

    const hello = await request(w.port, "/api/v1/hello", { headers: { authorization: `Bearer ${q.get("k")}` } });
    assert.equal(hello.json.host, "docker");
    assert.equal(hello.json.install, "app");
    assert.equal(hello.json.image, "1.0.0");
    // Home, unless this test runs on a cloud provider's VM, as GitHub's runners are (Azure): the launcher reads the
    // machine's own firmware names (platform.mjs siteOf), and platform.test.mjs covers both with made-up ones.
    assert.equal(hello.json.site, cloudVendor(readDmi()) ? "cloud" : "home");
    assert.equal(hello.json.id, s.watcherId);
    assert.deepEqual(hello.json.addresses, q.getAll("u"), "the app's address list is the QR's: tailnet only");
    assert.equal(hello.json.capabilities.update, "none", "no push updates until the image takes them");
    assert.match(hello.json.build, /^[0-9a-f]{8}$/);

    const wrong = await request(w.port, "/api/v1/state", { headers: { authorization: "Bearer nope" } });
    assert.equal(wrong.status, 401);

    const paired = await request(w.port, "/api/v1/pair", { method: "POST", headers: bearer(p), body: { device: { id: "6f1c2a9e-1111-4222-8333-944455556666", label: "iPhone", platform: "ios", app: "1.1 (20)", os: "26.1" }, tz: "America/Chicago" } });
    assert.equal(paired.status, 200, paired.text);
    assert.deepEqual(paired.json.device, { id: "6f1c2a9e-1111-4222-8333-944455556666", label: "iPhone" });
    assert.equal(await pairing, 0);
    assert.equal(lines[lines.length - 1], "✓ Paired with iPhone.");

    // The page: no session is the sign-in page, as on Cloudflare.
    const page = await request(w.port, "/");
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, "/login");
  } finally {
    await w.stop();
  }
});

test("a connection that arrives at a LAN or public address is closed before TLS", async (t) => {
  const own = Object.values(os.networkInterfaces()).flat().map((i) => i.address).find((a) => !allowedLocal(a) && net.isIPv4(a) && !a.startsWith("169.254."));
  // The mechanism, on loopback: a server told to refuse it does.
  const { w } = await boot({ allow: (a) => !String(a).includes("127.0.0.1") });
  try {
    await assert.rejects(request(w.port, "/api/v1/hello"));
  } finally {
    await w.stop();
  }
  if (!own) return t.skip("no LAN or public address on this computer");
  const real = await boot();
  try {
    await assert.rejects(request(real.w.port, "/api/v1/hello", { host: own }), `refused at ${own}`);
    assert.equal((await request(real.w.port, "/api/v1/hello")).status, 200, "loopback still answers");
  } finally {
    await real.w.stop();
  }
});

test("port: the first free one, kept in run.json for good; PORT overrides", async () => {
  const dataDir = tmpDir();
  const [a, b, c] = [await freePort(), await freePort(), await freePort()];
  const busy = net.createServer();
  await new Promise((r) => busy.listen(a, r));
  let w = (await boot({ dataDir, ports: [a, b] })).w;
  assert.equal(w.port, b, "8443 taken, so the next");
  await w.stop();
  await new Promise((r) => busy.close(r));
  w = (await boot({ dataDir, ports: [a, b] })).w;
  assert.equal(w.port, b, "never moves, even with the first one free again");
  await w.stop();
  w = (await boot({ dataDir, ports: [a, b], envPort: c })).w;
  assert.equal(w.port, c);
  assert.equal(readRun(paths(dataDir)).port, b, "an override isn't kept");
  await w.stop();
  // Its saved port held by something else: a few tries, then a plain error.
  const holder = net.createServer();
  await new Promise((r) => holder.listen(b, r));
  await assert.rejects(boot({ dataDir, ports: [a, b], retryMs: 5 }), new RegExp(`Port ${b} is taken by something else`));
  await new Promise((r) => holder.close(r));
});

test("a tailnet address that appears later: reissued with the same key, served at once", async () => {
  let map = HOME;
  const { w, p } = await boot({ ifaces: () => map, addrEveryMs: 30 });
  try {
    const pin = pinOf(p);
    map = ifaces({ ...Object.fromEntries(Object.entries(HOME).map(([k, v]) => [k, v.map((i) => i.address)])), tailscale0: ["100.64.0.9", "fd7a:115c:a1e0::9"] });
    await new Promise((r) => setTimeout(r, 200));
    const r = await request(w.port, "/api/v1/hello");
    assert.equal(r.cert.checkIP("100.64.0.9"), "100.64.0.9");
    assert.equal(r.pin, pin);
    const hello = await request(w.port, "/api/v1/hello", { headers: bearer(p) });
    assert.deepEqual(hello.json.addresses, [`https://100.64.0.9:${w.port}`, `https://[fd7a:115c:a1e0::9]:${w.port}`]);
  } finally {
    await w.stop();
  }
});

test("a 5-minute check runs the watcher's scheduled() on SQLite (demo network, no fetch)", async () => {
  const { w } = await boot();
  try {
    await w.env.STATE.put("config", JSON.stringify({ v: 1, kind: "demo" }));
    await w.tick(Date.UTC(2026, 9, 26, 15, 3));
    const state = await w.env.STATE.get("state", "json");
    assert.ok(state && state.core, "state written");
    assert.ok(await w.env.STATE.get("recent", "json"), "recent written");
  } finally {
    await w.stop();
  }
});

test("stop waits for a check under way and its waitUntil", async () => {
  const dir = tmpDir();
  const stub = path.join(dir, "stub.mjs");
  fs.writeFileSync(stub, `export default {
    async fetch() { return new Response("ok"); },
    async scheduled(e, env, ctx) {
      ctx.waitUntil(new Promise((r) => setTimeout(r, 150)).then(() => { globalThis.__waited = e.scheduledTime; }));
      await new Promise((r) => setTimeout(r, 100));
      globalThis.__ticked = e.cron;
    },
  };`);
  const { w } = await boot({ bundle: stub });
  const running = w.tick(Date.UTC(2026, 9, 26, 15, 3));
  await w.stop();
  await running;
  assert.equal(globalThis.__ticked, "3-59/5 * * * *");
  assert.equal(globalThis.__waited, Date.UTC(2026, 9, 26, 15, 3));
});

test("the process: health check passes, SIGTERM exits 0", async () => {
  const dataDir = tmpDir();
  const port = await freePort();
  const env = { ...process.env, PINGALING_DATA: dataDir, PINGALING_BUNDLE: BUNDLE, PORT: String(port) };
  const child = spawn(process.execPath, [path.join(NODE_DIR, "launcher.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  const exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal })));
  for (let i = 0; i < 100 && !/is running on port/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(out, new RegExp(`pingaling watcher \\S+ \\(image 1\\.0\\.0\\) is running on port ${port}\\.`));
  assert.doesNotMatch(out, new RegExp(readJson(paths(dataDir).secrets).watcherKey), "no key in the log");
  const health = spawn(process.execPath, [path.join(NODE_DIR, "healthcheck.mjs")], { env });
  assert.equal(await new Promise((r) => health.on("exit", r)), 0);
  const t0 = Date.now();
  child.kill("SIGTERM");
  assert.deepEqual(await exited, { code: 0, signal: null });
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(fs.existsSync(paths(dataDir).ready), false);
  const sick = spawn(process.execPath, [path.join(NODE_DIR, "healthcheck.mjs")], { env });
  assert.equal(await new Promise((r) => sick.on("exit", r)), 1, "unhealthy once it's gone");
});

// Plain HTTP to 127.0.0.1, as Tailscale Serve passes each request on.
function plainRequest(port, pathname, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method, agent: false, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { text += c; });
      res.on("end", () => { let json = null; try { json = JSON.parse(text); } catch { json = null; } resolve({ status: res.statusCode, headers: res.headers, json, text }); });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const TS_NAME = "pingaling.tail-example.ts.net";
const magicDns = async (ip) => (ip === "100.64.0.7" ? [`${TS_NAME}.`] : []);

test("behind Tailscale Serve: plain HTTP on 127.0.0.1 only, no certificate, the name as its address", async () => {
  const port = await freePort();
  const { w, p } = await boot({ serve: true, envPort: port, reverse: magicDns });
  try {
    assert.equal(w.port, port);
    assert.equal(w.pin, null, "no pin: Tailscale holds a public certificate");
    assert.equal(fs.existsSync(p.key), false, "no key or certificate of its own");
    assert.equal(w.serveUrl, `https://${TS_NAME}`);
    assert.equal(readRun(p).serveUrl, `https://${TS_NAME}`, "kept for pair and the next start");
    assert.equal(readRun(p).port, port);
    assert.equal(w.server.address().address, "127.0.0.1", "loopback only");

    const open = await plainRequest(port, "/api/v1/hello", { headers: { host: TS_NAME, "x-forwarded-for": "100.64.0.20", "x-forwarded-proto": "https" } });
    assert.equal(open.status, 200);
    assert.deepEqual(open.json, { app: "pingaling-watcher", api: 1 });
    const hello = await plainRequest(port, "/api/v1/hello", { headers: { ...bearer(p), host: TS_NAME } });
    assert.deepEqual(hello.json.addresses, [`https://${TS_NAME}`], "the app's address list: the name, never an IP");
    assert.equal(hello.json.host, "docker");

    const paired = await plainRequest(port, "/api/v1/pair", { method: "POST", headers: { ...bearer(p), host: TS_NAME, origin: `https://${TS_NAME}` }, body: { device: { id: "6f1c2a9e-1111-4222-8333-944455556667", label: "iPhone", platform: "ios", app: "1.3 (1)", os: "26.1" }, tz: "America/Los_Angeles" } });
    assert.equal(paired.status, 200, paired.text);
  } finally {
    await w.stop();
  }
});

test("behind Tailscale Serve: PINGALING_URL names it, and MagicDNS isn't asked", async () => {
  let asked = 0;
  const { w } = await boot({ serve: true, envPort: await freePort(), envUrl: "https://watcher.example-tailnet.net", reverse: async () => { asked++; return []; } });
  try {
    assert.equal(w.serveUrl, "https://watcher.example-tailnet.net");
    assert.equal(asked, 0);
  } finally {
    await w.stop();
  }
});

test("behind Tailscale Serve: the forwarded address counts only from loopback", () => {
  const req = (remote, xff) => ({ url: "/api/v1/hello", method: "GET", headers: { host: TS_NAME, ...(xff ? { "x-forwarded-for": xff } : {}) }, rawHeaders: ["Host", TS_NAME, ...(xff ? ["X-Forwarded-For", xff] : [])], socket: { localAddress: "127.0.0.1", remoteAddress: remote } });
  assert.equal(toRequest(req("127.0.0.1", "100.64.0.20"), { forwarded: true }).headers.get("cf-connecting-ip"), "100.64.0.20");
  assert.equal(toRequest(req("::ffff:127.0.0.1", "203.0.113.1, 100.64.0.21"), { forwarded: true }).headers.get("cf-connecting-ip"), "100.64.0.21", "the last hop, Tailscale's");
  assert.equal(toRequest(req("100.64.0.30", "100.64.0.20"), { forwarded: true }).headers.get("cf-connecting-ip"), "100.64.0.30", "not from loopback: ignored");
  assert.equal(toRequest(req("127.0.0.1", "100.64.0.20")).headers.get("cf-connecting-ip"), "127.0.0.1", "not behind Serve: ignored");
  assert.equal(toRequest(req("127.0.0.1", "not-an-ip"), { forwarded: true }).headers.get("cf-connecting-ip"), "127.0.0.1");
  assert.equal(new URL(toRequest(req("127.0.0.1"), { forwarded: true }).url).origin, `https://${TS_NAME}`, "the page's own links use the name");
});

test("the process behind Tailscale Serve: health check over plain HTTP", async () => {
  const dataDir = tmpDir();
  const port = await freePort();
  const env = { ...process.env, PINGALING_DATA: dataDir, PINGALING_BUNDLE: BUNDLE, PORT: String(port), PINGALING_SERVE: "tailscale", PINGALING_URL: `https://${TS_NAME}` };
  const child = spawn(process.execPath, [path.join(NODE_DIR, "launcher.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  const exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal })));
  for (let i = 0; i < 100 && !/Reach it/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(out, new RegExp(`is running on port ${port} behind Tailscale Serve\\.`));
  assert.match(out, new RegExp(`Reach it on your tailnet at https://${TS_NAME.replace(/\./g, "\\.")}\\.`));
  const health = spawn(process.execPath, [path.join(NODE_DIR, "healthcheck.mjs")], { env });
  assert.equal(await new Promise((r) => health.on("exit", r)), 0);
  child.kill("SIGTERM");
  assert.deepEqual(await exited, { code: 0, signal: null });
});

test("request bodies stop at BODY_MAX: a stated length refused, a chunked one cut off", async () => {
  const { Readable } = await import("node:stream");
  const fake = (chunks, headers = {}) => Object.assign(Readable.from(chunks), {
    url: "/login", method: "POST", headers: { host: TS_NAME, ...headers }, rawHeaders: ["Host", TS_NAME],
    socket: { localAddress: "127.0.0.1", remoteAddress: "127.0.0.1" },
  });
  assert.throws(() => toRequest(fake([], { "content-length": String(BODY_MAX + 1) })), TooLarge);
  const mib = Buffer.alloc(1024 * 1024, 120);
  const over = toRequest(fake(Array.from({ length: 6 }, () => mib)));
  await assert.rejects(over.arrayBuffer(), "a chunked body past the cap");
  const under = toRequest(fake([Buffer.from("name=x")]));
  assert.equal(await under.text(), "name=x");
});

// A secret path never lands whole in the log, nor any query.
test("the 500 log cuts secret paths", async () => {
  const cases = {
    "https://w.example/c/AbCdEfGhIjKlMnOpQrStUv": "/c/AbCd...",
    "https://w.example/in/ZyXwVuTsRqPoNmLkJiHgFe/": "/in/ZyXw.../",
    "https://w.example/helper/Ab12Cd34": "/helper/Ab12...",
    "https://w.example/helper/enroll": "/helper/enroll",
    "https://w.example/api/v1/state?k=AbCdEfGh": "/api/v1/state",
    "not a url": "(no path)",
  };
  for (const [u, want] of Object.entries(cases)) assert.equal(logPath(u), want, u);
  const lines = [];
  const log = { ...quietLog, error: (s) => lines.push(String(s)) };
  const worker = { fetch: async () => { throw new Error("boom"); } };
  const server = createServer({ worker, env: {}, pending: new Set(), log, allow: () => true, plain: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: server.address().port, path: "/c/AbCdEfGhIjKlMnOpQrStUv?x=SeCrEt", agent: false }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
    });
    assert.equal(status, 500);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^GET \/c\/AbCd\.\.\.: Error: boom/);
    assert.doesNotMatch(lines[0], /EfGhIjKl|SeCrEt/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

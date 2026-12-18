// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Public mode (1.3.5, PINGALING_PUBLIC): the watcher on a public host, Fly.io,
// installed by the app into the person's own account. Fly's proxy ends HTTPS
// and passes plain HTTP to PORT; the secrets are the app's, from the host.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { adoptSecrets, dropRoot, envSecrets, paths, readJson, readRun } from "../data.mjs";
import { start } from "../launcher.mjs";
import { runPair } from "../pair.mjs";
import { publicMode, publicUrl } from "../platform.mjs";
import { toRequest } from "../server.mjs";
import { BUNDLE, NODE_DIR, freePort, ifaces, quietLog, tmpDir } from "./util.mjs";

const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = async (u) => { throw new Error(`unexpected fetch ${u && (u.url || u)}`); }; });
after(() => { globalThis.fetch = realFetch; });

const APP = "pingaling-x7k2qd";
const NAME = `${APP}.fly.dev`;
// What the app makes (WatcherInstaller's secrets, base64url) and sets as Fly's app secrets.
const SECRETS = {
  watcherKey: "kKkKkKkKkKkKkKkKkKkKkKkKkKkKkKkKkKkKkKkKk-_",
  sessionSecret: "sSsSsSsSsSsSsSsSsSsSsSsSsSsSsSsSsSsSsSsSs01",
  keyEncSecret: "eEeEeEeEeEeEeEeEeEeEeEeEeEeEeEeEeEeEeEeEe23",
  watcherId: "w_AbCdEfGhIjKlMnOpQrSt_-",
};
const ENV = { WATCHER_KEY: SECRETS.watcherKey, SESSION_SECRET: SECRETS.sessionSecret, KEY_ENC_SECRET: SECRETS.keyEncSecret, WATCHER_ID: SECRETS.watcherId };
// A Fly Machine: a private IPv4 and its 6PN IPv6 on eth0, no tailnet.
const FLY_IFACES = ifaces({ lo: ["127.0.0.1", "::1"], eth0: ["172.19.4.10", "fdaa:0:1234:a7b:1f:9a2c:5e11:2"] });

function plain(port, pathname, { method = "GET", headers = {}, body } = {}) {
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

test("publicMode and publicUrl: Fly's name for the app, PINGALING_URL first", () => {
  assert.equal(publicMode({}), null);
  assert.equal(publicMode({ PINGALING_PUBLIC: "0" }), null);
  assert.equal(publicMode({ PINGALING_PUBLIC: "fly" }), "fly");
  assert.equal(publicMode({ PINGALING_PUBLIC: "1", FLY_APP_NAME: APP }), "fly", "1 on a Fly Machine is Fly");
  assert.equal(publicMode({ PINGALING_PUBLIC: "yes" }), "public");
  assert.equal(publicMode({ PINGALING_PUBLIC: "docker" }), "public", "never the tailnet's kind");
  assert.equal(publicUrl({ FLY_APP_NAME: APP }), `https://${NAME}`);
  assert.equal(publicUrl({ FLY_APP_NAME: APP, PINGALING_URL: "https://watcher.example.net" }), "https://watcher.example.net");
  assert.equal(publicUrl({ PINGALING_URL: "http://watcher.example.net" }), null, "https only");
  assert.equal(publicUrl({ FLY_APP_NAME: "not a name" }), null);
  assert.equal(publicUrl({}), null);
});

test("envSecrets: all four or none; the environment's win over the file", () => {
  assert.equal(envSecrets({}), null);
  assert.deepEqual(envSecrets(ENV), SECRETS);
  assert.throws(() => envSecrets({ WATCHER_KEY: SECRETS.watcherKey }), /set all four, or none/);
  assert.throws(() => envSecrets({ ...ENV, KEY_ENC_SECRET: "short" }), /set all four, or none/);
  const p = paths(tmpDir());
  assert.equal(adoptSecrets(p, SECRETS).made, true);
  assert.deepEqual(readJson(p.secrets), SECRETS);
  assert.equal(fs.statSync(p.secrets).mode & 0o777, 0o600);
  assert.equal(adoptSecrets(p, SECRETS).made, false, "the same ones: left as they are");
  const other = { ...SECRETS, watcherKey: "zZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZz" };
  adoptSecrets(p, other);
  assert.equal(readJson(p.secrets).watcherKey, other.watcherKey);
});

test("on Fly: plain HTTP on every address, the app's secrets, hello says fly, and pairing a device", async () => {
  const dataDir = tmpDir();
  const port = await freePort();
  const w = await start({ dataDir, ifaces: () => FLY_IFACES, log: quietLog, envPort: port, pub: "fly", hostSecrets: SECRETS, install: "app", envUrl: `https://${NAME}` });
  const p = paths(dataDir);
  try {
    assert.equal(w.pub, "fly");
    assert.equal(w.pin, null, "no pin: Fly's edge holds a public certificate");
    assert.equal(fs.existsSync(p.key), false, "no key or certificate of its own");
    assert.equal(w.serveUrl, `https://${NAME}`);
    assert.deepEqual(readJson(p.secrets), SECRETS, "the app's secrets, on the volume for pair");
    assert.equal(readRun(p).port, port);
    assert.equal(w.server.address().address, "::", "every address: Fly's proxy comes in over its private network");
    assert.ok(fs.existsSync(p.ready));

    const open = await plain(port, "/api/v1/hello", { headers: { host: NAME, "fly-client-ip": "203.0.113.9", "x-forwarded-proto": "https" } });
    assert.equal(open.status, 200);
    assert.deepEqual(open.json, { app: "pingaling-watcher", api: 1 });
    const auth = { authorization: `Bearer ${SECRETS.watcherKey}`, host: NAME };
    const hello = await plain(port, "/api/v1/hello", { headers: auth });
    assert.equal(hello.status, 200, hello.text);
    assert.equal(hello.json.host, "fly", "hello names Fly, so a device paired by link knows where it runs");
    assert.equal(hello.json.install, "app", "the app updates it");
    assert.equal(hello.json.capabilities.update, "fly", "through Fly's API, never Cloudflare's");
    assert.equal(hello.json.id, SECRETS.watcherId);
    assert.equal(hello.json.image, "1.0.0");

    const paired = await plain(port, "/api/v1/pair", { method: "POST", headers: { ...auth, origin: `https://${NAME}` }, body: { device: { id: "6f1c2a9e-1111-4222-8333-944455556667", label: "iPhone", platform: "ios", app: "1.3.5 (1)", os: "26.1" }, tz: "America/Los_Angeles" } });
    assert.equal(paired.status, 200, paired.text);

    // Check-in links and incoming links work from anywhere here, not the tailnet only.
    const checkins = await plain(port, "/api/v1/checkins", { headers: auth });
    assert.equal(checkins.status, 200, checkins.text);
    assert.equal(checkins.json.tailnetOnly, undefined);
    assert.equal(checkins.json.base, `https://${NAME}/c/`);

    // A 5-minute check, as the timer runs it.
    await w.tick(Date.now());

    // pair for another device: the public name, no pin.
    const lines = [];
    const code = await runPair({ dataDir, ifaces: () => FLY_IFACES, out: (l) => lines.push(l), columns: 120, tty: false, pairWaitMs: 50, pollMs: 10, pub: "fly", envUrl: `https://${NAME}`, hostSecrets: true });
    assert.equal(code, 0);
    const link = lines.join("\n").match(/https:\/\/www\.threeluckystars\.com\/pingaling\/pair#\S+/)[0];
    const q = new URLSearchParams(new URL(link).hash.slice(1));
    assert.deepEqual(q.getAll("u"), [`https://${NAME}`]);
    assert.equal(q.get("c"), null);
    assert.equal(q.get("k"), SECRETS.watcherKey);
    assert.doesNotMatch(lines.join("\n"), /at home/i, "a public host is a data center");
    assert.equal(await runPair({ dataDir, argv: ["--new"], out: () => {}, pub: "fly", hostSecrets: true }), 2, "the host's secret can't change here");
    assert.equal(await runPair({ dataDir, argv: ["--addr", "100.64.0.7"], out: () => {}, pub: "fly" }), 2);
  } finally {
    await w.stop();
  }
});

test("on Fly: the client's address is Fly-Client-IP, believed only from Fly's private network", () => {
  const req = (remote, headers = {}) => ({ url: "/api/v1/hello", method: "GET", headers: { host: NAME, ...headers },
    rawHeaders: ["Host", NAME, ...Object.entries(headers).flat()], socket: { localAddress: "172.19.4.10", remoteAddress: remote } });
  const ip = (r, o = { edge: true, fly: true }) => toRequest(r, o).headers.get("cf-connecting-ip");
  assert.equal(ip(req("172.19.4.9", { "fly-client-ip": "203.0.113.9" })), "203.0.113.9");
  assert.equal(ip(req("fdaa:0:1234::3", { "fly-client-ip": "2001:db8::9" })), "2001:db8::9", "over 6PN");
  assert.equal(ip(req("172.19.4.9", { "x-forwarded-for": "198.51.100.1, 203.0.113.10" })), "203.0.113.10", "else X-Forwarded-For's last hop");
  assert.equal(ip(req("203.0.113.50", { "fly-client-ip": "203.0.113.9" })), "203.0.113.50", "straight from the internet: ignored");
  assert.equal(ip(req("172.19.4.9", { "fly-client-ip": "not-an-ip" })), "172.19.4.9");
  assert.equal(ip(req("172.19.4.9", { "fly-client-ip": "203.0.113.9" }), {}), "172.19.4.9", "not public mode: ignored");
  // Fly's header is believed on Fly.io only; another public host's proxy gives X-Forwarded-For.
  assert.equal(ip(req("172.19.4.9", { "fly-client-ip": "203.0.113.9" }), { edge: true }), "172.19.4.9", "another public host: Fly's header ignored");
  assert.equal(ip(req("172.19.4.9", { "fly-client-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.10" }), { edge: true }), "203.0.113.10", "its X-Forwarded-For instead");
  assert.equal(new URL(toRequest(req("172.19.4.9"), { edge: true }).url).origin, `https://${NAME}`, "the page's own links use the name");
});

test("on Fly, the process: secrets from the environment, health check over plain HTTP, half the secrets refused", async () => {
  const dataDir = tmpDir();
  const port = await freePort();
  const env = { ...process.env, PINGALING_DATA: dataDir, PINGALING_BUNDLE: BUNDLE, PORT: String(port), PINGALING_PUBLIC: "fly", FLY_APP_NAME: APP, PINGALING_INSTALL: "app", ...ENV };
  delete env.PINGALING_SERVE;
  delete env.PINGALING_URL;
  const child = spawn(process.execPath, [path.join(NODE_DIR, "launcher.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  const exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal })));
  for (let i = 0; i < 100 && !/Reach it/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(out, new RegExp(`is running on port ${port} behind Fly\\.io's HTTPS\\.`));
  assert.match(out, new RegExp(`Reach it at https://${NAME.replace(/\./g, "\\.")}\\.`));
  assert.deepEqual(readJson(paths(dataDir).secrets), SECRETS);
  const health = spawn(process.execPath, [path.join(NODE_DIR, "healthcheck.mjs")], { env });
  assert.equal(await new Promise((r) => health.on("exit", r)), 0);
  child.kill("SIGTERM");
  assert.deepEqual(await exited, { code: 0, signal: null });

  const half = spawn(process.execPath, [path.join(NODE_DIR, "launcher.mjs")], { env: { ...env, PINGALING_DATA: tmpDir(), KEY_ENC_SECRET: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  half.stderr.on("data", (d) => { err += d; });
  assert.equal(await new Promise((r) => half.on("exit", r)), 1);
  assert.match(err, /set all four, or none/);
});

test("dropRoot: only as root, the volume handed to the node user, then setgid and setuid", () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, "secrets.json"), "{}");
  assert.equal(dropRoot(dir, { proc: { getuid: () => 1000 } }), false, "not root: nothing changes");
  const calls = [];
  const chown = fs.chownSync, lchown = fs.lchownSync;
  fs.chownSync = (p, u, g) => calls.push(["chown", path.basename(p), u, g]);
  fs.lchownSync = (p, u, g) => calls.push(["lchown", path.basename(p), u, g]);
  try {
    const proc = { getuid: () => 0, setgroups: (g) => calls.push(["setgroups", g]), setgid: (g) => calls.push(["setgid", g]), setuid: (u) => calls.push(["setuid", u]) };
    assert.equal(dropRoot(dir, { proc }), true);
  } finally {
    fs.chownSync = chown;
    fs.lchownSync = lchown;
  }
  assert.deepEqual(calls, [["chown", path.basename(dir), 1000, 1000], ["lchown", "secrets.json", 1000, 1000], ["setgroups", [1000]], ["setgid", 1000], ["setuid", 1000]], "the group first, the user last");
});

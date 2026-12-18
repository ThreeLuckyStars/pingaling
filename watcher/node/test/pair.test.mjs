// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The pair command: what the QR and link carry.
import assert from "node:assert/strict";
import fs from "node:fs";
import https from "node:https";
import { test } from "node:test";
import { ensureCert, issue, newKey, pinOf } from "../cert.mjs";
import { ensureSecrets, paths, readJson, readRun, updateRun } from "../data.mjs";
import { SqliteKV } from "../kv.mjs";
import { PAIR_BASE, pairLink, probeServe, runPair } from "../pair.mjs";
import { cloudVendor, readDmi } from "../platform.mjs";
import { qrMatrix } from "../qr.mjs";
import { HOME, ifaces, tmpDir, unterminal } from "./util.mjs";

// A data folder as first start leaves it.
function started({ port = 8443 } = {}) {
  const p = paths(tmpDir());
  ensureSecrets(p);
  ensureCert(p, ["127.0.0.1", "::1"]);
  updateRun(p, { port });
  new SqliteKV(p.kv).close();
  fs.writeFileSync(p.ready, "now\n");
  return p;
}

async function pair(p, opts = {}) {
  const lines = [];
  const code = await runPair({ dataDir: p.dir, ifaces: () => HOME, out: (s) => lines.push(s), columns: 120, tty: false, pairWaitMs: 50, pollMs: 10, ...opts });
  const text = lines.join("\n");
  const link = (/https:\/\/www\.threeluckystars\.com\/pingaling\/pair#\S+/.exec(text) || [null])[0];
  return { code, lines, text, link };
}
// A cloud provider's VM never reads as home (platform.mjs siteOf goes by its firmware names), so the home notes
// can't show there: GitHub's runners are Azure VMs. platform.test.mjs covers that rule with made-up names.
const ON_CLOUD = cloudVendor(readDmi()) ? "this machine is a cloud provider's VM, which never reads as home" : false;
const params = (link) => [...new URLSearchParams(new URL(link).hash.slice(1))];

test("the link carries only v, k, c and the tailnet addresses", async () => {
  const p = started();
  const { code, link, text } = await pair(p);
  assert.equal(code, 0);
  assert.ok(link.startsWith(`${PAIR_BASE}#`));
  assert.deepEqual(params(link).map(([k]) => k), ["v", "k", "c", "u", "u"]);
  const q = new URLSearchParams(new URL(link).hash.slice(1));
  assert.equal(q.get("v"), "1");
  assert.equal(q.get("k"), readJson(p.secrets).watcherKey);
  assert.match(q.get("k"), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(q.get("c"), pinOf(p));
  assert.deepEqual(q.getAll("u"), ["https://100.64.0.7:8443", "https://[fd7a:115c:a1e0::7]:8443"]);
  assert.doesNotMatch(link, /192\.168|172\.17|fe80|127\.0/, "no LAN, Docker or loopback address");
  assert.equal(link, pairLink({ key: q.get("k"), pin: q.get("c"), urls: q.getAll("u") }));
  assert.match(text, /^✓ pingaling watcher is running\.\n {2}Scan this with the pingaling app:/);
  assert.match(text, /Or paste this link in the app:/);
  assert.match(text, /Waiting for your iPhone… \(Ctrl-C to stop\)/);
  assert.match(text, /Run pair again whenever you want to add a device\.$/);
});

test("the printed QR is the link", async () => {
  const p = started();
  const { lines, link } = await pair(p);
  const qr = lines.filter((l) => /^ {2}[█▀▄ ]+$/.test(l) && /[█▀▄]/.test(l)).map((l) => l.slice(2));
  const m = qrMatrix(link);
  const rows = unterminal(qr, { plain: true });
  for (let y = 0; y < m.length; y++) assert.deepEqual(rows[y + 2].slice(2, 2 + m.length), m[y]);
});

test("a home watcher says it stops with the power or internet and can't judge outside reachability", { skip: ON_CLOUD }, async () => {
  const home = await pair(started(), { inside: false });
  assert.match(home.text, /At home, it stops when your power or internet does, and it can't tell\n {2}whether your server answers from outside your home\./);
  const cloud = await pair(started(), { inside: false, ifaces: () => ifaces({ eth0: ["203.0.114.9"], tailscale0: ["100.64.0.7"] }) });
  assert.doesNotMatch(cloud.text, /At home/);
});

test("refuses a LAN address, even when asked", async () => {
  const p = started();
  for (const addr of ["192.168.1.20", "10.0.0.5", "fc00::1", "203.0.114.9"]) {
    const r = await pair(p, { argv: ["--addr", addr] });
    assert.equal(r.code, 1);
    assert.equal(r.link, null);
    assert.match(r.text, new RegExp(`pingaling pairs only over your tailnet, so it won't offer ${addr.replace(/\./g, "\\.")}\\.`));
  }
  assert.equal(readRun(p).addrs, undefined, "nothing kept");
});

test("--addr adds a tailnet address, kept for next time", async () => {
  const p = started();
  const r = await pair(p, { argv: ["--addr", "100.100.1.2"] });
  assert.deepEqual(new URLSearchParams(new URL(r.link).hash.slice(1)).getAll("u"), ["https://100.64.0.7:8443", "https://100.100.1.2:8443", "https://[fd7a:115c:a1e0::7]:8443"]);
  assert.deepEqual(readRun(p).addrs, ["100.100.1.2"]);
  const later = await pair(p, { ifaces: () => ifaces({ eth0: ["192.168.1.20"] }) });
  assert.deepEqual(new URLSearchParams(new URL(later.link).hash.slice(1)).getAll("u"), ["https://100.100.1.2:8443"]);
});

test("off the tailnet: says so, and offers nothing", async () => {
  const r = await pair(started(), { ifaces: () => ifaces({ lo: ["127.0.0.1"], eth0: ["192.168.1.20"], docker0: ["172.17.0.1"] }) });
  assert.equal(r.code, 1);
  assert.equal(r.link, null);
  assert.match(r.text, /This computer isn't on your tailnet yet/);
});

test("a narrow window gets the link and a hint, no broken code", async () => {
  const r = await pair(started(), { columns: 40 });
  assert.ok(r.link);
  assert.match(r.text, /Make the window wider to see the code\./);
  assert.ok(!r.lines.some((l) => /[█▀▄]/.test(l)));
});

test("color only on a terminal and without --plain", async () => {
  const p = started();
  assert.match((await pair(p, { tty: true })).text, /\x1b\[/);
  assert.doesNotMatch((await pair(p, { tty: true, argv: ["--plain"] })).text, /\x1b\[/);
  assert.doesNotMatch((await pair(p, { tty: false })).text, /\x1b\[/);
});

test("--new makes a new key and keeps the rest", async () => {
  const p = started();
  const before = readJson(p.secrets);
  const r = await pair(p, { argv: ["--new"] });
  const after = readJson(p.secrets);
  assert.notEqual(after.watcherKey, before.watcherKey);
  assert.equal(after.sessionSecret, before.sessionSecret);
  assert.equal(after.keyEncSecret, before.keyEncSecret);
  assert.equal(after.watcherId, before.watcherId);
  assert.equal(new URLSearchParams(new URL(r.link).hash.slice(1)).get("k"), after.watcherKey);
  assert.match(r.text, /Made a new pairing key\. Devices paired before need to pair again\./);
});

test("ends when a device pairs", async () => {
  const p = started();
  const kv = new SqliteKV(p.kv);
  await kv.put("appdevices", JSON.stringify({ v: 1, devices: { old: { label: "iPad", at: 1 } } }));
  const run = pair(p, { pairWaitMs: 5000 });
  await new Promise((r) => setTimeout(r, 100));
  await kv.put("appdevices", JSON.stringify({ v: 1, devices: { old: { label: "iPad", at: 1 }, new: { label: "iPhone", at: Date.now() } } }));
  const r = await run;
  kv.close();
  assert.equal(r.code, 0);
  assert.match(r.text, /✓ Paired with iPhone\.$/);
});

test("waits for first start, then gives up with where to look", async () => {
  const p = started();
  fs.rmSync(p.ready);
  const r = await pair(p, { readyWaitMs: 100 });
  assert.equal(r.code, 1);
  assert.match(r.text, /^Starting…\nThe watcher hasn't started\. See what it says with: docker logs pingaling$/);
});

test("unknown flags get the usage", async () => {
  const r = await pair(started(), { argv: ["--lan"] });
  assert.equal(r.code, 2);
  assert.match(r.text, /pair doesn't know "--lan"\.\nUsage: pair/);
});

// Behind Tailscale Serve (1.3): a data folder as the launcher leaves it there, with no certificate.
function startedServe({ serveUrl } = {}) {
  const p = paths(tmpDir());
  ensureSecrets(p);
  updateRun(p, { port: 8080, ...(serveUrl ? { serveUrl } : {}) });
  new SqliteKV(p.kv).close();
  fs.writeFileSync(p.ready, "now\n");
  return p;
}
const TS_NAME = "pingaling.tail-example.ts.net";
const magicDns = async (ip) => (ip === "100.64.0.7" ? [`${TS_NAME}.`] : []);
const answers = (r) => async () => r;

test("behind Tailscale Serve: the link is the name, with no pin, once the name answers with a trusted certificate", async () => {
  const p = startedServe();
  const probed = [];
  const probe = async (url, o) => { probed.push([url, o.via, o.key, o.watcherId]); return { ok: true }; };
  const r = await pair(p, { serve: true, reverse: magicDns, probe });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(params(r.link).map(([k]) => k), ["v", "k", "u"], "no c: iOS checks the certificate itself");
  const q = new URLSearchParams(new URL(r.link).hash.slice(1));
  assert.deepEqual(q.getAll("u"), [`https://${TS_NAME}`]);
  assert.equal(q.get("k"), readJson(p.secrets).watcherKey);
  assert.deepEqual(probed, [[`https://${TS_NAME}`, "100.64.0.7", readJson(p.secrets).watcherKey, readJson(p.secrets).watcherId]], "checked over the tailnet address, as this watcher");
  assert.match(r.text, new RegExp(`Checking https://${TS_NAME.replace(/\./g, "\\.")}`));
  assert.doesNotMatch(r.link, /100\.64|fd7a|192\.168/, "no address at all, only the name");
});

test("behind Tailscale Serve: no trusted certificate says to turn on HTTPS, and offers nothing", async () => {
  const r = await pair(startedServe(), { serve: true, reverse: magicDns, probe: answers({ ok: false, why: "cert" }), probeWaitMs: 30 });
  assert.equal(r.code, 1);
  assert.equal(r.link, null);
  assert.match(r.text, /has no trusted HTTPS certificate yet/);
  assert.match(r.text, /Turn on MagicDNS and HTTPS Certificates in your Tailscale admin console \(DNS page\)/);
  assert.match(r.text, /headscale 0\.30 or later/);
});

test("behind Tailscale Serve: nothing answering, or something else answering", async () => {
  const quiet = await pair(startedServe(), { serve: true, reverse: magicDns, probe: answers({ ok: false, why: "unreachable" }), probeWaitMs: 30 });
  assert.equal(quiet.code, 1);
  assert.match(quiet.text, /Nothing answers at https:\/\/pingaling\.tail-example\.ts\.net yet\./);
  assert.match(quiet.text, /docker compose logs tailscale/);
  let n = 0;
  const other = await pair(startedServe(), { serve: true, reverse: magicDns, probe: async () => { n++; return { ok: false, why: "other" }; }, probeWaitMs: 10_000 });
  assert.equal(other.code, 1);
  assert.equal(n, 1, "a wrong answer isn't waited on");
  assert.match(other.text, /Something other than this watcher answers/);
});

test("behind Tailscale Serve: waits for the name, uses the last one known, or says where to look", async () => {
  let up = false;
  setTimeout(() => { up = true; }, 40);
  const later = await pair(startedServe(), { serve: true, reverse: async (ip) => (up ? magicDns(ip) : []), probe: answers({ ok: true }) });
  assert.equal(later.code, 0);
  assert.match(later.text, /Waiting for this computer to join your tailnet…/);
  const kept = await pair(startedServe({ serveUrl: `https://${TS_NAME}` }), { serve: true, reverse: async () => [], probe: answers({ ok: true }) });
  assert.deepEqual(new URLSearchParams(new URL(kept.link).hash.slice(1)).getAll("u"), [`https://${TS_NAME}`]);
  const named = await pair(startedServe(), { serve: true, envUrl: "https://watcher.example-tailnet.net", reverse: magicDns, probe: answers({ ok: true }) });
  assert.deepEqual(new URLSearchParams(new URL(named.link).hash.slice(1)).getAll("u"), ["https://watcher.example-tailnet.net"]);
  const none = await pair(startedServe(), { serve: true, reverse: async () => [], probe: answers({ ok: true }), nameWaitMs: 30 });
  assert.equal(none.code, 1);
  assert.equal(none.link, null);
  assert.match(none.text, /Can't find this watcher's name on your tailnet\./);
  assert.match(none.text, /MagicDNS is on/);
});

test("behind Tailscale Serve: --addr isn't taken", async () => {
  const r = await pair(startedServe(), { serve: true, reverse: magicDns, probe: answers({ ok: true }), argv: ["--addr", "100.64.0.9"] });
  assert.equal(r.code, 2);
  assert.equal(r.link, null);
  assert.match(r.text, /doesn't take --addr/);
});

test("inside a container, home is a guess, so the note says if", { skip: ON_CLOUD }, async () => {
  const inside = await pair(started(), { inside: true });
  assert.match(inside.text, /If this computer is at home, the watcher stops when your power or internet\n {2}does, and it can't tell whether your server answers from outside your home\./);
  assert.doesNotMatch(inside.text, /^ {2}At home/m);
  const cloud = await pair(started(), { inside: true, ifaces: () => ifaces({ eth0: ["203.0.114.9"], tailscale0: ["100.64.0.7"] }) });
  assert.doesNotMatch(cloud.text, /at home/i);
});

test("probeServe trusts only public certificates: a self-signed one is a certificate problem", async () => {
  const key = newKey();
  const server = https.createServer({ key: key.export({ type: "pkcs8", format: "pem" }), cert: issue(key, ["127.0.0.1"]) }, (req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ app: "pingaling-watcher", api: 1 }));
  });
  server.on("tlsClientError", () => {});
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    assert.deepEqual(await probeServe(`https://${TS_NAME}:${port}`, { via: "127.0.0.1", key: "k" }), { ok: false, why: "cert" });
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.deepEqual(await probeServe(`https://${TS_NAME}:${port}`, { via: "127.0.0.1", key: "k", timeoutMs: 2000 }), { ok: false, why: "unreachable" });
});

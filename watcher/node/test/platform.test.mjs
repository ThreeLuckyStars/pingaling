// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Tailnet only: which addresses are served and offered.
import assert from "node:assert/strict";
import https from "node:https";
import { test } from "node:test";
import { ensureCert } from "../cert.mjs";
import { paths } from "../data.mjs";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { addrKind, allowedLocal, blockedAddr, certNotAfter, checkedLookup, cloudVendor, dnsName, embeddedV4, inContainer, localAddrs, namedUrl, readDmi, serveMode, siteOf, tailnetAddrs, tailnetName, targetFetch, tcpOpen, urlFor } from "../platform.mjs";
import http from "node:http";
import { HOME, ifaces, tmpDir } from "./util.mjs";

test("address kinds, edges included", () => {
  const cases = {
    "100.64.0.0": "tailnet", "100.64.0.7": "tailnet", "100.127.255.255": "tailnet", "::ffff:100.100.1.2": "tailnet",
    "fd7a:115c:a1e0::7": "tailnet", "fd7a:115c:a1e0:ab12:4843:cd96:6258:b240": "tailnet", "[fd7a:115c:a1e0::1]": "tailnet",
    "100.63.255.255": "public", "100.128.0.0": "public", "fd7a:115c:a1e1::1": "lan",
    "127.0.0.1": "loopback", "::1": "loopback", "::ffff:127.0.0.1": "loopback",
    "192.168.1.20": "lan", "10.0.0.5": "lan", "172.16.0.1": "lan", "172.31.255.255": "lan", "fc00::1": "lan", "fd00::5": "lan",
    "172.32.0.1": "public", "203.0.114.9": "public", "2001:db8::1": "public",
    "169.254.1.1": "other", "fe80::1%eth0": "other", "192.0.2.2": "other", "0.0.0.0": "other", "nonsense": "other", "": "other",
  };
  for (const [a, kind] of Object.entries(cases)) assert.equal(addrKind(a), kind, a);
});

test("connections are allowed only at a loopback or tailnet address", () => {
  for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "100.64.0.7", "::ffff:100.64.0.7", "fd7a:115c:a1e0::7"]) assert.equal(allowedLocal(a), true, a);
  for (const a of ["192.168.1.20", "::ffff:192.168.1.20", "10.0.0.5", "fc00::1", "203.0.114.9", "2001:db8::1", "172.17.0.1", "fe80::1", undefined]) assert.equal(allowedLocal(a), false, String(a));
});

test("the addresses offered: tailnet only, IPv4 first, at most four, never a LAN one", () => {
  const list = localAddrs(HOME);
  assert.deepEqual(tailnetAddrs(list), ["100.64.0.7", "fd7a:115c:a1e0::7"]);
  assert.deepEqual(tailnetAddrs(list, ["100.100.1.2", "192.168.1.20", "100.64.0.7"]), ["100.64.0.7", "100.100.1.2", "fd7a:115c:a1e0::7"]);
  assert.equal(tailnetAddrs(list, ["100.64.0.8", "100.64.0.9", "100.64.0.10"]).length, 4);
  assert.deepEqual(tailnetAddrs(localAddrs(ifaces({ eth0: ["192.168.1.20", "10.0.0.5"], lo: ["127.0.0.1"] }))), []);
  // An ISP's carrier-grade NAT (or NetBird) uses 100.64.0.0/10 too: Tailscale's own interface comes first, that last.
  const cgnat = localAddrs(ifaces({ eth0: ["100.72.1.9", "192.168.1.20"], tailscale0: ["100.101.2.3", "fd7a:115c:a1e0::3"] }));
  assert.deepEqual(tailnetAddrs(cgnat), ["100.101.2.3", "fd7a:115c:a1e0::3", "100.72.1.9"]);
  assert.deepEqual(tailnetAddrs(cgnat, ["100.101.9.9"]), ["100.101.2.3", "100.101.9.9", "fd7a:115c:a1e0::3", "100.72.1.9"]);
  assert.equal(urlFor("100.64.0.7", 8443), "https://100.64.0.7:8443");
  assert.equal(urlFor("fd7a:115c:a1e0::7", 8444), "https://[fd7a:115c:a1e0::7]:8444");
});

test("home or cloud: a public IPv4 address on a real interface", () => {
  assert.equal(siteOf(localAddrs(HOME), {}), "home");
  assert.equal(siteOf(localAddrs(ifaces({ eth0: ["203.0.114.9"], tailscale0: ["100.64.0.7"] })), {}), "cloud");
  assert.equal(siteOf(localAddrs(ifaces({ docker0: ["203.0.114.9"], "br-1a2b": ["198.51.99.1"], eth0: ["10.0.0.5"] })), {}), "home");
  assert.equal(siteOf(localAddrs(ifaces({ eth0: ["2001:db8::1", "192.168.1.20"] })), {}), "home", "IPv6 alone doesn't count");
});

test("home or cloud: a cloud provider's VM behind NAT is cloud", () => {
  const nat = localAddrs(ifaces({ eth0: ["172.31.20.5"], tailscale0: ["100.64.0.7"] }));
  for (const dmi of [
    { sys_vendor: "Amazon EC2", product_name: "t3.small" }, { sys_vendor: "Xen", bios_version: "4.11.amazon" },
    { sys_vendor: "Google", product_name: "Google Compute Engine" },
    { sys_vendor: "Microsoft Corporation", product_name: "Virtual Machine", chassis_asset_tag: "7783-7084-3265-9085-8269-3286-77" },
    { sys_vendor: "QEMU", chassis_asset_tag: "OracleCloud.com" }, { sys_vendor: "DigitalOcean", product_name: "Droplet" },
    { sys_vendor: "Hetzner", product_name: "vServer" }, { sys_vendor: "Vultr" }, { sys_vendor: "Alibaba Cloud", product_name: "Alibaba Cloud ECS" },
  ]) assert.equal(siteOf(nat, dmi), "cloud", JSON.stringify(dmi));
  for (const dmi of [
    {}, { sys_vendor: "Dell Inc.", product_name: "OptiPlex 7050" }, { sys_vendor: "QEMU", product_name: "Standard PC (Q35 + ICH9, 2009)" },
    { sys_vendor: "Microsoft Corporation", product_name: "Virtual Machine", chassis_asset_tag: "1234-5678" },
    { sys_vendor: "Raspberry Pi Foundation" }, { sys_vendor: "Synology" },
  ]) assert.equal(siteOf(nat, dmi), "home", JSON.stringify(dmi));
  assert.equal(cloudVendor({ sys_vendor: 7 }), false);
});

test("readDmi reads what's there and skips the rest", () => {
  const dir = path.join(tmpDir(), "dmi");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "sys_vendor"), "DigitalOcean\n");
  fs.writeFileSync(path.join(dir, "product_name"), "Droplet\n");
  assert.deepEqual(readDmi(dir), { sys_vendor: "DigitalOcean", product_name: "Droplet" });
  assert.deepEqual(readDmi(path.join(dir, "missing")), {});
});

test("certNotAfter reads a server's certificate date without trusting it", async () => {
  const p = paths(tmpDir());
  const { key, cert } = ensureCert(p, ["127.0.0.1"]);
  const server = https.createServer({ key: key.export({ type: "pkcs8", format: "pem" }), cert }, (_, res) => res.end());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const t = await certNotAfter(`https://127.0.0.1:${port}`);
  assert.equal(t, Date.parse(new (await import("node:crypto")).X509Certificate(cert).validTo));
  await new Promise((r) => server.close(r));
  assert.equal(await certNotAfter(`127.0.0.1:${port}`, { timeoutMs: 1000 }), null, "nothing there");
  assert.equal(await certNotAfter("::not a host::"), null);
});

// Sites & servers' port check: open resolves and sends nothing;
// a closed port rejects; a port that never answers times out.
test("tcpOpen: open, closed, and a timeout", async () => {
  let got = 0;
  const srv = net.createServer((c) => { c.on("data", () => got++); c.end(); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  await tcpOpen("127.0.0.1", port, { timeoutMs: 2000 });
  await new Promise((r) => srv.close(r));
  assert.equal(got, 0, "nothing sent");
  await assert.rejects(tcpOpen("127.0.0.1", port, { timeoutMs: 2000 }), (err) => err.code === "ECONNREFUSED");
  const never = () => { const s = new net.Socket(); setImmediate(() => {}); return s; };
  await assert.rejects(tcpOpen("192.0.2.1", 9, { timeoutMs: 50, connect: never }), (err) => err.name === "TimeoutError");
});

// A person's targets (Sites & servers, webhooks) reach only allowed addresses, checked as
// they connect. Never link-local or metadata; on a public host (Fly.io) nothing private either.
test("which addresses a person's targets may reach", () => {
  const never = ["169.254.169.254", "169.254.0.1", "0.0.0.0", "0.1.2.3", "100.100.100.200", "224.0.0.1", "255.255.255.255", "::", "fe80::1",
    "fec0::1", "fd00:ec2::254", "ff02::1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "[::ffff:a9fe:a9fe]", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1",
    "::a9fe:a9fe", "not an address", ""];
  for (const a of never) for (const pub of [false, true]) assert.equal(blockedAddr(a, pub), true, `${a} (${pub ? "public host" : "Docker"})`);
  const homeOnly = ["127.0.0.1", "127.1.2.3", "10.0.0.5", "172.16.4.1", "192.168.1.4", "100.64.0.7", "::1", "fd7a:115c:a1e0::1", "fdaa::2",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:192.168.1.4", "64:ff9b::c0a8:104", "2002:c0a8:104::1"];
  for (const a of homeOnly) assert.deepEqual([blockedAddr(a, false), blockedAddr(a, true)], [false, true], a);
  for (const a of ["203.0.114.7", "8.8.8.8", "2606:4700::1111", "2001:db8::1"]) assert.deepEqual([blockedAddr(a, false), blockedAddr(a, true)], [false, false], a);
  assert.equal(embeddedV4("::ffff:7f00:1"), "127.0.0.1");
  assert.equal(embeddedV4("2606:4700::1111"), "");
});

test("the lookup keeps only allowed addresses (DNS rebinding)", async () => {
  const fake = (map) => (host, o, cb) => cb(null, map[host] || []);
  const ask = (pub, host, opts, map) => new Promise((res) => checkedLookup(pub, fake(map))(host, opts, (err, a, f) => res(err ? { err: err.code } : { a, f })));
  const map = { "meta.example": [{ address: "169.254.169.254", family: 4 }], "mixed.example": [{ address: "10.0.0.5", family: 4 }, { address: "203.0.114.7", family: 4 }],
    "home.example": [{ address: "192.168.1.4", family: 4 }], "v6.example": [{ address: "::ffff:127.0.0.1", family: 6 }] };
  assert.deepEqual(await ask(false, "meta.example", {}, map), { err: "ERR_PINGALING_BLOCKED" }, "metadata, even at home");
  assert.deepEqual(await ask(false, "home.example", {}, map), { a: "192.168.1.4", f: 4 }, "Docker checks home addresses");
  assert.deepEqual(await ask(true, "home.example", {}, map), { err: "ERR_PINGALING_BLOCKED" }, "a public host doesn't");
  assert.deepEqual(await ask(true, "mixed.example", {}, map), { a: "203.0.114.7", f: 4 }, "the allowed one is used");
  assert.deepEqual(await ask(true, "v6.example", 6, map), { err: "ERR_PINGALING_BLOCKED" }, "an IPv4-mapped loopback");
  const all = await new Promise((res) => checkedLookup(true, fake(map))("mixed.example", { all: true }, (e, l) => res(l)));
  assert.deepEqual(all, [{ address: "203.0.114.7", family: 4 }]);
  const err = await new Promise((res) => checkedLookup(false, (h, o, cb) => cb(Object.assign(new Error("nx"), { code: "ENOTFOUND" })))("x.example", {}, (e) => res(e.code)));
  assert.equal(err, "ENOTFOUND", "DNS's own error stays");
});

test("targetFetch checks as it connects, follows no redirect, and streams", async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers["x-t"] || ""]);
    if (req.url === "/go") { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }); return res.end(); }
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => { res.writeHead(200, { "content-type": "text/plain", "set-cookie": "a=1" }); res.end(`hi ${body}`); });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  try {
    const home = targetFetch(false);
    let r = await home(`http://127.0.0.1:${port}/x`, { method: "POST", headers: { "x-t": "1" }, body: "yo", signal: AbortSignal.timeout(2000) });
    assert.deepEqual([r.status, await r.text(), r.headers.get("content-type")], [200, "hi yo", "text/plain"]);
    r = await home(`http://127.0.0.1:${port}/go`, { redirect: "manual" });
    assert.deepEqual([r.status, r.headers.get("location")], [302, "http://169.254.169.254/latest/meta-data/"], "the 3xx is the answer");
    assert.deepEqual(seen.map((x) => x[1]), ["/x", "/go"], "and nothing followed");
    // By name: a rebinding name pointing at the metadata service, or (on a public host) at home.
    const via = (pub, to) => targetFetch(pub, { lookup: checkedLookup(pub, (h, o, cb) => cb(null, [{ address: to, family: 4 }])) });
    r = await via(false, "127.0.0.1")(`http://rebind.example:${port}/n`);
    assert.equal(r.status, 200, "Docker: a home name is fine");
    await r.body.cancel();
    await assert.rejects(via(true, "127.0.0.1")(`http://rebind.example:${port}/n`), (e) => e.code === "ERR_PINGALING_BLOCKED");
    await assert.rejects(via(false, "169.254.169.254")(`http://rebind.example:${port}/n`), (e) => e.code === "ERR_PINGALING_BLOCKED");
    for (const u of [`http://127.0.0.1:${port}/`, `http://127.1:${port}/`, `http://2130706433:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`]) {
      await assert.rejects(targetFetch(true)(u), (e) => e.code === "ERR_PINGALING_BLOCKED", u);
    }
    await assert.rejects(targetFetch(false)("http://169.254.169.254/latest/meta-data/"), (e) => e.code === "ERR_PINGALING_BLOCKED");
    await assert.rejects(targetFetch(false)("http://[fd00:ec2::254]/"), (e) => e.code === "ERR_PINGALING_BLOCKED");
    await assert.rejects(targetFetch(false)("file:///etc/passwd"), TypeError);
    assert.equal(seen.length, 3, "none of those reached the server");
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("a port check with the guard", async () => {
  const srv = net.createServer((c) => c.end());
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  try {
    await tcpOpen("127.0.0.1", port, { timeoutMs: 2000, guard: { pub: false } });
    await assert.rejects(tcpOpen("127.0.0.1", port, { timeoutMs: 2000, guard: { pub: true } }), (e) => e.code === "ERR_PINGALING_BLOCKED");
    await assert.rejects(tcpOpen("[::ffff:127.0.0.1]", port, { timeoutMs: 2000, guard: { pub: true } }), (e) => e.code === "ERR_PINGALING_BLOCKED");
    await assert.rejects(tcpOpen("169.254.169.254", 80, { timeoutMs: 2000, guard: { pub: false } }), (e) => e.code === "ERR_PINGALING_BLOCKED");
    const rebind = (to) => ({ pub: true, lookup: (h, o, cb) => cb(null, [{ address: to, family: 4 }]) });
    await assert.rejects(tcpOpen("rebind.example", port, { timeoutMs: 2000, guard: rebind("127.0.0.1") }), (e) => e.code === "ERR_PINGALING_BLOCKED");
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("behind Tailscale Serve: the switch, names and PINGALING_URL", () => {
  for (const v of ["tailscale", "1", "true", "YES"]) assert.equal(serveMode({ PINGALING_SERVE: v }), true, v);
  for (const v of [undefined, "", "0", "no", "caddy"]) assert.equal(serveMode({ PINGALING_SERVE: v }), false, String(v));
  assert.equal(dnsName("Pingaling.Tail-Example.ts.net."), "pingaling.tail-example.ts.net");
  for (const bad of ["pingaling", "100.64.0.7", "-x.ts.net", "a..b", "", null]) assert.equal(dnsName(bad), null, String(bad));
  assert.equal(namedUrl("https://pingaling.tail-example.ts.net"), "https://pingaling.tail-example.ts.net");
  assert.equal(namedUrl("https://pingaling.tail-example.ts.net:8443/"), "https://pingaling.tail-example.ts.net:8443");
  for (const bad of ["http://pingaling.tail-example.ts.net", "https://100.64.0.7", "https://pingaling.tail-example.ts.net/x", "pingaling.tail-example.ts.net", ""]) {
    assert.equal(namedUrl(bad), null, bad);
  }
});

test("the tailnet name comes from MagicDNS, for a tailnet address only", async () => {
  const asked = [];
  const reverse = async (ip) => { asked.push(ip); return ["pingaling.tail-example.ts.net."]; };
  assert.equal(await tailnetName("100.64.0.7", { reverse }), "pingaling.tail-example.ts.net");
  assert.equal(await tailnetName("192.168.1.20", { reverse }), null);
  assert.deepEqual(asked, ["100.64.0.7"], "never asks about a LAN address");
  assert.equal(await tailnetName("100.64.0.7", { reverse: async () => { throw new Error("ENOTFOUND"); } }), null);
  assert.equal(await tailnetName("100.64.0.7", { reverse: async () => ["nope"] }), null);
  assert.equal(await tailnetName("100.64.0.7", { reverse: () => new Promise(() => {}), timeoutMs: 10 }), null, "a silent MagicDNS times out");
});

test("inside a container: Docker's and Podman's markers", () => {
  assert.equal(inContainer((f) => f === "/.dockerenv"), true);
  assert.equal(inContainer((f) => f === "/run/.containerenv"), true);
  assert.equal(inContainer(() => false), false);
});

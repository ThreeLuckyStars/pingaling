// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The helper's address digests against the watcher's own functions: addrKey
// (watcher/src/index.js) and digest16 (watcher/src/sources/merge.js). The
// watcher matches a browser's address and the phone's places to devices by
// these digests, so a single differing character anywhere breaks the map.
//   node helper/test/digest.mjs        (from the repo root)
// Two checks:
//  1. addrKey: the helper's own jq rule (JQ_DEFS, read out of the script)
//     gives the same key as the watcher's for every tricky address, public
//     or not, valid or not.
//  2. Digests: the real script, run with --print against a node store of
//     those addresses (test/stubs on PATH, nothing sent), puts exactly
//     digest16(EPSALT, addrKey(address)) in each device's ep, and the raw
//     address in eip.
// The watcher's src is imported from a copy, the way watcher/test/harness.mjs
// does, so nothing in the repo is touched. When index.js can't be imported
// as it stands (it imports files the build generates), addrKey is taken from
// index.js's own text, `export function addrKey(ip) {` to its closing brace,
// so it is still the watcher's exact code. Exit 0 when all match.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const helperDir = path.join(here, "..");
const repo = path.join(helperDir, "..");
const SCRIPT = path.join(helperDir, "pingaling-helper");
const STUBS = path.join(here, "stubs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pingaling-digest-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
fs.writeFileSync(path.join(tmp, "package.json"), '{"type":"module"}');
fs.cpSync(path.join(repo, "watcher", "src"), path.join(tmp, "src"), { recursive: true });
const { digest16 } = await import(path.join(tmp, "src", "sources", "merge.js"));
let addrKey, keyFrom;
try {
  ({ addrKey } = await import(path.join(tmp, "src", "index.js")));
  keyFrom = "imported from watcher/src/index.js";
} catch (err) {
  const text = fs.readFileSync(path.join(repo, "watcher", "src", "index.js"), "utf8");
  const f = text.match(/^export function addrKey\(ip\) \{\n[\s\S]*?^\}$/m);
  assert.ok(f, `index.js can't be imported (${err.code || err.message}) and its addrKey wasn't found in its text`);
  const line = text.slice(0, f.index).split("\n").length;
  addrKey = new Function(`${f[0].replace(/^export /, "")}\nreturn addrKey;`)();
  keyFrom = `read from watcher/src/index.js:${line}-${line + f[0].split("\n").length - 1} (index.js doesn't import on its own: ${err.code || err.message})`;
}
assert.equal(typeof addrKey, "function", "index.js exports addrKey");
assert.equal(typeof digest16, "function", "merge.js exports digest16");

let passed = 0;
const ok = (name) => { passed++; console.log(`  ok    ${name}`); };

// ------------------------------------------------------------- 1. addrKey
const TRICKY = [
  // IPv4
  "203.0.113.5", "198.51.100.255", "0.0.0.0", " 203.0.113.9 ", "203.000.113.005",
  // IPv6: ::, leading zeros, uppercase, lone 0 groups, :: at the start and the end
  "2001:db8::1", "2001:DB8::1", "2001:0db8:0000:0000:0000:0000:0000:0001", "2001:db8:0:0:1::", "2001:db8::",
  "::", "::1", "::2001:db8:1:2", "1::", "2001:0:0:0:0:0:0:0", "2001:db8:00a0:0b00::", "2001:DB8:A:B:C:D:E:F",
  "fe80::1", "fd7a:115c:a1e0::1", "3fff::abcd", "2001:db8:0:1::", "0:0:0:0:0:0:0:1", "2001:db8::0:1",
  "2001:db8:0::", "abcd:ef01:2345:6789:abcd:ef01:2345:6789", "2001:db8:1:2:3:4:5:6", "2001:00:000:0000::",
  "2001:db8:0000:0001::", "2001:0DB8:00A0:0000:1:2:3:4", "2600::", "2001:db8:a::b:c",
  // not addresses the watcher keys: both sides give ""
  "::ffff:203.0.113.5", "fe80::1%eth0", "not-an-ip", "", "1.2.3", "2001:db8::g", "a:::b", "1:2:3:4:5:6:7:8:9",
];

const src = fs.readFileSync(SCRIPT, "utf8");
const m = src.match(/^JQ_DEFS='\n([\s\S]*?)^'$/m);
assert.ok(m, "JQ_DEFS found in pingaling-helper");
const jqKeys = execFileSync("jq", ["-r", m[1] + "\n.[] | addrkey"], { input: JSON.stringify(TRICKY), encoding: "utf8" })
  .split("\n").slice(0, TRICKY.length);
for (const [i, a] of TRICKY.entries()) {
  assert.equal(jqKeys[i], addrKey(a), `addrKey(${JSON.stringify(a)}): helper ${JSON.stringify(jqKeys[i])}, watcher ${JSON.stringify(addrKey(a))}`);
}
ok(`addrKey: the helper's jq rule equals the watcher's on ${TRICKY.length} addresses (addrKey ${keyFrom})`);

// ------------------------------------------------- 2. digests, end to end
// Public addresses only: the helper reports nothing else.
const isPublic = (a) => (a.includes(":") ? /^[23]/.test(a) : !/^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./.test(a));
const pub = TRICKY.filter((a) => a === a.trim() && a && isPublic(a) && addrKey(a));
const endpoint = (a) => (a.includes(":") ? `[${a}]:41641` : `${a}:41641`);
const salt = crypto.randomBytes(16).toString("hex");

const nodes = pub.map((a, i) => ({ id: i + 1, addrs: [a] }));
// One device whose addresses all share a /64, written three ways: one digest.
nodes.push({ id: nodes.length + 1, addrs: ["2001:db8:5::1", "2001:DB8:5:0::2", "2001:0db8:0005:0000:ffff::3"] });
const list = nodes.map((n) => ({ id: n.id, name: `n${n.id}`, user: { name: "test" }, online: true, ip_addresses: [`100.64.9.${n.id}`] }));
const store = Object.fromEntries(nodes.map((n) => [String(n.id), { ID: n.id, Endpoints: n.addrs.map(endpoint), IsOnline: true }]));

const etc = path.join(tmp, "etc", "pingaling-helper");
fs.mkdirSync(etc, { recursive: true });
fs.mkdirSync(path.join(tmp, "state"), { recursive: true });
fs.mkdirSync(path.join(tmp, "log"), { recursive: true });
fs.mkdirSync(path.join(tmp, "work"), { recursive: true });
// An empty made-up system (PINGALING_HELPER_SYS, as run.sh uses): the helper never reads this machine's own /proc,
// which on Linux would start its memory counter.
fs.mkdirSync(path.join(tmp, "sys"), { recursive: true });
fs.writeFileSync(path.join(etc, "config"), `WATCHER='https://pingaling.example.workers.dev'\nNAME='test'\nEPSALT='${salt}'\nMETRICS='127.0.0.1:9090'\nLISTEN='127.0.0.1:8080'\nKIND='deb'\nCONTAINER=''\n`);
fs.writeFileSync(path.join(tmp, "list.json"), JSON.stringify(list));
fs.writeFileSync(path.join(tmp, "store.json"), JSON.stringify(store));

const out = execFileSync("/bin/bash", [SCRIPT, "--print"], {
  encoding: "utf8",
  env: {
    HOME: os.homedir(), PATH: `${STUBS}:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: path.join(tmp, "work"), LC_ALL: "C",
    PINGALING_HELPER_ETC: etc, PINGALING_HELPER_STATE: path.join(tmp, "state"),
    STUB_DIR: path.join(tmp, "log"), STUB_LIST: path.join(tmp, "list.json"), STUB_STORE: path.join(tmp, "store.json"),
    STUB_TS_STATUS: "1",
    PINGALING_HELPER_SYS: path.join(tmp, "sys"),
  },
});
const report = JSON.parse(out);
assert.equal(report.nodes.length, nodes.length, "every device reported");
for (const n of nodes) {
  const got = report.nodes.find((x) => x.id === String(n.id));
  const keys = [...new Set(n.addrs.map(addrKey))];
  const want = await Promise.all(keys.map((k) => digest16(salt, k)));
  assert.deepEqual(got.ep, want, `ep for ${n.addrs.join(", ")}`);
  assert.equal(got.eip, n.addrs[0], `eip for ${n.addrs[0]}`);
  assert.ok(got.ep.includes(await digest16(salt, addrKey(got.eip))), `eip's digest is in ep for ${got.eip}`);
}
ok(`digests: the script's ep equals digest16(EPSALT, addrKey(address)) for ${pub.length} public addresses and one shared /64`);
assert.ok(!fs.existsSync(path.join(tmp, "log", "post.1.json")) && !fs.readdirSync(path.join(tmp, "state")).length, "--print sent and wrote nothing");
ok("--print sent nothing and wrote no state");

console.log(`\n${passed} passed, 0 failed`);

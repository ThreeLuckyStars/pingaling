// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Release signing and the update feed:
//   node watcher/test/release.mjs
// Every key here is a throwaway made at test time in a temp folder, gone
// when the run ends. No key, real or test, is ever written into the repo.
// rel-9 builds the real bundle (the global wrangler, --dry-run) into a temp
// folder and is skipped where wrangler isn't installed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as S from "../scripts/signature.mjs";
import { signDist, build, MIN_APP, signHelper, generateHelper, helperKeys } from "../scripts/build.mjs";
import { checkFeed } from "../scripts/feed.mjs";
import { scrubPaths } from "../scripts/scrub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const W = path.join(here, "..");
const REPO = path.join(W, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pingaling-release-"));
// The throwaway keys' passphrase (a real key's is typed at the terminal).
const PASS = "test-only passphrase, never a real one";
process.env.PINGALING_RELEASE_PASSPHRASE = PASS;
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const PEM_HEAD = /-----BEGIN [A-Z ]*PRIV/;
const mode = (f) => fs.statSync(f).mode & 0o777;
const keyScript = (...args) => spawnSync(process.execPath, [path.join(REPO, "scripts", "release-key.mjs"), ...args], { encoding: "utf8" });
// A throwaway release key: its file (0600, in the temp folder), the key and
// its public half.
let n = 0;
function throwaway() {
  const file = path.join(tmp, `key-${++n}`, "ed25519.pem");
  const r = keyScript(file);
  assert.equal(r.status, 0, r.stderr);
  return { file, priv: S.loadPrivateKey(file), pub: r.stdout.trim() };
}
const { CONTRACT } = await import(path.join(W, "src", "version.js"));
const sampleManifest = (over = {}) => ({
  version: "1.0.14", api: CONTRACT, apiMin: 1, minApp: MIN_APP[CONTRACT], schema: 2,
  compatibilityDate: "2026-06-08", cron: "3-59/5 * * * *",
  sha256: "0".repeat(64), size: 3, date: "2026-11-02", minImage: "1.0.0",
  bindings: ["STATE", "CF_VERSION"], secrets: ["WATCHER_KEY", "SESSION_SECRET", "KEY_ENC_SECRET"],
  notes: ["Exit node alerts name the right device after a rename"], ...over,
});
// A release object for `m` (an object, or exact bytes), signed by `priv`.
function release(m, priv, kind = S.KIND.manifest) {
  const bytes = Buffer.isBuffer(m) ? m : Buffer.from(JSON.stringify(m, null, 2) + "\n");
  return S.releaseObject(bytes, S.sign(kind, bytes, priv));
}
const APP = { version: "1.0", api: CONTRACT };

// ================================================================ rel-1
// The key script: a 0700 folder and a 0600 PKCS#8 file outside the repo;
// stdout is the public key alone; never the private key on any stream; a
// second run changes nothing; a place inside the repo is refused.
{
  const file = path.join(tmp, "mac", ".pingaling-release", "ed25519.pem");
  const r = keyScript(file);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^[A-Za-z0-9+/]{43}=\n$/, "stdout is the public key, one line");
  const pem = fs.readFileSync(file, "utf8");
  assert.match(pem, PEM_HEAD, "a PKCS#8 PEM file");
  assert.match(pem, /^-----BEGIN ENCRYPTED PRIVATE KEY-----/, "locked with its passphrase");
  assert.equal(fs.readFileSync(S.pubFile(file), "utf8"), r.stdout, "its public half beside it");
  // Without the passphrase (no terminal, no variable) it doesn't open; with another, neither.
  const noPass = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import * as S from ${JSON.stringify(path.join(W, "scripts", "signature.mjs"))}; try { S.loadPrivateKey(${JSON.stringify(file)}); console.log("opened"); } catch (e) { console.log(e.message); }`],
    { encoding: "utf8", env: { ...process.env, PINGALING_RELEASE_PASSPHRASE: "" } });
  assert.match(noPass.stdout, /has a passphrase; sign at a terminal/);
  const wrong = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import * as S from ${JSON.stringify(path.join(W, "scripts", "signature.mjs"))}; try { S.loadPrivateKey(${JSON.stringify(file)}); console.log("opened"); } catch (e) { console.log(e.message); }`],
    { encoding: "utf8", env: { ...process.env, PINGALING_RELEASE_PASSPHRASE: "not the passphrase at all" } });
  assert.match(wrong.stdout, /that passphrase didn't open it/);
  // A short passphrase makes nothing.
  const short = spawnSync(process.execPath, [path.join(REPO, "scripts", "release-key.mjs"), path.join(tmp, "short", "k.pem")],
    { encoding: "utf8", env: { ...process.env, PINGALING_RELEASE_PASSPHRASE: "short" } });
  assert.equal(short.status, 1);
  assert.match(short.stderr, /12 or more characters/);
  assert.ok(!fs.existsSync(path.join(tmp, "short", "k.pem")));
  const body = pem.split("\n")[1];
  for (const out of [r.stdout, r.stderr]) {
    assert.doesNotMatch(out, PEM_HEAD);
    assert.ok(!out.includes(body), "the private key is never printed");
  }
  assert.equal(mode(file), 0o600);
  assert.equal(mode(path.dirname(file)), 0o700);
  assert.equal(S.publicKeyRaw(S.loadPrivateKey(file)), r.stdout.trim());
  const before = fs.statSync(file).mtimeMs;
  const again = keyScript(file);
  assert.equal(again.status, 0);
  assert.equal(again.stdout, r.stdout, "the same public key again");
  assert.match(again.stderr, /already/);
  assert.equal(fs.readFileSync(file, "utf8"), pem, "never overwritten");
  assert.equal(fs.statSync(file).mtimeMs, before);
  // An existing folder keeps its own mode (the script never chmods one).
  const shared = path.join(tmp, "shared");
  fs.mkdirSync(shared, { mode: 0o755 });
  fs.chmodSync(shared, 0o755);
  assert.equal(keyScript(path.join(shared, "k.pem")).status, 0);
  assert.equal(mode(shared), 0o755);
  for (const inside of [path.join(W, "release-test-key.pem"), path.join(REPO, "no-such-folder", "k.pem")]) {
    const bad = keyScript(inside);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /inside the repo/);
    assert.equal(bad.stdout, "");
    assert.ok(!fs.existsSync(inside));
  }
  assert.ok(!fs.existsSync(path.join(REPO, "no-such-folder")));
  console.log("ok rel-1 key script: 0600 file in a 0700 folder outside the repo, locked with a passphrase (none or a wrong one doesn't open it), only the public key on stdout, never overwritten, inside the repo refused");
}

// ================================================================ rel-2
// The signed-object format: Ed25519 over `pingaling-signed-v1:<kind>\n` and
// the exact bytes; anything changed, another kind or another key fails; bad
// encodings are refused, never thrown; RFC 8032's first test vector checks
// the raw-key form CryptoKit uses.
{
  const a = throwaway(), b = throwaway();
  const data = Buffer.from('{"version":"1.0.14"}\n');
  assert.deepEqual(S.message(S.KIND.manifest, data), Buffer.concat([Buffer.from("pingaling-signed-v1:watcher-manifest\n"), data]));
  assert.throws(() => S.message("anything", data), /unknown signature kind/);
  const sig = S.sign(S.KIND.manifest, data, a.priv);
  assert.equal(S.unbase64(sig, 64).length, 64);
  assert.ok(crypto.verify(null, S.message(S.KIND.manifest, data), S.publicKeyFromRaw(a.pub), Buffer.from(sig, "base64")), "plain Ed25519, no prehash");
  assert.equal(S.verify(S.KIND.manifest, data, sig, [a.pub]), a.pub);
  assert.equal(S.verify(S.KIND.manifest, data, sig + "\n", [a.pub]), a.pub, "a trailing newline (the .sig file) is fine");
  assert.equal(S.verify(S.KIND.manifest, data, sig, [b.pub, a.pub]), a.pub, "any listed key");
  assert.equal(S.verify(S.KIND.manifest, data, sig, [b.pub]), null, "another key");
  assert.equal(S.verify(S.KIND.manifest, data, sig, []), null, "no keys");
  assert.equal(S.verify(S.KIND.helper, data, sig, [a.pub]), null, "another kind");
  const flipped = Buffer.from(data); flipped[3] ^= 1;
  assert.equal(S.verify(S.KIND.manifest, flipped, sig, [a.pub]), null, "a changed byte");
  const badSig = Buffer.from(sig, "base64"); badSig[10] ^= 1;
  assert.equal(S.verify(S.KIND.manifest, data, badSig.toString("base64"), [a.pub]), null, "a changed signature");
  for (const junk of [undefined, 42, "", "not base64!", sig.slice(0, -4), sig.replace(/=$/, ""), Buffer.alloc(63).toString("base64"), sig.replace(/^./, (c) => (c === "A" ? "B" : "A")) + "  x"]) {
    assert.equal(S.verify(S.KIND.manifest, data, junk, [a.pub]), null, `junk signature ${junk}`);
  }
  assert.equal(S.verify(S.KIND.manifest, data, sig, ["short", a.pub]), a.pub, "a broken key in the list is skipped");
  assert.equal(S.unbase64("QQ"), null, "unpadded base64 refused");
  assert.equal(S.unbase64("QR=="), null, "non-canonical base64 refused");
  assert.equal(S.keyId(a.pub), crypto.createHash("sha256").update(Buffer.from(a.pub, "base64")).digest("hex").slice(0, 16));
  // RFC 8032 §7.1 TEST 1: its public key and its signature of the empty
  // message (the RFC's published values; no private key here).
  const rfcPub = Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex").toString("base64");
  const rfcSig = Buffer.from("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b", "hex");
  assert.ok(crypto.verify(null, Buffer.alloc(0), S.publicKeyFromRaw(rfcPub), rfcSig), "RFC 8032 TEST 1 verifies with the raw 32-byte key");
  console.log("ok rel-2 format: Ed25519 over the kind line and the exact bytes, 64-byte base64 signature, raw 32-byte keys (RFC 8032 TEST 1), every change refused");
}

// ================================================================ rel-3
// Reading the release key: outside the repo, owner-only, Ed25519.
{
  const a = throwaway();
  assert.equal(S.publicKeyRaw(S.loadPrivateKey(a.file)), a.pub);
  assert.throws(() => S.loadPrivateKey(path.join(tmp, "none.pem")), /no release key at .*node scripts\/release-key\.mjs/);
  // A stand-in repo around the key: refused, also through a link from outside.
  const fakeRepo = path.dirname(a.file);
  assert.throws(() => S.loadPrivateKey(a.file, { repo: fakeRepo }), /inside the repo/);
  const link = path.join(tmp, "link.pem");
  fs.symlinkSync(a.file, link);
  assert.throws(() => S.loadPrivateKey(link, { repo: fakeRepo }), /inside the repo/);
  assert.equal(S.publicKeyRaw(S.loadPrivateKey(link)), a.pub, "a link to a key outside the repo is fine");
  fs.chmodSync(a.file, 0o640);
  assert.throws(() => S.loadPrivateKey(a.file), /can be read by other users; run: chmod 600/);
  fs.chmodSync(a.file, 0o600);
  const x = path.join(tmp, "x25519.pem");
  fs.writeFileSync(x, crypto.generateKeyPairSync("x25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  assert.throws(() => S.loadPrivateKey(x), /not an Ed25519 key/);
  console.log("ok rel-3 key file: missing, inside the repo (also by a link), readable by others, or not Ed25519: each refused with what to do");
}

// ================================================================ rel-4
// The build's signing step on a dist folder of its own.
{
  const a = throwaway(), b = throwaway();
  const dist = path.join(tmp, "dist");
  fs.mkdirSync(dist);
  const text = JSON.stringify(sampleManifest(), null, 2) + "\n";
  fs.writeFileSync(path.join(dist, "manifest.json"), text);
  const s = signDist({ dist, key: a.file, keys: [] });
  assert.deepEqual([s.signed, s.pub, s.listed, s.id], [true, a.pub, false, S.keyId(a.pub)]);
  const sig = fs.readFileSync(path.join(dist, "manifest.json.sig"), "utf8");
  assert.match(sig, /^[A-Za-z0-9+/]{86}==\n$/, "manifest.json.sig: one line of base64");
  assert.equal(S.verify(S.KIND.manifest, Buffer.from(text), sig, [a.pub]), a.pub);
  const rel = JSON.parse(fs.readFileSync(path.join(dist, "release.json"), "utf8"));
  assert.deepEqual(Object.keys(rel), ["format", "manifest", "sig"]);
  assert.equal(Buffer.from(rel.manifest, "base64").toString("utf8"), text, "release.json carries manifest.json's exact bytes");
  assert.equal(rel.sig, sig.trim());
  assert.ok(S.openRelease(fs.readFileSync(path.join(dist, "release.json")), { keys: [a.pub], app: APP }).ok);
  assert.equal(signDist({ dist, key: a.file, keys: [b.pub, a.pub] }).listed, true, "a listed key");
  assert.throws(() => signDist({ dist, key: a.file, keys: [b.pub] }), /isn't a release key listed in watcher\/release-config.json/);
  const gone = () => ["manifest.json.sig", "release.json"].every((f) => !fs.existsSync(path.join(dist, f)));
  assert.ok(gone(), "a refused key leaves no stale signature");
  signDist({ dist, key: a.file, keys: [] });
  assert.deepEqual(signDist({ dist, key: null }), { signed: false, key: null });
  assert.ok(gone(), "unsigned on purpose: the old pair goes");
  assert.throws(() => signDist({ dist, key: path.join(tmp, "missing.pem"), keys: [] }), /no release key at/, "a key that was named must be there");
  assert.equal(S.DEFAULT_KEY, path.join(os.homedir(), ".pingaling-release", "ed25519.pem"));
  if (!fs.existsSync(S.DEFAULT_KEY) && !process.env.PINGALING_RELEASE_KEY) {
    assert.deepEqual(signDist({ dist, keys: [] }), { signed: false, key: S.DEFAULT_KEY }, "no key at the default place: unsigned");
    assert.throws(() => signDist({ dist, keys: [], required: true }), /no release key at/, "--sign: refused");
  }
  console.log("ok rel-4 build signing: manifest.json.sig and release.json from the exact bytes; an unlisted, missing or named-but-gone key refused; no stale pair left");
}

// ================================================================ rel-5
// openRelease, the app's steps: format, signature, manifest, minApp.
{
  const a = throwaway(), b = throwaway();
  const keys = [a.pub];
  const good = release(sampleManifest(), a.priv);
  const ok = S.openRelease(good, { keys, app: APP });
  assert.equal(ok.ok, true);
  assert.equal(ok.manifest.version, "1.0.14");
  assert.equal(ok.key, a.pub);
  assert.ok(S.openRelease(Buffer.from(good), { keys }).ok, "bytes or text; no app given: no minApp check");
  // minApp: an app never takes a watcher that needs a newer app.
  const newer = release(sampleManifest({ minApp: "1.1" }), a.priv);
  assert.deepEqual([S.openRelease(newer, { keys, app: APP }).why, S.openRelease(newer, { keys, app: APP }).manifest.minApp], ["needs_newer_app", "1.1"]);
  assert.ok(S.openRelease(newer, { keys, app: { version: "1.1", api: CONTRACT } }).ok);
  assert.ok(S.openRelease(newer, { keys, app: { version: "1.10", api: CONTRACT } }).ok, "1.10 is after 1.1");
  assert.equal(S.openRelease(newer, { keys, app: { version: "1.0.9", api: CONTRACT } }).why, "needs_newer_app");
  const contract = release(sampleManifest({ api: CONTRACT + 1, minApp: "1.0" }), a.priv);
  assert.equal(S.openRelease(contract, { keys, app: APP }).why, "needs_newer_app", "a contract the app doesn't speak, whatever minApp says");
  // The signature covers the exact bytes.
  const r = JSON.parse(good);
  const changed = Buffer.from(r.manifest, "base64").toString("utf8").replace('"minApp": "1.0"', '"minApp": "0.9"');
  assert.equal(S.openRelease(JSON.stringify({ ...r, manifest: Buffer.from(changed).toString("base64") }), { keys, app: APP }).why, "signature");
  const reserialized = JSON.stringify(JSON.parse(Buffer.from(r.manifest, "base64").toString("utf8")));
  assert.equal(S.openRelease(JSON.stringify({ ...r, manifest: Buffer.from(reserialized).toString("base64") }), { keys }).why, "signature", "the same fields in other bytes");
  assert.equal(S.openRelease(release(sampleManifest(), b.priv), { keys }).why, "signature", "another key");
  assert.equal(S.openRelease(release(sampleManifest(), a.priv, S.KIND.helper), { keys }).why, "signature", "signed as another kind");
  assert.equal(S.openRelease(good, { keys: [] }).why, "signature", "no trusted key: nothing verifies");
  for (const [bad, why] of [["", "format"], ["[]", "format"], ["null", "format"], ["{", "format"], [JSON.stringify({ ...r, format: 2 }), "format"], [JSON.stringify({ format: 1, sig: r.sig }), "signature"], [JSON.stringify({ ...r, manifest: 7 }), "signature"]]) {
    assert.equal(S.openRelease(bad, { keys }).why, why, `${bad.slice(0, 30)} → ${why}`);
  }
  // Signed, but not a manifest the app can use.
  for (const over of [{ version: "1.0" }, { api: 0 }, { apiMin: 2, api: 1 }, { minApp: "one" }, { sha256: "ABC" }, { size: 0 }, { size: S.BUNDLE_MAX + 1 }, { notes: ["a", "b", "c", "d"] }, { notes: ["See https://example.com"] }, { notes: ["<b>new</b>"] }, { bindings: "STATE" }, { minImage: "1" }, { cron: "" }]) {
    assert.equal(S.openRelease(release(sampleManifest(over), a.priv), { keys }).why, "manifest", JSON.stringify(over));
  }
  assert.equal(S.openRelease(release(Buffer.from("not json"), a.priv), { keys }).why, "manifest");
  assert.deepEqual(["1.0", "1.0.0", "1.1", "1.0.1", "2"].map((v) => S.compareVersions(v, "1.0")), [0, 0, 1, 1, 1]);
  assert.equal(S.compareVersions("1.9", "1.10"), -1);
  console.log("ok rel-5 the app's steps: format, signature over the exact bytes (changed, reserialized, another key or kind refused), manifest fields, then minApp and the contract");
}

// ================================================================ rel-6
// The bundle the manifest pins, and the notes rule.
{
  const bytes = Buffer.from("export default {}\n");
  const m = sampleManifest({ sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size: bytes.length });
  assert.equal(S.bundleMatches(m, bytes), true);
  const other = Buffer.from(bytes); other[0] ^= 1;
  assert.equal(S.bundleMatches(m, other), false);
  assert.equal(S.bundleMatches(m, Buffer.concat([bytes, Buffer.from(" ")])), false);
  assert.equal(S.noteProblem("Exit node alerts name the right device after a rename"), null);
  assert.equal(S.noteProblem("é".repeat(90)), null, "90 characters, not bytes");
  for (const bad of ["", " padded", "x".repeat(91), "two\nlines", "a <tag>", "www.example.com", "see http://x", undefined]) assert.ok(S.noteProblem(bad), String(bad));
  await assert.rejects(build({ notes: ["see https://example.com"] }), /a link/, "the build refuses a bad note before it builds");
  await assert.rejects(build({ notes: ["a", "b", "c", "d"] }), /at most 3 notes/);
  console.log("ok rel-6 bundle pinned by size and SHA-256; notes: up to 3, 90 characters, plain words, no links or markup");
}

// ================================================================ rel-7
// minApp and the release settings in the repo.
{
  for (let c = 1; c <= CONTRACT; c++) assert.match(MIN_APP[c] || "", /^\d+(\.\d+){0,2}$/, `contract ${c} names its first app`);
  const dist = JSON.parse(fs.readFileSync(path.join(W, "dist", "manifest.json"), "utf8"));
  assert.equal(dist.minApp, MIN_APP[dist.api], "dist/manifest.json's minApp is its contract's");
  const raw = fs.readFileSync(S.CONFIG_FILE, "utf8");
  const cfg = S.releaseConfig();
  assert.deepEqual(Object.keys(cfg).sort(), ["feed", "keys"]);
  assert.ok(cfg.feed === null || /^https:\/\/\S+\/$/.test(cfg.feed));
  assert.doesNotMatch(raw, /github\.com\/pingaling\b/i, "never the pingaling org (someone else's)");
  assert.deepEqual(scrubPaths([S.CONFIG_FILE]), [], "the scrub check: no private name or host");
  assert.doesNotMatch(raw, PEM_HEAD);
  for (const k of cfg.keys) assert.equal(k.id, S.keyId(k.key));
  const a = throwaway();
  const cfgFile = (c) => { const f = path.join(tmp, `cfg-${++n}.json`); fs.writeFileSync(f, JSON.stringify(c)); return f; };
  assert.deepEqual(S.trustedKeys(cfgFile({ feed: "https://example.com/releases/latest/download/", keys: [{ id: S.keyId(a.pub), key: a.pub }] })), [a.pub]);
  assert.throws(() => S.releaseConfig(cfgFile({ feed: null, keys: [{ id: "0000000000000000", key: a.pub }] })), /doesn't match its id/);
  assert.throws(() => S.releaseConfig(cfgFile({ feed: "http://example.com/", keys: [] })), /https address ending in \//);
  assert.throws(() => S.releaseConfig(cfgFile({ feed: "https://example.com/release.json", keys: [] })), /ending in \//);
  // No private key anywhere in the repo's files.
  const g = spawnSync("git", ["-C", REPO, "grep", "-l", "-E", "-I", "-----BEGIN [A-Z ]*PRIV" + "ATE KEY-----"], { encoding: "utf8" });
  if (!g.error) assert.equal(g.stdout.trim(), "", "no private key in any tracked file");
  console.log(`ok rel-7 minApp from the contract (${JSON.stringify(MIN_APP)}); release-config.json: feed ${cfg.feed === null ? "not set" : cfg.feed}, ${cfg.keys.length} release key(s), ids checked; no private key in the repo`);
}

// ================================================================ rel-8
// The feed over HTTP, read as the app reads it.
{
  const a = throwaway(), b = throwaway();
  const bundle = Buffer.from("export default { fetch() {}, scheduled() {} };\n");
  const m = sampleManifest({ sha256: crypto.createHash("sha256").update(bundle).digest("hex"), size: bundle.length });
  let files = {};
  const server = http.createServer((req, res) => {
    const f = files[req.url];
    if (f === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": "application/octet-stream" }).end(f);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const feed = `http://127.0.0.1:${server.address().port}/v/`;
  try {
    files = { "/v/release.json": release(m, a.priv), "/v/watcher.js": bundle };
    const got = await checkFeed(feed, { keys: [a.pub], app: APP });
    assert.equal(got.ok, true, JSON.stringify(got));
    assert.ok(got.bundle.equals(bundle));
    assert.equal((await checkFeed(feed, { keys: [b.pub], app: APP })).why, "signature");
    files["/v/watcher.js"] = Buffer.concat([bundle, Buffer.from("// more")]);
    assert.equal((await checkFeed(feed, { keys: [a.pub], app: APP })).why, "bundle", "watcher.js that isn't the manifest's");
    files = { "/v/release.json": release({ ...m, minApp: "1.1" }, a.priv), "/v/watcher.js": bundle };
    const refused = await checkFeed(feed, { keys: [a.pub], app: APP });
    assert.deepEqual([refused.ok, refused.why, refused.manifest.minApp], [false, "needs_newer_app", "1.1"]);
    files = {};
    assert.deepEqual(await checkFeed(feed, { keys: [a.pub], app: APP }), { ok: false, why: "fetch", status: 404 });
    for (const bad of ["http://example.com/v/", feed.slice(0, -1), "not a url", "ftp://127.0.0.1/v/"]) {
      assert.equal((await checkFeed(bad, { keys: [a.pub] })).why, "address", bad);
    }
  } finally {
    server.close();
  }
  console.log("ok rel-8 feed: release.json then watcher.js; another key, a changed bundle, minApp above the app, 404 and a plain-http or malformed address all refused");
}

// ================================================================ rel-9
// The real build, signed with a throwaway key, into a temp folder: the
// release object opens, the bundle matches, and the repo's dist/ is untouched.
{
  const which = spawnSync("wrangler", ["--version"], { encoding: "utf8" });
  if (which.error) {
    console.log("SKIPPED rel-9: wrangler is not installed here (the build needs the global wrangler)");
  } else {
    const a = throwaway();
    const out = path.join(tmp, "build");
    const distBefore = Object.fromEntries(fs.readdirSync(path.join(W, "dist")).map((f) => [f, fs.readFileSync(path.join(W, "dist", f))]));
    const notes = ["Exit node alerts name the right device after a rename"];
    // Its own key list, so the test never depends on which keys release-config.json lists.
    const r = await build({ quiet: true, out, key: a.file, notes, sign: "require", keys: [a.pub] });
    assert.deepEqual(r.hits, []);
    assert.equal(r.signed.signed, true);
    assert.deepEqual(fs.readdirSync(out).sort(), ["manifest.json", "manifest.json.sig", "release.json", "watcher.js"]);
    const opened = S.openRelease(fs.readFileSync(path.join(out, "release.json")), { keys: [a.pub], app: APP });
    assert.equal(opened.ok, true, opened.why);
    assert.ok(opened.manifestBytes.equals(fs.readFileSync(path.join(out, "manifest.json"))));
    assert.deepEqual(opened.manifest.notes, notes);
    assert.equal(opened.manifest.minApp, MIN_APP[CONTRACT]);
    assert.ok(S.bundleMatches(opened.manifest, fs.readFileSync(path.join(out, "watcher.js"))));
    const distAfter = Object.fromEntries(fs.readdirSync(path.join(W, "dist")).map((f) => [f, fs.readFileSync(path.join(W, "dist", f))]));
    assert.deepEqual(Object.keys(distAfter).sort(), Object.keys(distBefore).sort());
    for (const f in distBefore) assert.ok(distBefore[f].equals(distAfter[f]), `dist/${f} untouched`);
    // The app's build phase check (check-release.sh, macOS only): this pair passes, a manifest it doesn't sign stops it.
    if (process.platform === "darwin") {
      const check = (dir) => spawnSync("sh", [path.join(W, "scripts", "check-release.sh"), dir], { encoding: "utf8" });
      assert.equal(check(out).status, 0, check(out).stderr);
      const m = path.join(out, "manifest.json"), keep = fs.readFileSync(m);
      fs.writeFileSync(m, Buffer.concat([keep, Buffer.from(" ")]));
      const stale = check(out);
      assert.equal(stale.status, 1);
      assert.match(stale.stderr, /isn't for this manifest\.json/);
      fs.writeFileSync(m, keep);
      fs.rmSync(path.join(out, "release.json"));
      assert.equal(check(out).status, 1, "no release.json: stopped");
    }
    // Only --sign signs: a key at hand (here $PINGALING_RELEASE_KEY) isn't enough.
    process.env.PINGALING_RELEASE_KEY = a.file;
    const unsigned = await build({ quiet: true, out });
    delete process.env.PINGALING_RELEASE_KEY;
    assert.equal(unsigned.signed.signed, false);
    assert.deepEqual(fs.readdirSync(out).sort(), ["manifest.json", "watcher.js"], "unsigned: no stale signature");
    console.log(`ok rel-9 build: signed (only with --sign) bundle ${opened.manifest.version} in a temp folder opens as the app opens it, matches its manifest, passes the build phase's check; the repo's dist/ untouched`);
  }
}

// ================================================================ rel-10
// The helper's signature: made (kind helper-script)
// only with a key the helper carries and release-config.json lists, into
// helper/pingaling-helper.sig; carried in the bundle's generated/helper.js
// (/helper/script.sig) only while it's over the helper's exact bytes; a
// helper whose RELEASE_KEYS isn't the config's keys stops the build. OpenSSL
// 3, the way the helper checks it, accepts what node signs. Everything here
// is in a temp folder: the repo's helper and generated files are untouched.
{
  const a = throwaway(), b = throwaway();
  const dir = path.join(tmp, "helper10");
  fs.mkdirSync(dir);
  const real = fs.readFileSync(path.join(REPO, "helper", "pingaling-helper"), "utf8");
  const withKeys = (keys) => real.replace(/^RELEASE_KEYS=".*"$/m, `RELEASE_KEYS="${keys.join(" ")}"`);
  const script = path.join(dir, "pingaling-helper");
  fs.writeFileSync(script, withKeys([a.pub]));
  // The installer carries the same list: it checks the helper's signature before it installs it.
  const realInstall = fs.readFileSync(path.join(REPO, "helper", "install.sh"), "utf8");
  const installer = path.join(dir, "install.sh");
  const installKeys = (keys) => fs.writeFileSync(installer, realInstall.replace(/^RELEASE_KEYS=".*"$/m, `RELEASE_KEYS="${keys.join(" ")}"`));
  installKeys([a.pub]);
  const config = path.join(tmp, "config10.json");
  const writeConfig = (keys) => fs.writeFileSync(config, JSON.stringify({ feed: null, keys: keys.map((key) => ({ id: S.keyId(key), key })) }));
  writeConfig([a.pub]);
  const sigFile = path.join(dir, "pingaling-helper.sig"), out = path.join(tmp, "gen10", "helper.js");
  let gens = 0;
  const gen = async () => { generateHelper({ dir, out, sigFile, config }); return import(`${pathToFileURL(out).href}?v=${++gens}`); };
  const repoGen = fs.readFileSync(path.join(W, "src", "generated", "helper.js"));
  let g = await gen();
  assert.equal(g.HELPER_SIG, "", "unsigned until signed");
  assert.equal(signHelper({ privateKey: b.priv, dir, sigFile, config }).signed, false, "a key the helper doesn't carry signs nothing");
  assert.ok(!fs.existsSync(sigFile));
  assert.equal(signHelper({ privateKey: a.priv, dir, sigFile, config }).signed, true);
  g = await gen();
  assert.equal(fs.readFileSync(sigFile, "utf8"), g.HELPER_SIG + "\n", "the .sig file is the signature and a newline");
  const served = (await import("node:zlib")).gunzipSync(Buffer.from(g.HELPER_SCRIPT_GZ, "base64"));
  assert.equal(S.verify(S.KIND.helper, served, g.HELPER_SIG, [a.pub]), a.pub, "over the served script's bytes");
  assert.equal(S.verify(S.KIND.manifest, served, g.HELPER_SIG, [a.pub]), null, "as a helper script, never as a manifest");
  signHelper({ privateKey: b.priv, dir, sigFile, config });
  assert.equal((await gen()).HELPER_SIG, g.HELPER_SIG, "a throwaway key leaves the signature that's there");
  // OpenSSL 3 checks it the way the helper's sig_ok does.
  const ossl = ["/opt/homebrew/bin/openssl", "/usr/local/opt/openssl@3/bin/openssl", "/usr/bin/openssl", "openssl"]
    .find((c) => /^OpenSSL ([3-9]|[1-9]\d+)\./.test(spawnSync(c, ["version"], { encoding: "utf8" }).stdout || ""));
  if (ossl) {
    const pem = path.join(tmp, "pub10.pem"), msg = path.join(tmp, "msg10"), sigBin = path.join(tmp, "sig10");
    fs.writeFileSync(pem, `-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA${a.pub}\n-----END PUBLIC KEY-----\n`);
    fs.writeFileSync(msg, Buffer.concat([Buffer.from("pingaling-signed-v1:helper-script\n"), fs.readFileSync(script)]));
    fs.writeFileSync(sigBin, Buffer.from(g.HELPER_SIG, "base64"));
    const v = spawnSync(ossl, ["pkeyutl", "-verify", "-pubin", "-inkey", pem, "-rawin", "-in", msg, "-sigfile", sigBin], { encoding: "utf8" });
    assert.equal(v.status, 0, v.stderr || v.stdout);
  }
  fs.appendFileSync(script, "# an edit after signing\n");
  assert.equal((await gen()).HELPER_SIG, "", "an edit after signing: left out, so the helper takes the new command instead");
  writeConfig([a.pub, b.pub]);
  assert.throws(() => generateHelper({ dir, out, sigFile, config }), /RELEASE_KEYS isn't watcher\/release-config.json's keys/);
  fs.writeFileSync(script, withKeys([a.pub, b.pub]));
  assert.throws(() => generateHelper({ dir, out, sigFile, config }), /install.sh's RELEASE_KEYS isn't watcher\/release-config.json's keys/, "an installer whose list differs: no build");
  installKeys([b.pub, a.pub]);
  generateHelper({ dir, out, sigFile, config });
  writeConfig([]);
  fs.writeFileSync(script, withKeys([]));
  installKeys([]);
  assert.equal((await gen()).HELPER_SIG, "", "no keys anywhere (today): unsigned");
  assert.deepEqual(helperKeys(real).sort(), S.trustedKeys().sort(), "the repo's helper carries release-config.json's keys");
  assert.deepEqual(helperKeys(realInstall).sort(), S.trustedKeys().sort(), "and so does its installer");
  assert.ok(fs.readFileSync(path.join(W, "src", "generated", "helper.js")).equals(repoGen), "the repo's generated/helper.js untouched");
  console.log(`ok rel-10 helper signature: only with a key it carries, kind helper-script, carried while it's over the exact bytes, RELEASE_KEYS = release-config.json's keys (the helper's and the installer's)${ossl ? ", OpenSSL 3 accepts it" : " (no OpenSSL 3 here)"}`);
}

console.log("ALL OK");

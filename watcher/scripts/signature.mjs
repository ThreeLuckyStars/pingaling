// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Release signatures and the release object.
// One Ed25519 key, the release key, signs what pingaling ships outside the
// App Store. node:crypto only, so the build, the tests, the Docker launcher and
// the helper's self-update share this one module.
//   - A signature covers `pingaling-signed-v1:<kind>\n` and then the file's
//     exact bytes. The kind keeps a signature for one thing from passing as
//     another (a manifest as a helper script).
//   - The private key is a passphrase-encrypted PKCS#8 PEM file outside the
//     repo, made once by scripts/release-key.mjs; its passphrase is typed at
//     the terminal when a build signs (a plain file any process of the
//     signer's could read is too little for what it signs).
//     Only its public half is ever in the repo
//     (watcher/release-config.json), the app and the image.
//   - openRelease is what the app does with a release, step by step; the
//     app follows it and test/release.mjs pins it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.join(here, "..", "..");
export const CONFIG_FILE = path.join(here, "..", "release-config.json");
export const DEFAULT_KEY = path.join(os.homedir(), ".pingaling-release", "ed25519.pem");
// The key's public half, written beside it, so a rerun of release-key.mjs
// shows it without asking for the passphrase.
export const pubFile = (file) => file.replace(/\.pem$/, "") + ".pub";

// The release key's passphrase: $PINGALING_RELEASE_PASSPHRASE (the tests'
// throwaway keys), else typed at the terminal, never shown. No terminal and
// no variable: refused, so a script can never sign by itself.
export function passphrase(prompt = "Release key passphrase: ") {
  const env = process.env.PINGALING_RELEASE_PASSPHRASE;
  if (env) return env;
  if (process.platform === "win32" || !process.stdin.isTTY) throw new Error("the release key has a passphrase; sign at a terminal");
  process.stderr.write(prompt);
  const r = spawnSync("/bin/sh", ["-c", 'stty -echo < /dev/tty; IFS= read -r p < /dev/tty; s=$?; stty echo < /dev/tty; printf %s "$p"; exit $s'],
    { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
  process.stderr.write("\n");
  if (r.status !== 0 || !r.stdout) throw new Error("no passphrase typed; nothing was signed");
  return r.stdout;
}

export const KIND = {
  manifest: "watcher-manifest", // dist/manifest.json → manifest.json.sig
  helper: "helper-script",      // helper/pingaling-helper → pingaling-helper.sig
};
export const RELEASE_FORMAT = 1;
export const NOTES_MAX = 3;
export const NOTE_CHARS = 90;
export const BUNDLE_MAX = 4 * 1024 * 1024; // POST /api/v1/update's cap

export function message(kind, bytes) {
  if (!Object.values(KIND).includes(kind)) throw new Error(`unknown signature kind ${kind}`);
  return Buffer.concat([Buffer.from(`pingaling-signed-v1:${kind}\n`, "utf8"), Buffer.from(bytes)]);
}

// Standard base64 only, canonical, of the expected length; null otherwise.
export function unbase64(s, len) {
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (!t || !/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  const b = Buffer.from(t, "base64");
  if (b.toString("base64") !== t) return null;
  return len && b.length !== len ? null : b;
}

// Public keys travel as the 32 raw bytes in base64 (44 characters), the form
// CryptoKit's Curve25519.Signing.PublicKey(rawRepresentation:) takes.
export function publicKeyRaw(key) {
  const pub = key.type === "private" ? crypto.createPublicKey(key) : key;
  return Buffer.from(pub.export({ format: "jwk" }).x, "base64url").toString("base64");
}
export function publicKeyFromRaw(b64) {
  const raw = unbase64(b64, 32);
  if (!raw) throw new Error("a public key is 32 bytes in base64");
  return crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
}
// For people and logs only: the first 16 hex of the raw key's SHA-256.
export function keyId(b64) {
  return crypto.createHash("sha256").update(unbase64(b64, 32)).digest("hex").slice(0, 16);
}

// The release settings: `feed`, where the release feed lives (null until its
// home is picked), and `keys`, the public keys the app, the image and
// the helper trust. An id that doesn't match its key is a typo: refused.
export function releaseConfig(file = CONFIG_FILE) {
  const c = JSON.parse(fs.readFileSync(file, "utf8"));
  if (c.feed !== null && !(typeof c.feed === "string" && /^https:\/\/[^\s]+\/$/.test(c.feed))) {
    throw new Error(`${path.basename(file)}: feed is null or an https address ending in /`);
  }
  if (!Array.isArray(c.keys)) throw new Error(`${path.basename(file)}: keys is a list`);
  for (const k of c.keys) {
    if (!unbase64(k?.key, 32) || k.id !== keyId(k.key)) throw new Error(`${path.basename(file)}: key ${k?.id} doesn't match its id`);
  }
  return c;
}
export function trustedKeys(file = CONFIG_FILE) {
  return releaseConfig(file).keys.map((k) => k.key);
}

// The release key, read from its file: outside the repo, readable by its
// owner alone, Ed25519. Each refusal says what to do.
export function loadPrivateKey(file = DEFAULT_KEY, { repo = REPO } = {}) {
  let real;
  try {
    real = fs.realpathSync(file);
  } catch {
    throw new Error(`no release key at ${file} (make it with: node scripts/release-key.mjs)`);
  }
  const rel = path.relative(fs.realpathSync(repo), real);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    throw new Error(`${file} is inside the repo; the release key lives outside it (${DEFAULT_KEY})`);
  }
  if (process.platform !== "win32" && fs.statSync(real).mode & 0o077) {
    throw new Error(`${file} can be read by other users; run: chmod 600 "${file}"`);
  }
  const pem = fs.readFileSync(real);
  let key;
  if (/-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(pem)) {
    try {
      key = crypto.createPrivateKey({ key: pem, format: "pem", passphrase: passphrase() });
    } catch (err) {
      if (/passphrase|terminal/.test(err.message)) throw err;
      throw new Error(`${file}: that passphrase didn't open it`);
    }
  } else {
    key = crypto.createPrivateKey(pem);
  }
  if (key.asymmetricKeyType !== "ed25519") throw new Error(`${file} is not an Ed25519 key`);
  return key;
}

export function sign(kind, bytes, privateKey) {
  return crypto.sign(null, message(kind, bytes), privateKey).toString("base64");
}

// The trusted key that made `sig` over `bytes`, or null. Never throws on a
// bad signature, key or encoding: anything that doesn't verify is ignored.
export function verify(kind, bytes, sig, keys = trustedKeys()) {
  const s = unbase64(sig, 64);
  if (!s) return null;
  const msg = message(kind, bytes);
  for (const k of keys) {
    try {
      if (crypto.verify(null, msg, publicKeyFromRaw(k), s)) return k;
    } catch {}
  }
  return null;
}

// Dotted app versions ("1.0", "1.0.1", "1.1"); a missing part is 0.
export function compareVersions(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// A release note (the manifest's `notes`, the app's "What's new"): plain
// words about the watcher's own fixes, no markup and no links.
export function noteProblem(s) {
  if (typeof s !== "string" || !s.trim() || s !== s.trim()) return "empty or padded";
  if ([...s].length > NOTE_CHARS) return `over ${NOTE_CHARS} characters`;
  if (/[\u0000-\u001f\u007f<>]/.test(s)) return "control characters or <>";
  if (/:\/\/|\bwww\./i.test(s)) return "a link";
  return null;
}

const SEMVER = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const APPVER = /^\d{1,4}(\.\d{1,4}){0,2}$/;
const int = (n) => Number.isInteger(n) && n >= 1;
const strings = (a) => Array.isArray(a) && a.every((s) => typeof s === "string" && s);

// The release manifest, field by field; the first problem, or null.
export function manifestProblem(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return "not an object";
  if (!SEMVER.test(m.version)) return "version";
  if (!int(m.api) || !int(m.apiMin) || m.apiMin > m.api) return "api";
  if (!APPVER.test(m.minApp)) return "minApp";
  if (!int(m.schema)) return "schema";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.compatibilityDate) || typeof m.cron !== "string" || !m.cron) return "compatibilityDate or cron";
  if (!/^[0-9a-f]{64}$/.test(m.sha256) || !int(m.size) || m.size > BUNDLE_MAX) return "sha256 or size";
  if (!SEMVER.test(m.minImage)) return "minImage";
  if (!strings(m.bindings) || !strings(m.secrets)) return "bindings or secrets";
  if (!Array.isArray(m.notes) || m.notes.length > NOTES_MAX || m.notes.some(noteProblem)) return "notes";
  return null;
}

// release.json: the manifest's exact bytes and their signature, as the feed
// serves it and the app reads it. POST /api/v1/update's body is
// the same two fields plus the bundle.
export function releaseObject(manifestBytes, sig) {
  return JSON.stringify({ format: RELEASE_FORMAT, manifest: Buffer.from(manifestBytes).toString("base64"), sig }, null, 2) + "\n";
}

// What the app does with a release object, in order: the format, the
// signature over the manifest's bytes, the manifest's fields, then (given
// the app's own version and contract) the minApp refusal. Never throws.
//   {ok: true, manifest, manifestBytes, sig, key}
//   {ok: false, why: "format" | "signature" | "manifest" | "needs_newer_app", manifest?}
export function openRelease(text, { keys = trustedKeys(), app } = {}) {
  let r;
  try {
    r = JSON.parse(Buffer.isBuffer(text) ? text.toString("utf8") : text);
  } catch {
    return { ok: false, why: "format" };
  }
  if (!r || r.format !== RELEASE_FORMAT) return { ok: false, why: "format" };
  const bytes = unbase64(r.manifest);
  const key = bytes && verify(KIND.manifest, bytes, r.sig, keys);
  if (!key) return { ok: false, why: "signature" };
  let m;
  try {
    m = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { ok: false, why: "manifest" };
  }
  if (manifestProblem(m)) return { ok: false, why: "manifest" };
  if (app && (m.api > app.api || compareVersions(m.minApp, app.version) > 0)) return { ok: false, why: "needs_newer_app", manifest: m };
  return { ok: true, manifest: m, manifestBytes: bytes, sig: r.sig.trim(), key };
}

// The bundle the manifest pins: its size and SHA-256, exactly.
export function bundleMatches(manifest, bytes) {
  return bytes.length === manifest.size && crypto.createHash("sha256").update(bytes).digest("hex") === manifest.sha256;
}

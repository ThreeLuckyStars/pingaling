#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Makes pingaling's release key, once, on the Mac that signs releases.
//   node scripts/release-key.mjs [file]    default ~/.pingaling-release/ed25519.pem
// The private key goes into that file (its folder 0700, the file 0600),
// encrypted with a passphrase typed twice at the terminal, and never anywhere
// else: not the repo, not the screen. Its public half goes beside it (.pub)
// and is printed, on its own line on stdout, for watcher/release-config.json
// and the app. Run again, it changes nothing and prints the same public key.
// Make a second one the same way onto a drive kept offline, and list both:
// if the first is ever lost or leaks, the second signs, and the first comes
// off the list in the next app update.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DEFAULT_KEY, REPO, loadPrivateKey, publicKeyRaw, keyId, passphrase, pubFile } from "../watcher/scripts/signature.mjs";

const say = (s) => process.stderr.write(s + "\n");
const arg = process.argv[2];
if (arg === "-h" || arg === "--help") {
  say("usage: node scripts/release-key.mjs [file]   (default ~/.pingaling-release/ed25519.pem)");
  process.exit(0);
}
const file = path.resolve(arg || DEFAULT_KEY);

// Where `p` really is, before it exists: its nearest existing folder,
// links resolved, and the rest of the path.
function whereReally(p) {
  const rest = [];
  while (!fs.existsSync(p)) {
    rest.unshift(path.basename(p));
    p = path.dirname(p);
  }
  return path.join(fs.realpathSync(p), ...rest);
}

try {
  // Never inside the repo (.gitignore has *.pem, but the key shouldn't
  // depend on that).
  const rel = path.relative(fs.realpathSync(REPO), whereReally(file));
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) throw new Error(`${file} is inside the repo; pick a place outside it (default ${DEFAULT_KEY})`);

  if (fs.existsSync(file)) {
    const kept = fs.existsSync(pubFile(file)) ? fs.readFileSync(pubFile(file), "utf8").trim() : "";
    const pub = /^[A-Za-z0-9+/]{43}=$/.test(kept) ? kept : publicKeyRaw(loadPrivateKey(file));
    say(`Your release key is already in ${file}. Nothing changed.`);
    say(`Its public key (safe to share, key id ${keyId(pub)}):`);
    console.log(pub);
    process.exit(0);
  }

  // The passphrase, typed twice (at least 12 characters): the file is no use without it.
  const pass = passphrase("A passphrase for the release key (12 or more characters): ");
  if (pass.length < 12) throw new Error("the passphrase needs 12 or more characters; nothing was made");
  if (!process.env.PINGALING_RELEASE_PASSPHRASE && passphrase("The same passphrase again: ") !== pass) {
    throw new Error("the two passphrases didn't match; nothing was made");
  }
  // A folder it makes is 0700; one that's already there is left as it is.
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  // "wx": never over an existing file, even one made a moment ago.
  fs.writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: pass }),
    { mode: 0o600, flag: "wx" });
  fs.chmodSync(file, 0o600);
  const pub = publicKeyRaw(privateKey);
  fs.writeFileSync(pubFile(file), pub + "\n", { mode: 0o644 });
  say(`Made your release key in ${file}, locked with your passphrase. Only you can read it, and it stays on this computer.`);
  say("Make a second one the same way onto a drive you keep offline, and list both public keys (spec 06 §14.3).");
  say(`Its public key (safe to share, key id ${keyId(pub)}):`);
  console.log(pub);
} catch (err) {
  say(err.message || String(err));
  process.exit(1);
}

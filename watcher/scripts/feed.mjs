// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The release feed, read the way the app reads it:
//   node watcher/scripts/feed.mjs [address]
// `address` is the feed's folder, ending in / (default: watcher/release-
// config.json's `feed`, which stays null until the feed's home is picked). It fetches release.json, opens it (signature, manifest,
// and with `app` the minApp refusal), then watcher.js, which must match the
// manifest. It only reads: nothing is published or installed.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openRelease, bundleMatches, releaseConfig, trustedKeys, BUNDLE_MAX } from "./signature.mjs";

const RELEASE_MAX = 64 * 1024;
const local = (u) => u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);

async function get(url, max) {
  const r = await fetch(url, { redirect: "follow" });
  if (!r.ok) return { status: r.status };
  if (Number(r.headers.get("content-length")) > max) return { status: 413 };
  const bytes = Buffer.from(await r.arrayBuffer());
  return bytes.length > max ? { status: 413 } : { bytes };
}

// {ok: true, manifest, bundle} or {ok: false, why, manifest?, status?}:
// openRelease's reasons, plus "address", "fetch" (with the status) and
// "bundle" (watcher.js isn't the manifest's).
export async function checkFeed(address, { keys = trustedKeys(), app } = {}) {
  let base;
  try {
    base = new URL(address);
  } catch {
    return { ok: false, why: "address" };
  }
  if (!address.endsWith("/") || (base.protocol !== "https:" && !local(base))) return { ok: false, why: "address" };
  const rel = await get(new URL("release.json", base), RELEASE_MAX);
  if (!rel.bytes) return { ok: false, why: "fetch", status: rel.status };
  const opened = openRelease(rel.bytes, { keys, app });
  if (!opened.ok) return opened;
  const b = await get(new URL("watcher.js", base), BUNDLE_MAX);
  if (!b.bytes) return { ok: false, why: "fetch", status: b.status, manifest: opened.manifest };
  if (!bundleMatches(opened.manifest, b.bytes)) return { ok: false, why: "bundle", manifest: opened.manifest };
  return { ok: true, manifest: opened.manifest, bundle: b.bytes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const address = process.argv[2] || releaseConfig().feed;
  if (!address) {
    console.log("no feed address yet: watcher/release-config.json's feed is null until the feed's home is picked");
    process.exit(1);
  }
  if (!trustedKeys().length) {
    console.log("watcher/release-config.json lists no release key yet, so no feed can verify");
    process.exit(1);
  }
  const r = await checkFeed(address).catch((err) => ({ ok: false, why: "fetch", status: err.message }));
  if (r.ok) {
    const m = r.manifest;
    console.log(`ok: watcher ${m.version}, contract ${m.api}, for pingaling ${m.minApp} and later, ${(m.size / 1024).toFixed(0)} KB`);
    for (const n of m.notes) console.log(`  · ${n}`);
  } else {
    console.log(`refused: ${r.why}${r.status ? ` (${r.status})` : ""}`);
  }
  process.exit(r.ok ? 0 : 1);
}

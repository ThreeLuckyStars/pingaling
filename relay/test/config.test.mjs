// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The relay's config and repo hygiene: wrangler.jsonc binds nothing that
// stores data, carries no account ID or secret, names the rate limits the code
// uses; src/ has no npm imports; nothing private or real is in the folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULTS } from "../src/index.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// JSONC → JSON: drop // and /* */ comments outside strings, and trailing commas.
function parseJsonc(text) {
  let out = "";
  for (let i = 0, inStr = false; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === "\\") out += text[++i];
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

// wrangler.jsonc is the private deploy config: it carries the app's real
// bundle ID and team ID and stays out of the public copy. Without it, its
// tests are skipped.
const hasConfig = fs.existsSync(path.join(root, "wrangler.jsonc"));
const cfg = hasConfig ? parseJsonc(read("wrangler.jsonc")) : {};
const deployTest = (name, fn) => test(name, { skip: !hasConfig && "no wrangler.jsonc (public copy)" }, fn);

deployTest("wrangler.jsonc: the spec's Worker, entry point, vars and no stored logs", () => {
  assert.equal(cfg.name, "pingaling-relay");
  assert.equal(cfg.main, "src/index.js");
  // Its own address only: no workers.dev name, no preview URLs.
  assert.equal(cfg.workers_dev, false);
  assert.equal(cfg.preview_urls, false);
  assert.deepEqual(cfg.routes, [{ pattern: "pingaling-relay.threeluckystars.com", custom_domain: true }]);
  assert.match(cfg.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(cfg.observability, { enabled: false });
  assert.deepEqual(Object.keys(cfg.vars).sort(), ["ALLOW_UNVERIFIED_SANDBOX", "BUNDLE_ID", "PRODUCT_ID", "TEAM_ID"]);
  assert.equal(cfg.vars.PRODUCT_ID, "pingaling.alerts");
  assert.equal(cfg.vars.ALLOW_UNVERIFIED_SANDBOX, "0", "stays off on the live relay: \"1\" mints sandbox tickets with no proof");
});

deployTest("wrangler.jsonc: the real bundle ID and team ID are set, never the code's placeholders", () => {
  // The code only has placeholders; a deploy without these would send every
  // push to the wrong topic and refuse every purchase.
  assert.match(cfg.vars.BUNDLE_ID, /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/);
  assert.match(cfg.vars.TEAM_ID, /^[A-Z0-9]{10}$/);
  assert.notEqual(cfg.vars.BUNDLE_ID, DEFAULTS.BUNDLE_ID);
  assert.notEqual(cfg.vars.TEAM_ID, DEFAULTS.TEAM_ID);
  assert.equal(DEFAULTS.BUNDLE_ID, "com.example.pingaling");
  assert.equal(DEFAULTS.TEAM_ID, "TEAMID0000");
});

test("src/: the bundle ID and team ID are placeholders, never real values", () => {
  const src = read("src/index.js");
  if (hasConfig) {
    assert.equal(src.includes(cfg.vars.BUNDLE_ID), false, "the real bundle ID is not in the code");
    assert.equal(src.includes(cfg.vars.TEAM_ID), false, "the real team ID is not in the code");
  }
  for (const f of fs.readdirSync(path.join(root, "test"))) {
    const text = read("test/" + f);
    if (hasConfig) {
      assert.equal(text.includes(cfg.vars.BUNDLE_ID), false, `test/${f} has the real bundle ID`);
      assert.equal(text.includes(cfg.vars.TEAM_ID), false, `test/${f} has the real team ID`);
    }
  }
});

deployTest("wrangler.jsonc: nothing that stores data, no account ID, no secrets", () => {
  for (const k of ["kv_namespaces", "d1_databases", "r2_buckets", "durable_objects", "queues", "vectorize", "hyperdrive",
    "analytics_engine_datasets", "logpush", "tail_consumers", "account_id", "route", "secrets", "unsafe"]) {
    assert.equal(k in cfg, false, k);
  }
  const text = read("wrangler.jsonc");
  assert.equal(/BEGIN PRIVATE KEY|account_id"\s*:/.test(text), false);
  for (const name of ["APNS_KEY_P8", "APNS_KEY_ID", "DEVICECHECK_KEY_P8", "DEVICECHECK_KEY_ID", "TICKET_KEY_1"]) {
    assert.equal(name in (cfg.vars || {}), false, `${name} must be a secret, not a var`);
    assert.ok(text.includes(name), `${name} is documented by name`);
  }
});

deployTest("wrangler.jsonc: the six rate limits of §2.8, and the code uses exactly those names", () => {
  assert.deepEqual(cfg.ratelimits, [
    { name: "SEND_LIMIT", namespace_id: "1001", simple: { limit: 30, period: 60 } },
    { name: "FIRST_LIMIT", namespace_id: "1002", simple: { limit: 3, period: 60 } },
    { name: "TICKET_LIMIT", namespace_id: "1003", simple: { limit: 20, period: 60 } },
    { name: "NOTICE_LIMIT", namespace_id: "1004", simple: { limit: 1, period: 60 } },
    { name: "MINT_LIMIT", namespace_id: "1005", simple: { limit: 10, period: 60 } },
    { name: "PURCHASE_LIMIT", namespace_id: "1006", simple: { limit: 150, period: 60 } },
  ]);
  const src = read("src/index.js");
  const used = [...new Set([...src.matchAll(/"([A-Z_]+_LIMIT)"/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, cfg.ratelimits.map((r) => r.name).sort());
});

test("src/: plain ES modules with no npm imports and no stored state APIs", () => {
  for (const f of fs.readdirSync(path.join(root, "src"))) {
    const text = read("src/" + f);
    for (const m of text.matchAll(/^\s*import[^"']*["']([^"']+)["']/gm)) assert.ok(m[1].startsWith("./"), `${f} imports ${m[1]}`);
    assert.equal(/\b(caches\.default|\.put\(|localStorage|indexedDB|env\.[A-Z_]+\.(get|put|prepare)\()/.test(text), false, f);
  }
  const pkg = JSON.parse(read("package.json"));
  assert.equal("dependencies" in pkg || "devDependencies" in pkg, false);
});

// Built from pieces so this file passes its own check.
const PRIVATE = new RegExp("star" + "port", "i");
const PERSONAL = new RegExp(["mk" + "nops", "@g" + "mail\\.com"].join("|"), "i");

test("the relay folder has no private names, keys or personal details", () => {
  const files = ["wrangler.jsonc", "package.json", "README.md", "BUILD-LOG.md", ...fs.readdirSync(path.join(root, "src")).map((f) => "src/" + f)];
  for (const f of files) {
    if (!fs.existsSync(path.join(root, f))) continue;
    const text = read(f);
    assert.equal(PRIVATE.test(text), false, `${f} mentions the private network`);
    assert.equal(/BEGIN (EC )?PRIVATE KEY/.test(text), false, `${f} has a key`);
    assert.equal(PERSONAL.test(text), false, `${f} has personal details`);
  }
  for (const f of fs.readdirSync(path.join(root, "test"))) {
    assert.equal(PRIVATE.test(read("test/" + f)), false, `test/${f} mentions the private network`);
    assert.equal(PERSONAL.test(read("test/" + f)), false, `test/${f} has personal details`);
  }
});

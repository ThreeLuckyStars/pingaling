// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The compose file: the watcher behind Tailscale Serve, and the app's copy of it
// word for word, where the app's source is in this copy.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SERVE_PORT } from "../platform.mjs";
import { NODE_DIR } from "./util.mjs";

const COMPOSE = fs.readFileSync(path.join(NODE_DIR, "docker-compose.yml"), "utf8");
const SWIFT = path.join(NODE_DIR, "..", "..", "Shared", "WatcherDocker.swift");

test("Tailscale Serve answers HTTPS on the machine's name and passes it to the watcher on loopback", () => {
  const m = /content: \|\n((?: {6}.*\n)+)/.exec(COMPOSE);
  assert.ok(m, "the serve config is inline");
  // Compose turns $$ into $; Tailscale fills in ${TS_CERT_DOMAIN}.
  const serve = JSON.parse(m[1].replace(/\$\$/g, "$"));
  assert.deepEqual(serve.TCP, { 443: { HTTPS: true } });
  assert.deepEqual(serve.Web, { "${TS_CERT_DOMAIN}:443": { Handlers: { "/": { Proxy: `http://127.0.0.1:${SERVE_PORT}` } } } });
  assert.deepEqual(serve.AllowFunnel, { "${TS_CERT_DOMAIN}:443": false }, "never on the public internet");
  assert.match(COMPOSE, /^ {6}PINGALING_SERVE: tailscale$/m);
  assert.match(COMPOSE, /^ {4}network_mode: service:tailscale$/m);
  assert.ok(COMPOSE.split("\n").includes("    image: ghcr.io/threeluckystars/pingaling-watcher"), "the published image");
  assert.match(COMPOSE, /^ {6}TS_HOSTNAME: pingaling$/m, "a plain name: it goes into public certificate logs");
  assert.match(COMPOSE, /^ {6}TS_AUTHKEY: \$\{TS_AUTHKEY:-\}$/m, "the key is optional and never written in the file");
  assert.match(COMPOSE, /^ {6}TS_BOOT_TIMEOUT: 30m$/m, "time for a sign-in by link");
  assert.match(COMPOSE, /^ {6}TS_AUTH_ONCE: "true"$/m);
  assert.doesNotMatch(COMPOSE, /network host|network_mode: host|ports:/, "nothing published on the computer's own addresses");
  assert.doesNotMatch(COMPOSE, /tskey-/i, "no key in the file");
});

test("the app shows the same file", { skip: !fs.existsSync(SWIFT) && "the app's files aren't in this copy" }, () => {
  const swift = fs.readFileSync(SWIFT, "utf8");
  const image = /static let image = "([^"]+)"/.exec(swift)[1];
  const m = /static let composeFile = """\n([\s\S]*?)\n {4}"""/.exec(swift);
  assert.ok(m, "WatcherDocker.composeFile");
  const text = m[1].split("\n").map((l) => l.replace(/^ {4}/, "")).join("\n").replace(/\\\(image\)/g, image);
  assert.equal(text, COMPOSE);
});

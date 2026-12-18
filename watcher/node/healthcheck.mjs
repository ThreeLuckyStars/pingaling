// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Docker's HEALTHCHECK: the watcher's own hello over
// https://127.0.0.1, answered with this watcher's certificate (its pin), and
// a check finished in the last 16 minutes (three runs), once it's been up
// that long: a watcher whose checks hang isn't healthy, even though hello
// answers. Exit 0 healthy, 1 not.
// Behind Tailscale Serve (PINGALING_SERVE, 1.3) and on a public host
// (PINGALING_PUBLIC, 1.3.5, Fly.io): plain http://127.0.0.1:8080, which has
// no certificate to check.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { pinOf } from "./cert.mjs";
import { paths, readRun } from "./data.mjs";
import { publicMode, serveMode } from "./platform.mjs";

const p = paths();
const serve = serveMode() || !!publicMode();
const STALE_MS = 16 * 60_000;
let pin = null, port = Number(process.env.PORT) || 0, run = {};
try {
  run = readRun(p) || {};
  port = port || Number(run.port);
  pin = serve ? null : pinOf(p);
} catch { /* not started yet */ }
if ((!serve && !pin) || !port) process.exit(1);
let started = 0;
try { started = fs.statSync(p.ready).mtimeMs; } catch { /* not ready yet */ }
const lastCheck = Math.max(Number(run.checkedAt) || 0, started);
if (started && Date.now() - lastCheck > STALE_MS) process.exit(1);

const req = (serve ? http : https).get({ host: "127.0.0.1", port, path: "/api/v1/hello", ...(serve ? {} : { rejectUnauthorized: false }), timeout: 4000 }, (res) => {
  const peer = serve ? null : res.socket.getPeerX509Certificate();
  let body = "";
  res.setEncoding("utf8");
  res.on("data", (c) => { body += c; });
  res.on("end", () => {
    let ok = false;
    try {
      const peerPin = serve ? null : crypto.createHash("sha256").update(peer.publicKey.export({ type: "spki", format: "der" })).digest("base64url");
      ok = res.statusCode === 200 && JSON.parse(body).app === "pingaling-watcher" && peerPin === pin;
    } catch { ok = false; }
    process.exit(ok ? 0 : 1);
  });
});
req.on("timeout", () => req.destroy());
req.on("error", () => process.exit(1));

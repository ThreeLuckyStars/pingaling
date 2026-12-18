// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Shared bits for the Node adapter's tests (node --test).
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NODE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(NODE_DIR, "..", "dist", "watcher.js");
// What the image runs: the built bundle, else the source it's built from.
export const BUNDLE = fs.existsSync(DIST) ? DIST : path.join(NODE_DIR, "..", "src", "main.js");

const made = [];
process.on("exit", () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
export function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pingaling-node-"));
  made.push(d);
  return d;
}

// os.networkInterfaces()'s shape, from {name: [addresses]}.
export function ifaces(map) {
  const out = {};
  for (const [name, addrs] of Object.entries(map)) {
    out[name] = addrs.map((address) => ({ address, family: address.includes(":") ? "IPv6" : "IPv4", internal: name === "lo" }));
  }
  return out;
}
export const HOME = ifaces({ lo: ["127.0.0.1", "::1"], eth0: ["192.168.1.20", "fe80::1"], tailscale0: ["100.64.0.7", "fd7a:115c:a1e0::7"], docker0: ["172.17.0.1"] });

export const quietLog = { log() {}, warn() {}, error() {} };

export async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

export const pinOfDer = (spki) => crypto.createHash("sha256").update(spki).digest("base64url");

// One HTTPS request to 127.0.0.1, trusting nothing: the answer carries the
// pin of the key that served it, for the test to compare.
export function request(port, pathname, { method = "GET", headers = {}, body, host = "127.0.0.1" } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host, port, path: pathname, method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, rejectUnauthorized: false, agent: false }, (res) => {
      const cert = res.socket.getPeerX509Certificate();
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json, cert, pin: pinOfDer(cert.publicKey.export({ type: "spki", format: "der" })) });
      });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// Undoes the half-block drawing: rows of booleans, dark = true.
export function unterminal(lines, { plain = false } = {}) {
  const rows = [];
  for (const raw of lines) {
    const l = raw.replace(/\x1b\[[0-9;]*m/g, "");
    const top = [...l].map((c) => c === "█" || c === "▀");
    const bottom = [...l].map((c) => c === "█" || c === "▄");
    rows.push(plain ? top.map((d) => !d) : top, plain ? bottom.map((d) => !d) : bottom);
  }
  return rows;
}

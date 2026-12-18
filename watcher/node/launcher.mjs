// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The image's entry point: makes what first start needs (the
// secrets, then the certificate, then /data/ready), stands in for
// Cloudflare (KV over SQLite, caches.default, the 5-minute cron), and runs
// the very bundle the app uploads to Cloudflare, unchanged.
//   node launcher.mjs            (the image: /app/bundle/watcher.js, /data)
// PINGALING_DATA and PINGALING_BUNDLE move the volume and the bundle (tests,
// a run from the repo); PORT picks the port.
// PINGALING_SERVE=tailscale (1.3, the compose file): behind Tailscale Serve.
// Plain HTTP on 127.0.0.1:8080 only, no certificate of its own and no pin;
// the app reaches it at https://<machine>.<tailnet>.ts.net, found through
// MagicDNS, or PINGALING_URL when set.
// PINGALING_PUBLIC=fly (1.3.5): on a public host, in the person's own Fly.io
// account, installed and updated by the app through Fly's Machines API. Fly's
// proxy ends HTTPS at https://<app>.fly.dev and passes plain HTTP to PORT
// (8080) on every address; the app's secrets come from Fly's app secrets
// (WATCHER_KEY, SESSION_SECRET, KEY_ENC_SECRET, WATCHER_ID); SQLite stays on
// the mounted volume (/data) and the timer runs the checks as everywhere.
//
// Not here yet: signed updates pushed by the app and the crash fallback;
// the image takes its updates as a new image (applyUpdate below).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cacheStorage } from "./caches.mjs";
import { ensureCert } from "./cert.mjs";
import { CRON, startCron } from "./cron.mjs";
import { adoptSecrets, dropRoot, ensureSecrets, envSecrets, paths, readJson, readRun, secretsReader, updateRun } from "./data.mjs";
import { SqliteKV } from "./kv.mjs";
import { PUBLIC_PORT, SERVE_PORT, allowedAny, allowedLocal, certNotAfter, localAddrs, namedUrl, publicMode, publicUrl, serveMode, siteOf, tailnetAddrs, tailnetName, targetFetch, tcpOpen, urlFor } from "./platform.mjs";
import { createServer, listen } from "./server.mjs";

// The image's own version; a bundle may ask for a newer one
// (manifest `minImage`).
export const RUNTIME_VERSION = "1.0.0";
// 8443, else the first free one of 8444-8453, kept in run.json.
export const PORTS = Array.from({ length: 11 }, (_, i) => 8443 + i);
const LOOPBACK = ["127.0.0.1", "::1"];

const here = path.dirname(fileURLToPath(import.meta.url));

export function bundlePath() {
  if (process.env.PINGALING_BUNDLE) return path.resolve(process.env.PINGALING_BUNDLE);
  const image = path.join(here, "bundle", "watcher.js");
  return fs.existsSync(image) ? image : path.join(here, "..", "dist", "watcher.js");
}

// What Workers has and Node lacks.
function polyfill() {
  if (!crypto.subtle.timingSafeEqual) {
    crypto.subtle.timingSafeEqual = (a, b) => {
      const x = new Uint8Array(ArrayBuffer.isView(a) ? a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength) : a);
      const y = new Uint8Array(ArrayBuffer.isView(b) ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b);
      if (x.length !== y.length) throw new TypeError("timingSafeEqual needs equal lengths");
      return crypto.timingSafeEqual(x, y);
    };
  }
  if (!globalThis.caches) globalThis.caches = cacheStorage();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The saved port never moves (a paired phone knows it); one still held by a
// container shutting down gets a few tries first.
async function bindPort(server, { envPort, saved, ports, retryMs, log }) {
  if (envPort) {
    await listen(server, envPort);
    return { port: envPort, save: false };
  }
  if (saved) {
    for (let i = 0; ; i++) {
      try {
        await listen(server, saved);
        return { port: saved, save: false };
      } catch (err) {
        if (err.code !== "EADDRINUSE" || i >= 9) throw new Error(`Port ${saved} is taken by something else. Free it, or start the watcher with -e PORT=<another> (your devices then pair again).`);
        if (i === 0) log.warn(`port ${saved} is busy; trying again`);
        await sleep(retryMs);
      }
    }
  }
  for (const p of ports) {
    try {
      await listen(server, p);
      return { port: p, save: true };
    } catch (err) {
      if (err.code !== "EADDRINUSE") throw err;
    }
  }
  throw new Error(`Ports ${ports[0]}-${ports[ports.length - 1]} are all taken. Start the watcher with -e PORT=<a free port>.`);
}

// Behind Serve, the watcher's https address: PINGALING_URL, else the name
// MagicDNS gives its tailnet address (kept in run.json as `serveUrl`).
export async function findServeUrl({ p, tailnet, envUrl = process.env.PINGALING_URL, reverse } = {}) {
  const named = namedUrl(envUrl);
  if (named) return named;
  // The first tailnet address only (IPv4 first), so a start never waits long on DNS.
  const [a] = tailnet();
  const name = a ? await tailnetName(a, { reverse }) : null;
  return name ? `https://${name}` : readRun(p).serveUrl || null;
}

export async function start({
  dataDir = process.env.PINGALING_DATA || "/data",
  bundle = bundlePath(),
  envPort = Number(process.env.PORT) || 0,
  ports = PORTS,
  serve = serveMode(),
  // Public mode's host name (`fly`), or null (publicMode()); it wins over `serve`.
  pub = publicMode(),
  envUrl = process.env.PINGALING_URL,
  // Public mode's secrets and install kind, from the host (envSecrets()).
  hostSecrets = pub ? envSecrets() : null,
  install = process.env.PINGALING_INSTALL,
  reverse,
  ifaces = () => os.networkInterfaces(),
  retryMs = 3000,
  addrEveryMs = 60_000,
  allow = allowedLocal,
  log = console,
} = {}) {
  const p = paths(dataDir);
  if (pub) serve = false;
  fs.mkdirSync(p.dir, { recursive: true });
  fs.rmSync(p.ready, { force: true });
  polyfill();

  // First start: the secrets and the id, then the certificate. On a
  // public host the app made them, and they come from the host's secrets.
  if (hostSecrets) adoptSecrets(p, hostSecrets); else ensureSecrets(p);
  const secrets = secretsReader(p);
  const tailnet = () => tailnetAddrs(localAddrs(ifaces()), readRun(p).addrs || []);
  // Behind Serve, Tailscale holds the certificate; the watcher has none. On a
  // public host its edge holds one, and the address is the host's name for it.
  let tls = serve || pub ? { key: null, cert: null, pin: null } : ensureCert(p, [...LOOPBACK, ...tailnet()]);
  let serveUrl = pub ? publicUrl({ PINGALING_URL: envUrl, FLY_APP_NAME: process.env.FLY_APP_NAME })
    : serve ? namedUrl(envUrl) || readRun(p).serveUrl || null : null;
  const findName = async () => {
    const next = await findServeUrl({ p, tailnet, envUrl, reverse });
    if (next && next !== readRun(p).serveUrl) updateRun(p, { serveUrl: next });
    if (next) serveUrl = next;
    return next;
  };

  const bytes = fs.readFileSync(bundle);
  const bundleId = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const worker = (await import(pathToFileURL(bundle).href)).default;
  if (!worker || typeof worker.fetch !== "function" || typeof worker.scheduled !== "function") {
    throw new Error(`${bundle} doesn't export default.fetch and default.scheduled`);
  }

  const version = (readJson(path.join(path.dirname(bundle), "manifest.json")) || {}).version || bundleId;
  // The database holds what the watcher sealed; only its own user reads it.
  fs.closeSync(fs.openSync(p.kv, "a", 0o600));
  const kv = new SqliteKV(p.kv);
  let port = 0;
  const platform = {
    // `docker` is the tailnet's watcher to the bundle (its links are tailnet-only, no server helper); a public
    // host's name (`fly`) is neither, so its links, the helper and hello's `host` work as on Cloudflare.
    kind: pub || "docker",
    image: RUNTIME_VERSION,
    build: bundleId,
    // No pin behind Serve: its certificate is a public one, and renewals change it.
    get pin() { return tls.pin; },
    imageUpdate: false,
    // A public host is a data center.
    get site() { return pub ? "cloud" : siteOf(localAddrs(ifaces())); },
    // The app's address list, tailnet only.
    // Behind Serve, the one name Tailscale answers HTTPS on; on a public host, its public name.
    async addresses() { return serve || pub ? (serveUrl ? [serveUrl] : []) : tailnet().map((a) => urlFor(a, port)); },
    localAddrs: () => localAddrs(ifaces()),
    certNotAfter,
    // Sites & servers' port checks, with node:net; and the fetch for Sites & servers' pages and
    // webhooks. Both check the address as they connect: never link-local or metadata, and on a public host nothing private.
    tcpOpen: (host, port, o = {}) => tcpOpen(host, port, { ...o, guard: { pub: !!pub } }),
    targetFetch: targetFetch(!!pub),
    // Updating in place waits for a signed release feed.
    async applyUpdate() { return { status: 400, message: "This watcher takes its updates from a new image for now." }; },
  };
  const env = {
    STATE: kv,
    CF_VERSION: { id: bundleId },
    PLATFORM: platform,
    get WATCHER_KEY() { return secrets().watcherKey; },
    get SESSION_SECRET() { return secrets().sessionSecret; },
    get KEY_ENC_SECRET() { return secrets().keyEncSecret; },
    get WATCHER_ID() { return secrets().watcherId; },
    // Hello's `host` and `install` (appapi.js hostKind, installKind) on a public host.
    ...(pub ? { PINGALING_HOST: pub } : {}),
    ...(pub && (install === "app" || install === "self") ? { PINGALING_INSTALL: install } : {}),
  };

  const pending = new Set();
  let bound;
  if (pub) {
    // The host's proxy passes requests to PORT, on whichever address its private network reaches.
    const server = createServer({ worker, env, pending, log, allow: allowedAny, plain: true, edge: true, fly: pub === "fly" });
    port = envPort || PUBLIC_PORT;
    await listen(server, port);
    bound = { server };
    updateRun(p, { port });
  } else if (serve) {
    // Tailscale Serve passes requests to 127.0.0.1:8080 (the compose file's serve config); nothing else reaches it.
    const server = createServer({ worker, env, pending, log, allow, plain: true });
    port = envPort || SERVE_PORT;
    await listen(server, port, "127.0.0.1");
    bound = { server };
    updateRun(p, { port });
  } else {
    const server = createServer({ worker, env, key: tls.key.export({ type: "pkcs8", format: "pem" }), cert: tls.cert, pending, log, allow });
    const b = await bindPort(server, { envPort, saved: Number(readRun(p).port) || 0, ports, retryMs, log });
    port = b.port;
    if (b.save) updateRun(p, { port });
    bound = { server };
  }
  const { server } = bound;

  // A tailnet address that shows up later is served at once (the server
  // listens on all of them) and named in a reissued certificate, same key.
  const addrTimer = setInterval(() => {
    if (pub) return;
    if (serve) { findName().catch(() => {}); return; }
    try {
      const next = ensureCert(p, [...LOOPBACK, ...tailnet()]);
      if (next.reissued) {
        tls = next;
        server.setSecureContext({ key: tls.key.export({ type: "pkcs8", format: "pem" }), cert: tls.cert, minVersion: "TLSv1.2" });
        log.log("New tailnet address: certificate reissued with the same key, so paired devices keep working.");
      }
    } catch (err) { log.error(`certificate: ${err.message || err}`); }
  }, addrEveryMs);
  addrTimer.unref();
  const sweepTimer = setInterval(() => { try { kv.sweep(); } catch (err) { log.error(`sweep: ${err.message || err}`); } }, 3600_000);
  sweepTimer.unref();

  // One check, as Cloudflare's cron runs it; it ends when its waitUntil
  // promises settle.
  async function tick(at) {
    const waits = [];
    const ctx = { waitUntil: (pr) => waits.push(Promise.resolve(pr).catch((err) => log.error(`waitUntil: ${err.stack || err.message || err}`))), passThroughOnException() {} };
    try {
      await worker.scheduled({ type: "scheduled", cron: CRON, scheduledTime: at }, env, ctx);
    } finally {
      await Promise.allSettled(waits);
    }
  }
  // Each finished check is noted, so Docker's health check can tell checks that stopped finishing.
  const cron = startCron({ tick, log, onDone: () => { try { updateRun(p, { checkedAt: Date.now() }); } catch { /* the next one notes it */ } } });

  if (serve) await findName().catch(() => null);
  fs.writeFileSync(p.ready, `${new Date().toISOString()}\n`);
  const addrs = tailnet();
  const behind = pub ? (pub === "fly" ? " behind Fly.io's HTTPS" : " behind its host's HTTPS") : serve ? " behind Tailscale Serve" : "";
  log.log(`pingaling watcher ${version} (image ${RUNTIME_VERSION}) is running on port ${port}${behind}. ⚡ ThreeLuckyStars.com`);
  if (pub) {
    log.log(serveUrl ? `Reach it at ${serveUrl}.` : "No public address yet. Set PINGALING_URL to its https address.");
  } else if (serve) {
    log.log(serveUrl ? `Reach it on your tailnet at ${serveUrl}.`
      : "No tailnet name yet. It's found once this computer joins your tailnet with MagicDNS on.");
  } else {
    log.log(addrs.length ? `Reach it on your tailnet at ${addrs.map((a) => urlFor(a, port)).join(", ")}.`
      : "No tailnet address yet. It answers as soon as this computer joins your tailnet.");
  }

  let stopping = null;
  const stop = (waitMs = 20_000) => stopping || (stopping = (async () => {
    clearInterval(addrTimer);
    clearInterval(sweepTimer);
    const closed = new Promise((r) => server.close(r));
    server.closeIdleConnections();
    const until = Date.now() + waitMs;
    await cron.stop(waitMs);
    if (pending.size) await Promise.race([Promise.allSettled([...pending]), sleep(Math.max(0, until - Date.now()))]);
    server.closeAllConnections();
    await closed;
    kv.close();
    fs.rmSync(p.ready, { force: true });
  })());

  return { port, env, kv, server, tick, stop, findName, pub, get serveUrl() { return serveUrl; }, get pin() { return tls.pin; }, get cert() { return tls.cert; } };
}

async function main() {
  let w;
  try {
    // A public host's volume is root's until the watcher hands it to its own user (data.mjs dropRoot).
    if (publicMode()) dropRoot(process.env.PINGALING_DATA || "/data");
    w = await start();
  } catch (err) {
    console.error(`pingaling watcher couldn't start: ${err.message || err}`);
    process.exit(1);
  }
  // docker stop: stop taking connections, let a check under way finish (up
  // to 20 seconds), close the database.
  const bye = (sig) => {
    console.log(`${sig}: stopping.`);
    w.stop().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
  };
  process.once("SIGTERM", () => bye("SIGTERM"));
  process.once("SIGINT", () => bye("SIGINT"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();

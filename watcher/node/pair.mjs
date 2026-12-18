// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// `docker compose exec pingaling pair`: the QR and
// the pairing link for the app. The link carries only the watcher's tailnet
// address(es), the certificate's SPKI pin when the certificate is its own
// self-signed one, and the pairing key, nothing that unlocks
// anything paid, and never a LAN address.
// Behind Tailscale Serve (1.3) the one address is https://<machine>.<tailnet>.ts.net
// and there is no pin: the certificate is a public one the iPhone already
// trusts. pair first checks that name answers with it.
// On a public host (PINGALING_PUBLIC, 1.3.5, Fly.io) the one address is its
// public https name, and there is no pin either. The app that installed it
// pairs by itself; pair is for another device (fly ssh console -C pair).
//   pair [--addr <tailnet ip>] [--new] [--plain]
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pinOf } from "./cert.mjs";
import { SECRET_ENV, dropRoot, paths, readJson, readRun, rotateKey, updateRun } from "./data.mjs";
import { SqliteKV } from "./kv.mjs";
import { findServeUrl } from "./launcher.mjs";
import { addrKind, inContainer, localAddrs, plainAddr, publicMode, publicUrl, serveMode, siteOf, tailnetAddrs, urlFor } from "./platform.mjs";
import { qrMatrix, terminalQr } from "./qr.mjs";

export const PAIR_BASE = "https://www.threeluckystars.com/pingaling/pair";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// v, k, c, then each u, URLSearchParams encoding. No `c` for a
// publicly trusted certificate (behind Tailscale Serve).
export function pairLink({ key, pin, urls }) {
  const q = new URLSearchParams({ v: "1", k: key });
  if (pin) q.set("c", pin);
  for (const u of urls) q.append("u", u);
  return `${PAIR_BASE}#${q}`;
}

const USAGE = "Usage: pair [--addr <tailnet address>] [--new] [--plain]";

const CERT_ERROR = /CERT|SELF_SIGNED|UNABLE_TO|^ERR_SSL|^ERR_TLS|EPROTO/;

// Behind Serve: GET <url>/api/v1/hello, trusting only Node's public roots (as
// the iPhone trusts only its own). Connects to the tailnet address `via` when
// there is one, naming the server for TLS, and only then with the pairing key
// (so its answer names this watcher's id): without one the name is looked up
// in ordinary DNS, and a mistyped PINGALING_URL must never be handed the key.
// {ok:true}, or {ok:false, why:"cert"|"unreachable"|"other"}.
export function probeServe(url, { via, key, watcherId, timeoutMs = 20_000 } = {}) {
  const u = new URL(url);
  return new Promise((resolve) => {
    const req = https.get({
      host: via || u.hostname, port: Number(u.port) || 443, servername: u.hostname, path: "/api/v1/hello",
      headers: { host: u.host, ...(via && key ? { authorization: `Bearer ${key}` } : {}) }, timeout: timeoutMs, agent: false,
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { if (body.length < 65536) body += c; });
      res.on("end", () => {
        let j = null;
        try { j = JSON.parse(body); } catch { j = null; }
        const ours = res.statusCode === 200 && j && j.app === "pingaling-watcher" && (!watcherId || !j.id || j.id === watcherId);
        resolve(ours ? { ok: true } : { ok: false, why: "other" });
      });
      res.on("error", () => resolve({ ok: false, why: "unreachable" }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    req.on("error", (err) => resolve({ ok: false, why: CERT_ERROR.test(String(err.code || "")) ? "cert" : "unreachable" }));
  });
}

export function parseArgs(argv) {
  const o = { addr: [], fresh: false, plain: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--new") o.fresh = true;
    else if (a === "--plain") o.plain = true;
    else if (a === "--addr" && i + 1 < argv.length) o.addr.push(argv[++i]);
    else if (a.startsWith("--addr=")) o.addr.push(a.slice(7));
    else return { error: a === "--help" || a === "-h" ? "" : `pair doesn't know "${a}".` };
  }
  return o;
}

// Returns the exit code. `out` takes whole lines.
export async function runPair({
  argv = [],
  dataDir = process.env.PINGALING_DATA || "/data",
  envPort = Number(process.env.PORT) || 0,
  ifaces = () => os.networkInterfaces(),
  out = (s) => process.stdout.write(`${s}\n`),
  columns = process.stdout.columns,
  tty = !!process.stdout.isTTY,
  readyWaitMs = 60_000,
  pairWaitMs = 10 * 60_000,
  pollMs = 1000,
  now = Date.now,
  serve = serveMode(),
  pub = publicMode(),
  // Public mode: the key is the host's secret, so a new one here wouldn't last past the next start.
  hostSecrets = Object.values(SECRET_ENV).some((n) => process.env[n]),
  envUrl = process.env.PINGALING_URL,
  reverse,
  probe = probeServe,
  nameWaitMs = 2 * 60_000,
  probeWaitMs = 90_000,
  inside = inContainer(),
} = {}) {
  const o = parseArgs(argv);
  if (o.error !== undefined) { out(o.error ? `${o.error}\n${USAGE}` : USAGE); return o.error ? 2 : 0; }
  const color = tty && !o.plain;
  const green = (s) => (color ? `\x1b[32m${s}\x1b[0m` : s);
  const p = paths(dataDir);

  // First start may still be under way.
  if (!fs.existsSync(p.ready)) {
    out("Starting…");
    const until = now() + readyWaitMs;
    while (!fs.existsSync(p.ready)) {
      if (now() >= until) { out("The watcher hasn't started. See what it says with: docker logs pingaling"); return 1; }
      await sleep(Math.min(pollMs, 500));
    }
  }

  if (pub && o.addr.length) {
    out("On a public host the watcher has one address, its https name, so pair doesn't take --addr.");
    return 2;
  }
  if (pub && o.fresh && hostSecrets) {
    out("This watcher's key is one of its host's secrets, set by the app that installed it, so pair can't change it.");
    return 2;
  }
  if (serve && !pub && o.addr.length) {
    out("Behind Tailscale Serve, pair finds this watcher's name itself, so it doesn't take --addr.");
    return 2;
  }
  for (const a of o.addr) {
    const ip = plainAddr(a);
    if (addrKind(ip) !== "tailnet") {
      out(`pingaling pairs only over your tailnet, so it won't offer ${ip}.`);
      out("Use this computer's tailnet address: it starts with 100. (or fd7a:115c:a1e0: for IPv6).");
      return 1;
    }
    const kept = readRun(p).addrs || [];
    if (!kept.includes(ip)) updateRun(p, { addrs: [...kept, ip].slice(-4) });
  }
  if (o.fresh) {
    rotateKey(p);
    out("Made a new pairing key. Devices paired before need to pair again.");
  }

  const secrets = readJson(p.secrets);
  const port = envPort || Number(readRun(p).port);
  const list = localAddrs(ifaces());
  const addrs = tailnetAddrs(list, readRun(p).addrs || []);
  if (!secrets || !port) { out("The watcher hasn't finished starting. Try again in a moment."); return 1; }
  let link;
  if (pub) {
    const url = publicUrl({ PINGALING_URL: envUrl, FLY_APP_NAME: process.env.FLY_APP_NAME });
    if (!url) {
      out("This watcher doesn't know its public address.");
      out("Set PINGALING_URL to its https address (like https://<app>.fly.dev), then run pair again.");
      return 1;
    }
    link = pairLink({ key: secrets.watcherKey, pin: null, urls: [url] });
  } else if (serve) {
    // The machine's tailnet name, which may take a moment after the tailscale container logs in.
    const tailnet = () => tailnetAddrs(localAddrs(ifaces()), []);
    const until = now() + nameWaitMs;
    let url = await findServeUrl({ p, tailnet, envUrl, reverse });
    if (!url) out("Waiting for this computer to join your tailnet…");
    while (!url && now() < until) {
      await sleep(Math.max(pollMs, 10));
      url = await findServeUrl({ p, tailnet, envUrl, reverse });
    }
    if (!url) {
      out("Can't find this watcher's name on your tailnet.");
      out("Check that the tailscale container has logged in (docker compose logs tailscale)");
      out("and that MagicDNS is on in your Tailscale admin console (DNS page), then run pair again.");
      return 1;
    }
    // Its first answer can wait while Tailscale gets the certificate.
    out(`Checking ${url} …`);
    const by = now() + probeWaitMs;
    let r = await probe(url, { via: tailnet()[0], key: secrets.watcherKey, watcherId: secrets.watcherId });
    while (!r.ok && r.why !== "other" && now() < by) {
      await sleep(Math.max(pollMs, 10));
      r = await probe(url, { via: tailnet()[0], key: secrets.watcherKey, watcherId: secrets.watcherId });
    }
    if (!r.ok) {
      if (r.why === "cert") {
        out(`${new URL(url).hostname} has no trusted HTTPS certificate yet, so your iPhone won't connect.`);
        out("Turn on MagicDNS and HTTPS Certificates in your Tailscale admin console (DNS page),");
        out("then run pair again. (With headscale, it needs headscale 0.30 or later.)");
      } else if (r.why === "other") {
        out(`Something other than this watcher answers at ${url}.`);
        out("Check the serve settings in docker-compose.yml, then run pair again.");
      } else {
        out(`Nothing answers at ${url} yet.`);
        out("See what the tailscale container says (docker compose logs tailscale), then run pair again.");
      }
      return 1;
    }
    link = pairLink({ key: secrets.watcherKey, pin: null, urls: [url] });
  } else {
    if (!addrs.length) {
      out("This computer isn't on your tailnet yet, so your iPhone can't reach the watcher.");
      out("Add it to your tailnet, then run pair again. (On a Mac, use the compose file with the Tailscale container.)");
      return 1;
    }
    link = pairLink({ key: secrets.watcherKey, pin: pinOf(p), urls: addrs.map((a) => urlFor(a, port)) });
  }
  const qr = terminalQr(qrMatrix(link), { color });
  out(green("✓ pingaling watcher is running."));
  if (columns && columns < qr[0].replace(/\x1b\[[0-9;]*m/g, "").length + 2) {
    out("  Make the window wider to see the code.");
  } else {
    out("  Scan this with the pingaling app:");
    out("");
    for (const line of qr) out(`  ${line}`);
  }
  out("");
  out("  Or paste this link in the app:");
  out(`  ${link}`);
  out("");
  // Inside a container the watcher sees its own network, not the computer's, so home is only a guess there.
  if (!pub && siteOf(list) === "home") {
    if (inside) {
      out("  If this computer is at home, the watcher stops when your power or internet");
      out("  does, and it can't tell whether your server answers from outside your home.");
    } else {
      out("  At home, it stops when your power or internet does, and it can't tell");
      out("  whether your server answers from outside your home.");
    }
    out("");
  }
  out("  Waiting for your iPhone… (Ctrl-C to stop)");

  // Done when a device pairs, or after 10 minutes.
  const since = now();
  const until = since + pairWaitMs;
  let kv = null;
  try {
    while (now() < until) {
      try {
        kv = kv || new SqliteKV(p.kv, { readOnly: true });
        const doc = await kv.get("appdevices", "json");
        const fresh = Object.values((doc && doc.devices) || {}).filter((d) => d && Number(d.at) >= since);
        if (fresh.length) {
          out(green(`✓ Paired with ${String(fresh[0].label || "iPhone").replace(/[\u0000-\u001f\u007f]/g, "")}.`));
          return 0;
        }
      } catch { /* the watcher may be writing; next time */ }
      await sleep(pollMs);
    }
  } finally {
    if (kv) kv.close();
  }
  out("  Run pair again whenever you want to add a device.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // `fly ssh console -C pair` runs as root: as the watcher's own user, so nothing it writes is root's.
  if (publicMode()) dropRoot(process.env.PINGALING_DATA || "/data");
  runPair({ argv: process.argv.slice(2) }).then((code) => process.exit(code), (err) => {
    console.error(`pair: ${err.message || err}`);
    process.exit(1);
  });
}

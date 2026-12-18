// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The HTTPS side: node:https in front of the watcher's own
// fetch(), each request turned into a WHATWG Request and its Response
// streamed back. Connections that didn't arrive at a loopback or tailnet
// address are closed before TLS starts (platform.mjs).
// Behind Tailscale Serve (1.3, `plain`): node:http on 127.0.0.1 only, since
// Tailscale ends the HTTPS and passes each request on over loopback.
import http from "node:http";
import https from "node:https";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import net from "node:net";
import { addrKind, allowedLocal, plainAddr } from "./platform.mjs";

// Headers only Cloudflare may set. The client's own are dropped, so nobody
// can pose as another address to the wrong-key counter.
const CF_ONLY = /^(cf-|x-real-ip$)/i;

// The most any request body may carry: just over the largest the watcher
// takes (a 4 MiB backup restore, appapi.js UPDATE_MAX). Cloudflare stops a
// bigger one in front of a Worker; here nothing else would, and a route that
// reads before it checks (the sign-in form) would hold it all in memory.
export const BODY_MAX = 5 * 1024 * 1024;
export class TooLarge extends Error {}

// The body, cut off past `max` bytes (a chunked one has no length to check first).
function capped(req, max) {
  let n = 0;
  return req.pipe(new Transform({
    transform(chunk, _enc, done) {
      n += chunk.length;
      if (n > max) { req.unpipe(); req.resume(); done(new TooLarge("body too large")); return; }
      done(null, chunk);
    },
  }));
}

// `forwarded`: behind Tailscale Serve, which sets X-Forwarded-For to the
// tailnet address that asked. Believed only from a loopback connection (the
// server listens on nothing else in that mode).
// `edge` (public mode, 1.3.5): behind a host's proxy, Fly.io's, which sets
// Fly-Client-IP (else X-Forwarded-For's last hop) to the address that asked.
// Believed only from a private address (10/8, 172.16/12, 192.168/16, fc00::/7)
// or loopback: Fly's proxy reaches the Machine over its private network.
// `fly`: Fly-Client-IP is Fly's own header, so it's believed only on Fly.io;
// another public host's proxy gives X-Forwarded-For.
export function toRequest(req, { forwarded = false, edge = false, fly = false } = {}) {
  const local = plainAddr(req.socket.localAddress);
  const host = req.headers.host || (local.includes(":") ? `[${local}]` : local);
  const url = new URL(req.url, `https://${host}`);
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const k = req.rawHeaders[i];
    if (!CF_ONLY.test(k) && !k.startsWith(":")) headers.append(k, req.rawHeaders[i + 1]);
  }
  let from = plainAddr(req.socket.remoteAddress);
  if (forwarded && addrKind(from) === "loopback") {
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => plainAddr(x)).filter((x) => net.isIP(x));
    if (xff.length) from = xff[xff.length - 1];
  } else if (edge && ["loopback", "lan"].includes(addrKind(from))) {
    const flyIp = fly ? plainAddr(req.headers["fly-client-ip"]) : "";
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => plainAddr(x)).filter((x) => net.isIP(x));
    if (net.isIP(flyIp)) from = flyIp;
    else if (xff.length) from = xff[xff.length - 1];
  }
  headers.set("cf-connecting-ip", from);
  const init = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (Number(req.headers["content-length"]) > BODY_MAX) throw new TooLarge("body too large");
    init.body = Readable.toWeb(capped(req, BODY_MAX));
    init.duplex = "half";
  }
  return new Request(url, init);
}

async function send(res, response, method) {
  const headers = {};
  for (const [k, v] of response.headers) if (k !== "set-cookie") headers[k] = v;
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body || method === "HEAD" || response.status === 204 || response.status === 304) {
    res.end();
    if (response.body) response.body.cancel().catch(() => {});
    return;
  }
  try {
    await pipeline(Readable.fromWeb(response.body), res);
  } catch {
    res.destroy();
  }
}

// `worker` is the bundle's default export; `pending` collects ctx.waitUntil
// promises so shutdown can wait for them. `plain`: HTTP behind Tailscale Serve,
// or with `edge`, behind a public host's proxy (Fly.io, 1.3.5).
// A request's path as a log may show it: a check-in link's (/c/), an incoming link's (/in/) and
// the helper's install code (/helper/<code>) cut to their first 4 characters, and never the query.
export function logPath(u) {
  let p;
  try { p = new URL(u).pathname; } catch { return "(no path)"; }
  return p.replace(/^\/(c|in)\/([^/]+)/, (m, k, s) => `/${k}/${s.slice(0, 4)}...`)
    .replace(/^\/helper\/([0-9A-Za-z]{8})$/, (m, s) => `/helper/${s.slice(0, 4)}...`);
}

export function createServer({ worker, env, key, cert, pending, log = console, allow = allowedLocal, plain = false, edge = false, fly = false }) {
  const ctx = () => ({
    waitUntil(p) {
      const w = Promise.resolve(p).catch((err) => log.error(`waitUntil: ${err.stack || err.message || err}`));
      pending.add(w);
      w.finally(() => pending.delete(w));
    },
    passThroughOnException() {},
  });
  const handle = async (req, res) => {
    let request;
    try {
      request = toRequest(req, { forwarded: plain && !edge, edge, fly });
    } catch (err) {
      if (err instanceof TooLarge) {
        res.writeHead(413, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end("Too large.\n");
        return;
      }
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Bad request.\n");
      return;
    }
    let response;
    try {
      response = await worker.fetch(request, env, ctx());
    } catch (err) {
      log.error(`${req.method} ${logPath(request.url)}: ${err.stack || err.message || err}`);
      response = new Response("Something went wrong on the watcher.\n", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    await send(res, response, req.method);
  };
  const server = plain ? http.createServer(handle) : https.createServer({ key, cert, minVersion: "TLSv1.2" }, handle);
  server.prependListener("connection", (socket) => {
    if (!allow(socket.localAddress)) socket.destroy();
  });
  // A refused or broken handshake is the client's business, not the log's.
  server.on("tlsClientError", () => {});
  return server;
}

// Dual stack on ::, or IPv4 alone where the kernel has no IPv6. `host`: that
// address alone (127.0.0.1 behind Tailscale Serve).
export function listen(server, port, host) {
  const attempt = (host) => new Promise((resolve, reject) => {
    const onError = (err) => { server.off("listening", onListening); reject(err); };
    const onListening = () => { server.off("error", onError); resolve(); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ port, host, ipv6Only: false });
  });
  if (host) return attempt(host);
  return attempt("::").catch((err) => {
    if (err.code === "EAFNOSUPPORT" || err.code === "EADDRNOTAVAIL") return attempt("0.0.0.0");
    throw err;
  });
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// What the watcher learns about the computer it runs on:
// its addresses, whether it sits at home or in a data center, and the
// headscale server's certificate date. env.PLATFORM is built from this.
//
// Tailnet only: the watcher is served, offered and
// paired on the tailnet's own ranges, 100.64.0.0/10 and fd7a:115c:a1e0::/48,
// never on a LAN address. Traffic over the tailnet is a VPN, which iOS
// doesn't count as the local network (Apple TN3179), so the app never needs
// the Local Network prompt.
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { Readable } from "node:stream";
import tls from "node:tls";

const block = (...subnets) => {
  const b = new net.BlockList();
  for (const [addr, bits, type] of subnets) b.addSubnet(addr, bits, type);
  return b;
};
const TAILNET = block(["100.64.0.0", 10, "ipv4"], ["fd7a:115c:a1e0::", 48, "ipv6"]);
const LOOPBACK = block(["127.0.0.0", 8, "ipv4"], ["::1", 128, "ipv6"]);
const PRIVATE = block(["10.0.0.0", 8, "ipv4"], ["172.16.0.0", 12, "ipv4"], ["192.168.0.0", 16, "ipv4"], ["fc00::", 7, "ipv6"]);
const NOT_PUBLIC4 = block(["0.0.0.0", 8, "ipv4"], ["169.254.0.0", 16, "ipv4"], ["192.0.0.0", 24, "ipv4"], ["192.0.2.0", 24, "ipv4"],
  ["198.18.0.0", 15, "ipv4"], ["198.51.100.0", 24, "ipv4"], ["203.0.113.0", 24, "ipv4"], ["224.0.0.0", 3, "ipv4"]);

// A socket's or an interface's address as a plain one: no IPv4-mapped prefix,
// no zone, no brackets.
export function plainAddr(a) {
  let s = String(a || "").trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (m) s = m[1];
  return s.toLowerCase();
}

/* --------------------------------------- where a person's targets may point */

// Sites & servers (pages, "Page must say", ports) and webhooks connect only to
// addresses checked as they connect: after DNS, on the address really used, so a name that points somewhere else
// later (DNS rebinding) is caught too, and 127.1, 2130706433, 0x7f.1 or ::ffff:7f00:1 are just the addresses they are.
// Never, wherever it runs: this-network, link-local (the cloud metadata service at 169.254.169.254 and
// fd00:ec2::254), Alibaba's metadata 100.100.100.200, multicast, reserved and broadcast, IPv6 site-local. On a public
// host (Fly.io) also nothing private: loopback, home ranges, the tailnet's 100.64.0.0/10, unique-local IPv6 (Fly's
// own private network is fdaa::/16). Docker on a person's own computer is on their network: home addresses are theirs
// to check there, as Sites & servers says.
const NEVER = block(["0.0.0.0", 8, "ipv4"], ["169.254.0.0", 16, "ipv4"], ["100.100.100.200", 32, "ipv4"], ["224.0.0.0", 3, "ipv4"],
  ["::", 128, "ipv6"], ["fe80::", 10, "ipv6"], ["fec0::", 10, "ipv6"], ["fd00:ec2::254", 128, "ipv6"], ["ff00::", 8, "ipv6"]);
const NOT_PUBLIC = block(["10.0.0.0", 8, "ipv4"], ["127.0.0.0", 8, "ipv4"], ["100.64.0.0", 10, "ipv4"], ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"], ["192.0.0.0", 24, "ipv4"], ["198.18.0.0", 15, "ipv4"], ["::1", 128, "ipv6"], ["fc00::", 7, "ipv6"]);

// An IPv6 address's eight 16-bit groups (a dotted IPv4 tail counts as the last two), or null.
function groups6(a) {
  let t = String(a).toLowerCase();
  const q = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t);
  if (q) {
    const n = q.slice(1).map(Number);
    if (n.some((x) => x > 255)) return null;
    t = t.slice(0, q.index) + ((n[0] << 8) | n[1]).toString(16) + ":" + ((n[2] << 8) | n[3]).toString(16);
  }
  const halves = t.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const g = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return g.length === 8 && g.every((x) => /^[0-9a-f]{1,4}$/.test(x)) ? g.map((x) => parseInt(x, 16)) : null;
}
// The IPv4 address an IPv6 one carries, or "": IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), NAT64
// (64:ff9b::/96) and 6to4 (2002::/16).
export function embeddedV4(a) {
  const g = groups6(a);
  if (!g) return "";
  const v4 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || (g[5] === 0 && g[6] !== 0))) return v4(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  return "";
}
// Whether an address is off limits for a person's targets. `pub`: a public host (Fly.io). Not an address: true.
export function blockedAddr(addr, pub = false) {
  const s = plainAddr(addr);
  const type = net.isIPv4(s) ? "ipv4" : net.isIPv6(s) ? "ipv6" : null;
  if (!type) return true;
  const v4 = type === "ipv6" ? embeddedV4(s) : "";
  if (v4 && blockedAddr(v4, pub)) return true;
  if (NEVER.check(s, type)) return true;
  return !!pub && NOT_PUBLIC.check(s, type);
}
const blockedError = (host) => Object.assign(new Error(`${host} isn't an address this watcher may reach`), { code: "ERR_PINGALING_BLOCKED" });
// A dns.lookup for net and http(s) that keeps only the addresses allowed (none left: an error, nothing connects).
export function checkedLookup(pub = false, lookup = dns.lookup) {
  return (host, opts, cb) => {
    if (typeof opts === "function") { cb = opts; opts = {}; }
    const o = typeof opts === "number" ? { family: opts } : { ...(opts || {}) };
    lookup(host, { ...o, all: true }, (err, list) => {
      if (err) return cb(err);
      const ok = (list || []).filter((x) => x && !blockedAddr(x.address, pub));
      if (!ok.length) return cb(blockedError(host));
      if (o.all) cb(null, ok);
      else cb(null, ok[0].address, ok[0].family);
    });
  };
}

// fetch for a person's targets (Sites & servers, webhooks): one request, never a redirect followed (a 3xx is the
// answer, as `redirect: "manual"` asks everywhere these go), its address checked as it connects. A WHATWG Response
// whose body streams, so a page is read only as far as it needs to be.
export function targetFetch(pub = false, { lookup = checkedLookup(pub) } = {}) {
  return (input, init = {}) => new Promise((resolve, reject) => {
    let u;
    try { u = new URL(String(input && input.url ? input.url : input)); } catch { return reject(new TypeError("fetch failed: bad address")); }
    if (u.protocol !== "http:" && u.protocol !== "https:") return reject(new TypeError("fetch failed: not http(s)"));
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && blockedAddr(host, pub)) return reject(blockedError(host));
    const method = String(init.method || "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers || {}));
    const req = (u.protocol === "https:" ? https : http).request(u, { method, headers, lookup, agent: false, signal: init.signal }, (res) => {
      const status = res.statusCode || 0;
      if (status < 200 || status > 599) { res.destroy(); return reject(new TypeError(`fetch failed: status ${status}`)); }
      const h = new Headers();
      for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
        try { h.append(res.rawHeaders[i], res.rawHeaders[i + 1]); } catch { /* a header fetch wouldn't take either */ }
      }
      const none = method === "HEAD" || status === 204 || status === 205 || status === 304;
      if (none) res.resume();
      resolve(new Response(none ? null : Readable.toWeb(res), { status, statusText: res.statusMessage || "", headers: h }));
    });
    req.on("error", reject);
    const body = init.body;
    if (body == null) req.end();
    else req.end(typeof body === "string" ? body : Buffer.from(body));
  });
}

// A server's port taking a connection within `timeoutMs` (Sites & servers):
// resolves once it connects, and the socket is closed at once
// without sending anything; rejects (name TimeoutError on the timeout) otherwise.
// `guard`: {pub} to check the address as it connects (targetFetch's rule); none for the watcher's own calls.
export function tcpOpen(host, port, { timeoutMs = 10000, connect = net.connect, guard = null } = {}) {
  return new Promise((resolve, reject) => {
    const h = String(host).replace(/^\[|\]$/g, "");
    if (guard && net.isIP(h) && blockedAddr(h, guard.pub)) return reject(blockedError(h));
    const sock = connect({ host: h, port, ...(guard ? { lookup: checkedLookup(guard.pub, guard.lookup) } : {}) });
    const done = (err) => {
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err); else resolve();
    };
    const timer = setTimeout(() => done(Object.assign(new Error("timeout"), { name: "TimeoutError" })), timeoutMs);
    sock.once("connect", () => done());
    sock.once("error", (err) => done(err));
  });
}

// loopback, tailnet, lan, public or other.
export function addrKind(a) {
  const s = plainAddr(a);
  const type = net.isIPv4(s) ? "ipv4" : net.isIPv6(s) ? "ipv6" : null;
  if (!type) return "other";
  if (LOOPBACK.check(s, type)) return "loopback";
  if (TAILNET.check(s, type)) return "tailnet";
  if (PRIVATE.check(s, type)) return "lan";
  if (type === "ipv4") return NOT_PUBLIC4.check(s, type) ? "other" : "public";
  return /^[23]/.test(s) ? "public" : "other";
}

export const isTailnet = (a) => addrKind(a) === "tailnet";

// Who may connect: a connection that
// arrived at a loopback or tailnet address of this computer. Anything that
// came in on a LAN or public address is closed before TLS starts.
export const allowedLocal = (a) => {
  const k = addrKind(a);
  return k === "loopback" || k === "tailnet";
};

// Docker's own bridges and the like don't say anything about the computer.
const BRIDGE = /^(docker|br-|veth|cni|flannel|cali)/;

// Every address of every interface, with its kind.
export function localAddrs(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const i of list || []) {
      const address = plainAddr(i.address);
      out.push({ name, address, family: net.isIPv6(address) ? 6 : 4, kind: addrKind(address), bridge: BRIDGE.test(name) });
    }
  }
  return out;
}

// The tailnet addresses to offer, each once, at most four (the pairing link's
// order, IPv4 first): Tailscale's own interface's, then any added with `pair --addr`,
// then the IPv6 ones (fd7a:115c:a1e0::/48 is Tailscale's alone), and last a
// 100.64.0.0/10 address on any other interface: an ISP's carrier-grade NAT
// and NetBird use that range too, so it's never offered first. With no
// Tailscale interface seen (a userspace tailscaled),
// the other interfaces' come first, as before.
const TS_IFACE = /^tailscale/;
export function tailnetAddrs(list, extra = []) {
  const tl = list.filter((a) => isTailnet(a.address));
  const own = tl.some((a) => TS_IFACE.test(a.name)) ? tl.filter((a) => TS_IFACE.test(a.name)) : tl;
  const other = tl.filter((a) => !own.includes(a));
  const v4 = (xs) => xs.filter((a) => net.isIPv4(a));
  const v6 = (xs) => xs.filter((a) => net.isIPv6(a));
  const added = extra.map(plainAddr).filter(isTailnet);
  const ownA = own.map((a) => a.address), otherA = other.map((a) => a.address);
  return [...new Set([...v4(ownA), ...v4(added), ...v6(ownA), ...v6(added), ...v6(otherA), ...v4(otherA)])].slice(0, 4);
}

// The machine's firmware names (Linux's /sys/class/dmi/id, readable inside a
// container), read once. {} where there are none (macOS, some ARM boards).
const DMI_FIELDS = ["sys_vendor", "product_name", "bios_vendor", "bios_version", "chassis_asset_tag"];
let dmiCache = null;
export function readDmi(dir = "/sys/class/dmi/id") {
  if (dmiCache && dir === "/sys/class/dmi/id") return dmiCache;
  const out = {};
  for (const f of DMI_FIELDS) {
    try { out[f] = fs.readFileSync(`${dir}/${f}`, "utf8").trim().slice(0, 200); } catch { /* not there */ }
  }
  if (dir === "/sys/class/dmi/id") dmiCache = out;
  return out;
}

// The big cloud providers' virtual machines, by the names their firmware gives
// (the ones cloud-init's ds-identify goes by). Most give a VM a private address
// behind one-to-one NAT, so the address alone reads as home.
// Azure by its fixed asset tag: a Hyper-V VM at home also says "Microsoft".
const CLOUD_DMI = [
  ["sys_vendor", /^Amazon EC2$/i], ["bios_version", /amazon/i], ["product_name", /^Google Compute Engine$/i],
  ["sys_vendor", /^Google$/i], ["chassis_asset_tag", /^7783-7084-3265-9085-8269-3286-77$/],
  ["chassis_asset_tag", /^OracleCloud\.com$/i], ["sys_vendor", /^(DigitalOcean|Hetzner|Vultr|Scaleway|UpCloud|Exoscale)$/i],
  ["product_name", /^Alibaba Cloud ECS$/i],
];
export const cloudVendor = (dmi) => CLOUD_DMI.some(([f, re]) => typeof dmi[f] === "string" && re.test(dmi[f]));

// A public IPv4 address on a real interface, or a cloud provider's VM, means a
// data center; otherwise home. The app's setup words and the pair command's
// note go by it.
export const siteOf = (list, dmi = readDmi()) =>
  (cloudVendor(dmi) || list.some((a) => !a.bridge && a.family === 4 && a.kind === "public") ? "cloud" : "home");

// Inside a container (Docker's /.dockerenv, Podman's /run/.containerenv) the
// watcher sees its own network, not the computer's, so "home" is a guess
// there: the pair command words its note as one (1.3).
export const inContainer = (exists = fs.existsSync) => exists("/.dockerenv") || exists("/run/.containerenv");

// Behind Tailscale Serve (1.3): Tailscale answers HTTPS on the
// machine's own name (`pingaling.<tailnet>.ts.net`, or a headscale 0.30
// base domain) with a publicly trusted certificate, and passes each request
// to the watcher over plain HTTP on 127.0.0.1. The app then trusts it as it
// trusts any website: no pin, no App Transport Security exception.
export const SERVE_PORT = 8080;
export const serveMode = (env = process.env) => /^(1|true|yes|tailscale)$/i.test(String(env.PINGALING_SERVE || "").trim());

// Public (1.3.5, `PINGALING_PUBLIC`): no tailnet in front. A host's own proxy
// ends HTTPS at its edge (Fly.io answers https://<app>.fly.dev with its own
// certificate) and passes each request on as plain HTTP to PORT (8080), so
// the watcher listens on every address there, with no certificate or pin of
// its own, and takes the client's address from the edge's header. The value
// names the host for hello's `host` (`fly`); 1, true or yes name Fly.io when
// it runs there (FLY_APP_NAME is set on every Fly Machine), else `public`.
export const PUBLIC_PORT = 8080;
export function publicMode(env = process.env) {
  const v = String(env.PINGALING_PUBLIC || "").trim().toLowerCase();
  if (!v || /^(0|false|no|off)$/.test(v)) return null;
  if (/^(1|true|yes|on)$/.test(v)) return env.FLY_APP_NAME ? "fly" : "public";
  // Never a name the watcher reads as its other homes: `docker` means the tailnet there.
  return /^[a-z][a-z0-9-]{0,19}$/.test(v) && v !== "docker" && v !== "cloudflare" ? v : "public";
}

// Its https address in public mode: PINGALING_URL, else Fly.io's own name for
// the app (https://<FLY_APP_NAME>.fly.dev). Null when neither is known.
export function publicUrl(env = process.env) {
  const named = namedUrl(env.PINGALING_URL);
  if (named) return named;
  const app = String(env.FLY_APP_NAME || "").trim();
  const name = app ? dnsName(`${app}.fly.dev`) : null;
  return name ? `https://${name}` : null;
}

// Public mode takes connections on any address: the host's edge is the only
// way in from the internet, and its private network only the person's own.
export const allowedAny = () => true;

// A DNS name with at least two labels, lowercase, no trailing dot; else null.
export function dnsName(s) {
  const n = String(s || "").trim().toLowerCase().replace(/\.$/, "");
  if (n.length > 253 || !n.includes(".") || net.isIP(n)) return null;
  return n.split(".").every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ? n : null;
}

// PINGALING_URL, when the user names the watcher's address themselves: an
// https URL with a name, no path. Returns `https://name[:port]` or null.
export function namedUrl(s) {
  let u;
  try { u = new URL(String(s || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash || u.username) return null;
  const name = dnsName(u.hostname);
  return name ? `https://${name}${u.port ? `:${u.port}` : ""}` : null;
}

// The machine's tailnet name, asked of MagicDNS (100.100.100.100, which
// answers on every tailnet machine) for the name behind its tailnet address.
// Null when MagicDNS is off or doesn't answer within `timeoutMs`.
export async function tailnetName(addr, { reverse, timeoutMs = 3000 } = {}) {
  if (!isTailnet(addr)) return null;
  const ask = reverse || ((ip) => {
    const r = new dns.promises.Resolver({ timeout: timeoutMs, tries: 1 });
    r.setServers(["100.100.100.100"]);
    return r.reverse(ip);
  });
  let timer;
  try {
    const names = await Promise.race([ask(plainAddr(addr)), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), timeoutMs + 500); })]);
    for (const n of names || []) { const name = dnsName(n); if (name) return name; }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const urlFor = (addr, port) => `https://${net.isIPv6(addr) ? `[${addr}]` : addr}:${port}`;

// The headscale server's certificate expiry, read over TLS without judging
// it, or null. The daily run's hook for it is the
// watcher's (src) to add; the app posts it on Cloudflare.
export function certNotAfter(host, { timeoutMs = 5000 } = {}) {
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(String(host)) ? String(host) : `https://${host}`); } catch { return Promise.resolve(null); }
  const hostname = plainAddr(u.hostname);
  return new Promise((resolve) => {
    const s = tls.connect({ host: hostname, port: Number(u.port) || 443, servername: net.isIP(hostname) ? undefined : hostname, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate();
      s.end();
      const t = c && c.valid_to ? Date.parse(c.valid_to) : NaN;
      resolve(Number.isFinite(t) ? t : null);
    });
    s.setTimeout(timeoutMs, () => { s.destroy(); resolve(null); });
    s.on("error", () => resolve(null));
  });
}

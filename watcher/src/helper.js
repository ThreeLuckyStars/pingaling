// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The server helper's own routes (watcher 1.0.11, the map part, in
// 1.0). The helper is a small script on
// the user's own headscale server (helper/ in this repo, carried in the bundle
// as generated/helper.js) that reads headscale's node store every minute and
// reports here, to the user's own watcher and nowhere else: headscale's API
// names no device addresses, its node store does. The phone, not the helper,
// looks the addresses up (GET /api/v1/geo, with the user's OK). Its report's
// format: docs/toolkit/helper-report.md.
//
//   GET  /helper/<code>    install.sh with this watcher and the one-time code
//                          (POST /api/v1/helper/code) filled in; not burned
//                          here, so a retried download still works
//   POST /helper/enroll    {code, hostname} → {token, epSalt, name, watcher,
//                          version, sha256}; burns the code
//   GET  /helper/script    the helper itself (Bearer token)
//   GET  /helper/script.sig  its signature by the release key (Bearer token;
//                          the flat 404 when this bundle's helper is unsigned):
//                          the helper replaces itself only with a script this
//                          signs, never on this watcher's word
//   POST /helper/report    the minute's report (Bearer token), receiveReport's;
//                          the answer names the newest headscale this watcher
//                          knows (`latest`), the update command's target
//   POST /helper/goodbye   uninstall: the helper and its reports are forgotten
//
// Every miss is the watcher's flat 404, so none of these exists to anyone
// without the code or the token. The token is kept only as its SHA-256
// (`source.helper`); enrolling again replaces it. Wrong codes count toward the
// same 8 tries a quarter hour as wrong keys. Wrong tokens don't: a removed
// helper keeps knocking every minute, and 64 hex can't be guessed.
import { HELPER_SCRIPT_GZ, HELPER_SHA256, HELPER_SIG, HELPER_VERSION, INSTALL_SH_GZ } from "./generated/helper.js";
import { loadTrustAsks } from "./actions.js";

// The helper and its installer, kept gzipped in the bundle (1.3.6: they were a quarter of it) and unzipped once per
// isolate when first asked for. The bytes served are the script's own, so its SHA-256 and signature still hold.
const unzipped = new Map();
function gunzip(b64) {
  if (!unzipped.has(b64)) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    unzipped.set(b64, new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
  }
  return unzipped.get(b64);
}
import { bumpFails, readFails, MAX_FAILS, sha256Hex } from "./auth.js";
import { cappedJson } from "./capped.js";
import { boxDevice, cfg, plainIp, plainKind } from "./config.js";
import { isPublic } from "./alerts.js";
import { SOURCE_KEY, digest16, epSaltOf, loadSource, loadSrcNodes } from "./sources/merge.js";
import { wayoutAnswer } from "./exits.js";
import { helperHealth, helperHealthNews } from "./vitals.js";
import { dockerWanted } from "./docker.js";
import { gadgetsWanted } from "./gadgets.js";

export { HELPER_SHA256, HELPER_SIG, HELPER_VERSION };
export const HELPER_CODE_KEY = "helper:code";
// What seals the helper's addresses waiting for the phone (index.js receiveReport).
export const PEND_PURPOSE = "helper-pend";
const BOXNODES_KEY = "boxnodes";

// Where a helper can be added: a public watcher on Cloudflare watching a
// headscale server (Docker is after 1.0; a Tailscale tailnet has no server of
// the user's, and the demo's helper data is made up).
// 1.2.1: and one watching a plain WireGuard server, where the helper is the whole source: it reads the peers `wg`
// lists there (helper 1.2.0), and the installer is told which kind of server it is on (@@KIND@@).
// 1.3.26: and one watching a Tailscale or NetBird network, where the helper runs plain on one of the user's own
// always-on machines (KIND=plain, helper 1.3.12): that machine's health, server checks and One-taps, no devices.
const HELPER_KINDS = ["headscale", "wireguard", "tailscale", "netbird"];
export const helperOn = (env) => isPublic(env) && !(env.PLATFORM && env.PLATFORM.kind === "docker") && HELPER_KINDS.includes(cfg(env).kind) && cfg(env).configured;
// The kind the installer is told (@@KIND@@): wireguard, plain (a Tailscale or NetBird network) or headscale.
const installKind = (kind) => (kind === "wireguard" ? "wireguard" : plainKind(kind) ? "plain" : "headscale");
// What the install found of a plain helper's machine (`source.helper`), as receiveReport keeps it in boxnodes: its
// hostname, its tailnet address and the device name matched at enrollment. null for any other helper.
const plainOf = (h) => (h ? { host: h.hostname || "", ...(h.ip ? { ip: h.ip } : {}), ...(h.name ? { name: h.name } : {}) } : null);

const SCRIPT_HEADERS = { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "no-store" };
const ip = (request) => request.headers.get("cf-connecting-ip") || "unknown";

// The code POST /api/v1/helper/code handed out, if `code` is it and it's
// still good. A wrong one is counted (throttled with the keys).
async function codeOk(env, request, url, code) {
  if ((await readFails(url.origin, ip(request))) >= MAX_FAILS) return false;
  let doc = null;
  try { doc = await env.STATE.get(HELPER_CODE_KEY, "json"); } catch { /* none */ }
  const good = typeof code === "string" && /^[0-9A-Za-z]{8}$/.test(code) && doc && doc.expires > Date.now() &&
    sameHex(await sha256Hex(code), doc.digest);
  if (!good) await bumpFails(url.origin, ip(request), await readFails(url.origin, ip(request)));
  return good;
}

// Two hex digests, compared without stopping at the first difference.
function sameHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// The enrolled helper, for a request carrying its token; else null.
async function helperOf(env, request) {
  const m = /^Bearer\s+([0-9a-f]{64})$/i.exec(request.headers.get("authorization") || "");
  if (!m) return null;
  const src = await loadSource(env);
  const h = src && src.helper;
  return h && h.tokenHash && sameHex(await sha256Hex(m[1].toLowerCase()), h.tokenHash) ? { src, helper: h } : null;
}

// What a server says it is called, as a label ("homelab-box"): letters,
// digits, dots and dashes, at most 63.
const hostLabel = (v) => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/.test(v.trim()) ? v.trim() : "");

// null when `path` isn't the helper's; else its answer. `core`: notFound and
// receiveReport (index.js).
export async function helperRoute(request, env, url, core) {
  const path = url.pathname;
  if (path !== "/helper" && !path.startsWith("/helper/")) return null;
  const miss = core.notFound;
  if (!helperOn(env)) return miss();
  const m = /^\/helper\/([0-9A-Za-z]{8})$/.exec(path);
  if (m && request.method === "GET") {
    if (!(await codeOk(env, request, url, m[1]))) return miss();
    const origin = cfg(env).pageOrigin || url.origin;
    return new Response((await gunzip(INSTALL_SH_GZ)).replaceAll("@@WATCHER@@", origin).replaceAll("@@CODE@@", m[1]).replaceAll("@@KIND@@", installKind(cfg(env).kind)), { headers: SCRIPT_HEADERS });
  }
  if (path === "/helper/enroll" && request.method === "POST") {
    // A small JSON body, refused unread when it says it's bigger (1.0.11), and read no further than 4 KB when
    // it doesn't say.
    if (Number(request.headers.get("content-length") || 0) > 4096) return miss();
    let body = null;
    try { body = await cappedJson(request, 4096); } catch { /* not JSON, or too big */ }
    if (!body || !(await codeOk(env, request, url, body.code))) return miss();
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const src = (await loadSource(env)) || { v: 1 };
    const epSalt = await epSaltOf(env, src);
    const hostname = hostLabel(body.hostname);
    // A plain helper (1.3.26): its machine's tailnet address (`ip`, as `tailscale ip -4` or `netbird status` said it),
    // and the device it is in the list read last (src:nodes), by that address or its hostname. The helper is handed
    // that name, which its own words say; Upkeep matches it again against the list as it is (config.js boxNameOf).
    const plain = plainKind(cfg(env).kind);
    const ip = plain ? plainIp(body.ip) : "";
    const dev = plain ? boxDevice((await loadSrcNodes(env) || {}).nodes, ip, hostname) : null;
    const name = plain ? hostLabel((dev && dev.name) || "") || hostname : "";
    await env.STATE.put(SOURCE_KEY, JSON.stringify({ ...src, helper: { tokenHash: await sha256Hex(token), at: Date.now(), hostname, ...(ip ? { ip } : {}), ...(name ? { name } : {}) } }));
    await env.STATE.delete(HELPER_CODE_KEY);
    return Response.json({ token, epSalt, name: plain ? name || "this machine" : cfg(env).name, watcher: cfg(env).pageOrigin || url.origin, version: HELPER_VERSION, sha256: HELPER_SHA256 },
      { headers: { "cache-control": "no-store" } });
  }
  const who = await helperOf(env, request);
  if (!who) return miss();
  if (path === "/helper/script" && request.method === "GET") return new Response(await gunzip(HELPER_SCRIPT_GZ), { headers: SCRIPT_HEADERS });
  // 1.3.8 (exits.js): an exit node on the server, read from inside its own network: the address this request came from
  // is its way out, answered as its digest with the endpoint salt (never the address), with its network and place. No KV
  // write; the salt is the one the helper was handed at enroll (none yet: nothing to answer).
  if (path === "/helper/wayout" && request.method === "GET") {
    const a = await wayoutAnswer(request, { salt: who.src && who.src.epSalt, addrKey: core.addrKey, shortOrg: core.shortOrg, digest: digest16 });
    return a ? Response.json(a, { headers: { "cache-control": "no-store" } }) : miss();
  }
  if (path === "/helper/script.sig" && request.method === "GET") {
    return HELPER_SIG ? new Response(HELPER_SIG + "\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }) : miss();
  }
  if (path === "/helper/report" && request.method === "POST") {
    // Since helper 1.1.0 the report carries the server's health (vitals.js),
    // and the answer the newest headscale release the daily run announced,
    // which `pingaling-helper update headscale` aims at.
    // 1.3: `docker` says whether to read the server's containers (a20 switched on, as the tick keeps it in `state`;
    // docker.js), always said, so a helper stops reading them within a tick and a minute of the row going off.
    const st = await stateDoc(env);
    // 1.3 (Smart One-tap): Tailscale's newest too, for `pingaling-helper update tailscale`; and the state, for the
    // reboot guard's second look when the helper is handed a reboot (actions.js), so that costs no extra read.
    // 1.3.17: Docker's newest too, for `pingaling-helper update docker`; 1.3.21: Caddy's and nginx's, for `update caddy|nginx`.
    const latest = latestHeadscale(st), docker = dockerWanted(st), ts = latestOf(st, "tailscale"), dk = latestOf(st, "docker");
    const cd = latestOf(st, "caddy"), ng = latestOf(st, "nginx");
    // A plain helper (1.3.26): no headscale and no Tailscale update there (a tailnet's devices' own updates are a5's),
    // so `latest` names Docker's, Caddy's and nginx's alone, whenever one is known.
    const plain = plainKind(cfg(env).kind);
    // 1.3.27: and NetBird's newest on a NetBird network, for `pingaling-helper update netbird` (a self-hosted NetBird
    // server on the machine): the newer of the one announced and the one the network's own read found.
    const nb = plain && cfg(env).kind === "netbird" ? latestNetbird(st) : "";
    const around = { ...(dk ? { docker: dk } : {}), ...(cd ? { caddy: cd } : {}), ...(ng ? { nginx: ng } : {}), ...(nb ? { netbird: nb } : {}) };
    // 1.3.31: and Headplane's newest beside headscale, for `pingaling-helper update headplane` (never on a plain helper's
    // machine: Headplane is headscale's admin panel).
    const hp = plain ? "" : latestOf(st, "headplane");
    const lt = plain ? (Object.keys(around).length ? { latest: around } : {})
      : latest ? { latest: { headscale: latest, ...(ts ? { tailscale: ts } : {}), ...around, ...(hp ? { headplane: hp } : {}) } } : {};
    // 1.3.36 (gadgets.js): `gadgets`, the home-network gadgets you watch, for the helper to ping; a public
    // watcher always says, so a helper stops within a minute of the last one going off.
    const gadgets = isPublic(env) ? { gadgets: gadgetsWanted(cfg(env).gadgets) } : {};
    // 1.3.41 (One-tap approval took too long): while a device waits to be approved (its ask's
    // first 10 minutes), `soon: 5` has helper 1.3.23 report again in 5 s, not at the next minute, so the approval it's
    // handed runs within seconds. A helper before 1.3.23 ignores it; receiveReport's own write limit (HELPER_GAP_MS)
    // holds however often it reports. Only where One-tap is (a public watcher; a plain helper's too), and it stops once
    // the device it waited for is among the helper's own keys (approved), not 10 minutes on.
    const now = Date.now();
    let soon = {};
    if (isPublic(env)) {
      const asks = await loadTrustAsks(env, now);
      if (asks.some((a) => now - a.at < SOON_FOR_MS)) {
        let body = null;
        try { body = await cappedJson(request.clone(), 64 * 1024); } catch { body = null; }
        const s = soonFor(asks, body, now);
        if (s) soon = { soon: s };
      }
    }
    return core.receiveReport(env, request, { helper: true, wg: cfg(env).kind === "wireguard", plain: plain ? plainOf(who.helper) : null,
      health: helperHealth, news: helperHealthNews, src: who.src, state: st,
      more: { ...lt, helper: { version: HELPER_VERSION, sha256: HELPER_SHA256 }, docker, ...gadgets, ...soon } });
  }
  if (path === "/helper/goodbye" && request.method === "POST") {
    const { helper: _, ...rest } = who.src;
    await Promise.all([env.STATE.put(SOURCE_KEY, JSON.stringify(rest)), env.STATE.delete(BOXNODES_KEY)]);
    return Response.json({ ok: true });
  }
  return miss();
}

// How soon the helper reports again while a device waits for One-tap approval, and for how long after it asked.
export const SOON_S = 5;
export const SOON_FOR_MS = 10 * 60e3;
// `soon` for a report: SOON_S while an ask under SOON_FOR_MS old waits for a device the helper doesn't trust yet (its
// report's `onetap.keys`), else 0.
export function soonFor(asks, body, now) {
  const keys = body && body.onetap && Array.isArray(body.onetap.keys) ? body.onetap.keys : [];
  const have = new Set(keys.map((k) => String(k && k.fp)));
  return (asks || []).some((a) => a && now - a.at < SOON_FOR_MS && !have.has(String(a.fp))) ? SOON_S : 0;
}

// The `state` doc, read once per report (null when it can't be).
async function stateDoc(env) {
  try {
    return await env.STATE.get("state", "json");
  } catch {
    return null;
  }
}

// The newest stable headscale the daily run announced (state.versions), or "".
function latestHeadscale(st) { return latestOf(st, "headscale"); }
function latestNetbird(st) {
  const a = latestOf(st, "netbird");
  const b = st && st.src && typeof st.src.nbLatest === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(st.src.nbLatest) ? st.src.nbLatest : "";
  if (!a || !b) return a || b;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? a : b;
  return a;
}
function latestOf(st, k) {
  const v = st && st.versions && st.versions[k];
  return typeof v === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v) ? v : "";
}

// The enrolled helper's name for its server, for the page and the API
// ("On homelab-box."), or "".
export const helperHost = (src) => (src && src.helper && src.helper.hostname) || "";

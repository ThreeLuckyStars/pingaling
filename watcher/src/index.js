// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Pingaling watcher: uptime and release watcher for a headscale, Tailscale or
// NetBird network (or a plain WireGuard server), and for sites and servers.
//
// Runs off the server on purpose (a watcher living on the server would die
// with it): on Cloudflare as a Worker, or as the Docker/Node build (node/) on
// another machine. Alerts go to the pingaling app, sealed end to end through
// the push relay (appchan.js), and to Slack, Discord, a webhook and the like
// when set up (hooks.js). The app's API and the dashboard page are this Worker
// too. The personal edition adds its own channels through the extras hooks
// (extras.js); the public bundle carries none.
//
//   3-59/5 * * * *  -> uptime check every 5 minutes; the daily run (release
//                      scan, expiries, all-clear) rides the first tick after
//                      its local time in the watcher's own zone (the phone's)

import { APP_COOKIE, clearCookies, cookieHeader, seal, unseal, withCookies } from "./auth.js";
import { X, on as extra, extrasOn } from "./extras.js";
import { alertById, alertTable, buildEvent, chanIds, channelDefaults, dnsHostOf, failingText, isPublic, rowApplies, rowLabel, rowMsg, testEvent, ROW_KNOWS, CONN_QUIET_H, EXITIP_ROW, FLAKY_DROPS, FLAKY_QUIET_H, HOME_OFF_MIN, LOSS_MIN, connGood, lossy } from "./alerts.js";
import { RELAY_ORIGIN, anyKnows, appReach, appTargets, beginTick, dailyNudges, deviceKnows, endTick, flushOutbox, hasApp, islandCards, islandDismiss, jobCardKey, jobCards, liveDismiss, liveUpdate, sendToApp, surfacePushes } from "./appchan.js";
import { appApi, hostKind, inApp, installKind, linkLogin, readLiveSession } from "./appapi.js";
import { cappedJson, readCapped } from "./capped.js";
import { plainLine } from "./plain.js";
import { WATCHER_VERSION } from "./version.js";
import { FONT_FILES, OFL_TXT } from "./generated/fonts.js";
import { ICON_180_PNG, LOGO_SVG } from "./generated/icons.js";
import { HELPER_STALE_MS, KEY_WARN_MS, SRC_FRESH_MS, SRC_NODES_KEY, WG_REWRITE_MS, digest16, epSaltOf, listSeenAt, loadPlaces, loadSource, loadSrcNodes, mergeNodes, nodesWrite, problemsOf, helperSilent, triageLine, wgStatus, withPlaces } from "./sources/merge.js";
import { HELPER_SIG, HELPER_VERSION, PEND_PURPOSE, helperRoute } from "./helper.js";
import { exitRoute, hsKeyExpiry, hsKeyOf, hsVersion, plainVersion, pollHeadscale } from "./sources/headscale.js";
import { POLICY_LINE, accessNews, readAccess } from "./sources/access.js";
import { pollTailscale, tsDevicesRaw, tsNode, tsSecretOf } from "./sources/tailscale.js";
import { nbNodes, nbRead, nbTokenOf, pollNetbird } from "./sources/netbird.js";
import { demoChecks, demoDownNow, demoHelped, demoNodes, demoSkips, demoState, demoUsual, DEMO_OUTAGE_MS } from "./sources/demo.js";
import { addDiskDay, cpuRose, FILL_ALERT_DAYS, heatRose, helperUpdate, helperUpdateView, keys134, mutedUnit, QUIET_KEYS, serverDayLines, serverRows, serverTrouble, upkeepFlags, vitalTiles, vitalsModel } from "./vitals.js";
import { boxConf, boxNameOf, cfg, conf, loadConfig, meshApi, nbOwnServer, netSigOf, plainKind, readConfig, subject, serverless, tookFor, updateConfig, wgKind } from "./config.js";
import { addDays, byNameCmp, clockText, dateText, durText, isoHour, localParts, monthBounds, weekdayHour, weekdayOf, zonedAt } from "./time.js";
// Quiet hours and the weekly recap (1.3.36).
import { startQuietHours } from "./quiethours.js";
import { idCmp, idList, isId } from "./ids.js";
import { CHECK_SHORT, dashboardPage, deviceRows, esc, heroSub, loginPage, miniCheck, respSpans, stateHead, updateSteps } from "./ui.js";
import { LEAK_HOSTS } from "./leaks.js";
import { DEMO_LINKS, beatDayLines, beatEvents, checkinRoute, demoBeats, loadBeat } from "./checkins.js";
import { DEMO_LINKS as DEMO_INBOX, demoRecs, inboxEvent, inboxRoute, loadRec as loadInboxRec } from "./inbox.js";
import { DEMO_SITES, MISSES_DOWN, SITE_DNS_ROW, alertsOn, checkAll, checkOne, demoResults, dnsSeen, dohLookup, domainDue, expiryEvents, ipDue, ipHost, isSaysWhy, pausedRec, siteCounts, siteDayLines, siteSummary, siteTick, siteView, targetText } from "./sites.js";
import { endWindow, maintNow, maintOverlap, rebootUnback, startReboot } from "./maint.js";
import { beginHooksTick, hookFacts, sendHooks } from "./hooks.js";
import { netKind } from "./netkind.js";

import { carrierAnswer } from "./seen.js";
import * as OneTap from "./onetap.js";
import * as Actions from "./actions.js";
import { checkDocker, dockerMemo, dockerNews, dockerReport, dockerSince, ignoreList } from "./docker.js";
import { checkPeerRelay, ctlQuiet, PR_ROW, prelayMemo, prNews } from "./control.js";
import { CPU_ROW, DNS_ROW, HOT_ROW, RESTART_ROW, SSH_PURPOSE, SSH_ROW, checkCpu, checkDns, checkHot, checkRestart, checkSsh, dnsAddrs, sshKey, sshLogins } from "./serverwatch.js";
import { CALLS_ALERTS, FLAP_ROW, OWN_RELAY_ROW, PATH_ROW, RENEW_ROW, callsMemo, callsQuiet, checkExitPath, checkFlap, checkOwnRelay, checkRenew, pathSaid } from "./calls.js";
import { HP_ROW, RULES_ROW, checkHeadplane, checkRules, hpCovers, rulesCovers } from "./servertools.js";
import { BOOTDNS_ROW, SIGNIN_ROW, checkBootDns, checkSignIn, validBootDns, validSignIn } from "./hstools.js";
import { SLOW_ROW, checkExitSlow } from "./exitslow.js";
import { GADGET_ROW, checkGadgets, gadgetsInto } from "./gadgets.js";
// 1.3.8: a41 Exit IP changed, read from the app's own requests through an exit node.
import { EXITIP_KEY, checkExitIp, exitSaid, readExitIp } from "./exitip.js";
import { EXITS_ROW, checkNoNet, clockReadings, exQuiet, noNetMemo, noNetRose, ridersOf, standbyFor } from "./exits.js";
import { devlogTick } from "./devlog.js";
import { helperNow, trendTick } from "./trends.js";
import { refreshVPNList } from "./vpnlist.js";

// fire() takes a `subject` of its own.
const subjectFor = subject;

// A device's town for its alert: none on cellular, where headscale places it at the carrier's gateway, often hundreds of
// miles off (1.3.37; the app's map, widgets and Siri leave it out the same way since 1.3.7).
const alertTown = (n) => (n && n.net && n.net.city && netKind(n.net.asn, n.net.org) !== "cellular" ? n.net.city : "");

// Should match triggers.crons in wrangler.jsonc. scheduled() runs every tick
// whatever cron string delivered it, and only warns when the two differ.
const UPTIME_CRON = "3-59/5 * * * *";
const DAILY_HOUR = 6; // local hour the daily run must land in (cron minute is :03)

// In the personal edition, 💕🍀 is reserved for the once-a-day all-clear so it
// stays a treat, not wallpaper. It lives in that edition's a6 alert title, which
// the owner can edit.

const CORE_CHECKS = [
  { key: "health", label: "headscale /health", path: "/health", ok: [200] },
  { key: "derp", label: "DERP relay", path: "/derp/probe", ok: [200] },
];
// A self-hosted NetBird management server (1.2): its API's /api/instance, which answers with no token (NetBird's
// openapi.yml), or, from a server older than that route (a 404), the API's 401 for a
// call with no token. Its key is the server's ("health"), so it is the server's check everywhere: a1, a2, a3, the
// outage card, Health and uptime.
const NB_CHECK = { key: "health", label: "NetBird /api/instance", path: "/api/instance", ok: [200, 401], older: { path: "/api/users/current", ok: [401] } };
// A plain WireGuard server (1.2.1): nothing of it answers anyone without a key, so there is nothing to ask from
// outside. Its one check is its helper's own report (merge.js wgStatus): passing while the stored report is fresh
// and says an interface is up. Its key is the server's ("health"), so it is the server's check everywhere (a1, a2,
// a3, the outage card, Health and uptime), in words that say what is known: the helper stopped reporting, or the
// helper says WireGuard isn't up. It has no response time (`ms` 0, never shown). No check at all until a helper
// has reported once.
const WG_CHECK = { key: "health", label: "Server helper" };
export async function wgCheck(env, c = cfg(env), now = Date.now()) {
  const s = wgStatus(await loadBoxNodes(env), c, now);
  if (!s) return [];
  return [{ key: WG_CHECK.key, label: WG_CHECK.label, ok: s.ok, ms: 0, detail: s.ok ? "reporting" : s.line.replace(/\.$/, "") }];
}
// Where the phone's lookups place devices (`places`): a mesh's endpoints, or the server helper's (headscale, WireGuard).
const placed = (kind) => meshApi(kind) || kind === "headscale" || wgKind(kind);
// The admin check, named the way the deploy names its admin (ADMIN_NAME,
// ADMIN_PATH; the public default "admin /admin" until setup finds the
// server's checks).
const adminCheck = (c = conf()) => ({ key: "admin", label: `${c.adminName} ${c.adminPath || "/admin"}`, path: c.adminPath || "/admin", ok: [200, 301, 302] });

const FAIL_THRESHOLD = 2;              // consecutive failures before alerting (~10 min)
                                       // re-alert cadence: see repeatMs(), settable per alert
export const PROBE_TIMEOUT_MS = 10_000;
// What the dashboard waits for while it renders. The cron keeps the full 10 s;
// a page opened during an outage should not sit blank for that long, exactly
// when someone has opened it to look. Over the slowest passing probe seen
// (about 2.4 s), so a slow box does not read as a down one.
export const RENDER_TIMEOUT_MS = 5_000;
// The timed second ask of a check that already passed (probeWarm).
const WARM_TIMEOUT_MS = 3_000;
// Upstreams that Ubuntu's unattended-upgrades deliberately skips, so nothing
// else tells us a release shipped. What is installed comes from the box's own
// report (the box's node report, every minute); the baselines are only the
// fallback until the first one arrives: the versions current when they were
// set (headscale 0.29.4, caddy 2.11.7).
const WATCHED_CORE = [
  {
    key: "headscale",
    repo: "juanfont/headscale",
    baseline: "0.29.4",
    what: "The tailnet's coordination server — it decides which devices may talk to each other.",
    // How far Upkeep's Install goes in one tap (installable): "patch" keeps to
    // the same x.y, "minor" to the same x. headscale's and Headplane's minor
    // releases have changed their config before, so those are read first.
    install: "patch",
    restarts: "headscale restarts; devices reconnect within seconds.",
  },
];

// The software around headscale on its server (helper 1.1.3): a
// public watcher watches each one once the helper reports it there, so its
// Upkeep row, its update and a5 come only with a version the server runs.
// Atom feeds like headscale's; each counts once its build for Linux is out.
// `steps`: how to update it by hand, for Upkeep's "Install it yourself"
// ([way, label, what to do first, the command]).
const dockerTag = (tag) => tag.replace(/^v/, "");
// Where by-hand steps run (1.3.7): a plain helper's machine by its name, else the server.
const stepsOn = (box) => (box && box.plain && boxNameOf(box)) || "your server";
export const WATCHED_AROUND = [
  {
    key: "caddy",
    // Its name as Upkeep shows it (not the package's "caddy").
    label: "Caddy",
    repo: "caddyserver/caddy",
    what: "The web server in front of headscale: it handles HTTPS and passes requests through to it.",
    // On a plain helper's machine (aroundOn): no headscale there.
    boxWhat: "A web server in front of your services: it handles HTTPS and passes requests through.",
    steps: (v, box) => [
      ["deb", "Package", `If it came from Caddy's package repository, run on ${stepsOn(box)}:`, "sudo apt update && sudo apt install --only-upgrade caddy"],
      ["docker", "Docker", `Set its image to caddy:${v} in your compose file, then run next to it:`, "docker compose pull && docker compose up -d"],
    ],
  },
  {
    key: "headplane",
    label: "Headplane",
    repo: "tale/headplane",
    what: "headscale's web admin panel, where you add, rename and remove devices.",
    // 1.3.31: the way it runs, as the helper says (its report's `onetap.hp`, helper 1.3.15): docker run, Podman, its own
    // service (a build from its source) or Kubernetes get their own steps; docker compose (and anything not said) these.
    steps: (v, box) => {
      const how = box && box.onetap && box.onetap.hp;
      const first = "Read its release notes first (its settings change between versions), then";
      if (how === "docker" || how === "podman") {
        const cli = how === "podman" ? "podman" : "docker";
        return [[how, how === "podman" ? "Podman" : "Docker", `${first} pull its new image, and start its container again from it with the same ${cli} run command you used, its image set to ghcr.io/tale/headplane:${v}:`,
          `${cli} pull ghcr.io/tale/headplane:${v}`]];
      }
      if (how === "native") {
        return [["source", "From source", `${first} in the folder you built it in, check out its v${v} release, build it again and restart it:`,
          `git fetch --tags && git checkout v${v} && ./build.sh && sudo systemctl restart headplane`]];
      }
      if (how === "k8s") {
        return [["k8s", "Kubernetes", `${first} set its image to ghcr.io/tale/headplane:${v} in its deployment, with your own deployment's and container's names:`,
          `kubectl set image deployment/headplane headplane=ghcr.io/tale/headplane:${v}`]];
      }
      return [["docker", "Docker", `Read its release notes first (its settings change between versions), set its image to ghcr.io/tale/headplane:${v} in your compose file, then run next to it:`,
        "docker compose pull && docker compose up -d"]];
    },
  },
  {
    key: "tailscale",
    // Its name as Upkeep shows it (1.3.22: the row said "tailscale").
    label: "Tailscale",
    repo: "tailscale/tailscale",
    stableOnly: (v) => v[1] % 2 === 0,
    // A Tailscale tag can ship one platform only (index.js box's note): a release counts once its Linux build is out.
    available: async (tag) => {
      const res = await fetch(`https://pkgs.tailscale.com/stable/tailscale_${dockerTag(tag)}_amd64.tgz`,
        { method: "HEAD", headers: { "user-agent": conf().ua }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      if (res.status === 200) return true;
      if (res.status === 404) return false;
      throw new Error(`pkgs.tailscale.com HTTP ${res.status}`);
    },
    what: "Tailscale on this server: the client that puts it on the tailnet.",
    steps: () => [["cli", "Tailscale", "On your server:", "sudo tailscale update"]],
  },
  // 1.3.17: nginx and Traefik, when the helper finds them, by hand like Caddy.
  {
    key: "nginx",
    repo: "nginx/nginx",
    tagPrefix: "release-",
    // Stable lines only (even minors: 1.26, 1.28); nginx's odd minors are its mainline.
    stableOnly: (v) => v[1] % 2 === 0,
    what: "A web server in front of your services: it handles HTTPS and passes requests through.",
    steps: (v, box) => [
      ["deb", "Package", `If it came from nginx.org's package repository, run on ${stepsOn(box)}:`, "sudo apt update && sudo apt install --only-upgrade nginx"],
      ["docker", "Docker", `Set its image to nginx:${v} in your compose file, then run next to it:`, "docker compose pull && docker compose up -d"],
    ],
  },
  {
    key: "traefik",
    label: "Traefik",
    repo: "traefik/traefik",
    what: "A reverse proxy in front of your services: it routes requests to them and handles HTTPS.",
    steps: (v) => [
      ["docker", "Docker", `Read its release notes first, set its image to traefik:v${v} in your compose file, then run next to it:`, "docker compose pull && docker compose up -d"],
    ],
  },
  {
    key: "docker",
    label: "Docker",
    repo: "moby/moby",
    tagPrefix: "docker-v",
    // A release counts once Docker's own Linux build is out (its static archive).
    available: async (tag) => {
      const res = await fetch(`https://download.docker.com/linux/static/stable/x86_64/docker-${dockerTag(tag)}.tgz`,
        { method: "HEAD", headers: { "user-agent": conf().ua }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      if (res.status === 200) return true;
      if (res.status === 404) return false;
      throw new Error(`download.docker.com HTTP ${res.status}`);
    },
    what: "The engine your containers run in, with containerd under it.",
    steps: (v, box) => [
      ["deb", "Package", `If it came from Docker's package repository, run on ${stepsOn(box)}:`,
        "sudo apt update && sudo apt install --only-upgrade docker-ce docker-ce-cli containerd.io"],
    ],
  },
  // 1.3.27: a self-hosted NetBird server on a plain helper's machine on a NetBird network, when the helper
  // finds it there (versions.netbird). The newest release is NetBird's own (the same feed the network's devices are
  // compared with, state.src.nbLatest, read on the first tick), so the row shows an update before the next morning too.
  // The by-hand steps are NetBird's own for its docker compose setup: the combined server's, or the older setup's.
  {
    key: "netbird",
    label: "NetBird",
    repo: "netbirdio/netbird",
    netbirdOnly: true,
    latestToo: (state) => (state && state.src && state.src.nbLatest) || null,
    what: "Your own NetBird server: the management, signal and relay your devices sign in and connect through.",
    steps: (v, box) => {
      const split = !!(box && box.onetap && box.onetap.nbset === "split");
      const svcs = split ? "management signal relay dashboard" : "netbird-server dashboard";
      return [["docker", "Docker compose", `Back up NetBird's store first. If its compose file pins NetBird's images to a version, set them to ${v} there. Then run next to it:`,
        `docker compose pull ${svcs} && docker compose up -d --force-recreate ${svcs}`]];
    },
  },
].map((i) => ({ ...i, around: true }));

// The ones of them this server runs, as its helper last said: a public
// headscale watcher's (and the demo's) only.
// 1.3.26: and a plain helper's machine on a Tailscale or NetBird network, but for Tailscale (a tailnet's
// devices' own updates are a5's, from its API) and Headplane (headscale's admin panel).
const BOX_SKIP = ["tailscale", "headplane"];
function aroundOn(env, box) {
  const v = box && box.versions;
  const k = cfg(env).kind;
  const plain = plainKind(k) && !!box && !!box.plain;
  if (!v || !isPublic(env) || (k !== "headscale" && k !== "demo" && !plain)) return [];
  // The system's own nginx (the helper's `onetap.ng`) keeps its release's number and takes its fixes
  // with the system updates, so nginx.org's releases would read as waiting forever: it isn't compared at all.
  const distroNginx = !!(box.onetap && box.onetap.ng === "distro");
  // NetBird's own server (1.3.27): only a plain helper's machine on a NetBird network.
  return WATCHED_AROUND.filter((i) => typeof v[i.key] === "string" && v[i.key] && !(i.key === "nginx" && distroNginx) && !(plain && BOX_SKIP.includes(i.key))
    && !(i.netbirdOnly && !(plain && k === "netbird"))).map((i) => (plain && i.boxWhat ? { ...i, what: i.boxWhat } : i));
}

// The packages watched: headscale, then the box's own (box) when it is on,
// or on a public watcher the software around headscale its helper reports
// (`box`: the stored report; without it, headscale alone).
// A Tailscale tailnet has no server of the user's: its updates are the
// devices' own (a5 from updateAvailable).
export function watched(env, box = null) {
  const bx = extra(env, "box");
  // A plain helper's machine (1.3.26): the software around it that it runs, never headscale.
  if (!bx && plainKind(cfg(env).kind)) return aroundOn(env, box);
  if (!bx && serverless(cfg(env).kind)) return [];
  return bx ? [...WATCHED_CORE, ...bx.watched(env)] : [...WATCHED_CORE, ...aroundOn(env, box)];
}

// a1's "SSH fallback" line (SSH_HINT), none without one.
const sshLine = () => (conf().sshHint ? `\nSSH fallback: ${conf().sshHint}` : "");

/* ---------------------------------------------------------------- probes */

async function probe(host, check, timeoutMs = PROBE_TIMEOUT_MS) {
  const url = host + check.path;
  const started = Date.now();
  try {
    const ask = (u) => fetch(u, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "cache-control": "no-cache", "user-agent": conf().ua },
    });
    let res = await ask(url);
    // An older server without the check's own route: its other answer (NB_CHECK's 401).
    if (res.status === 404 && check.older) {
      try { if (res.body) await res.body.cancel(); } catch { /* nothing to read */ }
      res = await ask(host + check.older.path);
      if (check.older.ok.includes(res.status)) return { key: check.key, ok: true, detail: String(res.status), ms: Date.now() - started, label: check.label };
    }
    const ms = Date.now() - started;
    return check.ok.includes(res.status)
      ? { key: check.key, ok: true, detail: String(res.status), ms, label: check.label }
      : { key: check.key, ok: false, detail: `HTTP ${res.status}`, ms, label: check.label };
  } catch (err) {
    const detail = err.name === "TimeoutError" ? `no response in ${timeoutMs / 1000}s` : String(err.message || err);
    return { key: check.key, ok: false, detail, ms: Date.now() - started, label: check.label };
  }
}

// Every check, timed on a warm connection. The first request to the server from
// a Cloudflare machine pays for a new connection (connect, encryption, then the
// answer: three round trips), so a cold check read about four times its warm
// figure (150 ms on opening the app, 38 on a refresh).
// The first try decides pass or fail, exactly as one try always did, and a
// failed one is the answer, so an outage waits no longer; a passing one is
// asked again on the open connection, and that second answer gives the time.
export async function probeWarm(host, check, timeoutMs = PROBE_TIMEOUT_MS) {
  const first = await probe(host, check, timeoutMs);
  if (!first.ok) return first;
  const again = await probe(host, check, Math.min(timeoutMs, WARM_TIMEOUT_MS));
  return again.ok ? again : first;
}
// The checks this watcher runs: headscale's, its relay's and its admin's, or
// those PUT /api/v1/network found (cfg.checks). A Tailscale
// tailnet has none (no server of the user's); the demo's are made up and ask
// nothing, and fail only for its "start an outage" (demoDownNow).
export function checksFor(c) {
  // Nothing to check before a network is chosen (source_missing).
  if (c.edition === "public" && !c.configured) return [];
  // NetBird on the user's own server: that server's one check (NB_CHECK).
  if (nbOwnServer(c)) return [NB_CHECK];
  // A WireGuard server: its helper's report (wgCheck).
  if (wgKind(c.kind)) return [WG_CHECK];
  if (serverless(c.kind)) return [];
  const all = [...CORE_CHECKS, adminCheck(c)];
  return Array.isArray(c.checks) ? all.filter((k) => c.checks.includes(k.key)) : all;
}
export const probeAll = (env, timeoutMs, demoDown = false) => {
  const c = cfg(env);
  if (c.kind === "demo") return Promise.resolve(demoChecks(demoDown || demoDownNow(c)));
  // DEMO_NETBIRD's made-up server answers like the demo's (screenshots and tests only).
  if (c.demoNetbird && nbOwnServer(c)) return Promise.resolve(demoChecks(false).filter((r) => r.key === "health").map((r) => ({ ...r, label: NB_CHECK.label })));
  if (wgKind(c.kind)) return c.edition === "public" && !c.configured ? Promise.resolve([]) : wgCheck(env, c);
  // A NetBird server's address is its API's origin (cfg.nbApi), not `host`.
  const host = nbOwnServer(c) ? c.nbApi : c.host;
  return Promise.all(checksFor(c).map((k) => probeWarm(host, k, timeoutMs)));
};

export function humanDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/* ------------------------------------------------------------ uptime run */

// The keys of every check failing this tick, for the alert words' {failing}.
const failingKeys = (results) => results.filter((r) => !r.ok).map((r) => r.key);

// When the tick before this one ran (the `recent` doc's time): the public a1's
// "Last good check". Read once, on the first failing tick, unless loadState
// has it.
async function lastSampleAt(env, state) {
  const loaded = recentOf(state);
  if (loaded !== undefined) return (loaded && loaded.at) || null;
  try {
    const r = await env.STATE.get("recent", "json");
    return (r && r.at) || null;
  } catch {
    return null;
  }
}

async function runUptime(env) {
  // One KV read per tick, shared by every alert this run might send. The state
  // and settings go back to scheduled() too, so the daily run works on the
  // same copy rather than reading KV again a second after writing it.
  const pubEd = isPublic(env);
  // Maintenance mode (maint.js): the checks run and history is kept, the outage alerts wait.
  const quiet = pubEd && !!maintNow(cfg(env));
  // A window quiet hours started (`sched`, quiethours.js): what was said before it stays said through it, so what's
  // still off when it ends isn't said again every morning; only what went wrong during it is (watcher
  // 1.3.43). A one-off Stay quiet still forgets: what's still down is said when it ends.
  const quietSched = quiet && !!maintNow(cfg(env)).sched;
  const [state, settings, boxed] = await Promise.all([loadState(env), loadSettings(env), pubEd ? null : loadBoxNodes(env)]);
  // Without this tick's volatile part, a streak or a2's cadence could go by an
  // older copy and repeat or delay an alert; the next tick reads it again.
  if (pubEd && LOADED.get(state)?.recentFailed) throw new Error("recent couldn't be read; this tick waits for the next");
  const results = await probeAll(env);
  const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
  const now = Date.now();
  // The devices: the box report as today (personal); in public the source's own
  // read this tick, after the checks, merged with the helper's.
  // Not while headscale itself fails: its API is on the same server.
  // Its own try, like the device checks below: a source that throws must
  // never cost the uptime alerts.
  let view = { merged: boxed };
  if (pubEd) {
    try {
      view = await sourceView(env, state, now, !byKey.health || byKey.health.ok);
    } catch (err) {
      console.error(`source read: ${err.stack || err.message || err}`);
      view = { merged: null };
    }
  }
  const box = view.merged;
  // The Device page's week (devlog.js): from this check's fresh read of the list, kept in `recent`
  // with this tick's own write. A list that couldn't be read now (a rejected key, headscale down) adds nothing.
  // With the helper and no API key, the list is the helper's (source "helper"): fresh by its own report time.
  const listAt = view.apiAt || (box && box.source === "helper" ? box.nodesAt ?? box.at : 0);
  if (pubEd && box && box.nodes && cfg(env).kind !== "demo" && listAt && now - listAt <= DEVLOG_FRESH_MS) {
    DEVLOG_SEEN.set(state, { nodes: box.nodes, sig: netSigOf(cfg(env)) });
  }
  // Longer trends (trends.js, 1.3.7): the helper's report as this tick sees it, for saveRecent's day rows. Never the
  // demo's (its month is made up).
  if (pubEd && cfg(env).kind !== "demo") TREND_SEEN.set(state, box || null);
  const paused = pubEd ? new Set(problemsOf({ c: cfg(env), state, api: view.api, helper: view.helper, now, apiAt: view.apiAt }).paused) : new Set();
  // Rides along in the dead-man's check-in body, and in its /fail body when
  // the tick throws. The external check's log is the one place this is still
  // readable once the Worker itself is the suspect.
  const summary = results.map((r) => `${r.key}:${r.ok ? r.ms + "ms" : "FAIL " + r.detail}`).join(" ");

  try {
    const coreFailures = CORE_CHECKS.map((c) => byKey[c.key]).filter((r) => r && !r.ok);
    const core = state.core;

    // The public words say when it stopped answering and when it last did:
    // the first failing tick, and the tick before it. Kept on
    // the streak's own writes, so they cost nothing; the personal state has
    // neither (its words never say them).
    const pub = pubEd;
    let stillSent = false;
    const failingMoved = pub && core.lastFailing !== undefined && core.lastFailing !== failingKeys(results).join(",");
    // Back during quiet hours' window after a Down said before it (watcher 1.3.43): its Back online, now it's over.
    if (pub && !quiet && core.upOwed) {
      const o = core.upOwed;
      delete core.upOwed;
      if (Number.isFinite(o.since) && Number.isFinite(o.until)) await fire(env, settings, "a3", { detail: `Back up after ${humanDuration(o.until - o.since)}.`,
        url: sheetUrl("uptime"), subject: subject("recovered"), badge: false, state, event: { type: "server.up", since: o.since, until: o.until } });
    }
    if (coreFailures.length) {
      core.failStreak++;
      if (pub && core.failStreak === 1) {
        core.firstFailAt = now;
        core.lastGood = await lastSampleAt(env, state);
      }
      // For the box's report (receiveBoxReport); the streak's change writes
      // the state anyway, so this costs nothing.
      core.failedAt = now;
      const failing = coreFailures.map((r) => `  • ${r.label}: ${r.detail}`).join("\n");
      // Where it broke, as the box's own report has it: one line, last.
      const bx = extra(env, "box");
      const where = bx ? bx.boxTriage(box, core.failStreak, now, coreFailures.map((r) => r.key)) : "";
      // The public words for the same, from the helper's report.
      const publicTriage = pub ? triageLine(box, core.failStreak, now, coreFailures.map((r) => r.key), cfg(env)) : "";
      // A WireGuard server: which of the three things its helper's report can mean (alerts.js WG_TITLE).
      const wgWhy = pub && wgKind(cfg(env).kind) ? ((wgStatus(box, cfg(env), now) || {}).why || "silent") : "";
      // The hint line's best guess (1.3.2, alerts.js GUESS), from this tick's checks.
      const guess = pub ? outageGuess(cfg(env), results, publicTriage, helperSilent(box, core.failStreak, now)) : null;
      const tail = where ? `\n\n${where}` : "";
      // The demo's "start an outage" is said on its first check:
      // the reviewer is watching for it.
      const threshold = pub && demoDownNow(cfg(env), now) ? 1 : FAIL_THRESHOLD;
      // Where it broke, for the outage's report (the outage's record below), in `recent`.
      if (pub) { if (publicTriage) core.where = publicTriage; else delete core.where; }
      // Maintenance: down is kept as it happens, and owed (`unsaid`) until the window ends. Said before the window
      // and still down when it ends counts as owed too: the normal Down alert goes out then. Quiet hours' window
      // (`quietSched`, watcher 1.3.43): what was said before it stays said, so no second Down after it.
      if (quiet && core.down && !quietSched) core.unsaid = true;
      if (quiet && !core.down && core.failStreak >= threshold) {
        core.down = true;
        core.since = now;
        core.lastNotified = now;
        core.unsaid = true;
        noteEvents(state, { type: "server.down", since: core.firstFailAt || now }, now);
      } else if (quiet) {
        // Nothing goes out while it's on: no Still down, no card (it ended with the window's start).
      } else if ((!core.down && core.failStreak >= threshold) || (pub && core.down && core.unsaid)) {
        core.down = true;
        if (!core.since) core.since = now;
        core.lastNotified = now;
        delete core.unsaid;
        const body = `Failing checks:\n${failing}\n\n${cfg(env).host}${sshLine()}\nCheck /etc/resolv.conf first after a reboot.${tail}`;
        // Web push goes out urgent, and is held a day for a phone that is off:
        // a late DOWN still matters. Its tap opens Uptime; Bark's re-checks.
        const sent = await fire(env, settings, "a1", {
          detail: body,
          url: sheetUrl("uptime"),
          barkUrl: checkUrl(env),
          subject: subject("DOWN"),
          urgency: "high",
          ttl: 86400,
          state,
          event: { type: "server.down", since: core.firstFailAt || now, lastGood: core.lastGood || null, failing: failingKeys(results), triage: pub ? publicTriage : "", streak: core.failStreak, ...(wgWhy ? { wg: wgWhy } : {}),
            ...(guess ? { guess } : {}),
            // A reboot asked for in Upkeep (1.3) that hasn't come back by the end of its quiet window: said so.
            ...(pub && rebootUnback(cfg(env), now) ? { reboot: rebootUnback(cfg(env), now) } : {}) },
        });
        // Bark's resend of a1 to the phones it missed (bark).
        const bk = extra(env, "bark");
        if (bk) await bk.a1Sent(env, settings, core, sent, body, checkUrl(env));
      } else if (core.down) {
        const bk = extra(env, "bark");
        if (bk && core.barkRetry > 0) {
          await bk.a1Retry(env, settings, core, `Down ${humanDuration(now - core.since)}.\n${failing}\n${sshLine()}${tail}`, checkUrl(env));
        }
        // I'm on it (1.3.6, appapi.js takeOutage): once someone took this outage, no more Still down for anyone; the
        // outage card keeps its own updates (below), and Back online still goes to everyone.
        const taken = pub && !!tookFor(cfg(env), core.firstFailAt || core.since);
        if (!taken && now - core.lastNotified >= repeatMs(settings)) {
          core.lastNotified = now;
          stillSent = true;
          // Repeats default to timeSensitive, not critical: nag through Focus,
          // but don't blast through silent mode every 30 minutes all night.
          await fire(env, settings, "a2", {
            detail: `Down ${humanDuration(now - core.since)}.\n${failing}${tail}`,
            url: sheetUrl("uptime"),
            barkUrl: checkUrl(env),
            badge: false,
            urgency: "high",
            state,
            event: { type: "server.still", since: core.firstFailAt || core.since, failing: failingKeys(results), triage: pub ? publicTriage : "", ttl: Math.round(repeatMs(settings) / 1000), laPriority: failingMoved ? 10 : 5, ...(wgWhy ? { wg: wgWhy } : {}),
              ...(guess ? { guess } : {}) },
          });
        }
        // The outage Live Activity between alerts: every third
        // check while down, and at once when what is failing changes.
        if (pub && !stillSent && (failingMoved || (core.failStreak - FAIL_THRESHOLD) % 3 === 0)) {
          try {
            await liveUpdate(env, { name: cfg(env).name, since: core.firstFailAt || core.since, failing: failingKeys(results), priority: failingMoved ? 10 : 5 });
          } catch (err) {
            console.error(`live activity: ${err.message || err}`);
          }
        }
      }
      if (pub) core.lastFailing = failingKeys(results).join(",");
    } else {
      if (core.down) {
        // A public watcher records it from the first failed check, as its
        // Back online, the page's clock and failingSince count it (1.0.9).
        const from = (pub && core.firstFailAt) || core.since;
        const maintMs = pub ? maintOverlap(cfg(env).maint, from, now) : 0;
        // Who took it (I'm on it, 1.3.6), for its report.
        const took = pub ? tookFor(cfg(env), from) : null;
        recordOutage(state, { kind: "core", at: now, ms: now - from, ...(pub && core.lastFailing ? { failing: core.lastFailing.split(",") } : {}),
          ...(pub && core.where ? { where: core.where } : {}), ...(maintMs ? { maintMs } : {}), ...(took ? { took: { who: took.who, at: took.at } } : {}) });
        const body = `Back up after ${humanDuration(now - core.since)}.`;
        // Came back during maintenance, or before its owed Down went out: nothing sent, the facts kept. During quiet
        // hours' window after a Down said before it: its Back online is owed, sent once the window is over (1.3.43).
        if (pub && quietSched && !core.unsaid) core.upOwed = { since: core.firstFailAt || core.since, until: now };
        else if (quiet || core.unsaid) noteEvents(state, { type: "server.up", since: from, until: now }, now);
        else await fire(env, settings, "a3", { detail: body, url: sheetUrl("uptime"), subject: subject("recovered"), badge: false, state,
          event: { type: "server.up", since: core.firstFailAt || core.since, until: now } });
      }
      if (pub) { delete core.firstFailAt; delete core.lastGood; delete core.lastFailing; delete core.where; delete core.unsaid; }
      core.down = false;
      core.failStreak = 0;
      core.failedAt = null;
      core.since = null;
      core.lastNotified = null;
      core.barkRetry = 0;
      core.barkPending = [];
    }

    // The admin panel (Headplane) is the dashboard only — the tailnet keeps
    // working without it — so it gets one normal alert and no repeats. It is
    // judged only while the core passes: when the whole box is unreachable the
    // admin check fails with it, adds nothing a1 has not said, and its
    // "Tailnet itself is fine" would be false. Its state waits until then.
    // In public it is a row of its own (a4), whose words say
    // when it stopped answering: the first failing tick, kept with the
    // streak (in `recent`), so it costs nothing.
    const admin = state.admin;
    const adminResult = byKey.admin;
    // Back during quiet hours' window after a Down said before it (watcher 1.3.43): its back, now it's over.
    if (pub && !quiet && admin.upOwed) {
      const o = admin.upOwed;
      delete admin.upOwed;
      if (Number.isFinite(o.since) && Number.isFinite(o.until)) await fire(env, settings, "a4", { title: `✅🖥️ ${conf().adminName} recovered`,
        detail: `Back up after ${humanDuration(o.until - o.since)}.`, tag: "a4", badge: false, state, event: { type: "admin.up", since: o.since, until: o.until } });
    }
    // 1.3.7: with a34 Headplane down on and the helper reporting Headplane, a34 says it (with the helper's reason) and
    // a4 keeps its count but not its alert, so one outage isn't said twice (servertools.js hpCovers).
    const hpSays = pub && cfg(env).kind === "headscale" && hpCovers(!!alertById(env)[HP_ROW] && alertSettings(env, settings, HP_ROW).on, box, now);
    if (!coreFailures.length && adminResult) {
      if (!adminResult.ok) {
        admin.failStreak++;
        if (pub && (admin.failStreak === 1 || !admin.firstFailAt)) admin.firstFailAt = now;
        // Maintenance, as the server's above: kept, and owed until the window ends (quiet hours' window: one said
        // before it stays said, 1.3.43).
        if (quiet) {
          if (!admin.down && admin.failStreak >= FAIL_THRESHOLD) { admin.down = true; admin.since = now; admin.unsaid = true; delete admin.told; }
          else if (admin.down && !quietSched) { admin.unsaid = true; delete admin.told; }
        } else if ((!admin.down && admin.failStreak >= FAIL_THRESHOLD) || (pub && admin.down && admin.unsaid)) {
          admin.down = true;
          if (!admin.since) admin.since = now;
          delete admin.unsaid;
          // That this down was said (lasting, on this tick's write): a 1.0.5
          // watcher kept admin.down without its alert, and a back may only
          // follow a down that went out.
          if (pub && !hpSays) admin.told = true;
          if (!hpSays) await fire(env, settings, "a4", {
            detail: `${adminCheck().label}: ${adminResult.detail}\nTailnet itself is fine.`,
            state,
            ...(pub ? { event: { type: "admin.down", since: admin.firstFailAt || now, path: cfg(env).adminPath || "/admin" } } : {}),
          });
        }
      } else {
        if (admin.down) {
          const adminFrom = (pub && admin.firstFailAt) || admin.since;
          const adminMaint = pub ? maintOverlap(cfg(env).maint, adminFrom, now) : 0;
          recordOutage(state, { kind: "admin", at: now, ms: now - adminFrom, ...(adminMaint ? { maintMs: adminMaint } : {}) });
          // Through the a4 row, so it goes wherever "admin down" went, and
          // with the same tag it replaces that notice where tags are honored
          // (not on iOS, WebKit bug 258922). In public only after a down
          // that was said (admin.told).
          if (pub && quietSched && admin.told) admin.upOwed = { since: admin.firstFailAt || admin.since, until: now };
          else if (!quiet && (!pub || admin.told)) await fire(env, settings, "a4", {
            title: `✅🖥️ ${conf().adminName} recovered`,
            detail: `Back up after ${humanDuration(now - admin.since)}.`,
            tag: "a4",
            badge: false,
            state,
            ...(pub ? { event: { type: "admin.up", since: admin.firstFailAt || admin.since, until: now } } : {}),
          });
        }
        admin.down = false;
        admin.failStreak = 0;
        admin.since = null;
        if (pub) { delete admin.firstFailAt; delete admin.told; delete admin.unsaid; }
      }
    }

    // a22 (1.3): today's a9 picks that aren't exit nodes move to a22 once, before either judges this tick.
    if (pubEd) {
      try {
        await moveDevPicks(env, state, settings, box, now);
      } catch (err) {
        console.error(`device picks move: ${err.stack || err.message || err}`);
      }
    }
    // a27 and a28 (1.3.25, Home alerts): before a9's and a22's judging, so an Internet down said this tick holds its
    // devices' offline alerts this tick too. Its own try. Held while the server fails a check.
    if (pubEd) {
      try {
        await checkHome(env, state, settings, box, now, { quiet, serverDown: !!core.down || coreFailures.length > 0, paused, addrOf: homeAddr(env, view) });
      } catch (err) {
        console.error(`home alerts: ${err.stack || err.message || err}`);
      }
    }
    // a41 (1.3.8, exitip.js), Exit IP changed: after checkHome, in its own try.
    if (pubEd) {
      try {
        await checkExitIpTick(env, state, settings, box, now, { quiet });
      } catch (err) {
        console.error(`exit ip: ${err.stack || err.message || err}`);
      }
    }
    // a60 (1.3.8, exits.js), Exit has no internet: from the helper's reads through each exit on the server, in its own try.
    // headscale's own servers only (the helper reads headscale's exits); its tap opens Devices at the exit.
    if (pubEd) {
      try {
        const c = cfg(env);
        const a = settings.alerts[EXITS_ROW];
        await checkNoNet({ state, box, now, quiet, said: exitSaid(state.exitIp), self: selfNode(env, box) || "",
          on: !!alertById(env)[EXITS_ROW] && c.kind === "headscale" && !!a && a.on !== false,
          send: (event) => fire(env, settings, EXITS_ROW, { detail: "", url: sheetUrl("devices", { dev: event.id }), badge: false, state, event }) });
      } catch (err) {
        console.error(`exit no internet: ${err.stack || err.message || err}`);
      }
    }
    // Its own try: a fault in the exit-node watch must never cost the uptime
    // alerts above their state write, or the dead-man's check-in below.
    // a22 rides here too, held while the server's outage is open (a1).
    try {
      await checkPickedNodes(env, state, settings, box, now, paused, quiet, !!core.down, quietSched);
    } catch (err) {
      console.error(`picked-node check: ${err.stack || err.message || err}`);
    }
    // a23 (1.3.2), Relay only: its own try, after the picked nodes, so a fault in it costs nothing else.
    if (pubEd) {
      // 1.3.39: what a23, a26 and a37 find crossed this tick, said together after all three (sayConnTrouble).
      const trouble = [];
      try {
        await checkRelayed(env, state, settings, box, now, { quiet, serverDown: !!core.down, out: trouble });
      } catch (err) {
        console.error(`relay only: ${err.stack || err.message || err}`);
      }
      // 1.3.4: a24 Flaky device, a25 Shared network down, a26 Packet loss, each in its own try.
      for (const [what, check] of [["flaky device", checkFlaky], ["shared network", checkNetDown], ["packet loss", checkLoss]]) {
        try {
          await check(env, state, settings, box, now, { quiet, serverDown: !!core.down, out: trouble });
        } catch (err) {
          console.error(`${what}: ${err.stack || err.message || err}`);
        }
      }
      // 1.3.7 (exitslow.js): a37 Exit node slow, from the same round trips as a23 and a26, in its own try.
      try {
        const c = cfg(env);
        const a = settings.alerts[SLOW_ROW];
        await checkExitSlow({ state, box, now, quiet, serverDown: !!core.down,
          on: !!alertById(env)[SLOW_ROW] && !!a && a.on !== false && !wgKind(c.kind) && c.kind !== "sites",
          demoTyp: c.kind === "demo" ? demoUsual(now) : null, out: trouble });
      } catch (err) {
        console.error(`exit node slow: ${err.stack || err.message || err}`);
      }
      // 1.3.39: their pushes, in their own try.
      try {
        await sayConnTrouble(env, state, settings, now, trouble);
      } catch (err) {
        console.error(`connection trouble: ${err.stack || err.message || err}`);
      }
      // 1.3.36 (gadgets.js): a39 Gadget offline, from the helper's pings of the gadgets you watch, in its own try.
      try {
        const c = cfg(env);
        const a = settings.alerts[GADGET_ROW];
        const bx = plainKind(c.kind) ? boxNameOf(box) : "";
        await checkGadgets({ state, box, now, quiet, keep: quietSched, serverDown: !!core.down, picks: c.gadgets,
          on: !!alertById(env)[GADGET_ROW] && !!a && a.on !== false && c.kind !== "sites" && c.kind !== "demo",
          send: (event) => fire(env, settings, GADGET_ROW, { detail: "", url: sheetUrl("devices", { pkg: "gadgets" }), badge: false, state,
            event: { ...event, ...(bx ? { box: bx } : {}) } }) });
      } catch (err) {
        console.error(`gadget offline: ${err.stack || err.message || err}`);
      }
    }
    // The same rule for the new-device alert and the month's tally.
    try {
      await checkNewNodes(env, state, settings, box, now, paused);
      if (isPublic(env)) await checkExitPending(env, state, settings, box, paused);
      trackBox(state, box, now, watched(env, box));
    } catch (err) {
      console.error(`new-device check: ${err.stack || err.message || err}`);
    }
    try {
      const ac = extra(env, "access");
      if (ac) await ac.checkAccess(env, state, settings, box, now);
      // The public a12 reads headscale's API itself, once an hour.
      // 1.3.7: while a35 says the access rules' changes (servertools.js rulesCovers), a12 leaves out its own line on them.
      else if (pubEd) {
        await checkAccessPublic(env, state, settings, view.src, now, !byKey.health || byKey.health.ok, paused,
          rulesCovers(!!alertById(env)[RULES_ROW] && alertSettings(env, settings, RULES_ROW).on, box, now));
      }
    } catch (err) {
      console.error(`access check: ${err.stack || err.message || err}`);
    }
    try {
      const rl = extra(env, "relay");
      if (rl) await rl.checkRelay(env, state, settings, box, now);
    } catch (err) {
      console.error(`relay check: ${err.stack || err.message || err}`);
    }

    if (pubEd) {
      // A center lookup's stamp (1.0.6's centerSoon) goes: the phone places
      // the server now (PUT /api/v1/server).
      setSrcVol(state, "center", null);
      // Upkeep's headscale version and key clock on a fresh install, before
      // the save carries when they were tried (upkeepSoon).
      try {
        await upkeepSoon(env, state, view.src, now, !byKey.health || byKey.health.ok);
      } catch (err) {
        console.error(`upkeep reads: ${err.message || err}`);
      }
      // The server's own trouble (a19, 1.1): its helper's disk, services and nightly backup.
      try {
        await checkTrouble(env, state, settings, box, now, { serverOk: !coreFailures.length && !core.down, quiet });
      } catch (err) {
        console.error(`server trouble: ${err.message || err}`);
      }
      // The disk-full forecast (a33, 1.3.6): from the helper's daily disk readings (vitals.js diskForecast).
      try {
        await checkDiskFill(env, state, settings, box, now, { serverOk: !coreFailures.length && !core.down, quiet });
      } catch (err) {
        console.error(`disk filling: ${err.message || err}`);
      }
      // Container health (a20, 1.3): from the helper's report, only while switched on (docker.js). Its alerts open
      // the app's Containers screen (sheet "containers"); the page has none, so a link opens its Uptime.
      try {
        // A plain helper's machine (1.3.26): its containers, named for it, whatever the checked server does.
        const bx = plainKind(cfg(env).kind) ? boxNameOf(box) : "";
        await checkDocker({ settings, box, state, now, serverOk: (!coreFailures.length && !core.down) || !!bx, quiet,
          send: (event) => fire(env, settings, "a20", { detail: "", url: sheetUrl("uptime"), badge: false, state, event: bx ? { ...event, box: bx } : event }) });
      } catch (err) {
        console.error(`containers: ${err.message || err}`);
      }
      // 1.3.31 (serverwatch.js): a29 SSH sign-in, a30 Restarted on its own and a32 Too hot (1.3.8: and a40 Runaway CPU),
      // from the helper's report, each in its own try. A plain helper's machine's are said with its name, as a19's. Not the demo's (made up).
      // 1.3.39: a29 knows each sign-in's user and address pair by its digest with the endpoint salt (a31's; made on
      // first need, the helper's enroll's; never the address), asked only on a tick with a sign-in to look at.
      let sshSalt = null;
      for (const [what, id, check] of [["ssh sign-ins", SSH_ROW, checkSsh], ["restarted", RESTART_ROW, checkRestart], ["too hot", HOT_ROW, checkHot], ["runaway cpu", CPU_ROW, checkCpu]]) {
        try {
          const c = cfg(env);
          const bx = plainKind(c.kind) ? boxNameOf(box) : "";
          await check({ state, box, now, on: !!alertById(env)[id] && c.kind !== "demo" && c.kind !== "sites" && alertSettings(env, settings, id).on,
            quiet, windows: c.maint, named: bx ? { box: bx } : {}, open: (text) => unseal(env, text, SSH_PURPOSE),
            digest: async (s) => digest16(sshSalt || (sshSalt = await epSaltOf(env, view.src || await loadSource(env))), s),
            send: (event) => fire(env, settings, id, { detail: "", url: sheetUrl("uptime"), badge: false, state, event }) });
        } catch (err) {
          console.error(`${what}: ${err.message || err}`);
        }
      }
      // 1.3.8 (calls.js): a50 Home relay flapping and a52 Server's relay (headscale's own relays), a53
      // Certificate renewal failing (Caddy's log, a plain helper's machine's too), each in its own try; a51 Exit path slow
      // after sayConnTrouble, so a device a23, a26 or a37 just spoke for is held.
      for (const [what, id, check] of [["home relay flapping", FLAP_ROW, checkFlap], ["server's relay", OWN_RELAY_ROW, checkOwnRelay], ["certificate renewal", RENEW_ROW, checkRenew]]) {
        try {
          const c = cfg(env);
          const bx = plainKind(c.kind) ? boxNameOf(box) : "";
          const kindOk = id === RENEW_ROW ? c.kind !== "demo" && c.kind !== "sites" : c.kind === "headscale";
          await check({ state, box, now, on: !!alertById(env)[id] && kindOk && alertSettings(env, settings, id).on, quiet,
            named: bx ? { box: bx } : {},
            send: (event) => fire(env, settings, id, { detail: "", url: sheetUrl("upkeep"), badge: false, state, event }) });
        } catch (err) {
          console.error(`${what}: ${err.message || err}`);
        }
      }
      try {
        const c = cfg(env);
        const crossed = checkExitPath({ state, box, now, quiet, connSaid: state.connSaid || {}, relayRun: relayMemo(state.relayRun) ? state.relayRun : {},
          on: !!alertById(env)[PATH_ROW] && c.kind === "headscale" && alertSettings(env, settings, PATH_ROW).on && !core.down });
        if (crossed && crossed.length) {
          await fire(env, settings, PATH_ROW, { detail: "", url: sheetUrl("devices", { dev: crossed[0].id }), badge: false, state, event: { type: "exit.path", nodes: crossed } });
        }
      } catch (err) {
        console.error(`exit path: ${err.message || err}`);
      }
      // 1.3.7 (servertools.js): a34 Headplane down, from the helper's word on it and the admin page's outside check
      // (a4's count). headscale's own servers only; held while the server's checks fail (Server down says it).
      try {
        const c = cfg(env);
        await checkHeadplane({ state, box, now, on: !!alertById(env)[HP_ROW] && c.kind === "headscale" && alertSettings(env, settings, HP_ROW).on,
          quiet, serverBad: coreFailures.length > 0 || !!core.down, adminDown: !!state.admin.down, path: c.adminPath || "/admin",
          send: (event) => fire(env, settings, HP_ROW, { detail: "", url: sheetUrl("uptime"), badge: false, state, event }) });
      } catch (err) {
        console.error(`headplane: ${err.message || err}`);
      }
      // 1.3.7 (servertools.js): a35 Access rules changed, from the helper's digest of headscale's access rules (never
      // the rules). headscale's own servers only. Its tap opens Upkeep, where Roll back is.
      try {
        const c = cfg(env);
        await checkRules({ state, box, now, on: !!alertById(env)[RULES_ROW] && c.kind === "headscale" && alertSettings(env, settings, RULES_ROW).on, quiet,
          send: (event) => fire(env, settings, RULES_ROW, { detail: "", url: sheetUrl("upkeep"), badge: false, state, event }) });
      } catch (err) {
        console.error(`access rules: ${err.message || err}`);
      }
      // 1.3.8 (hstools.js): a45 MagicDNS boot trap and a46 Sign-in down, from the helper's words on them.
      // headscale's own servers only; each in its own try. Their taps open Upkeep, where their rows are.
      for (const [what, id, check] of [["boot dns", BOOTDNS_ROW, checkBootDns], ["sign-in", SIGNIN_ROW, checkSignIn]]) {
        try {
          const c = cfg(env);
          await check({ state, box, now, on: !!alertById(env)[id] && c.kind === "headscale" && alertSettings(env, settings, id).on, quiet,
            send: (event) => fire(env, settings, id, { detail: "", url: sheetUrl("upkeep"), badge: false, state, event }) });
        } catch (err) {
          console.error(`${what}: ${err.message || err}`);
        }
      }
      // 1.3.8 (control.js): a70 Peer relay, from the helper's `pr`: a new pair through the server's peer relay, the
      // relay off for 10 minutes, and back. Its tap opens the first device's page.
      try {
        const c = cfg(env);
        const bx = plainKind(c.kind) ? boxNameOf(box) : "";
        await checkPeerRelay({ state, box, now, on: !!alertById(env)[PR_ROW] && c.kind !== "demo" && c.kind !== "sites" && alertSettings(env, settings, PR_ROW).on,
          quiet, named: bx ? { box: bx } : {},
          send: (event) => fire(env, settings, PR_ROW, { detail: "", url: event.nodes && event.nodes[0] ? sheetUrl("devices", { dev: event.nodes[0].id }) : sheetUrl("upkeep"), badge: false, state, event }) });
      } catch (err) {
        console.error(`peer relay: ${err.message || err}`);
      }
      // Check-in links: late, failed and back, from their own records.
      try {
        await checkBeats(env, state, settings, now);
      } catch (err) {
        console.error(`check-ins: ${err.message || err}`);
      }
      // Sites & servers: checked, and down, back and slow sent.
      try {
        await checkSites(env, state, settings, now);
      } catch (err) {
        console.error(`sites: ${err.message || err}`);
      }
      // The outage card for a site or the exit node a device goes out through (app 1.1), after the
      // sites and exit nodes have said what's down this tick; the server's own outage wins.
      try {
        await islandTick(env, state, settings, box, now, { serverDown: !!core.down, quiet });
      } catch (err) {
        console.error(`outage card: ${err.message || err}`);
      }
    }

    // The app's widgets and Check now control, when what
    // they show changed: only for devices with Alerts and those tokens.
    // After the check-ins and sites (1.1.1), so a site that went down this
    // tick is in it: counted in what's open ("1 down") and in the widgets'.
    // A sites-only watcher (or a tailnet) has no server checks, so its
    // status stays "up"; its sites say what's down.
    try {
      const nodes = Object.values((box && box.nodes) || {});
      const exits = nodes.filter((n) => n.exit);
      const ups = watched(env, box).filter((i) => isNewer(parseVersion(state.versions[i.key] || i.baseline || installedVersion(i, box)), parseVersion(installedVersion(i, box)))).length;
      const c = cfg(env);
      const sites = siteCounts(state, !pubEd ? [] : c.kind === "demo" ? DEMO_SITES : c.sites || []);
      const surf = await surfacePushes(env, state.appSurf, {
        status: core.down ? "down" : "up", online: nodes.filter((n) => n.online).length, total: nodes.length,
        exitsOn: exits.filter((n) => n.online).length, exits: exits.length,
        open: (core.down ? 1 : Object.keys(state.nodeAlerts || {}).length) + sites.down, updates: ups, sites,
      });
      if (surf) state.appSurf = surf;
    } catch (err) {
      console.error(`app surfaces: ${err.message || err}`);
    }

    if (pubEd) {
      // In public `recent` carries the state's volatile part (VOLATILE_CORE).
      await saveTick(env, state, results, now);
    } else {
      await saveState(env, state);
      await saveRecent(env, results, now);
    }
  } catch (err) {
    err.summary = summary;
    throw err;
  }
  return { summary, state, settings, box, paused };
}

/* ------------------------------------------------- the hint line (1.3.2) */

// The hint line: a best guess at where an outage is, in the body's last line,
// from rules on what this tick already knows (no AI, nothing read for it), always "Looks like …" (alerts.js GUESS,
// ispLine). No rule matches, no line.
//
// Server down and Still down, on a headscale server (and the demo's): "headscale" when /health failed while another
// check (the DERP relay, the admin page) still answered; "server" when every check failed, two or more. With the
// helper's triage line its word is the better one, so no guess rides with it, unless that line says the
// helper itself went silent, which fits the whole server being down. A reboot you asked for has its own first line.
function outageGuess(c, results, triage, silent) {
  if (c.kind !== "headscale" && c.kind !== "demo") return null;
  if (triage && !silent) return null;
  const ran = (results || []).filter((r) => r && r.key);
  const health = ran.find((r) => r.key === "health");
  if (!health || health.ok || ran.length < 2) return null;
  return ran.some((r) => r.ok) ? "headscale" : "server";
}

// Exit node offline and Device offline: the devices in the alert share a provider (their network's short name), and
// other devices on it went offline within ISP_DROP_MS of the first, by the source's own off times: {org, n}.
const ISP_DROP_MS = 3 * 60e3;
export function ispGuess(box, ids) {
  const nodes = (box && box.nodes) || {};
  const org = (n) => (n && n.net && n.net.org ? shortOrg(n.net.org) : "");
  const first = nodes[ids[0]], p = org(first);
  if (!p || !Number.isFinite(first.since) || ids.some((id) => org(nodes[id]) !== p)) return null;
  // Other devices: none of the alert's own, all of which are already named in it.
  const own = new Set(ids.map(String));
  const n = Object.entries(nodes).filter(([id, x]) => !own.has(id) && x && !x.online && org(x) === p
    && Number.isFinite(x.since) && Math.abs(x.since - first.since) <= ISP_DROP_MS).length;
  return n ? { org: p, n } : null;
}

/* ------------------------------------------- the outage card, 1.1's kinds */

// What islandCards (appchan.js) needs from this tick: the sites a16 said down (not owed by maintenance), oldest
// first; the exit nodes a9 said offline; each row's Send to while it's on and This iPhone is; and the tailnet's
// nodes, for the exit node each device goes out through.
async function islandTick(env, state, settings, box, now, { serverDown, quiet }) {
  const c = cfg(env);
  const list = c.kind === "demo" ? DEMO_SITES : c.sites || [];
  const held = state.sites && typeof state.sites === "object" ? state.sites : {};
  // A site whose own alerts are off (1.3.7) gets no card either.
  // Page must say (watcher 1.3.36): one that answers without its words isn't "Not answering" (`says`, from this tick's why).
  const recs = SITE_RECS.get(state) || {};
  const sites = list.filter((s) => held[s.id] && held[s.id].down && !held[s.id].unsaid && alertsOn(s))
    .map((s) => ({ id: s.id, name: s.name, since: held[s.id].down, ...(recs[s.id] && recs[s.id].last && isSaysWhy(recs[s.id].last.why) ? { says: true } : {}) }))
    .sort((a, b) => a.since - b.since || byNameCmp(a.name, b.name));
  const nodes = (box && box.nodes) || {};
  const exits = {};
  for (const [id, since] of Object.entries(state.nodeAlerts || {})) {
    exits[id] = { name: (nodes[id] && nodes[id].name) || `node ${id}`, since: Number(since) || now };
  }
  const on = settings.channels || channelDefaults(env);
  const sendTo = (row) => {
    if (!alertById(env)[row] || on.app === false) return null;
    const a = alertSettings(env, settings, row);
    return a.on ? appTargets(a.chan) : null;
  };
  await islandCards(env, state, { serverDown, quiet, sites, sitesPaused: SITE_PAUSED_DOWN.has(state), sitesFor: (d) => deviceKnows(d, "sites"), siteTo: sendTo("a16"),
    exits, exitTo: sendTo("a9"), nodes }, now);
}

/* ------------------------------------------------------ server trouble */

// a19 (1.1): the server's disk past DISK_WARN, a service stopped, a nightly
// backup failed (vitals.js serverTrouble). Once when trouble starts; again
// only for a new kind while it lasts, the body naming all that is open; once
// healthy when all of it clears, replacing it (the same collapse label).
// Judged only on the helper's fresh report (vitals `stale`: none for an hour),
// newer than the server's last outage, while the server's own checks pass
// and outside maintenance: a silent helper, an outage (a1's to say) and a
// report from during one say nothing, and what was said waits as it is. In
// maintenance, trouble that clears is forgotten without a word. A reboot
// waiting is never trouble. A disk said full clears only under DISK_CLEAR
// (80%), not 85%. `state.trouble` ({keys, since}): what was said,
// lasting, written only when it changes. Not the demo's: its helper is made up.
// A plain helper's machine (1.3.26) is not the server the watcher checks (a self-hosted NetBird's): that one's outages
// hold nothing back, and each alert names the machine (`box`, alerts.js buildEvent).
async function checkTrouble(env, state, settings, box, now, { serverOk, quiet }) {
  if (cfg(env).kind === "demo") return;
  const m = serverVitals(env, box, now);
  const bx = plainKind(cfg(env).kind) ? boxNameOf(box) : "";
  if (!m || m.stale || !(serverOk || bx)) return;
  const lastOutage = bx ? null : (state.history || []).find((h) => h.kind === "core");
  if (lastOutage && m.at <= lastOutage.at) return;
  const named = bx ? { box: bx } : {};
  let held = state.trouble;
  // A service muted since it was said (ignored in Upkeep, 1.3.4) is let go without a word: never "healthy" for it.
  if (held && held.keys.some((k) => k.startsWith("svc:") && mutedUnit(k.slice(4), cfg(env).ignoredUnits))) {
    const keys = held.keys.filter((k) => !(k.startsWith("svc:") && mutedUnit(k.slice(4), cfg(env).ignoredUnits)));
    if (keys.length) state.trouble = held = { ...held, keys };
    else { delete state.trouble; held = undefined; }
  }
  // A disk already said stays open until under 80% (DISK_CLEAR), so one hovering at 85% doesn't flap.
  const t = serverTrouble(m, held ? held.keys : []);
  // Memory lasts the server's day: once it clears (midnight there), it's let go without a word, so the next
  // day's is news again and an all-clear never says "healthy" for it. Written only on that change.
  if (held && held.keys.some((k) => QUIET_KEYS.includes(k) && !t.keys.includes(k))) {
    const keys = held.keys.filter((k) => !(QUIET_KEYS.includes(k) && !t.keys.includes(k)));
    if (keys.length) state.trouble = held = { ...held, keys };
    else { delete state.trouble; held = undefined; }
  }
  // Trouble that's only 1.3.4's (a failing disk, SMART; memory) goes only to an app that knows `app134`, its
  // healthy too (appchan knowsRow): an older app has no Disk health or Memory row to open.
  const onlySmart = (keys) => keys.length > 0 && keys.every(keys134);
  if (held && !t.keys.length) {
    delete state.trouble;
    if (!quiet) await fire(env, settings, "a19", { detail: "", url: sheetUrl("uptime"), badge: false, state,
      event: { type: "server.healthy", since: held.since, until: now, ...(onlySmart(held.keys) ? { onlySmart: true } : {}), ...named } });
    return;
  }
  if (quiet) return;
  const said = new Set(held ? held.keys : []);
  if (!t.keys.some((k) => !said.has(k))) return;
  state.trouble = { keys: [...new Set([...said, ...t.keys])].sort(), since: held ? held.since : now };
  await fire(env, settings, "a19", { detail: "", url: sheetUrl("uptime"), badge: false, state,
    event: { type: "server.trouble", disk: t.disk, down: t.down, backup: t.backup, ...(t.smart.length ? { smart: t.smart } : {}),
      ...(t.oom ? { oom: t.oom } : {}), ...(onlySmart(state.trouble.keys) ? { onlySmart: true } : {}), since: state.trouble.since, ...named } });
}

// a33 (1.3.6, pingaling Pro), Disk filling: the helper's disk readings, one a day (vitals.js diskForecast),
// rising steadily to full in FILL_ALERT_DAYS or fewer is said once; again only when it gets much worse (half the days
// last said, or fewer), never for the same days twice. `state.diskFill` ({days, at}: what was said), lasting, written
// only when it's said or let go: the episode ends when there's no forecast any more (a cleanup, a flat week) or it's
// more than FILL_CLEAR_DAYS out, so a later rise is news again. No back alert. Held while the server's checks fail
// (a1's to say) and while its helper is silent; in maintenance it's kept and said when the window ends. Off, or
// where the row can't apply, forgets it. Not the demo's: its helper is made up. A plain helper's machine (1.3.26) is
// named for itself, and the checked server's outages hold nothing back, as a19's.
const FILL_CLEAR_DAYS = 21;
export const DISKFILL_ROW = "a33";
async function checkDiskFill(env, state, settings, box, now, { serverOk, quiet }) {
  if (!alertById(env)[DISKFILL_ROW] || cfg(env).kind === "demo") return;
  const a = settings.alerts[DISKFILL_ROW];
  if (a && a.on === false) { delete state.diskFill; return; }
  const m = serverVitals(env, box, now);
  const bx = plainKind(cfg(env).kind) ? boxNameOf(box) : "";
  if (!m || m.stale || !(serverOk || bx)) return;
  const f = m.fill;
  const held = state.diskFill && Number.isFinite(state.diskFill.days) ? state.diskFill : null;
  if (!f || f.days > FILL_CLEAR_DAYS) { if (held) delete state.diskFill; return; }
  if (f.days > FILL_ALERT_DAYS || quiet) return;
  if (held && f.days > Math.floor(held.days / 2)) return;
  state.diskFill = { days: f.days, at: now };
  await fire(env, settings, DISKFILL_ROW, { detail: "", url: sheetUrl("upkeep"), badge: false, state,
    event: { type: "disk.fill", days: f.days, perDay: f.perDay, pct: f.pct, ...(bx ? { box: bx } : {}) } });
}

/* ------------------------------------------------------ check-in links */

// The links and their records (checkins.js); the demo's two are made up.
async function linksAndBeats(env, now = Date.now()) {
  const c = cfg(env);
  if (c.kind === "demo") return { links: DEMO_LINKS, beats: demoBeats(now, c) };
  const links = c.checkins || [];
  return { links, beats: await Promise.all(links.map((l) => loadBeat(env, l.id))) };
}

// a15 for each link that went quiet, failed or is back. Nothing read while
// there are no links and nothing is held.
async function checkBeats(env, state, settings, now) {
  const c = cfg(env);
  if (!state.beats && !(c.checkins || []).length && c.kind !== "demo") return;
  // Maintenance: as a9's above. A link still late or failed when it ends is said then; one back by then isn't. Quiet
  // hours' window (`sched`, watcher 1.3.43): what was said is kept, so it isn't said again when it ends.
  const w = maintNow(c, now);
  if (w) { if (!w.sched) delete state.beats; return; }
  const { links, beats } = await linksAndBeats(env, now);
  for (const event of beatEvents(state, links, beats, now)) {
    await fire(env, settings, "a15", { detail: "", url: sheetUrl("upkeep"), state, event });
  }
}

/* ------------------------------------------------------ incoming alerts */

// The incoming links and their records (inbox.js); the demo's two are made up.
async function inboxAndRecs(env, now = Date.now()) {
  const c = cfg(env);
  if (c.kind === "demo") return { links: DEMO_INBOX, recs: demoRecs(now, c) };
  const links = c.inbox || [];
  return { links, recs: await Promise.all(links.map((l) => loadInboxRec(env, l.id))) };
}

// a21 for one alert another tool posted (inbox.js inboxRoute, and the demo's button). No tick state: the
// route runs in a fetch, so the 6-a-tick cap doesn't apply and inbox.js's own caps do.
async function sendInbox(env, link, msg) {
  const settings = await loadSettings(env);
  return fire(env, settings, "a21", { detail: "", url: sheetUrl("inbox"), event: inboxEvent(link, msg, Date.now()) });
}

/* ------------------------------------------------------ sites & servers */

// This tick's records for `recent.sites` (sites.js), handed to saveRecent;
// null clears them (the last one was removed).
const SITE_RECS = new WeakMap();
// This tick paused a site that was down (checkSites): islandTick ends its card at once.
const SITE_PAUSED_DOWN = new WeakSet();

// a16 (down, back) and a17 (slow, quick again) for each site or server, from
// this tick's checks, all at once. The demo's five answer with made-up times.
async function checkSites(env, state, settings, now) {
  const c = cfg(env);
  const demo = c.kind === "demo";
  const sites = demo ? DEMO_SITES : c.sites || [];
  const prev = (recentOf(state) || {}).sites || null;
  // Paused ones (1.3.6): not checked; their records kept (pausedRec), and whatever they had open closed without a
  // word: siteTick keeps only the checked ones' problems. A card a paused one held ends at once, not "Answering again".
  const paused = demo ? [] : (c.sitesAll || []).filter((s) => s.paused);
  const held = state.sites && typeof state.sites === "object" ? state.sites : {};
  if (paused.some((s) => held[s.id] && held[s.id].down)) SITE_PAUSED_DOWN.add(state);
  const rested = {};
  for (const s of paused) if (prev && prev[s.id]) rested[s.id] = pausedRec(prev[s.id], s);
  if (!sites.length) {
    if (prev) SITE_RECS.set(state, Object.keys(rested).length ? rested : null);
    delete state.sites;
    return;
  }
  const results = demo ? demoResults(now, c) : await checkAll(env, sites);
  const asked = demo && Number.isFinite(c.demoSite) && now - c.demoSite >= 0 && now - c.demoSite < 10 * 60e3;
  const mw = maintNow(c, now);
  const { recs: checked, events } = siteTick(state, sites, prev, results, now, { missesDown: asked ? 1 : MISSES_DOWN, quiet: !!mw, keep: !!(mw && mw.sched), maint: c.maint });
  const recs = { ...checked, ...rested };
  // Each site's domain, from RDAP: at most one site a tick (and at most 3 requests, rdapLookup), never for the demo.
  const due = demo ? null : domainDue(sites, recs, now, rdapDomains);
  if (due) {
    const got = await rdapLookup(due.names);
    for (const id of due.ids) {
      const was = recs[id].dom || {};
      recs[id].dom = got ? { name: got.domain, at: got.at, read: now } : { ...was, tried: now };
    }
  }
  // Where each one answers from (1.3.7): its address from Cloudflare's DNS over HTTPS, once a day a site, at most 2
  // a tick (1 past 15 sites, for the free plan's 50 subrequests), never for the demo or an address that is an IP.
  // a36 Site DNS changed (1.3.7): the same lookup, for a site whose switch is on, says an address it hasn't had in
  // 30 days (sites.js dnsSeen); its memory rides in the same `ip`. Said in Stay quiet too, as a31 is: a name moving
  // isn't the work going on.
  const moved = [];
  if (!demo) {
    const ids = ipDue(sites, recs, now, { max: sites.length > 15 ? 1 : 2 });
    await Promise.all(ids.map(async (id) => {
      const site = sites.find((s) => s.id === id);
      const was = recs[id].ip || {};
      const got = await dohLookup(ipHost(site));
      if (!got) { recs[id].ip = { ...was, tried: now }; return; }
      const dns = dnsSeen(site, was, got, now);
      recs[id].ip = { addr: got.addr, read: now, ...(got.cdn ? { cdn: true } : {}), ...(dns.seen ? { seen: dns.seen } : {}) };
      if (dns.fresh.length) moved.push({ id: site.id, name: site.name, target: targetText(site), type: "site.dns", host: ipHost(site), addrs: dns.fresh,
        ...(typeof was.addr === "string" && !dns.fresh.includes(was.addr) ? { was: was.addr } : {}) });
    }));
  }
  SITE_RECS.set(state, recs);
  // 1.3.7: a site whose own alerts are off sends none (its state, history and outages are kept as ever).
  const quietIds = new Set(sites.filter((s) => !alertsOn(s)).map((s) => s.id));
  for (const event of events) {
    if (quietIds.has(event.id)) continue;
    const row = event.type === "site.slow" || event.type === "site.fast" ? "a17" : "a16";
    await fire(env, settings, row, { detail: "", url: sheetUrl("sites"), state, event });
  }
  for (const event of moved) if (!quietIds.has(event.id)) await fire(env, settings, SITE_DNS_ROW, { detail: "", url: sheetUrl("sites"), state, event });
  // a18: each site's certificate and domain, once per threshold. Not the demo's: its dates are made up and move.
  if (!demo) {
    // A paused one's thresholds already said stay said, so Resume doesn't say them again.
    const warned = state.siteWarned && typeof state.siteWarned === "object" ? state.siteWarned : {};
    for (const event of expiryEvents(state, sites, recs, c.siteCerts, now)) {
      if (!quietIds.has(event.id)) await fire(env, settings, "a18", { detail: "", url: sheetUrl("sites"), state, event });
    }
    const kept = Object.fromEntries(paused.filter((s) => warned[s.id]).map((s) => [s.id, warned[s.id]]));
    if (Object.keys(kept).length) state.siteWarned = { ...(state.siteWarned || {}), ...kept };
  }
}

/* ---------------------------------------------------------- the sources */

// A problem with the source (PROBLEM_LINE's) that began (with when) or ended, in state.src,
// which the cron writes only when it changes.
function markProblem(state, code, on, now) {
  const p = (state.src && state.src.problems) || {};
  if (on ? p[code] : !p[code]) return;
  const next = { ...p };
  if (on) next[code] = now; else delete next[code];
  state.src = { ...(state.src || {}), problems: next };
  if (!Object.keys(next).length) delete state.src.problems;
  if (!Object.keys(state.src).length) delete state.src;
}

// What the daily run learned of the server's version (/version), for the
// merge when no helper says.
const versionExtra = (state) => (state && state.src && state.src.hsVersion ? { versions: { headscale: state.src.hsVersion } } : {});

// The public tick's read of its source: headscale
// with the stored key, Tailscale with the stored secret, or NetBird with the stored token, written to
// src:nodes by the box's write rule; the demo's made-up tailnet, written
// nowhere. A rejected key or secret keeps the last doc as it is and is a
// problem, never "every device went offline". Then the helper's report on
// top, and on a tailnet the places the phone looked up.
async function sourceView(env, state, now, serverUp) {
  const c = cfg(env);
  const [src, kept, helper, places] = await Promise.all([loadSource(env), c.kind === "demo" ? null : loadSrcNodes(env), loadBoxNodes(env),
    placed(c.kind) ? loadPlaces(env) : null]);
  // Another network (PUT /api/v1/network): its devices, keys and users are
  // learned quietly, and the last network's list is not this one's.
  const sig = netSigOf(c);
  if (state.netSig !== sig) {
    if (state.netSig !== undefined) {
      state.knownNodes = null;
      state.exitPend = undefined;
      state.access = null;
      delete state.trouble;
      delete state.docker;
      // 1.3.6: nor its disk's forecast said (a33).
      delete state.diskFill;
      // 1.3.8: nor its boot trap or sign-in down said (a45, a46).
      delete state.bootDns;
      delete state.signIn;
      // 1.3.25: the last network's places and outages (a27, a28) aren't this one's.
      delete state.homeRun;
      delete state.homeDown;
      markProblem(state, "hs_access_blocked", false, now);
      setSrcVol(state, "accessRead", null);
      // The last server's version and key clock are not this one's: read
      // again on this tick (upkeepSoon).
      if (state.src && (state.src.hsVersion || state.src.hsKey)) {
        const { hsVersion: v, hsKey: k, ...rest } = state.src;
        if (Object.keys(rest).length) state.src = rest; else delete state.src;
      }
    }
    state.netSig = sig;
  }
  const prev = kept && (kept.sig === undefined || kept.sig === sig) ? kept : null;
  // The read stamp (nodesWrite): moved on this tick's good
  // read, kept as it is while the list can't be read, so readers trust the
  // list exactly as long as they trusted the old 20-minute doc.
  const stamp = srcVol(state, "read");
  let api = null, read = false;
  // 1.3.25: this read's addresses by their digest (Tailscale's), for a28's words only; never kept.
  let addrs = null;
  if (c.kind === "demo") {
    api = demoNodes(now, now, c);
  } else if (c.kind === "headscale") {
    const key = await hsKeyOf(env, src);
    if (key) {
      api = prev;
      if (serverUp) {
        const r = await pollHeadscale(c, key);
        if (r.rejected) markProblem(state, "hs_key_rejected", true, now);
        else if (r.ok) {
          markProblem(state, "hs_key_rejected", false, now);
          const w = nodesWrite(prev, r.nodes, now, { kind: "headscale", sig }, stamp);
          api = w.next;
          read = true;
          if (w.write) await env.STATE.put(SRC_NODES_KEY, JSON.stringify(w.next));
          setSrcVol(state, "read", w.read);
        } else console.error(`headscale devices: ${r.error}`);
      }
    }
  } else if (c.kind === "tailscale") {
    const secret = await tsSecretOf(env, src);
    if (secret) {
      api = prev;
      const r = await pollTailscale(secret, await epSaltOf(env, src), now);
      if (r.rejected) markProblem(state, "ts_secret_rejected", true, now);
      else if (r.ok) {
        markProblem(state, "ts_secret_rejected", false, now);
        addrs = r.addrs || null;
        const w = nodesWrite(prev, r.nodes, now, { kind: "tailscale", sig }, stamp);
        api = w.next;
        read = true;
        if (w.write) await env.STATE.put(SRC_NODES_KEY, JSON.stringify(w.next));
        setSrcVol(state, "read", w.read);
      } else console.error(`Tailscale devices: ${r.error}`);
    }
  } else if (c.kind === "netbird") {
    // As a tailnet, with the newest NetBird client
    // the daily run (or upkeepSoon) found, for each peer's `update`.
    const token = await nbTokenOf(env, src);
    // Not while the user's own NetBird server fails its check: the API is on that server.
    if (token && !serverUp && nbOwnServer(c)) api = prev;
    else if (token) {
      api = prev;
      const r = await pollNetbird(c.nbApi, token, await epSaltOf(env, src), (state.src && state.src.nbLatest) || null, now);
      if (r.rejected) markProblem(state, "nb_token_rejected", true, now);
      else if (r.ok) {
        markProblem(state, "nb_token_rejected", false, now);
        const w = nodesWrite(prev, r.nodes, now, { kind: "netbird", sig }, stamp);
        api = w.next;
        read = true;
        if (w.write) await env.STATE.put(SRC_NODES_KEY, JSON.stringify(w.next));
        setSrcVol(state, "read", w.read);
      } else console.error(`NetBird devices: ${r.error}`);
    }
  }
  // 1.0.6's waiting geo answers: no lookup is made here any more.
  setSrcVol(state, "geoWait", null);
  const apiAt = read ? now : c.kind === "demo" ? api && api.at : listSeenAt(api, srcVol(state, "read"), sig);
  const merged = withSelfServer(withPlaces(withLabels(mergeNodes(api, helper, now, versionExtra(state), apiAt), await deviceLabels(env)), places));
  return { merged: c.kind === "demo" ? demoHelped(merged, c, now) : merged, api, apiAt, helper, src, addrs };
}

// Pingaling's own labels: a public watcher's Rename writes
// devtags.names[id] and never the network; the label wins over the source's
// name everywhere, the page, the API and the alerts alike. The personal
// edition renames in headscale itself (hslogin) and has no labels.
async function deviceLabels(env, tags = null) {
  if (!isPublic(env)) return null;
  const t = await (tags || loadDevTags(env));
  return t.names && Object.keys(t.names).length ? t.names : null;
}
export function withLabels(merged, names) {
  if (!merged || !names) return merged;
  const nodes = {};
  for (const [id, n] of Object.entries(merged.nodes || {})) nodes[id] = names[id] ? { ...n, name: names[id] } : n;
  return { ...merged, nodes };
}

// The same node map for the page and /devices, from what is stored: they
// never read the source for it (the cron is src:nodes' one writer).
// `raw`: the source's own names, without Pingaling's labels. `seen`: a
// state (or its promise) from loadState, for the read stamp (listSeenAt);
// without one, the stamp in `recent` (one read). Not `state`, which adds the
// daily run's version. `tags`: the caller's loadDevTags, for the labels;
// `box`: its loadBoxNodes (both promises are fine).
async function storedNodes(env, state, { raw = false, seen = null, tags = null, box = null } = {}) {
  if (!isPublic(env)) return box || loadBoxNodes(env);
  const c = cfg(env), now = Date.now();
  if (c.kind === "demo") {
    const [helper, names] = await Promise.all([box || loadBoxNodes(env), raw ? null : deviceLabels(env, tags)]);
    return demoHelped(withLabels(mergeNodes(demoNodes(now, now, c), helper, now, versionExtra(state)), names), c, now);
  }
  const labels = raw ? null : tags ? Promise.resolve(tags).then((t) => (t && t.names && Object.keys(t.names).length ? t.names : null)) : deviceLabels(env);
  const stamp = seen ? Promise.resolve(seen).then((st) => srcVol(st, "read")) : storedStamp(env);
  const [prev, helper, names, read, places] = await Promise.all([loadSrcNodes(env), box || loadBoxNodes(env), labels, stamp, placed(c.kind) ? loadPlaces(env) : null]);
  return withSelfServer(withPlaces(withLabels(mergeNodes(prev, helper, now, versionExtra(state), listSeenAt(prev, read, netSigOf(c))), names), places));
}
// The read stamp in `recent.vol`. Any this watcher wrote is
// a real read, so an old one (left by a rollback) is only earlier.
async function storedStamp(env) {
  try {
    const r = await env.STATE.get("recent", "json");
    const v = r && r.vol && r.vol.src;
    return (v && v.read) || null;
  } catch {
    return null;
  }
}

// This tick's fresh device map for saveRecent's devlog (runUptime), keyed by its state; never saved itself.
const DEVLOG_SEEN = new WeakMap();
// A read older than two checks isn't this check's (listSeenAt keeps an older stamp while the list can't be read).
const DEVLOG_FRESH_MS = 11 * 60e3;
// This tick's merged node map (its helper's report) for saveRecent's trend rows (trends.js), keyed by its state.
const TREND_SEEN = new WeakMap();

// Last 24 samples per check — the sparklines on the dashboard, and the "last
// cron check" time. Its own KV key so `state` keeps costing ~1 write a day.
const TREND_HOURS = 168;   // 7 days of hourly averages

function hourKey(ms) {
  return isoHour(ms);   // 2026-09-18T20
}

// `state`: the public tick's, whose volatile part rides along (VOLATILE_CORE);
// its `recent` as loadState read it at the tick's start (the cron is its one
// writer), else read again.
async function saveRecent(env, results, now, state = null) {
  const loaded = state ? recentOf(state) : undefined;
  const recent = (loaded !== undefined ? loaded : await env.STATE.get("recent", "json")) || { samples: {} };
  for (const r of results) {
    const series = recent.samples[r.key] || [];
    // A failed probe is null: its time is mostly the 10 s timeout, and drawn as
    // a reading it flattened the sparkline under a spike for two hours.
    series.push(r.ok ? r.ms : null);
    recent.samples[r.key] = series.slice(-24);
  }
  // Why each check failed this tick (1.0.9): /api/v1/state's detail for a
  // failed check, in Check now's words. Public only, and only while one
  // fails, so a healthy tick's doc is as before.
  if (isPublic(env)) {
    const why = Object.fromEntries(results.filter((r) => !r.ok).map((r) => [r.key, String(r.detail || "").slice(0, 120)]));
    if (Object.keys(why).length) recent.why = why;
    else delete recent.why;
  }

  // Hourly averages, kept in the SAME KV value as the raw samples so the trend
  // costs no extra writes. A box that is slowly getting slower is invisible to
  // up/down alerting; this is the only view that shows it coming.
  const hours = recent.hours || {};
  const hk = hourKey(now);
  const bucket = hours[hk] || {};
  for (const r of results) {
    const b = bucket[r.key] || { n: 0, sum: 0, max: 0, fail: 0 };
    // An hour with a failure also keeps what its failed probes took (fsum) and
    // the slowest PASSING probe (okmax), so the chart can show what was really
    // measured rather than an average dragged up by the timeout. Only failing
    // hours carry them, so a healthy hour costs no extra bytes. An hour that
    // failed before these existed has neither, and reads as unmeasured.
    if (!r.ok && !b.fail) { b.fsum = 0; b.okmax = b.max; }
    if (!r.ok) { if (b.fsum != null) b.fsum += r.ms; }
    else if (b.fsum != null && r.ms > b.okmax) b.okmax = r.ms;
    b.n++;
    b.sum += r.ms;
    if (r.ms > b.max) b.max = r.ms;
    if (!r.ok) b.fail++;
    // The passing times themselves, twelve an hour, for the hour's typical
    // reading (hourReading). About 25 KB across the week, the same KV value.
    if (r.ok) (b.v || (b.v = [])).push(r.ms);
    bucket[r.key] = b;
  }
  hours[hk] = bucket;
  for (const k of Object.keys(hours).sort().slice(0, -TREND_HOURS)) delete hours[k];
  recent.hours = hours;
  // Longer trends (trends.js, 1.3.7): a row a day for 30 days, the checks' from these hours before they
  // go, the helper's readings and the uptime beside them. In this same write: no KV write of its own.
  if (state && TREND_SEEN.has(state)) {
    try {
      const since = state.core && state.core.down ? state.core.firstFailAt || state.core.since : null;
      recent.trend = trendTick(recent.trend, { now, hours, reading: hourReading, helper: helperNow(TREND_SEEN.get(state), now, HELPER_STALE_MS),
        history: state.history, downSince: since, sig: netSigOf(cfg(env)) });
    } catch (err) {
      console.error(`trends: ${err.message || err}`);
    }
  }

  recent.at = now;
  if (state) recent.vol = volatileOf(state, now);
  // The devices' week (devlog.js), when this tick read the list fresh.
  if (state && DEVLOG_SEEN.has(state)) {
    const seen = DEVLOG_SEEN.get(state);
    recent.devlog = devlogTick(recent.devlog, seen.nodes, now, seen.sig);
  }
  // Sites & servers' records (checkSites), when this tick checked them.
  if (state && SITE_RECS.has(state)) {
    const sites = SITE_RECS.get(state);
    if (sites) recent.sites = sites;
    else delete recent.sites;
  }
  await env.STATE.put("recent", JSON.stringify(recent));
}

// Hourly averages for one check, oldest first, gaps included as null so the
// chart shows a break rather than drawing a straight line over missing hours.
function trendFor(recent, key, hoursBack) {
  const hours = (recent && recent.hours) || {};
  const now = Date.now();
  const out = [];
  for (let i = hoursBack - 1; i >= 0; i--) {
    const b = hours[hourKey(now - i * 60 * 60 * 1000)];
    const s = b && b[key];
    out.push(s && s.n ? hourReading(s) : null);
  }
  return out;
}

// What the passing probes in one hour measured. With a failure in the hour,
// the plain average includes the timeout; the passing half is recoverable only
// when saveRecent kept fsum, and otherwise (or when nothing passed) the
// reading is null — the chart then bridges the hour instead of inventing one.
//
// Since 2026-10-02 the reading is the 25th percentile of the hour's passing
// times: the box's own speed. Each check runs from whichever Cloudflare
// location the cron lands on, and about half land far from the box and take
// ~450 ms where a near one takes ~120, all three checks together; the plain
// average measured mostly that. Checks over twice the typical are counted as
// far-off (far, farSum) rather than drawn. An hour from before then kept no
// times and reads as unmeasured, apart from its failures.
function hourReading(s) {
  const fail = s.fail || 0;
  if (Array.isArray(s.v) && s.v.length) {
    const typ = percentile(s.v, 0.25);
    const far = s.v.filter((x) => x > 2 * typ);
    return { avg: typ, max: null, fail, n: s.n, far: far.length, farSum: far.reduce((a, x) => a + x, 0) };
  }
  return fail ? { avg: null, max: null, fail, n: s.n, far: 0, farSum: 0 } : null;
}

function percentile(values, p) {
  const v = values.slice().sort((a, b) => a - b);
  return v[Math.floor((v.length - 1) * p)];
}

function recordOutage(state, entry) {
  state.history = [entry, ...(state.history || [])].slice(0, 50);
}

/* ---------------------------------------------------- picked-node watch */

// Alert a9: a picked exit node has dropped off the tailnet. The cron has no
// headscale key and must not get one — headscale keys are unscoped full admin,
// so a stored key would be the whole tailnet sitting in Cloudflare. So the box
// reports instead: the box's node script runs `headscale nodes list` every
// minute and POSTs [{id, name, online, net, user}] here, with the box's health
// and versions. It posts every minute, changed or not (the
// answer can carry an install for it), so a dead script shows as stale.
//
// Names ride along because nothing else in the cron could put one to an id.
// `net` is where the device last reached headscale from (see boxNet).
const BOXNODES_KEY = "boxnodes";
const NODE_GRACE_MS = 10 * 60 * 1000;          // a Windows-update reboot is not an outage
export const BOX_STALE_MS = 60 * 60 * 1000;           // the script reports every minute
// Written on a change, or when the stored copy is this old: the box reports
// every minute, and an unchanged report must not cost a KV write each time
// (the free tier allows 1,000 a day). So this is also how often `at` moves
// while nothing changes.
const BOX_REWRITE_MS = 20 * 60 * 1000;
export const BOX_MINOR_MS = 10 * 60 * 1000;
const BOX_MAX_BYTES = 32 * 1024;
// While the core checks fail, the box's report is the one word on where it
// broke (boxTriage). For this many failing ticks (an hour) one report is
// stored per tick, the first BOX_FAIL_AFTER_MS or more after it, so the next
// tick, five minutes on, reads one two to three minutes old. A one-tick blip
// costs one write, and a core failing every other tick 144 a day, whatever
// the box's services do meanwhile (storing every report cost 720,
// past the free 1,000 with the state writes). Then one every BOX_MINOR_MS, so
// a night-long outage cannot spend them either. A report older than
// BOX_SILENT_MS then means silence.
export const BOX_FAIL_TICKS = 12;
const BOX_FAIL_AFTER_MS = 2 * 60 * 1000;
export const BOX_SILENT_MS = 4 * 60 * 1000;

export async function loadBoxNodes(env) {
  try {
    const raw = await env.STATE.get(BOXNODES_KEY, "json");
    return raw && typeof raw === "object" && raw.nodes && typeof raw.nodes === "object" ? raw : null;
  } catch (err) {
    console.error(`boxnodes read failed: ${err.message || err}`);
    return null;
  }
}

// Whether an online device's network moved to another provider between two reports: the place of the first of its
// addresses that has one (as withPlaces picks it), compared by ASN when both have one, else by the provider's name.
// An address with no place yet says nothing here (it waits in `pend`, which is written at once anyway).
export function providerMoved(prevNodes, nextNodes, places) {
  const at = (ep) => (Array.isArray(ep) ? ep.map((k) => places && places[k]).find((x) => x && Number.isFinite(x.lat)) : null);
  for (const [id, n] of Object.entries(nextNodes || {})) {
    const p = prevNodes && prevNodes[id];
    if (!p || !n.online || n.net || JSON.stringify(p.ep || null) === JSON.stringify(n.ep || null)) continue;
    const a = at(p.ep), b = at(n.ep);
    if (!a || !b) continue;
    if (a.asn && b.asn ? a.asn !== b.asn : (a.org || "").toLowerCase() !== (b.org || "").toLowerCase()) return true;
  }
  return false;
}

// Quick writes a day for a device's address moving on the same provider (1.3.14).
export const ADDR_MOVES_DAY = 48;

// Whether an online device's chosen address (its first endpoint digest) changed between two reports.
export function addressMoved(prevNodes, nextNodes) {
  for (const [id, n] of Object.entries(nextNodes || {})) {
    const p = prevNodes && prevNodes[id];
    if (!p || !n.online || !Array.isArray(n.ep) || !Array.isArray(p.ep) || !n.ep.length || !p.ep.length) continue;
    if (n.ep[0] !== p.ep[0]) return true;
  }
  return false;
}

// The only writer of `boxnodes`. It never touches `state`. It also moves an
// install from Upkeep along (`boxjob`), and hands the box one that is waiting.
// A report with no nodes is the box's health alone, sent when headscale's CLI
// cannot list them (headscale down); the nodes stored stay as they were.
// `helper`: a public watcher's server helper (helper.js, 1.0.11): its own
// version is kept beside headscale's, an offline device keeps its endpoint
// digests (so its last network stays placed), and each device's chosen
// public address (`eip`) waits, sealed, for the phone to look it up (`pend`,
// read by GET /api/v1/geo) until it has a place. `more`: added to the answer.
// `src`: the `source` doc the helper's token was checked against, not read again.
const PEND_MAX = 64;
const HELPER_GAP_MS = 50 * 1000;
const HELPER_BURST = 12;
// `wg`: the helper of a plain WireGuard server (helper 1.2.0, watcher 1.2.1). Its peers are the whole device list:
// each one's allowed addresses (`ips`), last handshake (`hs`, kept as `lastSeen`) and transfer counters (`rx`,
// `tx`), and at the top `wg`: the interfaces that are up, and `read: false` when wg didn't answer the helper. With
// an interface up, an empty list is the list (no peers); with none up, or wg unread, the peers stay as they were.
// The stored copy is at most WG_REWRITE_MS old while the helper reports, since its age is the server's one check
// (wgCheck); handshake times and counters move every minute and ride along, never causing a write.
// `plain` (1.3.26): a plain helper on a Tailscale or NetBird network ({host, ip?, name?}, what its install
// found): its report is its machine's health alone, so it lists no devices (any it sends are ignored), and `plain` is
// kept beside the health, for the box's name (config.js boxNameOf). It changes only with a new install.
export async function receiveReport(env, request, { health: readHealth = () => null, news = () => "", helper = false, wg = false, plain = null, more = null, src: knownSrc, state: stDoc = null } = {}) {
  // A helper's report may run to 64 KiB: 256 devices at about 170 bytes each. Read no further.
  const buf = await readCapped(request, (helper ? 2 : 1) * BOX_MAX_BYTES).catch(() => new Uint8Array(0));
  if (!buf) return Response.json({ detail: "too large" }, { status: 413 });
  const text = new TextDecoder().decode(buf);
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  // Helper 1.1.1 (one-tap Install, onetap.js): while its update runs, the
  // minute's report waits for the lock, so the update says how it's going on
  // its own: a body with only the job. It moves the job along and nothing else.
  if (helper && body && typeof body === "object" && body.job && body.nodes == null && body.health == null) {
    await OneTap.advanceJob(env, await OneTap.loadJob(env), body.job, Date.now(), jobMoved(env, plainHost(plain)));
    return Response.json({ ok: true, stored: false });
  }
  const list = body && typeof body === "object" ? (body.nodes == null || plain ? [] : body.nodes) : null;
  const wgs = wg && list ? wgState(body.wg) : null;
  if (!Array.isArray(list) || list.length > 256 || (!list.length && !readHealth(body.health) && !wgs)) {
    return Response.json({ detail: "expected {nodes:[{id,name,online}]}" }, { status: 400 });
  }
  const seen = new Map();
  for (const n of list) {
    const id = String(n && n.id != null ? n.id : "");
    if (!isId(id) || typeof n.online !== "boolean") {
      return Response.json({ detail: "each node needs an id and a boolean online" }, { status: 400 });
    }
    // Who the device belongs to, for the new-device alert (a10).
    const user = plainLine(n.user, 32);
    seen.set(id, { online: n.online, name: plainLine(String(n.name || ""), 63), net: boxNet(n.net), user, ping: boxPing(n.ping), ep: boxEp(n.ep),
      x: isId(n.x) ? String(n.x) : "", exit: typeof n.exit === "boolean" ? n.exit : null, ...boxNetInfo(n),
      ...(helper && typeof n.eip === "string" && addrKey(n.eip) ? { eip: n.eip.trim().toLowerCase().slice(0, 45) } : {}),
      // Wake (after helper 1.3.17): a digest of the LAN address the helper can wake it at, on the server's own
      // network (never the address or its hardware address).
      ...(helper && typeof n.wk === "string" && KEY16.test(n.wk) ? { wk: n.wk } : {}),
      // 1.0.12: what it runs, as its own Tailscale tells headscale (the card's DEVICE line).
      ...(helper ? helperOs(n) : {}),
      // 1.3.8 (calls.js): an exit node whose own Tailscale updates itself (its Hostinfo.AllowsUpdate).
      ...(helper && n.au === true ? { au: true } : {}),
      ...(wg ? wgPeer(n) : {}) });
  }
  // An exit node is one of the report's own devices; anything else is junk.
  for (const n of seen.values()) if (n.x && !seen.has(n.x)) n.x = "";


  const now = Date.now();
  // An install from Upkeep: the personal edition's through its own server (the
  // `install` extra), a public watcher's through its helper (onetap.js).
  const ins = helper ? OneTap : extra(env, "install");
  const [stored, job, failing] = await Promise.all([loadBoxNodes(env), ins ? ins.loadJob(env) : null, coreFailing(env)]);
  const prev = stored || { at: 0, nodes: {} };
  // Nothing listed: the devices stay as they were. Not a WireGuard server with an interface up: no peers is its list.
  const empty = !seen.size && !(wgs && wgs.up);
  // A plain helper's report never has devices: none kept, and its time is the box's own (no `nodesAt`).
  const next = { at: now, nodes: empty && !plain ? { ...prev.nodes } : {} };
  if (wgs) next.wg = wgs;
  if (plain) next.plain = plain;
  // `at` is when the box last spoke; nodes kept from an earlier report keep
  // that report's time as `nodesAt`, so the outage map's "last known" and
  // the hour after which networks are dropped count from the list itself.
  if (empty && !plain) next.nodesAt = prev.nodesAt ?? prev.at ?? 0;
  // A box script from before versions were reported keeps the last ones known.
  const versions = { ...(prev.versions || {}), ...(boxVersions(body.versions, helper ? [...watched(env), ...WATCHED_AROUND, { key: "helper" }] : watched(env)) || {}) };
  // The software around headscale (helper 1.1.3) is the helper's whole list each time: one no longer named is gone.
  if (helper) for (const i of WATCHED_AROUND) if (!(body.versions && typeof body.versions[i.key] === "string")) delete versions[i.key];
  if (Object.keys(versions).length) next.versions = versions;
  // One from before health was reported has none, and Upkeep shows none.
  const health = readHealth(body.health);
  if (health) next.health = health;
  // The disk-full forecast's one reading a day (1.3.6, vitals.js addDiskDay): it rides on this doc's own writes (at
  // least every BOX_REWRITE_MS), so it never causes one; a report that isn't stored leaves the next to add it.
  if (helper) {
    const days = addDiskDay(prev.diskDays, now, health && health.disk);
    if (days.length) next.diskDays = days;
  }
  // The helper's last `update headscale` (1.1.0), as it reports it.
  const update = helper ? helperUpdate(body.update) : null;
  if (update) next.update = update;
  // Helper 1.1.0: it replaces itself with a newer helper signed
  // by the release key (OpenSSL 3 there, a key it carries, no failed try).
  if (helper && body.selfUpdate === true) next.selfUpdate = true;
  // Helper 1.1.1: it can take a one-tap Install from the app (onetap.js).
  if (helper && body.jobs === true) next.jobs = true;
  // Helper 1.1.2: what a one-tap Roll back would put back, by its own reading of its backups.
  const rollback = helper ? OneTap.helperRollback(body.rollback) : null;
  if (rollback) next.rollback = rollback;
  // Smart One-tap (helper 1.3.0, actions.js): its id, the devices it trusts, what it can do there. A key added or gone is news.
  const onetap = helper ? Actions.helperOneTap(body.onetap) : null;
  if (onetap) next.onetap = onetap;
  // 1.3: the server's containers, while a20's list or alerts are on (docker.js); a container into or out of trouble
  // is news. Each one in trouble keeps when it was first seen so (dockerSince).
  // Only while it's asked for (the answer's `docker`): a helper still reading in the minute after the row went off,
  // or one that doesn't listen, has its names dropped here, never kept.
  const read = helper ? dockerReport(body.docker) : null;
  const docker = read && read.on && more && more.docker === false ? { on: false } : read;
  if (docker) next.docker = dockerSince(prev.docker, docker, now);
  const dockerMoved = dockerNews(prev.docker, next.docker);
  // Keys, users, the policy and unknown SSH sign-ins, for a12 (access).
  const ac = extra(env, "access");
  const accessNews = ac ? ac.intoReport(body, prev, next) : false;
  let changed = (!empty && Object.keys(prev.nodes).length !== seen.size) ||
    // WireGuard going down or coming up there, or wg no longer answering the helper, is news at once.
    (!!wgs && (!prev.wg || prev.wg.up !== wgs.up || (prev.wg.read === false) !== (wgs.read === false))) ||
    JSON.stringify(prev.versions || null) !== JSON.stringify(next.versions || null) ||
    news(prev.health) !== news(next.health) ||
    JSON.stringify(prev.update || null) !== JSON.stringify(next.update || null) ||
    !!prev.selfUpdate !== !!next.selfUpdate || !!prev.jobs !== !!next.jobs ||
    JSON.stringify(prev.rollback || null) !== JSON.stringify(next.rollback || null) ||
    JSON.stringify(prev.onetap || null) !== JSON.stringify(next.onetap || null) ||
    JSON.stringify(prev.plain || null) !== JSON.stringify(next.plain || null) ||
    dockerMoved.changed || accessNews;
  // The server's peer relay, for a13 (relay).
  const rl = extra(env, "relay");
  if (rl && rl.intoReport(body, prev, next, now)) changed = true;
  // Memory and the exact disk figure move every minute; they ride along on the
  // next write rather than causing one. So does the count of programs stopped for memory today: one stopped
  // over and over never spends a write each time; that any were is news (vitals.js helperHealthNews). And (1.3.31) the
  // temperature: a reading going hot, or a Pi starting to throttle, is written at once (heatRose); the rest rides along.
  // (1.3.45) The helper's own warnings: that there are some, or none any more, waits like a minor change; their count
  // and time ride along. (1.3.8) A busy CPU: a new run is written at once (cpuRose, for a40); its readings ride along,
  // and its end waits like a minor change.
  const quiet = (h) => (h ? JSON.stringify({ ...h, memAvail: 0, disk: 0, ...(h.oom ? { oom: true } : {}), ...(h.temp != null ? { temp: 0 } : {}),
    ...(h.warn ? { warn: true } : {}), ...(h.cpu ? { cpu: h.cpu.since } : {}), ...callsQuiet(h), ...ctlQuiet(h),
    // (1.3.8, exits.js) An exit on the server: its reads' times and handshake ride along; its internet gone is written
    // at once (noNetRose, for a60). The CPU's share rides along; its busy note waits like a minor change.
    ...(h.ex ? { ex: exQuiet(h.ex) } : {}), ...(h.ld ? { ld: !!h.ld.b } : {}) }) : "");
  let minor = quiet(prev.health) !== quiet(next.health) || dockerMoved.minor;
  if (helper && heatRose(prev.health, next.health)) changed = true;
  if (helper && cpuRose(prev.health, next.health)) changed = true;
  if (helper && noNetRose(prev.health, next.health)) changed = true;
  // 1.3.8 (control.js, a70): the server's peer relay going on or off, or carrying a pair it didn't, is written at once;
  // its byte counts ride along (ctlQuiet), and a pair gone waits like a minor change.
  if (helper && prNews(prev.health, next.health)) changed = true;
  // 1.3.36 (gadgets.js): the server's home-network gadgets (helper 1.3.19), kept only while this watcher
  // asks for them (the answer's `gadgets`, a public watcher's). A watched one judged off or back is written at once; a
  // watched one's new address waits like a rename; the rest (a new neighbor, a name, a round trip) rides along.
  if (helper) {
    const gad = gadgetsInto(prev.gadgets, body.gadgets, more && more.gadgets, now);
    if (gad.next) next.gadgets = gad.next;
    if (gad.changed) changed = true; else if (gad.minor) minor = true;
  }
  // 1.3.31 (a29): the SSH sign-ins from outside the tailnet the helper read (helper 1.3.15's health.logins), kept only
  // while a29 is on (the tick keeps `state.ssh` then, read here from the state doc), sealed as `pend` is (no
  // raw address in KV), with when and who beside them (`sshKeys`) so the tick opens them only when one is new. Kept as
  // it was while the same ones come, so an unchanged report costs no write; a new one is written at once (within the
  // helper's limits below); one aged out of the helper's list rides along.
  if (helper) {
    const logins = stDoc && stDoc.ssh ? sshLogins(body.health && body.health.logins) : [];
    const keys = logins.map(sshKey);
    if (keys.length) {
      next.sshKeys = keys;
      next.ssh = prev.ssh && JSON.stringify(keys) === JSON.stringify(prev.sshKeys || []) ? prev.ssh : await seal(env, JSON.stringify(logins), SSH_PURPOSE);
    }
    if (keys.some((k) => !(prev.sshKeys || []).includes(k))) changed = true;
    else if (JSON.stringify(keys) !== JSON.stringify(prev.sshKeys || [])) minor = true;
  }
  for (const [id, n] of seen) {
    const p = prev.nodes[id];
    // `since` is when this Worker first heard the current state, which is at
    // most a minute behind the box noticing it.
    const same = p && p.online === n.online;
    const node = next.nodes[id] = { online: n.online, since: same && p.since ? p.since : now, name: n.name };
    if (n.net) node.net = n.net;
    if (n.user) node.user = n.user;
    if (n.os) node.os = n.os;
    if (n.client) node.client = n.client;
    if (n.ping && n.online) node.ping = n.ping;
    if (n.ep && (n.online || helper)) node.ep = n.ep;
    if (n.wk) node.wk = n.wk;
    // A WireGuard peer: its allowed addresses; its last handshake and counters ride along.
    if (wg) {
      if (n.ips) node.ips = n.ips;
      if (n.hs) node.lastSeen = Math.min(n.hs * 1000, now);
      if (n.rx != null) node.rx = n.rx;
      if (n.tx != null) node.tx = n.tx;
      if (same && JSON.stringify(p.ips || null) !== JSON.stringify(node.ips || null)) minor = true;
    }
    // What its own Tailscale makes of the network it is on, and how often it
    // reconnected this hour (boxNetInfo), for the Connection sheet.
    if (n.online) for (const k of NETINFO_KEYS) if (n[k] !== undefined) node[k] = n[k];
    // The exit node it has chosen (`x`, a node id), as its own Tailscale tells
    // headscale: the page names this device's exit node from it, and a9 the
    // devices an exit node leaves without internet.
    if (n.x && n.online) node.x = n.x;
    // 1.3.8 (calls.js): it updates itself, while online; a change rides along.
    if (n.au && n.online) node.au = true;
    if (p && !!p.au !== !!node.au) minor = true;
    // Whether it offers the internet as an exit node (`exit`), and once it
    // stops, since when (`noexit`), for a9. Only a node seen offering is
    // watched for that, and only while it is online; a report that says
    // nothing either way keeps what was known.
    let exit = !!(p && p.exit), noexit = (p && p.noexit) || 0;
    if (n.online && n.exit !== null) {
      if (n.exit) { exit = true; noexit = 0; }
      else if (exit || noexit) { exit = false; noexit = noexit || now; }
    }
    if (exit) node.exit = true;
    if (noexit) node.noexit = noexit;
    if (!same || (p.x || "") !== (node.x || "") || !!p.exit !== exit || (p.noexit || 0) !== noexit) changed = true;
    else if (p.name !== n.name || (p.user || "") !== n.user || JSON.stringify(p.net || null) !== JSON.stringify(n.net) ||
      JSON.stringify(p.ping || null) !== JSON.stringify(node.ping || null) ||
      JSON.stringify(p.ep || null) !== JSON.stringify(node.ep || null) || (p.os || "") !== (node.os || "") || (p.client || "") !== (node.client || "") ||
      (p.wk || "") !== (node.wk || "") ||
      NETINFO_KEYS.some((k) => (p[k] ?? null) !== (node[k] ?? null))) minor = true;
  }
  // The server's own node (1.0.12): the mothership, and where the server is.
  // A report that can't name it (the server's Tailscale blinked) keeps the
  // last one while that device is still listed.
  // A health-only report (helper 1.1.0: headscale's list didn't answer)
  // keeps the devices it had, and with them the server's own.
  const selfId = !helper ? "" : isId(body.self) && seen.has(String(body.self)) ? String(body.self)
    : prev.self && (seen.has(prev.self) || (!seen.size && next.nodes[prev.self])) ? prev.self : "";
  if (selfId) next.self = selfId;
  if ((prev.self || "") !== (next.self || "")) minor = true;
  // The helper's addresses still to place: each device's chosen one, when its
  // digest is one of the device's own and the phone hasn't placed it yet.
  // Sealed (only this watcher opens it); kept as it was while the same keys
  // wait, so an unchanged report costs no write. A changed set is minor.
  if (helper && empty) {
    // No devices this minute: the addresses waiting stay as they were.
    if (prev.pendKeys) { next.pendKeys = prev.pendKeys; next.pend = prev.pend; }
    if (prev.moves) next.moves = prev.moves;
  } else if (helper) {
    const [src, places] = await Promise.all([knownSrc !== undefined ? knownSrc : loadSource(env), loadPlaces(env)]);
    const salt = src && src.epSalt, have = (places && places.places) || {};
    const pend = {};
    if (salt) {
      for (const n of seen.values()) {
        if (!n.eip || !n.ep || Object.keys(pend).length >= PEND_MAX) continue;
        const key = await digest16(salt, addrKey(n.eip));
        if (n.ep.includes(key) && !(have[key] && Number.isFinite(have[key].lat))) pend[key] = n.eip;
      }
    }
    const keys = Object.keys(pend).sort();
    if (keys.length) {
      next.pendKeys = keys;
      next.pend = prev.pend && JSON.stringify(keys) === JSON.stringify(prev.pendKeys || []) ? prev.pend : await seal(env, JSON.stringify(pend), PEND_PURPOSE);
    }
    if (JSON.stringify(keys) !== JSON.stringify(prev.pendKeys || [])) {
      // A device's new address waiting to be placed is written at once: the phone places it a minute or
      // so after it moves, and the Connection tile names its own network from it. Held for BOX_MINOR_MS, the tile
      // showed only the exit for ten minutes after switching from Wi-Fi to cellular. HELPER_GAP_MS and HELPER_BURST
      // still bound the writes; an address that's gone (placed, or the device moved on) waits like any minor change.
      if (keys.some((k) => !(prev.pendKeys || []).includes(k))) changed = true; else minor = true;
    }
    // 1.3.13: a device moved to an address that was already placed (back on the
    // cellular network it used this morning) has nothing to place, so the move waited out BOX_MINOR_MS as a minor
    // change, and Connection kept the old network ("ON FIBER ISP · ASHBY GLEN" on Mobile ISP) for up to ten minutes. A move
    // to another provider is written at once; another address on the same provider (a cell tower) still waits.
    if (!changed && providerMoved(prev.nodes, next.nodes, have)) changed = true;
    // 1.3.14: another address on the same provider (a new cellular address, the next Wi-Fi on it) is written
    // within a minute too, at most ADDR_MOVES_DAY times a UTC day; past that it waits out BOX_MINOR_MS as before. The
    // count rides in the doc itself, so it costs no write of its own: about 48 more on the worst day.
    const day = Math.floor(now / 864e5);
    const used = prev.moves && prev.moves.d === day ? prev.moves.n : 0;
    if (!changed && used < ADDR_MOVES_DAY && addressMoved(prev.nodes, next.nodes)) {
      changed = true;
      next.moves = { d: day, n: used + 1 };
    } else if (used) next.moves = prev.moves;
  }
  // An online flip, a switched exit node, an exit node that stopped or
  // started offering, or a changed set is written at once: a9 and the page
  // read them. A rename or a network change alone waits out BOX_MINOR_MS, so
  // a phone whose address geolocates to a different town every few minutes
  // cannot spend the day's writes; BOX_REWRITE_MS carries the rest, memory
  // included. While the server is failing, see BOX_FAIL_TICKS.
  const age = now - (prev.at || 0);
  // `due`: from when the failing tick wants a report stored, written by the
  // first report past it; a state from before ticks were timed counts from
  // the stored report instead.
  const due = failing.streak > BOX_FAIL_TICKS ? (prev.at || 0) + BOX_MINOR_MS : (failing.at || prev.at || 0) + BOX_FAIL_AFTER_MS;
  const failNow = failing.streak > 0 && now >= due && (prev.at || 0) < due;
  // A helper's report (1.0.11) writes at once at most HELPER_BURST times an
  // hour and never within HELPER_GAP_MS of the last write; past that a change
  // waits like a minor one, and a later report, compared with what is stored,
  // writes it. So a device that flaps every minute, or a stolen token posting
  // in a loop, can't spend the day's free 1,000 writes.
  // The job's writes from the helper's word this hour count too (onetap.js jobHour).
  let urgent = changed;
  const hour = Math.floor(now / 3600e3);
  const burst = prev.burst && prev.burst.h === hour ? prev.burst.n : 0;
  const jobN = helper ? OneTap.jobHour(job, now) : 0;
  if (helper && urgent && (age < HELPER_GAP_MS || burst + jobN >= HELPER_BURST)) { urgent = false; minor = true; }
  const write = urgent || failNow || (minor && age >= BOX_MINOR_MS) || age >= (wg ? WG_REWRITE_MS : BOX_REWRITE_MS);
  if (helper && write) {
    if (urgent) next.burst = { h: hour, n: burst + 1 };
    else if (burst) next.burst = prev.burst;
  }
  // Tonight at 3 AM (1.3.8): a reboot set for 3 AM, as it comes due, is looked at once more as a queued one is handed
  // out: an outage open then drops it (the answer's `drop`; the job failed in the guard's words, one write).
  // A job doc for one that isn't the stored job only when this watcher queued it (the asks doc, read only then).
  const dueOther = helper && next.onetap && (next.onetap.later || []).some((e) => e.k === "reboot" && e.at * 1000 <= now + 120e3 && !(job && job.id === e.id));
  const ltAsks = dueOther ? await Actions.loadAsks(env) : null;
  const ltd = helper && next.onetap && next.onetap.later
    ? Actions.laterDrops(job, next.onetap, stDoc, next, cfg(env), now, (j) => !!j && OneTap.underWay(OneTap.jobView(j, "", now)), ltAsks) : null;
  const spent = helper ? (write && urgent ? burst + 1 : burst) : 0;
  const [handOut] = await Promise.all([
    // A queued reboot is looked at once more as it's handed out: an outage that opened meanwhile drops it (1.3).
    ins && !(ltd && ltd.doc) ? ins.advanceJob(env, job, body.job, now, helper ? jobMoved(env, plainHost(plain)) : null,
      helper && job && job.kind === "reboot" ? (j) => Actions.guardAtHandOut(j, stDoc, next, cfg(env), now) : null, spent) : null,
    write ? env.STATE.put(BOXNODES_KEY, JSON.stringify(next)) : null,
    ltd && ltd.doc ? env.STATE.put(OneTap.JOB_KEY, JSON.stringify(ltd.doc)) : null,
  ]);
  return Response.json({ ok: true, stored: write, ...(handOut ? { job: handOut } : {}), ...(ltd ? { drop: ltd.drop } : {}), ...(more || {}) });
}

// The install card: a push to the phone that started it when the
// helper's word moves the job to a new step or ends it, never for a word
// that changes nothing the card shows.
// `host`: a plain helper's machine (1.3.26), else the server's name.
const plainHost = (p) => (p && (p.name || p.host)) || "";
const cardMoved = (env, box = "") => async (was, next) => {
  const host = box || cfg(env).name, now = Date.now();
  const a = OneTap.jobView(was, host, now), b = OneTap.jobView(next, host, now);
  if (jobCardKey(b) && jobCardKey(b) !== jobCardKey(a)) await jobCards(env, b);
};

// The install card's push, and (1.3) a reboot's quiet window: opened as the
// helper says "rebooting", closed early once the reboot checks out.
const jobMoved = (env, box = "") => async (was, next) => {
  await cardMoved(env, box)(was, next);
  try {
    await Actions.windowMoved(env, was, next, { storedConfig: readConfigDoc, updateConfig, startReboot, endWindow });
  } catch (err) { console.error(`reboot quiet window: ${err.message || err}`); }
};
// Quiet hours started (1.3.36): the outage card and any site or exit-node card go at once on every device, with no
// alert, as Stay quiet's start does (appapi.js maintStart).
async function quietCards(env) {
  const state = await loadState(env);
  const since = state.core && state.core.down ? state.core.firstFailAt || state.core.since : null;
  if (since) await liveDismiss(env, { name: cfg(env).name, since });
  await islandDismiss(env, state.islands);
}
// The config doc whole (readConfig: never an older copy KV hands back right after this isolate's write).
async function readConfigDoc(env) {
  return readConfig(env);
}

// How many cron ticks in a row the core checks have failed (`streak`: 0 while
// the server is up), and when the last of them ran (`at`). One more KV read per
// report, and no write. In public the streak rides in `recent` (VOLATILE_CORE):
// its vol when this watcher wrote it, else `state`. (After a failed `recent`
// write, the tick's streak is in `state` and this reads the one before.)
async function coreFailing(env) {
  try {
    if (isPublic(env)) {
      const recent = await env.STATE.get("recent", "json").catch(() => null);
      const v = recent && recent.vol;
      if (v && v.at === recent.at && v.core && typeof v.core === "object") return { streak: Number(v.core.failStreak) || 0, at: Number(v.core.failedAt) || 0 };
    }
    const s = await env.STATE.get("state", "json");
    const c = (s && s.core) || {};
    return { streak: Number(c.failStreak) || 0, at: Number(c.failedAt) || 0 };
  } catch (err) {
    console.error(`state read failed: ${err.message || err}`);
    return { streak: 0, at: 0 };
  }
}

// "3:12 AM" in the watcher's zone (conf().tz), like the daily run; another
// day's adds the date. "03:12" on a 24-hour clock (conf().clock).
export function clockAt(ms, now) {
  const o = { timeZone: conf().tz, hour: "numeric", minute: "2-digit", ...(conf().clock === "24h" ? { hourCycle: "h23" } : {}) };
  if (localParts(ms).day !== localParts(now).day) Object.assign(o, { month: "short", day: "numeric" });
  return new Intl.DateTimeFormat("en-US", o).format(new Date(ms));
}

/* --------------------------------------------------------------- installs */

// Whether Upkeep may offer Install for this update: an upgrade, and no
// further than the item allows (WATCHED `install`).
export function installable(item, installed, latest) {
  const a = parseVersion(installed), b = parseVersion(latest);
  if (!a || !b || !isNewer(b, a)) return false;
  if (item.install === "patch") return a[0] === b[0] && a[1] === b[1];
  if (item.install === "minor") return a[0] === b[0];
  return false;
}

// What the box says it runs, for Upkeep: only the watched packages, only in
// x.y.z form (plainVersion: "v" and "+build" dropped). Anything else is
// dropped rather than refused, so a box that cannot read one version still
// reports its nodes.
function boxVersions(v, list) {
  if (!v || typeof v !== "object") return null;
  const out = {};
  for (const { key } of list) {
    const s = typeof v[key] === "string" ? plainVersion(v[key]) : null;
    if (s) out[key] = s;
  }
  return Object.keys(out).length ? out : null;
}

export function installedVersion(item, box) {
  return (box && box.versions && box.versions[item.key]) || item.baseline;
}

// Where a device last reached headscale from, as the box looked it up: the
// provider's registered name, a geo-IP city and the network's number. Only
// the names are sent, never the address. Optional: a lookup that failed, or a
// device that has never connected, simply has none.
function boxNet(v) {
  if (!v || typeof v !== "object") return null;
  const org = plainLine(v.org, 80);
  const city = plainLine(v.city, 48);
  const asn = Number.isInteger(v.asn) && v.asn > 0 && v.asn < 2 ** 32 ? v.asn : null;
  if (!org && !city) return null;
  const out = { org, city, asn };
  // Where the map draws it: the geo-IP city's own point, to two places (about
  // a kilometre), which is all a city lookup ever knew anyway.
  const ll = latLon(v.lat, v.lon);
  if (ll) Object.assign(out, ll);
  return out;
}

// A helper's device line (1.0.12): its OS as headscale's node store has it
// (Tailscale's spelling: "linux", "iOS", "macOS"), and its Tailscale version
// as x.y.z.
function helperOs(n) {
  const os = typeof n.os === "string" ? n.os.trim() : "";
  const client = typeof n.client === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(n.client.trim()) ? n.client.trim() : "";
  return { ...(/^[a-z0-9][a-z0-9 ._-]{0,15}$/i.test(os) ? { os } : {}), ...(client ? { client } : {}) };
}

function latLon(lat, lon) {
  const a = Number(lat), o = Number(lon);
  if (lat == null || lon == null || !Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180) return null;
  return { lat: Math.round(a * 100) / 100, lon: Math.round(o * 100) / 100 };
}

// How the device answers the box over the tailnet (`tailscale ping`, every
// five minutes, the box's node script): the round trip in ms, and whether it
// came direct or through the relay. For the map's lines. Helper 1.3.9: `pl`, the packet loss in percent of its 5
// probes (a26, the device card's "40% lost"); a device that answered none is `{pl: 100}` alone, no round trip.
function boxPing(v) {
  if (!v || typeof v !== "object") return null;
  const pl = Number.isInteger(v.pl) && v.pl >= 0 && v.pl <= 100 ? v.pl : null;
  if (!Number.isInteger(v.ms) || v.ms < 0 || v.ms > 60000 || (v.via !== "direct" && v.via !== "relay")) return pl === 100 ? { pl } : null;
  return { ms: v.ms, via: v.via, ...(pl !== null ? { pl } : {}) };
}

// What the device's own Tailscale makes of the network it sits on, from its
// last netcheck in headscale's node store (the box's node script), which sees
// the hotel even with an exit node on: `u` whether UDP gets out, `h` whether
// it is hard to reach directly (a new port for every destination, nothing to
// open one), `d` its home relay's DERP region. And `r`, how often its
// connection to headscale dropped and came straight back in the last hour.
// Each left out when missing or malformed.
const NETINFO_KEYS = ["u", "h", "d", "r"];
function boxNetInfo(v) {
  const out = {};
  if (typeof v.u === "boolean") out.u = v.u;
  if (typeof v.h === "boolean") out.h = v.h;
  if (Number.isInteger(v.d) && v.d > 0 && v.d < 100000) out.d = v.d;
  if (Number.isInteger(v.r) && v.r >= 0 && v.r <= 1000) out.r = v.r;
  return out;
}

// Each device's public addresses as the box sends them (epkeys in
// the box's node script): up to eight 16-hex digests, never the addresses.
// A WireGuard server's own state in its helper's report (helper 1.2.0): the interfaces that are up (names only, at
// most 8), and whether wg answered the helper at all. null for anything else.
function wgState(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || !Array.isArray(v.ifaces)) return null;
  const ifaces = [...new Set(v.ifaces.filter((s) => typeof s === "string" && /^[A-Za-z0-9_=+.-]{1,15}$/.test(s)))].slice(0, 8);
  return { ifaces, up: ifaces.length > 0, ...(v.read === false ? { read: false } : {}) };
}
// A WireGuard peer's own fields: up to 4 allowed addresses (an address or a subnet), its last handshake in epoch
// seconds, and how many bytes it has received and sent since the interface came up.
function wgPeer(n) {
  const ips = Array.isArray(n.ips) ? n.ips.filter((a) => typeof a === "string" && /^[0-9a-fA-F:.]{2,39}(\/\d{1,3})?$/.test(a)).slice(0, 4) : [];
  const count = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : null);
  const hs = Number.isInteger(n.hs) && n.hs >= 1e9 && n.hs <= 4e9 ? n.hs : 0;
  return { ...(ips.length ? { ips } : {}), ...(hs ? { hs } : {}), rx: count(n.rx), tx: count(n.tx) };
}
function boxEp(v) {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((h) => typeof h === "string" && /^[0-9a-f]{16}$/.test(h)))].slice(0, 8);
  return out.length ? out : null;
}

// A public address the way the box hashes one: an IPv4 as it is, an IPv6 by
// its /64 (the first four groups, without leading zeros), which one device's
// IPv6 addresses share. The same rule as v6net in the box's node script.
export function addrKey(ip) {
  const s = String(ip || "").trim().toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return s;
  if (!s.includes(":") || !/^[0-9a-f:]+$/.test(s)) return "";
  const [a, b] = s.split("::");
  const h = a ? a.split(":") : [], t = b ? b.split(":") : [];
  const all = b == null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

// The devices whose own public address this browser reaches the internet
// from: an exit node's when one carries it, else its own device's. A device
// and an exit node can share a provider, and then comparing providers cannot
// tell them apart (an iPhone and a Mac on one provider's network, going out
// through an exit node on the same provider, read "No exit node");
// their addresses can. The box hashes each device's with its token, so this
// hashes the browser's the same way. Empty when nothing matches, and the
// page falls back on comparing providers.
async function viaNodes(env, request, box, src) {
  if (!box || !box.at || Date.now() - listedAt(box) > BOX_STALE_MS) return [];
  const key = addrKey(request && request.headers.get("cf-connecting-ip"));
  // The salt the box hashes its devices' addresses with (box): BOX_TOKEN.
  // In public the endpoint salt the source and the helper share.
  const token = extra(env, "box") ? String(env.BOX_TOKEN || "") : (src && src.epSalt) || "";
  if (!key || token.length < 32) return [];
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${token}|${key}`));
  const h = [...new Uint8Array(d).slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
  return Object.entries(box.nodes || {}).filter(([, n]) => n.online && Array.isArray(n.ep) && n.ep.includes(h)).map(([id]) => id);
}

// Every device's network line, keyed by node id. None once the report is
// stale: a phone that has moved since would be shown on the wrong network.
function boxNets(box, peers = {}) {
  const out = {};
  if (!box || !box.at || Date.now() - listedAt(box) > BOX_STALE_MS) return out;
  for (const [id, n] of Object.entries(box.nodes || {})) {
    const label = n.net ? netLabel(n.net.org, n.net.city) : "";
    if (label) out[id] = { label, org: shortOrg(n.net.org), asn: n.net.asn || null, ...(latLon(n.net.lat, n.net.lon) || {}) };
    // The round trip rides along, for the map's lines and its tap card.
    // A ping with no answer (helper 1.3.9's `{pl: 100}`) has none to draw.
    if (n.online && n.ping && Number.isFinite(n.ping.ms)) out[id] = { ...(out[id] || {}), ms: n.ping.ms, via: n.ping.via };
    // And the exit node it has chosen: the page names THIS DEVICE's from it,
    // and each exit node's row who goes out through it.
    if (n.online && n.x) out[id] = { ...(out[id] || {}), x: n.x };
    // And its own Tailscale's read of its network, and this hour's
    // reconnects, for the Connection sheet's line under the route.
    if (n.online) for (const k of NETINFO_KEYS) if (n[k] !== undefined) out[id] = { ...(out[id] || {}), [k]: n[k] };
    // And the devices it reaches through the server's peer relay, for the
    // Connection sheet and the map.
    if (peers[id]) out[id] = { ...(out[id] || {}), rl: peers[id] };
  }
  return out;
}

// A weather place: a device's network location to a tenth of a degree, about
// 7 miles, so devices in one town share it (the openmeteo extra's key, and
// the page's).
const tenth = (v) => (Math.round(v * 10) / 10).toFixed(1);
export const wxPlace = (lat, lon) => `${tenth(lat)},${tenth(lon)}`;

// Each device's partners through the box's peer relay (relay), or none.
function relayPeersOf(env, box) {
  const rl = extra(env, "relay");
  return rl ? rl.relayPeers(box) : {};
}

// boxNets with each device's reading (wx) beside its network when the
// openmeteo extra is on, for the page and the Devices refresh alike.
async function netsWithWeather(env, box, request, ctx) {
  const om = extra(env, "openmeteo");
  const nets = boxNets(box, relayPeersOf(env, box));
  return om ? om.withWeather(nets, request, ctx) : nets;
}

// The box's last report, however old, for the map while headscale can't be
// reached: who was on, and where each device was. boxNets drops the networks
// after an hour so a live list never names one a phone has left; this one is
// drawn dim and says "last known" with its time (MAP_JS). The order is the
// Devices list's: online first, then by name.
function boxLast(box, self) {
  if (!box || !box.at) return null;
  const nodes = Object.entries(box.nodes || {}).map(([id, n]) => ({
    id, name: n.name || `node ${id}`, on: !!n.online, ...(id === self ? { ship: true } : {}),
    ...(n.net ? { org: shortOrg(n.net.org), city: n.net.city || "", net: netLabel(n.net.org, n.net.city), ...(latLon(n.net.lat, n.net.lon) || {}) } : {}),
  }));
  nodes.sort((a, b) => Number(b.on) - Number(a.on) || byNameCmp(a.name, b.name));
  return nodes.length ? { at: listedAt(box), nodes } : null;
}

// The server's dot on a public headscale map: its name, and where
// it is when that's known, from the config's place (picked in the app, or
// the phone's lookup: cfg.server) or the helper's report; its lat/lon are
// also the place the page asks the server's weather for. Without
// a place the page draws it schematically, in the middle of the map. None
// for Tailscale (no server) and the demo, whose maps stay as they were.
// 1.0.7: its place in words (a town and its region) and its network's
// short name, for its card.
// Where the server is, best first (1.0.12): a city picked by hand,
// the helper's word (its own node's place, withSelfServer), then the phone's
// lookup of the host, which a moved server leaves behind. null: unknown.
export function serverPlace(c, box) {
  if (c.server && c.server.source === "manual" && c.server.lat != null) return c.server;
  if (box && box.server && box.server.lat != null) return box.server.from === "self" ? { ...box.server, source: "self" } : box.server;
  return c.server && c.server.lat != null ? c.server : null;
}

function mapServer(c, box) {
  if (c.kind !== "headscale" || !c.host) return null;
  const at = serverPlace(c, box);
  const p = at && latLon(at.lat, at.lon);
  const place = p ? [at.city, at.region || at.country].map((v) => String(v || "").trim()).filter(Boolean).join(", ").slice(0, 80) : "";
  return { name: c.name, ...(p ? { ...p, city: String(at.city || ""), net: netLabel(at.org, at.city), place, org: shortOrg(at.org) } : {}) };
}

// When the stored nodes were listed: a report with health alone (headscale
// down) moves `at` but not the list.
function listedAt(box) {
  return box.nodesAt ?? box.at;
}

export function joinNames(names) {
  return names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// The public a9's watch with no list saved: every node that is
// an exit node, or stopped offering in the last seven days. A node that went
// offline keeps the exit flag it last had (receiveReport's rule).
const EXIT_WATCH_MS = 7 * 24 * 60 * 60 * 1000;
export function exitWatch(box, now = Date.now()) {
  return Object.entries((box && box.nodes) || {})
    .filter(([, n]) => n.exit || (n.noexit && now - n.noexit < EXIT_WATCH_MS))
    .map(([id]) => id).sort(idCmp);
}

// Whether a9 speaks for this node: in public, an exit node (exitWatch's test), or any peer on WireGuard, where a9 is
// "Peer went quiet". A plain device an app before 1.2.x let someone pick gets no "Exit node offline" (1.3 gives it
// its own row).
export function a9Speaks(env, n, now = Date.now()) {
  if (!isPublic(env) || wgKind(cfg(env).kind)) return true;
  return !!(n && (n.exit || (n.noexit && now - n.noexit < EXIT_WATCH_MS)));
}

// The watched exit nodes that are off now, for the daily check's lines.
function offlineExits(env, settings, state, box, now) {
  const a9 = settings.alerts.a9;
  if (!a9 || a9.on === false || !box) return [];
  const ids = Array.isArray(a9.nodes) ? a9.nodes.map(String) : exitWatch(box, now);
  return ids.map((id) => ({ id, ...box.nodes[id] })).filter((n) => n.name !== undefined && !n.online && a9Speaks(env, n, now));
}

// The source's open problems (markProblem) in the daily check's words.
const PROBLEM_LINE = {
  hs_key_rejected: "Couldn't read devices: headscale rejected the key.",
  hs_key_expiring: "The headscale API key expires soon.",
  ts_secret_rejected: "Couldn't read devices: Tailscale rejected the secret.",
  nb_token_rejected: "Couldn't read devices: NetBird rejected the token.",
  helper_silent: "The helper hasn't reported for over an hour.",
};
function problemLines(state) {
  const p = (state.src && state.src.problems) || {};
  return Object.keys(PROBLEM_LINE).filter((k) => p[k]).map((k) => PROBLEM_LINE[k]);
}

// The two rows that watch devices you pick: one function (watchPicked), run for
// each, the difference a small table. a9: exit nodes, every one until a list is saved, off 10 minutes, Time
// Sensitive, with its not-carrying-internet pair; memos nodeAlerts, routeAlerts and nodeSets. a22 (1.3): any
// device you pick, none until a list is saved, off for its own delay (`schedule {kind: "after"}`), active, back only
// once steady, flapping held, held while the server is down, and a read with every listed device off waits a tick;
// memos devAlerts, devFlap, devSets and devAll. A device a9 watches is never a22's too, so one outage is one alert.
//
// Runs in the cron. Reads `boxnodes`, never writes it; the "already alerted"
// memos live in state (a9: nodeAlerts offline and routeAlerts online but
// not carrying internet; a22: devAlerts and devFlap), which saveState writes
// only when they change: on a transition, riding the tick's write.
export const DEV_ROW = "a22";
// The demo watcher's a22 list until one is saved: dns-pi (App Review 2.1(a), defaultSettings).
const DEMO_DEV_PICKS = ["4"];
// a22's delay menu (SCHED_VALUES.after), 10 minutes unless picked.
const AFTER_MS = { "5 min": 5 * 60e3, "10 min": 10 * 60e3, "30 min": 30 * 60e3, "1 hour": 60 * 60e3 };
// Back online only once it has been online this long (the source's own `since`): a blip back and off again
// sends no back-then-off pair.
const DEV_STEADY_MS = 5 * 60e3;
// Flapping: the 3rd drop (a Device offline that would go) of one device within 2 hours says Keeps dropping
// instead, then holds that device until it has been online an hour (Steady again), unless it goes off and stays
// off an hour meanwhile: that is a real outage, and a normal Device offline.
const FLAP_DROPS = 3;
const FLAP_WINDOW_MS = 2 * 60 * 60e3;
const FLAP_STEADY_MS = 60 * 60e3;
const FLAP_REAL_MS = 60 * 60e3;
const PICKED_ROWS = [
  // 1.3.39: and nodeFlap, a9's flapping memo (public only; judgeExits), forgotten as the others are.
  { id: "a9", memos: (st) => [st.nodeAlerts, st.routeAlerts, st.nodeFlap || {}], sets: "nodeSets", holdDown: false,
    // The public a9 with no list saved watches every exit node.
    picked: (a, box, now, pub) => new Set(Array.isArray(a.nodes) ? a.nodes.map(String) : pub ? exitWatch(box, now) : []),
    clear: (st) => { delete st.nodeFlap; }, judge: (...args) => judgeExits(...args) },
  // Public only: the personal edition's table has no a22 (checkPickedNodes skips it).
  { id: DEV_ROW, memos: (st) => [st.devAlerts, st.devFlap], sets: "devSets", holdDown: true,
    picked: (a, box, now, pub, settings, env) => {
      const a9 = a9Watch(settings, box, now, env);
      return new Set((Array.isArray(a.nodes) ? a.nodes.map(String) : []).filter((id) => !a9.has(id)));
    },
    clear: (st) => { delete st.devSets; delete st.devAll; }, judge: (...args) => judgeDevices(...args) },
];

// What a9 watches now and speaks for (exit nodes only, 1.2's a9Speaks), which a22 leaves to it: a plain device
// still in a9's saved list is a22's to alert on, so it isn't left with no alert at all.
function a9Watch(settings, box, now, env) {
  const a9 = settings.alerts.a9;
  const ids = a9 && a9.on !== false ? (Array.isArray(a9.nodes) ? a9.nodes.map(String) : [...exitWatch(box, now)]) : [];
  return new Set(env ? ids.filter((id) => !box || !box.nodes || !box.nodes[id] || a9Speaks(env, box.nodes[id], now)) : ids);
}

// a22's memos as kept (loadState, and after each tick's a22): each only while it holds something, so a watcher
// that never used a22 writes none, and an empty memo is never a change. devSets keeps a set while one of its ids
// is still said off (a back that answers the whole set replaces its alert).
function devMemos(state) {
  const obj = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : null);
  const alerted = obj(state.devAlerts);
  if (alerted && Object.keys(alerted).length) state.devAlerts = alerted; else delete state.devAlerts;
  const sets = Array.isArray(state.devSets) ? state.devSets.filter((set) => typeof set === "string" && set.split(",").some((id) => alerted && alerted[id])) : [];
  if (sets.length) state.devSets = sets; else delete state.devSets;
  flapMemo(state, "devFlap");
  if (!Number.isFinite(state.devAll)) delete state.devAll;
  if (!Number.isFinite(state.devMoved)) delete state.devMoved;
}

// A flapping memo as kept (a22's devFlap; 1.3.39, a9's nodeFlap): {id: {t: [[since, until]…], h?}}, each device only
// with its drops, the whole memo only while it holds one, so a watcher that never used it writes none.
function flapMemo(state, key) {
  const flap = state[key] && typeof state[key] === "object" && !Array.isArray(state[key]) ? state[key] : null;
  if (flap) for (const [id, f] of Object.entries(flap)) if (!f || !Array.isArray(f.t)) delete flap[id];
  if (flap && Object.keys(flap).length) state[key] = flap; else delete state[key];
}

// a22's flapping rule (1.3), a9's too since 1.3.39, one code path: what a device that's off and not said yet is now.
// Held (Keeps dropping said): nothing, unless it has stayed off FLAP_REAL_MS (a real outage: "down"). Else, off for
// `delay`: its 3rd drop in FLAP_WINDOW_MS is "flap" (the demo never holds), any other "down"; "" while it waits.
function flapJudge(f, n, now, delay, demo) {
  const off = now - n.since;
  if (f && f.h) return off >= FLAP_REAL_MS ? "down" : "";
  if (off < delay) return "";
  const drops = (f ? f.t : []).filter(([s]) => now - s < FLAP_WINDOW_MS && s !== n.since);
  return !demo && drops.length + 1 >= FLAP_DROPS ? "flap" : "down";
}
// A drop said off: counted; a real outage while held ends the hold.
function flapDown(flap, id, since, now) {
  const f = flap[id];
  if (f && f.h) delete flap[id];
  else flap[id] = { t: [...(f ? f.t : []).filter(([s]) => now - s < FLAP_WINDOW_MS), [since, 0]].slice(-FLAP_DROPS) };
}
// Keeps dropping's numbers for the drop at `since`: {drops, n, first, min, max}; flapHold keeps them, held from now.
function flapDrops(flap, id, since, now) {
  const drops = [...(flap[id] ? flap[id].t : []).filter(([s]) => now - s < FLAP_WINDOW_MS && s !== since), [since, 0]].slice(-FLAP_DROPS);
  const mins = drops.map(([s, u]) => Math.max(1, Math.round(((u || now) - s) / 60e3)));
  return { drops, n: drops.length, first: drops[0][0], min: Math.min(...mins), max: Math.max(...mins) };
}
const flapHold = (flap, id, drops, now) => { flap[id] = { t: drops, h: now }; };
// Back from a drop said off at `said`: that drop learns when it came back (`backAt`).
function flapBack(flap, id, said, backAt, now) {
  const f = flap[id];
  if (!f) return;
  const t = f.t.map(([s, u]) => [s, u || (s === said ? backAt : u)]).filter(([s]) => now - s < FLAP_WINDOW_MS);
  if (t.length || f.h) flap[id] = { ...f, t }; else delete flap[id];
}
// Riding a write the tick makes anyway: drops older than FLAP_WINDOW_MS are forgotten, so the memo stays small.
function flapPrune(flap, alerted, now) {
  for (const [id, f] of Object.entries(flap)) {
    if (f.h || alerted[id]) continue;
    const t = f.t.filter(([s]) => now - s < FLAP_WINDOW_MS);
    if (t.length) f.t = t; else delete flap[id];
  }
}

async function checkPickedNodes(env, state, settings, box, now, paused = new Set(), quiet = false, serverDown = false, keep = false) {
  for (const row of PICKED_ROWS) {
    if (row.id === "a9") {
      try {
        await watchPicked(env, state, settings, box, now, row, { paused, quiet, serverDown, keep });
      } finally {
        flapMemo(state, "nodeFlap");
      }
      continue;
    }
    if (!isPublic(env) || !alertById(env)[row.id]) continue;
    // Its own try: a fault in a22 never costs a9 or the tick.
    state.devAlerts = state.devAlerts || {};
    state.devFlap = state.devFlap || {};
    // Where the row doesn't apply (a WireGuard server, where a9 is "Peer went quiet" for any peer, or sites only),
    // it watches nothing, as switched off.
    const kind = cfg(env).kind;
    if (wgKind(kind) || kind === "sites") {
      for (const memo of row.memos(state)) for (const id of Object.keys(memo)) delete memo[id];
      row.clear(state);
      devMemos(state);
      continue;
    }
    try {
      await watchPicked(env, state, settings, box, now, row, { paused, quiet, serverDown, keep });
    } catch (err) {
      console.error(`device watch: ${err.stack || err.message || err}`);
    } finally {
      devMemos(state);
    }
  }
}

async function watchPicked(env, state, settings, box, now, row, { paused, quiet, serverDown, keep = false }) {
  const a = settings.alerts[row.id];
  const memos = row.memos(state);
  const pub = isPublic(env);
  // Public a9x's quiet start (watcher 1.0.6): 1.0.5 kept each node's
  // `noexit` but never alerted on it, so an exit node that stopped carrying
  // internet before this watcher first ran says nothing until it carries
  // again and stops again. Set once, with the tick's state write.
  if (row.id === "a9" && pub && !state.noexitFrom) state.noexitFrom = now;
  // Paused while the source can't be read: what was alerted
  // stays as it is, and nothing is read from a list that may be stale.
  if (pub && paused.has(row.id)) return;
  // Off means off: forget what was alerted, so switching it back on while a
  // node is still down alerts afresh rather than waiting for a recovery.
  if (!a || a.on === false) {
    for (const memo of memos) for (const id of Object.keys(memo)) delete memo[id];
    row.clear(state);
    return;
  }
  const picked = row.picked(a, box, now, pub, settings, env);
  // Unpicked while down: dropped quietly, with no recovery push to follow.
  for (const memo of memos) for (const id of Object.keys(memo)) if (!picked.has(id)) delete memo[id];
  // Maintenance: nothing goes out, and nothing is owed but what's still off when it ends, which the next check
  // sees as new. Back during the window: the memo's gone, so no back alert either. Quiet hours' window (`keep`,
  // watcher 1.3.43): nothing goes out and nothing is forgotten, so one said before it and still off after isn't said
  // again; one that went off during it is said after it, and one said before it and back by then gets its back.
  if (quiet && keep) return;
  if (quiet) {
    for (const memo of memos) for (const id of Object.keys(memo)) delete memo[id];
    if (state[row.sets] && state[row.sets].length) state[row.sets] = [];
    row.clear(state);
    return;
  }
  // a22: held while the server's outage is open (a1): with headscale down every device can read offline, and
  // Server down is the alert that matters. What was said stays as it is.
  if (row.holdDown && serverDown) return;
  if (!box) return;
  await row.judge(env, state, settings, box, now, picked, a, pub);
}

// a9's judging, as it always was. 1.3.39, in public but on WireGuard (Peer went quiet): a22's back wait
// and flapping hold, on a22's own code path (flapJudge and the rest). Back only once it has been online DEV_STEADY_MS
// (a blip back and off again sends no back-then-off pair), dated from when it came back; its 3rd drop in 2 hours (each
// said Exit node offline after NODE_GRACE_MS, which stays) says Keeps dropping instead (ending a9's 📡),
// then holds it until it has been online an hour (Steady again), unless it stays off an hour meanwhile (a real
// outage: Exit node offline). `state.nodeFlap` (a22's devFlap's shape), lasting, written only on those ticks, which
// alert anyway. The demo, as a22's: back on its first online read, never held.
async function judgeExits(env, state, settings, box, now, picked, a9, pub) {
  const alerted = state.nodeAlerts, routed = state.routeAlerts;
  const kind = cfg(env).kind;
  const flapOn = pub && !wgKind(kind);
  const demo = kind === "demo";
  const flap = flapOn ? (state.nodeFlap = state.nodeFlap || {}) : null;
  const steadyMs = flapOn && !demo ? DEV_STEADY_MS : 0;

  const name = (id) => (box.nodes[id] && box.nodes[id].name) || `node ${id}`;
  // The devices going out through it, as each one's own Tailscale says (`x`):
  // the ones it leaves without internet.
  const usedBy = (id) => {
    const u = Object.entries(box.nodes).filter(([, n]) => n.online && n.x === id).map(([d]) => name(d));
    return u.length ? `, the exit node for ${joinNames(u)}` : "";
  };
  // The box's own node (the server itself). A report that lists it at all came from
  // headscale's CLI, so headscale is answering and the fault is the box's
  // Tailscale, which a1's checks never touch.
  const self = selfNode(env, box);
  const selfLine = (ids) => (self && ids.includes(self)
    ? `\n\n${name(self)} is the box: headscale itself is answering, so the problem is Tailscale on the box (${conf().sshHint ? `${conf().sshHint}, then ` : ""}systemctl status tailscaled).`
    : "");
  const down = [], back = [], dry = [], wet = [], flaps = [], steady = [];
  // An open Internet down (a27, 1.3.25) holds its devices' offline alerts: it says them, all at once.
  const held = pub ? homeHeld(state) : new Set();
  for (const id of picked) {
    const n = box.nodes[id];
    if (!n) continue;
    // Not an exit node: nothing new (a back still answers an offline already sent).
    if (!n.online && !alerted[id] && !held.has(id) && now - n.since >= NODE_GRACE_MS && a9Speaks(env, n, now)) {
      const k = flap ? flapJudge(flap[id], n, now, NODE_GRACE_MS, demo) : "down";
      if (k === "down") down.push(id); else if (k === "flap") flaps.push(id);
    } else if (n.online && alerted[id]) {
      if (now - n.since >= steadyMs) back.push(id);
    } else if (flap && n.online && flap[id] && flap[id].h && now - n.since >= FLAP_STEADY_MS) steady.push(id);
    // Online, but no longer offering the internet ("run as exit node" switched
    // off, or its routes withdrawn), counted from when it came online if that
    // is later, so a reboot is not mistaken for it. In
    // public too, from the source's routes (approved and still advertised).
    if (n.online && n.noexit && !routed[id] && !alerted[id] && now - Math.max(n.noexit, n.since) >= NODE_GRACE_MS && (!pub || n.noexit >= state.noexitFrom)) dry.push(id);
    else if (n.online && n.exit && routed[id]) wet.push(id);
  }

  // One push per tick for whatever crossed together: a power cut at home takes
  // two exit nodes at once, and that is one event, not two.
  if (down.length) {
    const lines = down.map((id) => `${name(id)} — offline ${humanDuration(now - box.nodes[id].since)}${usedBy(id)}`);
    // Urgent, like DOWN: push is this alert's only way to you. The tap opens
    // Devices at the (first) device.
    await fire(env, settings, "a9", {
      detail: `${lines.join("\n")}\n\nThe tailnet still works; anything using ${down.length === 1 ? "it" : "them"} as an exit node does not.${selfLine(down)}`,
      subject: subject(`${joinNames(down.map(name))} offline`),
      url: sheetUrl("devices", { dev: down[0] }),
      tag: `a9:${down.join(",")}`,
      urgency: "high",
      state,
      event: { type: "node.offline", nodes: down.map((id) => ({ id, name: name(id), since: box.nodes[id].since, city: alertTown(box.nodes[id]),
        // A WireGuard peer: when its last handshake was (the alert says that, not "off").
        ...(pub && wgKind(cfg(env).kind) && box.nodes[id].lastSeen ? { last: box.nodes[id].lastSeen } : {}),
        // 1.3.8 (exits.js ridersOf): the devices going out through it, by name.
        ...(pub && !wgKind(cfg(env).kind) && ridersOf(box, id).length ? { riders: ridersOf(box, id) } : {}) })),
        // 1.3.8 (Switch to this exit, exits.js standbyFor): one exit off, the best standby.
        ...(pub && !wgKind(cfg(env).kind) && down.length === 1 && standbyFor({ box, id: down[0], said: exitSaid(state.exitIp), self: self || "" })
          ? { alt: standbyFor({ box, id: down[0], said: exitSaid(state.exitIp), self: self || "" }) } : {}),
        // The hint line's provider guess (1.3.2, alerts.js ispLine); a WireGuard peer's words have none.
        ...(pub && !wgKind(cfg(env).kind) && ispGuess(box, down) ? { isp: ispGuess(box, down) } : {}) },
    });
    // Offline says more than not carrying internet, and its "back" covers both.
    for (const id of down) {
      alerted[id] = box.nodes[id].since;
      delete routed[id];
      if (flap) flapDown(flap, id, box.nodes[id].since, now);
    }
    // Which ids went off together, so the "back" that answers all of them
    // replaces that alert on the phone (the alert's node:{ids}).
    if (pub) state.nodeSets = [...(state.nodeSets || []), idList(down)].slice(-32);
  }
  // The all-clear goes only where an offline push went, which is what the memo
  // records. Same tag as the offline push for a single node, so in a browser
  // that honors tags the "back" notice replaces the "offline" one. iOS does
  // not (WebKit bug 258922): there both stay.
  if (back.length) {
    const lines = back.map((id) => `${name(id)} is back after ${humanDuration(now - alerted[id])}.`);
    const backIds = idList(back);
    const whole = pub ? (state.nodeSets || []).find((set) => set === backIds) : null;
    await fire(env, settings, "a9", {
      title: `✅📡 ${joinNames(back.map(name))} back online`,
      detail: lines.join("\n"),
      subject: subject(`${joinNames(back.map(name))} back online`),
      url: sheetUrl("devices", { dev: back[0] }),
      tag: `a9:${back.join(",")}`,
      badge: false,
      state,
      // 1.3.39: back from when it came back (the source's `since`), as a22's, once it has stayed online.
      event: { type: "node.online", whole, nodes: back.map((id) => ({ id, name: name(id), since: alerted[id], until: flap ? Math.min(now, box.nodes[id].since) : now })) },
    });
    for (const id of back) {
      if (flap) flapBack(flap, id, alerted[id], box.nodes[id].since, now);
      delete alerted[id];
    }
    // Sets with no member still off are answered.
    if (pub && state.nodeSets) state.nodeSets = state.nodeSets.filter((set) => set.split(",").some((id) => alerted[id]));
  }
  // 1.3.39: its 3rd drop in 2 hours, Keeps dropping, one push each (a22's words, a9's 📡: `exit`), instead of another
  // Exit node offline; Steady again after an hour online answers it. Not counted open (no badge, no outage card).
  for (const id of flaps) {
    const since = box.nodes[id].since;
    const { drops, n, first, min, max } = flapDrops(flap, id, since, now);
    await fire(env, settings, "a9", { detail: "", url: sheetUrl("devices", { dev: id }), badge: false, state,
      event: { type: "device.flap", exit: true, nodes: [{ id, name: name(id), since }], n, first, min, max } });
    flapHold(flap, id, drops, now);
    delete routed[id];
  }
  for (const id of steady) {
    await fire(env, settings, "a9", { detail: "", url: sheetUrl("devices", { dev: id }), badge: false, state,
      event: { type: "device.steady", nodes: [{ id, name: name(id) }] } });
    delete flap[id];
  }
  if (flap && (down.length || flaps.length || back.length || steady.length)) flapPrune(flap, alerted, now);
  // The same pair for an exit node that stays online but stops carrying the
  // internet, which the offline watch cannot see.
  if (dry.length) {
    const one = dry.length === 1;
    const lines = dry.map((id) => `${name(id)} — online, no exit routes for ${humanDuration(now - Math.max(box.nodes[id].noexit, box.nodes[id].since))}${usedBy(id)}`);
    await fire(env, settings, "a9", {
      title: `📡 ${joinNames(dry.map(name))} online but not carrying internet`,
      detail: `${lines.join("\n")}\n\nThe tailnet still works, but ${one ? "it no longer offers" : "they no longer offer"} the internet, so anything using ${one ? "it" : "them"} as an exit node has none. "Run as exit node" may have been switched off.${selfLine(dry)}`,
      subject: subject(`${joinNames(dry.map(name))} not carrying internet`),
      url: sheetUrl("devices", { dev: dry[0] }),
      tag: `a9x:${dry.join(",")}`,
      urgency: "high",
      state,
      ...(pub ? { event: { type: "node.noexit", nodes: dry.map((id) => ({ id, name: name(id), since: box.nodes[id].noexit })) } } : {}),
    });
    for (const id of dry) routed[id] = box.nodes[id].noexit;
  }
  if (wet.length) {
    const lines = wet.map((id) => `${name(id)} is carrying the internet again after ${humanDuration(now - routed[id])}.`);
    await fire(env, settings, "a9", {
      title: `✅📡 ${joinNames(wet.map(name))} carrying internet again`,
      detail: lines.join("\n"),
      subject: subject(`${joinNames(wet.map(name))} carrying internet again`),
      url: sheetUrl("devices", { dev: wet[0] }),
      tag: `a9x:${wet.join(",")}`,
      badge: false,
      state,
      ...(pub ? { event: { type: "node.exit", nodes: wet.map((id) => ({ id, name: name(id), since: routed[id], until: now })) } } : {}),
    });
    for (const id of wet) delete routed[id];
  }
}


// a22's judging (1.3). Each listed device that's off for the delay (from the source's own `since`) is said off,
// several in one push; one that has been online DEV_STEADY_MS since is said back; a 3rd drop in 2 hours is
// Keeps dropping instead, and that device is held until Steady again (or a real hour-long outage). The demo says
// off at once and back on its first online read (App Review 2.1(a), "Demo: a device goes offline"), and never
// holds: a reviewer's third tap still shows the alert.
async function judgeDevices(env, state, settings, box, now, picked, a) {
  const demo = cfg(env).kind === "demo";
  const delay = demo ? 0 : AFTER_MS[a.schedval] || AFTER_MS["10 min"];
  const steadyMs = demo ? 0 : DEV_STEADY_MS;
  const alerted = state.devAlerts, flap = state.devFlap;
  const name = (id) => (box.nodes[id] && box.nodes[id].name) || `node ${id}`;
  const listed = [...picked].filter((id) => box.nodes[id]).sort(idCmp);
  const down = [], flaps = [], back = [], steady = [];
  // An open Internet down (a27, 1.3.25) holds its devices' offline alerts, as a9's.
  const held = homeHeld(state);
  for (const id of listed) {
    const n = box.nodes[id], f = flap[id];
    if (!n.online) {
      if (alerted[id] || held.has(id)) continue;
      // Held: quiet, unless it stays off an hour (flapJudge).
      const k = flapJudge(f, n, now, delay, demo);
      if (k === "down") down.push(id); else if (k === "flap") flaps.push(id);
    } else if (alerted[id]) {
      if (now - n.since >= steadyMs) back.push(id);
    } else if (f && f.h && now - n.since >= FLAP_STEADY_MS) steady.push(id);
  }
  // Every listed device off in one read is more likely the read than the devices: judged on the next tick, so
  // a real power cut alerts 5 minutes later. The memo lives one tick.
  const allOff = listed.length >= 2 && listed.every((id) => !box.nodes[id].online);
  if (allOff && (down.length || flaps.length) && !state.devAll) {
    state.devAll = now;
    return;
  }
  delete state.devAll;

  const net = (id) => alertTown(box.nodes[id]);
  const send = (event, dev) => fire(env, settings, DEV_ROW, { detail: "", url: sheetUrl("devices", { dev }), badge: false, state, event });
  // One push per tick for whatever crossed together, as a9's.
  if (down.length) {
    // The hint line's provider guess (1.3.2, alerts.js ispLine).
    const isp = ispGuess(box, down);
    await send({ type: "device.offline", nodes: down.map((id) => ({ id, name: name(id), since: box.nodes[id].since, city: net(id) })), ...(isp ? { isp } : {}) }, down[0]);
    for (const id of down) {
      alerted[id] = box.nodes[id].since;
      // A real outage while held ends the hold; otherwise the drop is counted.
      flapDown(flap, id, box.nodes[id].since, now);
    }
    state.devSets = [...(state.devSets || []), idList(down)].slice(-32);
  }
  for (const id of flaps) {
    const since = box.nodes[id].since;
    const { drops, n, first, min, max } = flapDrops(flap, id, since, now);
    await send({ type: "device.flap", nodes: [{ id, name: name(id), since }], n, first, min, max }, id);
    flapHold(flap, id, drops, now);
  }
  if (back.length) {
    const backIds = idList(back);
    const whole = (state.devSets || []).find((set) => set === backIds) || null;
    // Back from when it came online (the source's `since`), not this tick.
    await send({ type: "device.online", whole, nodes: back.map((id) => ({ id, name: name(id), since: alerted[id], until: box.nodes[id].since })) }, back[0]);
    for (const id of back) {
      flapBack(flap, id, alerted[id], box.nodes[id].since, now);
      delete alerted[id];
    }
  }
  for (const id of steady) {
    await send({ type: "device.steady", nodes: [{ id, name: name(id) }] }, id);
    delete flap[id];
  }
  // Riding a write this tick makes anyway: drops older than 2 hours are forgotten, so the memo stays small.
  if (down.length || flaps.length || back.length || steady.length) flapPrune(flap, alerted, now);
}

// a23 (1.3.2), Relay only (off by default, Pro). Each
// online device whose round trip from the server (the helper's `tailscale ping`, every five minutes: `ping.via`) went
// through a relay on RELAY_CHECKS checks in a row, about 15 minutes, is said on a relay; several that crossed in one
// tick in one alert. Once per stretch: nothing again until a check reads it direct. The memo, `state.relayRun`
// ({id: {n}} while counting, {id: {said}} once said), is part of the state's volatile part (volatileOf): it rides in
// `recent`, which the cron writes every tick anyway, so counting adds no KV write, and the
// alert itself writes nothing either (no event). Off, or where the row can't apply: no memo at all, so switching it on
// counts afresh. Held while the server's outage is open (a1; the helper's word goes stale with it). In maintenance it
// counts but says nothing; still on a relay when the window ends, it's said then. A device with no fresh round trip
// (offline, not pinged this run, or a helper report older than RELAY_FRESH_MS) starts its count again, and keeps a
// stretch already said. Pro as every alert: the relay only takes a device's alerts with a paid ticket.
export const RELAY_CHECKS = 3;
// boxnodes is rewritten at least every BOX_REWRITE_MS (20 minutes) while the helper reports, and a changed round trip
// within BOX_MINOR_MS: past this, the helper's word is too old to count.
const RELAY_FRESH_MS = 25 * 60e3;
export const RELAY_ROW = "a23";
const relayMemo = (m) => !!m && typeof m === "object" && !Array.isArray(m) && Object.keys(m).length > 0;
// 1.3.39: a stretch said ends only after CONN_GOOD checks in a row read it direct (`g` counts them; it was one), and
// the push goes through sayConnTrouble (`out`): one Connection trouble push with a26 and a37 for the same device in the
// same tick, none while another of the three has a spell said for it, at most one in CONN_QUIET_H hours for a device.
async function checkRelayed(env, state, settings, box, now, { quiet = false, serverDown = false, out = [] } = {}) {
  if (!alertById(env)[RELAY_ROW]) return;
  const a = settings.alerts[RELAY_ROW];
  const kind = cfg(env).kind;
  if (!a || a.on === false || wgKind(kind) || kind === "sites") { delete state.relayRun; return; }
  if (serverDown) return;
  const run = relayMemo(state.relayRun) ? state.relayRun : {};
  const nodes = (box && box.nodes) || {};
  const fresh = !!box && Number.isFinite(box.helperAt) && now - box.helperAt < RELAY_FRESH_MS;
  const good = connGood(kind === "demo");
  const next = {}, crossed = [];
  for (const [id, n] of Object.entries(nodes)) {
    const m = run[id] && typeof run[id] === "object" ? run[id] : null;
    const said = m && Number.isFinite(m.said) ? m.said : null;
    const via = fresh && n && n.online && n.ping ? n.ping.via : null;
    if (via === "relay") {
      if (said !== null) { next[id] = { said }; continue; }
      const count = Math.min(RELAY_CHECKS, (m && Number.isInteger(m.n) ? m.n : 0) + 1);
      next[id] = { n: count };
      if (count >= RELAY_CHECKS) crossed.push(id);
    } else if (said !== null) {
      // Direct while a stretch is said: one more good check; over at CONN_GOOD. No round trip: kept as it is.
      const g = (Number.isInteger(m.g) ? m.g : 0) + (via === "direct" ? 1 : 0);
      if (g < good) next[id] = { said, ...(g ? { g } : {}) };
    }
  }
  if (crossed.length && !quiet) {
    for (const id of crossed) {
      out.push({ row: RELAY_ROW, id, name: nodes[id].name || `node ${id}` });
      next[id] = { said: now };
    }
  }
  if (relayMemo(next)) state.relayRun = next; else delete state.relayRun;
}

// a24 (1.3.4), Flaky device: an exit node a9 watches, or a device a22 watches, that dropped off and came
// back FLAKY_DROPS times in the last hour, even when no drop was long enough for a22. Its count is the larger of the
// returns the watcher saw itself (each new `since` while online, kept in `state.flakyRun`, {id: [since, …]}, the
// state's volatile part, so counting adds no KV write, as a23's) and the helper's reconnects this hour (`r`, while its
// report is fresh). Said at most once in FLAKY_QUIET_H hours for each (`state.flakySaid`, {id: at}, lasting: it
// changes only on the tick that alerts, which writes the state then). Several in one tick: one push. Not for a device
// a22 already said Keeps dropping about (held). Held while the server's outage is open; in maintenance nothing is
// counted or said, and neither the helper's reconnects nor returns from within a window count after it. Off, or where
// the row can't apply (WireGuard, sites only): nothing kept. The demo counts only its made-up reconnects, and says it
// again after 5 minutes, not 6 hours. A server-wide reconnect burst isn't a flaky device (a headscale
// restart brings every device back at once): a return doesn't count while FLAKY_BURST or more online devices in the
// whole box, watched or not, came back within FLAKY_BURST_MS of it, as the helper's own count leaves out a step three
// or more devices take at once (JQ_SESSIONS). Judged again each tick, so a return kept a tick before the others came
// back is dropped once they show up. 1.3.22 (a Caddy restart on a tailnet of two): nor while this
// server's own node (the helper's `self`) came back within FLAKY_BURST_MS of it, as the helper leaves out a step its
// own node takes too; the server's node itself is judged as before.
export const FLAKY_ROW = "a24";
const FLAKY_WINDOW_MS = 60 * 60e3;
const DEMO_FLAKY_QUIET_MS = 5 * 60e3;
export const FLAKY_BURST = 3;
const FLAKY_BURST_MS = 90e3;
async function checkFlaky(env, state, settings, box, now, { quiet = false, serverDown = false } = {}) {
  if (!alertById(env)[FLAKY_ROW]) return;
  const a = settings.alerts[FLAKY_ROW];
  const c = cfg(env);
  if (!a || a.on === false || wgKind(c.kind) || c.kind === "sites") { delete state.flakyRun; delete state.flakySaid; return; }
  if (serverDown || !box || !box.nodes) return;
  if (quiet) { delete state.flakyRun; return; }
  const watch = a9Watch(settings, box, now, env);
  const a22 = settings.alerts[DEV_ROW];
  if (a22 && a22.on !== false && Array.isArray(a22.nodes)) for (const id of a22.nodes) watch.add(String(id));
  const run = relayMemo(state.flakyRun) ? state.flakyRun : {};
  const said = relayMemo(state.flakySaid) ? state.flakySaid : {};
  const quietMs = c.kind === "demo" ? DEMO_FLAKY_QUIET_MS : FLAKY_QUIET_H * 60 * 60e3;
  const inMaint = (t) => maintOverlap(c.maint, t - 1, t) > 0;
  const helperOk = Number.isFinite(box.helperAt) && now - box.helperAt < RELAY_FRESH_MS && !(maintOverlap(c.maint, now - FLAKY_WINDOW_MS, now) > 0);
  // When each online device came back, for the burst rule: the whole box's, not only the watched ones'.
  const backs = Object.values(box.nodes).filter((n) => n && n.online && Number.isFinite(n.since)).map((n) => n.since);
  const me = box.self && box.nodes[box.self];
  const selfBack = me && me.online && Number.isFinite(me.since) ? me.since : null;
  const burst = (s, id) => backs.filter((b) => Math.abs(b - s) <= FLAKY_BURST_MS).length >= FLAKY_BURST
    || (selfBack !== null && id !== box.self && Math.abs(selfBack - s) <= FLAKY_BURST_MS);
  const next = {}, crossed = [];
  for (const id of [...watch].sort(idCmp)) {
    const n = box.nodes[id];
    if (!n) continue;
    let t = (Array.isArray(run[id]) ? run[id] : []).filter((s) => Number.isFinite(s) && now - s < FLAKY_WINDOW_MS && !burst(s, id));
    // The demo's comings and goings are its buttons' (a reviewer tapping "a device goes offline" isn't a flaky
    // device): only its made-up reconnects count there.
    if (c.kind !== "demo" && n.online && Number.isFinite(n.since) && now - n.since < FLAKY_WINDOW_MS && !t.includes(n.since) && !inMaint(n.since)
      && !burst(n.since, id)) t = [...t, n.since].slice(-12);
    if (t.length) next[id] = t;
    const r = helperOk && n.online && Number.isInteger(n.r) ? n.r : 0;
    const count = Math.max(t.length, r);
    // Held as Keeps dropping: a22's, and (1.3.39) an exit node's, a9's.
    const held = !!((state.devFlap && state.devFlap[id] && state.devFlap[id].h) || (state.nodeFlap && state.nodeFlap[id] && state.nodeFlap[id].h));
    if (count >= FLAKY_DROPS && !held && !(Number.isFinite(said[id]) && now - said[id] < quietMs)) crossed.push([id, count]);
  }
  if (crossed.length) {
    await fire(env, settings, FLAKY_ROW, { detail: "", url: sheetUrl("devices", { dev: crossed[0][0] }), badge: false, state,
      event: { type: "device.flaky", nodes: crossed.map(([id, n]) => ({ id, name: box.nodes[id].name || `node ${id}`, n })) } });
    // Riding this tick's write: the marks older than the quiet hours go, so the memo stays small.
    const kept = Object.fromEntries(Object.entries(said).filter(([, at]) => Number.isFinite(at) && now - at < quietMs));
    for (const [id] of crossed) { kept[id] = now; delete next[id]; }
    state.flakySaid = kept;
  }
  if (relayMemo(next)) state.flakyRun = next; else delete state.flakyRun;
}

// a25 (1.3.4), Shared network down: a network a device shares with the tailnet (an approved subnet route
// it still offers, the node's `subnets`; never an exit route) that every device sharing it has been off for
// NODE_GRACE_MS, so nothing can reach it; several in one tick in one push. Back once one of them is online again,
// replacing the alert when it answers that whole set. `state.netDown` ({cidr: {since, set}}, lasting) changes only on
// those ticks, which alert anyway. A network no device shares any more is forgotten quietly. headscale's routes only
// (and the demo's). Held while the server's outage is open (headscale down reads every device off); in maintenance
// nothing goes out, a network back in the window is forgotten, and one still down when it ends is said then. The
// demo says it on its first read off. Only a network whose last router went off within NET_FRESH_MS
// (each router's `lastSeen` when headscale gives one, else its `since`; the newest of the set) is said: the first run
// after an install or an upgrade reads routers dead for weeks as off, and that's no news. Those are skipped quietly,
// with nothing kept, so no Back alert follows either.
export const NET_ROW = "a25";
const NET_FRESH_MS = 60 * 60e3;
async function checkNetDown(env, state, settings, box, now, { quiet = false, serverDown = false } = {}) {
  if (!alertById(env)[NET_ROW]) return;
  const a = settings.alerts[NET_ROW];
  const kind = cfg(env).kind;
  if (!a || a.on === false || (kind !== "headscale" && kind !== "demo")) { delete state.netDown; return; }
  if (serverDown || !box || !box.nodes) return;
  const down = relayMemo(state.netDown) ? state.netDown : {};
  const routers = {};
  for (const [id, n] of Object.entries(box.nodes)) {
    for (const r of Array.isArray(n.subnets) ? n.subnets : []) if (typeof r === "string" && !exitRoute(r)) (routers[r] = routers[r] || []).push(id);
  }
  const delay = kind === "demo" ? 0 : NODE_GRACE_MS;
  const went = [], back = [];
  for (const [cidr, ids] of Object.entries(routers)) {
    const on = ids.filter((id) => box.nodes[id].online);
    const since = Math.max(...ids.map((id) => Number(box.nodes[id].since) || now));
    const off = Math.max(...ids.map((id) => (Number.isFinite(box.nodes[id].lastSeen) ? box.nodes[id].lastSeen : Number(box.nodes[id].since) || now)));
    if (!on.length && !down[cidr] && now - since >= delay && now - off <= NET_FRESH_MS) went.push({ cidr, ids, since });
    else if (on.length && down[cidr]) back.push({ cidr, ids: on });
  }
  for (const cidr of Object.keys(down)) if (!routers[cidr] || !down[cidr] || !Number.isFinite(down[cidr].since)) delete down[cidr];
  const named = (ids) => [...new Set(ids)].sort(idCmp).map((id) => ({ id, name: box.nodes[id].name || `node ${id}` }));
  if (went.length && !quiet) {
    const cidrs = went.map((w) => w.cidr).sort();
    const nodes = named(went.flatMap((w) => w.ids));
    const since = Math.min(...went.map((w) => w.since));
    await fire(env, settings, NET_ROW, { detail: "", url: sheetUrl("devices", { dev: nodes[0].id }), badge: false, state,
      event: { type: "net.down", cidrs, since, nodes } });
    for (const w of went) down[w.cidr] = { since: w.since, set: cidrs.join(",") };
  }
  if (back.length) {
    const cidrs = back.map((b) => b.cidr).sort();
    if (!quiet) {
      const nodes = named(back.flatMap((b) => b.ids));
      const since = Math.min(...cidrs.map((x) => down[x].since));
      const until = Math.min(now, Math.max(since, Math.min(...back.flatMap((b) => b.ids.map((id) => Number(box.nodes[id].since) || now)))));
      const sets = [...new Set(cidrs.map((x) => down[x].set))];
      const whole = sets.length === 1 && sets[0] === cidrs.join(",") ? sets[0] : null;
      await fire(env, settings, NET_ROW, { detail: "", url: sheetUrl("devices", { dev: nodes[0].id }), badge: false, state,
        event: { type: "net.back", cidrs, whole, since, until, nodes } });
    }
    for (const x of cidrs) delete down[x];
  }
  if (relayMemo(down)) state.netDown = down; else delete state.netDown;
}

// a26 (1.3.4), Packet loss: each online device whose pings from the server (the helper's 5 probes every
// five minutes, `ping.pl`, helper 1.3.9) lost LOSS_PCT% or more (2 of 5) on every box reading for
// LOSS_MIN minutes is said; several that crossed in one tick in one push. 100 (no answer at all) is a device off or
// asleep, not packet loss, and ends a stretch. Counted once per box reading, not per tick: the box's
// `helperAt` moves only when the helper's report is stored (a ping change waits up to BOX_MINOR_MS, an unchanged one
// BOX_REWRITE_MS), so a tick that reads the same report adds nothing; it fires on LOSS_READINGS readings or more
// spanning LOSS_MIN minutes from the first. a23's rules otherwise: once per stretch, until a reading under LOSS_PCT%
// (or 100); the memo, `state.lossRun` ({id: {first, at, n}} or {id: {said}}), is the state's volatile part (no KV
// write of its own); a tick with no fresh reading starts the count again and keeps a stretch already said; held while
// the server is down; in maintenance counted, not said; off forgets. The demo says it on its first reading.
export const LOSS_ROW = "a26";
const LOSS_READINGS = 2;
// 1.3.25: a27 and a28 too (HOME_ROW, ADDR_ROW, defined below).
const APP134_ROWS = new Set([FLAKY_ROW, NET_ROW, LOSS_ROW, "a27", "a28"]);
// 1.3.39: a stretch said ends only after CONN_GOOD readings in a row under LOSS_PCT% (or 100; `g` counts them, once per
// box reading, `at` the last one counted; it was one), and the push goes through sayConnTrouble (`out`), as a23's.
async function checkLoss(env, state, settings, box, now, { quiet = false, serverDown = false, out = [] } = {}) {
  if (!alertById(env)[LOSS_ROW]) return;
  const a = settings.alerts[LOSS_ROW];
  const kind = cfg(env).kind;
  if (!a || a.on === false || wgKind(kind) || kind === "sites") { delete state.lossRun; return; }
  if (serverDown) return;
  const run = relayMemo(state.lossRun) ? state.lossRun : {};
  const nodes = (box && box.nodes) || {};
  const fresh = !!box && Number.isFinite(box.helperAt) && now - box.helperAt < RELAY_FRESH_MS;
  const at = fresh ? box.helperAt : null;
  const demo = kind === "demo";
  const good = connGood(demo);
  const next = {}, crossed = [];
  for (const [id, n] of Object.entries(nodes)) {
    const m = run[id] && typeof run[id] === "object" ? run[id] : null;
    const said = m && Number.isFinite(m.said) ? m.said : null;
    const pl = fresh && n && n.online && n.ping && Number.isInteger(n.ping.pl) ? n.ping.pl : null;
    if (pl !== null && lossy(pl)) {
      if (said !== null) { next[id] = { said }; continue; }
      const going = m && Number.isFinite(m.first) && Number.isFinite(m.at) && Number.isInteger(m.n);
      // The same reading as the last tick's: nothing new to count.
      if (going && m.at === at) { next[id] = { first: m.first, at: m.at, n: m.n }; continue; }
      const run1 = going ? { first: m.first, at, n: Math.min(m.n + 1, 99) } : { first: at, at, n: 1 };
      next[id] = run1;
      if (demo || (run1.n >= LOSS_READINGS && run1.at - run1.first >= LOSS_MIN * 60e3)) crossed.push(id);
    } else if (said !== null) {
      // A good reading while a stretch is said: one more in a row (the same box reading again counts once: `at`, the
      // last one counted); over at CONN_GOOD. No reading: kept as it is.
      const g0 = Number.isInteger(m.g) && m.g > 0 ? m.g : 0;
      const counts = pl !== null && !(g0 && m.at === at);
      const g = counts ? g0 + 1 : g0;
      if (g < good) next[id] = { said, ...(g ? { g, at: counts ? at : m.at } : {}) };
    }
  }
  if (crossed.length && !quiet) {
    for (const id of crossed) {
      out.push({ row: LOSS_ROW, id, name: nodes[id].name || `node ${id}`, pl: nodes[id].ping.pl });
      next[id] = { said: now };
    }
  }
  if (relayMemo(next)) state.lossRun = next; else delete state.lossRun;
}

// 1.3.39 (a busy link sent 7 Exit node slow and 7 Packet loss in 3 days, often in the same tick for the same
// blip), the pushes of a23 Relay only, a26 Packet loss and a37 Exit node slow, after all three have judged this tick
// (`crossed`: what each found crossed, {row, id, name, ...its numbers}, already marked said in its own memo):
// - Two or more of them for one device: ONE push, Connection trouble (alerts.js `combo`), sent as the first of a37, a26
//   and a23 that crossed (its kind, collapse and tap). One alone: that row's own push, as before (several devices that
//   crossed one row alone in one push, each row's in its order: a23, a26, a37).
// - None for a device while another of the three has a spell said for it that's still open (its memo's `said`, from
//   an earlier tick; a row switched off keeps none, so it never counts): one problem said once. The quiet one's spell
//   is kept as said, so it ends as any does.
// - At most one push per device from the three in CONN_QUIET_H hours (as a24's): `state.connSaid` ({id: at}), the
//   state's volatile part (rides in `recent`, no KV write), kept CONN_QUIET_H hours. A crossing held by it is kept as
//   said too, so a shaky link isn't said again the moment the hours are up. The demo: 5 minutes, as a24's.
// - 1.3.8: no a23 for a device whose a51 Exit path slow spell is said and still open (calls.js pathSaid): its relayed
//   way out was said once already. Kept as said, as the others held.
// Nothing crossed in maintenance: the checks count then, and mark nothing (their crossings come after the window).
const CONN_ROWS = ["a37", "a26", "a23"];
const DEMO_CONN_QUIET_MS = 5 * 60e3;
async function sayConnTrouble(env, state, settings, now, crossed) {
  const kind = cfg(env).kind;
  const quietMs = kind === "demo" ? DEMO_CONN_QUIET_MS : CONN_QUIET_H * 60 * 60e3;
  const anyOn = CONN_ROWS.some((r) => !!alertById(env)[r] && settings.alerts[r] && settings.alerts[r].on !== false);
  if (!anyOn || wgKind(kind) || kind === "sites") { delete state.connSaid; return; }
  const last = {};
  for (const [id, t] of Object.entries(relayMemo(state.connSaid) ? state.connSaid : {})) if (Number.isFinite(t) && now - t < quietMs) last[id] = t;
  const memoOf = { a23: state.relayRun, a26: state.lossRun, a37: state.slowRun };
  const byDev = new Map();
  for (const x of crossed) {
    if (!x || !CONN_ROWS.includes(x.row)) continue;
    // 1.3.8: a51 Exit path slow already said this device's way out, its spell still open (calls.js pathSaid): a23 holds,
    // its stretch kept as said (one relayed path, one push).
    if (x.row === RELAY_ROW && pathSaid(state.pathRun, x.id)) continue;
    if (!byDev.has(x.id)) byDev.set(x.id, []);
    if (!byDev.get(x.id).some((y) => y.row === x.row)) byDev.get(x.id).push(x);
  }
  const singles = { a23: [], a26: [], a37: [] }, combos = [];
  for (const id of [...byDev.keys()].sort(idCmp)) {
    const xs = byDev.get(id).sort((a, b) => CONN_ROWS.indexOf(a.row) - CONN_ROWS.indexOf(b.row));
    const rows = new Set(xs.map((x) => x.row));
    const open = CONN_ROWS.some((r) => !rows.has(r) && memoOf[r] && memoOf[r][id] && Number.isFinite(memoOf[r][id].said));
    if (open || Number.isFinite(last[id])) continue;
    last[id] = now;
    if (xs.length >= 2) combos.push(xs); else singles[xs[0].row].push(xs[0]);
  }
  if (Object.keys(last).length) state.connSaid = last; else delete state.connSaid;
  const send = (row, dev, event) => fire(env, settings, row, { detail: "", url: sheetUrl("devices", { dev }), badge: false, state, event });
  if (singles.a23.length) await send(RELAY_ROW, singles.a23[0].id, { type: "device.relay", nodes: singles.a23.map(({ id, name }) => ({ id, name })) });
  if (singles.a26.length) await send(LOSS_ROW, singles.a26[0].id, { type: "device.loss", nodes: singles.a26.map(({ id, name, pl }) => ({ id, name, pl })) });
  if (singles.a37.length) await send("a37", singles.a37[0].id, { type: "node.slow", nodes: singles.a37.map(({ id, name, ms, typ }) => ({ id, name, ms, typ })),
    // 1.3.8 (Switch to this exit): one exit slow, the best standby (exitslow.js).
    ...(singles.a37.length === 1 && singles.a37[0].alt ? { alt: singles.a37[0].alt } : {}) });
  const TYPE = { a37: "node.slow", a26: "device.loss", a23: "device.relay" };
  for (const xs of combos) {
    const [first] = xs;
    const node = { id: first.id, name: first.name, ...(first.row === "a37" ? { ms: first.ms, typ: first.typ } : first.row === "a26" ? { pl: first.pl } : {}) };
    await send(first.row, first.id, { type: TYPE[first.row], nodes: [node],
      combo: xs.map((x) => ({ row: x.row, ...(x.row === "a37" ? { ms: x.ms, typ: x.typ } : x.row === "a26" ? { pl: x.pl } : {}) })) });
  }
}

// a27 and a28 (1.3.25, Home alerts), only to an app that knows app134 (ROW_KNOWS). A place is
// one public address, each online device's first endpoint digest (`ep[0]`: its first public IPv4, else its IPv6 /64),
// that 2 or more of the tailnet's devices share, the server's own node aside. Places live in `state.homeRun` ({key:
// {ids, on, first, seen, org?, city?, mv?}}, homeMemo), the state's volatile part (volatileOf): it rides in `recent`,
// which the cron writes every tick anyway, so keeping it adds no KV write. `ids`: its devices; `on`: those online there
// this tick; `first` and `seen`: when 2 or more were first and last online there together, and it counts once `seen`
// is HOME_KNOWN_MS past `first` (seen together for an hour). A device online at another address has left (a phone off
// to work), unless 2 or more went to one address while others stayed (a move's stragglers, held HOME_MOVE_MS); with
// nobody left online there, 2 or more of it on one other address together are the place, moved. Offline devices stay
// in it, and so does one online elsewhere while nobody is online there (a phone on mobile data while the place is
// down, the first device back on a new address). Not where the watcher doesn't see devices' addresses (rowApplies'
// `endpoints`; the demo's made-up devices have none).
//
// a27, Internet down: every device of a counted place that was online there is off, 2 or more gone within
// HOME_SPAN_MS of each other (about one tick) in the last hour, the last HOME_OFF_MIN minutes ago, while the server
// answers. Each one's off time is headscale's or Tailscale's lastSeen, else when the watcher saw it go. Held while the
// server fails a check (headscale down reads every device off), or while the device list can't be read. Once per
// outage: `state.homeDown` ({key: {since, ids, place, fold?}}, lasting, changed only on the ticks that alert); back
// once one of its devices is online again, passive, replacing it, with how long it lasted. Its devices' Exit node
// offline (a9) and Device offline (a22) fold into it (`fold`, judgeExits and judgeDevices): they wait while it's open,
// and any still off once it's back go then; only when an app that shows a27 is registered, so a watcher whose apps are
// all older keeps those. In maintenance nothing is said or kept (still down when the window ends, and gone within the
// hour: said then); a back in it is forgotten. Off forgets.
// a28, New address (off until switched on): a counted place whose devices online there on the last tick are all online
// on one other address now (2 or more, none gone off), within a tick or two; the address said as this tick read it
// (the helper's waiting `pend`, or Tailscale's own read, homeAddr), never kept. The old one was never kept (no
// raw address in KV), so it isn't said. Not while an Internet down of its devices is open.
// 1.3.8, a28 grown: two kinds of device anchor a place
// (homeAnchor). An approved exit node (`exit`) counts as a place even alone, so a home with one always-on exit
// (nas-garage) is covered. And the server's own node is no longer set aside: at home it joins its place, and alone
// (a data center) it is a place of its own, whose move says "Server's address changed · homelab". With nobody left online
// at a place's address, it moves where 2 or more of it went together (as before), else where its anchors all went. A move
// fewer than 2 devices made (an anchor alone) is held (`hold`: {to, at, on}) until the next tick still sees it there
// (HOME_HOLD_MS: 2 of the helper's reports in a row, about 10 minutes), so an address that flaps back is never said; the
// devices that were online at the old address then are there now or off, none online elsewhere. No Internet down while
// a move is held. Still in `recent`: no KV write of its own.
export const HOME_ROW = "a27";
export const ADDR_ROW = "a28";
const HOME_RUN_KINDS = new Set(["headscale", "tailscale"]);
const HOME_KNOWN_MS = 60 * 60e3;
const HOME_SPAN_MS = 6 * 60e3;
const HOME_FRESH_MS = 60 * 60e3;
const HOME_MOVE_MS = 12 * 60e3;
const HOME_HOLD_MS = 4 * 60e3;              // a lone anchor's new address, seen again on the next 5-minute tick
const HOME_GONE_MS = 7 * 24 * 60 * 60e3;   // a place nobody was online at together for a week is forgotten
const HOME_MAX = 16;                       // places kept
const HOME_IDS = 16;                       // devices kept a place
const KEY16 = /^[0-9a-f]{16}$/;
// state.homeRun, checked: anything malformed is dropped.
function homeMemo(m) {
  const out = {};
  if (!relayMemo(m)) return out;
  for (const [k, p] of Object.entries(m)) {
    if (!KEY16.test(k) || !p || typeof p !== "object" || !Array.isArray(p.ids) || !Number.isFinite(p.first)) continue;
    out[k] = { ids: p.ids.filter(isId).map(String).slice(0, HOME_IDS), on: Array.isArray(p.on) ? p.on.filter(isId).map(String) : [],
      first: p.first, seen: Number.isFinite(p.seen) ? p.seen : p.first,
      ...(typeof p.org === "string" && p.org ? { org: p.org.slice(0, 64) } : {}), ...(typeof p.city === "string" && p.city ? { city: p.city.slice(0, 64) } : {}),
      ...(p.mv && KEY16.test(String(p.mv.to)) && Number.isFinite(p.mv.at) ? { mv: { to: p.mv.to, at: p.mv.at } } : {}),
      // 1.3.8: a lone anchor's move, held for the next tick (`on`: who was online at the old address then).
      ...(p.hold && KEY16.test(String(p.hold.to)) && Number.isFinite(p.hold.at)
        ? { hold: { to: p.hold.to, at: p.hold.at, on: Array.isArray(p.hold.on) ? p.hold.on.filter(isId).map(String).slice(0, HOME_IDS) : [] } } : {}) };
  }
  return out;
}
// When a device went off: its source's lastSeen (headscale's, Tailscale's), else when the watcher first saw it off.
const offAt = (n) => (Number.isFinite(n.lastSeen) ? Math.min(Number.isFinite(n.since) ? n.since : n.lastSeen, n.lastSeen) : Number(n.since));
// A place's name: its provider and town as the phone placed its address ("Metro ISP · Quillport"), else its first device's.
const placeName = (p, nodes, ids) => netLabel(p.org, p.city) || `${(nodes[ids[0]] && nodes[ids[0]].name) || "a device"}'s network`;
// The devices an open Internet down holds (1.3.25): their a9 and a22 offline alerts wait while it lasts.
const homeHeld = (state) => new Set(Object.values(relayMemo(state.homeDown) ? state.homeDown : {})
  .filter((d) => d && d.fold && Array.isArray(d.ids)).flatMap((d) => d.ids.map(String)));
// The new address of a place as this tick read it, in words (a28): Tailscale's own read (`view.addrs`, sourceView), else
// the address the helper reported that waits for the phone to place it (`pend`, sealed in boxnodes). An IPv4 as it is,
// an IPv6 network as its /64. Read only for the alert, written nowhere; null when neither has it.
const addrText = (ip) => { const k = addrKey(ip); return !k ? null : k.includes(":") ? `${k}::/64` : k; };
function homeAddr(env, view) {
  return async (key) => {
    try {
      let ip = view && view.addrs ? view.addrs[key] : null;
      const h = view && view.helper;
      if (!ip && h && typeof h.pend === "string" && Array.isArray(h.pendKeys) && h.pendKeys.includes(key)) {
        const pend = JSON.parse(await unseal(env, h.pend, PEND_PURPOSE));
        ip = pend && typeof pend === "object" ? pend[key] : null;
      }
      return addrText(ip);
    } catch {
      return null;
    }
  };
}
async function checkHome(env, state, settings, box, now, { quiet = false, serverDown = false, paused = new Set(), addrOf = null } = {}) {
  const table = alertById(env);
  if (!table[HOME_ROW]) return;
  const kind = cfg(env).kind;
  const a27 = settings.alerts[HOME_ROW], a28 = settings.alerts[ADDR_ROW];
  const on27 = !!a27 && a27.on !== false, on28 = !!table[ADDR_ROW] && !!a28 && a28.on !== false;
  if ((!on27 && !on28) || !HOME_RUN_KINDS.has(kind)) { delete state.homeRun; delete state.homeDown; return; }
  if (!on27) delete state.homeDown;
  if (serverDown || !box || !box.nodes || paused.has("a9") || paused.has(DEV_ROW)) return;
  const nodes = box.nodes;
  const self = selfNode(env, box);
  const keyOf = (id) => { const n = nodes[id]; return n && n.online && Array.isArray(n.ep) && KEY16.test(String(n.ep[0])) ? n.ep[0] : null; };
  const online = (id) => !!(nodes[id] && nodes[id].online);
  // 1.3.8: what holds a place on its own: an approved exit node, or the server's own node.
  const anchor = (id) => id === self || !!(nodes[id] && nodes[id].exit);
  const run = homeMemo(state.homeRun);
  const down = relayMemo(state.homeDown) ? state.homeDown : {};
  const name = (id) => (nodes[id] && nodes[id].name) || `node ${id}`;
  // Where each online device is now (1.3.8: the server's own node too).
  const at = {};
  for (const id of Object.keys(nodes).sort(idCmp)) {
    const k = keyOf(id);
    if (k) (at[k] = at[k] || []).push(id);
  }
  // Each place as it stands now: who left, who moved with it.
  const next = {}, moves = [];
  const put = (key, p) => {
    const was = next[key];
    if (!was) { next[key] = p; return; }
    // Two places on one address now: one place, the older's name kept.
    const [a, b] = was.first <= p.first ? [was, p] : [p, was];
    next[key] = { ...b, ...a, ids: [...new Set([...a.ids, ...b.ids])], first: a.first, seen: Math.max(a.seen, b.seen) };
    delete next[key].mv;
    delete next[key].hold;
  };
  for (const [K, p0] of Object.entries(run)) {
    let ids = p0.ids.filter((id) => nodes[id]);
    const here = ids.filter((id) => keyOf(id) === K);
    const away = {};
    for (const id of ids) { const k = keyOf(id); if (k && k !== K) (away[k] = away[k] || []).push(id); }
    const keys = Object.keys(away);
    const expired = p0.mv && now - p0.mv.at > HOME_MOVE_MS ? p0.mv.to : null;
    let key = K, mv = p0.mv && !expired ? p0.mv : null, hold = null;
    // Nobody online here: where it went. 2 or more together on one other address, else (1.3.8) its anchors, all online
    // at one other address.
    let to = null, was = p0;
    if (!here.length) {
      if (keys.length === 1 && away[keys[0]].length >= 2) to = keys[0];
      else {
        const ak = keys.filter((k) => away[k].some(anchor));
        if (ak.length === 1) to = ak[0];
      }
    }
    // An anchor alone: said once the next tick still sees it there (HOME_HOLD_MS), with who was online here before (a
    // hold that moves on to yet another address keeps them).
    if (to && away[to].length < 2) {
      const h0 = p0.hold && p0.hold.to === to ? p0.hold : null;
      if (!h0 || now - h0.at < HOME_HOLD_MS) { hold = h0 || { to, at: now, on: p0.hold ? p0.hold.on : p0.on }; to = null; }
      else was = { ...p0, on: h0.on, held: true };
    }
    if (to) {
      key = to;
      mv = null;
      moves.push({ to, was, ids });
    } else if (here.length) {
      for (const k of keys) {
        if (k !== expired && away[k].length >= 2 && (!mv || mv.to === k)) { mv = mv || { to: k, at: now }; continue; }
        ids = ids.filter((id) => !away[k].includes(id));
      }
      if (mv && !keys.includes(mv.to)) mv = null;
    }
    const { mv: _mv, on: _on, hold: _hold, ...rest } = p0;
    put(key, { ...rest, ids, ...(mv ? { mv } : {}), ...(hold ? { hold } : {}) });
  }
  // Devices online at a place's address join it; 2 or more online together at an address no place has, or (1.3.8) an
  // anchor there, a new place.
  const owned = new Set(Object.values(next).flatMap((p) => p.ids));
  for (const [k, ids] of Object.entries(at)) {
    const fresh = ids.filter((id) => !owned.has(id));
    if (next[k]) next[k].ids = [...next[k].ids, ...fresh];
    else if (fresh.length >= 2 || fresh.some(anchor)) next[k] = { ids: fresh, first: now, seen: now };
    for (const id of fresh) owned.add(id);
  }
  for (const [k, p] of Object.entries(next)) {
    p.ids = [...new Set(p.ids)].sort(idCmp).slice(0, HOME_IDS);
    p.on = p.ids.filter((id) => keyOf(id) === k);
    if (p.on.length >= 2 || p.on.some(anchor)) p.seen = now;
    const placed = p.on.map((id) => nodes[id]).find((n) => n.net && (n.net.org || n.net.city));
    if (placed) {
      delete p.org; delete p.city;
      if (placed.net.org) p.org = String(placed.net.org).slice(0, 64);
      if (placed.net.city) p.city = String(placed.net.city).slice(0, 64);
    }
    if ((p.ids.length < 2 && !p.ids.some(anchor)) || now - p.seen > HOME_GONE_MS) delete next[k];
  }
  const kept = Object.entries(next).sort(([, a], [, b]) => b.seen - a.seen || a.first - b.first).slice(0, HOME_MAX);
  const places = Object.fromEntries(kept);
  const counted = (p) => p.seen - p.first >= HOME_KNOWN_MS;
  const inDown = (ids) => Object.values(down).some((d) => d && Array.isArray(d.ids) && d.ids.some((id) => ids.includes(id)));

  // Back: one of an open outage's devices is online again.
  for (const [k, d] of Object.entries(down)) {
    if (!d || !Array.isArray(d.ids) || !Number.isFinite(d.since)) { delete down[k]; continue; }
    const back = d.ids.filter(online);
    if (back.length) {
      if (!quiet) {
        const until = Math.min(now, Math.max(d.since, Math.min(...back.map((id) => (Number.isFinite(nodes[id].since) ? nodes[id].since : now)))));
        await fire(env, settings, HOME_ROW, { detail: "", url: sheetUrl("devices", { dev: back[0] }), badge: false, state,
          event: { type: "home.back", key: k, place: d.place, since: d.since, until, nodes: back.map((id) => ({ id, name: name(id) })) } });
      }
      delete down[k];
    } else if (!d.ids.some((id) => nodes[id])) delete down[k];
  }
  // New address: the place's devices that were online there last tick are all on its new one together.
  for (const m of moves) {
    const p = places[m.to];
    if (!p || !on28 || quiet || !counted(m.was) || run[m.to]) continue;
    const there = m.ids.filter((id) => keyOf(id) === m.to);
    // Back from an outage on a new address (nobody online there last tick) isn't a move anyone saw: kept quietly. A held
    // move (1.3.8, an anchor alone): those online here before are there now or off (a laptop still waking after the
    // router restart), none online elsewhere.
    const moved = (id) => keyOf(id) === m.to || (m.was.held && !online(id));
    if ((there.length < 2 && !there.some(anchor)) || !m.was.on.length || !m.was.on.every(moved) || inDown(m.ids)) continue;
    const addr = addrOf ? await addrOf(m.to) : null;
    // 1.3.8: one device alone is the server's own node ("Server's address changed · homelab"), or an exit node: its home
    // moved, or (a network the sorter calls cloud) only its address.
    const one = there.length === 1 ? nodes[there[0]] : null;
    const alone = !one ? {} : there[0] === self ? { srv: true }
      : { exit: name(there[0]), ...(one.net && netKind(one.net.asn, one.net.org) === "cloud" ? { cloud: true } : {}) };
    await fire(env, settings, ADDR_ROW, { detail: "", url: sheetUrl("devices", { dev: there[0] }), badge: false, state,
      event: { type: "home.moved", key: m.to, place: placeName(m.was, nodes, there), addr, nodes: there.map((id) => ({ id, name: name(id) })), ...alone } });
  }
  // Internet down: every device of a counted place that was online there is off, together.
  if (on27) {
    let fold = null;
    for (const [k, p] of Object.entries(places)) {
      if (down[k] || p.mv || p.hold || !counted(p)) continue;
      // Anyone of it online there, or online with no address seen yet: not down.
      if (p.ids.some((id) => online(id) && (keyOf(id) === k || keyOf(id) === null))) continue;
      const offs = p.ids.filter((id) => !online(id)).map((id) => [id, offAt(nodes[id])]).filter(([, t]) => Number.isFinite(t) && now - t <= HOME_FRESH_MS);
      if (offs.length < 2) continue;
      const last = Math.max(...offs.map(([, t]) => t));
      const went = offs.filter(([, t]) => t >= last - HOME_SPAN_MS);
      if (went.length < 2 || now - last < HOME_OFF_MIN * 60e3 || quiet) continue;
      const ids = went.map(([id]) => id).sort(idCmp);
      const since = Math.min(...went.map(([, t]) => t));
      const place = placeName(p, nodes, ids);
      if (fold === null) fold = await anyKnows(env, ROW_KNOWS[HOME_ROW]);
      await fire(env, settings, HOME_ROW, { detail: "", url: sheetUrl("devices", { dev: ids[0] }), badge: false, state,
        event: { type: "home.down", key: k, place, since, server: kind !== "tailscale", nodes: ids.map((id) => ({ id, name: name(id) })) } });
      down[k] = { since, ids, place, ...(fold ? { fold: true } : {}) };
    }
  }
  if (relayMemo(places)) state.homeRun = places; else delete state.homeRun;
  if (relayMemo(down)) state.homeDown = down; else delete state.homeDown;
}

// a41 Exit IP changed for one cron tick (1.3.8, exitip.js checkExitIp): on where a28 could be (devices' addresses seen),
// with its readings (KV `exitip`, written by noteExitIp) read only while it's on. Off: both memos forgotten, the
// readings with one delete on the tick that notices.
async function checkExitIpTick(env, state, settings, box, now, { quiet = false } = {}) {
  const table = alertById(env);
  const a = settings.alerts[EXITIP_ROW], a28 = settings.alerts[ADDR_ROW];
  const on = !!table[EXITIP_ROW] && !!a && a.on !== false && HOME_RUN_KINDS.has(cfg(env).kind);
  if (!on) {
    if (await checkExitIp({ state, on: false })) await env.STATE.delete(EXITIP_KEY);
    return;
  }
  if (!box || !box.nodes) return;
  const seen = await env.STATE.get(EXITIP_KEY, "json");
  // 1.3.8 (exits.js clockReadings): an exit on the server is read by its helper every 15 minutes, nobody riding it.
  const clock = clockReadings(box);
  if (!seen && !state.exitIp && !Object.keys(clock).length) return;
  await checkExitIp({ state, box, seen, clock, on, quiet, a28on: !!table[ADDR_ROW] && !!a28 && a28.on !== false, label: netLabel,
    send: (event) => fire(env, settings, EXITIP_ROW, { detail: "", url: sheetUrl("devices", { dev: event.id }), badge: false, state, event }) });
}

// a41's reading (1.3.8, exitip.js readExitIp): the app's route read (GET /devices) from an app going out through an exit
// node names it (`Pingaling-Exit`); the address this request came from is that exit's way out, kept only as its digest
// with the endpoint salt. Only while a41 is on (one settings read and one of `exitip`, only for a request that names an
// exit); a write only when the address read is new, or read again 5 minutes on. Off: the readings go.
async function noteExitIp(env, request, box, src) {
  const x = String((request && request.headers.get("pingaling-exit")) || "").trim();
  if (!isId(x) || !box || !box.nodes || !box.at || Date.now() - listedAt(box) > BOX_STALE_MS) return;
  if (!alertById(env)[EXITIP_ROW] || !HOME_RUN_KINDS.has(cfg(env).kind)) return;
  const [settings, raw] = await Promise.all([loadSettings(env), env.STATE.get(EXITIP_KEY, "json")]);
  const a = settings.alerts[EXITIP_ROW];
  if (!a || a.on === false) {
    if (raw) await env.STATE.delete(EXITIP_KEY);
    return;
  }
  const cf = (request && request.cf) || {};
  const next = await readExitIp({ x, key: addrKey(request.headers.get("cf-connecting-ip")), salt: src && src.epSalt, box,
    org: shortOrg(cf.asOrganization), city: cf.city || cf.region || "", now: Date.now(), memo: raw });
  if (next) await env.STATE.put(EXITIP_KEY, JSON.stringify(next));
}

// The first 1.3 tick with a list to judge: a9 picks that aren't exit nodes, and weren't
// in the last 7 days (exitWatch's rule), move to a22's list, so they stop getting Exit node words and the person
// keeps the pick. One settings write when something moves; `state.devMoved`, riding the tick's state write, so it
// runs once: a list an older app saves later stays as it is. Not on WireGuard, where a9 is "Peer went quiet" for
// any peer you pick. A list to judge waits for a device list to judge it by.
async function moveDevPicks(env, state, settings, box, now) {
  if (state.devMoved || !isPublic(env) || !alertById(env)[DEV_ROW]) return;
  const kind = cfg(env).kind;
  const a9 = settings.alerts.a9;
  const ids = a9 && Array.isArray(a9.nodes) ? a9.nodes.map(String) : [];
  if (!ids.length || wgKind(kind) || kind === "sites") { state.devMoved = now; return; }
  if (!box || !box.nodes || !Object.keys(box.nodes).length) return;
  const exits = new Set(exitWatch(box, now));
  const move = ids.filter((id) => box.nodes[id] && !exits.has(id));
  if (move.length) {
    const next = await editSettings(env, (s) => {
      const keep = (s.alerts.a9 && Array.isArray(s.alerts.a9.nodes) ? s.alerts.a9.nodes.map(String) : []).filter((id) => !move.includes(id));
      const had = s.alerts[DEV_ROW] && Array.isArray(s.alerts[DEV_ROW].nodes) ? s.alerts[DEV_ROW].nodes.map(String) : [];
      s.alerts.a9 = { ...s.alerts.a9, nodes: keep };
      s.alerts[DEV_ROW] = { ...s.alerts[DEV_ROW], nodes: [...new Set([...had, ...move])].slice(0, MAX_DEV_PICKS) };
      return s;
    }, { by: "watcher" });
    settings.alerts.a9 = next.alerts.a9;
    settings.alerts[DEV_ROW] = next.alerts[DEV_ROW];
  }
  state.devMoved = now;
}

/* ----------------------------------------------- new devices and the month */

// Alert a10: a device joined the tailnet. The box's report lists every node;
// the first tick that reads one learns the ids already there, and from then on
// an id it has not seen is new. A device removed and added again comes back
// with a new id and is new again, which is right: it registered again. Runs
// in the cron like a9, so the box's route only ever writes the report.
async function checkNewNodes(env, state, settings, box, now, paused = new Set()) {
  if (!box || !box.nodes) return;
  // Paused with the source: nothing is learned meanwhile, so
  // a device that joins while the key is rejected is still news after.
  if (isPublic(env) && paused.has("a10")) return;
  const ids = Object.keys(box.nodes);
  if (!ids.length) return;
  if (!state.knownNodes) {
    state.knownNodes = ids;
    return;
  }
  const known = new Set(state.knownNodes);
  const joined = ids.filter((id) => !known.has(id));
  if (!joined.length) return;
  state.knownNodes = [...state.knownNodes, ...joined].slice(-512);
  // Ephemeral nodes come and go by design: learned, not alerted.
  const fresh = joined.filter((id) => !box.nodes[id].eph);
  if (!fresh.length) return;
  const name = (id) => box.nodes[id].name || `node ${id}`;
  for (const t of tallies(state, now)) t.joined = [...t.joined, ...fresh.map(name)].slice(-20);
  const people = new Set(Object.values(box.nodes).map((n) => n.user).filter(Boolean)).size;
  const lines = fresh.map((id) => {
    const n = box.nodes[id];
    const where = n.net ? netLabel(n.net.org, n.net.city) : "";
    return `${name(id)}${n.user ? ` (${n.user})` : ""} joined the tailnet${where ? ` from ${where}` : ""}.`;
  });
  await fire(env, settings, "a10", {
    detail: `${lines.join("\n")}\n\nIf you didn't add ${fresh.length === 1 ? "it" : "them"}, remove ${fresh.length === 1 ? "it" : "them"} in ${conf().adminName}.`,
    subject: subject(`new device: ${joinNames(fresh.map(name))}`),
    url: sheetUrl("devices", { dev: fresh[0] }),
    tag: `a10:${fresh.join(",")}`,
    state,
    // Whose it is, only when the tailnet has more than one person (1.3.8): with one, it's always yours.
    event: { type: "node.new", nodes: fresh.map((id) => ({ id, name: name(id), isp: box.nodes[id].net ? shortOrg(box.nodes[id].net.org) : "", city: alertTown(box.nodes[id]),
      ...(people > 1 && box.nodes[id].user ? { user: String(box.nodes[id].user).slice(0, 32) } : {}) })) },
  });
}

// Alert a14 (1.0.17): a device offers to be an exit node (it advertises the
// default route) and nobody has approved it. Once per offer: an id that stops
// waiting (approved, or the offer withdrawn) and starts again is news again.
// Paused with the source, like a10. Its notification's Approve calls the app API's server writes (appapi.js).
async function checkExitPending(env, state, settings, box, paused = new Set()) {
  if (!box || !box.nodes || paused.has("a14")) return;
  const waiting = Object.keys(box.nodes).filter((id) => box.nodes[id].pend).sort(idCmp);
  const told = new Set(state.exitPend || []);
  const fresh = waiting.filter((id) => !told.has(id));
  if (JSON.stringify(state.exitPend || []) !== JSON.stringify(waiting)) state.exitPend = waiting.length ? waiting : undefined;
  if (!fresh.length) return;
  const name = (id) => box.nodes[id].name || `node ${id}`;
  await fire(env, settings, "a14", {
    detail: `${joinNames(fresh.map(name))} ${fresh.length === 1 ? "offers" : "offer"} to be an exit node, waiting for your approval.`,
    subject: subject(`exit node waiting: ${joinNames(fresh.map(name))}`),
    url: sheetUrl("devices", { dev: fresh[0] }),
    tag: `a14:${fresh.join(",")}`,
    state,
    event: { type: "node.exitpending", nodes: fresh.map((id) => ({ id, name: name(id) })) },
  });
}

// Alert a12 in public: headscale's API keys, pre-auth keys,
// users and policy, read with the stored key on the first tick of each UTC
// hour that finds the server up (its time rides in `recent`, src.accessRead,
// so the hourly read costs no write), compared with state.access, which is
// written only when it changes (sources/access.js has the rules). Paused
// with the source (hs_key_rejected, source_missing); nothing on a Tailscale
// tailnet or the demo. Paths a proxy answers 404 for are hs_access_blocked:
// marked once, never alerted, and the parts that can be read still are.
const HOUR_MS = 60 * 60 * 1000;
async function checkAccessPublic(env, state, settings, src, now, serverUp, paused, rulesSaid = false) {
  const c = cfg(env);
  if (c.kind !== "headscale" || !c.host || !serverUp || paused.has("a12")) return;
  const last = srcVol(state, "accessRead");
  if (last && Math.floor(Number(last.at) / HOUR_MS) === Math.floor(now / HOUR_MS)) return;
  const key = await hsKeyOf(env, src);
  if (!key) return;
  setSrcVol(state, "accessRead", { at: now });
  const got = await readAccess(c, key);
  if (got.rejected) return;
  // A pre-auth key pingaling made itself is news here like any other (sayKeyMade said it as it was made).
  const news = accessNews(state.access, got.parts, { now, own: (src && src.keyPrefix) || "" });
  const { next } = news;
  // a35 (1.3.7) says an edit to the access rules where it's on: learned here, never said twice.
  const lines = rulesSaid ? news.lines.filter((l) => l !== POLICY_LINE) : news.lines;
  if (got.blocked.length) next.blocked = got.blocked; else delete next.blocked;
  if (JSON.stringify(next) !== JSON.stringify(state.access || {})) state.access = next;
  markProblem(state, "hs_access_blocked", got.blocked.length > 0, now);
  if (!lines.length) return;
  await fire(env, settings, "a12", {
    detail: `${lines.join("\n")}\n\nIf that wasn't you, check headscale now.`,
    subject: subject("keys or access changed"),
    url: pageUrl(),
    tag: `a12:${now}`,
    state,
    event: { type: "access", at: now, lines },
  });
}

// A one-time key made through this watcher (Devices' Make a one-time key, People's Add a person): a12 says it at once to
// every app device, whatever the row's Send to, naming the device that asked (`by`, appapi.js keyMaker). Anyone with
// the watcher key can make one, so every device hears of it. Nothing while a12 is off.
export async function sayKeyMade(env, { user, by }) {
  const settings = await loadSettings(env);
  const a = alertSettings(env, settings, "a12");
  const chan = [...String(a.chan || "").split(",").filter((c) => c && c !== "app" && !c.startsWith("app:")), "app"].join(",");
  const now = Date.now();
  const line = `A one-time key${user ? ` for ${user}` : ""} was made by ${by}.`;
  return fire(env, { ...settings, alerts: { ...settings.alerts, a12: { ...a, chan } } }, "a12", {
    detail: `${line}\n\nIf nobody meant to, check headscale now.`,
    subject: subject("one-time key made"),
    url: pageUrl(),
    tag: `a12:key:${now}`,
    event: { type: "access", at: now, lines: [line], made: true },
  });
}

// Months are the watcher's zone's, like the daily run: "2026-10".
function monthKey(ms) {
  return localParts(ms).day.slice(0, 7);
}
function prevMonth(key) {
  const [y, m] = key.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// This month's tally, started on first use; the last two months are kept.
function tally(state, now) {
  const k = monthKey(now);
  if (!state.monthly[k]) {
    // A watcher already counting last month counts this one from local midnight on the 1st: the tally used to
    // begin when the 1st's first event was seen, which is the ~3:30 AM backup's report, so that backup was never
    // counted. A watcher's very first month still begins when it starts.
    const running = Object.keys(state.monthly).some((m) => m < k);
    const since = running ? Math.min(now, monthBounds(k).start) : now;
    state.monthly[k] = { since, backups: 0, backupFails: 0, installs: [], reboots: 0, joined: [] };
    for (const old of Object.keys(state.monthly).sort().slice(0, -2)) delete state.monthly[old];
  }
  return state.monthly[k];
}

// What changed in the box's report since the last tick, counted for the
// recap: a version that went up is an install, a backup run that finished is
// a night backed up (or not), a new boot time is a reboot. The first sight of
// each is only learned. Writes nothing while nothing changes.
function trackBox(state, box, now, list) {
  if (!box) return;
  const seen = state.seen;
  const v = box.versions || {};
  if (Object.keys(v).length) {
    if (seen.versions) {
      for (const [k, ver] of Object.entries(v)) {
        const was = seen.versions[k], a = parseVersion(ver), b = parseVersion(was || "");
        if (a && b && isNewer(a, b)) {
          const item = list.find((i) => i.key === k);
          for (const t of tallies(state, now)) t.installs = [...t.installs, `${item ? item.label || item.key : k} ${ver}`].slice(-20);
        }
      }
    }
    if (JSON.stringify(seen.versions || null) !== JSON.stringify(v)) seen.versions = { ...v };
  }
  const h = box.health || {};
  const b = h.backup;
  if (b && b.at && b.at !== seen.backupAt) {
    // Counted when it ran after this month's tally began, so a status file
    // seen for the first time still counts the night it describes.
    for (const t of tallies(state, now)) if (b.at * 1000 >= t.since) b.ok ? t.backups++ : t.backupFails++;
    seen.backupAt = b.at;
  }
  if (h.boot && h.boot !== seen.boot) {
    if (seen.boot && Math.abs(h.boot - seen.boot) > 120) for (const t of tallies(state, now)) t.reboots++;
    seen.boot = h.boot;
  }
}

// One month in a line: uptime, outages, what was installed, the backups, the
// reboots and the new devices. For month-to-date (the a11 test), `now` ends it.
// The month's outages, for both recaps: from local midnight on the 1st to the
// next 1st's, in the watcher's zone. For month-to-date, `now` ends it.
function monthOutages(state, month, now) {
  const bounds = monthBounds(month);
  return spanOutages(state, bounds.start, Math.min(bounds.end, now));
}
// Any stretch's outages (a month's, a week's, 1.3.36), from `start` to `end`.
function spanOutages(state, start, end) {
  const span = Math.max(end - start, 1);
  const inMonth = (h) => h.at > start && h.at - h.ms < end;
  const cores = (state.history || []).filter((h) => h.kind === "core" && inMonth(h));
  const admins = (state.history || []).filter((h) => h.kind === "admin" && inMonth(h));
  const downMs = cores.reduce((a, h) => a + Math.min(h.at, end) - Math.max(h.at - h.ms, start), 0);
  return { start, end, cores, admins, downMs, pct: 100 - (downMs / span) * 100 };
}

// a11 for everyone: the month's facts for its notification
// (alerts.js recapBody words them in each device's zone). Only what this
// network has: no uptime for a Tailscale tailnet (no server of the user's),
// no device line without a device list.
export function recapEvent(state, month, now) {
  const o = monthOutages(state, month, now);
  const t = (state.monthly || {})[month];
  return {
    type: "recap.month", month,
    server: !serverless(conf().kind) || nbOwnServer(conf()) || wgKind(conf().kind),
    pct: o.pct, outages: o.cores.length, downMs: o.downMs, admins: o.admins.length,
    joined: state.knownNodes ? (t ? t.joined : []) : null,
    installs: t ? t.installs : [], backups: t ? t.backups : 0, backupFails: t ? t.backupFails : 0, reboots: t ? t.reboots : 0,
  };
}

export function recapText(state, month, now) {
  const m = Number(month.slice(5));
  const { start, end, cores, admins, downMs, pct } = monthOutages(state, month, now);
  const parts = [`${pct >= 99.995 ? "100" : pct.toFixed(2)}% up`,
    cores.length ? `${cores.length} outage${cores.length === 1 ? "" : "s"} (${humanDuration(downMs)} in all)` : "no outages"];
  if (admins.length) parts.push(`${conf().adminName} down ${admins.length} time${admins.length === 1 ? "" : "s"}`);
  const t = state.monthly[month];
  if (t) {
    parts.push(t.installs.length ? `installed ${t.installs.join(", ")}` : "nothing new installed");
    // Nights the 04:30 UTC backup could have run since the tally began.
    let nights = 0;
    for (let d = Date.UTC(new Date(t.since).getUTCFullYear(), new Date(t.since).getUTCMonth(), new Date(t.since).getUTCDate(), 4, 30); d < end; d += DAY_MS) {
      if (d >= t.since) nights++;
    }
    if (nights || t.backups || t.backupFails) {
      parts.push(`backups ${t.backups} of ${Math.max(nights, t.backups + t.backupFails)}${t.backupFails ? ` (${t.backupFails} failed)` : ""}`);
    }
    if (t.reboots) parts.push(`${t.reboots} reboot${t.reboots === 1 ? "" : "s"}`);
    if (t.joined.length) parts.push(`new: ${t.joined.join(", ")}`);
  }
  const counted = t && t.since > start + DAY_MS ? ` Counted from ${MONTH[new Date(t.since).getUTCMonth()]} ${new Date(t.since).getUTCDate()}.` : "";
  return `${MONTH_LONG[m - 1]}: ${parts.join(" · ")}.${counted}`;
}

// On the first daily run of a month, the month before in one push (a11). The
// first run ever only notes where it starts, so the first recap is a month
// this watcher actually counted.
async function monthlyRecap(env, state, settings, now) {
  const last = prevMonth(monthKey(now));
  if (!state.lastRecap) { state.lastRecap = last; return; }
  if (state.lastRecap >= last) return;
  state.lastRecap = last;
  await fire(env, settings, "a11", {
    detail: recapText(state, last, now),
    subject: subject(`${MONTH_LONG[Number(last.slice(5)) - 1]} recap`),
    url: pageUrl(),
    badge: false,
    state,
    // A public watcher's goes to the app; the personal edition's
    // keeps to its own channels.
    event: isPublic(env) ? recapEvent(state, last, now) : undefined,
  });
}

/* ---------------------------------------------------- the weekly recap */

// a38, Weekly recap (1.3.36, app 1.3.7): a11's sibling, off until switched on. Weeks are Monday to Sunday in
// the watcher's zone, named by their Monday's local date ("2026-11-30"). Public watchers only.
export function weekKey(ms) {
  const day = localParts(ms).day;
  return addDays(day, -((weekdayOf(day) + 6) % 7));
}
const weekBounds = (week) => ({ start: zonedAt(week, 0), end: zonedAt(addDays(week, 7), 0) });

// The week's tally beside the month's (tally), the same fields, the last two weeks kept. Counted by the same calls
// (tallies), so it rides the same state write.
function weekTally(state, now) {
  const k = weekKey(now);
  const all = state.weekly || (state.weekly = {});
  if (!all[k]) {
    const running = Object.keys(all).some((w) => w < k);
    all[k] = { since: running ? Math.min(now, weekBounds(k).start) : now, backups: 0, backupFails: 0, installs: [], reboots: 0, joined: [] };
    for (const old of Object.keys(all).sort().slice(0, -2)) delete all[old];
  }
  return all[k];
}
const tallies = (state, now) => (conf().classic ? [tally(state, now)] : [tally(state, now), weekTally(state, now)]);

// The week's facts for a38's notification, in recapEvent's shape (alerts.js recapBody words both). For the week so far
// (Send test), `now` ends it.
export function weekRecapEvent(state, week, now) {
  const b = weekBounds(week);
  const o = spanOutages(state, b.start, Math.min(b.end, now));
  const t = (state.weekly || {})[week];
  return {
    type: "recap.week", week,
    server: !serverless(conf().kind) || nbOwnServer(conf()) || wgKind(conf().kind),
    pct: o.pct, outages: o.cores.length, downMs: o.downMs, admins: o.admins.length,
    joined: state.knownNodes ? (t ? t.joined : []) : null,
    installs: t ? t.installs : [], backups: t ? t.backups : 0, backupFails: t ? t.backupFails : 0, reboots: t ? t.reboots : 0,
  };
}

// On the first daily run of a week (Monday's), the week before in one push (a38), when its row is on. The first run
// ever only notes where it starts, whether the row is on or not, so the first recap after it's switched on is the
// next Monday's.
async function weeklyRecap(env, state, settings, now) {
  if (!isPublic(env)) return;
  const last = addDays(weekKey(now), -7);
  if (!state.lastWeekRecap) { state.lastWeekRecap = last; return; }
  if (state.lastWeekRecap >= last) return;
  state.lastWeekRecap = last;
  await fire(env, settings, "a38", { detail: "", url: pageUrl(), badge: false, state, event: weekRecapEvent(state, last, now) });
}

/* -------------------------------------------------------------- expiries */

// Three things silently run out and take the system down with them: the TLS
// certificate, the headscale API key you log in with, and the domain itself.
export const EXPIRY_WARN_DAYS = 14;

// The registration of the domain the server lives on, from RDAP:
// free, no key. rdap.org sends each name to its registry's own server; .com
// and .net are asked at Verisign directly when rdap.org fails. Read at most
// once every 20 hours, kept in state. Null when nothing answers, and the
// caller skips the day.
const DOMAIN_RECHECK_MS = 20 * 60 * 60 * 1000;

// The names to ask for a host: the last two labels, then the last three
// when the two are unknown (hs.example.co.uk: co.uk, then example.co.uk).
// None for an IP address, a *.ts.net name or a bare label.
export function rdapDomains(host) {
  let h = "";
  try { h = new URL(/^[a-z]+:\/\//i.test(host || "") ? host : `https://${host}`).hostname.toLowerCase(); } catch { return []; }
  h = h.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h || h.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h === "ts.net" || h.endsWith(".ts.net")) return [];
  const labels = h.split(".");
  if (labels.length < 2) return [];
  return labels.length > 2 ? [labels.slice(-2).join("."), labels.slice(-3).join(".")] : [labels.join(".")];
}

async function rdapExpiry(url) {
  const res = await fetch(url, {
    headers: { accept: "application/rdap+json", "user-agent": conf().ua },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  const body = await res.json();
  const ev = (Array.isArray(body && body.events) ? body.events : []).find((e) => e && e.eventAction === "expiration");
  const at = Date.parse((ev && ev.eventDate) || "");
  if (!Number.isFinite(at)) throw new Error("no expiration event");
  return at;
}

// {domain, at} or null.
// `only`: the one name to ask, when the deploy names it (RDAP_DOMAIN).
async function domainExpiry(state, now, host, only) {
  let names = only ? [String(only).toLowerCase()] : rdapDomains(host);
  if (!names.length) return null;
  // The name that answered last time is asked first.
  if (state.domainName && names.includes(state.domainName)) names = [state.domainName, ...names.filter((n) => n !== state.domainName)];
  if (state.domainNotAfter && now - (state.domainCheckedAt || 0) < DOMAIN_RECHECK_MS) return { domain: state.domainName || names[0], at: state.domainNotAfter };
  const got = await rdapLookup(names);
  if (!got) return null;
  state.domainNotAfter = got.at;
  state.domainCheckedAt = now;
  if (got.domain !== rdapDomains(host)[0]) state.domainName = got.domain; else delete state.domainName;
  return got;
}

// Each name in turn at rdap.org, with Verisign when rdap.org fails for a .com or .net: {domain, at} or null. At most
// 3 requests (the two names, or a name and Verisign). The server's own domain and each site's (sites.js domainDue).
async function rdapLookup(names) {
  const ok = (domain, at) => ({ domain, at });
  for (let i = 0; i < names.length; i++) {
    const url = `https://rdap.org/domain/${names[i]}`;
    try {
      return ok(names[i], await rdapExpiry(url));
    } catch (err) {
      console.error(`domain expiry ${url}: ${err.message || err}`);
      // Unknown there: the registrable name may be one label longer.
      if (err.status === 404) continue;
      // Verisign answers for a .com or .net name, always two labels.
      const tld = names[i].split(".").pop();
      if (i > 0 || names[i].split(".").length !== 2 || (tld !== "com" && tld !== "net")) return null;
      const vs = `https://rdap.verisign.com/${tld}/v1/domain/${names[i]}`;
      try {
        return ok(names[i], await rdapExpiry(vs));
      } catch (err2) {
        console.error(`domain expiry ${vs}: ${err2.message || err2}`);
        return null;
      }
    }
  }
  return null;
}

export function daysUntil(at, now) {
  return Math.floor((at - now) / DAY_MS);
}

// Warn once per certificate and once per key. Keying the memo on the expiry
// timestamp means a renewal re-arms the warning by itself, and nothing nags
// every morning for two weeks.
// Returns what it could not check, for the all-clear to mention.
async function checkExpiries(env, state, settings, now, paused = new Set()) {
  state.warned = state.warned || {};
  const missed = [];

  // The TLS certificate, from Certificate Transparency (the ctlog extra).
  const cs = extra(env, "ctlog");
  if (cs) await cs.checkCert(env, state, settings, now, missed);
  // In public, from the date the app read and posted (POST /api/v1/cert):
  // a7 once per certificate, 14 days out, as the ctlog extra's. One that
  // has already run out is a1's to say (the checks fail with it), and a new
  // certificate re-arms it.
  const pc = cfg(env);
  if (!cs && isPublic(env) && pc.kind === "headscale" && pc.host) {
    const at = pc.cert && Number(pc.cert.notAfter);
    const left = at ? daysUntil(at, now) : null;
    if (left !== null && at > now && left <= EXPIRY_WARN_DAYS && state.warned.tls !== at) {
      state.warned.tls = at;
      await fire(env, settings, "a7", { detail: "", url: sheetUrl("upkeep"), state, event: { type: "cert.expiring", expires: at } });
    } else if (state.warned.tls && (left === null || left > EXPIRY_WARN_DAYS)) delete state.warned.tls;
  }

  // The domain: the personal edition through a7's row with its own title
  // (classic), a public watcher through a8. 14 days left
  // means the renewal has failed. A day RDAP cannot be read is skipped
  // quietly: the registrar emails about a failed renewal anyway, and a daily
  // "couldn't check" would be noise. Only a headscale server has a host of
  // its own (the demo asks nothing).
  const c = cfg(env);
  const cl = extra(env, "classic");
  if (c.kind === "headscale" && c.host) try {
    const got = await domainExpiry(state, now, c.host, env.RDAP_DOMAIN);
    const at = got && got.at;
    const left = at ? daysUntil(at, now) : null;
    if (left !== null && left <= EXPIRY_WARN_DAYS && state.warned.domain !== at) {
      state.warned.domain = at;
      if (cl) {
        const when = left <= 0 ? "today" : `in ${left} day${left === 1 ? "" : "s"}`;
        await fire(env, settings, "a7", { ...cl.domainWords(got.domain, at, when), url: pageUrl(), tag: "a7:domain", state });
      } else if (!paused.has("a8")) {
        await fire(env, settings, "a8", { detail: "", url: sheetUrl("upkeep"), state, event: { type: "domain.expiring", domain: got.domain, expires: at } });
      }
    } else if (left !== null && left > EXPIRY_WARN_DAYS && state.warned.domain) {
      delete state.warned.domain;
    }
  } catch (err) {
    console.error(`domain expiry: ${err.message || err}`);
  }

  // The signed-in keys' expiry (hslogin), a8.
  const hl = extra(env, "hslogin");
  if (hl) await hl.checkKeys(env, state, settings, now, missed);
  return missed;
}

/* ---------------------------------------------------------- release scan */

export function parseVersion(tag) {
  const m = String(tag).replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewer(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

// The newest stable release above `known`, or null. With `available`, the
// newest one that passes it: a newer tag that isn't installable yet must not
// hide an older one that is. With `tagPrefix`, only tags that carry it count,
// and each is read as v1.2.3 from here on. `onFeed` (1.3.7) gets the feed as read, for its security fixes.
async function latestStable(repo, stableOnly, known, available, tagPrefix = "", onFeed = null) {
  // Atom feed instead of the API: no rate limit, no token.
  const res = await fetch(`https://github.com/${repo}/releases.atom`, {
    headers: { "user-agent": conf().ua },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`releases.atom HTTP ${res.status}`);
  const xml = await res.text();
  if (onFeed) onFeed(xml);

  const found = new Map();
  for (const m of xml.matchAll(/\/releases\/tag\/([^"]+)"/g)) {
    let tag = decodeURIComponent(m[1]);
    if (tagPrefix) {
      if (!tag.startsWith(tagPrefix)) continue;
      tag = "v" + tag.slice(tagPrefix.length);
    }
    // Stable releases only: exactly x.y.z after the v. Anything after the third number is a test build
    // (-rc1, -beta.2, -pre, NetBird's -canary.pr-7098.1, +build) and never counts.
    if (!/^v?\d+\.\d+\.\d+$/.test(tag)) continue;
    const v = parseVersion(tag);
    if (!v) continue;
    if (stableOnly && !stableOnly(v)) continue; // e.g. Tailscale odd minors are unstable
    if (isNewer(v, known)) found.set(tag, { v, tag });
  }
  const newest = [...found.values()].sort((a, b) => (isNewer(a.v, b.v) ? -1 : 1));
  const withNotes = (r) => (r ? { ...r, notes: releaseNotes(xml, r.tag, tagPrefix) } : null);
  if (!available) return withNotes(newest[0] || null);
  for (const r of newest) if (await available(r.tag)) return withNotes(r);
  return null;
}

// What's new in a release, for Upkeep: up to three list items
// from its feed entry's notes, each cut to 90 characters, as plain text.
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
const unescapeHtml = (t) => t.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, e) => ENTITY[e]);
// A list item that isn't a change in words (on Upkeep once: "bfc57bf CHANGELOG: add 0.29.8 capability
// version fix" and "docker/cli, 29.10.1 milestone"): a commit line, a milestone or changelog link, a version bump, a
// merge. Upkeep shows the real changes, or none. Kept: a note that names a part first
// ("IPv4/IPv6: fix…", "hscontrol/db: fix…"), a bump to something else ("Bump to Go 1.25.4…"), and a first word that
// only looks like a hash ("Defaced…", "1234567 nodes…"): a commit's hash has both a digit and a letter a-f.
export function releaseNoise(t) {
  return /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/i.test(t) // a commit hash first: the changelog's commit list
    || /\bmilestones?\b/i.test(t)
    || /\b(full )?changelog\b/i.test(t)
    || /^(merge (pull request|branch)|bump version|release v?\d)/i.test(t);
}

export function releaseNotes(xml, tag, tagPrefix = "") {
  const want = tagPrefix ? tagPrefix + tag.replace(/^v/, "") : tag;
  for (const entry of String(xml).split("<entry>").slice(1)) {
    if (!entry.includes(`/releases/tag/${want}"`)) continue;
    const m = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/);
    if (!m) return [];
    const html = unescapeHtml(m[1]);
    return [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)]
      .map((x) => unescapeHtml(x[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim())
      .filter((t) => t && !releaseNoise(t)).slice(0, 3)
      .map(shortNote);
  }
  return [];
}

// A release note for a card line, 90 characters at most (Caddy's note once read "a directory with
// a tra…"): its first sentence when that fits, else cut at a word.
export function shortNote(t) {
  if (t.length <= 90) return t;
  const first = t.slice(0, 91).match(/^(.{30,}?[.!?])\s/);
  if (first) return first[1];
  const cut = t.slice(0, 89), sp = cut.lastIndexOf(" ");
  return `${(sp >= 50 ? cut.slice(0, sp) : cut).replace(/[\s,;:(\-–—]+$/, "")}…`;
}

// The Security-fix flag (1.3.7, the API's `security`): an update to headscale, Headplane or Tailscale that fixes a
// security problem, from public notes only. A release counts when its notes say so in so many words (checked against
// headscale's and Headplane's real notes, 2026-12-05): a heading that starts with "Security" (headscale 0.29.6 and
// 0.29.7's "Security", 0.26.1's "Security fix", Headplane 0.6.3's "Security Hotfix"), "this is a security release" or
// "contains an important security update", or an advisory's own id (CVE-…, GHSA-…, Tailscale's TS-…). Never counted:
// the word anywhere else ("Pre-authentication key security improvements", "Tailscale's security model", "a
// security-sensitive choice", "add security headers middleware", "from the 0.6.3 security hotfix") and a vague "fix
// vulnerabilities" in a dependency bump: a flag that cries wolf gets ignored.
export const SEC_PKGS = ["headscale", "headplane", "tailscale"];
const SEC_ID = /\b(CVE-\d{4}-\d{4,7}|GHSA(?:-[2-9a-z]{4}){3}|TS-\d{4}-\d{3})\b/g;
const SEC_HEAD = /^(?:important |critical )?security\b(?![- ](?:policy|model|docs?|documentation|headers?|considerations|guide|sensitive|improvements?)\b)/i;
const SEC_SAYS = /\b(?:is|contains|includes)\s+(?:a|an)\s+(?:important\s+|critical\s+|urgent\s+)?security\s+(?:release|update|fix|hotfix|patch)\b/i;
const plainText = (html) => unescapeHtml(String(html || "").replace(/&#0*39;/g, "'").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
// One release's notes (its feed entry's HTML): {ids} (up to three, maybe none) when it fixes a security problem, else null.
export function securityOf(html) {
  const h = String(html || "");
  const text = plainText(h);
  const ids = [...new Set([...text.matchAll(SEC_ID)].map((m) => m[1]))].slice(0, 3);
  const head = [...h.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi)].some((m) => SEC_HEAD.test(plainText(m[1])));
  return ids.length || head || SEC_SAYS.test(text) ? { ids } : null;
}
// The stable releases in a GitHub releases feed whose notes fix a security problem: [{v: "0.29.7", ids}].
export function securityReleases(xml, tagPrefix = "") {
  const out = [];
  for (const entry of String(xml || "").split("<entry>").slice(1)) {
    const t = entry.match(/\/releases\/tag\/([^"]+)"/);
    if (!t) continue;
    let tag = decodeURIComponent(t[1]);
    if (tagPrefix) {
      if (!tag.startsWith(tagPrefix)) continue;
      tag = "v" + tag.slice(tagPrefix.length);
    }
    if (!/^v?\d+\.\d+\.\d+$/.test(tag)) continue;
    const m = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/);
    const sec = m ? securityOf(unescapeHtml(m[1])) : null;
    if (sec) out.push({ v: tag.replace(/^v/, ""), ids: sec.ids });
  }
  return out;
}
// Tailscale's own security bulletins (its GitHub notes only link its changelog): each bulletin's "fixed in Tailscale
// version 1.104.4" (or "upgrade … to Tailscale version …"), as [{v, ids: ["TS-2026-017"]}]. Skipped: a bulletin about
// something a server's Tailscale isn't (the Kubernetes operator, libtailscale, tsrecorder) or only about Apple, Windows
// or Android clients; one with no version to upgrade to (a control-plane fix).
export const TS_BULLETINS = "https://tailscale.com/security-bulletins/index.xml";
export function tailscaleFixes(xml) {
  const out = [];
  for (const item of String(xml || "").split("<item>").slice(1)) {
    const id = (item.match(/<title>\s*(TS-\d{4}-\d{3})\s*<\/title>/) || [])[1];
    const d = item.match(/<description>([\s\S]*?)<\/description>/);
    if (!id || !d) continue;
    const text = plainText(unescapeHtml(d[1].replace(/&#0*39;/g, "'")));
    if (/kubernetes operator|libtailscale|tsrecorder/i.test(text.slice(0, 300))) continue;
    if (/\b(?:macOS|iOS|iPadOS|tvOS|Windows|Android)\b/.test(text) && !/\bLinux\b/.test(text)) continue;
    const m = text.match(/\b(?:fixed in|(?:upgrade|update) (?:[\w-]+ ){0,6}?to) Tailscale (?:client )?(?:version )?v?(\d+\.\d+\.\d+)/i);
    if (m) out.push({ v: m[1], ids: [id] });
  }
  return out;
}
// Kept per package in state.src.sec (public watchers): what a feed said, laid over what it said before, newest 8.
export function keepSecurity(src, pkg, found) {
  const was = src && src.sec && Array.isArray(src.sec[pkg]) ? src.sec[pkg] : [];
  const by = new Map(was.filter((r) => r && parseVersion(r.v)).map((r) => [r.v, r]));
  for (const r of found) {
    const ids = [...new Set([...((by.get(r.v) || {}).ids || []), ...(r.ids || [])])].slice(0, 3);
    by.set(r.v, { v: r.v, ids });
  }
  const list = [...by.values()].sort((a, b) => (isNewer(parseVersion(a.v), parseVersion(b.v)) ? -1 : 1)).slice(0, 8);
  return { ...((src && src.sec) || {}), [pkg]: list };
}
// Whether going from `installed` to `latest` crosses a release that fixes a security problem: {ids} or null.
export function securityBetween(list, installed, latest) {
  const lo = parseVersion(String(installed || "")), hi = parseVersion(String(latest || ""));
  if (!lo || !hi || !Array.isArray(list)) return null;
  const hits = list.filter((r) => {
    const v = r && parseVersion(String(r.v));
    return v && isNewer(v, lo) && !isNewer(v, hi);
  });
  return hits.length ? { ids: [...new Set(hits.flatMap((r) => r.ids || []))].slice(0, 3) } : null;
}

// Works on the tick's own state and settings (see runUptime). The day is
// marked before the work and saved however the work ends: a run that throws
// halfway must not rerun every 5 minutes, announcing the same release each
// time. Whatever could not be checked is named in the all-clear instead of
// only in the logs, so a blocked release feed or Cert Spotter shows on day one.
async function runDaily(env, state, settings, box, paused = new Set()) {
  state.lastDailyDay = localParts(Date.now()).day;
  const missed = [];
  try {
    const list = watched(env, box);
    // The installed headscale without the helper: /version,
    // read first so the release scan compares against it. The helper's
    // version wins while it is fresh.
    if (isPublic(env) && cfg(env).kind === "headscale" && cfg(env).host) {
      const v = await hsVersion(cfg(env));
      if (v) {
        state.src = { ...(state.src || {}), hsVersion: v };
        const helperSays = box && box.helperAt && Date.now() - box.helperAt < BOX_STALE_MS && box.versions && box.versions.headscale;
        if (!helperSays) box = { ...(box || { at: 0, nodes: {} }), versions: { ...((box && box.versions) || {}), headscale: v } };
      }
    }
    // The demo asks nothing outside: its versions are made up.
    for (const item of cfg(env).kind === "demo" ? [] : list) {
      try {
        // Above whichever is newer, the last release announced or what the
        // box runs: an upgrade past an announcement must not re-announce it.
        const installed = installedVersion(item, box);
        const announced = parseVersion(state.versions[item.key] || item.baseline || installed);
        const known = isNewer(parseVersion(installed), announced) ? parseVersion(installed) : announced;
        // The Security-fix flag (1.3.7): the same feed's releases that fix a security problem, and for Tailscale (whose
        // notes only link its changelog) its own bulletins, read only while its row has an update to flag.
        const secOn = isPublic(env) && SEC_PKGS.includes(item.key);
        const keepSec = (found) => { const src = state.src || (state.src = {}); src.sec = keepSecurity(src, item.key, found); };
        const latest = await latestStable(item.repo, item.stableOnly, known, item.available, item.tagPrefix,
          secOn && item.key !== "tailscale" ? (xml) => keepSec(securityReleases(xml, item.tagPrefix)) : null);
        const pending = parseVersion(state.versions[item.key] || "") && parseVersion(installed)
          && isNewer(parseVersion(state.versions[item.key]), parseVersion(installed));
        if (secOn && item.key === "tailscale" && (latest || pending)) {
          try {
            const res = await fetch(TS_BULLETINS, { headers: { "user-agent": conf().ua }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
            if (res.ok) keepSec(tailscaleFixes(await res.text()));
          } catch (err) {
            console.error(`tailscale bulletins: ${err.message || err}`);
          }
        }
        if (!latest) continue;
        const sec = secOn ? securityBetween((state.src && state.src.sec && state.src.sec[item.key]) || [], installed, latest.tag) : null;

        // Most releases go on from Upkeep in one tap (installable), and the
        // tap opens Upkeep at this package, its release notes one tap on. A
        // bigger one is still installed by hand, and its by-hand note says how.
        const oneTap = installable(item, installed, latest.tag);
        const lines = [
          `${item.key} ${latest.tag} is out (you run ${installed}).`,
          oneTap ? "" : item.note || "",
          oneTap ? "Install it from Upkeep." : item.around ? "Update it the way you installed it: Upkeep shows how."
            : "Upgrade by hand — unattended-upgrades skips this package.",
        ].filter(Boolean);
        await fire(env, settings, "a5", {
          detail: lines.join("\n\n"),
          url: sheetUrl("upkeep", { pkg: item.key }),
          subject: subject(`${item.key} ${latest.tag} released`),
          state,
          event: { type: "release", pkg: item.key, new: latest.tag.replace(/^v/, ""), old: installed, ...(sec ? { security: true } : {}),
            // NetBird's own server (1.3.27): the machine it runs on, for its words (alerts.js).
            ...(item.key === "netbird" ? { host: boxConf(cfg(env), box).name, server: true } : {}) },
        });
        state.versions[item.key] = latest.tag.replace(/^v/, "");
        // What's new, for Upkeep, kept with the announcement.
        if (isPublic(env) && latest.notes) (state.src || (state.src = {})).notes = { ...((state.src && state.src.notes) || {}), [item.key]: latest.notes };
      } catch (err) {
        console.error(`release check ${item.repo}: ${err.message || err}`);
        missed.push(`${item.label || item.key} releases (${err.message || err})`);
      }
    }

    missed.push(...(await checkExpiries(env, state, settings, Date.now(), paused)));
    if (isPublic(env)) {
      try {
        await dailyPublic(env, cfg(env), state, settings, box, Date.now(), missed, paused);
      } catch (err) {
        console.error(`daily (source): ${err.stack || err.message || err}`);
      }
    }

    // Last month's recap, on the 1st. Its own try: a fault here must not cost
    // the all-clear below.
    try {
      await monthlyRecap(env, state, settings, Date.now());
    } catch (err) {
      console.error(`monthly recap: ${err.stack || err.message || err}`);
    }
    // Last week's recap (a38, 1.3.36), on Mondays, in its own try too.
    try {
      await weeklyRecap(env, state, settings, Date.now());
    } catch (err) {
      console.error(`weekly recap: ${err.stack || err.message || err}`);
    }

    // Heartbeat: proves the whole chain (cron -> checks -> alert -> phone)
    // still works. Without it, a broken watcher is indistinguishable from
    // all-clear. A day with problems is a different alert wearing the same
    // row, so it overrides the title rather than the id, and goes wherever the
    // all-clear goes.
    const results = await probeAll(env);
    const bad = results.filter((r) => !r.ok);
    const versions = list.map((i) => `${i.key} ${installedVersion(i, box)}`).join(" · ");
    // The box's own trouble (a full disk, a failed service, a backup that did
    // not happen) makes it a day with issues; a reboot that is waiting is
    // only mentioned.
    const bx = extra(env, "box");
    const hm = bx ? bx.healthModel(box) : null;
    const boxIssues = hm && !hm.stale ? hm.issues : [];
    // A device whose push subscription its push service called gone since the
    // last all-clear (notePush), named once. Web push reaching no one at all
    // shows on the Alerts tile instead: this all-clear may be a push itself.
    const gone = state.pushGone.slice();
    const notes = [
      extra(env, "bark") ? extra(env, "bark").dndGap(env, settings, await extra(env, "bark").loadBark(env)) : "",
      boxIssues.length ? `Box: ${boxIssues.join(", ")}.` : "",
      hm && !hm.stale && hm.reboot ? `The box wants a reboot for ${hm.rebootFor}.` : "",
      missed.length ? `Couldn't check: ${missed.join("; ")}.` : "",
      gone.length ? `Push dropped ${joinNames(gone)}: ${gone.length === 1 ? "its push service said the subscription was" : "their push services said the subscriptions were"} gone.` : "",
    ].filter(Boolean);
    const issues = bad.length || boxIssues.length;
    // The public day's words: the open problems,
    // one per line, or everything up with the devices online.
    const all = Object.values((box && box.nodes) || {});
    // The server's own trouble, from its helper (vitals.js): a disk filling
    // up, services down; a reboot waiting is a note, said on a good day too.
    // On Tailscale or NetBird the helper's own machine's name, not the network's (1.3.7).
    const serverDay = isPublic(env) ? serverDayLines(serverVitals(env, box, Date.now()), boxConf(cfg(env), box)) : { problems: [], notes: [] };
    const dayProblems = isPublic(env) ? [
      ...(bad.length ? [`${failingText(bad.map((r) => r.key))} not answering.`] : []),
      ...serverDay.problems,
      ...offlineExits(env, settings, state, box, Date.now()).map((n) => `${n.name} offline ${durText(Date.now() - n.since)}.`),
      ...problemLines(state),
      // Check-in links late or failed: not all clear.
      ...beatDayLines(state, cfg(env).kind === "demo" ? DEMO_LINKS : cfg(env).checkins || [], Date.now(), cfg(env)),
      // Sites & servers down or slow.
      ...siteDayLines(state, cfg(env).kind === "demo" ? DEMO_SITES : cfg(env).sites || [], Date.now(), cfg(env)),
      ...(missed.length ? [`Couldn't check: ${missed.join("; ")}.`] : []),
    ] : [];
    // Maintenance: no daily that day (what's still down is said when it ends).
    const sent = maintNow(cfg(env)) ? { ok: true, detail: "maintenance" } : await fire(env, settings, "a6", {
      event: { type: "daily", online: all.filter((n) => n.online).length, total: all.length, problems: dayProblems, ...(serverDay.notes.length ? { notes: serverDay.notes } : {}) },
      ...(issues && extra(env, "classic") ? { title: extra(env, "classic").ISSUES_TITLE } : {}),
      detail: [
        bad.length ? `Failing: ${bad.map((r) => `${r.label} (${r.detail})`).join(", ")}` : "All checks passing.",
        versions,
        ...notes,
        "Tap to re-check.",
      ].join("\n"),
      barkUrl: checkUrl(env),
      subject: issues ? subject("alive, with issues") : subject("all clear"),
      // The icon badge counts what wants you; a morning all-clear does not.
      badge: !!issues,
      state,
    });
    // Named, so forgotten; one this very send found waits for tomorrow's.
    if (sent.detail !== "muted") state.pushGone = state.pushGone.filter((g) => !gone.includes(g));
    // The app devices' renewal nudges and "Alerts paused" notices.
    try {
      await dailyNudges(env);
    } catch (err) {
      console.error(`app nudges: ${err.message || err}`);
    }
  } finally {
    await saveState(env, state, true);
  }
}

// The public daily run's own part: the
// server's running version, the stored key's expiry, device keys about to
// expire (a8), and a Tailscale tailnet's updates (a5, grouped, once per
// version). The demo asks nothing. The map's center is the phone's to find
// since 1.0.7 (PUT /api/v1/server).
async function dailyPublic(env, c, state, settings, box, now, missed, paused) {
  if (c.kind === "demo") return;
  // The open VPN list, once a week (vpnlist.js, 1.3.16). Not named in the all-clear when it fails: the list kept, or
  // the one this watcher was built with, still answers, and the next morning tries again.
  try {
    await refreshVPNList(env, state, now);
  } catch (err) {
    console.error(`VPN list: ${err.message || err}`);
  }
  // A newer server helper rides in this watcher (it came with an app update):
  // say so once per helper release (a5, 1.0.13), as headscale's releases are
  // said, unless the helper takes it by itself (a signed helper
  // here, and one there that says it updates itself). One whose try didn't
  // take stops saying so, and then this says it. A silent helper's row says
  // that instead.
  const h = helperRowOf(env, box, now);
  const told = state.versions.helper && parseVersion(state.versions.helper);
  if (h && h.update && !h.self && !(told && !isNewer(parseVersion(h.latest), told)) && !paused.has("a5")) {
    await fire(env, settings, "a5", { detail: h.what, url: sheetUrl("upkeep", { pkg: "helper" }), subject: subject(`pingaling helper ${h.latest} is ready`), state,
      event: { type: "release", pkg: "helper", new: h.latest, old: h.version, host: boxConf(c, box).name } });
    state.versions.helper = h.latest;
  }
  const src = await loadSource(env);
  if (c.kind === "headscale" && c.host) {
    const key = await hsKeyOf(env, src);
    if (key && src && src.keyPrefix) {
      try {
        const at = await hsKeyExpiry(c, key, src.keyPrefix);
        if (at) {
          // With the key's prefix: a key replaced since is read again on the next tick (upkeepSoon).
          state.src = { ...(state.src || {}), hsKey: { at, p: src.keyPrefix } };
          if (at - now <= KEY_WARN_MS && state.warned.apikey !== at) {
            state.warned.apikey = at;
            await fire(env, settings, "a8", { detail: "", url: sheetUrl("upkeep"), state, event: { type: "key.expiring", api: true, expires: at } });
          } else if (at - now > KEY_WARN_MS && state.warned.apikey) delete state.warned.apikey;
        }
      } catch (err) {
        if (err.status === 401 || err.status === 403) markProblem(state, "hs_key_rejected", true, now);
        else missed.push(`the headscale key's expiry (${err.message || err})`);
      }
    }
  }
  // Device keys within 14 days of expiring, once per key per expiry date;
  // devices with key expiry turned off have none.
  if (!paused.has("a8")) {
    for (const [id, n] of Object.entries((box && box.nodes) || {})) {
      const memo = `key:${id}`;
      if (n.expires && n.expires > now && n.expires - now <= KEY_WARN_MS && state.warned[memo] !== n.expires) {
        state.warned[memo] = n.expires;
        await fire(env, settings, "a8", { detail: "", url: sheetUrl("devices", { dev: id }), state, event: { type: "key.expiring", id, name: n.name || id, expires: n.expires } });
      } else if (state.warned[memo] && (!n.expires || n.expires - now > KEY_WARN_MS)) delete state.warned[memo];
    }
  }
  // A Tailscale tailnet's updates: the devices that report one, in one alert,
  // once per release.
  if (c.kind === "tailscale" && !paused.has("a5")) {
    const ups = Object.entries((box && box.nodes) || {}).filter(([, n]) => n.update);
    if (ups.length) {
      try {
        const latest = await latestStable("tailscale/tailscale", (v) => v[1] % 2 === 0, [0, 0, 0]);
        const ver = latest && latest.tag.replace(/^v/, "");
        const told = state.src && state.src.tsTold && state.src.tsTold.version === ver ? state.src.tsTold.ids : [];
        const fresh = ver ? ups.filter(([id]) => !told.includes(id)) : [];
        if (fresh.length) {
          await fire(env, settings, "a5", { detail: "", url: sheetUrl("upkeep", { pkg: "tailscale" }), state,
            event: { type: "release", pkg: "tailscale", new: ver, devices: fresh.map(([id, n]) => ({ id, name: n.name || id, old: n.client || "" })) } });
          state.src = { ...(state.src || {}), tsTold: { version: ver, ids: [...told, ...fresh.map(([id]) => id)].slice(-256) } };
        }
      } catch (err) {
        missed.push(`Tailscale releases (${err.message || err})`);
      }
    }
  }
  // A NetBird network's updates: NetBird's API says
  // no "update available", so the newest stable NetBird release is read here
  // each morning (state.src.nbLatest, written when it changes; the tick marks
  // each peer behind it), then one alert for the peers behind it, once per
  // release, as on a tailnet.
  if (c.kind === "netbird") {
    let ver = null;
    try {
      ver = await nbLatestRelease();
      if (ver && !(state.src && state.src.nbLatest === ver)) state.src = { ...(state.src || {}), nbLatest: ver };
    } catch (err) {
      missed.push(`NetBird releases (${err.message || err})`);
    }
    const latest = parseVersion(ver || "");
    const behind = (n) => { const v = n.client && parseVersion(n.client); return !!(latest && v && isNewer(latest, v)); };
    const ups = Object.entries((box && box.nodes) || {}).filter(([, n]) => behind(n));
    if (ups.length && !paused.has("a5")) {
      const told = state.src && state.src.nbTold && state.src.nbTold.version === ver ? state.src.nbTold.ids : [];
      const fresh = ups.filter(([id]) => !told.includes(id));
      if (fresh.length) {
        await fire(env, settings, "a5", { detail: "", url: sheetUrl("upkeep", { pkg: "netbird" }), state,
          event: { type: "release", pkg: "netbird", new: ver, devices: fresh.map(([id, n]) => ({ id, name: n.name || id, old: n.client || "" })) } });
        state.src = { ...(state.src || {}), nbTold: { version: ver, ids: [...told, ...fresh.map(([id]) => id)].slice(-256) } };
      }
    }
  }
  // a31 (1.3.31, serverwatch.js checkDns): the server's own name, looked up once a day over DNS over HTTPS, only while
  // the row is on (otherwise the cron asks no DNS service). Its answers are kept as digests with the endpoint
  // salt (the source's, made on first need), so a new one can be compared with the devices' own addresses. A day it
  // doesn't answer is skipped quietly, as RDAP's.
  try {
    const host = dnsHostOf(c);
    const on = !!alertById(env)[DNS_ROW] && !!host && alertSettings(env, settings, DNS_ROW).on;
    let salt = null;
    await checkDns({ state, box, now, on, host,
      lookup: (h) => dnsAddrs(h, { timeout: PROBE_TIMEOUT_MS, ua: conf().ua }),
      digest: async (a) => digest16(salt || (salt = await epSaltOf(env, src)), a),
      send: (event) => fire(env, settings, DNS_ROW, { detail: "", url: sheetUrl("upkeep"), badge: false, state, event }) });
  } catch (err) {
    console.error(`DNS changed: ${err.message || err}`);
  }
}

// NetBird's newest stable client ("0.60.2"), from its releases feed, or null.
async function nbLatestRelease() {
  const r = await latestStable("netbirdio/netbird", null, [0, 0, 0]);
  return r ? r.tag.replace(/^v/, "") : null;
}

// Upkeep on a fresh install doesn't wait for the daily run either (else
// the headscale row showed the built-in 0.29.4 for a server on 0.29.5 until
// the next morning, and the tile had no key clock). A
// public headscale watcher that has no running version yet (/version), or
// no expiry for the API key it holds now (state.src.hsKey, for that key's
// prefix; a 1.0.5 record has none, so it is read once), reads them on its
// next tick while the server answers; a read that kept nothing is tried
// again an hour later. While an update waits, /version is read hourly too,
// so one put in by hand shows within the hour, not the next morning. When
// it was tried rides in `recent` (src.upkeep), so the tries cost no KV
// write; the state is written once, when an answer comes. At most two
// fetches (pub-9). The daily run reads both again every morning, and a8
// stays the daily run's.
const UPKEEP_RETRY_MS = 60 * 60 * 1000;
async function upkeepSoon(env, state, src, now, serverUp) {
  const c = cfg(env);
  // A NetBird network: the newest NetBird client, for each
  // peer's `update`, on the first tick rather than the next morning; a try
  // that kept nothing is tried again an hour later (the same `upkeep` stamp).
  if (c.kind === "netbird") {
    const t = srcVol(state, "upkeep");
    if (state.src && state.src.nbLatest) { if (t) setSrcVol(state, "upkeep", null); return; }
    if (t && now - t.at < UPKEEP_RETRY_MS) return;
    setSrcVol(state, "upkeep", { at: now, host: c.nbApi });
    const ver = await nbLatestRelease();
    if (ver) { state.src = { ...(state.src || {}), nbLatest: ver }; setSrcVol(state, "upkeep", null); }
    return;
  }
  const key = c.kind === "headscale" && c.host ? await hsKeyOf(env, src) : null;
  const wants = () => {
    const s = state.src || {};
    const latest = parseVersion((state.versions && state.versions.headscale) || ""), running = s.hsVersion && parseVersion(s.hsVersion);
    return [c.kind === "headscale" && !!c.host && (!running || (!!latest && isNewer(latest, running))),
      !!(key && src.keyPrefix) && !(s.hsKey && s.hsKey.p === src.keyPrefix)];
  };
  const [wantVer, wantKey] = wants();
  const t = srcVol(state, "upkeep");
  if (!wantVer && !wantKey) {
    if (t) setSrcVol(state, "upkeep", null);
    return;
  }
  if (!serverUp || (t && t.host === c.host && now - t.at < UPKEEP_RETRY_MS)) return;
  setSrcVol(state, "upkeep", { at: now, host: c.host });
  try {
    await upkeepReads(c, state, key, src, wantVer, wantKey);
  } finally {
    // Both kept: the try's stamp goes at once, so a key replaced on the
    // next tick is read on that tick.
    if (!wants().some(Boolean)) setSrcVol(state, "upkeep", null);
  }
}
async function upkeepReads(c, state, key, src, wantVer, wantKey) {
  if (wantVer) {
    const v = await hsVersion(c);
    if (v) state.src = { ...(state.src || {}), hsVersion: v };
  }
  if (wantKey) {
    try {
      // A key that never expires (or isn't listed) is an answer too: no clock.
      const at = await hsKeyExpiry(c, key, src.keyPrefix);
      state.src = { ...(state.src || {}), hsKey: { at: at || null, p: src.keyPrefix } };
    } catch (err) {
      // A rejected key is the device read's problem to raise (sourceView).
      console.error(`API key expiry: ${err.message || err}`);
    }
  }
}

/* ----------------------------------------------------------------- state */

const EMPTY_STATE = {
  // barkPending: the Bark phones a1 has not reached yet, while barkRetry lasts.
  core: { down: false, failStreak: 0, failedAt: null, since: null, lastNotified: null, barkRetry: 0, barkPending: [] },
  admin: { down: false, failStreak: 0, since: null },
  versions: {},
  history: [],
  warned: {},
  certNotAfter: null,
  // When Cert Spotter last answered. The countdown above is only as fresh as
  // this; the dashboard says so when it is days old.
  certCheckedAt: null,
  // Local date (the watcher's zone) the daily run last fired on. A date, not a timestamp:
  // it is what makes the fall-back hour fire once instead of twice.
  lastDailyDay: null,
  // Picked nodes the a9 offline alert has fired for: {nodeId: offlineSince}.
  // Here, not in `boxnodes`, because only the cron writes state and only the
  // box's route writes boxnodes — two writers of one KV document lose updates.
  nodeAlerts: {},
  // Picked exit nodes a9 has said are online but not carrying internet:
  // {nodeId: noExitSince}.
  routeAlerts: {},
  // Every node id the box has reported, for the new-device alert (a10). Null
  // until the first tick that sees a report, which learns them quietly.
  knownNodes: null,
  // The month's tally for the recap on the 1st (a11), by local month,
  // the last two kept: {"2026-10": {since, backups, backupFails, installs,
  // reboots, joined}}. `seen` is what the cron last saw in the box's report,
  // which is how it notices an install, a backup or a reboot.
  monthly: {},
  seen: {},
  // The last month a recap went out for ("2026-09").
  lastRecap: null,
  // Web push that reached no device (notePush): {since, at, why}, from the
  // first alert whose push reached nobody to the next one that reaches a
  // device. The Alerts tile goes amber on it.
  pushLost: null,
  // Devices whose subscription their push service called gone, for the next
  // all-clear to name once: "iPhone · Safari (added Sep 18)".
  pushGone: [],
  // What a12 has seen of the box's keys, users, policy and SSH sign-ins (see
  // checkAccess). Null until the first report that has them.
  access: null,
  // What a13 has seen of the server's peer relay (see checkRelay). Null until
  // the first report that has it.
  relay: null,
  // The domain's registration expiry from RDAP, and when it was read.
  domainNotAfter: null,
  domainCheckedAt: null,
};

// The public state's volatile part: what moves on ticks
// nobody sees change, the failing streak and its times, a2's cadence, the
// admin check's streak, the widget memo (appSurf), and the source's read
// stamp (src.read, rule 7; src.geoWait and src.center are 1.0.6's, kept
// in the list so a value it left is cleared: nothing looks a place up now),
// when a12 last read headscale's keys and users (src.accessRead),
// and when the admin page began failing (admin.firstFailAt, a4's words). It rides in
// `recent`, which the cron writes every tick anyway, as `recent.vol`;
// `state` is then written only on a transition (a1, the recovery, an event,
// a device memo), when a streak a write caught ends (heldStreak), and by
// the daily run, and keeps the volatile values of its last write.
const VOLATILE_CORE = ["failStreak", "failedAt", "firstFailAt", "lastGood", "lastFailing", "lastNotified", "where"];
const VOLATILE_SRC = ["read", "geoWait", "center", "accessRead", "upkeep"];
const srcVol = (state, k) => (state.src && state.src[k]) || null;
function setSrcVol(state, k, v) {
  if (v) { state.src = { ...(state.src || {}), [k]: v }; return; }
  if (!state.src || !(k in state.src)) return;
  const { [k]: gone, ...rest } = state.src;
  if (Object.keys(rest).length) state.src = rest; else delete state.src;
}
function volatileOf(state, at) {
  const core = {};
  for (const k of VOLATILE_CORE) if (state.core[k] !== undefined) core[k] = state.core[k];
  const v = { at, core, admin: { failStreak: state.admin.failStreak, ...(state.admin.firstFailAt ? { firstFailAt: state.admin.firstFailAt } : {}) } };
  if (state.appSurf !== undefined) v.appSurf = state.appSurf;
  const src = {};
  for (const k of VOLATILE_SRC) if (srcVol(state, k)) src[k] = state.src[k];
  if (Object.keys(src).length) v.src = src;
  // a23's count of relayed checks (1.3.2, checkRelayed): moves on ticks nobody sees change, so it's volatile too.
  if (relayMemo(state.relayRun)) v.relayRun = state.relayRun;
  // a24's returns seen and a26's count of lossy checks (1.3.4): the same.
  if (relayMemo(state.flakyRun)) v.flakyRun = state.flakyRun;
  if (relayMemo(state.lossRun)) v.lossRun = state.lossRun;
  // a27's and a28's places (1.3.25, checkHome): who is where, which moves on ticks nobody sees change.
  if (relayMemo(state.homeRun)) v.homeRun = state.homeRun;
  // a32's count of hot readings in a row (1.3.31, serverwatch.js checkHot): the same.
  if (relayMemo(state.hotRun)) v.hotRun = state.hotRun;
  // a34's count of ticks the helper said Headplane isn't up (1.3.7, servertools.js checkHeadplane): the same.
  if (relayMemo(state.hpRun)) v.hpRun = state.hpRun;
  // a37's exit nodes' readings, runs and spells (1.3.7, exitslow.js checkExitSlow): the same.
  if (relayMemo(state.slowRun)) v.slowRun = state.slowRun;
  // a39's gadgets said offline (1.3.36, gadgets.js checkGadgets): its alert then costs no write of its own.
  if (relayMemo(state.gadRun)) v.gadRun = state.gadRun;
  // 1.3.39: when each device last got a push from a23, a26 or a37 (sayConnTrouble): the same.
  if (relayMemo(state.connSaid)) v.connSaid = state.connSaid;
  // 1.3.8: a51's count of slow checks (calls.js checkExitPath): the same.
  if (relayMemo(state.pathRun)) v.pathRun = state.pathRun;
  // 1.3.8: a53's names first seen renewed, held until the all-clear (calls.js checkRenew): the same.
  if (relayMemo(state.renewGone)) v.renewGone = state.renewGone;
  return v;
}
// `recent.vol` when it is the newest word: written with `recent` itself (an
// older watcher rewrites `recent` and keeps an old vol as it was) and at
// least as new as the `state` doc (`savedAt`).
function tickVolatile(raw, recent) {
  const v = recent && recent.vol;
  if (!v || typeof v !== "object" || !v.core || typeof v.core !== "object" || v.at !== recent.at) return null;
  return v.at >= Number((raw && raw.savedAt) || 0) ? v : null;
}
function overlayVolatile(state, v) {
  for (const k of VOLATILE_CORE) {
    if (k in v.core) state.core[k] = v.core[k];
    else if (k in EMPTY_STATE.core) state.core[k] = EMPTY_STATE.core[k];
    else delete state.core[k];
  }
  state.admin.failStreak = v.admin && Number.isFinite(v.admin.failStreak) ? v.admin.failStreak : EMPTY_STATE.admin.failStreak;
  if (v.admin && Number.isFinite(v.admin.firstFailAt)) state.admin.firstFailAt = v.admin.firstFailAt; else delete state.admin.firstFailAt;
  if (v.appSurf !== undefined) state.appSurf = v.appSurf; else delete state.appSurf;
  const src = v.src && typeof v.src === "object" ? v.src : {};
  for (const k of VOLATILE_SRC) setSrcVol(state, k, src[k] || null);
  if (relayMemo(v.relayRun)) state.relayRun = v.relayRun; else delete state.relayRun;
  if (relayMemo(v.flakyRun)) state.flakyRun = v.flakyRun; else delete state.flakyRun;
  if (relayMemo(v.lossRun)) state.lossRun = v.lossRun; else delete state.lossRun;
  if (relayMemo(v.homeRun)) state.homeRun = v.homeRun; else delete state.homeRun;
  if (relayMemo(v.hotRun)) state.hotRun = v.hotRun; else delete state.hotRun;
  if (relayMemo(v.hpRun)) state.hpRun = v.hpRun; else delete state.hpRun;
  if (relayMemo(v.slowRun)) state.slowRun = v.slowRun; else delete state.slowRun;
  if (relayMemo(v.gadRun)) state.gadRun = v.gadRun; else delete state.gadRun;
  if (relayMemo(v.connSaid)) state.connSaid = v.connSaid; else delete state.connSaid;
  if (relayMemo(v.pathRun)) state.pathRun = v.pathRun; else delete state.pathRun;
  if (relayMemo(v.renewGone)) state.renewGone = v.renewGone; else delete state.renewGone;
}
// The state without its volatile part, for the public change test.
function lasting(state) {
  const core = { ...state.core }, admin = { ...state.admin };
  for (const k of VOLATILE_CORE) delete core[k];
  delete admin.failStreak;
  delete admin.firstFailAt;
  let src = state.src;
  if (src && VOLATILE_SRC.some((k) => k in src)) {
    src = { ...src };
    for (const k of VOLATILE_SRC) delete src[k];
    if (!Object.keys(src).length) src = undefined;
  }
  return { ...state, core, admin, src, appSurf: undefined, relayRun: undefined, flakyRun: undefined, lossRun: undefined, homeRun: undefined, hotRun: undefined, hpRun: undefined, slowRun: undefined,
    connSaid: undefined, pathRun: undefined, renewGone: undefined };
}
// What loadState read beside the state itself, for the tick and the pages
// that read the same: the `recent` doc (undefined when its read failed),
// and which streaks the stored copy holds (heldStreak). Never saved.
const LOADED = new WeakMap();
const recentOf = (state) => (LOADED.get(state) || {}).recent;
// `recent` for a page that loads the state too: the public loadState's
// copy, else (personal, or its read failed) a read of its own.
export function loadedRecent(env, loaded) {
  if (!isPublic(env)) return env.STATE.get("recent", "json");
  return Promise.resolve(loaded).then((st) => {
    const r = recentOf(st);
    return r !== undefined ? r : env.STATE.get("recent", "json");
  });
}
const streaksOf = (core, admin) => ({ core: Number(core && core.failStreak) > 0 || !!(core && core.firstFailAt), admin: Number(admin && admin.failStreak) > 0 });
// A streak the stored copy holds (the daily run's forced write, or any
// write mid-blip, caught it) that has ended: one write, so the copy an older
// watcher reads after a rollback is not left mid-streak (1.0.3 would send
// a1 a tick early, dated from that old blip).
function heldStreak(state) {
  const held = (LOADED.get(state) || {}).held;
  if (!held) return false;
  const now = streaksOf(state.core, state.admin);
  return (held.core && !now.core) || (held.admin && !now.admin);
}

// What saveState compares to decide whether anything changed. One list, used
// for both sides, so a new field cannot be saved by one and ignored by the other.
// In public, without the volatile part: a tick that moves only that writes
// `recent` alone.
function stateSnapshot(state, env) {
  if (env && isPublic(env)) state = lasting(state);
  return JSON.stringify({ core: state.core, admin: state.admin, versions: state.versions, history: state.history, lastDailyDay: state.lastDailyDay, warned: state.warned, certNotAfter: state.certNotAfter, certCheckedAt: state.certCheckedAt, nodeAlerts: state.nodeAlerts, routeAlerts: state.routeAlerts, knownNodes: state.knownNodes, exitPend: state.exitPend, monthly: state.monthly, seen: state.seen, lastRecap: state.lastRecap, pushLost: state.pushLost, pushGone: state.pushGone, access: state.access, relay: state.relay, domainNotAfter: state.domainNotAfter, domainCheckedAt: state.domainCheckedAt, domainName: state.domainName, nodeSets: state.nodeSets, src: state.src, events: state.events, appSurf: state.appSurf, netSig: state.netSig, noexitFrom: state.noexitFrom, beats: state.beats, sites: state.sites, siteHistory: state.siteHistory, siteWarned: state.siteWarned, trouble: state.trouble, islands: state.islands, islandsOver: state.islandsOver, docker: state.docker, devAlerts: state.devAlerts, devSets: state.devSets, devFlap: state.devFlap, nodeFlap: state.nodeFlap, devAll: state.devAll, devMoved: state.devMoved, flakySaid: state.flakySaid, netDown: state.netDown, homeDown: state.homeDown,
    // 1.3.31 (serverwatch.js): a29's newest sign-in said, a30's boot, a32's stretch said, a31's DNS answers (digests);
    // 1.3.6: a33's forecast said (`diskFill`).
    ssh: state.ssh, restart: state.restart, hot: state.hot, dns: state.dns, diskFill: state.diskFill,
    // 1.3.7 (servertools.js): a34's Headplane down said (`hpDown`), a35's access rules' digest last seen (`rules`).
    hpDown: state.hpDown, rules: state.rules,
    // 1.3.36: a38's week tally and the last week it went out for.
    weekly: state.weekly, lastWeekRecap: state.lastWeekRecap,
    // 1.3.8: a40's run said (serverwatch.js checkCpu); a41's way out said or learned for each exit node (exitip.js);
    // a45's boot trap and a46's sign-in down said (hstools.js).
    cpu: state.cpu, exitIp: state.exitIp, bootDns: state.bootDns, signIn: state.signIn,
    // 1.3.8 (calls.js): a50's devices said, a52's trouble said, a53's failing names said.
    calls: state.calls,
    // 1.3.8: a70's pairs and the relay's off said (control.js checkPeerRelay); a60's spells said (exits.js checkNoNet).
    prelay: state.prelay, noNet: state.noNet });
}

export async function loadState(env) {
  const pub = isPublic(env);
  // A failed `recent` read costs the overlay only: the stored copy stands for
  // the page and the API. The cron skips that tick instead (runUptime), since
  // the stored copy's streak and lastNotified can be a few ticks old.
  let recentFailed = false;
  const [raw, recent] = await Promise.all([env.STATE.get("state", "json"), pub ? env.STATE.get("recent", "json").catch((err) => {
    console.error(`recent read failed: ${err.message || err}`);
    recentFailed = true;
    return undefined;
  }) : null]);
  const state = { ...structuredClone(EMPTY_STATE), ...(raw || {}) };
  state.core = { ...EMPTY_STATE.core, ...(state.core || {}) };
  state.admin = { ...EMPTY_STATE.admin, ...(state.admin || {}) };
  state.versions = state.versions || {};
  state.history = state.history || [];
  state.warned = state.warned || {};
  state.nodeAlerts = state.nodeAlerts && typeof state.nodeAlerts === "object" ? state.nodeAlerts : {};
  state.routeAlerts = state.routeAlerts && typeof state.routeAlerts === "object" ? state.routeAlerts : {};
  state.knownNodes = Array.isArray(state.knownNodes) ? state.knownNodes.map(String) : null;
  state.exitPend = Array.isArray(state.exitPend) ? state.exitPend.map(String) : undefined;
  state.monthly = state.monthly && typeof state.monthly === "object" ? state.monthly : {};
  state.seen = state.seen && typeof state.seen === "object" ? state.seen : {};
  state.pushLost = state.pushLost && typeof state.pushLost === "object" && state.pushLost.since ? state.pushLost : null;
  state.pushGone = Array.isArray(state.pushGone) ? state.pushGone.map(String) : [];
  state.access = state.access && typeof state.access === "object" ? state.access : null;
  state.relay = state.relay && typeof state.relay === "object" && state.relay.pairs && typeof state.relay.pairs === "object" ? state.relay : null;
  if (!(state.trouble && Array.isArray(state.trouble.keys) && Number.isFinite(state.trouble.since))) delete state.trouble;
  if (!(state.islands && typeof state.islands === "object" && !Array.isArray(state.islands))) delete state.islands;
  if (!(state.islandsOver && typeof state.islandsOver === "object" && !Array.isArray(state.islandsOver))) delete state.islandsOver;
  // a20 (1.3): on, and the containers said, or the list alone (docker.js); the helper's answer reads it from here.
  state.docker = dockerMemo(state.docker);
  if (!state.docker) delete state.docker;
  // a22 (1.3): its memos, only while they hold something (devMemos), so a watcher that never used it writes none.
  devMemos(state);
  // a9's flapping memo (1.3.39): the same.
  flapMemo(state, "nodeFlap");
  // a24's said marks and a25's networks said down (1.3.4): kept only while they hold something.
  if (!relayMemo(state.flakySaid)) delete state.flakySaid;
  if (!relayMemo(state.netDown)) delete state.netDown;
  // a27's outages said (1.3.25): the same.
  if (!relayMemo(state.homeDown)) delete state.homeDown;
  // a33's Disk filling said (1.3.6): {days, at}, only while it holds one.
  if (!(state.diskFill && Number.isFinite(state.diskFill.days) && Number.isFinite(state.diskFill.at))) delete state.diskFill;
  // a40's run said (1.3.8): {at, since}, only while it holds one.
  if (!(state.cpu && Number.isFinite(state.cpu.at) && Number.isFinite(state.cpu.since))) delete state.cpu;
  // a50, a52 and a53's memo (1.3.8, calls.js): only while it holds one.
  if (state.calls !== undefined) { const x = callsMemo(state.calls); if (x) state.calls = x; else delete state.calls; }
  // a41's way out per exit node (1.3.8): only while it holds one.
  if (state.exitIp !== undefined) { const x = exitSaid(state.exitIp); if (Object.keys(x).length) state.exitIp = x; else delete state.exitIp; }
  // a45's boot trap said and a46's sign-in down said (1.3.8): only while they hold one.
  if (!validBootDns(state.bootDns)) delete state.bootDns;
  if (!validSignIn(state.signIn)) delete state.signIn;
  // a70's memo (1.3.8, control.js): only while it holds one.
  if (state.prelay !== undefined) { const p = prelayMemo(state.prelay); if (p) state.prelay = p; else delete state.prelay; }
  // a60's spells said (1.3.8): only while it holds one.
  if (state.noNet !== undefined) { const x = noNetMemo(state.noNet); if (Object.keys(x).length) state.noNet = x; else delete state.noNet; }
  if (pub) {
    const held = streaksOf(state.core, state.admin);
    const v = tickVolatile(raw, recent);
    if (v) overlayVolatile(state, v);
    LOADED.set(state, { recent, held: held.core || held.admin ? held : null, recentFailed });
  }
  state._snapshot = stateSnapshot(state, env);
  return state;
}

// Whether saveState has anything to write: a change (in public, to the
// lasting part), or a held streak that ended.
const stateMoved = (env, state) => stateSnapshot(state, env) !== state._snapshot || (isPublic(env) && heldStreak(state));

// `moved`: stateMoved's answer, when the caller (saveTick) just asked it.
async function saveState(env, state, force = false, moved = stateMoved(env, state)) {
  delete state._snapshot;
  // Skip no-op writes so a steady-state check costs no KV writes.
  if (!force && !moved) return;
  // When this copy was written, against `recent.vol`'s time (tickVolatile).
  if (isPublic(env)) state.savedAt = Date.now();
  await env.STATE.put("state", JSON.stringify(state));
  const k = LOADED.get(state);
  if (k) {
    const held = streaksOf(state.core, state.admin);
    k.held = held.core || held.admin ? held : null;
  }
}

// The public tick's two writes. Something lasting changed: `state` first, as
// always, then `recent`; a failed `recent` write then costs the tick's
// sample and nothing else (state holds the volatile values too, and is the
// newer copy). Nothing lasting: `recent` alone, and when that write fails,
// `state` takes the volatile part instead, so the next tick still has it.
async function saveTick(env, state, results, now) {
  // Asked once: saveRecent changes nothing it compares.
  const moved = stateMoved(env, state);
  if (moved) {
    await saveState(env, state, false, moved);
    await saveRecent(env, results, now, state);
    return;
  }
  try {
    await saveRecent(env, results, now, state);
  } catch (err) {
    try {
      await saveState(env, state, true, moved);
    } catch (e) {
      console.error(`state write after a failed recent write: ${e.message || e}`);
    }
    throw err;
  }
  await saveState(env, state, false, moved);
}

/* ------------------------------------------------------------- on demand */

// Bark's tap-to-recheck: the checktoken extra's token URL, when it is on.
function checkUrl(env) {
  const ct = extra(env, "checktoken");
  return ct ? ct.checkUrl(env) : undefined;
}

// The dashboard's own origin. A notification tap must land here, not on the
// workers.dev URL: that is a different origin, so the session cookie does not
// travel and (once installed) it falls outside the web app's scope.
// PAGE_ORIGIN for the personal one; in public the origin the app
// first reached the watcher at (kept by appapi.js), and until then a
// path on whatever origin a tap is read on.
export function pageUrl() {
  const o = conf().pageOrigin;
  return o ? `${o}/` : "/";
}

// The same, opening the sheet a push is about: ?open=<sheet>, with &dev=<node
// id> or &pkg=<WATCHED key> to bring its row into view. The page reads it once
// and clears it. A query, not a hash, so a window already open really
// navigates when the service worker sends it there.
export function sheetUrl(open, extra = {}) {
  const o = conf().pageOrigin;
  const u = new URL(pageUrl(), "https://watcher.invalid");
  u.searchParams.set("open", open);
  for (const [k, v] of Object.entries(extra)) if (v != null && v !== "") u.searchParams.set(k, String(v));
  return o ? u.href : u.pathname + u.search;
}

export function labelFor(key) {
  return [...CORE_CHECKS, adminCheck()].find((c) => c.key === key).label;
}

// Local wall-clock and calendar day in the watcher's zone: localParts
// (time.js), for the personal edition's tests too.
export { localParts };

// Is this 5-minute tick the one that should carry the daily run?
//
// "The first tick at or after the chosen local time, once per local calendar
// day" — which is what makes both changeover days behave:
//   • spring forward: if the chosen time falls in the hour that does not exist,
//     the first tick after it still fires, so the day is never skipped
//   • fall back: 1am–2am happens twice, but the day has already been marked, so
//     it fires once
// lastDailyDay is a local date string, never a timestamp, for exactly that reason.
export function dailyDue(settings, scheduledTime, state) {
  const a6 = settings.alerts && settings.alerts.a6;
  const want = parseTimeOfDay(a6 && a6.schedval) || { hour: DAILY_HOUR, minute: 3 };
  const now = localParts(scheduledTime);
  if (state.lastDailyDay === now.day) return false;
  // First tick ever seen: record the day and stay quiet, so deploying at 11pm
  // does not fire an all-clear the moment it lands.
  if (!state.lastDailyDay) return "seed";
  return now.hour > want.hour || (now.hour === want.hour && now.minute >= want.minute);
}

/* ----------------------------------------------------------- status page */

const adminUrl = (c = conf()) => (c.host && c.adminPath ? c.host + c.adminPath : "");
// The server's tile in its own check's name (1.3.7): a self-hosted NetBird server's, a
// WireGuard server's helper.
const tileLabels = (c = conf()) => ({ health: nbOwnServer(c) ? NB_CHECK.label : wgKind(c.kind) ? WG_CHECK.label : "headscale /health", derp: "DERP relay", admin: adminCheck(c).label });

function shortDetail(r) {
  if (r.ok) return r.detail;
  if (r.detail.startsWith("no response")) return "timeout";
  const http = r.detail.match(/^HTTP (\d+)/);
  if (http) return http[1];
  if (/dns|name not resolved|enotfound/i.test(r.detail)) return "no DNS";
  if (/refus/i.test(r.detail)) return "refused";
  return "failed";
}

function toChecks(results) {
  return results.map((r) => ({
    key: r.key,
    tileLabel: tileLabels()[r.key],
    ok: r.ok,
    detail: shortDetail(r),
    full: r.detail,
    ms: r.ms,
  }));
}

function heroFor(results) {
  // A check this watcher does not run (a Tailscale tailnet runs none) is not down.
  const failed = (key) => results.some((r) => r.key === key && !r.ok);
  const coreDown = CORE_CHECKS.some((c) => failed(c.key));
  const adminDown = failed("admin");
  return { coreDown, adminDown, tone: coreDown ? "core" : adminDown ? "admin" : "ok" };
}

// The node that IS the box we are watching, so it can be badged. Named by id
// in SELF_NODE because nothing in headscale's node API ties a node to the
// box's public address, and a name match missed it for good once the box was
// renamed "homelab". An id survives renames, the same reason device tags are
// keyed on it; only a fresh registration changes it.
export function selfNode(env, box = null) {
  const s = cfg(env).selfNode;
  if (s) return s;
  // A public watcher's server helper names it (1.0.12): the server's own node.
  return isPublic(env) && box && isId(box.self) ? String(box.self) : "";
}

// Where the server is when nothing else says (1.0.12): its own node's place,
// as the phone looked up the address it connects from. The map's center, the
// mothership's card and its weather, and /state's and /network's server place.
export function withSelfServer(merged) {
  if (!merged || merged.server || !isId(merged.self)) return merged;
  const n = merged.nodes && merged.nodes[merged.self];
  const at = n && n.net && latLon(n.net.lat, n.net.lon);
  if (!at) return merged;
  return { ...merged, server: { ...at, city: n.net.city || "", org: n.net.org || "", ...(n.net.region ? { region: n.net.region } : {}),
    ...(n.net.country ? { country: n.net.country } : {}), from: "self" } };
}

export function normalizeNode(n, self) {
  // What the node is serving: approved AND still advertised. Approval outlives
  // the toggle — switch "run as exit node" off on the Mac or iPhone and headscale
  // keeps it approved — so reading approvedRoutes kept calling it an exit node.
  const approved = n.approvedRoutes || [];
  const routes = n.subnetRoutes || approved.filter((r) => (n.availableRoutes || []).includes(r));
  const name = n.givenName || n.name || "unnamed";
  // headscale always returns `expiry`; whether it exposes client details varies
  // by version, so those are read defensively and simply omitted when absent.
  const host = n.hostinfo || n.hostInfo || {};
  const expiryAt = n.expiry ? Date.parse(n.expiry) : null;
  // headscale writes a zero time for "never expires"; anything before now-ish
  // that is decades old is that sentinel, not a key that lapsed in 1970.
  const expires = expiryAt && expiryAt > 946684800000 ? expiryAt : null;
  // Addressed by id, never by name: a rename changes the name, and tags keyed
  // on it would follow the wrong device the moment someone renames one.
  const id = String(n.id != null ? n.id : "");
  return {
    id,
    name,
    user: (n.user && (n.user.displayName || n.user.name)) || "—",
    online: !!n.online,
    lastSeen: n.lastSeen ? Date.parse(n.lastSeen) : null,
    addresses: n.ipAddresses || [],
    exit: routes.some((r) => r === "0.0.0.0/0" || r === "::/0"),
    isSelf: self !== "" && id === self,
    expires,
    expiryDays: expires ? Math.floor((expires - Date.now()) / DAY_MS) : null,
    os: host.os || null,
    client: host.ipnVersion || host.IPNVersion || null,
  };
}

// The Devices list: headscale's, read with the signed-in key (hslogin); in
// public the source's own live read, shared by
// open pages for 10 seconds through the edge cache, else the helper's list.
// `pre`: reads the caller makes anyway ({tags, box, src}, each a promise of
// loadDevTags, loadBoxNodes and loadSource), shared rather than read again.
async function loadDevices(env, session, timeoutMs, pre = {}) {
  const hl = extra(env, "hslogin");
  // An app session on the personal watcher carries no headscale key, so its
  // Devices come from the box's minute report while it is fresh.
  if (hl && session && session.app) {
    const box = await loadBoxNodes(env);
    if (box && box.at && Date.now() - listedAt(box) < 2 * 60 * 1000 && Object.keys(box.nodes || {}).length) return deviceList(rowsOf(box.nodes, selfNode(env, box)));
    return { ok: false, meta: "unavailable", title: "Devices are on their way.", error: "The list comes from the server's own report, which hasn't arrived in the last two minutes.", hint: "" };
  }
  if (hl) return hl.loadDevices(env, session, timeoutMs);
  const [list, names] = await Promise.all([publicDevices(env, cfg(env), timeoutMs, pre), deviceLabels(env, pre.tags)]);
  return list.ok && names ? deviceList(list.nodes.map((r) => (names[r.id] ? { ...r, name: names[r.id] } : r))) : list;
}

// GET /api/v1/devices?live=1 (1.0.9): the page's live read, as Devices gets
// it (its 10 s edge cache, the names given here). No KV write.
const liveDevices = (env) => loadDevices(env, null, RENDER_TIMEOUT_MS);

// A node of the node model as a Devices row (normalizeNode's shape).
function nodeRow(id, n, self) {
  return {
    id, name: n.name || `node ${id}`, user: n.user || "—", online: !!n.online,
    lastSeen: n.lastSeen || null, addresses: n.ips || [], exit: !!n.exit, isSelf: self !== "" && id === self,
    expires: n.expires || null, expiryDays: n.expires ? Math.floor((n.expires - Date.now()) / DAY_MS) : null,
    os: n.os || null, client: n.client || null,
  };
}
const rowsOf = (nodes, self) => Object.entries(nodes || {}).map(([id, n]) => nodeRow(id, n, self));

// One live read for every page open in the next 10 seconds (caches.default,
// no KV). Off Cloudflare, or where the cache can't be used, a plain read.
const LIVE_TTL_S = 10;
async function edgeCached(name, read) {
  const key = new Request(`https://watcher.invalid/__live/${name}`);
  let cache = null;
  try { cache = globalThis.caches && caches.default; } catch { cache = null; }
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return await hit.json();
    } catch { /* a miss */ }
  }
  const r = await read();
  if (cache && r && r.ok) {
    try { await cache.put(key, Response.json(r, { headers: { "cache-control": `max-age=${LIVE_TTL_S}` } })); } catch { /* next time */ }
  }
  return r;
}

async function publicDevices(env, c, timeoutMs, pre = {}) {
  const boxOf = () => (pre.box ? pre.box : loadBoxNodes(env));
  // The mothership: the deploy's, else the server helper's (1.0.12).
  const self = c.selfNode || (c.kind === "headscale" ? selfNode(env, await boxOf()) : "");
  if (c.kind === "demo") return deviceList(rowsOf(demoNodes(Date.now(), Date.now(), c).nodes, self));
  const src = await (pre.src ? pre.src : loadSource(env));
  if (c.kind === "headscale") {
    const key = await hsKeyOf(env, src);
    if (key) {
      const r = await edgeCached("headscale", async () => {
        const x = await pollHeadscale(c, key, timeoutMs);
        return x.ok ? { ok: true, nodes: [...x.nodes.entries()] } : x;
      });
      if (r.ok) return deviceList(r.nodes.map(([id, n]) => nodeRow(id, n, self)));
      if (r.rejected) {
        return { ok: false, meta: "unavailable", title: "headscale rejected the key.", error: "headscale answered, but would not accept the API key pingaling reads it with: it has expired or been removed.", hint: "Open pingaling to paste a new one." };
      }
      return { ok: false, meta: "unavailable", title: "Can't reach headscale.", error: `${r.error}.`,
        hint: `The device list comes from ${c.name} itself, so it is unavailable while ${c.name} is down. The checks above keep going.` };
    }
  }
  if (c.kind === "tailscale") {
    const secret = await tsSecretOf(env, src);
    if (secret) {
      const r = await edgeCached("tailscale", async () => {
        try {
          const raw = await tsDevicesRaw(secret);
          return { ok: true, nodes: raw.map((d) => tsNode(d)).filter(Boolean).map(({ endpoint, ...n }) => [n.id, n]) };
        } catch (err) {
          return { ok: false, rejected: err.status === 401 || err.status === 403, error: String(err.message || err) };
        }
      });
      if (r.ok) return deviceList(r.nodes.map(([id, n]) => nodeRow(id, n, self)));
      return { ok: false, meta: "unavailable", title: r.rejected ? "Tailscale rejected the secret." : "Can't reach Tailscale.",
        error: r.rejected ? "Tailscale would not accept the secret pingaling reads your tailnet with." : `${r.error}.`,
        hint: r.rejected ? "Open pingaling to paste a new one." : "The checks keep going; the list comes back when Tailscale answers." };
    }
  }
  if (c.kind === "netbird") {
    const token = await nbTokenOf(env, src);
    if (token) {
      const r = await edgeCached("netbird", async () => {
        try {
          const read = await nbRead(c.nbApi, token, Date.now(), timeoutMs);
          return { ok: true, nodes: nbNodes(read).map(({ endpoint, ...n }) => [n.id, n]) };
        } catch (err) {
          return { ok: false, rejected: err.status === 401 || err.status === 403, error: String(err.message || err) };
        }
      });
      if (r.ok) return deviceList(r.nodes.map(([id, n]) => nodeRow(id, n, self)));
      return { ok: false, meta: "unavailable", title: r.rejected ? "NetBird rejected the token." : "Can't reach NetBird.",
        error: r.rejected ? "NetBird would not accept the token pingaling reads your network with." : `${r.error}.`,
        hint: r.rejected ? "Open pingaling to paste a new one." : "The list comes back when NetBird answers." };
    }
  }
  // No key: the helper's list, while it is fresh.
  const helper = await boxOf();
  if (helper && helper.at && Date.now() - listedAt(helper) < BOX_STALE_MS && Object.keys(helper.nodes).length) {
    return deviceList(rowsOf(helper.nodes, self));
  }
  // A WireGuard server's peers come from its helper alone (1.3.7).
  return { ok: false, none: true, meta: "unavailable", title: wgKind(c.kind) ? "No peers yet." : "No devices yet.",
    error: c.kind === "sites" ? "This watcher checks sites and servers only: it has no devices."
      : c.kind === "tailscale" ? "pingaling lists your devices once it has your Tailscale secret."
      : c.kind === "netbird" ? "pingaling lists your devices once it has your NetBird token."
      : wgKind(c.kind) ? `pingaling lists your peers once the helper on ${c.name} reports.`
      : `pingaling lists your devices once it has ${c.name}'s headscale API key, or the helper on ${c.name}.`,
    hint: "" };
}

// Online before offline; within each, exit nodes first, then A-Z. Fixed
// rather than settable: what is up now is what you came to look at, and
// the exit node is the one whose health changes what every other device
// can reach. `numeric` so vps2 sorts after vps10's sibling vps9, not before it.
export function deviceList(nodes) {
  const byName = (a, b) => byNameCmp(a.name, b.name);
  nodes.sort((a, b) => Number(b.online) - Number(a.online) || Number(b.exit) - Number(a.exit) || byName(a, b));
  const online = nodes.filter((n) => n.online).length;
  return { ok: true, nodes, meta: `${nodes.length} node${nodes.length === 1 ? "" : "s"} · ${online} online` };
}

export const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayKey(ts) {
  const d = new Date(ts);
  return `${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function buildHistory(state) {
  const now = Date.now();
  const recent = (state.history || []).filter((h) => now - h.at < 30 * DAY_MS);

  const days = [];
  for (let i = 29; i >= 0; i--) {
    const start = now - i * DAY_MS;
    const hit = recent.filter((h) => Math.floor((now - h.at) / DAY_MS) === i);
    days.push({
      date: dayKey(start),
      iso: new Date(start).toISOString().slice(0, 10),
      state: hit.some((h) => h.kind === "core") ? "core" : hit.some((h) => h.kind === "admin") ? "admin" : "ok",
    });
  }

  const coreDownMs = recent.filter((h) => h.kind === "core").reduce((a, h) => a + h.ms, 0);
  const uptimePct = `${(100 - (coreDownMs / (30 * DAY_MS)) * 100).toFixed(2)}%`;

  const history = recent.slice(0, 8).map((h) => ({
    date: dayKey(h.at),
    kind: h.kind,
    what: outageWhat(h),
    lasted: humanDuration(h.ms),
  }));

  // Time since the last CORE outage, and the best run on record. Admin-only
  // blips do not break the streak — the tailnet never stopped working.
  const cores = (state.history || []).filter((h) => h.kind === "core").sort((a, b) => b.at - a.at);
  const streakMs = cores.length ? now - cores[0].at : null;
  let bestMs = streakMs || 0;
  for (let i = 0; i < cores.length - 1; i++) {
    const gap = cores[i].at - cores[i + 1].at;
    if (gap > bestMs) bestMs = gap;
  }

  return {
    days,
    uptimePct,
    history,
    // All of the 30 days' outages, newest first (the app's sheet; the page lists 8).
    outages: recent,
    streakDays: streakMs == null ? null : Math.floor(streakMs / DAY_MS),
    bestDays: cores.length ? Math.floor(bestMs / DAY_MS) : null,
  };
}

// The public edition names the checks as the app's map does (1.0.16).
// What actually failed (1.3.7):, as the outage recorded it ("Server not answering" on a
// server with no relay check, or a record from before `failing` was kept), never "and relay" by default.
const outageWhat = (h) => (h.kind === "core" ? (conf().classic ? "Core down — headscale or DERP failing" : h.failing ? `${failingText(h.failing)} not answering` : "Server not answering") : `${conf().adminName} down — tailnet unaffected`);

// The Response time sheet's hours: the day, and the whole week that
// saveRecent keeps, which the sheet draws four hours to a point.
function respTrends(recent) {
  const of = (hours) => ({ health: trendFor(recent, "health", hours), derp: trendFor(recent, "derp", hours), admin: trendFor(recent, "admin", hours) });
  return { trend: of(24), trend7: of(TREND_HOURS) };
}

// The Uptime sheet as data, for the app's own sheet (GET /api/v1/uptime):
// the 30 days, the outages and the streak (buildHistory), and
// Response time (ui.js respSpans), from what the page draws them from.
// `state` as the page reads it: demoState on the demo. The percent is
// /api/v1/state's, which counts an outage under way (appapi.js).
function uptimeSheet(state, recent) {
  const { days, outages, streakDays, bestDays } = buildHistory(state);
  return {
    days: days.map((d) => ({ date: d.iso, state: d.state })),
    // The outage report's facts: which checks failed and where it broke, when known, and how much was maintenance.
    outages: outages.map((h) => ({ startedAt: h.at - h.ms, endedAt: h.at, kind: h.kind, ms: h.ms, what: outageWhat(h),
      ...(h.failing ? { line: `${failingText(h.failing)} not answering` } : {}), ...(h.where ? { where: h.where } : {}), ...(h.maintMs ? { maintMs: h.maintMs } : {}),
      // I'm on it (1.3.6): who took it and when ({who, at}).
      ...(h.took && typeof h.took.who === "string" ? { took: { who: h.took.who, at: h.took.at } } : {}) })),
    siteOutages: (state.siteHistory || []).filter((h) => h && Date.now() - h.at < 30 * DAY_MS).map((h) => ({ startedAt: h.at - h.ms, endedAt: h.at, kind: "site", ms: h.ms, what: h.name, id: h.id,
      ...(h.target ? { target: h.target } : {}), ...(h.why ? { where: h.why } : {}), ...(h.maintMs ? { maintMs: h.maintMs } : {}) })),
    streakDays,
    bestDays,
    ...respSpans({ recent: (recent && recent.samples) || {}, ...respTrends(recent) }),
  };
}

// `pkg` is the name the box installs by; `oneTap` says whether Install may be
// offered for this update. `job` is an install of this package that is under
// way, or finished in the last few hours.
function buildVersions(state, box, job, ins, list) {
  const now = Date.now();
  const view = ins ? ins.jobView(job, now) : null;
  return list.map((item) => {
    const installed = ins ? ins.installedNow(item, box, view, now) : installedVersion(item, box);
    let latest = state.versions[item.key] || item.baseline || installed;
    // NetBird's (1.3.27): the newest the network's own read found, when that's newer than the last one announced.
    const also = item.latestToo ? item.latestToo(state) : null;
    if (also && parseVersion(also) && (!parseVersion(latest) || isNewer(parseVersion(also), parseVersion(latest)))) latest = also;
    const mine = view && view.key === item.key &&
      (view.state === "queued" || view.state === "running" || now - (view.ended || view.at) < ins.JOB_SHOWN_MS) ? view : null;
    const update = isNewer(parseVersion(latest), parseVersion(installed));
    return {
      key: item.label || item.key,
      pkg: item.key,
      installed,
      latest,
      update,
      // The release the row is about: the update, or what runs. The repos
      // tag as v1.2.3, Docker as docker-v29.9.2 (tagPrefix).
      notes: `https://github.com/${item.repo}/releases/tag/${item.tagPrefix || "v"}${update ? latest : installed}`,
      oneTap: installable(item, installed, latest),
      restarts: item.restarts,
      what: item.what,
      note: item.note,
      ...(item.around ? { around: true, stepsFor: item.steps } : {}),
      job: mine && { id: mine.id, state: mine.state, version: mine.version, detail: mine.detail || "", ended: mine.ended || null },
    };
  });
}

// What to do about a headscale update on a public watcher (the update
// sheet): what's new, the up to three notes kept when a5
// announced it (state.src.notes), and "Install it yourself" (`byHand`),
// whose commands the page draws from the version (ui.js updateSteps). The
// helper's one command and one-tap Install come with the helper.
function withUpdateSteps(versions, state, box = null) {
  const notes = (state.src && state.src.notes) || {};
  const news = (k) => (Array.isArray(notes[k]) ? notes[k].map(String).slice(0, 3) : []);
  return versions.map((v) => {
    if (v.pkg === "headscale" && v.update) return { ...v, news: news("headscale"), byHand: true };
    // The software around headscale (helper 1.1.3): its own way to update by hand.
    if (v.around && v.update && v.stepsFor) return { ...v, news: news(v.pkg), byHand: true, steps: v.stepsFor(v.latest, box) };
    return v;
  });
}

// Upkeep's package rows as data, for the app's own sheet (GET /api/v1/state
// upkeep.items): the page's rows (buildVersions, withUpdateSteps),
// with what's new and updateHelp's "Install it yourself" commands, which
// ui.js draws only for a plain x.y.z. No install jobs: one-tap Install is the
// personal edition's, which the app doesn't drive. `state` as the page reads
// it: demoState on the demo. A public watcher with no network yet, or that
// hasn't read headscale's version (no node list, no /version yet), has no
// row: the baseline would be a made-up version and a false update.
// The server's own health (vitals.js, helper 1.1.0) as the page and the API
// read it: the helper's last report; on the demo, made up (demoHelped). null
// without one.
// The services muted here (quiet by default, or ignored in Upkeep, 1.3.4) are left out of all of it.
export function serverVitals(env, box, now = Date.now()) {
  return isPublic(env) ? vitalsModel(box, now, cfg(env).ignoredUnits) : null;
}

// What the page and the API draw from it: the Uptime sheet's tiles and the
// heading's note, Upkeep's server rows, the Upkeep tile's trouble and reboot.
export function vitalsView(env, box, now = Date.now()) {
  const m = serverVitals(env, box, now);
  return m ? { model: m, ...vitalTiles(m, now), rows: serverRows(m, now, boxConf(cfg(env), box)), ...upkeepFlags(m) } : null;
}

// headscale's row with the helper's update command and its last result
// (vitals.js helperUpdateView), the page's and the
// API's: only with a helper that has the command (1.1.0 or later) and is
// reporting. The demo's is made up: a finished update (demoHelped).
// For the app (`job` given): `install`, one-tap Install while the
// helper can take it (1.1.1, reporting lately, a newer patch, nothing under
// way), and `job`, the one under way or finished in the last 6 hours
// (onetap.js); and `rollback` (helper 1.1.2), what one tap would put
// back and, in `why`, why it can't now (the command to copy then). The page is
// given no job and shows none of them.
const HELPER_UPDATE_MIN = [1, 1, 0];
const INSTALL_WHAT = "Backs up first. headscale restarts, so new sign-ins wait about 10 seconds; devices stay connected. If it doesn't come back healthy, it rolls back by itself.";
function withHelperUpdate(env, rows, box, now = Date.now(), job = undefined) {
  const c = cfg(env);
  const hv = parseVersion(String((box && box.versions && box.versions.helper) || (c.kind === "demo" ? HELPER_VERSION : "")));
  const fresh = box && box.helperAt && now - box.helperAt < BOX_STALE_MS;
  if (!isPublic(env) || !hv || !fresh || isNewer(HELPER_UPDATE_MIN, hv)) return rows;
  const view = job === undefined ? undefined : OneTap.jobView(job, c.name, now);
  const oneTap = (v) => {
    if (view === undefined) return {};
    // Only headscale's own Install or Roll back: a One-tap action (Tailscale, security fixes, a reboot, Approve) is
    // upkeep.oneTap.job, on its own row (1.3.2; 1.3.1 drew headscale's Install steps under every row while Tailscale updated).
    const mine = view && !Actions.isAction(view) ? view : null;
    const shown = mine && (OneTap.underWay(mine) || now - (mine.ended || mine.at) < OneTap.JOB_SHOWN_MS) ? mine : null;
    return { install: OneTap.installRefusal(v, box, view, c.name, now) ? null : { version: v.latest, what: INSTALL_WHAT }, job: shown,
      rollback: OneTap.rollbackView(v, box, view, c, now) };
  };
  return rows.map((v) => (v.pkg === "headscale" ? { ...v, byHelper: { ...helperUpdateView(v, box.update, c, now), ...oneTap(v) } } : v));
}

// Upkeep's server helper row (1.0.11), the page's and the API's:
// its version and where it runs, or since when it has been silent (an hour,
// as helper_silent). The demo's is made up like its devices. null: none.
// `sig`: this bundle's helper signature (the tests pass one).
export function helperRowOf(env, box, now = Date.now(), sig = HELPER_SIG) {
  if (!isPublic(env)) return null;
  // A plain helper (1.3.26): on its machine, by its name; its new command is in Upkeep.
  const c = boxConf(cfg(env), box), plain = plainKind(c.kind);
  const version = (box && box.versions && box.versions.helper) || (c.kind === "demo" ? HELPER_VERSION : null);
  if (!version) return null;
  const at = c.kind === "demo" ? now : (box && box.helperAt) || 0;
  const silent = now - at > BOX_STALE_MS;
  // A newer helper rides in this bundle. Since helper 1.1.0 it
  // takes it by itself (`self`) only when this bundle carries its signature by
  // the release key and the helper says it updates itself; this watcher's
  // word alone never swaps the script (a watcher that could would be root on
  // the server). Otherwise the user runs a new install command from the app.
  const update = !silent && isNewer(parseVersion(HELPER_VERSION), parseVersion(String(version)));
  const self = update && !!(box && box.selfUpdate) && !!sig;
  return { version: String(version), latest: update ? HELPER_VERSION : String(version), name: c.name, silent, update, self,
    what: silent ? `On ${c.name}. It hasn't reported since ${clockAt(at, now)}.`
      : self ? `On ${c.name}. It updates itself to ${HELPER_VERSION} on its next run, checked against pingaling's signature.`
      : update ? `On ${c.name}. A newer helper is ready: get a new command in ${plain ? "Upkeep" : `Settings › ${wgKind(c.kind) ? "WireGuard" : "headscale"}`} and run it on ${c.name}.`
      : wgKind(c.kind) ? `On ${c.name}. Reads the peers WireGuard lists there.`
      : plain ? `On ${c.name}. Watches its updates, disk, services, SSH, ports, memory and clock.`
      : `On ${c.name}. Tells the map where each device connects from.` };
}

// `job`: one-tap Install's (onetap.js; the app's API passes it, null for none).
function upkeepItems(env, state, box, job = undefined) {
  if (isPublic(env)) {
    if (!cfg(env).configured || cfg(env).kind === "sites") return [];
    if (!(box && box.versions && box.versions.headscale)) box = { ...(box || {}), versions: { ...(versionExtra(state).versions || {}), ...((box && box.versions) || {}) } };
    // No headscale version known yet: no headscale row, but the helper's still.
    if (!meshApi(cfg(env).kind) && !(box.versions && box.versions.headscale)) return helperItems(env, box);
    // A finished one-tap Install counts as installed until the helper's next report says so.
    if (job && box.versions && box.versions.headscale) {
      const hs = OneTap.installedAfter(box.versions.headscale, job);
      if (hs !== box.versions.headscale) box = { ...box, versions: { ...box.versions, headscale: hs } };
    }
  }
  const rows = buildVersions(state, box, null, null, watched(env, box));
  const plain = (v) => /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v);
  return [...(isPublic(env) ? withHelperUpdate(env, withUpdateSteps(rows, state, box), box, Date.now(), job) : rows).map((v) => ({
    pkg: v.pkg,
    name: v.key,
    installed: v.installed,
    latest: v.latest,
    update: v.update,
    notes: v.notes,
    what: v.what || null,
    news: v.byHand && plain(v.latest) ? v.news || [] : [],
    steps: v.byHand && plain(v.latest)
      ? (v.steps || updateSteps(v.latest)).map(([way, label, first, command]) => ({ way, label, first, command })) : [],
    // Helper 1.1.0: the helper's update command and its last result (absent without one).
    ...(v.byHelper ? { byHelper: v.byHelper } : {}),
    // 1.3.7: the update fixes a security problem (absent otherwise; SEC_PKGS).
    ...securityFlag(state, v),
  })), ...helperItems(env, box)];
}
// An Upkeep row's Security-fix flag (1.3.7): {security: true, securityIds} when the update to `latest` crosses
// a release kept in state.src.sec that fixes a security problem; {} otherwise.
export function securityFlag(state, v) {
  if (!v || !v.update || !SEC_PKGS.includes(v.pkg)) return {};
  const sec = securityBetween(((state && state.src && state.src.sec) || {})[v.pkg], v.installed, v.latest);
  return sec ? { security: true, securityIds: sec.ids } : {};
}
function helperItems(env, box) {
  const h = helperRowOf(env, box);
  return h ? [{ pkg: "helper", name: "pingaling helper", installed: h.version, latest: h.latest, update: h.update, notes: null, what: h.what, news: [], steps: [] }] : [];
}

// The words for who alerts reach (appchan reachModel), in the watcher's zone,
// for the Alerts tile and Alerts settings: the personal edition's "Push reached
// nobody since Tue 6 AM" as "Alerts reach nobody since …", the relay line.
function reachText(r, now = Date.now()) {
  const since = (t) => (now - t < 6 * DAY_MS ? weekdayHour(t) : dateText(t, now));
  return {
    devices: r.devices,
    noAllow: !!r.notificationsOff,
    noTs: !!r.timeSensitiveOff,
    // Alerts ran out: the short line, which stays at two lines of the
    // half-width tile at Extra Large text; Alerts settings says it in full.
    lost: !r.nobody ? "" : r.nobody.why === "ticket_expired" ? "pingaling Pro paused · open pingaling"
      : `Alerts reach nobody${r.nobody.since ? ` since ${since(r.nobody.since)}` : ""}`,
    lostSince: r.nobody && r.nobody.since ? since(r.nobody.since) : "",
    why: (r.nobody && r.nobody.why) || "",
    dropped: (r.nobody && r.nobody.dropped) || [],
    relay: r.relay ? `Relay not answering · retrying since ${clockText(r.relay.since, now)}` : "",
  };
}

/* --------------------------------------------------------------- routing */

// Scanners find any public hostname within minutes. Unknown paths get a flat 404
// with no hint that anything is here — only the handful of real routes below
// answer at all, and only `/` bounces to the login page.
const KNOWN_PATHS = new Set([
  "/", "/login", "/logout", "/check", "/logo.png", "/logo.svg",
  "/settings", "/test", "/devices",
  "/nettest",
]);

// The extras that are on, for the page renderers: each module, with what its
// page(env) gives for this deploy laid over it (an extra's words that come
// from its vars).
function pageExtras(env) {
  return Object.fromEntries(Object.entries(extrasOn(env)).map(([n, m]) => [n, m && m.page ? { ...m, ...m.page(env) } : m]));
}

// A known path, or one an extra that is on answers (its PATHS).
function knownPath(env, path) {
  return KNOWN_PATHS.has(path) || path.startsWith("/fonts/") || Object.values(extrasOn(env)).some((m) => m && Array.isArray(m.PATHS) && m.PATHS.includes(path));
}

// Per request, not per test. The page splits a timed round across parallel
// requests and never sends one over 1 MB; the cap only stops a runaway body.
const NETTEST_MAX_BYTES = 4 * 1024 * 1024;
// The download half of the public Network test: GET /nettest?dl=<n>
// answers n bytes, at most 1 MiB, cut from one random 64 KiB block made once
// per isolate (random, so nothing on the way can compress it). DL_BYTES is
// what each of the page's parallel pulls asks for.
const NETTEST_DL_MAX = 1024 * 1024;
export const DL_BYTES = 128 * 1024;
let dlBlock = null;
function downloadBody(n) {
  dlBlock = dlBlock || crypto.getRandomValues(new Uint8Array(65536));
  const size = Math.max(0, Math.min(NETTEST_DL_MAX, Math.floor(Number(n) || 0)));
  let sent = 0;
  const body = new ReadableStream({
    pull(ctl) {
      if (sent >= size) { ctl.close(); return; }
      const k = Math.min(dlBlock.length, size - sent);
      ctl.enqueue(dlBlock.slice(0, k));
      sent += k;
    },
  });
  return new Response(body, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "content-length": String(size) } });
}

// The page's policy, built per request: its own origin for fonts,
// styles and scripts; connect-src the watcher, the server's host (the
// Network test and the off-the-tailnet look time it), the relay (its
// ping) and ipleak.net (the leak test, LEAK_HOSTS). Extras that are on add
// their hosts (cspConnect). The personal edition keeps its policy word for
// word (classic.CSP).
// strict-transport-security is not here: fetch, at the bottom, puts it on
// every answer, these and the ones built without them alike.
// `nonce`: a page's own inline scripts carry it (html below), and no other inline script runs,
// so an escaping slip can't become someone's script with the page's session. Answers that aren't pages have none and
// run no script at all.
export function pagePolicy(c = conf(), nonce = "") {
  const cl = c.classic && X.classic;
  if (cl && cl.CSP) return cl.CSP;
  // The demo's page asks its made-up server nothing (probeUrl), so it allows none.
  const connect = [...new Set(["'self'", c.kind === "demo" ? "" : c.host, RELAY_ORIGIN, ...LEAK_HOSTS, ...(c.cspConnect || [])].filter(Boolean))];
  return `default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}; ` +
    `img-src 'self' data:; connect-src ${connect.join(" ")}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'`;
}
// What no page here uses, and a window of its own: nothing another site opens can reach into it.
export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()";
// Spread into each answer's headers, which reads the policy for the request
// under way (conf()).
export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": PERMISSIONS_POLICY,
  "cross-origin-opener-policy": "same-origin",
  get "content-security-policy"() { return pagePolicy(); },
};
// A page's nonce: 16 random bytes, new for every answer.
const newNonce = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));

export const notFound = () => new Response("Not found\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS } });

// A page: each of its inline scripts gets this answer's nonce, which the policy names.
export const html = (body, status = 200, extra = {}) => {
  const nonce = newNonce();
  return new Response(String(body).replace(/<script>/g, `<script nonce="${nonce}">`), {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, "content-security-policy": pagePolicy(conf(), nonce), ...extra },
  });
};

export const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });

// The watcher's own files, served before the session gate (the sign-in page
// uses them too): the fonts and their license, the Pingaling glyph
// and the app icon. The personal edition's /logo.png is its own mark
// (classic.logo).
const FONT_TYPES = { woff2: "font/woff2", txt: "text/plain; charset=utf-8" };
const IMMUTABLE = "public, max-age=31536000, immutable";
let fontBytes = null;
function fontFile(path) {
  const name = path.slice("/fonts/".length);
  if (name === "OFL.txt") return new Response(OFL_TXT, { headers: { "content-type": FONT_TYPES.txt, "cache-control": "public, max-age=86400", ...SECURITY_HEADERS } });
  if (!Object.hasOwn(FONT_FILES, name)) return notFound();
  fontBytes = fontBytes || {};
  const buf = fontBytes[name] || (fontBytes[name] = b64bytes(FONT_FILES[name]));
  return new Response(buf, { headers: { "content-type": FONT_TYPES.woff2, "cache-control": IMMUTABLE, "access-control-allow-origin": "*", ...SECURITY_HEADERS } });
}
let iconBytes = null;
function logoFile(env, path) {
  if (path === "/logo.svg") return new Response(LOGO_SVG, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400", ...SECURITY_HEADERS } });
  const cl = extra(env, "classic");
  if (cl && cl.logo) return cl.logo(env);
  iconBytes = iconBytes || b64bytes(ICON_180_PNG);
  return new Response(iconBytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400", ...SECURITY_HEADERS } });
}
function b64bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Which deploy is answering. An open page compares it with its own and
// reloads when they differ (devPoll in ui.js). Empty without the binding,
// which turns the check off rather than reloading forever.
const buildId = (env) => (env.CF_VERSION && env.CF_VERSION.id) || "";

async function cachedLogoBytes(env) {
  try {
    const buf = await env.STATE.get("logo", "arrayBuffer");
    return buf ? buf.byteLength : 0;
  } catch {
    return 0;
  }
}

export async function kvImage(env, key) {
  const buf = await env.STATE.get(key, "arrayBuffer");
  if (!buf) return notFound();
  return new Response(buf, {
    headers: { "content-type": "image/png", "cache-control": "public, max-age=86400", ...SECURITY_HEADERS },
  });
}

// "Sep 18", in the watcher's zone like everything else this watcher says.
export function shortDay(ms) {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: conf().tz });
}

function missingSecrets(env) {
  return ["SESSION_SECRET", "KEY_ENC_SECRET"].filter((k) => !env[k]);
}

// The addresses email may go to (the email extra), or none.
async function emailDestinations(env) {
  const em = extra(env, "email");
  return em ? em.verifiedDestinations(env) : [];
}

/* -------------------------------------------------------------- settings */

// ONE shared settings document, not one per person: an edit changes what
// everyone gets. Two people saving at once can clobber
// each other — acceptable for two people, and KV tolerates ~1 write/sec/key.
// Written only on an actual Save. Never on a render, never on a cron tick.
/* ---------------------------------------------------------- device tags */

// Deliberately NOT headscale's own forced tags. Those feed ACL policy, so
// writing them from a dashboard could silently change who can reach what — and
// headscale has nowhere to put a color anyway. These are labels this dashboard
// owns, in this dashboard's KV, and touching them cannot affect the tailnet.
//
// Global, like `settings`: one shared document, an edit changes what everyone
// sees. Same reasoning: a watcher serves one household, not tenants.
const DEVTAGS_KEY = "devtags";

// A fixed palette rather than a free color field. Every entry is legible on
// this background and belongs to the theme; an arbitrary hex would let someone
// pick #111 and lose the chip entirely.
// The neon six, none too close to another or matching: every pair at
// least 22.9 apart (CIEDE2000) on the app's navy, each at least 24 from the status colors (green, amber, red, gray).
// The app's Devices sheet marks device kinds and networks with the same six.
const TAG_COLORS = ["#5ef1f5", "#22a6dd", "#d951e0", "#aaa5dc", "#409a8c", "#f2f6ff"];
// The palette before it, each color to its nearest new one, so a
// stored tag or category, an old backup, or an older app's pick keeps its place and roughly its look: none is dropped.
const OLD_TAG_COLORS = {
  "#9fb4ff": "#aaa5dc", "#c9a8ff": "#aaa5dc", "#8fe6d8": "#5ef1f5", "#4ade80": "#409a8c", "#fbbf24": "#f2f6ff",
  "#ff7a8a": "#d951e0", "#f0a6ff": "#d951e0", "#7dd3fc": "#22a6dd", "#a3e635": "#409a8c", "#fdba74": "#f2f6ff",
};
// A color in a category's own old color goes to that category's new one (Device stays apart from OS); any other old
// color to its nearest new one.
const OLD_GROUP_COLORS = { device: "#9fb4ff", os: "#c9a8ff", role: "#8fe6d8", network: "#fdba74", place: "#a3e635" };
const tagColor = (c, group) => {
  const s = String(c || "").toLowerCase();
  const def = group && OLD_GROUP_COLORS[group] === s && DEFAULT_TAG_GROUPS.find((g) => g.id === group);
  return def ? def.color : OLD_TAG_COLORS[s] || String(c || "");
};
const MAX_TAGS = 24;          // per account
const MAX_TAGS_PER_NODE = 6;  // a row of chips, not a word cloud
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,23}$/;

const EMPTY_DEVTAGS = { tags: [], nodes: {} };

// Categories for tags (1.0.15): the app's tag manager groups tags under
// them and lets the owner rename, recolor, add, reorder and delete them.
// Until the owner changes one, the five the page always suggested stand in
// (DEFAULT_TAG_GROUPS); the first change stores the whole list. A tag's
// `group` is a category's id, which never changes, so a renamed category
// keeps its tags and the app keeps its suggestions for the five.
const DEFAULT_TAG_GROUPS = [
  { id: "device", name: "Device", color: "#22a6dd" },
  { id: "os", name: "OS", color: "#aaa5dc" },
  { id: "role", name: "Role", color: "#5ef1f5" },
  { id: "network", name: "Network", color: "#f2f6ff" },
  { id: "place", name: "Place", color: "#409a8c" },
];
const MAX_TAG_GROUPS = 12;
const GROUP_ID_RE = /^[a-z0-9-]{1,24}$/;
const groupsIn = (d) => d.groups || DEFAULT_TAG_GROUPS;

function cleanGroups(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [], ids = new Set(), names = new Set();
  for (const g of raw) {
    if (!g || typeof g !== "object") continue;
    const id = String(g.id || ""), name = String(g.name || ""), color = tagColor(g.color, id);
    if (!GROUP_ID_RE.test(id) || !TAG_RE.test(name) || !TAG_COLORS.includes(color)) continue;
    if (ids.has(id) || names.has(name.toLowerCase())) continue;
    ids.add(id); names.add(name.toLowerCase());
    out.push({ id, name, color });
    if (out.length >= MAX_TAG_GROUPS) break;
  }
  return out;
}

// A devtags document made safe: the stored one, or a backup's (PUT
// /api/v1/backup). Junk entries are dropped one by one, never the whole doc.
function cleanDevTags(raw) {
  if (!raw || typeof raw !== "object") return structuredClone(EMPTY_DEVTAGS);
  // Accepts the original {name: color} shape as well, so an existing
  // document keeps working without a migration step.
  const src = Array.isArray(raw.tags)
    ? raw.tags
    : Object.entries(raw.tags || {}).map(([name, color]) => ({ name, color }));
  const groups = cleanGroups(raw.groups);
  const gids = new Set((groups || DEFAULT_TAG_GROUPS).map((g) => g.id));
  const tags = [];
  const seen = new Set();
  for (const t of src) {
    if (!t || typeof t !== "object") continue;
    const name = String(t.name || ""), color = tagColor(t.color, t.group);
    if (!TAG_RE.test(name) || seen.has(name) || !TAG_COLORS.includes(color)) continue;
    seen.add(name);
    tags.push(gids.has(t.group) ? { name, color, group: t.group } : { name, color });
    if (tags.length >= MAX_TAGS) break;
  }
  // A stored `order` from the short-lived manual sort is simply not read, so
  // the next write drops it rather than needing a migration.
  const out = { tags, nodes: orderedNodes(raw.nodes, tags) };
  if (groups) out.groups = groups;
  // A public watcher's device labels, when there are any.
  const names = labelsOf(raw.names);
  if (names) out.names = names;
  return out;
}

// Tags are a LIST, not an object keyed by name, because their order is now
// something the owner sets and sees. Object key order is insertion order only
// for non-numeric keys — a tag called "2024" would silently jump to the front.
async function loadDevTags(env) {
  try {
    return cleanDevTags(await env.STATE.get(DEVTAGS_KEY, "json"));
  } catch (err) {
    // Same rule as settings: labels are decoration, and a broken document must
    // never take the device list down with it.
    console.error(`devtags read failed, showing none: ${err.message || err}`);
    return structuredClone(EMPTY_DEVTAGS);
  }
}

// What every tag answer carries: the doc, with the categories in effect.
const tagsOut = (d) => ({ ok: true, ...d, groups: groupsIn(d) });

// Every node's tags, filtered to ones that still exist and sorted into the
// global order. Done in one place so a reorder cannot leave some rows sorted
// one way and some another.
function orderedNodes(rawNodes, tags) {
  const rank = new Map(tags.map((t, i) => [t.name, i]));
  const nodes = {};
  for (const [id, list] of Object.entries(rawNodes || {})) {
    if (!Array.isArray(list)) continue;
    const kept = [...new Set(list.map(String))]
      .filter((t) => rank.has(t))
      .sort((a, b) => rank.get(a) - rank.get(b))
      .slice(0, MAX_TAGS_PER_NODE);
    if (kept.length) nodes[String(id)] = kept;
  }
  return nodes;
}

const LABEL_MAX = 63;
function labelsOf(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [id, v] of Object.entries(raw)) {
    const name = typeof v === "string" ? v.trim() : "";
    if (isId(id) && name && name.length <= LABEL_MAX) out[id] = name;
  }
  return Object.keys(out).length ? out : null;
}

// Rename on a public watcher: a Pingaling-only label. The source's
// own name, or an empty one, takes the label away.
async function labelRename(env, body) {
  const id = String(body.id || "");
  const name = String(body.name || "").trim();
  if (!isId(id)) return Response.json({ detail: "unknown device" }, { status: 400 });
  if (name.length > LABEL_MAX) return Response.json({ detail: "that name is too long" }, { status: 400 });
  const [box, current] = await Promise.all([storedNodes(env, null, { raw: true }), loadDevTags(env)]);
  const own = box && box.nodes && box.nodes[id];
  if (!own) return Response.json({ detail: "unknown device" }, { status: 400 });
  const names = { ...(current.names || {}) };
  if (!name || name === own.name) delete names[id]; else names[id] = name;
  if (JSON.stringify(names) !== JSON.stringify(current.names || {})) {
    const next = { ...current };
    if (Object.keys(names).length) next.names = names; else delete next.names;
    await saveDevTags(env, next);
  }
  return Response.json({ ok: true, name: names[id] || own.name || `node ${id}` });
}

async function saveDevTags(env, next) {
  await env.STATE.put(DEVTAGS_KEY, JSON.stringify(next));
}

const SETTINGS_KEY = "settings";
const LEVELS = ["Critical", "Time-sensitive", "Active"];
const SCHED_VALUES = {
  interval: ["15 min", "30 min", "1 hour", "2 hours"],
  // Only minutes the folded uptime cron ticks on can ever fire.
  time: ["6:03 AM", "7:03 AM", "7:33 AM", "9:03 AM"],
  // a22 (1.3): how long a device is off before Device offline goes (AFTER_MS).
  after: ["5 min", "10 min", "30 min", "1 hour"],
};

function defaultSettings(env) {
  // The demo watcher (App Review 2.1(a), 1.3): a22 watches dns-pi until a list is saved, so "Demo: a device goes
  // offline" has a real alert to send.
  const demo = isPublic(env) && cfg(env).kind === "demo";
  return {
    v: 1,
    alerts: Object.fromEntries(
      alertTable(env).map((a) => [a.id, {
        // Every row starts on but one the table says starts off (the public
        // a6, a morning ping nobody asked for).
        on: a.on !== false, title: a.title, msg: a.msg, level: a.level, chan: a.chan, schedval: a.schedval || "",
        ...(a.nodes ? { nodes: [...a.nodes] } : {}),
        ...(demo && a.id === DEV_ROW ? { nodes: [...DEMO_DEV_PICKS] } : {}),
      }]),
    ),
    channels: { ...channelDefaults(env) },
    emailTo: env.EMAIL_TO,
  };
}

// A stored record may be partial or from an older shape; defaults always win
// where it is silent, so a half-written document can never mute an alert.
function mergeSettings(env, stored) {
  const base = defaultSettings(env);
  const ALERT_BY_ID = alertById(env);
  if (!stored || typeof stored !== "object") return base;
  for (const id of Object.keys(base.alerts)) {
    const s = stored.alerts && stored.alerts[id];
    if (s && typeof s === "object") base.alerts[id] = { ...base.alerts[id], ...s };
    // A saved copy of a retired default (ALERT_DEFAULTS `was`) is the default,
    // not the owner's own text: fire() leaves it out, and the row shows today's.
    if ((ALERT_BY_ID[id].was || []).includes(base.alerts[id].msg)) base.alerts[id].msg = ALERT_BY_ID[id].msg;
    // A picked-node list that is not a list is treated as never saved.
    if (ALERT_BY_ID[id].nodes && !Array.isArray(base.alerts[id].nodes)) base.alerts[id].nodes = [...ALERT_BY_ID[id].nodes];
  }
  if (stored.channels) for (const c of chanIds(env)) if (typeof stored.channels[c] === "boolean") base.channels[c] = stored.channels[c];
  if (typeof stored.emailTo === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(stored.emailTo)) base.emailTo = stored.emailTo;
  return base;
}

// Fail open for RENDERING and for the cron: a settings read that breaks must
// never silence a real alert. But a failed-open read must never become the base
// of a write — merging a patch onto defaults and saving that would silently
// reset every other setting — so writers pass strict:true and get the throw.
async function loadSettings(env, strict = false) {
  try {
    return mergeSettings(env, await env.STATE.get(SETTINGS_KEY, "json"));
  } catch (err) {
    if (strict) throw err;
    console.error(`settings read failed, using defaults: ${err.message || err}`);
    return defaultSettings(env);
  }
}

// Titles and messages become push and email payloads, so they are bounded and
// type-checked here rather than trusted because the page sent them.
function applyPatch(env, current, patch, allowed, opts = {}) {
  const ALERT_BY_ID = alertById(env);
  const next = { ...current, alerts: { ...current.alerts }, channels: { ...current.channels } };
  const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : null);
  const CHANS = chanIds(env);
  // The public Edit has the schedule and Watch only: titles, messages, levels
  // and Send to are not the page's to change.
  const pub = isPublic(env);

  if (patch && patch.alerts && typeof patch.alerts === "object") {
    for (const [id, p] of Object.entries(patch.alerts)) {
      if (!Object.hasOwn(ALERT_BY_ID, id) || !p || typeof p !== "object") continue;
      const a = { ...next.alerts[id] };
      if (typeof p.on === "boolean") a.on = p.on;
      if (!pub) {
        const title = str(p.title, 64);
        if (title) a.title = title;                       // never savable empty
        const msg = str(p.msg, 300);
        if (msg !== null) a.msg = msg;
        if (LEVELS.includes(p.level)) a.level = p.level;
      }
      const isApp = (c) => c === "app" || c.startsWith("app:");
      if (opts.appIds) {
        // PATCH /api/v1/alerts: the app's Send to, devices one by one,
        // every entry one this watcher has.
        if (typeof p.chan === "string") {
          a.chan = p.chan.split(",").filter((c) => (isApp(c) ? c === "app" || opts.appIds.has(c.slice(4)) : CHANS.includes(c))).join(",");
        } else if (pub && p.on === true && !hasApp(a.chan)) {
          // Switched on in the app with no Send to: a row the old switch
          // silenced goes to every app device, as the page's switch does
          // (else a6 read on while reaching nobody).
          a.chan = "app";
        }
      } else if (pub) {
        // The public page has no Send to: a row it saves on goes to every app
        // device, so switching one back on always sends again. A row the API
        // gave a device list keeps it. Any chan it posts is ignored.
        if (a.on !== false && !hasApp(a.chan)) a.chan = "app";
      } else if (typeof p.chan === "string") {
        // The personal page's Send to has no app switch: what the app set
        // there stays (add, don't replace).
        const asked = p.chan.split(",").filter(Boolean);
        const cur = String(a.chan || "").split(",").filter(isApp);
        const app = asked.includes("app") ? (cur.length ? cur : ["app"]) : cur;
        a.chan = [...asked.filter((c) => !isApp(c) && CHANS.includes(c)), ...app].join(",");
      }
      const kind = ALERT_BY_ID[id].sched;
      if (kind && SCHED_VALUES[kind].includes(p.schedval)) a.schedval = p.schedval;
      // Picked devices, for the alerts that have them: node ids (headscale's
      // numbers or Tailscale's nodeId, ids.js), deduplicated and capped. An
      // empty list is a real choice (watch nothing) and is kept.
      if ((ALERT_BY_ID[id].nodes || ALERT_BY_ID[id].picks) && Array.isArray(p.nodes)) {
        a.nodes = [...new Set(p.nodes.map(String).filter(isId))].slice(0, maxPicks(id));
      }
      // a20 (1.3): the container names it ignores. An empty list is a real choice (ignore none) and is kept.
      if (id === "a20" && Array.isArray(p.ignore)) a.ignore = ignoreList(p.ignore);
      // a20's list (1.3 build): `read` lets the helper read the containers without the alerts; switching the
      // alerts on reads them too, so it sets `read`, and the list stays once they're off again.
      if (id === "a20" && typeof p.read === "boolean") a.read = p.read;
      if (id === "a20" && a.on === true) a.read = true;
      next.alerts[id] = a;
    }
  }
  if (patch && patch.channels && typeof patch.channels === "object") {
    for (const c of CHANS) if (typeof patch.channels[c] === "boolean") next.channels[c] = patch.channels[c];
  }
  if (patch && Array.isArray(allowed) && allowed.includes(patch.emailTo)) next.emailTo = patch.emailTo;
  return next;
}

const INTERVAL_MS = { "15 min": 15, "30 min": 30, "1 hour": 60, "2 hours": 120 };
const MAX_PICKED_NODES = 16;
// a22 (1.3) keeps up to 32 devices: still a small settings doc.
export const MAX_DEV_PICKS = 32;
export const maxPicks = (id) => (id === DEV_ROW ? MAX_DEV_PICKS : MAX_PICKED_NODES);

export function repeatMs(settings) {
  const v = settings.alerts.a2 && settings.alerts.a2.schedval;
  return (INTERVAL_MS[v] || 30) * 60 * 1000;
}

// "6:03 AM" -> {hour: 6, minute: 3}. Returns null for anything unparseable so
// the caller can fall back rather than firing at a garbage time.
export function parseTimeOfDay(s) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(s || "").trim());
  if (!m) return null;
  let hour = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) hour += 12;
  return { hour, minute: Number(m[2]) };
}

// Sends one alert to whatever destinations the settings say, honoring the
// master switches. `detail` is the generated part — failing checks, how long it
// has been down — and is never user-editable.
//
// FAIL OPEN is the rule that outranks everything else here: loadSettings()
// already returns defaults if KV is unreadable, and an alert with no stored
// record keeps its default. A settings bug must never silence a real outage.
// One alert's settings, or its defaults when none are saved.
export function alertSettings(env, settings, id) {
  const def = alertById(env)[id];
  return (settings.alerts && Object.hasOwn(settings.alerts, id) && settings.alerts[id]) || {
    on: true, title: def.title, msg: def.msg, level: def.level, chan: def.chan,
  };
}

// The stock message is a description of the alert, not a good notification
// body, so it is used only once someone has actually customized it. An
// untouched alert therefore reads exactly as it did before settings existed.
export function alertBody(env, id, a, detail) {
  const lead = a.msg && a.msg !== alertById(env)[id].msg ? a.msg : "";
  return [lead, detail].filter(Boolean).join("\n\n");
}

// `title` replaces the alert's own for one send — a9's recovery is the same
// row as its offline alert, and "Exit node offline" would be the wrong headline
// on it. `tag` lets a later push replace an earlier one where the browser
// honors it (iOS does not). `url` is where a tap goes, sheetUrl() for the
// sheet the alert is about; `barkUrl` overrides it for Bark alone, whose tap
// can re-run the check (a web push tap must land on the dashboard, see pageUrl).
// `badge` adds one to the app icon's count (SW_JS): true for an alert that
// wants you, false for a recovery, a reminder or a report. `urgency` and `ttl`
// go to the push service (sendPush): "high" for an outage. `state`, the
// tick's, keeps whether web push reached anyone (notePush); tests pass none.
// `bark` in the result is false when Bark was wanted and failed;
// `barkFailed` names the phones it failed for. `event` is what happened, for
// the app channel: buildEvent (alerts.js) makes the app's words
// from it, which is all the public edition sends; `detail` and `title` are
// the personal channels' words.
export async function fire(env, settings, id, { detail, url, barkUrl, emoji, subject, title, tag, badge = true, urgency, ttl, state, event }) {
  // A row the table here does not have (the public edition's has no relay
  // alert) sends nothing.
  if (!alertById(env)[id]) {
    console.log(`alert ${id}: not on this watcher`);
    return { ok: true, detail: "absent" };
  }
  // What happened, for "While you were away", whether or not
  // this row is switched on: facts, not notifications.
  if (state && event && isPublic(env)) noteEvents(state, event, Date.now());
  const a = alertSettings(env, settings, id);
  if (!a.on) {
    console.log(`alert ${id}: muted by settings`);
    return { ok: true, detail: "muted" };
  }

  const body = alertBody(env, id, a, detail);
  const want = String(a.chan || "").split(",").filter(Boolean);
  const on = settings.channels || channelDefaults(env);
  const parts = [];
  let bark;
  let barkFailed;

  const head = title || a.title;
  const bk = extra(env, "bark");
  if (bk && bk.barkWanted(settings, a)) {
    const r = await bk.push(env, { emoji: emoji || "", title: head, message: body, level: bk.BARK_LEVEL[a.level] || "active", url: barkUrl || url });
    bark = r.ok;
    barkFailed = r.failed;
    parts.push(`bark:${r.detail}`);
  }
  const em = extra(env, "email");
  if (em && want.includes("email") && on.email) {
    const r = await em.sendEmail(env, settings.emailTo || env.EMAIL_TO, subject || subjectFor(head), body);
    parts.push(`email:${r.ok ? "ok" : r.detail}`);
  }
  const wp = extra(env, "webpush");
  if (wp && want.includes("push") && on.push && wp.ready(env)) {
    const r = await wp.pushToAll(env, await wp.loadSubs(env), {
      title: head, body, url: url || pageUrl(), tag: tag || id, badge, urgency, ttl,
    }, Date.now());
    if (state) wp.notePush(state, r, Date.now());
    parts.push(`push:${r.ok ? "ok" : r.detail}`);
  }
  // This iPhone: one event, handed to the app channel. Its
  // master switch is on unless switched off (a deploy whose channels predate
  // it has none saved).
  // Each device gets the words in its own zone and clock (rebuild), and the
  // badge counts what is open once this has happened (state).
  // The personal watcher keeps its own words in the app too:
  // its title and message, sealed like any other.
  if (hasApp(a.chan) && on.app !== false && event) {
    const now = Date.now();
    const own = isPublic(env) ? null : { title: head, body };
    const build = (c) => { const e = buildEvent(id, event, now, c); return e && own ? { ...e, ...own } : e; };
    const evt = build(conf());
    if (evt) {
      const r = await sendToApp(env, null, evt, {
        to: appTargets(a.chan), state, rebuild: build,
        live: event.failing ? { failing: event.failing, priority: event.laPriority } : undefined,
      });
      parts.push(`app:${r.ok ? "ok" : r.detail}`);
    }
  }
  // Slack, Discord or a webhook (hooks.js): after the phone's, and nothing here can cost the phone its alert.
  // Not another tool's alert (a21): Ping the crew pointed at an incoming link would loop.
  if (isPublic(env) && event && cfg(env).kind !== "demo" && !String(event.type).startsWith("inbox.")) {
    try {
      const evt = buildEvent(id, event, Date.now(), conf());
      // A webhook's `state` and `name` (1.3), from what the alert is about.
      if (evt) await sendHooks(env, { ...evt, ...hookFacts(event, conf()) });
    } catch (err) {
      console.error(`hooks: ${err.name || "failed"}`);
    }
  }
  // Surfaced so `wrangler tail` shows what each alert actually reached during a
  // real outage. A send that failed silently is the ntfy bug all over again.
  console.log(`alert ${id}: ${parts.join(" ") || "no destinations enabled"}`);
  return { ok: true, detail: parts.join(" "), bark, barkFailed };
}

// Every test sends for real, FROM the Worker, and reports what actually
// happened per destination. A rejected send must never read as success —
// that is the whole lesson of the ntfy 429s.
async function runTest(env, settings, kind, id, user, state, nodes) {
  const on = settings.channels;
  // The recap's test is the month so far, which says more than its description.
  const testBody = kind === "alert" && id === "a11" && state ? recapText(state, monthKey(Date.now()), Date.now()) : "";
  // Deduplicated: a stored chan of "bark,bark" would otherwise send twice.
  // A public row's test always goes to the app, its one destination (the
  // page has no Send to), whatever the row's switch: a row that is off, or
  // that the old switch silenced, still has a test to send.
  const want = kind === "channel"
    ? [{ c1: "push", c2: "email", c3: "bark" }[id]].filter(Boolean)
    : (Object.hasOwn(settings.alerts, id)
        ? isPublic(env) ? ["app"] : [...new Set(String(settings.alerts[id].chan || "").split(",").filter(Boolean).map((c) => (c.startsWith("app:") ? "app" : c)))]
        : []);
  if (!want.length) return { ok: false, detail: kind === "channel" ? "unknown destination" : "this alert has no destinations — nothing to test" };

  const a = (Object.hasOwn(settings.alerts, id) && settings.alerts[id])
    || { title: "🔔 Destination test", msg: extra(env, "classic") ? extra(env, "classic").TEST_MSG : "Test ping from your watcher.", level: "Active" };
  const parts = [];
  let allOk = true;
  // "Nothing failed" is not the same as "something was sent". Without this, an
  // alert whose only destination is switched off reports Sent ✓ having sent
  // nothing — the exact failure this button exists to make impossible.
  let attempted = 0;

  for (const c of want) {
    // The channel toggle is a master switch: off means nothing goes out that
    // way, even though the alert row still lists it.
    if (kind === "alert" && (c === "app" ? on.app === false : !on[c])) { parts.push(`${c}: skipped (turned off in Where alerts go)`); continue; }

    if (c === "bark") {
      const bk = extra(env, "bark");
      if (!bk) { parts.push("bark: not on this watcher"); allOk = false; continue; }
      attempted++;
      const r = await bk.push(env, { emoji: "", title: `${a.title} · test`, message: testBody || a.msg || "Test.", level: bk.BARK_LEVEL[a.level] || "active", url: pageUrl() });
      // Each phone by name once there is more than one.
      parts.push(`bark: ${r.results.length > 1
        ? r.results.map((p) => `${p.name} ${p.ok ? "sent" : `FAILED — ${p.detail}`}`).join(", ")
        : r.ok ? "sent" : `FAILED — ${r.detail}`}`);
      allOk = allOk && r.ok;
    } else if (c === "email") {
      const em = extra(env, "email");
      if (!em) { parts.push("email: not on this watcher"); allOk = false; continue; }
      attempted++;
      const r = await em.sendEmail(env, settings.emailTo, subject(`test — ${a.title}`), `${testBody || a.msg || "Test."}\n\nSent from the deployed Worker, so a copy arriving proves the real path.`);
      parts.push(`email: ${r.ok ? `sent to ${settings.emailTo}` : `FAILED — ${r.detail}`}`);
      allOk = allOk && r.ok;
    } else if (c === "app") {
      // This iPhone: the row's own title and sample body, as
      // a Send test is. The relay's refusal word for word.
      attempted++;
      const now = Date.now(), list = nodes && nodes.nodes;
      const evt = testEvent(id, now, conf(), list);
      const to = appTargets(settings.alerts[id].chan) || (isPublic(env) ? "all" : null);
      const r = evt ? await sendToApp(env, null, evt, { to, rebuild: (c) => testEvent(id, now, c, list) })
        : { ok: false, detail: "this row has no test" };
      // "Your devices" (1.3.7): every paired iPhone, iPad and Mac.
      parts.push(`Your devices: ${r.ok ? "sent" : APP_WORDS[r.detail] || r.detail}`);
      allOk = allOk && r.ok;
    } else if (c === "push") {
      const wp = extra(env, "webpush");
      if (!wp) {
        parts.push("push: not on this watcher");
        allOk = false;
      } else if (!wp.ready(env)) {
        parts.push(wp.NOT_READY);
        allOk = false;
      } else {
        attempted++;
        const mine = Object.fromEntries(Object.entries(await wp.loadSubs(env)).filter(([, s]) => s.user === user));
        // Badged like a real alert, so a test also shows the icon's count.
        const r = await wp.pushToAll(env, mine, {
          title: `${a.title} · test`,
          body: testBody || a.msg || "Test.",
          url: pageUrl(),
          tag: `test-${id}`,
          badge: true,
        }, Date.now());
        parts.push(`push: ${r.detail}`);
        allOk = allOk && r.ok;
      }
    }
  }
  return { ok: allOk && attempted > 0, detail: parts.join(" · ") || "nothing to send" };
}

// The app channel's own reasons, as a Send test says them on the page; the
// relay's words are shown as they are.
const APP_WORDS = {
  not_registered: "no iPhone or iPad is set up for alerts yet",
  not_in_send_to: "this alert isn't sent to any iPhone or iPad",
  app_too_old: "pingaling on it needs an update for this alert",
  not_unlocked: "pingaling Pro isn't unlocked on it yet",
  notifications_off: "notifications are off on it",
  ticket_expired: "open pingaling on it to keep alerts on",
  relay_unreachable: "the relay isn't answering, so it will try again",
  held: "held for the next check",
};

// The facts behind "While you were away": the last 50
// things that happened, newest last, in the state the cron writes anyway on
// the tick an alert goes out.
// a22's off and back (1.3) are the same facts as a9's: a device off, a device on (a device is in one row or the other).
const EVENT_KIND = { "server.down": "server-down", "server.up": "server-up", "node.offline": "device-off", "node.online": "device-on",
  "device.offline": "device-off", "device.online": "device-on", "node.new": "new-device", release: "update", "key.expiring": "key-expiring" };
function noteEvents(state, event, now) {
  const kind = EVENT_KIND[event.type];
  if (!kind) return;
  const name = conf().name;
  const add = [];
  if (event.type === "server.down") add.push({ at: event.since || now, kind, name });
  else if (event.type === "server.up") add.push({ at: event.until || now, kind, name, ms: (event.until || now) - (event.since || now) });
  else if (event.type === "release") add.push({ at: now, kind, name: event.pkg === "helper" ? "pingaling helper" : event.pkg, version: event.new, ...(event.devices ? { devices: event.devices.map((d) => d.name) } : {}) });
  else if (event.type === "key.expiring") add.push({ at: now, kind, name: event.api ? "headscale API key" : event.name, expires: event.expires });
  else for (const n of event.nodes || []) {
    add.push(kind === "device-off" ? { at: n.since || now, kind, name: n.name, id: String(n.id) }
      : kind === "device-on" ? { at: n.until || now, kind, name: n.name, id: String(n.id), ms: (n.until || now) - (n.since || now) }
        : { at: now, kind, name: n.name, id: String(n.id) });
  }
  const list = Array.isArray(state.events) ? state.events : [];
  // The "off" event learns how long it lasted when its "back" arrives;
  // every event has an ms, null while it isn't known.
  for (const e of add) {
    if (e.kind === "server-up" || e.kind === "device-on") {
      const off = e.kind === "server-up" ? "server-down" : "device-off";
      const was = [...list].reverse().find((x) => x.kind === off && x.ms == null && (off === "server-down" || x.id === e.id));
      if (was) was.ms = e.ms;
    }
    if (!("ms" in e)) e.ms = null;
  }
  state.events = [...list, ...add].slice(-50);
}

// One settings write through a function that changes a copy (the API's
// Send to and devices), written only when it changed. Strict read, as every
// writer's is (loadSettings).
// `by`: who changed it ("app", or "watcher" for a22's one move on upgrade, moveDevPicks).
async function editSettings(env, fn, opts) {
  const current = await loadSettings(env, true);
  const copy = structuredClone(current);
  const next = fn(copy) || copy;
  if (JSON.stringify(next) !== JSON.stringify(current)) {
    await env.STATE.put(SETTINGS_KEY, JSON.stringify({ ...next, updatedBy: (opts && opts.by) || "app", updatedAt: Date.now() }));
  }
  return next;
}

// Alerts settings' rows for this network, as the page, the API and the state count them.
function alertRows(env, settings, box, src) {
  return isPublic(env) ? publicRows(env, settings, box, src) : alertTable(env).map((a) => ({ ...a, ...settings.alerts[a.id] }));
}

// What appapi.js uses of the core.
// runUptime: the demo's "start an outage" runs one check at once.
const CORE = {
  loadState, loadedRecent, loadSettings, applyPatch, editSettings, storedNodes, probeAll, checksFor, watched, installedVersion,
  isNewer, parseVersion, exitWatch, a9Speaks, alertRows, shortOrg, addrKey, viaNodes, runUptime, uptimeSheet, upkeepItems,  connInfo, liveDevices,
  notFound, receiveReport, loadBoxNodes, selfNode, serverPlace, vitalsView, linksAndBeats, recapEvent, monthKey,
  // a38's Send test (1.3.36): the week so far.
  weekRecapEvent, weekKey,
  inboxAndRecs, sendInbox,
  loadDevTags, saveDevTags, cleanDevTags, groupsIn, MAX_TAGS, MAX_TAG_GROUPS,
  // a22 (1.3): its row id, its "after" menu and each row's most picks (PATCH /api/v1/alerts, the backup).
  DEV_ROW, SCHED_VALUES, maxPicks,
  // I'm on it (1.3.6): a1's own switch and devices, for who's told.
  alertSettings,
  // a12 at once for a one-time key made here.
  sayKeyMade,
  // Longer trends (1.3.7): an hour's reading, as the trend rows take it.
  hourReading,
};

// /login in the app: one line, no form; the app signs in by itself.
const LOGIN_STUB = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pingaling</title></head><body style="background:#05070d;color:#9fb4ff;font:16px -apple-system,sans-serif"><p>Signing you in…</p></body></html>`;

// What a9's device picker offers, and whether the box is still reporting.
// Names come from the live device list, in its order; if headscale could not
// be reached, from the box's own last report, so the picker still works.
function pickerModel(devices, box, coreDown) {
  const choices = devices.ok
    ? devices.nodes.map((n) => ({ id: n.id, name: n.name }))
    : Object.entries((box && box.nodes) || {}).map(([id, n]) => ({ id, name: n.name || `node ${id}` }));
  const age = box && box.at ? Date.now() - box.at : null;
  return {
    nodeChoices: choices,
    boxAt: box && box.at ? box.at : null,
    // Stale only counts while the box itself is up: when a1 says it is down,
    // of course it has stopped reporting, and a1 is already saying so.
    boxStale: age != null && age > BOX_STALE_MS && !coreDown,
  };
}

// "Tue 6 AM" this week, "Oct 6" before that; in the watcher's zone.
export function sinceText(ms, now = Date.now()) {
  return now - ms < 6 * 24 * 60 * 60 * 1000 ? weekdayHour(ms) : shortDay(ms);
}

function notifyModel(env, session, settings, subs, destinations, state, bark, box, src) {
  const wp = extra(env, "webpush"), bk = extra(env, "bark");
  return {
    ...(wp ? wp.notifyModel(env, session, subs, state) : {}),
    // a20 (containers, 1.3) and a22 (devices you pick, 1.3; its "after" menu is the app's) are the app's alone: not on the page.
    // a23 (Relay only, 1.3.2) too.
    // 1.3.4's a24, a25 and a26 too (an app that knows app134 only), 1.3.7's a37, and 1.3.8's a40, a41, a45, a46, a50-a53, a60 and a70.
    alerts: isPublic(env) ? publicRows(env, settings, box, src).filter((r) => r.id !== "a20" && r.id !== DEV_ROW && r.id !== RELAY_ROW && !APP134_ROWS.has(r.id) && r.id !== DISKFILL_ROW && r.id !== HP_ROW && r.id !== RULES_ROW && r.id !== SLOW_ROW && r.id !== GADGET_ROW && r.id !== CPU_ROW && r.id !== EXITIP_ROW && !CALLS_ALERTS.includes(r.id) && r.id !== BOOTDNS_ROW && r.id !== SIGNIN_ROW && r.id !== EXITS_ROW && r.id !== PR_ROW) : alertTable(env).map((a) => ({ ...a, ...settings.alerts[a.id] })),
    channels: settings.channels,
    emailTo: settings.emailTo,
    emailChoices: destinations,
    ...(bk ? bk.notifyModel(env, session, settings, bark) : {}),
    ...(isPublic(env) ? { pub: true, name: cfg(env).name, helperOnly: !!(box && box.source === "helper") } : {}),
  };
}

// The rows whose alerts name a plain helper's machine (their events' `box`, alerts.js buildEvent): named for it here too.
const BOX_NAMED = new Set(["a19", "a20", SSH_ROW, RESTART_ROW, HOT_ROW, DISKFILL_ROW]);
// a39 (1.3.36): the network it watches is the machine's own.
BOX_NAMED.add(GADGET_ROW);
// a40 (1.3.8): its CPU.
BOX_NAMED.add(CPU_ROW);
// a53 (1.3.8): its certificates' renewals.
BOX_NAMED.add(RENEW_ROW);
// a70 (1.3.8): its peer relay.
BOX_NAMED.add(PR_ROW);

// Alerts settings' rows on a public watcher: only those that apply to
// this network, each named as Alerts settings names it, ending with its emoji; a9 with the
// exit nodes it watches until a list is saved (`auto`).
function publicRows(env, settings, box, src) {
  const c = cfg(env);
  const devices = c.kind === "sites" ? false : c.kind !== "headscale" || !!(src && src.hsKey) || !!(box && box.nodes && Object.keys(box.nodes).length);
  // a4 only where the server has an admin page to check.
  const admin = checksFor(c).some((k) => k.key === "admin");
  // a15 once a check-in link exists (the demo always has two).
  const checkins = c.kind === "demo" || (c.checkins || []).length > 0;
  // a16 and a17 once a site or server is added (the demo always has five).
  const sites = c.kind === "demo" || (c.sitesAll || c.sites || []).length > 0;
  // a36 (1.3.7) once a site's Site DNS changed is on (the demo's Status page is).
  const sitedns = c.kind === "demo" || (c.sitesAll || c.sites || []).some((s) => s.dns === true);
  // a19 once a server helper has reported the server's health (the demo's made-up one has).
  const helper = !!(box && box.helperAt && box.health);
  // a34 (1.3.7) where the helper knows Headplane runs (its version, or its word on it); the demo's made-up one does.
  const headplane = c.kind === "demo" || !!(box && ((box.versions && box.versions.headplane) || (box.health && box.health.hpl)));
  // a35 (1.3.7) where the helper reads headscale's access rules (its report's `pol`); the demo's made-up one does.
  const rules = c.kind === "demo" || !!(box && box.health && box.health.pol);
  // a21 once an incoming link exists (the demo always has two).
  const inbox = c.kind === "demo" || (c.inbox || []).length > 0;
  // a23 (1.3.2) where the helper pings the devices: it does only from a server that is a device on its own tailnet,
  // which it names (`self`). The demo's made-up helper pings its devices.
  const pings = c.kind === "demo" || !!(box && box.helperAt && isId(box.self));
  // a19 and a20 about a plain helper's machine (1.3.26) are named for it; its SSH sign-ins, restarts, heat and disk
  // forecast too, as their alerts are (1.3.7). a5's and a11's Edit lines name it where
  // they say what its helper sees (alerts.js `say`); their titles stay the network's.
  const bc = boxConf(c, box);
  // a39 (1.3.36) where a helper lists the server's home-network gadgets; the demo's made-up one does.
  const gadgets = c.kind === "demo" || !!(box && box.helperAt && box.gadgets);
  // a70 (1.3.8) where a helper reads Tailscale's peer relay on its machine (its report's `pr`); the demo's made-up one does.
  const prelay = c.kind === "demo" || !!(box && box.health && box.health.pr);
  // a45 (1.3.8) where the helper looks at the MagicDNS boot trap (its report's `mdns`), and a46 where headscale signs
  // people in with OpenID (`oidc`); headscale's own servers. The demo's made-up helper does both.
  const hs = c.kind === "headscale" && !!(box && box.health);
  const bootdns = c.kind === "demo" || (hs && !!box.health.mdns);
  const oidc = c.kind === "demo" || (hs && !!box.health.oidc);
  // a60 (1.3.8) where the helper finds an exit node running on the server (its report's `ex`); the demo's made-up one does.
  const exitshere = c.kind === "demo" || !!(box && box.health && box.health.ex);
  return alertTable(env).filter((a) => rowApplies(a, { kind: c.kind, devices, admin, checkins, sites, helper, inbox, pings, nbServer: nbOwnServer(c), headplane, rules, sitedns, gadgets, bootdns, oidc, prelay, exitshere })).map((a) => {
    const rc = BOX_NAMED.has(a.id) ? bc : c;
    const mc = a.id === "a5" || a.id === "a11" ? bc : rc;
    const s = settings.alerts[a.id] || {};
    // No Send to on the page: a row reads on while it is on and reaches an app
    // device. One the old This iPhone switch silenced reads off, so it never
    // starts pinging unasked; switching it on gives it "app" (applyPatch).
    // Nothing is written here.
    const app = hasApp(s.chan ?? a.chan);
    const row = { ...a, ...s, on: (s.on ?? a.on) !== false && app, chan: app ? "app" : "", title: rowLabel(a, rc), msg: rowMsg(a, mc), level: a.level };
    // a22 (1.3) watches nothing until a list is saved (PICKED_ROWS), so it never has `auto`.
    if (a.picks && a.id !== DEV_ROW && !Array.isArray(settings.alerts[a.id] && settings.alerts[a.id].nodes)) Object.assign(row, { nodes: exitWatch(box), auto: true });
    return row;
  });
}

// Who the edge sees the request coming from. On the card it answers the
// question every other figure depends on: which network was just measured.
// With an exit node on, this is the exit node's ISP and city, which is exactly
// the distinction that once made a card on a plane describe the exit node's city.
//
// Also the dim "on Fiber ISP · Quillport" line in Devices, so the two always agree.
// The city is Cloudflare's geo-IP and is sometimes the next town over; the ISP
// is reliable.
function viaText(request) {
  const cf = (request && request.cf) || {};
  return netLabel(cf.asOrganization, cf.city || cf.region || cf.country || cf.colo || "");
}

// The same network as viaText, as the parts the page compares with a device's
// own: the THIS DEVICE row tells an exit node apart from the network it sits on.
// Where that network meets the internet, with its state or region for the
// Connection panel, where a town's name alone left you guessing which one.
// Abroad, the country comes too. Cloudflare's geo-IP, so sometimes the next
// town over, as with viaText.
function viaPlace(request) {
  const cf = (request && request.cf) || {};
  const where = [cf.city, cf.regionCode || cf.region].filter(Boolean).join(", ");
  if (cf.country && cf.country !== "US") return [where, cf.country].filter(Boolean).join(", ");
  return where || cf.country || "";
}

function viaNet(request) {
  const cf = (request && request.cf) || {};
  // lat/lon only choose which exit node the map draws a route to, when two
  // share this network's provider. `type` is netKind's word for it (1.3.43:
  // an exit's way out says what kind of network it is):
  // the app keeps it with an exit's learned way out.
  const asn = Number.isInteger(cf.asn) ? cf.asn : null;
  const type = cf.asOrganization || asn ? netKind(asn, cf.asOrganization) : null;
  return { org: shortOrg(cf.asOrganization), asn, ...(type ? { type } : {}), ...(latLon(cf.latitude, cf.longitude) || {}) };
}

// "Fiber ISP · Quillport", the one format for a network whoever looked it up:
// Cloudflare for this browser, the box for every device.
export function netLabel(org, where) {
  return [shortOrg(org), where].filter(Boolean).join(" · ");
}

// The network's everyday name, short enough for a line under a device name.
// Cloudflare hands back registry names — "Private Customer - AT&T Internet
// Services", "Cellco Partnership DBA Verizon Wireless", "Comcast Cable
// Communications, LLC" — and only the brand at the front means anything to the
// person reading. Trailing corporate and generic words come off one at a time,
// never the last word left, so an odd name shortens rather than vanishes.
const ORG_FILLER = /\s+(inc\.?|llc|l\.l\.c\.|ltd\.?|limited|corp\.?|corporation|company|co\.?|holdings?|group|enterprises?|internet|services?|communications?|cable|wireless|business|broadband|networks?|telecom(munications)?|online|usa|us)$/i;
export function shortOrg(raw) {
  let s = String(raw || "").split(" - ").pop().replace(/^.*\bDBA\s+/i, "").split(",")[0].trim();
  for (let prev = ""; s !== prev && /\s/.test(s);) {
    prev = s;
    s = s.replace(ORG_FILLER, "").trim();
  }
  // The registry's own name, never a brand swapped in for it: every device shows the real one
  // (a provider registered as Charter shows as Charter).
  return s.slice(0, 24);
}

function viaInfo(request) {
  // URI-encoded: a header is latin-1, and a raw "·" came back as "Â·".
  return encodeURIComponent(viaText(request));
}

function connInfo(request) {
  const cf = (request && request.cf) || {};
  const bits = [];
  if (cf.colo) bits.push(`via ${cf.colo}`);
  if (cf.asOrganization) bits.push(cf.asOrganization);
  if (cf.httpProtocol) bits.push(cf.httpProtocol);
  if (cf.tlsVersion) bits.push(cf.tlsVersion);
  return bits.join(" · ");
}

// The page's Sites & servers (1.1): the list as GET /api/v1/sites shows it
// and the summary /api/v1/state carries, from the same records. null when
// there are none.
function pageSites(c, recent, state, now) {
  const list = c.kind === "demo" ? DEMO_SITES : c.sites || [];
  if (!list.length) return null;
  const recs = (recent && recent.sites) || {};
  return { list: list.map((s) => siteView(s, recs[s.id], now, c)), sum: siteSummary(list, recs, now, state.siteHistory) };
}

async function renderDashboard(env, session, request, ctx) {
  // The demo's outage scene: Home during an outage, drawn from made-up
  // data, with no state written and nothing sent.
  const demoOutage = cfg(env).kind === "demo" && new URL(request.url).searchParams.get("demo") === "outage";
  const loaded = loadState(env);
  // Read once and shared by Devices and the map (devtags, boxnodes, source).
  const pub = isPublic(env);
  const tagsP = loadDevTags(env), boxP = pub ? loadBoxNodes(env) : null, srcP = pub ? loadSource(env) : null;
  const [results, liveDevices, storedState, recent, settings, subs, keyAt, destinations, logoBytes, devtags, storedBox, job, bark, src, reach] = await Promise.all([
    probeAll(env, RENDER_TIMEOUT_MS, demoOutage),
    loadDevices(env, session, RENDER_TIMEOUT_MS, pub ? { tags: tagsP, box: boxP, src: srcP } : {}),
    loaded,
    loadedRecent(env, loaded),
    loadSettings(env),
    extra(env, "webpush") ? extra(env, "webpush").loadSubs(env) : {},
    // Also refreshes the KV record the daily key-expiry alert reads.
    extra(env, "hslogin") && !session.app ? extra(env, "hslogin").recordKeyExpiry(env, session) : null,
    emailDestinations(env),
    // The personal edition's logo size times its page's network test; the public test pulls DL_BYTES.
    pub ? 0 : cachedLogoBytes(env),
    tagsP,
    storedNodes(env, null, { seen: loaded, tags: tagsP, box: boxP }),
    extra(env, "install") ? extra(env, "install").loadJob(env) : null,
    extra(env, "bark") ? extra(env, "bark").loadBark(env) : null,
    srcP,
    // Who alerts reach (the Alerts tile's and Alerts settings' warnings); the demo's
    // made-up watcher has no devices to warn about.
    isPublic(env) && cfg(env).kind !== "demo" ? appReach(env) : null,
  ]);
  if (liveDevices.rejected) return null;
  const demo = cfg(env).kind === "demo";
  const state = demo ? demoState(storedState, Date.now(), demoOutage) : storedState;
  const devices = demoOutage
    ? { ok: false, meta: "unavailable", title: "Can't reach headscale.", error: "No response in 10s.", hint: `The device list comes from ${cfg(env).name} itself, so it is unavailable while ${cfg(env).name} is down. The checks above keep going.` }
    : liveDevices;
  let box = demoOutage ? demoHelped(demoNodes(Date.now(), Date.now() - DEMO_OUTAGE_MS), cfg(env), Date.now(), true) : storedBox;
  // The version the daily run read from /version, where no helper says one.
  if (box && isPublic(env) && !(box.versions && box.versions.headscale)) box = { ...box, versions: { ...(versionExtra(state).versions || {}), ...(box.versions || {}) } };
  const { coreDown, adminDown } = heroFor(results);
  const { days, uptimePct, history, streakDays, bestDays } = buildHistory(state);
  const now = Date.now();
  // Inside the app: no web push, Bark or loss test there. The leak
  // test stays (What sites see).
  const app = inApp(request);
  const x = pageExtras(env);
  if (app) Object.assign(x, { webpush: null, bark: null, turn: null });
  // The certificate's expiry: the phone's reading on a public watcher
  // (POST /api/v1/cert), Certificate Transparency's on the personal one.
  const certAt = isPublic(env) ? (cfg(env).cert && cfg(env).cert.notAfter) || state.certNotAfter || null : state.certNotAfter;
  // The public key clock: the API key the watcher reads headscale with
  // (state.src.hsKey, the first tick's read and the daily run's), where the
  // personal page's is the key its owner signs in with (hslogin).
  const keyClock = keyAt || (isPublic(env) && state.src && state.src.hsKey && state.src.hsKey.at) || null;

  const page = dashboardPage({
    x,
    inApp: app,
    // Weather through the app's bridge, where the watcher fetches none.
    wxBridge: app && !x.openmeteo,
    watcherRow: isPublic(env) || app ? { version: WATCHER_VERSION, host: hostKind(env), install: installKind(env) } : null,
    helperRow: helperRowOf(env, box),
    tzUnset: isPublic(env) && !cfg(env).tzSet,
    build: buildId(env),
    user: session.user,
    degraded: session.degraded,
    checks: toChecks(results),
    recent: (recent && recent.samples) || {},
    coreDown,
    adminDown,
    // A public watcher counts from the first failed check, as Server down
    // and /api/v1/state's failingSince do (1.0.9); the personal edition's counts from the alert.
    coreSince: (isPublic(env) && state.core.firstFailAt) || state.core.since || Date.now(),
    adminSince: (isPublic(env) && state.admin.firstFailAt) || state.admin.since || Date.now(),
    coreAlerted: !!state.core.down,
    lastCron: (recent && recent.at) || null,
    devices,
    days,
    uptimePct,
    history,
    versions: isPublic(env) ? withHelperUpdate(env, withUpdateSteps(buildVersions(state, box, job, null, watched(env, box)), state, box), box, now) : buildVersions(state, box, job, extra(env, "install"), watched(env)),
    canInstall: extra(env, "install") ? extra(env, "install").isOwner(env, session) : false,
    // The box's health (personal), or the server helper's (vitals.js), as
    // the Uptime sheet's tiles and Upkeep's rows draw it.
    health: extra(env, "box") ? extra(env, "box").healthModel(box, now) : serverVitals(env, box, now),
    vitals: isPublic(env) ? vitalsView(env, box, now) : null,
    // Sites & servers (1.1): each one as GET /api/v1/sites has it, and
    // /api/v1/state's summary, for Health's verdict and the Sites sheet.
    sites: isPublic(env) ? pageSites(cfg(env), recent, state, now) : null,
    relay: extra(env, "relay") ? extra(env, "relay").relayView(box, state.relay, now) : null,
    adminUrl: adminUrl(),
    notify: { ...notifyModel(env, session, settings, subs, destinations, state, bark, box, src), ...pickerModel(devices, box, coreDown), ...(reach ? { reach: reachText(reach, now) } : {}) },
    certDays: certAt ? daysUntil(certAt, now) : null,
    certNotAfter: certAt,
    certCheckedAt: state.certCheckedAt || null,
    keyDays: keyClock ? daysUntil(keyClock, now) : null,
    keyAt: keyClock,
    warnDays: EXPIRY_WARN_DAYS,
    // The from-this-device test times a real transfer, so the page needs to
    // know how many bytes it is pulling to turn elapsed time into a rate.
    // The demo's server is made up (hs.example.net answers no one), so its
    // test times the watcher alone, as a Tailscale tailnet's does.
    probeUrl: cfg(env).kind === "demo" ? "" : cfg(env).host,
    // The public test pulls /nettest?dl; the personal edition's pulls its logo.
    probeBytes: isPublic(env) ? DL_BYTES : logoBytes,
    devtags,
    tagColors: TAG_COLORS,
    maxTagsPerNode: MAX_TAGS_PER_NODE,
    streakDays,
    bestDays,
    ...respTrends(recent),
    conn: connInfo(request),
    via: viaText(request),
    viaNet: viaNet(request),
    viaNodes: await viaNodes(env, request, box, src),
    place: viaPlace(request),
    relayOrigin: RELAY_ORIGIN,
    // The weather rides on the Devices rows, so a page without them (the
    // last-known map) does not wait on it.
    nets: devices.ok ? await netsWithWeather(env, box, request, ctx) : boxNets(box, relayPeersOf(env, box)),
    lastKnown: devices.ok ? null : boxLast(box, selfNode(env, box)),
    // The server's dot, for the devices that have no place.
    mapServer: isPublic(env) ? mapServer(cfg(env), box) : null,
    // The page names the providers the leak test reports (What sites see) by
    // the same rule as shortOrg.
    orgFiller: ORG_FILLER.source,
  });
  // accepted: headscale took the session's key on this load, which is what
  // lets the route renew the session (readSession).
  return { page, accepted: devices.ok };
}

const handlers = {
  async fetch(request, env, ctx) {
    await loadConfig(env);
    const url = new URL(request.url);
    const path = url.pathname;

    // The token routes, and workers.dev answering nothing else (checktoken).
    const ct = extra(env, "checktoken");
    if (ct) {
      const r = await ct.route(env, request, url);
      if (r) return r;
    }

    // Check-in links (checkins.js): /c/<secret>, called by backups and cron jobs.
    if (path === "/c" || path.startsWith("/c/")) {
      if (!isPublic(env)) return notFound();
      return (await checkinRoute(env, request, url, { links: cfg(env).checkins, demo: cfg(env).kind === "demo" })) || notFound();
    }

    // Incoming links (inbox.js): /in/<secret>, posted to by another tool (Uptime Kuma, Home Assistant, a script).
    if (path === "/in" || path.startsWith("/in/")) {
      if (!isPublic(env)) return notFound();
      const c = cfg(env);
      return (await inboxRoute(env, request, url, { links: c.inbox, demo: c.kind === "demo", quiet: !!maintNow(c), send: (l, m) => sendInbox(env, l, m) })) || notFound();
    }

    // The watcher API: its own JSON answers, 404s included.
    if (path === "/api/v1" || path.startsWith("/api/v1/")) return appApi(request, env, ctx, CORE);

    // The server helper's routes (helper.js), each with its own code or token.
    if (path === "/helper" || path.startsWith("/helper/")) return (await helperRoute(request, env, url, CORE)) || notFound();

    if (!knownPath(env, path)) return notFound();

    if (path === "/logo.png" || path === "/logo.svg") return logoFile(env, path);
    if (path.startsWith("/fonts/")) return fontFile(path);

    // The box's node report (see receiveBoxReport). No session: the box has
    // none. A wrong or missing token gets the same flat 404 as a scanner, so
    // the route does not exist to anyone without it.
    if (path === "/box/nodes") return extra(env, "box").route(env, request);

    // The Home Screen app's manifest, service worker and icons (webpush).
    const wpr = extra(env, "webpush");
    if (wpr) {
      const r = wpr.publicRoute(env, path);
      if (r) return r;
    }

    const missing = missingSecrets(env);
    if (missing.length) {
      return html(`<pre>${esc(conf().appName)} is missing ${esc(missing.join(" and "))}.
Set with: npx wrangler secret put ${esc(missing[0])}</pre>`, 500);
    }

    if (path === "/logout") {
      return withCookies(redirect("/login"), clearCookies());
    }

    if (path === "/login") {
      // In the app there is no sign-in page: it signs in again by itself
      // (POST /api/v1/session) whenever the cockpit lands here.
      if (inApp(request)) return html(LOGIN_STUB, 401);
      const hl = extra(env, "hslogin");
      if (request.method !== "POST") {
        return (await readLiveSession(env, request)) ? redirect("/") : html(loginPage(hl ? {} : { link: true }));
      }
      if (hl) return hl.login(env, request, url);
      // A public watcher's browser sign-in: the watcher link, or its key.
      const r = await linkLogin(env, request, url);
      if (r.ok) return redirect("/", { "set-cookie": r.cookie });
      return html(loginPage({ link: true, error: r.error }), r.status);
    }

    const session = await readLiveSession(env, request);
    if (!session) return path === "/" ? redirect("/login") : notFound();

    if (path === "/") {
      const dash = await renderDashboard(env, session, request, ctx);
      if (!dash) return withCookies(html(loginPage({ error: extra(env, "hslogin").KEY_REFUSED }), 401), clearCookies());
      const renewed = dash.accepted || session.moved ? await session.renew() : null;
      const res = html(dash.page, 200, renewed ? { "set-cookie": renewed } : {});
      // A session read from pl_session: set again as __Host-pl_session above, and the old one cleared.
      return session.moved ? withCookies(res, [cookieHeader("", 0, APP_COOKIE)]) : res;
    }

    // Check now. Like the token route, it deliberately does not touch alert
    // state: a poke from the page must not reset a failure streak.
    if (path === "/check" && request.method === "POST") {
      const [results, state] = await Promise.all([
        probeAll(env),
        loadState(env),
      ]);
      const { coreDown, adminDown, tone } = heroFor(results);
      const bad = results.filter((r) => !r.ok);
      return Response.json({
        html: toChecks(results).map(miniCheck).join(""),
        state: stateHead({ coreDown, adminDown }),
        // The same line the page renders, so a Check now during an outage
        // keeps saying how long it has been down.
        sub: heroSub({ coreDown, adminDown, coreSince: (isPublic(env) && state.core.firstFailAt) || state.core.since || Date.now(), adminSince: (isPublic(env) && state.admin.firstFailAt) || state.admin.since || Date.now(), coreAlerted: !!state.core.down }),
        tone,
        // The verdict first, in the short names: the toast is one line, and at
        // a large text size the long labels pushed "failing" off its end.
        msg: bad.length ? `Failing · ${bad.map((r) => CHECK_SHORT[r.key] || r.label).join(", ")}` : "Checked · all three passing",
      });
    }

    // Upkeep's Install (install).
    if (path === "/upkeep") return extra(env, "install").route(env, request, url, session);

    // Upload half of the Network test. A call sends your camera as well as
    // receiving theirs, and nothing on the server can take an upload without a
    // change on the box, so the bytes come here — Cloudflare's nearest edge,
    // which sees the same uplink — and are counted and dropped. The count goes
    // back so the page can tell a whole upload from one cut short on the way.
    // No KV: a write per request would spend the free tier's 1,000 a day in a
    // handful of tests.
    if (path === "/nettest") {
      // GET is the round-trip probe the page times while the download from
      // the server fills the line. It rides a different connection from that
      // transfer, so it sees the line's queue rather than one inside the server.
      if (request.method === "GET") {
        // Short-lived credentials for the packet-loss probe (turn).
        const tu = extra(env, "turn");
        if (tu && url.searchParams.has("turn")) return tu.credentials(env);
        if (url.searchParams.has("dl")) return downloadBody(url.searchParams.get("dl"));
        return new Response(null, {
          status: 204,
          headers: { "cache-control": "no-store", "x-net-via": viaInfo(request) },
        });
      }
      if (request.method !== "POST") return notFound();
      if (request.headers.get("origin") !== url.origin) {
        return Response.json({ detail: "cross-origin request refused" }, { status: 403 });
      }
      let bytes = 0;
      if (request.body) {
        const reader = request.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > NETTEST_MAX_BYTES) {
            await reader.cancel();
            return Response.json({ detail: "too large" }, { status: 413 });
          }
        }
      }
      return Response.json({ bytes }, { headers: { "cache-control": "no-store" } });
    }

    // The Devices panel's 15-second refresh: the rows, from the same renderer
    // as the page, plus the meta line. One headscale call and two KV reads, and
    // no writes — never the whole dashboard, which probes the box three times.
    // Reads only, so no Origin check; the session gate above already 404s a
    // signed-out caller, and every other method falls through to the POST
    // handler's flat 404.
    if (path === "/devices" && request.method === "GET") {
      const tags = loadDevTags(env);
      // One read each of devtags, boxnodes and source, shared (as the page's).
      const boxP = isPublic(env) ? loadBoxNodes(env) : null, srcP = isPublic(env) ? loadSource(env) : null;
      const [devices, devtags, box, src] = await Promise.all([loadDevices(env, session, undefined, isPublic(env) ? { tags, box: boxP, src: srcP } : {}), tags, storedNodes(env, null, { tags, box: boxP }), srcP]);
      const noStore = { headers: { "cache-control": "no-store" } };
      // 401 tells the page to reload, which then lands on the sign-in page.
      if (devices.rejected) return withCookies(Response.json({ ok: false }, { status: 401, headers: { "cache-control": "no-store" } }), clearCookies());
      if (!devices.ok) return Response.json({ ok: false }, noStore);
      // 1.3.8 (a41): an app going out through an exit node names it; this request's address is that exit's way out.
      // After the answer, so it never slows the read.
      if (isPublic(env) && request.headers.get("pingaling-exit") && ctx && ctx.waitUntil) {
        ctx.waitUntil(noteExitIp(env, request, box, src).catch((err) => console.error(`exit ip reading: ${err.message || err}`)));
      }
      return Response.json({
        ok: true,
        html: deviceRows(devices.nodes, devtags, await netsWithWeather(env, box, request, ctx), undefined, { ips: isPublic(env) || inApp(request) }),
        meta: devices.meta,
        // Where this browser's traffic meets the internet, as of this poll, so
        // switching an exit node on moves the line within 15 s.
        via: viaText(request),
        viaNet: viaNet(request),
        viaNodes: await viaNodes(env, request, box, src),
        place: viaPlace(request),
        tags: devtags.tags,
        // Categories (1.0.15) are the app's; the personal page's answer stays as it was.
        ...(isPublic(env) ? { groups: groupsIn(devtags) } : {}),
        nodes: devtags.nodes,
        build: buildId(env),
      }, noStore);
    }

    // Settings and tests. Both are POST-only, session-gated and same-origin
    // checked: the cookie is SameSite=Lax, which already stops a cross-site
    // POST carrying it, but a mutation route should not rest on one mechanism.
    if (path === "/settings" || path === "/test" || path.startsWith("/push/") || path === "/devices" || path === "/bark") {
      if (request.method !== "POST") return notFound();
      if (request.headers.get("origin") !== url.origin) {
        return Response.json({ detail: "cross-origin request refused" }, { status: 403 });
      }
      const body = await cappedJson(request, 64 * 1024).catch(() => null);
      if (!body || typeof body !== "object") {
        return Response.json({ detail: "expected a JSON object" }, { status: 400 });
      }

      if (path === "/devices") {
        const act = body.action;

        // Rename writes headscale's name with the signed-in key (hslogin); a
        // public watcher writes a Pingaling-only label.
        if (act === "rename") {
          const hl = extra(env, "hslogin");
          if (hl) return hl.rename(env, session, body);
          if (isPublic(env)) return labelRename(env, body);
          return Response.json({ detail: "renaming isn't on this watcher yet" }, { status: 400 });
        }

        // Everything below is this dashboard's own KV. It cannot reach the
        // tailnet, so none of it can affect who can talk to what.
        const current = await loadDevTags(env);

        if (act === "savetag") {
          const tag = String(body.tag || "").trim();
          const color = tagColor(body.color);
          if (!TAG_RE.test(tag)) {
            return Response.json({ detail: "letters, numbers, spaces, - and _ only, up to 24 characters" }, { status: 400 });
          }
          if (!TAG_COLORS.includes(color)) return Response.json({ detail: "pick a color from the palette" }, { status: 400 });
          // `group`: a category's id, or "" / null for none; left out keeps
          // the tag's own (the page never sends it).
          const group = body.group === undefined ? undefined : String(body.group || "");
          if (group && !groupsIn(current).some((g) => g.id === group)) return Response.json({ detail: "no such category" }, { status: 400 });
          const at = current.tags.findIndex((t) => t.name === tag);
          if (at >= 0) {
            // Recoloring keeps its position: a color change is not a reorder.
            current.tags[at].color = color;
            if (group !== undefined) {
              if (group) current.tags[at].group = group; else delete current.tags[at].group;
            }
          } else {
            if (current.tags.length >= MAX_TAGS) {
              return Response.json({ detail: `that is ${MAX_TAGS} tags already — delete one first` }, { status: 400 });
            }
            current.tags.push(group ? { name: tag, color, group } : { name: tag, color });
          }
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        // A tag's new name, on every device that has it, in its place.
        if (act === "renametag") {
          const tag = String(body.tag || ""), to = String(body.to || "").trim();
          const at = current.tags.findIndex((t) => t.name === tag);
          if (at < 0) return Response.json({ detail: "no such tag" }, { status: 400 });
          if (!TAG_RE.test(to)) {
            return Response.json({ detail: "letters, numbers, spaces, - and _ only, up to 24 characters" }, { status: 400 });
          }
          if (to !== tag && current.tags.some((t) => t.name === to)) return Response.json({ detail: "there's a tag with that name already" }, { status: 400 });
          current.tags[at].name = to;
          for (const [id, list] of Object.entries(current.nodes)) current.nodes[id] = list.map((t) => (t === tag ? to : t));
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        // A category: new (no id), or renamed and recolored (its id).
        if (act === "savegroup") {
          const name = String(body.name || "").trim(), color = tagColor(body.color);
          if (!TAG_RE.test(name)) {
            return Response.json({ detail: "letters, numbers, spaces, - and _ only, up to 24 characters" }, { status: 400 });
          }
          if (!TAG_COLORS.includes(color)) return Response.json({ detail: "pick a color from the palette" }, { status: 400 });
          const groups = structuredClone(groupsIn(current));
          const id = body.id ? String(body.id) : "";
          if (groups.some((g) => g.id !== id && g.name.toLowerCase() === name.toLowerCase())) {
            return Response.json({ detail: "there's a category with that name already" }, { status: 400 });
          }
          if (id) {
            const g = groups.find((x) => x.id === id);
            if (!g) return Response.json({ detail: "no such category" }, { status: 400 });
            Object.assign(g, { name, color });
          } else {
            if (groups.length >= MAX_TAG_GROUPS) {
              return Response.json({ detail: `that is ${MAX_TAG_GROUPS} categories already — delete one first` }, { status: 400 });
            }
            const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "group";
            let nid = base;
            for (let i = 2; groups.some((g) => g.id === nid); i++) nid = `${base}-${i}`;
            groups.push({ id: nid, name, color });
          }
          current.groups = groups;
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        // A category goes; its tags stay, in no category.
        if (act === "deletegroup") {
          const id = String(body.id || "");
          const groups = groupsIn(current);
          if (!groups.some((g) => g.id === id)) return Response.json({ detail: "no such category" }, { status: 400 });
          current.groups = groups.filter((g) => g.id !== id);
          for (const t of current.tags) if (t.group === id) delete t.group;
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        if (act === "ordergroups") {
          if (!Array.isArray(body.order)) return Response.json({ detail: "expected {order:[]}" }, { status: 400 });
          const left = new Map(groupsIn(current).map((g) => [g.id, g]));
          const next = [];
          for (const id of body.order.map(String)) {
            const g = left.get(id);
            if (g) { next.push(g); left.delete(id); }
          }
          // As ordertags: one the client didn't name stays, at the end.
          current.groups = [...next, ...left.values()];
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        if (act === "deletetag") {
          const tag = String(body.tag || "");
          const at = current.tags.findIndex((t) => t.name === tag);
          if (at < 0) return Response.json({ detail: "no such tag" }, { status: 400 });
          current.tags.splice(at, 1);
          // Leaving it on nodes would resurrect the name with no definition and
          // therefore no color.
          current.nodes = orderedNodes(current.nodes, current.tags);
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        if (act === "ordertags") {
          if (!Array.isArray(body.order)) return Response.json({ detail: "expected {order:[]}" }, { status: 400 });
          const left = new Map(current.tags.map((t) => [t.name, t]));
          const next = [];
          for (const name of body.order.map(String)) {
            const t = left.get(name);
            if (t) { next.push(t); left.delete(name); }
          }
          // Anything the client did not name keeps its tag rather than vanishing
          // — a stale page must not be able to delete by omission.
          for (const t of left.values()) next.push(t);
          current.tags = next;
          current.nodes = orderedNodes(current.nodes, current.tags);
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        if (act === "settags") {
          const id = String(body.id || "");
          if (!isId(id)) return Response.json({ detail: "unknown device" }, { status: 400 });
          if (!Array.isArray(body.tags)) return Response.json({ detail: "expected {tags:[]}" }, { status: 400 });
          current.nodes[id] = [...new Set(body.tags.map(String))];
          current.nodes = orderedNodes(current.nodes, current.tags);
          await saveDevTags(env, current);
          return Response.json(tagsOut(current));
        }

        return Response.json({ detail: "expected action rename, settags, savetag, renametag, deletetag, ordertags, savegroup, deletegroup or ordergroups" }, { status: 400 });
      }

      if (path === "/bark") return extra(env, "bark").sessionRoute(env, session, body);

      if (path.startsWith("/push/")) return extra(env, "webpush").sessionRoute(env, session, path, body);

      if (path === "/settings") {
        let current;
        try {
          current = await loadSettings(env, true);
        } catch (err) {
          return Response.json({ detail: `couldn't read current settings, nothing saved — ${err.message || err}` }, { status: 503 });
        }
        const saved = applyPatch(env, current, body, await emailDestinations(env));
        // Skip no-op writes, the same way saveState does: flipping a toggle
        // back and forth must not spend KV writes from a 1000/day budget.
        if (JSON.stringify(saved) !== JSON.stringify(current)) {
          await env.STATE.put(SETTINGS_KEY, JSON.stringify({ ...saved, updatedBy: session.user, updatedAt: Date.now() }));
        }
        return Response.json(saved);
      }

      const { kind, id } = body;
      // The id reaches a KV key name below, so it is matched against the known
      // ids rather than merely type-checked: a signed-in caller must not be
      // able to mint arbitrary KV entries by looping over made-up ids.
      const known = kind === "alert" ? Object.hasOwn(alertById(env), id) : ["c1", "c2", "c3"].includes(id);
      if ((kind !== "alert" && kind !== "channel") || typeof id !== "string" || !known) {
        return Response.json({ detail: "expected {kind, id} naming a known alert or destination" }, { status: 400 });
      }
      // Nine buttons that send real pushes and real email need a throttle, in
      // the same style as the on-demand check. Per button, so testing one
      // destination does not lock out the next.
      const cooldown = `test-cooldown:${id}`;
      if (await env.STATE.get(cooldown)) {
        return Response.json({ detail: "just tested that one — try again in a minute" }, { status: 429 });
      }
      await env.STATE.put(cooldown, "1", { expirationTtl: 60 });
      const result = await runTest(env, await loadSettings(env), kind, id, session.user, id === "a11" ? await loadState(env) : null,
        isPublic(env) ? await storedNodes(env, null) : null);
      return Response.json(result, { status: result.ok ? 200 : 502 });
    }

    return notFound();
  },

  async scheduled(event, env, ctx) {
    await loadConfig(env);
    // The demo watcher's every-minute cron: its other minutes do
    // nothing unless a "start an outage" is under way (demoSkips).
    const demo = isPublic(env) && cfg(env).kind === "demo";
    if (demo && demoSkips(cfg(env), event.scheduledTime)) return;
    // EVERY tick runs the uptime check, whatever cron string delivered it.
    //
    // This deliberately does not gate on event.cron. Cloudflare takes up to
    // ~15 minutes to pick up a trigger change and keeps delivering the OLD
    // string meanwhile, so a handler that only recognizes the new one pauses
    // monitoring for that whole window — and a constant that drifts from
    // wrangler.jsonc pauses it forever, with no error anywhere. Not matching
    // at all removes both failure modes: there is only one job per tick now.
    if (event.cron !== UPTIME_CRON && !demo) {
      console.warn(`cron "${event.cron}" != UPTIME_CRON "${UPTIME_CRON}" — running anyway (trigger change still propagating?)`);
    }
    let summary = "";
    // The app channel's tick: its per-device cap and ctx, and what
    // the relay could not take last time goes first, in order.
    beginTick(ctx);
    beginHooksTick();
    try {
      // Quiet hours (1.3.36, quiethours.js): a window starting now starts Stay quiet first, as the app's does, so
      // nothing below says what it holds. Its own try: a fault here must not cost the checks.
      try {
        if (isPublic(env) && await startQuietHours(env, Date.now(), { cfg, readConfig: readConfigDoc, updateConfig })) await quietCards(env);
      } catch (err) {
        console.error(`quiet hours: ${err.stack || err.message || err}`);
      }
      try {
        // Held alerts wait out maintenance too (the ones still good then go at its end).
        if (!maintNow(cfg(env))) await flushOutbox(env);
      } catch (err) {
        console.error(`outbox: ${err.message || err}`);
      }
      const run = await runUptime(env);
      summary = run.summary;

      // The daily run rides the same 5-minute cron so its time is user-settable.
      // The timezone resolution that the two old UTC crons provided is not lost —
      // it moved into dailyDue(), which reasons in the watcher's local time.
      const due = dailyDue(run.settings, event.scheduledTime, run.state);
      if (due === "seed") {
        run.state.lastDailyDay = localParts(event.scheduledTime).day;
        await saveState(env, run.state, true);
      } else if (due) {
        await runDaily(env, run.state, run.settings, run.box, run.paused);
      }

      // Last, and on the way out only: the check-in means "this tick finished",
      // NOT "the server is healthy". A failing probe must never hold it back —
      // that would silence the dead-man's switch during exactly the outage it
      // exists to survive.
      const dm = extra(env, "deadman");
      if (dm) await dm.deadman(env, "", summary);
    } catch (err) {
      // A tick that throws is a broken watcher. Waiting out the grace period to
      // find that out wastes twenty minutes, so ring straight away and send the
      // reason with it.
      console.error(`scheduled run failed: ${err.stack || err.message || err}`);
      // What the checks found leads, so the alarm says whether the server is
      // down too, not only that the watcher broke.
      const checks = err.summary || summary;
      const dm = extra(env, "deadman");
      if (dm) await dm.deadman(env, "/fail", `${checks ? `checks: ${checks}\n` : ""}${err.stack || err.message || err}`.slice(0, 2000));
      throw err;   // still an `outcome: exception` in observability, as before
    } finally {
      endTick();
    }
  },
};

// Plain HTTP gets no further than this. The sign-in form posts to a relative
// address, so a key typed at an http:// link would cross the internet in the
// clear (an http:// /login once answered 200). GET and HEAD
// get a 301; anything else a 308, which keeps its method and body. Every https
// answer carries HSTS, so a browser that has been here asks for https itself.
// A year, without includeSubDomains or preload: the apex may be another
// site, and HSTS is hard to take back. wrangler dev hands the Worker https URLs
// (dev.upstream_protocol in wrangler.jsonc), so local testing is not bounced.
const HSTS = "max-age=31536000";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // The one plain-HTTP answer (seen.js carrierAnswer): what a carrier adds to plain web requests, for the leak test.
    if (url.protocol === "http:" && url.pathname === "/carrier-check" && request.method === "GET") {
      return Response.json(carrierAnswer(request, env), { headers: { "cache-control": "no-store" } });
    }
    if (url.protocol === "http:") {
      url.protocol = "https:";
      const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
      return new Response(null, { status, headers: { location: url.href } });
    }
    let res = await handlers.fetch(request, env, ctx);
    // Every answer, JSON and the rest included: never sniffed as something else; a page never framed or opened
    // into by another site.
    const harden = (h) => {
      h.set("strict-transport-security", HSTS);
      if (!h.has("x-content-type-options")) h.set("x-content-type-options", "nosniff");
      if (!h.has("cross-origin-opener-policy")) h.set("cross-origin-opener-policy", "same-origin");
    };
    try {
      harden(res.headers);
    } catch {
      // A response straight from fetch() has immutable headers; a copy does not.
      res = new Response(res.body, res);
      harden(res.headers);
    }
    return res;
  },
  scheduled: (event, env, ctx) => handlers.scheduled(event, env, ctx),
};

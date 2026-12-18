// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The watcher API, v1: /api/v1/*, the contract the iOS app talks to, and,
// with the session cookie, the cockpit page. What happens behind each route
// lives in the module it calls.
//
// Conventions: JSON, times in epoch ms; Authorization: Bearer
// <WATCHER_KEY>, compared as SHA-256 digests in constant time; the session
// cookie accepted on the routes marked "either", with Origin equal to the watcher's for
// anything but GET; failed keys counted per client in the edge cache (never
// KV), 8 in 15 minutes and the rest of the 15 minutes is 429; every answer
// no-store with Pingaling-Watcher: <version>; errors as
// {"error":{"code","message","retryAfter"?}}.
//
// KV budget: hello, state, uptime, trends, check, devices and events never write.
// The rest write only when something changed.
//
// The core's own functions (state, settings, checks, the node map) come in
// as `core` from index.js, so this module imports nothing from it.
import { bumpFails, clearFails, readFails, MAX_FAILS, readSession, seal, sha256Hex, sign, unseal, SESSION_MS, appCookie } from "./auth.js";
import { boxConf, boxView, cfg, conf, defaultName, demoFresh, meshApi, netSigOf, plainKind, readConfig, savePrefs, serverless, tookFor, updateConfig, validIgnored, validTheme, validTitle, wgKind, KINDS } from "./config.js";
import { on as extra } from "./extras.js";
import { alertById, channelDefaults, CHECK_PKGS, EXITIP_ROW, failingText, isPublic, PUBLIC_ALERTS, ROW_KNOWS, rowLabel, buildEvent, testEvent } from "./alerts.js";
import { DOCKER_ROW, IGNORE_MAX, containerName, dockerView } from "./docker.js";
import { appReach, appTargets, deleteDevice, deviceFacts, deviceList, hasApp, isDeviceId, isFp, jobCardKey, jobCards, loadAppDevices, noteKnows, pairDevice, personName, registerDevice, relayOrigin, saveAppDevices, sendToApp, sendToList, setActivity, setJobActivity, ticketState, liveDismiss, islandDismiss, lateCard, endLateCard } from "./appchan.js";
import * as Join from "./join.js";
import { MAINT_MINUTES, endWindow, maintView, startWindow } from "./maint.js";
import { applyQuietHours, parseQuietHours, quietHoursView } from "./quiethours.js";
import { HELPER_STALE_MS, PLACES_KEY, SOURCE_KEY, SRC_FRESH_MS, epSaltOf, listSeenAt, loadPlaces, loadSource, loadSrcNodes, problemsOf, wgStatus } from "./sources/merge.js";
import { DEFAULT4, DEFAULT6, exitRoute, hsGet, hsKeyOf, hsPost, keyPrefix, plainVersion, pollHeadscale } from "./sources/headscale.js";
import { hsDelete, hsNode } from "./sources/headscale.js";
import { cleanupOf, consoleOf, demoCleanup, DEMO_CLEANUP_IDS, OLD_DAYS, rulesRow } from "./servertools.js";
import { ctlRows, demoCtl, ownRelay, prPartners } from "./control.js";
import { ownAuthKeys, rememberOwnAuthKey } from "./sources/access.js";
import { forgetTokens, tsClientId, tsDevicesRaw, tsEndpoints, tsNode, tsSecretOf } from "./sources/tailscale.js";
import { forgetNetbird, nbApiOf, nbEndpoints, nbNodes, nbRead, nbTokenOf, nbTokenOk, nbWhoAmI } from "./sources/netbird.js";
import { demoBackAt, demoDevBackAt, demoNetBackAt, demoNodes, demoState, DEMO_CTR_MS, DEMO_DEV_ID, DEMO_EVERY_MS, DEMO_SERVER_PLACE, DEMO_SUBNET_ID, DEMO_SUBNETS } from "./sources/demo.js";
import { isId } from "./ids.js";
import { netKind } from "./netkind.js";
import { HELPER_CODE_KEY, HELPER_SIG, HELPER_VERSION, PEND_PURPOSE, helperHost, helperOn } from "./helper.js";
import { byNameCmp, clockText, validZone } from "./time.js";
import { CONTRACT, SCHEMA, WATCHER_VERSION } from "./version.js";
import { DEMO_MISS_MS, EVERY, ID_RE, MAX_CHECKINS, cleanName, digestOf, dropBeat, examples, linkView, newId, newSecret } from "./checkins.js";
import * as Sites from "./sites.js";
import * as Hooks from "./hooks.js";
import * as Inbox from "./inbox.js";
import { cappedJson, readCapped } from "./capped.js";
import { seenAnswer } from "./seen.js";
import { keptList, listDay } from "./vpnlist.js";
import * as OneTap from "./onetap.js";
import * as Actions from "./actions.js";
import { CHECK_ROWS, ROWS_134, fillJson, upkeepFlags, withFill } from "./vitals.js";
import { demoLog, historyAnswer } from "./devlog.js";
import { weatherAnswer } from "./weather.js";
import { TREND_DAYS, demoTrends, helperNow, trendRows } from "./trends.js";
import { demoGadgets, demoPicks, gadgetsDoc, pickChange, validGadgets } from "./gadgets.js";
import { EXITIP_KEY, exitSaid } from "./exitip.js";
import { exitView, timelineView } from "./exits.js";
import { CALLS_ROWS } from "./calls.js";
import { DEVICE_NAME_RE, DEVICE_NAME_RULE, PERSON_NAME_RE, PERSON_NAME_RULE, demoNamesNow, demoPeople, keyView, peopleView, readPeople, keysByPerson, hsUpkeepRows } from "./hstools.js";

const HEADERS = { "cache-control": "no-store", "pingaling-watcher": WATCHER_VERSION, "x-content-type-options": "nosniff" };
const MAX_BODY = 64 * 1024;           // every body but /update's and /backup's
const BACKUP_MAX = 512 * 1024;
const ADMIN_PATHS = ["/admin", "/web", "/headplane"];        // a backup of a big tailnet's labels and tags
const UPDATE_MAX = 4 * 1024 * 1024;   // POST /update's bundle
const CHECK_COOLDOWN_S = 20;          // Check now, per watcher
const TEST_COOLDOWN_S = 60;           // one per device per minute
const VALIDATE_MS = 10_000;
const HELPER_CODE_MS = 24 * 60 * 60 * 1000;

const APPKEY = "appkey";              // a personal watcher's own WATCHER_KEY, sealed

export function json(status, obj, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", ...HEADERS, ...extra } });
}
export function apiError(status, code, message, more = {}, headers = {}) {
  const { retryAfter, ...rest } = more;
  return json(status, { error: { code, message, ...(retryAfter != null ? { retryAfter } : {}) }, ...rest }, { ...(retryAfter != null ? { "retry-after": String(retryAfter) } : {}), ...headers });
}
const notFound = () => apiError(404, "not_found", "There's nothing here.");
const badRequest = (message) => apiError(400, "bad_request", message);

/* --------------------------------------------------------- the app tag */

// The cockpit inside the app: the web view appends
// "Pingaling/<version> PingalingBridge/1" to WebKit's user agent. It only
// hides things; it grants nothing.
export const inApp = (request) => /\bPingaling\/\d+(\.\d+)*/.test((request && request.headers.get("user-agent")) || "");
// What an app says it can show beyond 1.0 (`Pingaling-Knows: checkins`), so
// an older app is never handed a row for something it lacks (App
// Review 2.5.2: nothing new appears in an app before its update). Only the
// app's own calls are trimmed; the page, and calls with no request, get every row.
const fromApp = (request) => !!request && /\bPingaling\/\d/.test(request.headers.get("user-agent") || "");
// Words an app's own version says (1.3.27), beside the ones it names: its Pingaling-Knows stays at 16 words (a watcher
// before 1.3.21 keeps only the first 16, pub-121), so what 1.3.5 brings is read from its User-Agent ("Pingaling/1.3.5
// (180) iOS/27.0"): `app135`, NetBird's own server on a plain helper's machine (its Upkeep row, Update NetBird, its
// Nightly backup row and their alerts). Kept on the device's record like the rest (knowsList), for its pushes.
// 1.3.31: `app136`, 1.3.6's four alerts from the helper and the daily DNS look-up (a29-a32) and Health's temperature,
// and Update Headplane (Headplane's Upkeep row's `oneTap` or `byHand`).
// 1.3.6: `diskcast`, the disk-full forecast (Health's line, Upkeep's disk row, a33); `take`, I'm on it on
// Server down and Still down (POST /api/v1/outage/take, the `outage` category).
const VERSION_WORDS = [["app135", [1, 3, 5]], ["app136", [1, 3, 6]], ["diskcast", [1, 3, 6]], ["take", [1, 3, 6]]];
// 1.3.7: `tools137`, the server tools: Upkeep's Clean up devices (upkeep.cleanup, POST devices/<id>/remove),
// a34 Headplane down, and the Security-fix flag on Upkeep's rows.
VERSION_WORDS.push(["tools137", [1, 3, 7]]);
// 1.3.7: `rules137`, the access-rules safety net: a35 Access rules changed, Upkeep's Access rules row and its
// Roll back One-tap (kind `rules`).
VERSION_WORDS.push(["rules137", [1, 3, 7]]);
// 1.3.7: `sites2`, the rest of the sites revamp: a36 Site DNS changed (each site's own switch), each site's own
// alert choices, its week and a new address on its page.
VERSION_WORDS.push(["sites2", [1, 3, 7]]);
// 1.3.7: `exitslow`, a37 Exit node slow.
VERSION_WORDS.push(["exitslow", [1, 3, 7]]);
// 1.3.7: `imgwake`, Update image on a20's containers (`imageTap`) and Wake on a device (its `oneTap`).
VERSION_WORDS.push(["imgwake", [1, 3, 7]]);
// 1.3.7: `weekly`, a38 Weekly recap.
VERSION_WORDS.push(["weekly", [1, 3, 7]]);
// 1.3.7 (watcher 1.3.36): `gadgets`, Devices › Home network and a39 Gadget offline.
VERSION_WORDS.push(["gadgets", [1, 3, 7]]);
// 1.3.8: `cpu138`, a40 Runaway CPU; `tonight`, Tonight at 3 AM on Upkeep's One-taps (a row's `oneTap.tonight`,
// the ask's `run`, and Cancel: an ask of kind `cancel`).
VERSION_WORDS.push(["cpu138", [1, 3, 8]], ["tonight", [1, 3, 8]]);
// 1.3.8: `exitip138`, a41 Exit IP changed (and the app's Pingaling-Exit on its route read).
VERSION_WORDS.push(["exitip138", [1, 3, 8]]);
// 1.3.8: `calls138`, what makes calls drop (calls.js): Upkeep's Relay map, Home relays, Server's relay, Exit
// node updates, Time zone and Certificate renewal rows, and a50-a53.
VERSION_WORDS.push(["calls138", [1, 3, 8]]);
// 1.3.8: `hs138`, the headscale and Headplane picks in one word (a device's record keeps 32 words at most,
// KNOWS_MAX): Rename on the server, Open in Headplane, People and add-device keys, and the rows and pushes of a45
// MagicDNS boot trap and a46 Sign-in down.
VERSION_WORDS.push(["hs138", [1, 3, 8]]);
// 1.3.8: `ctl138`, server control: Upkeep's Network speed, Devices show offline, Peer relay and Backups rows,
// the tune, service, exit and relay One-taps, an exit's Restart and a device's peer relay partners, and a70 Peer relay.
VERSION_WORDS.push(["ctl138", [1, 3, 8]]);
// 1.3.8 (exits.js): `exits138`, the exit checks: a60 Exit has no internet, each exit's way out and standby on
// GET /devices, and the CPU now, another backup and the timeline on GET /uptime's vitals.
VERSION_WORDS.push(["exits138", [1, 3, 8]]);
function versionWords(request) {
  const m = /\bPingaling\/(\d{1,4})\.(\d{1,4})(?:\.(\d{1,6}))?\b/.exec((request && request.headers.get("user-agent")) || "");
  if (!m) return [];
  const v = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
  const atLeast = (min) => { for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i]; return true; };
  return VERSION_WORDS.filter(([, min]) => atLeast(min)).map(([w]) => w);
}
export function appKnows(request, what) {
  if (!fromApp(request)) return true;
  return (request.headers.get("pingaling-knows") || "").split(",").map((s) => s.trim().toLowerCase()).includes(what) || versionWords(request).includes(what);
}
// The same, as the device's record keeps it (appchan.js setKnows): the words
// named, lower case, sorted, at most 32 (1.3.36; 24 from 1.3.21, 16 before); [] for an app that names none (1.0);
// undefined for a call that isn't the app's, which leaves the record as it is.
// 1.3.36: 1.3.7's app names 16 and its version says 9 more, 25 in all, so at 24 the last by name (`vitals`) was cut and
// its a19 pushes held back; 32 leaves room.
const KNOWS_MAX = 32;
export function knowsList(request) {
  if (!fromApp(request)) return undefined;
  const words = (request.headers.get("pingaling-knows") || "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]{1,24}$/.test(s));
  // 1.3's app names 8 already: room for more, so a ninth never pushes one out (sorted, the cut is by name, not age).
  // 1.3.27: and the words its version says (versionWords).
  return [...new Set([...words, ...versionWords(request)])].sort().slice(0, KNOWS_MAX);
}
// The rows an asking app can show: a15 (check-in links) needs "checkins",
// a16 and a17 (sites & servers) need "sites" (ROW_KNOWS).
const rowsFor = (rows, request) => rows.filter((r) => !ROW_KNOWS[r.id] || appKnows(request, ROW_KNOWS[r.id]));

/* --------------------------------------------------------- the key */

// WATCHER_KEY: the Cloudflare installer and the Docker first start set it.
// A personal watcher with none makes its own on first use and
// keeps it sealed in KV: no script ever handles it. A public one
// without it accepts no key at all.
const madeKeys = new WeakMap();
export async function watcherKey(env) {
  if (typeof env.WATCHER_KEY === "string" && env.WATCHER_KEY.trim()) return env.WATCHER_KEY.trim();
  if (isPublic(env) || !env.KEY_ENC_SECRET || !env.STATE) return null;
  if (madeKeys.has(env.STATE)) return madeKeys.get(env.STATE);
  let key = null;
  try {
    const raw = await env.STATE.get(APPKEY, "json");
    if (raw && raw.key) key = await unseal(env, raw.key, "watcher-key");
  } catch { key = null; }
  if (!key) {
    key = b64u(crypto.getRandomValues(new Uint8Array(32)));
    await env.STATE.put(APPKEY, JSON.stringify({ v: 1, key: await seal(env, key, "watcher-key"), at: Date.now() }));
  }
  madeKeys.set(env.STATE, key);
  return key;
}

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// The session epoch moves on (auth.js sessionLive): every cookie made before now is signed out. One config write.
export async function bumpSessions(env, fields = {}) {
  const doc = await readConfig(env);
  const e = Number.isSafeInteger(doc.sessEpoch) && doc.sessEpoch > 0 ? doc.sessEpoch : 0;
  await updateConfig(env, { ...fields, sessEpoch: e + 1 });
}
// Sessions end with the key that opened them: each carries the key's fingerprint (`kf`), and one made under another
// key (a new WATCHER_KEY, Docker's pair --new) is signed out (auth.js sessionLive), so to cut off a lost device, change
// the key. A session from before `kf` has none and gets it when it's next renewed. "" for a watcher with no key.
export async function sessionKeyFp(env) {
  const key = await watcherKey(env);
  return key ? (await sha256Hex(`pingaling-session-key:${key}`)).slice(0, 16) : "";
}
// The session a request carries, if it still counts (auth.js readSession, with this watcher's key).
export async function readLiveSession(env, request) {
  return readSession(env, request, await sessionKeyFp(env));
}

async function digestEq(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))))));
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(x, y);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const clientIp = (request) => request.headers.get("cf-connecting-ip") || request.headers.get("x-real-ip") || "unknown";

// {ok} for the right key; {throttled} after 8 wrong ones; {wrong} for a
// wrong one (counted); {none} for no key at all (not counted: no guess).
// The key is looked at first: it's 256 random bits, so the
// count can't help anyone guess it, and wrong tries from an address the owner
// shares (an office, a carrier's NAT) never lock the owner out.
async function keyAuth(env, request, url) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m) return { none: true };
  const key = await watcherKey(env);
  if (key && (await digestEq(m[1], key))) return { ok: true };
  const ip = clientIp(request);
  const fails = await readFails(url.origin, ip);
  if (fails >= MAX_FAILS) return { throttled: true };
  await bumpFails(url.origin, ip, fails);
  return { wrong: true };
}

const throttled = () => apiError(429, "too_many", "Too many wrong keys. Try again in 15 minutes.", { retryAfter: 900 });
const unauthorized = () => apiError(401, "unauthorized", "This needs the watcher's key.");

/* ------------------------------------------------------------- routing */

// A route: its method, the auth it takes ("key", "either" for key or cookie,
// "open" for hello), and its handler.
const ROUTES = [
  ["GET", /^hello$/, "open", hello],
  ["POST", /^pair$/, "key", pair],
  // One scan to join (1.3.7, join.js): a one-time code from a phone that has the watcher (the key), what
  // became of it (the key), and the new phone's half, which needs no key: the code is the key's way in, once.
  ["POST", /^join$/, "key", joinStart],
  ["POST", /^join\/redeem$/, "open", joinRedeem],
  ["GET", /^join\/([0-9a-f]{16})$/, "key", joinGet],
  ["POST", /^session$/, "key", session],
  // Sign out everywhere: every cookie session ends (the page in a browser, the app's own); the key only.
  ["DELETE", /^session$/, "key", signOutEverywhere],
  ["GET", /^state$/, "either", getState],
  ["GET", /^uptime$/, "either", getUptime],
  // Longer trends (1.3.7, trends.js): a row a day for the last 30 days.
  ["GET", /^trends$/, "either", getTrends],
  ["POST", /^check$/, "either", check],
  // What reached the watcher with this request: the address, whether it's on the VPN list, a proxy's headers
  // (seen.js; the leak test's Proxy and VPN rows).
  ["GET", /^seen$/, "either", seen],
  // The open VPN list this watcher keeps current, for the leak test's lookup on the phone (vpnlist.js, 1.3.16).
  ["GET", /^vpnlist$/, "key", getVPNList],
  ["GET", /^devices$/, "either", devices],
  // The Device page's week (devlog.js, 1.1): when it came online and went offline.
  ["GET", /^devices\/([^/]+)\/history$/, "either", deviceHistory],
  ["GET", /^events$/, "either", events],
  // Weather near each place (1.3.7, weather.js): asked by the watcher, not the phone (MET Norway's terms).
  ["GET", /^weather$/, "key", getWeather],
  ["PUT", /^push\/devices\/([^/]+)$/, "key", pushPut],
  ["POST", /^push\/devices\/([^/]+)\/activity$/, "key", pushActivity],
  ["DELETE", /^push\/devices\/([^/]+)$/, "key", pushDelete],
  ["POST", /^push\/test$/, "key", pushTest],
  ["GET", /^alerts$/, "either", getAlerts],
  // The key only: a cookie can't switch alerts off.
  ["PATCH", /^alerts$/, "key", patchAlerts],
  ["GET", /^network$/, "key", getNetwork],
  ["PUT", /^network$/, "key", putNetwork],
  ["PUT", /^server$/, "key", putServer],
  ["DELETE", /^server$/, "key", deleteServer],
  ["GET", /^geo$/, "key", getGeo],
  ["POST", /^geo$/, "key", postGeo],
  ["POST", /^demo\/outage$/, "either", demoOutage],
  ["POST", /^demo\/checkin$/, "either", demoCheckin],
  ["GET", /^checkins$/, "key", getCheckins],
  ["POST", /^checkins$/, "key", postCheckin],
  ["PATCH", /^checkins\/([^/]+)$/, "key", patchCheckin],
  ["DELETE", /^checkins\/([^/]+)$/, "key", deleteCheckin],
  ["POST", /^demo\/site$/, "either", demoSite],
  // Incoming links (1.3 groundwork, inbox.js): the key only, as check-ins.
  ["GET", /^inbox$/, "key", getInbox],
  ["POST", /^inbox$/, "key", postInbox],
  ["PATCH", /^inbox\/([^/]+)$/, "key", patchInbox],
  ["DELETE", /^inbox\/([^/]+)$/, "key", deleteInbox],
  ["POST", /^demo\/inbox$/, "either", demoInbox],
  // "Demo: stop a container" (1.3, a20; App Review 2.1).
  ["POST", /^demo\/container$/, "either", demoContainer],
  // "Demo: a device goes offline" (1.3, a22; App Review 2.1(a)).
  ["POST", /^demo\/device$/, "either", demoDevice],
  // "Demo: network trouble" (1.3.4, a24-a26; App Review 2.1).
  ["POST", /^demo\/network$/, "either", demoNetwork],
  // Maintenance mode (maint.js): the key only, as the app's other actions.
  ["POST", /^maintenance$/, "key", maintStart],
  ["DELETE", /^maintenance$/, "key", maintEnd],
  // Quiet hours (1.3.36, quiethours.js): Stay quiet on a schedule, the key only, as Stay quiet.
  ["GET", /^quiethours$/, "key", getQuietHours],
  ["PUT", /^quiethours$/, "key", putQuietHours],
  // I'm on it (1.3.6): from a Server down or Still down notification's button, the key and the device only.
  ["POST", /^outage\/take$/, "key", takeOutage],
  // Slack, Discord, a webhook, Telegram, ntfy, Pushover or Gotify (hooks.js): the key only; the address
  // and tokens never come back.
  ["GET", /^hooks$/, "key", getHooks],
  ["POST", /^hooks$/, "key", postHook],
  ["PUT", /^hooks\/backup$/, "key", putHooksBackup],
  ["DELETE", /^hooks\/([^/]+)$/, "key", deleteHook],
  ["POST", /^hooks\/([^/]+)\/test$/, "key", hookTest],
  // Each site's certificate date as the phone read it.
  ["POST", /^sites\/certs$/, "key", siteCerts],
  ["GET", /^sites$/, "key", getSites],
  // One site with its week (1.3.7).
  ["GET", /^sites\/(s[A-Za-z0-9]{8})$/, "key", getSite],
  ["POST", /^sites\/check$/, "key", checkSite],
  ["POST", /^sites\/check-now$/, "either", sitesCheckNow],
  // Remove takes the page's cookie too (1.1, its Sites & servers). Adding is key only: the page's
  // cookie no longer adds what the watcher will connect to.
  ["POST", /^sites$/, "key", postSite],
  ["PATCH", /^sites\/([^/]+)$/, "key", patchSite],
  ["DELETE", /^sites\/([^/]+)$/, "either", deleteSite],
  ["POST", /^prefs$/, "either", prefs],
  ["POST", /^cert$/, "key", cert],
  ["POST", /^helper\/code$/, "key", helperCode],
  // One-tap Install (onetap.js): queued with the key only (the app, after Face ID), followed with either.
  ["POST", /^upkeep\/install$/, "key", upkeepInstall],
  // One-tap Roll back (helper 1.1.2): the key only too.
  ["POST", /^upkeep\/rollback$/, "key", upkeepRollback],
  ["GET", /^upkeep\/job$/, "either", upkeepJob],
  // Smart One-tap (1.3, actions.js): signed asks, with the key only (the app signs each with Face ID or
  // the passcode); a device waiting to be approved; Cancel while the helper hasn't got it yet.
  ["POST", /^upkeep\/action$/, "key", upkeepAction],
  ["POST", /^upkeep\/trust-ask$/, "key", upkeepTrustAsk],
  // One-tap devices (1.3.7): the devices the helper trusts, whose each is and when each last asked.
  ["GET", /^upkeep\/keys$/, "key", upkeepKeys],
  ["DELETE", /^upkeep\/job$/, "key", upkeepCancel],
  ["DELETE", /^helper$/, "key", deleteHelper],
  ["POST", /^selftest$/, "key", selftest],
  ["POST", /^update$/, "key", update],
  ["GET", /^backup$/, "key", getBackup],
  ["PUT", /^backup$/, "key", putBackup],
  ["POST", /^devices\/approve$/, "key", approveDevice],
  // 1.3.21: a one-time key to add a device, for an app that knows `app134`; the key only.
  ["GET", /^devices\/authkey$/, "key", authKeyOptions],
  ["POST", /^devices\/authkey$/, "key", makeAuthKey],
  // Expire it now, from the key's sheet (before devices/<id>/expire, which would take "authkey" as an id).
  ["POST", /^devices\/authkey\/expire$/, "key", expireAuthKey],
  ["POST", /^devices\/([^/]+)\/approve-exit$/, "key", approveExit],
  // 1.3.21: the subnets a device offers to share, never its exit routes.
  ["POST", /^devices\/([^/]+)\/approve-subnets$/, "key", approveSubnets],
  ["POST", /^devices\/([^/]+)\/expire$/, "key", expireDevice],
  // 1.3.7: Clean up devices' Remove, headscale only.
  ["POST", /^devices\/([^/]+)\/remove$/, "key", removeDevice],
  // 1.3.8: Rename on the server, headscale only, for an app that knows hs138.
  ["POST", /^devices\/([^/]+)\/rename$/, "key", renameDevice],
  // 1.3.8: People, Add a person, and the add-device keys' Expire; headscale only, hs138.
  ["GET", /^people$/, "key", getPeople],
  ["POST", /^people$/, "key", addPerson],
  ["POST", /^people\/keys\/([^/]+)\/expire$/, "key", expirePersonKey],
];
// Home-network gadgets (1.3.36, gadgets.js): the list, and Rename and Watch on one.
ROUTES.push(["GET", /^gadgets$/, "key", getGadgets], ["PATCH", /^gadgets\/([0-9a-f]{16})$/, "key", patchGadget]);

export async function appApi(request, env, ctx, core) {
  const url = new URL(request.url);
  const sub = url.pathname.slice("/api/v1/".length).replace(/\/+$/, "");
  const route = ROUTES.find(([m, re]) => m === request.method && re.test(sub));
  if (!route) return notFound();
  const [, re, auth, handler] = route;
  let args;
  try { args = sub.match(re).slice(1).map(decodeURIComponent); } catch { return badRequest("That path doesn't decode."); }

  // Who is asking: the key (the app), or the session cookie (the cockpit page).
  const k = await keyAuth(env, request, url);
  if (k.throttled) return throttled();
  let who = null;
  if (k.ok) who = { key: true, device: deviceHeader(request) };
  else if (k.none && auth === "either") {
    const s = await readLiveSession(env, request);
    if (s) {
      if (request.method !== "GET" && request.headers.get("origin") !== url.origin) {
        return apiError(403, "unauthorized", "Cross-origin request refused.");
      }
      who = { key: false, session: s, device: s.device || "" };
    }
  }
  if (!who && auth !== "open") return unauthorized();
  if (!env.SESSION_SECRET || !env.KEY_ENC_SECRET) {
    if (handler === hello && !who) return json(200, { app: "pingaling-watcher", api: CONTRACT });
    return apiError(501, "unsupported", "This watcher is missing SESSION_SECRET or KEY_ENC_SECRET.");
  }

  // The page's own origin, from the first request the app makes:
  // where a notification's tap lands. Once, on a public watcher.
  if (who && who.key && isPublic(env) && !cfg(env).pageOrigin && /^https:\/\//.test(url.origin)) {
    await updateConfig(env, { pageOrigin: url.origin });
  }
  // What this device's app knows (1.1.1), kept on its record for its alerts
  // (appchan.js knowsRow): from any of its calls, so an app updated since it
  // registered is known at once. Pairing and registration keep it themselves.
  // A read once per device per isolate; a write only when it changed.
  if (who && who.key && who.device && handler !== pair && handler !== pushPut && handler !== pushDelete) {
    try { await noteKnows(env, who.device, knowsList(request)); } catch (err) { console.error(`knows: ${err.message || err}`); }
  }

  let body = null;
  if (request.method === "POST" || request.method === "PUT" || request.method === "PATCH") {
    const r = await readBody(request, sub === "update" ? UPDATE_MAX : sub === "backup" ? BACKUP_MAX : MAX_BODY);
    if (r.tooLarge) return apiError(413, "bad_request", "That's too big.");
    if (r.bad) return badRequest("Expected a JSON object.");
    body = r.value;
  }
  try {
    return await handler({ request, env, ctx, core, url, who, body, args });
  } catch (err) {
    console.error(`api ${request.method} ${sub}: ${err.stack || err.message || err}`);
    return apiError(500, "upstream", "Something went wrong on the watcher.");
  }
}

const deviceHeader = (request) => {
  const d = request.headers.get("pingaling-device") || "";
  return isDeviceId(d) ? d : "";
};

// Read no further than `max`: the open routes (join, redeem) take a body before anyone is known.
async function readBody(request, max) {
  let text = "";
  try {
    const buf = await readCapped(request, max);
    if (!buf) return { tooLarge: true };
    text = new TextDecoder().decode(buf);
  } catch { return { bad: true }; }
  if (!text.trim()) return { value: {} };
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? { value: v } : { bad: true };
  } catch { return { bad: true }; }
}

/* --------------------------------------------------------------- hello */

export const hostKind = (env) => (env.PLATFORM && env.PLATFORM.kind === "docker" ? "docker" : String(env.PINGALING_HOST || "cloudflare"));
export const installKind = (env) => (isPublic(env) ? String(env.PINGALING_INSTALL || "app") : "self");

// The watcher's id: WATCHER_ID as the installer set it, else one
// derived from KEY_ENC_SECRET, stable and written nowhere.
async function watcherId(env) {
  if (typeof env.WATCHER_ID === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(env.WATCHER_ID)) return env.WATCHER_ID;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(env.KEY_ENC_SECRET || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("pingaling/watcher-id")));
  const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  return "w_" + [...mac.slice(0, 22)].map((b) => A[b % 62]).join("");
}

const buildOf = (env) => String((env.CF_VERSION && env.CF_VERSION.id) || (env.PLATFORM && env.PLATFORM.build) || "").slice(0, 8) || null;

// The network source's open problems and the alerts they pause, for the public sources; a
// personal watcher reports none (its box is not a helper).
// `box`: the caller's loadBoxNodesOf, when it reads boxnodes anyway.
async function problems(env, state, box = null) {
  if (!isPublic(env)) return { problems: [], paused: [] };
  const c = cfg(env);
  const [api, helper] = await Promise.all([c.kind === "demo" ? null : loadSrcNodes(env), box || loadBoxNodesOf(env)]);
  const now = Date.now();
  return problemsOf({ c, state, api, helper, now, apiAt: listSeenAt(api, state && state.src && state.src.read, netSigOf(c)) });
}
const loadBoxNodesOf = async (env) => {
  try {
    const raw = await env.STATE.get("boxnodes", "json");
    return raw && raw.nodes ? raw : null;
  } catch { return null; }
};

export async function helloDoc(env, core) {
  const c = cfg(env);
  const state = await core.loadState(env);
  const box = isPublic(env) ? loadBoxNodesOf(env) : null;
  const [pr, helper] = await Promise.all([problems(env, state, box), box]);
  const p = env.PLATFORM || null;
  const docker = hostKind(env) === "docker";
  return {
    app: "pingaling-watcher", api: CONTRACT, apiMin: 1,
    version: WATCHER_VERSION, schema: SCHEMA, build: buildOf(env),
    host: hostKind(env), install: installKind(env),
    id: await watcherId(env),
    name: c.name,
    edition: isPublic(env) ? "public" : "personal",
    network: { kind: c.kind, configured: c.configured },
    image: (p && p.image) || null,
    addresses: docker && p && typeof p.addresses === "function" ? await p.addresses() : null,
    site: (docker && p && p.site) || null,
    capabilities: {
      email: !!extra(env, "email"), webPush: !!extra(env, "webpush"), bark: !!extra(env, "bark"),
      // The server helper's routes (helper.js, 1.0.11): headscale on Cloudflare.
      helper: helperOn(env),
      // Docker: "push" only once the image takes signed updates from the app; until then a
      // new image is the update, and the app offers none.
      // Fly.io (1.3.5): the app moves its Machine to the new image through Fly's API with the person's own token.
      update: !isPublic(env) ? "none" : docker ? (p && p.pushUpdates ? "push" : "none") : hostKind(env) === "fly" ? "fly" : "cloudflare",
      // Check-in links.
      checkins: isPublic(env),
      // Sites & servers, and the most one watcher checks.
      sites: isPublic(env) ? Sites.MAX_SITES : 0,
      // Maintenance mode, and certificate and domain dates on sites.
      maintenance: isPublic(env),
      siteExpiry: isPublic(env),
      // 1.3.7: a web address's strict check (up only on a 200, `strict`), and each site's address from the
      // watcher's own lookup (`ip`, Cloudflare's DNS over HTTPS). An app offers the strict switch only where this says so.
      siteStrict: isPublic(env),
      siteIp: isPublic(env),
      // 1.3.7, the rest of the sites revamp: each site's own alert choices (`alerts`, `slowMs`, `after`), Site
      // DNS changed (`dns`, a36), its week (GET sites/<id>) and a new address that keeps it (PATCH {url} or {host, port}).
      // An app shows their controls only where this is 1.
      sites2: isPublic(env) ? 1 : 0,
      // Slack, Discord or a webhook, and how many.
      hooks: isPublic(env) ? Hooks.MAX_HOOKS : 0,
      // Incoming links (1.3 groundwork, inbox.js), and how many.
      inbox: isPublic(env) ? Inbox.MAX_INBOX : 0,
      // Any device you pick (1.3, a22 "Device offline"): its row, `watched` and pushes go to apps that send
      // Pingaling-Knows: devwatch.
      devwatch: isPublic(env) ? 1 : 0,
      // Relay only (1.3.2, a23): its row and pushes go to apps that send Pingaling-Knows: relaywatch. The row itself
      // shows only where the helper pings the devices; this says the watcher has it, so an app can tell an older one.
      relaywatch: isPublic(env) ? 1 : 0,
      // 1.3.6: the disk-full forecast (Health, Upkeep, a33) and I'm on it (POST /api/v1/outage/take), for
      // an app whose version says it knows them (VERSION_WORDS); 0 on the personal edition.
      diskcast: isPublic(env) ? 1 : 0,
      take: isPublic(env) ? 1 : 0,
      // 1.3.7: each device's own name (its registration's `name`), and one
      // scan to join (POST /api/v1/join and the rest), on the public edition.
      names: 1,
      join: isPublic(env) ? 1 : 0,
      // 1.3.7: Clean up devices, a34 Headplane down and the Security-fix flag, for an app whose version says
      // it knows them (VERSION_WORDS); 0 on the personal edition.
      tools137: isPublic(env) ? 1 : 0,
      // 1.3.7: the access-rules safety net (a35, Upkeep's Access rules row, Roll back the access rules), for
      // an app whose version says it knows it (VERSION_WORDS); 0 on the personal edition. Shown only where a helper
      // reports headscale's rules (its `pol`), and Roll back only where it takes the ask (`onetap.rl`).
      rules137: isPublic(env) ? 1 : 0,
      // 1.3.7: longer trends, GET /api/v1/trends (a row a day for 30 days); 0 on the personal edition.
      trends: isPublic(env) ? 1 : 0,
      // 1.3.7: a37 Exit node slow, its row and pushes for an app whose version says it knows it
      // (VERSION_WORDS); 0 on the personal edition. The row shows only where the helper pings the devices, as a23's.
      exitslow: isPublic(env) ? 1 : 0,
      // 1.3.36: GET and PATCH /api/v1/gadgets, Devices › Home network; the app shows it once a helper
      // lists the server's gadgets there (`helper`). 0 on the personal edition.
      gadgets: isPublic(env) ? 1 : 0,
      // 1.3.8: a40 Runaway CPU, its row and pushes for an app whose version says it knows it (VERSION_WORDS
      // `cpu138`); Tonight at 3 AM on Upkeep's One-taps, for one that knows `tonight`, where the helper takes it
      // (`onetap.lt`). 0 on the personal edition.
      cpu138: isPublic(env) ? 1 : 0,
      tonight: isPublic(env) ? 1 : 0,
      // 1.3.8: a41 Exit IP changed, its row and pushes for an app whose version says it knows it
      // (VERSION_WORDS `exitip138`), and its readings from that app's Pingaling-Exit. 0 on the personal edition.
      exitip138: isPublic(env) ? 1 : 0,
      // 1.3.8: what makes calls drop, Upkeep's six rows and a50-a53, for an app whose version says it knows
      // them (VERSION_WORDS `calls138`). 0 on the personal edition.
      calls138: isPublic(env) ? 1 : 0,
      // 1.3.8: server control and a70 Peer relay, for an app whose version says it knows it (VERSION_WORDS
      // `ctl138`). 0 on the personal edition.
      ctl138: isPublic(env) ? 1 : 0,
      // 1.3.8 (exits.js): a60 Exit has no internet, the exits' way out and standby, the CPU now, another backup
      // and the timeline, for an app whose version says it knows them (VERSION_WORDS `exits138`). 0 on the personal edition.
      exits138: isPublic(env) ? 1 : 0,
    },
    ...(docker && p && p.imageUpdate ? { imageUpdate: true } : {}),
    // The demo's helper is made up like the rest of it, so its Add the server
    // helper row never offers a command that can't work (App Review, 2.1).
    // `latest`: the helper this watcher carries; an older one is updated by
    // running a new install command, unless `selfUpdate`: this
    // bundle's helper is signed and the helper there replaces itself with it.
    helper: helper && helper.versions && helper.versions.helper ? { version: String(helper.versions.helper), at: helper.at || null, latest: HELPER_VERSION,
      ...(helper.selfUpdate && HELPER_SIG ? { selfUpdate: true } : {}) }
      : c.kind === "demo" ? { version: HELPER_VERSION, at: Date.now(), latest: HELPER_VERSION } : null,
    problems: pr.problems, paused: pr.paused,
    time: Date.now(),
  };
}

async function hello({ env, core, who }) {
  if (!who) return json(200, { app: "pingaling-watcher", api: CONTRACT });
  return json(200, await helloDoc(env, core));
}

/* ------------------------------------------------- pairing and sessions */

async function pair({ request, env, core, body }) {
  const d = body.device;
  if (!d || typeof d !== "object" || !isDeviceId(d.id)) return badRequest("device.id is missing or not an id.");
  if (d.platform !== undefined && d.platform !== "ios" && d.platform !== "ipados") return badRequest("device.platform is ios or ipados.");
  const r = await pairDevice(env, d, knowsList(request));
  if (!r.ok) return apiError(409, "conflict", "This watcher already has 8 devices. Remove one in the app on that device.");
  // The phone's zone sets the watcher's only while it has none;
  // POST /api/v1/prefs changes it after that.
  if (body.tz !== undefined && validZone(body.tz) && !(await storedConfig(env)).tz && !env.WATCH_TZ) await updateConfig(env, { tz: body.tz });
  return json(200, { watcher: await helloDoc(env, core), device: r.device, devices: deviceList(r.doc, d.id) });
}

/* ------------------------------------------- one scan to join (1.3.7) */

// Whether a new phone's One-tap ask could be approved here now: One-tap on this network, and a helper that trusts a
// device already (the one to approve it) and leaves the actions alone nowhere. The demo always.
const oneTapReady = (env, box) => oneTapOn(env)
  && (cfg(env).kind === "demo" || !!(box && box.onetap && Array.isArray(box.onetap.keys) && box.onetap.keys.length && !box.onetap.no));

// POST /api/v1/join: a one-time code for this device to show, which pairs one more phone. The key and the
// device header; one write. → {join, id, until, oneTap}: the code (in the v2 pairing link only, never stored here),
// the id to follow it by, when it runs out, and whether the new phone will ask for One-tap.
async function joinStart({ env, core, who }) {
  if (!isPublic(env)) return notFound();
  if (!who.device) return badRequest("This needs the device's Pingaling-Device header.");
  const now = Date.now();
  const token = Join.newToken(), id = await Join.joinId(token);
  const rec = { by: who.device, at: now, until: now + Join.JOIN_MS };
  await Join.saveJoin(env, id, rec, now);
  const box = await core.storedNodes(env, null, {}).catch(() => null);
  return json(200, { join: token, id, until: rec.until, oneTap: oneTapReady(env, box) });
}

// GET /api/v1/join/<id>: what became of a code, for the phone showing it (every 2 seconds while it does). Reads only.
// The device that joined comes with the name it goes by (`who`), and its One-tap ask once it asked.
async function joinGet({ env, core, args: [id] }) {
  if (!isPublic(env)) return notFound();
  const now = Date.now();
  let rec = await Join.loadJoin(env, id);
  if (rec && cfg(env).kind === "demo") rec = Join.demoJoin(rec, now);
  let device = null;
  if (rec && rec.used && rec.used.demo) device = { ...Join.DEMO_JOIN.device, who: Join.DEMO_JOIN.device.name };
  else if (rec && rec.used) {
    const [doc, box] = await Promise.all([loadAppDevices(env), core.storedNodes(env, null, {}).catch(() => null)]);
    const d = doc.devices[rec.used.dev];
    const w = d ? personName(d, box && box.nodes) : null;
    if (d) device = { id: rec.used.dev, label: d.label, ...deviceFacts(d), ...(w ? { who: w } : {}) };
  }
  return json(200, Join.joinView(rec, now, device));
}

// POST /api/v1/join/redeem {join, device, tz?} (no key: the code is the way in, once): pairs the device as POST
// /api/v1/pair does and answers the watcher's key with the pair's answer, `oneTap` (ask for it now) and `by` (the
// device that showed the code, as it goes by). The same device again gets the same answer within the 10 minutes; any
// other is refused (410 gone), as is a code that ran out or was never made here; a code this watcher never made counts
// as a wrong key does (8 in 15 minutes per client, then 429). Two writes: the device, and the code marked used.
async function joinRedeem({ request, env, core, url, body }) {
  if (!isPublic(env)) return notFound();
  const key = await watcherKey(env);
  if (!key) return apiError(501, "unsupported", "This watcher has no key to share.");
  if (!body || typeof body !== "object") return badRequest("The body is {join, device}.");
  const d = body.device;
  if (!Join.tokenOk(body.join)) return badRequest("join is the code's 22 characters.");
  if (!d || typeof d !== "object" || !isDeviceId(d.id)) return badRequest("device.id is missing or not an id.");
  if (d.platform !== undefined && d.platform !== "ios" && d.platform !== "ipados") return badRequest("device.platform is ios or ipados.");
  // Wrong codes count with wrong keys, per client (auth.js): 8 in 15 minutes, then none is looked at.
  const ip = clientIp(request);
  const fails = await readFails(url.origin, ip);
  if (fails >= MAX_FAILS) return throttled();
  const now = Date.now(), id = await Join.joinId(body.join);
  const rec = await Join.loadJoin(env, id);
  if (!rec) await bumpFails(url.origin, ip, fails);
  if (!rec || !Join.live(rec, now) || (rec.used && rec.used.dev !== d.id)) {
    return apiError(410, "gone", "This code ran out or was used already. Show a new one on the other device.");
  }
  const r = await pairDevice(env, d, knowsList(request));
  if (!r.ok) return apiError(409, "conflict", "This watcher already has 8 devices. Remove one in the app on that device.");
  if (!rec.used) await Join.saveJoin(env, id, { ...rec, used: { dev: d.id, at: now } }, now);
  if (body.tz !== undefined && validZone(body.tz) && !(await storedConfig(env)).tz && !env.WATCH_TZ) await updateConfig(env, { tz: body.tz });
  const box = await core.storedNodes(env, null, {}).catch(() => null);
  const by = r.doc.devices[rec.by];
  const byWho = by ? personName(by, box && box.nodes) : null;
  return json(200, {
    key, watcher: await helloDoc(env, core), device: r.device, devices: deviceList(r.doc, d.id),
    oneTap: oneTapReady(env, box), by: by ? { label: by.label, ...(byWho ? { who: byWho } : {}) } : null,
  });
}

// The config doc whole (readConfig: never an older copy KV hands back right after this isolate's write).
async function storedConfig(env) {
  return readConfig(env);
}

// POST /api/v1/session: today's signed cookie, payload {d: deviceId, exp}, no key in it.
// Stateless; the device must be one this watcher paired.
async function session({ env, body }) {
  if (!isDeviceId(body.deviceId)) return badRequest("deviceId is missing or not an id.");
  const doc = await loadAppDevices(env);
  if (!doc.devices[body.deviceId]) return apiError(401, "unauthorized", "This device isn't paired with this watcher. Pair it again.");
  const maxAge = Math.floor(SESSION_MS / 1000);
  const kf = await sessionKeyFp(env);
  const value = await sign(env, { d: body.deviceId, ...(kf ? { kf } : {}), exp: Date.now() + SESSION_MS });
  return json(200, { cookie: { name: appCookie(), value, path: "/", maxAge, secure: true, httpOnly: true, sameSite: "Lax" } },
    { "set-cookie": `${appCookie()}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}` });
}

// DELETE /api/v1/session: Sign out everywhere. Every cookie session ends, this watcher's page in any browser and the
// apps' own (each app signs in again by itself with the key). The key stays as it is: to cut off a device that has
// the key, change the key. One write.
async function signOutEverywhere({ env }) {
  await bumpSessions(env);
  return json(200, { ok: true });
}

// A browser's sign-in on a public watcher: the pairing link, or the
// bare key, pasted into /login. Throttled with the API's wrong keys.
export function keyFromLink(text) {
  const s = String(text || "").trim();
  const hash = s.indexOf("#");
  if (hash >= 0) {
    const k = new URLSearchParams(s.slice(hash + 1)).get("k");
    return k && /^[A-Za-z0-9_-]{16,128}$/.test(k) ? k : "";
  }
  return /^[A-Za-z0-9_-]{16,128}$/.test(s) ? s : "";
}

const LOGIN_MAX = 8 * 1024;
export async function linkLogin(env, request, url) {
  const ip = clientIp(request);
  // A link is a few hundred bytes: the form is read up to LOGIN_MAX and no further.
  let form = null;
  try {
    const buf = await readCapped(request, LOGIN_MAX);
    if (buf) form = await new Request(url, { method: "POST", headers: { "content-type": request.headers.get("content-type") || "" }, body: buf }).formData();
  } catch { form = null; }
  const pasted = keyFromLink(form && (form.get("link") || form.get("key")));
  const key = await watcherKey(env);
  // The key first, as keyAuth: the right link always signs in; wrong ones are counted.
  if (!pasted || !key || !(await digestEq(pasted, key))) {
    const fails = await readFails(url.origin, ip);
    if (fails >= MAX_FAILS) return { status: 429, error: "Too many tries. Wait 15 minutes, then paste the link again." };
    await bumpFails(url.origin, ip, fails);
    return { status: 401, error: "That link doesn't open this watcher. Copy the whole pairing link and try again." };
  }
  await clearFails(url.origin, ip);
  const maxAge = Math.floor(SESSION_MS / 1000);
  const kf = await sessionKeyFp(env);
  const value = await sign(env, { b: 1, ...(kf ? { kf } : {}), exp: Date.now() + SESSION_MS });
  return { ok: true, cookie: `${appCookie()}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}` };
}

/* --------------------------------------------------------------- state */

// The checks as the app names them (1.0.16, the map's SERVER · RELAY · ADMIN).
// A WireGuard server's one check is its helper's report (1.2.1, index.js wgCheck): "helper".
const CHECK_LABEL = (c) => ({ health: wgKind(c.kind) ? "helper" : "server", derp: "relay", admin: c.adminName });
// That check has no response time: its `ms` is never said.
const checkMs = (c, ms) => (wgKind(c.kind) ? null : ms);
const hostOf = (h) => { try { return h ? new URL(h).host : null; } catch { return null; } };
const percentile = (v, p) => { const s = v.slice().sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) * p)] : null; };

// The last scheduled check's result per check, from the `recent` doc; a
// failed one says why, as the check did (`recent.why`, 1.0.9).
function lastChecks(c, core, recent) {
  const out = [];
  const why = (recent && recent.why) || {};
  for (const k of core.checksFor(c)) {
    const s = recent && recent.samples && recent.samples[k.key];
    if (!Array.isArray(s) || !s.length) continue;
    const v = s[s.length - 1];
    out.push({ key: k.key, label: CHECK_LABEL(c)[k.key], ok: v != null, ms: checkMs(c, v ?? null), ...(v == null ? { detail: why[k.key] || "failed at the last check" } : {}) });
  }
  return out;
}

// A device's `since` as the app shows it. Offline and seen again after the check that first had it off: it blinked
// back between two checks, so this drop is the later one (1.3.47). Only here: the alerts' own waits count from the
// stored `since`, or an exit node that reconnects for a second every few minutes would never be said offline.
function spanSince(online, since, lastSeen, now) {
  if (online || !Number.isFinite(since) || !Number.isFinite(lastSeen) || lastSeen <= since) return since || null;
  return Math.min(lastSeen, now);
}

// GET /api/v1/state, from what is stored (no probe, no write). `live`: Check now's
// results, which take the checks' place.
// `seen`: the source's live list (liveDevices), read with them: each device's on or off as of now, not the last check's.
export async function stateDoc(env, core, request, live = null, seen = null) {
  const c = cfg(env);
  const now = Date.now();
  const loaded = core.loadState(env);
  const [state, recent, settings, box, src, doc] = await Promise.all([
    loaded, Promise.resolve(core.loadedRecent(env, loaded)).catch(() => null), core.loadSettings(env), core.storedNodes(env, null, { seen: loaded }),
    isPublic(env) ? loadSource(env) : null, loadAppDevices(env)]);
  const results = live || (c.kind === "demo" ? await core.probeAll(env) : null);
  const checks = results
    ? results.map((r) => ({ key: r.key, label: CHECK_LABEL(c)[r.key] || r.label, ok: r.ok, ms: r.ok ? checkMs(c, r.ms) : null, ...(r.ok ? {} : { detail: r.detail }) }))
    : lastChecks(c, core, recent);
  const failing = checks.filter((x) => !x.ok).map((x) => x.key);
  const serverFailing = failing.includes("health") || failing.includes("derp");
  const status = !c.configured || (!recent && !results) ? "unknown"
    : results ? (serverFailing ? (state.core.down ? "down" : "failing") : "up")
    : state.core.down ? "down" : state.core.failStreak > 0 ? "failing" : "up";
  const since = state.core.down ? state.core.firstFailAt || state.core.since : null;
  // Since when each failing check has failed (1.0.9): the server's two from
  // its first failed check, the admin page's from its own. `failingSince` is
  // the server's while it fails, before the alert too (`since` waits for it).
  const failFrom = { health: state.core.firstFailAt || since || null, derp: state.core.firstFailAt || since || null,
    admin: state.admin.firstFailAt || state.admin.since || null };
  for (const x of checks) if (!x.ok) x.since = failFrom[x.key] ?? null;
  const failingSince = status === "failing" || status === "down" ? state.core.firstFailAt || since || null : null;
  const adminFailing = failing.includes("admin") || !!state.admin.down;
  // Devices: the merged node map, a9's watch, the 64 that matter most.
  // Not while the server was last known down: just restarted, it lists its devices as off until they reconnect.
  if (state.core.down) seen = null;
  const fresh = new Map((seen || []).map((r) => [String(r.id), r]));
  const nodes = Object.entries((box && box.nodes) || {}).map(([id, n]) => {
    const r = fresh.get(id);
    return r && !!r.online !== !!n.online ? { id, ...n, online: !!r.online, since: now, lastSeen: r.lastSeen || (r.online ? now : n.lastSeen) } : { id, ...n };
  });
  const a9 = settings.alerts.a9;
  const watch = new Set(a9 && a9.on !== false ? (Array.isArray(a9.nodes) ? a9.nodes.map(String) : core.exitWatch(box, now)) : []);
  // a22's picks too (1.3), for an app that knows it (Pingaling-Knows: devwatch): an older app's `watched` keeps
  // a9's meaning, so its "off, alerts on" red never shows for a device it gets no alert for. Only where the row
  // applies (not WireGuard, not the personal edition).
  const a22 = settings.alerts[core.DEV_ROW];
  // a22's picks are their own set: 1.2's a9 guard (a9Speaks: exit nodes only) must not hide them.
  const devWatch = new Set();
  if (a22 && a22.on !== false && Array.isArray(a22.nodes) && appKnows(request, ROW_KNOWS[core.DEV_ROW])
    && core.alertRows(env, settings, box, src).some((r) => r.id === core.DEV_ROW)) for (const id of a22.nodes) devWatch.add(String(id));
  const exits = nodes.filter((n) => n.exit);
  const list = nodes.slice().sort((a, b) => Number(watch.has(b.id) && !!b.exit) - Number(watch.has(a.id) && !!a.exit) || Number(!!b.online) - Number(!!a.online) || String(a.name).localeCompare(String(b.name)))
    .slice(0, 64).map((n) => ({ id: n.id, name: n.name || n.id, online: !!n.online, lastSeen: n.lastSeen || (n.online ? now : n.since) || null,
      exit: !!n.exit, watched: devWatch.has(n.id) || (watch.has(n.id) && core.a9Speaks(env, n, now)), city: (n.net && n.net.city) || null, lat: n.net && n.net.lat != null ? n.net.lat : null, lon: n.net && n.net.lon != null ? n.net.lon : null }));
  // The history and versions as the page reads them: on the demo, its
  // made-up ones (demoState), as its page shows.
  const view = c.kind === "demo" ? demoState(state, now) : state;
  // Uptime: 30 days, the hours of the last day an outage touched, the typical
  // response time over the day.
  const up = uptimeOf(view, since, now);
  const typ = [];
  for (const [hk, bucket] of Object.entries((recent && recent.hours) || {})) {
    if (Date.parse(hk + ":00:00Z") < now - 864e5) continue;
    const v = bucket && bucket.health && bucket.health.v;
    if (Array.isArray(v) && v.length) typ.push(percentile(v, 0.25));
  }
  // Alerts on and in all, as the app's Notifications sheet counts them (the rows this app can show).
  const rows = rowsFor(core.alertRows(env, settings, box, src), request);
  // Upkeep: the page's package rows; the updates are releases newer than what runs.
  const job = await helperJob(env, box, now);
  // Smart One-tap (1.3), only for an app that knows it (Pingaling-Knows: onetap; App Review 2.5.2): each row's
  // One-tap and who the helper trusts. On the demo its made-up reboot, security fix and Tailscale update.
  const knowsOt = oneTapOn(env) && fromApp(request) && appKnows(request, "onetap");
  // Update Docker (1.3.17): only for an app that knows it (Pingaling-Knows: dockerup); an older one keeps
  // Docker's copy-the-command card exactly as it was.
  const knowsDk = knowsOt && appKnows(request, "dockerup");
  // The server checks (1.3.17): automatic updates, the firewall, container images, nginx and Traefik, only for
  // an app that knows them (Pingaling-Knows: srvchecks); the page gets them all.
  const knowsChk = appKnows(request, "srvchecks");
  // The rest of 1.3.4 (Pingaling-Knows: app134): its SSH and Disk health rows, Approve shared networks
  // and the one-time key, in one word so the app stays within the 16 an older watcher keeps.
  const knows134 = appKnows(request, "app134");
  // The server one-taps (1.3.21): Update Caddy and nginx, Turn on automatic updates, Restart a service, Free
  // up disk space, Restart a container, only for an app that knows them (Pingaling-Knows: srvfix).
  const knowsSf = knowsOt && appKnows(request, "srvfix");
  // NetBird's own server on a plain helper's machine (1.3.27): its Upkeep row, Update NetBird and its Nightly
  // backup row, only for an app that knows them (1.3.5's: `app135`, from its version).
  const knows135 = appKnows(request, "app135");
  const nbHide = (i) => !knows135 && i.pkg === "netbird";
  const knowsFill = isPublic(env) && appKnows(request, "diskcast");
  // Update Headplane (1.3.31): its row's `oneTap` or `byHand`, only for an app that knows it (1.3.6's: `app136`,
  // from its version); an older one keeps Headplane's copy-the-command card exactly as it was.
  const knowsHp = knowsOt && appKnows(request, "app136");
  // The access-rules safety net (1.3.7): Upkeep's Access rules row, and its Roll back One-tap, only for an app
  // that knows them (1.3.7's: `rules137`, from its version).
  const knowsRules = isPublic(env) && appKnows(request, "rules137");
  // What makes calls drop (1.3.8): Upkeep's six rows (calls.js CALLS_ROWS), for an app whose version says it.
  const knowsCalls = appKnows(request, "calls138");
  // Server control (1.3.8): its rows and One-taps, only for an app that knows them (`ctl138`, its version).
  const knowsCtl = isPublic(env) && appKnows(request, "ctl138");
  const ubox = knowsOt ? Actions.demoOneTapBox(box, c, now, knowsDk, knowsSf, knowsHp, knowsRules, knowsCtl) : box;
  const uview = knowsOt && c.kind === "demo" ? { ...view, versions: { ...(view.versions || {}), tailscale: Actions.DEMO_TS.latest,
    ...(knowsDk ? { docker: Actions.DEMO_DK.latest } : {}), ...(knowsSf ? { caddy: Actions.DEMO_CD.latest, nginx: Actions.DEMO_NG.latest } : {}),
    ...(knowsHp ? { headplane: Actions.DEMO_HP.latest } : {}) } } : view;
  const items = core.upkeepItems(env, uview, ubox, job);
  // Clean up devices (1.3.7): devices not seen in 30 days and likely duplicates, for an app that knows
  // `tools137` (its version says it).
  const cleanup = isPublic(env) && fromApp(request) && appKnows(request, "tools137") ? cleanupView(core, env, c, nodes, box, now) : null;
  // The count and summary are of the rows this app gets: nginx and Traefik only for one that knows `srvchecks` (1.3.17).
  const ups = items.filter((i) => i.update && (knowsChk || !CHECK_PKGS.includes(i.pkg)) && !nbHide(i));
  // The server's own rows and the tile's trouble, from its helper (helper 1.1.0).
  // 1.3.8: DNS at boot and Sign-in, after them, for an app that knows `hs138` (its version).
  const knowsHs = isPublic(env) && hsApp(request) && (c.kind === "headscale" || c.kind === "demo");
  const vit = withCtlRows(withHsRows(withRulesRow(core.vitalsView(env, ubox, now), knowsRules, c, ubox, now), knowsHs, c, ubox, now), knowsCtl, c, ubox, now);
  // Tonight at 3 AM (1.3.8): offered on the rows that take it, for an app that knows it (`tonight`, its version).
  const knowsLt = isPublic(env) && appKnows(request, "tonight");
  const oneTap = knowsOt ? await oneTapState(env, core, ubox, job, state, vit, items, now, knowsDk, knowsSf, knows135, knowsHp, knowsRules, knowsLt, knowsCtl) : null;
  const lastCore = (view.history || []).find((h) => h.kind === "core");
  // The phone's reading, else the alerts batch's, as the page reads it (the
  // demo's made-up 52 days, 1.0.9).
  const cert = isPublic(env) ? (c.cert && c.cert.notAfter) || view.certNotAfter || null : state.certNotAfter;
  const version = (box && box.versions && box.versions.headscale) || (state.src && state.src.hsVersion) || null;
  const at = core.serverPlace(c, box);
  const place = at ? { city: at.city || null, lat: at.lat, lon: at.lon } : null;
  const cf = (request && request.cf) || null;
  const viaIds = cf && box ? await core.viaNodes(env, request, box, src) : [];
  // Sites & servers: the Sites tile and Health's line. null with none.
  const sites = isPublic(env) ? Sites.siteSummary(c.kind === "demo" ? Sites.DEMO_SITES : c.sites || [], (recent && recent.sites) || null, now, state.siteHistory) : null;
  return {
    watcher: { version: WATCHER_VERSION, checkedAt: (recent && recent.at) || null, nextCheckAt: nextTick(now), intervalSec: 300 },
    server: { name: c.name, kind: c.kind, address: serverless(c.kind) ? null : hostOf(c.host),
      version: serverless(c.kind) ? null : version,
      tls: cert ? { notAfter: cert, days: Math.floor((cert - now) / 864e5) } : null, place },
    status,
    since,
    failingSince,
    checks,
    admin: core.checksFor(c).some((k) => k.key === "admin") ? { down: !!state.admin.down, since: adminFailing ? state.admin.firstFailAt || state.admin.since || null : null } : null,
    devices: {
      // Check now's own live list (1.3.47): when it was read. Absent: the last check's.
      ...(seen ? { readAt: now } : {}),
      total: nodes.length, online: nodes.filter((n) => n.online).length,
      exitNodes: { total: exits.length, online: exits.filter((n) => n.online).length },
      offline: nodes.filter((n) => !n.online).slice(0, 16).map((n) => ({ id: n.id, name: n.name || n.id, since: n.since || null })),
      list,
    },
    uptime: { days: 30, pct: up.pct, outages: up.outages, typicalMs: typ.length && !wgKind(c.kind) ? percentile(typ, 0.5) : null, hours24: up.hours24 },
    alerts: { on: rows.filter((a) => a.on !== false).length, total: rows.length },
    upkeep: { updates: ups.length, summary: ups.length ? ups.map((i) => `${i.pkg} ${i.latest}`).join(", ") : null,
      items: (oneTap ? oneTap.items : items).filter((i) => (knowsChk || !CHECK_PKGS.includes(i.pkg)) && !nbHide(i)),
      // Helper 1.1.0, only while a helper reports the server's health (absent otherwise, and from an older
      // watcher): the Server sheet's rows, the tile's first trouble and whether a reboot waits.
      // `ignored` (1.3.4): the services ignored here, failing or not, for Upkeep's Ignored services and Stop ignoring.
      // The rows 1.3.4 added (SSH's, Disk health) only for an app that knows `app134` too, and an older one's line never
      // names a failing disk it has no row for.
      // A plain helper's machine's Nightly backup row is NetBird's server's (1.3.27): an app135 app's.
      // The disk-full forecast (1.3.6): the disk row's `fill`, and a calm disk row to carry one, for an app that knows
      // `diskcast` (vitals.js withFill).
      ...(vit ? { server: (knowsFill ? withFill((oneTap ? oneTap.rows : vit.rows), vit.model, boxConf(c, ubox)) : (oneTap ? oneTap.rows : vit.rows))
          .filter((r) => (knowsChk || !CHECK_ROWS.includes(r.id)) && (knows134 || !ROWS_134.includes(r.id)) && (knowsCalls || !CALLS_ROWS.includes(r.id))
          && (knows135 || !(r.id === "backup" && plainKind(c.kind)))),
        issue: knows134 ? vit.issue : upkeepFlags(vit.model, true).issue, reboot: vit.reboot, ignored: c.ignoredUnits } : {}),
      ...(oneTap ? { oneTap: oneTap.view } : {}),
      // A Tailscale or NetBird network (1.3.26): the machine a plain helper watches ({name}), or the offer to
      // add one ({offer: true}). Absent on any other network.
      ...(plainKind(c.kind) && c.configured ? { box: boxView(c, box) } : {}),
      ...(cleanup ? { cleanup } : {}) },
    sites,
    // Maintenance mode (maint.js): {from, until} while it's on.
    maintenance: isPublic(env) ? maintView(c, now) : null,
    // A WireGuard server's line: what its helper said last, or that it stopped (never "not answering": nothing was asked).
    outage: status === "down" || (since && serverFailing) ? { id: `o_${since}`, startedAt: since, failing,
      line: wgKind(c.kind) ? ((wgStatus(box, c, now) || {}).line || `The helper on ${c.name} stopped reporting.`) : `${failingText(failing)} not answering.`,
      // I'm on it (1.3.6): who has it ({who, at}), once someone took it.
      ...(tookFor(c, since) ? { took: { who: tookFor(c, since).who, at: tookFor(c, since).at } } : {}) } : null,
    lastOutage: lastCore ? { startedAt: lastCore.at - lastCore.ms, endedAt: lastCore.at, ms: lastCore.ms } : null,
    viewer: viewerOf(core, request, box, viaIds),
    // What the Check now control counts: the server or each
    // watched exit node (the badge's open problems), and since 1.1.1
    // each site down too, as the tick's control push counts them.
    downCount: (serverFailing || state.core.down ? 1 : Object.keys(state.nodeAlerts || {}).length) + (sites ? sites.down : 0),
    _doc: doc,
  };
}

// Which exit node, carrier and city this request comes through: its own, never
// another device's (1.3.9: Check now's 20-second answer is shared).
function viewerOf(core, request, box, viaIds) {
  const cf = (request && request.cf) || null;
  if (!cf) return null;
  return { org: core.shortOrg(cf.asOrganization) || null, exitNodeId: viaIds.find((id) => box && box.nodes[id] && box.nodes[id].exit) || null, city: cf.city || null,
    // How this works' "You:" line (1.0.9), the page's connInfo.
    conn: core.connInfo(request) || null };
}

// The same for a request that doesn't build the whole state (a Check now inside
// its 20 seconds): the stored devices and their source only, no check, no write.
async function viewerFor(env, core, request) {
  if (!request || !request.cf) return null;
  try {
    const loaded = core.loadState(env);
    const [box, src] = await Promise.all([core.storedNodes(env, null, { seen: loaded }), isPublic(env) ? loadSource(env) : null]);
    const viaIds = box ? await core.viaNodes(env, request, box, src) : [];
    return viewerOf(core, request, box, viaIds);
  } catch { return null; }
}

// The next tick of the 3-59/5 cron after `now`.
function nextTick(now) {
  const m = new Date(now);
  m.setUTCSeconds(0, 0);
  let t = m.getTime();
  do t += 60e3; while (new Date(t).getUTCMinutes() % 5 !== 3);
  return t;
}

// The 30 days' uptime: the percent, the outages (one under way, `since`,
// counts) and the last 24 hours, `false` where an outage touched the hour.
function uptimeOf(state, since, now) {
  const hist = (state.history || []).filter((h) => h.kind === "core" && now - h.at < 30 * 864e5);
  const downMs = hist.reduce((a, h) => a + h.ms, 0) + (since ? now - since : 0);
  const spans = [...hist.map((h) => [h.at - h.ms, h.at]), ...(since ? [[since, now]] : [])];
  const hours24 = Array.from({ length: 24 }, (_, i) => {
    const from = now - (24 - i) * 3600e3, to = from + 3600e3;
    return !spans.some(([a, b]) => a < to && b > from);
  });
  return { pct: Math.round((100 - (downMs / (30 * 864e5)) * 100) * 100) / 100, outages: hist.length + (since ? 1 : 0), hours24 };
}

const publicState = (s) => { const { _doc, downCount, ...rest } = s; return rest; };

async function getState({ env, core, request }) {
  return json(200, publicState(await stateDoc(env, core, request)));
}

// GET /api/v1/uptime: the Uptime sheet as numbers, what the page draws, the
// demo's made-up history on the demo; the percent is /state's. No write.
async function getUptime({ env, core, request }) {
  const now = Date.now();
  const loaded = core.loadState(env);
  const [stored, recent, box] = await Promise.all([loaded, Promise.resolve(core.loadedRecent(env, loaded)).catch(() => null),
    core.storedNodes(env, null, { seen: loaded })]);
  const state = cfg(env).kind === "demo" ? demoState(stored, now) : stored;
  const since = state.core.down ? state.core.firstFailAt || state.core.since : null;
  const sheet = core.uptimeSheet(state, recent);
  // A WireGuard server's check is its helper's report (1.2.1): it has no response times to chart, and its outages
  // are said in the helper's words (never "not answering": nothing was asked).
  if (wgKind(cfg(env).kind)) {
    for (const k of Object.keys((sheet.series && sheet.series.health) || {})) sheet.series.health[k] = sheet.series.health[k].map(() => null);
    for (const s of Object.values(sheet.spans || {})) Object.assign(s, { typicalMs: { health: null, derp: null, admin: null }, lowMs: null, highMs: null, far: 0 });
    sheet.outages = sheet.outages.map((o) => {
      const what = /no WireGuard interface/.test(o.where || "") ? "WireGuard down" : /couldn't read WireGuard/.test(o.where || "") ? "Helper couldn't read WireGuard" : "Helper stopped reporting";
      return o.kind === "core" ? { ...o, what, ...(o.line ? { line: what } : {}) } : o;
    });
  }
  return json(200, { pct: uptimeOf(state, since, now).pct, checkedAt: (recent && recent.at) || null, ...sheet,
    vitals: vitalsJson(core.vitalsView(env, box, now), appKnows(request, "diskcast") ? boxConf(cfg(env), box).name : null,
      appKnows(request, "exits138") && box ? box.health || {} : null) });
}

// GET /api/v1/trends (1.3.7): the last 30 days, a row a day (trends.js): each check's response time, the disk, the memory free,
// the uptime and the boot time, today's so far last. What `recent` keeps, with the helper's report and the outages
// beside it; the demo's month made up. One read of each, no write. 404 on the personal edition.
async function getTrends({ env, core }) {
  if (!isPublic(env)) return notFound();
  const now = Date.now(), c = cfg(env);
  const loaded = core.loadState(env);
  const [state, recent, box] = await Promise.all([loaded, Promise.resolve(core.loadedRecent(env, loaded)).catch(() => null),
    core.storedNodes(env, null, { raw: true, seen: loaded })]);
  if (c.kind === "demo") return json(200, { days: TREND_DAYS, rows: demoTrends(now, box && box.health ? box.health.boot : null) });
  const since = state.core && state.core.down ? state.core.firstFailAt || state.core.since : null;
  const rows = trendRows(recent && recent.trend, { now, hours: recent && recent.hours, reading: core.hourReading,
    helper: helperNow(box, now, HELPER_STALE_MS), history: state.history, downSince: since, diskDays: box && box.diskDays,
    sig: netSigOf(c), drop: wgKind(c.kind) ? ["health"] : [] });
  return json(200, { days: TREND_DAYS, rows });
}

// Home-network gadgets (1.3.36, gadgets.js): the gadgets on the server's own network the helper lists, and
// the ones you watch or named (the config doc's picks), watched first, as gadgetsDoc words them; `host` is whose network
// (a plain helper's machine's name). One read of the stored report, no write. The demo's made up. 404 on the personal
// edition.
async function getGadgets({ env, core }) {
  if (!isPublic(env)) return notFound();
  const c = cfg(env), now = Date.now();
  if (c.kind === "demo") {
    const picks = Object.keys(c.gadgets).length ? c.gadgets : demoPicks();
    return json(200, gadgetsDoc({ part: demoGadgets(now, picks), picks, at: now - 40e3, host: c.name, now }));
  }
  const box = await core.storedNodes(env, null, { raw: true });
  return json(200, gadgetsDoc({ part: box && box.gadgets, picks: c.gadgets, at: box && box.helperAt, host: boxConf(c, box).name, now }));
}

// Rename (`name`: your own, or null to clear it) and Watch (`watch`) on one gadget: a gadget the helper lists now, or one
// already picked. Written to the config doc only when it changed; the helper pings a newly watched one from its next
// report but one (the watcher's answer names it first). Answers the gadget as GET does.
async function patchGadget({ env, core, args, body }) {
  if (!isPublic(env)) return notFound();
  const [id] = args;
  const c = cfg(env), now = Date.now();
  const demo = c.kind === "demo";
  // From the stored doc, not this isolate's copy (up to 30 s old): Watch on the printer landing on one isolate and on the
  // camera on another, within 30 s, kept only the camera's. As every other config change.
  const doc = await storedConfig(env);
  const stored = demo && !demoFresh(doc.gadgetsAt) ? {} : validGadgets(doc.gadgets);
  const picks = demo && !Object.keys(stored).length ? demoPicks() : stored;
  const box = demo ? null : await core.storedNodes(env, null, { raw: true });
  const part = demo ? demoGadgets(now, picks) : box && box.gadgets;
  const r = pickChange(picks, id, body, !!(part && part.gs && part.gs[id]) || !!picks[id]);
  if (r.error) return apiError(...r.error);
  await updateConfig(env, { gadgets: r.picks, ...(demo ? { gadgetsAt: now } : {}) });
  const out = gadgetsDoc({ part: demo ? demoGadgets(now, r.picks) : part, picks: r.picks, at: demo ? now - 40e3 : box && box.helperAt,
    host: demo ? c.name : boxConf(c, box).name, now });
  return json(200, { ok: true, gadget: out.gadgets.find((g) => g.id === id) || null });
}

// The server's vitals atop the Uptime sheet (helper 1.1.0), the
// page's tiles and words with the numbers behind them. null without a
// helper reporting the server's health (the demo's are made up).
// `fillFor`: the box's name for an app that knows `diskcast` (1.3.6): `diskFill` ({days, perDay, line}) or null, the
// disk-full forecast Health shows under its tiles; absent for any other app.
function vitalsJson(v, fillFor = null, more = null) {
  if (!v) return null;
  const m = v.model;
  return {
    // 1.3.8 (exits.js), for an app that knows exits138: the CPU's share in the last report and since when it
    // has been busy (the note, ms), another nightly backup the server runs (Upkeep), and what changed on the server, newest
    // first (the timeline).
    ...(more ? { cpuPct: more.ld && !m.stale ? more.ld.p : null, busySince: more.ld && more.ld.b && !m.stale ? more.ld.b * 1000 : null,
      otherBackups: (more.ob || []).map((b) => ({ name: b.n, kind: b.w, at: b.at ? b.at * 1000 : null, ok: typeof b.ok === "boolean" ? b.ok : null })),
      timeline: timelineView(more) } : {}),
    ...(fillFor ? { diskFill: m.stale ? null : fillJson(m.fill, fillFor) } : {}),
    at: m.at, stale: m.stale, note: v.note || null, tiles: v.tiles,
    bootAt: m.boot ? m.boot * 1000 : null, diskPct: m.disk ?? null, memTotalMB: m.memTotal ?? null, memAvailMB: m.memAvail ?? null,
    // `failed` is the helper's word; `down` leaves out the muted ones (1.3.4): `quiet` by default, `ignored` here.
    failed: m.failed || [], down: m.down, quiet: m.quiet, ignored: m.ignored,
    headscale: { state: (m.svc && m.svc.headscale) || null, local: m.hsLocal ?? null },
    updates: m.updates ?? null, security: m.security ?? null,
    reboot: m.reboot ? { since: m.reboot * 1000, why: m.rebootWhy || null, for: m.rebootFor } : null,
    // The last nightly backup, as it stands: "ok", "failed", "late", "skipped" (Postgres).
    backup: m.backup ? { at: m.backup.at * 1000, state: m.backupIs, bytes: m.backup.bytes ?? null, nodes: m.backup.nodes ?? null, why: m.backup.why || null } : null,
    // 1.3.31 (helper 1.3.15): the hottest thermal zone in whole degrees C (null where it has none: most VMs), and a
    // Raspberry Pi's own word, throttled now and under-voltage now (null off a Pi). The app shows it in its Weather unit.
    tempC: m.temp ?? null, throttled: m.thr ? m.thr.now : null, underVoltage: m.thr ? m.thr.uv : null,
  };
}

// GET /api/v1/seen (seen.js): what reached the watcher with this request.
async function seen({ env, request }) {
  return json(200, await seenAnswer(request, env));
}

// GET /api/v1/vpnlist (1.3.16): the VPN list this watcher fetched this week, as plain text in the app's file format (a dated
// `#` line, then a range a line), straight from KV: nothing parsed here. 404 no_list before the first weekly fetch,
// and on the demo, which asks nothing outside: the app keeps the copy it has.
async function getVPNList({ env }) {
  const text = await keptList(env);
  if (!text) return apiError(404, "no_list", "This watcher hasn't fetched the VPN list yet.");
  return new Response(text, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", ...HEADERS, "pingaling-list-day": listDay(text) || "" } });
}

// POST /api/v1/check: every check now, warm-timed; no alert state touched, no KV write.
// 20 seconds apart per watcher (edge cache); inside that, 429 carrying the
// last answer, which callers treat like a 200.
async function check({ env, core, request }) {
  const cache = edgeCache();
  // One answer per kind of app (1.3.9): what an app knows (Pingaling-Knows) trims the state, so a 1.2 app's answer
  // never stands in for a 1.3 app's. The probes still run once per 20 s per watcher for any one kind.
  const knows = (knowsList(request) || ["*"]).join(",");
  const key = new Request(`https://watcher.invalid/__api-check/${encodeURIComponent(knows)}`);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const last = await hit.json();
        const wait = Math.max(1, CHECK_COOLDOWN_S - Math.floor((Date.now() - last.at) / 1000));
        // The viewer is this request's own: another device's exit node and city never come back here (1.3.9).
        const state = last.state ? { ...last.state, viewer: await viewerFor(env, core, request) } : last.state;
        return apiError(429, "too_many", "Checked a moment ago.", { retryAfter: wait, state, msg: last.msg, changed: last.changed, label: last.label });
      }
    } catch { /* a miss */ }
  }
  // The devices as of now too (1.3.47): the last check's could say "1 down" under "All passing" for 5 minutes.
  const [results, seen] = await Promise.all([core.probeAll(env),
    isPublic(env) && cfg(env).kind !== "demo" && cfg(env).configured ? core.liveDevices(env).catch(() => null) : null]);
  const s = await stateDoc(env, core, request, results, seen && seen.ok && !seen.none ? seen.nodes : null);
  const recent = await env.STATE.get("recent", "json").catch(() => null);
  const before = lastChecks(cfg(env), core, recent);
  const changed = before.length ? before.some((b) => { const r = results.find((x) => x.key === b.key); return r && r.ok !== b.ok; }) : false;
  const bad = results.filter((r) => !r.ok);
  const out = {
    state: publicState(s),
    msg: bad.length ? `Failing · ${bad.map((r) => CHECK_LABEL(cfg(env))[r.key] || r.label).join(", ")}` : "All passing",
    changed,
    label: s.downCount ? `${s.downCount} down` : "All up",
  };
  if (cache) {
    try { await cache.put(key, Response.json({ ...out, at: Date.now() }, { headers: { "cache-control": `max-age=${CHECK_COOLDOWN_S}` } })); } catch { /* next time */ }
  }
  return json(200, out);
}

function edgeCache() {
  try { return (globalThis.caches && caches.default) || null; } catch { return null; }
}

/* ------------------------------------------------------------- weather */

// MET Norway or the NWS for each place, cached (weather.js); the
// demo's made up, with no fetch. Never a KV read or write.
async function getWeather({ env, ctx, url }) {
  const a = await weatherAnswer(url, { demo: cfg(env).kind === "demo", waitUntil: ctx && ctx.waitUntil ? (p) => ctx.waitUntil(p) : null });
  return a.error ? badRequest(a.error) : json(a.status, a.body);
}

/* ------------------------------------------------------------- devices */

// GET /api/v1/devices, from the merged node map the cron keeps (no source call). With
// ?live=1 (1.0.9, the page's 15-second refresh), on a public watcher: the
// page's own live read (loadDevices: its 10 s edge cache, the names given
// here), the stored places, updates and netcheck laid over by id; when the
// source can't be read, 502 with the stored list and the page's words
// (`unavailable`). No KV write either way.
async function devices({ env, core, url, request }) {
  const c = cfg(env);
  const now = Date.now();
  // 1.3.21: the subnets a device offers that aren't approved yet, only for an app that knows them
  // (Pingaling-Knows: app134, the rest of 1.3.4 in one word; App Review 2.5.2), so an older app never gets a line it can't act on.
  const subOk = appKnows(request, "app134");
  const loaded = core.loadState(env);
  const live = isPublic(env) && url.searchParams.get("live") === "1";
  const [box, state, asked] = await Promise.all([core.storedNodes(env, null, { seen: loaded }), loaded, live ? core.liveDevices(env) : null]);
  // No key and no fresh helper report is nothing to read, not a failed read:
  // the stored answer, as without ?live.
  const read = asked && !asked.none ? asked : null;
  // The newest client release a device's `update` points to: Tailscale's last
  // told (a5), or NetBird's newest.
  const latestTs = c.kind === "netbird" ? state.src && state.src.nbLatest : state.src && state.src.tsTold && state.src.tsTold.version;
  const stored = (box && box.nodes) || {};
  // What only the stored map knows: where it connects from, its update, and
  // its last netcheck (`udp`, `hardNat`: the page's u and h).
  // 1.0.12, what the page's map and cards draw from the server helper:
  // the server's round trip to it (`ping`), the relay it would use (`derp` and
  // the page's name for it), the exit node it goes out through (`exitVia`),
  // reconnects this hour, and whether it is the server's own node.
  const self = core.selfNode(env, box);
  const relayFor = (d) => (Number.isInteger(d) && d > 0 ? (c.derpNames && c.derpNames[String(d)]) || (c.kind === "headscale" && d === 999 ? `${c.name}'s relay` : "a Tailscale relay") : null);
  // A helper-only map past an hour old shows no round trips or routes, as the
  // page doesn't (boxNets); `on`: the live read's online, when there is one.
  const helperOk = !(box && box.source === "helper") || (box.helperAt && Date.now() - box.helperAt < HELPER_STALE_MS);
  const exitsOk = appKnows(request, "exits138");
  const said = exitsOk ? exitSaid(state.exitIp) : {};
  const known = (n, id, on = n.online) => ({
    place: n.net ? { city: n.net.city || null, region: n.net.region || null, country: n.net.country || null, lat: n.net.lat ?? null, lon: n.net.lon ?? null, isp: n.net.org || null, asn: n.net.asn || null, type: netKind(n.net.asn, n.net.org) } : null,
    update: n.update && n.client && latestTs ? { from: n.client, to: latestTs } : null,
    udp: typeof n.u === "boolean" ? n.u : null, hardNat: typeof n.h === "boolean" ? n.h : null,
    ping: helperOk && on && n.ping && Number.isFinite(n.ping.ms) ? { ms: n.ping.ms, via: n.ping.via === "relay" ? "relay" : "direct" } : null,
    derp: helperOk && Number.isInteger(n.d) ? n.d : null, relayName: helperOk ? relayFor(n.d) : null,
    exitVia: helperOk && on && n.x && isId(n.x) ? String(n.x) : null,
    reconnects: helperOk && Number.isInteger(n.r) ? n.r : null,
    mothership: !!self && id === self,
    // 1.0.17 (headscale): when it joined and how, headscale's tags, the subnets
    // it shares, and an exit node offered but not approved yet.
    added: Number.isFinite(n.added) ? n.added : null, joinedBy: n.via || null, hsTags: Array.isArray(n.htags) ? n.htags : [],
    subnets: Array.isArray(n.subnets) ? n.subnets : [], exitPending: !!n.pend,
    ...(subOk && (c.kind === "headscale" || c.kind === "demo") ? { subnetsPending: Array.isArray(n.subp) ? n.subp : [] } : {}),
    // 1.3.4 (a26): the packet loss of the server's last pings to it, in percent (helper 1.3.9's `ping.pl`; 100 when
    // none answered, with no round trip), online only, for the card's "38 ms · 12% lost"; null without one.
    ...(subOk ? { loss: helperOk && on && n.ping && Number.isInteger(n.ping.pl) ? n.ping.pl : null } : {}),
    // A WireGuard peer (1.2.1): the bytes it has received and sent since the interface came up, as wg counts them.
    ...(wgKind(c.kind) ? { transfer: Number.isFinite(n.rx) && Number.isFinite(n.tx) ? { rx: n.rx, tx: n.tx } : null } : {}),
    // 1.3.8 (exits.js exitView), an exit node, for an app that knows exits138: where it goes out to the internet
    // (`wayOut`, the label), no internet behind it (`noNet`), and while it's in trouble the best `standby`.
    ...(exitsOk && n.exit && !wgKind(c.kind) ? { exitInfo: helperOk ? exitView({ box, id, n: { ...n, online: on }, said, self: self || "",
      slow: !!(state.slowRun && state.slowRun[id] && Number.isFinite(state.slowRun[id].said)) }) : null } : {}),
  });
  const nodes = read && read.ok
    ? read.nodes.map((r) => {
      const n = stored[r.id] || {};
      const k = known(n, r.id, !!r.online);
      // Updated since the last check: no "update" beside its new version.
      if (k.update && r.client && r.client !== n.client) k.update = null;
      return { id: r.id, name: r.name || r.id, online: !!r.online, since: !!n.online === !!r.online ? spanSince(r.online, n.since, r.lastSeen || n.lastSeen, now) : null,
        lastSeen: r.lastSeen || (r.online ? now : n.lastSeen || null) || null, addresses: Array.isArray(r.addresses) ? r.addresses : [],
        exitNode: !!r.exit, os: r.os || n.os || null, user: r.user && r.user !== "—" ? r.user : n.user || null,
        ...k, keyExpiry: r.expires || n.expires || null, client: r.client || n.client || null,
        // Approved since the cron's last read: the live read already routes it.
        exitPending: k.exitPending && !r.exit };
    })
    : Object.entries(stored).map(([id, n]) => ({
      id, name: n.name || id, online: !!n.online, since: spanSince(n.online, n.since, n.lastSeen, now), lastSeen: n.lastSeen || (n.online ? box.at : null) || null,
      addresses: Array.isArray(n.ips) ? n.ips : [], exitNode: !!n.exit, os: n.os || null, user: n.user || null,
      ...known(n, id), keyExpiry: n.expires || null, client: n.client || null,
    }));
  nodes.sort((a, b) => Number(b.online) - Number(a.online) || Number(b.exitNode) - Number(a.exitNode) || byNameCmp(a.name, b.name));
  // 1.3.8: a device pingaling calls by its own label (devtags.names) has the server's own name beside it
  // (`hsName`), for Rename on the server's field and words; for an app that knows hs138. Read only when a label exists.
  if (hsApp(request) && (c.kind === "headscale" || c.kind === "demo")) {
    const labels = ((await core.loadDevTags(env)) || {}).names || {};
    if (nodes.some((n) => labels[n.id])) {
      const raw = await core.storedNodes(env, null, { raw: true });
      for (const n of nodes) {
        const r = labels[n.id] && raw && raw.nodes && raw.nodes[n.id];
        if (r && typeof r.name === "string" && r.name && r.name !== n.name) n.hsName = r.name;
      }
    }
  }
  // Wake (1.3.7): an offline device the helper can wake on the server's own network (its `wk`) gets `oneTap`,
  // for an app that knows One-tap and imgwake (App Review 2.5.2). The job and the hour's asks are read only when one can show.
  if (box && oneTapOn(env) && fromApp(request) && appKnows(request, "onetap") && appKnows(request, "imgwake")) {
    const can = nodes.filter((n) => !n.online && stored[n.id] && stored[n.id].wk);
    const ot = c.kind === "demo" ? Actions.DEMO_ONETAP : box.onetap;
    if (can.length && (ot || (box.versions && box.versions.helper))) {
      const bc = boxConf(c, box);
      const jv = OneTap.jobView(await helperJob(env, box, now), bc.name, now);
      const hour = c.kind === "demo" ? null : Actions.hourRest(await Actions.loadAsks(env), bc, now);
      for (const n of can) {
        const t = Actions.wakeOneTap({ node: { ...stored[n.id], online: n.online, name: n.name, os: n.os }, box, ot, view: jv, c: bc, now, freshMs: OneTap.HELPER_FRESH_MS, hour });
        if (t) n.oneTap = t;
      }
    }
  }
  // Server control (1.3.8), for an app that knows `ctl138`: an exit node whose container the helper found on
  // the server gets `oneTap` (Restart, kind exit), and each device the server's peer relay carries now its partners
  // (`peerRelay`: {via, with: [names]}), the relay named as pingaling says it ("relay · homelab").
  if (box && isPublic(env) && fromApp(request) && appKnows(request, "ctl138")) {
    const bc = boxConf(c, box);
    // The demo's (App Review 2.1): its made-up relay carries the laptop to the office's exit node (control.js demoCtl).
    const partners = prPartners(c.kind === "demo" ? { health: { pr: demoCtl(now, null, box.nodes).pr }, helperAt: now } : box, now);
    for (const n of nodes) {
      const with_ = (partners[n.id] || []).map((id) => (stored[id] && stored[id].name) || `node ${id}`);
      if (with_.length && n.online) n.peerRelay = { via: ownRelay(bc.name), with: with_ };
    }
    const sc = box.onetap && box.onetap.sc;
    const exits = oneTapOn(env) && appKnows(request, "onetap") && sc && sc.xr ? nodes.filter((n) => n.exitNode && sc.xr[n.id] && !n.oneTap) : [];
    if (exits.length) {
      const jv = OneTap.jobView(await helperJob(env, box, now), bc.name, now);
      const hour = Actions.hourRest(await Actions.loadAsks(env), bc, now);
      for (const n of exits) {
        const t = Actions.exitOneTap({ box, ot: box.onetap, view: jv, c: bc, now, freshMs: OneTap.HELPER_FRESH_MS, hour }, n.id);
        if (t) n.oneTap = t;
      }
    }
  }
  const source = !box ? "none" : box.source === "helper" ? "helper" : meshApi(c.kind) ? c.kind : "headscale";
  const p = (state.src && state.src.problems) || {};
  const body = { source, at: read && read.ok ? now : (box && (box.nodesAt || box.at)) || null, nodes };
  if (read && !read.ok) {
    return apiError(502, "upstream", read.title || "The device list can't be read right now.", { ...body, stale: true,
      unavailable: { title: read.title || "", error: read.error || "", hint: read.hint || "" } });
  }
  if (read) return json(200, body);
  // The source can't be read just now: the last known list, marked stale.
  if (isPublic(env) && box && box.source !== "helper" && (p.hs_key_rejected || p.ts_secret_rejected || p.nb_token_rejected || (box.at && Date.now() - box.at > SRC_FRESH_MS))) {
    return apiError(502, "upstream", c.kind === "tailscale" ? "Tailscale can't be read right now." : c.kind === "netbird" ? "NetBird can't be read right now." : "headscale can't be read right now.", { ...body, stale: true });
  }
  return json(200, body);
}

// GET /api/v1/devices/<id>/history: one device's last 7 days, from `recent.devlog` (one KV read, no write). The demo's week is made up
// from its made-up devices; the personal edition keeps none (`available: false`).
async function deviceHistory({ env, core, args }) {
  const id = args[0];
  if (!isId(id)) return badRequest("That isn't a device id.");
  const now = Date.now();
  if (!isPublic(env)) return json(200, { ...historyAnswer(id, null, now), available: false });
  const c = cfg(env);
  if (c.kind === "demo") return json(200, { ...historyAnswer(id, demoLog(id, now), now), available: true });
  const recent = await env.STATE.get("recent", "json").catch(() => null);
  const log = recent && recent.devlog;
  const list = log && log.v === 1 && (log.sig ?? null) === netSigOf(c) && log.d ? log.d[String(id)] : null;
  return json(200, { ...historyAnswer(id, list, now), available: true });
}

/* -------------------------------------------------------------- events */

// GET /api/v1/events: what happened, for "While you were away". The cron
// keeps the public watcher's last 50 in its state; a personal watcher's come
// from its outage history.
async function events({ env, core, url }) {
  const since = Number(url.searchParams.get("since")) || 0;
  const state = await core.loadState(env);
  let list = Array.isArray(state.events) ? state.events : [];
  if (!isPublic(env)) {
    const name = cfg(env).name;
    list = (state.history || []).filter((h) => h.kind === "core").flatMap((h) => [
      { at: h.at - h.ms, kind: "server-down", name }, { at: h.at, kind: "server-up", name, ms: h.ms }]);
  }
  list = list.filter((e) => e && e.at > since).sort((a, b) => a.at - b.at).slice(-50);
  return json(200, { events: list, until: Date.now() });
}

/* ------------------------------------------------------------ push */

async function pushPut({ request, env, core, args, body }) {
  const id = args[0];
  if (!isDeviceId(id)) return badRequest("That device id isn't one.");
  const r = await registerDevice(env, id, body, knowsList(request));
  if (!r.ok) return r.status === 409 ? apiError(409, "conflict", "This watcher already has 8 devices. Remove one in the app on that device.") : badRequest(`${r.detail} isn't valid.`);
  // Send to: the first app device on a watcher joins
  // every row that is on and sends to no app device; a later one joins every
  // row that is on and lists app devices one by one. Nothing is removed.
  if (r.firstEver || r.isNew) {
    await core.editSettings(env, (s) => {
      for (const a of Object.values(s.alerts)) {
        if (a.on === false) continue;
        const chan = String(a.chan || "").split(",").filter(Boolean);
        if (!hasApp(a.chan)) { if (r.firstEver) a.chan = [...chan, "app"].join(","); }
        else if (!chan.includes("app") && !chan.includes(`app:${id}`)) a.chan = [...chan, `app:${id}`].join(",");
      }
    });
  }
  return json(200, { ok: true, devices: deviceList(r.doc, id) });
}

// The outage card's token {token, outageId}, or since 1.1 the
// install card's {token, jobId}: the card the app started itself
// for a one-tap Install or Roll back. On the demo, its made-up job's steps go
// to the card by the clock from here (demoCards).
async function pushActivity({ env, ctx, core, args, body }) {
  if (!isDeviceId(args[0])) return badRequest("That device id isn't one.");
  if (body.jobId !== undefined) {
    const r = await setJobActivity(env, args[0], body.token, body.jobId);
    if (!r.ok) return r.status === 404 ? apiError(404, "not_found", "This device isn't registered.") : badRequest("token or jobId isn't valid.");
    if (isPublic(env) && cfg(env).kind === "demo" && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(demoCards(env, ctx, core, args[0], body.jobId).catch((err) => console.error(`demo card: ${err.message || err}`)));
    }
    return json(200, { ok: true });
  }
  // Its outage may be over already (1.3.47): the token came after the Back online, which had no card to end.
  const late = typeof body.outageId === "string" ? lateCard(await core.loadState(env), args[0], body.outageId) : null;
  const r = await setActivity(env, args[0], body.token, body.outageId, !!late);
  if (!r.ok) return r.status === 404 ? apiError(404, "not_found", "This device isn't registered.") : badRequest("token or outageId isn't valid.");
  if (late) {
    const sent = endLateCard(env, ctx, args[0], body.token, late, cfg(env).name).catch((err) => console.error(`late card: ${err.message || err}`));
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(sent);
    else await sent;
  }
  return json(200, { ok: true });
}

async function pushDelete({ env, core, args }) {
  const id = args[0];
  if (!isDeviceId(id)) return badRequest("That device id isn't one.");
  const r = await deleteDevice(env, id);
  // Its place in every Send to goes with it, and every cookie session ends (auth.js sessionLive): its own, and any
  // browser it signed in. The other apps sign in again by themselves.
  if (r.existed) {
    await core.editSettings(env, (s) => {
      for (const a of Object.values(s.alerts)) a.chan = String(a.chan || "").split(",").filter((c) => c && c !== `app:${id}`).join(",");
    });
    await bumpSessions(env);
  }
  return json(200, { ok: true, devices: deviceList(r.doc) });
}

// Setup's first ping, or the Notifications sheet's Send test, to this device only,
// through the relay; the relay's outcome as it is. One a minute per device.
async function pushTest({ env, ctx, core, who, body }) {
  const id = who.device;
  if (!id) return badRequest("Send the Pingaling-Device header.");
  const cache = edgeCache();
  const key = new Request(`https://watcher.invalid/__api-test/${encodeURIComponent(id)}`);
  if (cache) {
    try { if (await cache.match(key)) return apiError(429, "too_many", "One test a minute.", { retryAfter: TEST_COOLDOWN_S }); } catch { /* a miss */ }
  }
  const now = Date.now();
  let evt, rebuild;
  if (body.kind === "first") {
    evt = buildEvent(null, { type: "first" }, now);
    rebuild = (c) => buildEvent(null, { type: "first" }, now, c);
  } else if (body.kind === "alert" && typeof body.alertId === "string" && PUBLIC_ALERTS.some((a) => a.id === body.alertId)) {
    const nodes = (await core.storedNodes(env, null)) || {};
    // The recap's test is this month so far, which says more than a sample.
    const recap = body.alertId === "a11" ? core.recapEvent(await core.loadState(env), core.monthKey(now), now)
      // a38's (1.3.36) is this week so far.
      : body.alertId === "a38" ? core.weekRecapEvent(await core.loadState(env), core.weekKey(now), now) : null;
    // a19's and a20's sample about a plain helper's machine (1.3.26) names it.
    const bx = (c) => (BOX_ROW_IDS.has(body.alertId) ? boxConf(c, nodes) : c);
    evt = testEvent(body.alertId, now, bx(conf()), nodes.nodes, recap);
    rebuild = (c) => testEvent(body.alertId, now, bx(c), nodes.nodes, recap);
  } else {
    return badRequest('kind is "first", or "alert" with an alertId.');
  }
  if (cache) {
    try { await cache.put(key, new Response("1", { headers: { "cache-control": `max-age=${TEST_COOLDOWN_S}` } })); } catch { /* next time */ }
  }
  const r = await sendToApp(env, ctx, evt, { to: id, rebuild });
  return json(200, r.ok ? { ok: true } : { ok: false, ...(r.status ? { status: r.status } : {}), reason: r.detail });
}

/* -------------------------------------------------------------- alerts */

// The level as the app shows it: a personal watcher's Critical reaches Bark only, and
// is time-sensitive to the relay.
const appLevel = (l) => ({ Critical: "time-sensitive", "Time-sensitive": "time-sensitive", Active: "active" }[l] || l);
// An alert row's title without its emoji, and a device row without its stand-in name.
// " · place" (1.3.25, a27 and a28) is a stand-in too, as " · name" is.
const plainTitle = (row, c) => rowLabel(row, c).replace(/\s+\S+$/u, "").replace(/ · (?:name|place)$/, "");
// The rows about a plain helper's machine (1.3.26): named for it (config.js boxConf). 1.3.7: its SSH
// sign-ins, restarts and heat too, as their alerts and the page's rows (index.js BOX_NAMED) are.
const BOX_ROW_IDS = new Set(["a19", "a20", "a29", "a30", "a32", "a33"]);

async function alertsDoc(env, core, you, request = null) {
  const c = cfg(env);
  const [settings, doc, box, src] = await Promise.all([core.loadSettings(env), loadAppDevices(env), core.storedNodes(env, null), isPublic(env) ? loadSource(env) : null]);
  const pub = isPublic(env);
  const rows = rowsFor(core.alertRows(env, settings, box, src), request);
  const byId = alertById(env);
  // The server one-taps (1.3.21): a20's stopped or unhealthy containers each get Restart (`oneTap`), for an
  // app that knows them (Pingaling-Knows: srvfix). On the demo, photos has stopped.
  const sfCtr = pub && oneTapOn(env) && fromApp(request) && appKnows(request, "onetap") && appKnows(request, "srvfix") && rows.some((r) => r.id === DOCKER_ROW);
  // 1.3.7: and each container Docker Compose started gets Update image (`imageTap`), for an app that knows imgwake.
  const imOk = sfCtr && appKnows(request, "imgwake");
  const ctrBox = sfCtr && c.kind === "demo" && box ? { ...box, docker: Actions.demoSrvfixDocker(box.docker, c, Date.now()) } : box;
  // A plain helper's machine (1.3.26): a19's and a20's titles, and the containers' Restart, name it.
  const bc = boxConf(c, box);
  let ctrTap = null, imgTap = null;
  if (sfCtr && ctrBox) {
    const now = Date.now();
    const ot = c.kind === "demo" ? Actions.demoOneTap(c, now) : ctrBox.onetap;
    if (ot || (ctrBox.versions && ctrBox.versions.helper)) {
      const jv = OneTap.jobView(await helperJob(env, ctrBox, now), bc.name, now);
      // The hour's 10 asks as a rest (1.3.7), as on Upkeep's rows.
      const hour = c.kind === "demo" ? null : Actions.hourRest(await Actions.loadAsks(env), bc, now);
      ctrTap = (name, state) => Actions.containerOneTap({ name, state, box: ctrBox, ot, view: jv, c: bc, now, freshMs: OneTap.HELPER_FRESH_MS, hour });
      // 1.3.8: and Tonight at 3 AM on it, for an app that knows `tonight`.
      const lt = appKnows(request, "tonight");
      if (imOk) imgTap = (name, state, image) => Actions.imageOneTap({ name, state, image, box: ctrBox, ot, view: jv, c: bc, now, freshMs: OneTap.HELPER_FRESH_MS, hour, lt });
    }
  }
  // An app before imgwake never sees `image` either (App Review 2.5.2): it has no words for it.
  const withCtrTaps = (v) => (!v.containers || !Array.isArray(v.containers.list) ? v
    : { ...v, containers: { ...v.containers, list: v.containers.list.map(({ image, ...x }) => {
      const t = ctrTap && ctrTap(x.name, x.state), i = imgTap && imgTap(x.name, x.state, image);
      return { ...x, ...(imOk && image ? { image } : {}), ...(t ? { oneTap: t } : {}), ...(i ? { imageTap: i } : {}) };
    }) } });
  const alerts = rows.map((r) => {
    const s = settings.alerts[r.id] || {};
    const def = byId[r.id];
    return {
      id: r.id,
      title: pub ? plainTitle(def, BOX_ROW_IDS.has(r.id) ? bc : c) : String(s.title || def.title),
      // A public row reads on only while it reaches an app device, as the
      // page and /state count it (publicRows; 1.0.9).
      on: pub ? r.on !== false : s.on !== false,
      level: appLevel(pub ? def.level : s.level || def.level),
      sendTo: sendToList(s.chan, doc),
      schedule: def.sched ? { kind: def.sched, value: s.schedval || def.schedval } : null,
      nodes: def.picks || def.nodes ? (Array.isArray(s.nodes) && !(pub && r.auto) ? s.nodes.map(String) : null) : null,
      // 1.0.9, public: the row's own title (rowLabel, ending with its emoji), what
      // the alert does (the Edit's first line), and the exit nodes a9 watches
      // while no list is saved (`nodes` null).
      // a22 (1.3) watches nothing until a list is saved, so it has no `watching`.
      ...(pub ? { label: r.title, msg: r.msg || null, ...(def.picks && r.id !== core.DEV_ROW ? { watching: r.auto ? (r.nodes || []).map(String) : null } : {}) } : {}),
      // 1.3, a20: the names it ignores, and the containers the helper read (null until a helper that can reports).
      ...(pub && r.id === DOCKER_ROW ? withCtrTaps(dockerView(ctrBox, settings)) : {}),
    };
  });
  const nowSec = Math.floor(Date.now() / 1000);
  // 1.3.7: each device's name, node and One-tap fingerprint (deviceList), and `who`, the name it goes by.
  const destinations = deviceList(doc, you).map((d) => {
    const w = personName(doc.devices[d.id], box && box.nodes);
    return {
      id: `app:${d.id}`, kind: "app", label: d.label, ...(d.you ? { you: true } : {}),
      ...(ticketState(doc.devices[d.id], nowSec).paid ? {} : { locked: true }),
      ...(d.name ? { name: d.name } : {}), ...(d.node ? { node: d.node } : {}), ...(d.onetap ? { onetap: d.onetap } : {}), ...(w ? { who: w } : {}),
    };
  });
  if (!pub) {
    if (extra(env, "email")) destinations.push({ id: "email", kind: "email", label: "Email" });
    if (extra(env, "webpush")) destinations.push({ id: "push", kind: "push", label: "Web push" });
    if (extra(env, "bark")) destinations.push({ id: "bark", kind: "bark", label: "Bark" });
  }
  // Who alerts reach (appchan reachModel), the Alerts tile's and the Notifications sheet's
  // warnings for the app's own screens. Public only; null on the demo.
  const reach = pub ? (c.kind === "demo" ? null : await appReach(env)) : undefined;
  return { alerts, destinations, summary: { on: alerts.filter((a) => a.on).length, total: alerts.length }, ...(reach !== undefined ? { reach } : {}) };
}

async function getAlerts({ env, core, who, request }) {
  return json(200, await alertsDoc(env, core, who.device, request));
}

// PATCH /api/v1/alerts, validated like the page's settings (applyPatch): known
// ids only, node ids, at most 16, destinations that exist. Titles are not
// the app's to change on a public watcher. Written only on a change.
async function patchAlerts({ env, core, who, body, request }) {
  const asked = body.alerts;
  if (!asked || typeof asked !== "object" || Array.isArray(asked)) return badRequest("Expected {alerts:{…}}.");
  const doc = await loadAppDevices(env);
  const appIds = Object.keys(doc.devices);
  const dests = new Set([...appIds.map((id) => `app:${id}`), ...(isPublic(env) ? [] : ["email", "push", "bark"].filter((x) => extra(env, x === "push" ? "webpush" : x)))]);
  const byId = alertById(env);
  const patch = { alerts: {} };
  for (const [id, p] of Object.entries(asked)) {
    if (!Object.hasOwn(byId, id) || !p || typeof p !== "object") return badRequest(`${id} isn't one of this watcher's alerts.`);
    const q = {};
    if (typeof p.on === "boolean") q.on = p.on;
    if (p.sendTo !== undefined) {
      if (!Array.isArray(p.sendTo) || p.sendTo.some((x) => !dests.has(x))) return badRequest(`${id}: sendTo names a destination this watcher doesn't have.`);
      const apps = p.sendTo.filter((x) => x.startsWith("app:"));
      const others = p.sendTo.filter((x) => !x.startsWith("app:"));
      // Every app device chosen is "app": a device added later joins it.
      const app = appIds.length && appIds.every((d) => apps.includes(`app:${d}`)) ? ["app"] : apps;
      q.chan = [...new Set([...others, ...app])].join(",");
    }
    if (p.nodes !== undefined) {
      // a22 (1.3) keeps up to 32; the other rows 16.
      const most = core.maxPicks(id);
      if (!Array.isArray(p.nodes) || p.nodes.length > most || p.nodes.some((n) => !isId(n))) return badRequest(`${id}: nodes are device ids, at most ${most}.`);
      q.nodes = p.nodes.map(String);
    }
    // a22's "Alert after it's off" (1.3, schedule kind "after"): one of its four, or refused.
    if (p.schedule !== undefined && byId[id].sched === "after"
      && !(p.schedule && typeof p.schedule === "object" && core.SCHED_VALUES.after.includes(p.schedule.value))) {
      return badRequest(`${id}: schedule.value is one of ${core.SCHED_VALUES.after.join(", ")}.`);
    }
    if (p.schedule && typeof p.schedule === "object" && typeof p.schedule.value === "string") q.schedval = p.schedule.value;
    // 1.3, a20: container names to ignore (the whole list each time).
    if (p.ignore !== undefined) {
      if (id !== DOCKER_ROW || !Array.isArray(p.ignore) || p.ignore.length > IGNORE_MAX || p.ignore.some((n) => !containerName(n))) {
        return badRequest(`${id}: ignore is a list of container names, at most ${IGNORE_MAX}, on ${DOCKER_ROW} only.`);
      }
      q.ignore = p.ignore;
    }
    // 1.3 build, a20: the list's own consent ("Show containers"), without the alerts.
    if (p.read !== undefined) {
      if (id !== DOCKER_ROW || typeof p.read !== "boolean") return badRequest(`${id}: read is true or false, on ${DOCKER_ROW} only.`);
      q.read = p.read;
    }
    patch.alerts[id] = q;
  }
  await core.editSettings(env, (s) => core.applyPatch(env, s, patch, [], { appIds: new Set(appIds) }), true);
  // 1.3.8 (a41): switched off, its exit readings go at once (one delete, on the person's own tap).
  if (patch.alerts[EXITIP_ROW] && patch.alerts[EXITIP_ROW].on === false) await env.STATE.delete(EXITIP_KEY);
  return json(200, await alertsDoc(env, core, who.device, request));
}

/* -------------------------------------------------------------- backup */

// GET /api/v1/backup (1.0.15): what this watcher keeps that the
// owner set, as one document the app saves to their own iCloud Drive: tags
// and categories, device labels, each alert's on/off, schedule and devices,
// the network's own name, look, time zone, units and clock, the services
// ignored, the server's hand-picked place and its name, each site & server
// (what it checks, its name, paused), and (1.3.15) each check-in (its name and
// how often) and incoming link (its name and tool). Never a key, a token, a
// link's secret, an app device or a Send to (those belong to the install and
// the phones), nor a maintenance window (each is a one-off, over by the time a
// backup comes back). Ping the crew (1.3.15) only while the owner switched it on
// (hooks.js `backupOn`) and only to an app that keeps it out of the file
// (`Pingaling-Knows: backupcrew`): each one's kind and secret. Reads only.
async function getBackup({ env, core, request }) {
  if (!isPublic(env)) return notFound();
  const c = cfg(env);
  const [tags, settings, stored] = await Promise.all([core.loadDevTags(env), core.loadSettings(env), storedConfig(env)]);
  const alerts = {};
  for (const id of Object.keys(alertById(env))) {
    const a = settings.alerts[id];
    if (!a) continue;
    alerts[id] = { on: a.on !== false, ...(a.schedval ? { schedule: a.schedval } : {}), ...(Array.isArray(a.nodes) ? { nodes: a.nodes } : {}),
      ...(Array.isArray(a.ignore) ? { ignore: a.ignore } : {}), ...(id === DOCKER_ROW && a.read === true ? { read: true } : {}) };
  }
  const manual = placesDoc(stored).manual;
  const { at, ...place } = manual || {};
  return json(200, {
    kind: "pingaling-backup", v: 1, at: Date.now(), watcher: WATCHER_VERSION,
    // Always an address, which the app matches backups to the network by: the
    // server's host, or on a tailnet its domain ("tailscale" for one set up
    // before 1.0.15, until its network is saved again); on a NetBird network
    // its API's host, as GET /api/v1/network names it (api.netbird.io, or the
    // user's own server).
    network: { kind: c.kind, address: c.kind === "tailscale" ? stored.tailnet || "tailscale" : c.kind === "netbird" ? hostOf(c.nbApi) : c.kind === "sites" ? "sites" : hostOf(c.host), name: c.name },
    tags: { ...tags, groups: core.groupsIn(tags) },
    alerts,
    prefs: { title: validTitle(stored.title) ? stored.title.trim() : null, tz: c.tzSet ? c.tz : null, units: c.units, clock: c.clock,
      theme: validTheme(stored.theme) ? stored.theme : null, nameTheme: validTheme(stored.nameTheme) ? stored.nameTheme : null,
      linesTheme: validTheme(stored.linesTheme) ? stored.linesTheme : null, ignoredUnits: c.ignoredUnits },
    server: { name: c.name, manual: manual ? place : null },
    // Sites & servers: what each checks, its name, and whether it's paused (all a site has).
    // 1.3.7: and its own alert choices (only where they differ from today's).
    // Watcher 1.3.36: and what its page must say.
    sites: (c.kind === "demo" ? [] : c.sitesAll || c.sites || []).map((s) => ({ name: s.name, kind: s.kind, ...(s.kind === "web" ? { url: s.url } : { host: s.host, port: s.port }), ...(s.paused ? { paused: true } : {}), ...(s.strict ? { strict: true } : {}), ...(s.says ? { says: s.says } : {}), ...Sites.siteChoices(s) })),
    // Check-ins and incoming links (1.3.15): what the owner picked for each, never its link (the watcher keeps only
    // its secret's digest; a restore makes a new one).
    checkins: (c.kind === "demo" ? [] : c.checkins).map((l) => ({ name: l.name, ...(l.every ? { every: l.every } : {}) })),
    inbox: (c.kind === "demo" ? [] : c.inbox).map((l) => ({ name: l.name, ...(l.tool ? { tool: l.tool } : {}) })),
    ...(c.kind !== "demo" && appKnows(request, "backupcrew") && (await Hooks.backupOn(env)) ? { crew: await Hooks.exportHooks(env) } : {}),
  }, { "cache-control": "no-store" });
}

// PUT /api/v1/backup: puts a backup back. Adds, never removes: a tag,
// category, label or device's tag the watcher has and the backup doesn't
// stays; where both have one, the backup's wins. A site, check-in or incoming
// link the watcher has already stays as it is. Each part is checked the way
// its own route checks it, and a part that doesn't pass is skipped, not the
// whole backup. Writes only on a change (the config doc's lists, name and
// place together, in one write at the end).
async function putBackup({ env, core, request, url, body }) {
  if (!isPublic(env)) return notFound();
  if (body.kind !== "pingaling-backup" || body.v !== 1) return badRequest("That isn't a pingaling backup.");
  const c = cfg(env);
  if (!c.configured) return apiError(409, "not_configured", "Choose a network first.");
  const done = { tags: 0, labels: 0, alerts: 0, prefs: false, server: false, name: false, sites: 0, checkins: 0, inbox: 0, crew: 0 };
  const fields = {};
  // The check-in and incoming links a restore made, each with its new secret: in this answer once, as after Add.
  const links = { checkins: [], inbox: [] };

  // Tags, categories and labels.
  if (body.tags && typeof body.tags === "object") {
    const cur = await core.loadDevTags(env);
    const b = core.cleanDevTags(body.tags);
    const next = structuredClone(cur);
    // A watcher still on the five defaults takes the backup's list as it is
    // (the defaults were never the owner's choice); one with its own adds.
    if (b.groups && !cur.groups) next.groups = b.groups;
    else if (b.groups || cur.groups) {
      const groups = structuredClone(core.groupsIn(cur));
      for (const g of core.groupsIn(b)) {
        const clash = groups.some((x) => x.id !== g.id && x.name.toLowerCase() === g.name.toLowerCase());
        const have = groups.find((x) => x.id === g.id);
        if (have) { if (!clash) Object.assign(have, { name: g.name, color: g.color }); }
        else if (!clash && groups.length < core.MAX_TAG_GROUPS) groups.push(g);
      }
      next.groups = groups;
    }
    for (const t of b.tags) {
      const have = next.tags.find((x) => x.name === t.name);
      if (have) { have.color = t.color; if (t.group) have.group = t.group; }
      else if (next.tags.length < core.MAX_TAGS) next.tags.push(t);
      else continue;
      done.tags++;
    }
    for (const [id, list] of Object.entries(b.nodes)) next.nodes[id] = [...new Set([...(next.nodes[id] || []), ...list])];
    if (b.names) { next.names = { ...(next.names || {}), ...b.names }; done.labels = Object.keys(b.names).length; }
    const clean = core.cleanDevTags(next);
    if (JSON.stringify(clean) !== JSON.stringify(cur)) await core.saveDevTags(env, clean);
  }

  // Alerts: on/off, schedule and devices. Send to stays as this watcher has it.
  if (body.alerts && typeof body.alerts === "object" && !Array.isArray(body.alerts)) {
    const byId = alertById(env);
    const patch = { alerts: {} };
    for (const [id, p] of Object.entries(body.alerts)) {
      if (!Object.hasOwn(byId, id) || !p || typeof p !== "object") continue;
      const q = {};
      if (typeof p.on === "boolean") q.on = p.on;
      if (typeof p.schedule === "string") q.schedval = p.schedule;
      if (Array.isArray(p.nodes) && p.nodes.length <= core.maxPicks(id) && p.nodes.every((n) => isId(n))) q.nodes = p.nodes.map(String);
      // a20's ignored container names (1.3); applyPatch keeps only valid ones.
      if (id === DOCKER_ROW && Array.isArray(p.ignore)) q.ignore = p.ignore;
      if (id === DOCKER_ROW && typeof p.read === "boolean") q.read = p.read;
      if (Object.keys(q).length) { patch.alerts[id] = q; done.alerts++; }
    }
    if (done.alerts) {
      const appIds = Object.keys((await loadAppDevices(env)).devices);
      await core.editSettings(env, (s) => core.applyPatch(env, s, patch, [], { appIds: new Set(appIds) }), true);
    }
  }

  // Sites & servers: each one this watcher doesn't have yet and can check,
  // up to the 20. Never on the demo.
  if (Array.isArray(body.sites) && c.kind !== "demo") {
    const stored = await storedConfig(env);
    const list = Array.isArray(stored.sites) ? [...stored.sites] : [];
    for (const b of body.sites.slice(0, Sites.MAX_SITES)) {
      if (list.length >= Sites.MAX_SITES || !b || typeof b !== "object") break;
      const name = Sites.cleanName(b.name);
      // Watcher 1.3.36: what its page must say comes back with a web address when it's one the app could set; a port's,
      // or one that isn't, is left out (the site still comes back).
      const t = Sites.parseTarget({ ...b, says: b.kind !== "port" && Sites.cleanSays(b.says) ? b.says : undefined }, siteHost(env));
      if (!name || t.error) continue;
      if (list.some((s) => s && (t.kind === "web" ? s.url === t.url : s.host === t.host && s.port === t.port))) continue;
      // 1.3.7: its own alert choices come back too (any that aren't one of the choices are left out).
      list.push({ id: Sites.newId(), name, kind: t.kind, made: Date.now(), ...(t.kind === "web" ? { url: t.url } : { host: t.host, port: t.port }), ...(b.paused === true ? { paused: true } : {}), ...(t.strict ? { strict: true } : {}),
        ...(t.says ? { says: t.says } : {}), ...Sites.siteChoices({ ...b, dns: b.dns === true && !!Sites.ipHost(t) }) });
      done.sites++;
    }
    if (done.sites) fields.sites = list;
  }

  // Check-ins and incoming links (1.3.15): each one this watcher doesn't have yet, by name (any case; two of one name
  // in the backup are two), up to the 10 of each, made as its own Add makes it: a new id and secret, the digest kept.
  // How often (a check-in) and the tool (an incoming link) as picked there. Never on the demo. Only for an app that
  // keeps the new links (`Pingaling-Knows: backuplinks`): one before it would leave links nobody has, so its
  // restore skips these two parts, and they stay in the file for the next.
  if (c.kind !== "demo" && appKnows(request, "backuplinks") && (Array.isArray(body.checkins) || Array.isArray(body.inbox))) {
    const stored = await storedConfig(env);
    const now = Date.now();
    const restoreLinks = async (items, have, max, clean, make) => {
      const list = Array.isArray(have) ? [...have] : [];
      // Each one there matches one in the backup at most.
      const free = list.map((l) => (l && typeof l.name === "string" ? l.name.toLowerCase() : null));
      const out = [];
      for (const b of Array.isArray(items) ? items.slice(0, max) : []) {
        if (list.length >= max) break;
        const name = b && typeof b === "object" ? clean(b.name) : null;
        if (!name) continue;
        const i = free.indexOf(name.toLowerCase());
        if (i >= 0) { free[i] = null; continue; }
        const made = await make(name, b);
        list.push(made.link);
        out.push({ id: made.link.id, name, url: made.url });
      }
      return { list, out };
    };
    const ck = await restoreLinks(body.checkins, stored.checkins, MAX_CHECKINS, cleanName, async (name, b) => {
      const secret = newSecret();
      return { link: { id: newId(), name, d: await digestOf(secret), made: now, ...(EVERY[b.every] ? { every: b.every } : {}) }, url: `${url.origin}/c/${secret}` };
    });
    const ib = await restoreLinks(body.inbox, stored.inbox, Inbox.MAX_INBOX, Inbox.cleanName, async (name, b) => {
      const secret = Inbox.newSecret();
      const tool = Inbox.cleanTool(b.tool);
      return { link: { id: Inbox.newId(), name, ...(tool ? { tool } : {}), d: await Inbox.digestOf(secret), made: now }, url: `${url.origin}/in/${secret}` };
    });
    if (ck.out.length) { fields.checkins = ck.list; links.checkins = ck.out; done.checkins = ck.out.length; }
    if (ib.out.length) { fields.inbox = ib.list; links.inbox = ib.out; done.inbox = ib.out.length; }
  }

  // Ping the crew (1.3.15): each one this watcher doesn't have yet, checked as Add checks it, up to the 3. A backup
  // that holds them was made with the switch on, so the switch comes back on too. Only from an app that knows it.
  if (c.kind !== "demo" && appKnows(request, "backupcrew") && Array.isArray(body.crew) && body.crew.length) {
    for (const item of body.crew.slice(0, 8)) {
      const p = Hooks.parseBackup(item, { own: ownOrigins(env, url) });
      if (p.error) continue;
      const r = await Hooks.addHook(env, p);
      if (r.id) done.crew++;
      else if (/At most/.test(r.error || "")) break;
    }
    await Hooks.setBackup(env, true);
  }

  // The network's own name, time zone, units and clock: each one that passes.
  if (body.prefs && typeof body.prefs === "object") {
    const p = body.prefs, ok = {};
    if (p.title === null || validTitle(p.title)) ok.title = p.title;
    if (validZone(p.tz)) ok.tz = p.tz;
    if (p.units === "us" || p.units === "metric") ok.units = p.units;
    if (p.clock === "12h" || p.clock === "24h") ok.clock = p.clock;
    for (const k of ["theme", "nameTheme", "linesTheme"]) if (p[k] === null || validTheme(p[k])) ok[k] = p[k];
    if (Object.keys(ok).length) { const r = await savePrefs(env, ok); done.prefs = !!r.ok; }
    // The services ignored there (1.3.4), added to any ignored here: a restore never brings one back.
    if (Array.isArray(p.ignoredUnits) && c.kind !== "demo" && isPublic(env)) {
      const list = validIgnored([...c.ignoredUnits, ...p.ignoredUnits]);
      if (await updateConfig(env, { ignoredUnits: list })) done.prefs = true;
    }
  }

  // The network's name on any network but the shared demo (each can be renamed in the app), and the server's
  // hand-picked place on a headscale network only (a tailnet, NetBird, WireGuard or sites-only watcher has no server
  // of yours to place).
  if (body.server && typeof body.server === "object" && c.kind !== "demo") {
    if (body.server.manual && c.kind === "headscale") {
      const r = readPlace(body.server.manual);
      if (r.place) {
        const was = placesDoc(await storedConfig(env));
        if (!samePlace(was.manual, r.place)) fields.serverPlace = { ...was, manual: { ...r.place, at: Date.now() } };
        done.server = true;
      }
    }
    if (validName(body.server.name)) { fields.name = body.server.name.trim(); done.name = true; }
  }
  // One config write for the lists, the name and the place, only on a change (updateConfig compares).
  if (Object.keys(fields).length) await updateConfig(env, fields);
  const fresh = links.checkins.length || links.inbox.length;
  return json(200, { ok: true, restored: done, ...(fresh ? { links } : {}) });
}

/* ----------------------------------------------------- headscale actions */

// headscale actions (1.0.17): the only writes pingaling makes to a server, each one
// the user's own tap in the app (a notification's Approve needs the phone
// unlocked). The key stays on the watcher. A Tailscale tailnet's key only
// reads; the demo answers as a server would and changes nothing.
async function hsWrite(env, fn) {
  if (!isPublic(env)) return notFound();
  const c = cfg(env);
  if (!c.configured) return apiError(409, "not_configured", "Choose a network first.");
  if (c.kind === "tailscale") return apiError(409, "conflict", "pingaling only reads a Tailscale tailnet.");
  if (c.kind === "netbird") return apiError(409, "conflict", "pingaling only reads a NetBird network.");
  if (c.kind === "demo") return fn(null, null);
  // 1.3.7: their own words, not "no headscale key" (the app offers neither there).
  if (wgKind(c.kind)) return apiError(409, "conflict", "pingaling reads a WireGuard server through its helper and doesn't change its peers.");
  if (c.kind === "sites") return apiError(409, "conflict", "This watcher checks sites and servers only: there are no devices to change.");
  const key = await storedKey(env, await loadSource(env));
  if (!key) return apiError(409, "key_missing", "pingaling has no headscale key for this server. Paste it in Settings › headscale.");
  try {
    return await fn(c, key);
  } catch (err) {
    return hsWriteError(err);
  }
}

// What went wrong with a headscale write, told apart (1.3.7: "Make a one-time key" said a proxy blocked it, and
// headscale's own gateway answers 404 and 403 too): `status` is the HTTP status headscale's address answered.
// - Something in front of headscale (a 403/404/405 that isn't headscale's own JSON): 403 `hs_write_blocked` with the
//   `path` to let through (a read the change needs, too: the users, the pre-auth keys).
// - headscale's key check (401): 409 `key_rejected`.
// - headscale's own refusal, in its words (`said`): 422 `refused` for its 400 (a field it won't take), 422 `hs_error`
//   for the rest (a user or node it can't find, its own 500).
// - Anything else (no answer, a proxy's 502 page): 502 `upstream`.
function hsWriteError(err) {
  const status = Number.isInteger(err && err.status) ? err.status : 0;
  const path = String((err && err.route) || String((err && err.message) || "").replace(/ HTTP \d+$/, "")).replace(/\/node\/[^/?]+\//, "/node/{id}/");
  if (err && err.blocked) {
    const read = path.startsWith("GET ");
    return apiError(403, "hs_write_blocked", read
      ? `Something in front of headscale (a proxy or firewall) answered ${status} to a read pingaling needs for that, before headscale saw it. Let ${path} through to headscale.`
      : `Something in front of headscale (a proxy or firewall) stopped that change before headscale saw it: it answered ${status}. If it only lets reads through, let ${path} through too.`,
    { path, status });
  }
  if (status === 401) return apiError(409, "key_rejected", "headscale didn't accept pingaling's key.");
  if (err && err.hs) {
    const said = err.hs.message.replace(/[.\s]+$/, "");
    if (status === 400) return apiError(422, "refused", said ? `headscale refused that change: ${said}.` : "headscale refused that change.", { status, said });
    return apiError(422, "hs_error", said ? `headscale couldn't make that change: ${said}.` : `headscale couldn't make that change (it answered ${status}).`, { status, said });
  }
  if (status === 400) return apiError(422, "refused", "headscale refused that change.", { status });
  return apiError(502, "upstream", "headscale didn't answer. Try again in a minute.", status ? { status } : {});
}

// Approve the exit node a device offers (alert a14's Approve, the Devices
// row's): what's approved stays, plus the default routes it advertises.
async function approveExit({ env, core, args }) {
  const [id] = args;
  if (!isId(id)) return badRequest("That isn't a device id.");
  return hsWrite(env, async (c, key) => {
    if (!c) return json(200, { ok: true, id, exitNode: true });
    const n = ((await hsGet(c, key, `node/${encodeURIComponent(id)}`)) || {}).node;
    if (!n) return apiError(404, "not_found", "That device isn't on the tailnet any more.");
    const available = Array.isArray(n.availableRoutes) ? n.availableRoutes : [];
    const approved = Array.isArray(n.approvedRoutes) ? n.approvedRoutes : [];
    const exits = available.filter((r) => r === DEFAULT4 || r === DEFAULT6);
    if (!exits.length) return apiError(409, "conflict", `${n.givenName || n.name || "That device"} doesn't offer to be an exit node now.`);
    await hsPost(c, key, `node/${encodeURIComponent(id)}/approve_routes`, { routes: [...new Set([...approved, ...exits])] });
    return json(200, { ok: true, id, exitNode: true });
  });
}

// Approve the networks a device offers to share (1.3.21; the Devices row's "Offers to share …"): what's
// approved stays, plus the subnet routes the app showed (`routes`: only what the person saw) that the
// device still advertises and nobody approved yet. Never an exit route (0.0.0.0/0, ::/0, or their halves
// 0.0.0.0/1 + 128.0.0.0/1 and ::/1 + 8000::/1, which route everything too): approving those makes it an exit node,
// which has its own line and its own Approve. `subnets`: the ones approved now. The demo's dns-pi shares
// 192.168.1.0/24 for 10 minutes after (sources/demo.js), one config write.
const ROUTE_RE = /^[0-9A-Fa-f.:]{2,39}\/\d{1,3}$/;
async function approveSubnets({ env, args, body }) {
  const [id] = args;
  if (!isId(id)) return badRequest("That isn't a device id.");
  const shown = body && Array.isArray(body.routes) ? [...new Set(body.routes.filter((r) => typeof r === "string"))] : null;
  if (!shown || !shown.length || shown.length > 8 || !shown.every((r) => ROUTE_RE.test(r))) return badRequest("routes are the networks the app showed, 8 at most.");
  return hsWrite(env, async (c, key) => {
    if (!c) {
      const demo = DEMO_SUBNETS.filter((r) => shown.includes(r));
      if (id !== DEMO_SUBNET_ID || !demo.length) return apiError(409, "conflict", "That device doesn't offer to share a network now.");
      await updateConfig(env, { demoSubnets: { at: Date.now() } });
      return json(200, { ok: true, id, subnets: demo });
    }
    const n = ((await hsGet(c, key, `node/${encodeURIComponent(id)}`)) || {}).node;
    if (!n) return apiError(404, "not_found", "That device isn't on the tailnet any more.");
    const available = Array.isArray(n.availableRoutes) ? n.availableRoutes : [];
    const approved = Array.isArray(n.approvedRoutes) ? n.approvedRoutes : [];
    const subnets = available.filter((r) => typeof r === "string" && shown.includes(r) && !exitRoute(r) && !approved.includes(r));
    if (!subnets.length) return apiError(409, "conflict", `${n.givenName || n.name || "That device"} doesn't offer to share a network now.`);
    await hsPost(c, key, `node/${encodeURIComponent(id)}/approve_routes`, { routes: [...new Set([...approved, ...subnets])] });
    return json(200, { ok: true, id, subnets });
  });
}

// Expire a device's key: it's signed out and has to sign in again. Never the
// server's own node, nor the device asking (`self`, the app's This iPhone):
// either would cut the user off from their own tailnet.
async function expireDevice({ env, core, args, body }) {
  const [id] = args;
  if (!isId(id)) return badRequest("That isn't a device id.");
  if (body && body.self !== undefined && String(body.self) === id) return apiError(409, "conflict", "That's the device you're using. Expire it from another one.");
  const box = await core.storedNodes(env, null, { raw: true });
  if (core.selfNode(env, box) === id) return apiError(409, "conflict", "That's your server's own device. Expiring it would cut the tailnet off from it.");
  return hsWrite(env, async (c, key) => {
    if (!c) return json(200, { ok: true, id, expired: true });
    await hsPost(c, key, `node/${encodeURIComponent(id)}/expire`, {});
    return json(200, { ok: true, id, expired: true });
  });
}

// Upkeep's Clean up devices (1.3.7): {days, devices, remove: "app" | "console", console?: {name, url}}. On
// headscale the app removes them (removeDevice); a Tailscale or NetBird key only reads, so its list says where to remove
// one. None for a WireGuard server (its peers are its config's) or a sites-only watcher.
function cleanupView(core, env, c, nodes, box, now) {
  if (!c.configured || c.kind === "sites" || wgKind(c.kind)) return null;
  const devices = c.kind === "demo" ? demoCleanup(now, c.demoGone) : cleanupOf(nodes, now, [core.selfNode(env, box)].filter(Boolean));
  const con = consoleOf(c);
  return { days: OLD_DAYS, devices, remove: con ? "console" : "app", ...(con ? { console: con } : {}) };
}

// Remove a device (1.3.7; Upkeep's Clean up devices, pingaling Pro, after Face ID or the passcode in the
// app): headscale deletes it, and it has to sign in again to come back. headscale only (hsWrite: a Tailscale or NetBird
// key only reads, and their lists say where to remove one). Never the device asking (`self`), the server's own device,
// or one that's online now; an exit node only when the app said so (`exit: true`, after its confirm said what that
// means). The demo's three made-up ones hide for an hour (config `demoGone`, one write).
async function removeDevice({ env, core, args, body }) {
  const [id] = args;
  if (!isId(id)) return badRequest("That isn't a device id.");
  if (body && body.self !== undefined && String(body.self) === id) return apiError(409, "conflict", "That's the device you're using. Remove it from another one.");
  const c0 = cfg(env);
  if (c0.kind === "demo") {
    return hsWrite(env, async () => {
      if (!DEMO_CLEANUP_IDS.includes(id)) return apiError(409, "conflict", "Only a device that's gone quiet can be removed here.");
      const d = demoCleanup(Date.now()).find((x) => x.id === id);
      if (d && d.exit && !(body && body.exit === true)) return apiError(409, "exit_node", `${d.name} is an exit node. Removing it stops it carrying anyone's internet.`);
      await updateConfig(env, { demoGone: { ...(c0.demoGone || {}), [id]: Date.now() } });
      return json(200, { ok: true, id, removed: true });
    });
  }
  const box = await core.storedNodes(env, null, { raw: true });
  if (core.selfNode(env, box) === id) return apiError(409, "conflict", "That's your server's own device. Removing it would cut the tailnet off from it.");
  const n = box && box.nodes && box.nodes[id];
  if (n && n.online) return apiError(409, "online", `${n.name || "That device"} is online now. Only a device that's gone quiet can be removed here.`);
  if (n && n.exit && !(body && body.exit === true)) return apiError(409, "exit_node", `${n.name || "That device"} is an exit node. Removing it stops it carrying anyone's internet.`);
  return hsWrite(env, async (c, key) => {
    // headscale's NotFound (404): it's gone already.
    let live;
    try { live = ((await hsGet(c, key, `node/${encodeURIComponent(id)}`)) || {}).node; } catch (err) { if (err && err.status === 404) live = null; else throw err; }
    if (!live) return json(200, { ok: true, id, removed: true, already: true });
    if (live.online) return apiError(409, "online", `${live.givenName || live.name || "That device"} is online now. Only a device that's gone quiet can be removed here.`);
    // Its routes as headscale has them now: an exit node the watcher never saw offering (it went quiet first) too.
    const ln = hsNode(live);
    if (ln && ln.exit && !(body && body.exit === true)) return apiError(409, "exit_node", `${ln.name} is an exit node. Removing it stops it carrying anyone's internet.`);
    await hsDelete(c, key, `node/${encodeURIComponent(id)}`);
    return json(200, { ok: true, id, removed: true });
  });
}

// Rename a device on the server (1.3.8; the Device page's Rename on the server, pingaling Pro in the app):
// headscale's own rename, POST /api/v1/node/{id}/rename/{name}, the name it goes by everywhere and in MagicDNS.
// Pingaling's own label for it (devtags.names) and the gadgets are untouched. `name`: 2 to 63 lowercase letters, numbers
// and hyphens (DEVICE_NAME_RE, a name every headscale from 0.26 to 0.29 takes). The name it has now: 200, nothing asked.
// Another device's name, as the watcher last read the list: 409 `taken` (headscale refuses it too). Only for an app that
// knows hs138. The demo's keeps its new name for an hour (config `demoNames`, one write).
async function renameDevice({ env, core, request, args, body }) {
  if (!hsApp(request)) return notFound();
  const [id] = args;
  if (!isId(id)) return badRequest("That isn't a device id.");
  const name = body && typeof body.name === "string" ? body.name.trim() : "";
  if (!DEVICE_NAME_RE.test(name)) return badRequest(DEVICE_NAME_RULE);
  const done = (was) => json(200, { ok: true, id, name, ...(was === name ? { same: true } : {}), node: { id, name } });
  const taken = () => apiError(409, "taken", `Another device on your server is already called ${name}.`);
  return hsWrite(env, async (c, key) => {
    if (!c) {
      const c0 = cfg(env), now = Date.now();
      const nodes = demoNodes(now, now, c0).nodes;
      if (!nodes[id]) return apiError(404, "not_found", "That device isn't on the tailnet any more.");
      if (nodes[id].name === name) return done(name);
      if (Object.entries(nodes).some(([k, n]) => k !== id && n.name === name)) return taken();
      const kept = Object.fromEntries(Object.entries(demoNamesNow(c0, now)).map(([k, n]) => [k, { n, at: c0.demoNames[k].at }]));
      await updateConfig(env, { demoNames: { ...kept, [id]: { n: name, at: now } } });
      return done("");
    }
    let live;
    try { live = ((await hsGet(c, key, `node/${encodeURIComponent(id)}`)) || {}).node; } catch (err) { if (err && err.status === 404) live = null; else throw err; }
    if (!live) return apiError(404, "not_found", "That device isn't on the tailnet any more.");
    const was = String(live.givenName || live.name || "");
    if (was === name) return done(was);
    const box = await core.storedNodes(env, null, { raw: true });
    if (Object.entries((box && box.nodes) || {}).some(([k, n]) => k !== id && n && n.name === name)) return taken();
    await hsPost(c, key, `node/${encodeURIComponent(id)}/rename/${encodeURIComponent(name)}`, {});
    return done(was);
  });
}

// Approve a device that's waiting to sign in (headscale 0.29's auth
// requests): the app scans or pastes what the new device shows, and sends its
// `hskey-authreq-…` id. With one user on the server it's that user's; with
// more, 409 `pick_user` lists them and the app asks once.
const AUTH_ID_RE = /^hskey-authreq-[A-Za-z0-9_-]{24}$/;
async function approveDevice({ env, body }) {
  const authId = String((body && body.authId) || "").trim();
  if (!AUTH_ID_RE.test(authId)) return badRequest("That isn't a sign-in request. Scan the link the new device shows (it has hskey-authreq- in it).");
  const asked = body.user === undefined || body.user === null ? null : String(body.user);
  return hsWrite(env, async (c, key) => {
    if (!c) return json(200, { ok: true, node: { id: "9", name: "new-device", user: asked || "alex" } });
    const users = (((await hsGet(c, key, "user")) || {}).users || []).map((u) => String(u.name || "")).filter(Boolean);
    const user = asked || (users.length === 1 ? users[0] : null);
    if (!user) return apiError(409, "pick_user", "Which user is this device for?", { users: users.slice(0, 50) });
    if (!users.includes(user)) return badRequest("That user isn't on this server.");
    const r = await hsPost(c, key, "auth/register", { user, authId });
    const n = (r && r.node) || {};
    return json(200, { ok: true, node: { id: n.id != null ? String(n.id) : null, name: n.givenName || n.name || null, user } });
  });
}

// A one-time key to add a device (1.3.21; Devices' "+ Add" › Make a one-time key): a single-use pre-auth
// key, made through headscale's own API with the key the watcher already holds, handed to the app once in the answer.
// Neither the watcher nor the app keeps it: KV gets only its id and creation time (access.js rememberOwnAuthKey, so
// a12 never calls pingaling's own key news), and nothing logs it. Never reusable, never ephemeral; 1 hour or 1 day;
// for one of the server's users (by name; headscale 0.26+ takes the user's id, looked up here); tags only
// from the ones the server's devices already carry. Only for an app that knows it (Pingaling-Knows: app134).
// 1 hour or 1 day at most (a week-long key was too much to leave lying around).
const AUTHKEY_HOURS = [1, 24];
const AUTHKEY_TAG_RE = /^tag:[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const AUTHKEY_SECRET_RE = /^[A-Za-z0-9_-]{16,200}$/;
// The demo's made-up ones: a user, its 19 devices, two tags, and a key that's plainly not real.
const DEMO_AUTHKEY = { users: [{ name: "alex", devices: 19 }], tags: ["tag:home", "tag:server"], key: "hskey-auth-demo0nly-not0a0real0key0for0app0review" };
const authKeyApp = (request) => fromApp(request) && appKnows(request, "app134");
// 1.3.8: the headscale and Headplane picks, only for an app that knows them (hs138), so an older app's
// `actions` and lists stay as they were.
const hsApp = (request) => fromApp(request) && appKnows(request, "hs138");
// The users the server's devices belong to, most first, and the tags they carry, from the stored device list.
function authKeyMix(box) {
  const counts = new Map();
  const tags = new Set();
  for (const n of Object.values((box && box.nodes) || {})) {
    if (n && typeof n.user === "string" && n.user && n.user !== "—") counts.set(n.user, (counts.get(n.user) || 0) + 1);
    for (const t of (n && Array.isArray(n.htags) ? n.htags : [])) if (AUTHKEY_TAG_RE.test(t)) tags.add(t);
  }
  return { counts, tags: [...tags].sort() };
}
const hsUsers = async (c, key) => (((await hsGet(c, key, "user")) || {}).users || [])
  .map((u) => ({ id: String(u && u.id != null ? u.id : ""), name: String((u && u.name) || "") })).filter((u) => u.name && /^\d{1,20}$/.test(u.id));

// GET /api/v1/devices/authkey: what the sheet offers. {users: [{name, devices}], user (the one most devices use),
// tags, hours: [1, 24], server (the --login-server address)}.
async function authKeyOptions({ env, core, request }) {
  if (!authKeyApp(request)) return notFound();
  return hsWrite(env, async (c, key) => {
    if (!c) {
      return json(200, { users: DEMO_AUTHKEY.users, user: "alex", tags: DEMO_AUTHKEY.tags, hours: AUTHKEY_HOURS, server: cfg(env).host });
    }
    const [users, box] = await Promise.all([hsUsers(c, key), core.storedNodes(env, null)]);
    const { counts, tags } = authKeyMix(box);
    const list = users.map((u) => ({ name: u.name, devices: counts.get(u.name) || 0 })).sort((a, b) => b.devices - a.devices || byNameCmp(a.name, b.name)).slice(0, 50);
    return json(200, { users: list, user: list.length ? list[0].name : null, tags, hours: AUTHKEY_HOURS, server: c.host });
  });
}

// a12 at once for a one-time key made here (index.js sayKeyMade), to every device, naming the one that asked: "Alex's
// iPhone" (the person's name for it, else its node's user, and its label), else its label, else "an unknown device"
// (no Pingaling-Device header, or one this watcher never paired). Best effort: the key is handed over whatever happens.
async function keyMade(env, core, who, user) {
  try {
    const doc = await loadAppDevices(env);
    const d = who && who.device ? doc.devices[who.device] : null;
    let by = "an unknown device";
    if (d) {
      const box = await core.storedNodes(env, null, {}).catch(() => null);
      const name = personName(d, box && box.nodes);
      const label = typeof d.label === "string" && d.label ? d.label : "device";
      by = name ? `${name}'s ${label}` : label;
    }
    await core.sayKeyMade(env, { user, by });
  } catch (err) {
    console.error(`one-time key: a12 not said: ${err.message || err}`);
  }
}

// POST /api/v1/devices/authkey {user, hours, tags?}: the key, once: {ok, key, user, tags, hours, expiresAt (epoch
// ms), server, command}.
async function makeAuthKey({ env, core, request, body, who }) {
  if (!authKeyApp(request)) return notFound();
  const hours = body && body.hours;
  if (!AUTHKEY_HOURS.includes(hours)) return badRequest("hours is 1 or 24.");
  const asked = typeof body.user === "string" ? body.user.trim() : "";
  if (!asked || asked.length > 64 || /[\u0000-\u001f\u007f]/.test(asked)) return badRequest("user is the headscale user the device is for.");
  const tags = body.tags === undefined || body.tags === null ? [] : Array.isArray(body.tags) ? [...new Set(body.tags.map(String))] : null;
  if (!tags || tags.length > 8 || !tags.every((t) => AUTHKEY_TAG_RE.test(t))) return badRequest("tags are tag:name, 8 at most.");
  return hsWrite(env, async (c, key) => {
    const now = Date.now();
    const expiresAt = now + hours * 3600e3;
    if (!c) {
      if (!DEMO_AUTHKEY.users.some((u) => u.name === asked)) return badRequest("That user isn't on this server.");
      const bad = tags.find((t) => !DEMO_AUTHKEY.tags.includes(t));
      if (bad) return badRequest(`No device here carries ${bad}. Pick one of the tags your devices have.`);
      const host = cfg(env).host;
      return json(200, { ok: true, key: DEMO_AUTHKEY.key, user: asked, tags, hours, expiresAt, server: host,
        command: `sudo tailscale up --login-server ${host} --authkey ${DEMO_AUTHKEY.key}` });
    }
    const [users, box] = await Promise.all([hsUsers(c, key), core.storedNodes(env, null)]);
    const u = users.find((x) => x.name === asked);
    if (!u) return badRequest("That user isn't on this server.");
    const known = authKeyMix(box).tags;
    const bad = tags.find((t) => !known.includes(t));
    if (bad) return badRequest(`No device here carries ${bad}. Pick one of the tags your devices have.`);
    const r = await hsPost(c, key, "preauthkey", { user: u.id, reusable: false, ephemeral: false, expiration: new Date(expiresAt).toISOString(), aclTags: tags });
    const k = (r && r.preAuthKey) || {};
    const secret = typeof k.key === "string" ? k.key : "";
    if (!AUTHKEY_SECRET_RE.test(secret)) return apiError(502, "upstream", "headscale didn't hand back a key. Try again in a minute.");
    // Its id and creation time only, so People knows it's pingaling's own. Best effort: headscale made
    // the key, so a KV error never costs the person a key they'd never see (and Try again making another). Nothing of
    // the key goes to the log.
    try {
      await rememberOwnAuthKey(env, k, now);
    } catch {
      console.error("one-time key: made, but not noted for People (KV)");
    }
    await keyMade(env, core, who, asked);
    const exp = Date.parse(k.expiration || "");
    return json(200, { ok: true, key: secret, user: asked, tags, hours, expiresAt: Number.isFinite(exp) && exp > now ? exp : expiresAt, server: c.host,
      command: `sudo tailscale up --login-server ${c.host} --authkey ${secret}` });
  });
}

// POST /api/v1/devices/authkey/expire {user, key} (the key sheet's Expire it now): headscale's own
// `preauthkey/expire` for that key, so it can't be used any more. The app sends back the key it was handed (it never
// kept it anywhere else); nothing logs it. 200 {ok, expired: true}.
// 1.3.7: headscale 0.28 and later expire a key by its id ({id}) and quietly take {user, key} as id 0, which expires
// nothing and still answers 200; 0.26 and 0.27 take {user, key}. So the id comes from headscale's own list (0.28+ show a
// key as hskey-auth-<prefix>-***, older ones whole; `?user=` is how 0.26 and 0.27 list, later ones ignore it), and the
// ask carries both: each version's gateway reads the fields it knows and drops the rest. A key it doesn't list: 404.
const sameAuthKey = (listed, secret) => typeof listed === "string" && (listed === secret
  || (listed.endsWith("-***") && listed.length > 16 && secret.startsWith(listed.slice(0, -3))));
async function expireAuthKey({ env, request, body }) {
  if (!authKeyApp(request)) return notFound();
  const asked = body && typeof body.user === "string" ? body.user.trim() : "";
  const secret = body && typeof body.key === "string" ? body.key : "";
  if (!asked || asked.length > 64 || /[\u0000-\u001f\u007f]/.test(asked)) return badRequest("user is the headscale user the key is for.");
  if (!AUTHKEY_SECRET_RE.test(secret)) return badRequest("key is the one-time key to expire.");
  return hsWrite(env, async (c, key) => {
    if (!c) return json(200, { ok: true, expired: true });
    const u = (await hsUsers(c, key)).find((x) => x.name === asked);
    if (!u) return badRequest("That user isn't on this server.");
    const listed = ((await hsGet(c, key, `preauthkey?user=${encodeURIComponent(u.id)}`)) || {}).preAuthKeys;
    const k = (Array.isArray(listed) ? listed : []).find((x) => x && sameAuthKey(x.key, secret) && /^\d{1,20}$/.test(String(x.id ?? "")));
    if (!k) return apiError(404, "not_found", "headscale doesn't list that key any more, so there's nothing to expire.");
    await hsPost(c, key, "preauthkey/expire", { id: String(k.id), user: u.id, key: secret });
    return json(200, { ok: true, expired: true });
  });
}

// People (1.3.8; Settings › People): who owns each device (headscale's users) and the add-device
// keys still good, flagged where one never expires or is reusable. Read live from headscale when the page opens, never
// kept (no KV). Seeing is free; Add a person and Expire are pingaling Pro in the app. No key's secret ever leaves here.
// {people: [{id, name, display?, signIn?, devices, online, names, created}], keys: [{id, user, reusable, eph, used, exp,
// created, tags?, flag?, own?}], keysUnread?, at}.
async function getPeople({ env, core, request }) {
  if (!hsApp(request)) return notFound();
  return hsWrite(env, async (c, key) => {
    const now = Date.now();
    const [box, state] = await Promise.all([core.storedNodes(env, null, { raw: true }), c ? core.loadState(env) : {}]);
    const r = c ? await readPeople((p) => hsGet(c, key, p), versionOf(box, state)) : demoPeople(cfg(env), now, null);
    const own = c ? await ownAuthKeys(env, now) : [];
    const keys = r.keys.map((k) => keyView(k, now, own)).filter(Boolean)
      .sort((a, b) => Number(!!b.flag) - Number(!!a.flag) || (b.created || 0) - (a.created || 0)).slice(0, 50);
    return json(200, { people: peopleView(r.users, box && box.nodes), keys, ...(r.keysUnread ? { keysUnread: true } : {}), at: now });
  });
}

// Add a person (pingaling Pro, Face ID in the app): a headscale user, then its first add-device key (single-use, 1 hour
// or 1 day), handed back once as Make a one-time key's is (never kept, never logged; its id noted for a12).
// {name, hours}. A name already there: 409 `taken`. The user made and the key not: 200 with `key: null` and `keyError`,
// so the app says the person is in and the key can be made from + Add.
async function addPerson({ env, core, request, body, who }) {
  if (!hsApp(request)) return notFound();
  const name = body && typeof body.name === "string" ? body.name.trim() : "";
  if (!PERSON_NAME_RE.test(name)) return badRequest(PERSON_NAME_RULE);
  const hours = body && body.hours;
  if (!AUTHKEY_HOURS.includes(hours)) return badRequest("hours is 1 or 24.");
  const taken = () => apiError(409, "taken", `${name} is already on your server.`);
  return hsWrite(env, async (c, key) => {
    const now = Date.now();
    const expiresAt = now + hours * 3600e3;
    if (!c) {
      const c0 = cfg(env);
      if (demoPeople(c0, now).users.some((u) => u.name === name)) return taken();
      const d = c0.demoPeople;
      await updateConfig(env, { demoPeople: { ...d, added: [...d.added.filter((x) => now - x.at < 3600e3), { n: name, at: now, h: hours }].slice(-4) } });
      const host = cfg(env).host;
      return json(200, { ok: true, person: { name }, key: DEMO_AUTHKEY.key, user: name, tags: [], hours, expiresAt, server: host,
        command: `sudo tailscale up --login-server ${host} --authkey ${DEMO_AUTHKEY.key}` });
    }
    if ((await hsUsers(c, key)).some((u) => u.name === name)) return taken();
    const made = ((await hsPost(c, key, "user", { name })) || {}).user || {};
    const uid = String(made.id ?? "");
    const person = { id: /^\d{1,20}$/.test(uid) ? uid : null, name };
    const noKey = (why) => json(200, { ok: true, person, key: null, keyError: why });
    if (!person.id) return noKey("headscale added them but didn't say their id, so pingaling couldn't make their key. Make one from Devices › + Add.");
    let k;
    try {
      k = ((await hsPost(c, key, "preauthkey", { user: person.id, reusable: false, ephemeral: false, expiration: new Date(expiresAt).toISOString(), aclTags: [] })) || {}).preAuthKey || {};
    } catch {
      return noKey("headscale added them, but didn't make their key. Make one from Devices › + Add.");
    }
    const secret = typeof k.key === "string" ? k.key : "";
    if (!AUTHKEY_SECRET_RE.test(secret)) return noKey("headscale added them, but didn't hand back a key. Make one from Devices › + Add.");
    try { await rememberOwnAuthKey(env, k, now); } catch { console.error("add a person: key made, but not noted for People (KV)"); }
    await keyMade(env, core, who, name);
    const exp = Date.parse(k.expiration || "");
    return json(200, { ok: true, person, key: secret, user: name, tags: [], hours, expiresAt: Number.isFinite(exp) && exp > now ? exp : expiresAt, server: c.host,
      command: `sudo tailscale up --login-server ${c.host} --authkey ${secret}` });
  });
}

// Expire an add-device key from People (pingaling Pro, asked first in the app): headscale's own preauthkey/expire, by
// the id People listed. As a one-time key's Expire it now: 0.28+ take {id}; 0.26 and 0.27 take {user, key} with the key as
// their own list shows it whole (read here, never from the app). A key no longer listed or already done: 404.
async function expirePersonKey({ env, core, request, args }) {
  if (!hsApp(request)) return notFound();
  const [id] = args;
  if (!/^\d{1,20}$/.test(id)) return badRequest("That isn't a key id.");
  return hsWrite(env, async (c, key) => {
    const now = Date.now();
    const gone = () => apiError(404, "not_found", "headscale doesn't list that key as good any more, so there's nothing to expire.");
    if (!c) {
      const c0 = cfg(env);
      if (!demoPeople(c0, now).keys.some((k) => k.id === id)) return gone();
      const d = c0.demoPeople;
      await updateConfig(env, { demoPeople: { ...d, gone: { ...Object.fromEntries(Object.entries(d.gone).filter(([, at]) => now - at < 3600e3)), [id]: now } } });
      return json(200, { ok: true, id, expired: true });
    }
    const [box, state] = await Promise.all([core.storedNodes(env, null, { raw: true }), core.loadState(env)]);
    const version = versionOf(box, state);
    const { keys } = await readPeople((p) => hsGet(c, key, p), version);
    const k = keys.find((x) => String(x.id) === id);
    if (!k || !keyView(k, now)) return gone();
    const u = k.user && typeof k.user === "object" ? k.user : null;
    const whole = typeof k.key === "string" && !k.key.endsWith("-***") && AUTHKEY_SECRET_RE.test(k.key) ? k.key : null;
    // Each version's gateway reads the fields it knows and drops the rest. An older one needs the key whole.
    if (keysByPerson(version) && !whole) return apiError(409, "conflict", "This headscale needs the key itself to expire it, and doesn't list it. Expire it in Headplane or with headscale preauthkeys expire.");
    await hsPost(c, key, "preauthkey/expire", { id, ...(u && /^\d{1,20}$/.test(String(u.id ?? "")) ? { user: String(u.id) } : {}), ...(whole ? { key: whole } : {}) });
    return json(200, { ok: true, id, expired: true });
  });
}

/* ------------------------------------------------------------- network */

async function networkDoc(env, core, request = null) {
  const c = cfg(env);
  const [src, state] = await Promise.all([loadSource(env), core.loadState(env)]);
  const p = (state.src && state.src.problems) || {};
  const keyAt = state.src && state.src.hsKey && state.src.hsKey.at;
  // A stored key that can't be opened (a reinstall made a new KEY_ENC_SECRET)
  // is as good as none: "missing", so the app asks for it again.
  let keyStatus = "missing";
  if (c.kind === "headscale" && src && src.hsKey && (await hsKeyOf(env, src))) keyStatus = p.hs_key_rejected ? "rejected" : keyAt && keyAt < Date.now() ? "expired" : "ok";
  if (c.kind === "tailscale" && src && src.ts && (await tsSecretOf(env, src))) keyStatus = p.ts_secret_rejected ? "rejected" : "ok";
  if (c.kind === "netbird" && src && src.nb && (await nbTokenOf(env, src))) keyStatus = p.nb_token_rejected ? "rejected" : "ok";
  // A WireGuard server is read by its helper: there is no key to be missing.
  if (c.kind === "demo" || wgKind(c.kind)) keyStatus = "ok";
  const box = await core.storedNodes(env, state, { seen: state });
  return {
    // A NetBird network's address is its API's host (api.netbird.io for
    // NetBird Cloud, else the user's own management server), and `readOnly`
    // whether its token is a read-only (Auditor) one.
    kind: c.kind, address: c.kind === "netbird" ? hostOf(c.nbApi) : serverless(c.kind) ? null : hostOf(c.host), name: c.name,
    ...(c.kind === "netbird" ? { readOnly: src && typeof src.nbReadOnly === "boolean" ? src.nbReadOnly : null } : {}),
    version: serverless(c.kind) ? null : (box && box.versions && box.versions.headscale) || (state.src && state.src.hsVersion) || null,
    // The demo's made-up key date, as its page shows "key 2027" (1.0.9).
    keyStatus, keyExpiresAt: c.kind === "headscale" ? keyAt || null : c.kind === "demo" ? demoState(state).src.hsKey.at : null,
    // 1.0.7: where the server is, and the network's own name.
    ...(isPublic(env) ? { server: serverOut(c, core, box), title: c.netTitle, theme: c.theme, nameTheme: c.nameTheme, linesTheme: c.linesTheme } : {}),
    // 1.0.17: where the admin page is (the ⋯ menu's link), and which of the
    // headscale actions this server's version takes.
    adminPath: c.kind === "headscale" && (c.checks || []).includes("admin") ? c.adminPath || "/admin" : null,
    actions: hsActions(c, versionOf(box, state)),
    // 1.3.8: the person's Headplane, for a device page's Open in Headplane (an app that knows hs138).
    ...(hsApp(request) && headplaneUrl(c, box) ? { headplane: { url: headplaneUrl(c, box) } } : {}),
  };
}
// Headplane where the watcher knows it runs: a headscale server whose admin page answers at /admin (Headplane's own
// basename) and whose helper says Headplane runs there (its version, or its health word `hpl`, as a34 decides). Its
// pages are /admin/machines/<headscale's node id>. https only; never the demo's (its server is made up, as the ⋯ menu's
// admin link isn't).
function headplaneUrl(c, box) {
  if (c.kind !== "headscale" || !(c.checks || []).includes("admin") || (c.adminPath || "/admin") !== "/admin") return null;
  if (!(box && ((box.versions && box.versions.headplane) || (box.health && box.health.hpl)))) return null;
  const host = hostOf(c.host);
  return host ? `https://${host}/admin` : null;
}
const versionOf = (box, state) => (box && box.versions && box.versions.headscale) || (state.src && state.src.hsVersion) || null;
// approve_routes is headscale 0.26's, auth/register 0.29's; expire is older.
// Unknown version: offered, and headscale's own answer decides. The demo
// takes them all (made-up answers), a Tailscale tailnet none (its key reads).
function hsActions(c, version) {
  // `approveExit` covers approve-subnets too (1.3.21): the same approve_routes call, headscale 0.26's.
  if (c.kind === "demo") return { approveExit: true, expire: true, approveDevice: true };
  if (c.kind !== "headscale") return { approveExit: false, expire: false, approveDevice: false };
  const m = /^(\d+)\.(\d+)/.exec(String(version || ""));
  const at = (maj, min) => !m || Number(m[1]) > maj || (Number(m[1]) === maj && Number(m[2]) >= min);
  return { approveExit: at(0, 26), expire: true, approveDevice: at(0, 29) };
}

async function getNetwork({ env, core, request }) {
  const doc = await networkDoc(env, core, request);
  // 1.3.21: Make a one-time key (headscale 0.26's pre-auth keys by user id; the demo's made up), only for an app that
  // knows it, so an older one's `actions` stay as they were.
  if (authKeyApp(request)) doc.actions = { ...doc.actions, authKey: doc.actions.approveExit === true && (cfg(env).kind === "headscale" || cfg(env).kind === "demo") };
  // 1.3.8: Rename on the server, headscale's own rename (every version pingaling reads takes it).
  // 1.3.8: People (who owns each device, Add a person, the add-device keys), every version pingaling reads.
  if (hsApp(request)) doc.actions = { ...doc.actions, rename: cfg(env).kind === "headscale" || cfg(env).kind === "demo", people: cfg(env).kind === "headscale" || cfg(env).kind === "demo" };
  return json(200, doc);
}

const refuse = (code, message) => apiError(422, code, message);
const uaHeaders = () => ({ "user-agent": conf().ua, "cache-control": "no-cache" });

// headscale at `host`, from where this watcher runs: /health must
// answer 200; /version gives what runs; /derp/probe and /admin decide the
// checks. Then, with a key, /api/v1/apikey decides the key.
async function validateHeadscale(host, apiKey) {
  // No redirect followed: headscale's /health answers 200 itself, and a 3xx reads as not headscale.
  const get = (p, init = {}) => fetch(host + p, { headers: uaHeaders(), redirect: "manual", signal: AbortSignal.timeout(VALIDATE_MS), ...init });
  let health;
  try { health = await get("/health"); } catch { return { refused: refuse("unreachable", "The watcher can't reach that address from where it runs.") }; }
  if (health.status !== 200) return { refused: refuse("not_headscale", "That address doesn't answer like headscale.") };
  const [version, derp, admin] = await Promise.all([
    get("/version").then(async (r) => (r.ok ? plainVersion(((await cappedJson(r, 64 * 1024).catch(() => ({}))) || {}).version) : null)).catch(() => null),
    get("/derp/probe").then((r) => r.status === 200).catch(() => false),
    // The admin page (1.0.17): the first of the usual places a web admin is
    // served from beside headscale that answers (/admin: headscale-admin and
    // Headplane; /web: headscale-ui; /headplane), as its path.
    (async () => {
      for (const p of ADMIN_PATHS) {
        const ok = await get(p, { redirect: "manual" }).then((r) => [200, 301, 302].includes(r.status)).catch(() => false);
        if (ok) return p;
      }
      return null;
    })(),
  ]);
  const out = { version, checks: ["health", ...(derp ? ["derp"] : []), ...(admin ? ["admin"] : [])], admin: !!admin, adminPath: admin };
  if (apiKey) {
    const c = { host };
    try {
      await hsGet(c, apiKey, "apikey", VALIDATE_MS);
    } catch (err) {
      if (err.status === 401 || err.status === 403) return { refused: refuse("key_rejected", "headscale didn't accept that API key.") };
      return { refused: refuse("api_closed", "headscale answers, but its API doesn't from where the watcher runs.") };
    }
    const r = await pollHeadscale(c, apiKey, VALIDATE_MS);
    if (r.ok) out.nodes = [...r.nodes.values()];
  }
  return out;
}

async function validateTailscale(secret) {
  if (!tsClientId(secret)) return { refused: refuse("secret_rejected", "That isn't a Tailscale OAuth client secret (tskey-client-…).") };
  forgetTokens();
  try {
    const raw = await tsDevicesRaw(secret);
    // The tailnet's own domain (tail-example.ts.net) from a device's full name:
    // the backup's network address on a tailnet.
    const full = raw.map((d) => String((d && d.name) || "")).find((n) => /^[^.]+\.[a-z0-9.-]+$/i.test(n));
    return { nodes: raw.map((d) => tsNode(d)).filter(Boolean), tailnet: full ? full.slice(full.indexOf(".") + 1).toLowerCase() : null };
  } catch (err) {
    if (err.status === 403 && /devices/.test(err.message || "")) return { refused: refuse("scope", "That secret can't read devices. Give it devices:core:read.") };
    if (err.status === 401 || err.status === 403 || err.status === 400) return { refused: refuse("secret_rejected", "Tailscale didn't accept that secret.") };
    return { refused: refuse("unreachable", "The watcher can't reach Tailscale right now.") };
  }
}

// A NetBird network, from where the watcher runs:
// the token against the API it names (NetBird Cloud's, or the user's own
// management server's), then one read of its peers. A token that sees only
// its own peers (NetBird's User role) is refused: the rest would be missing.
// `readOnly`: the token is an Auditor's, which can change nothing.
async function validateNetbird(api, token) {
  if (!nbTokenOk(token)) return { refused: refuse("token_rejected", "That isn't a NetBird access token (nbp_…).") };
  forgetNetbird();
  let me;
  try {
    me = await nbWhoAmI(api, token, VALIDATE_MS);
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { refused: refuse("token_rejected", "NetBird didn't accept that token.") };
    if (err.notNetbird || err.status === 404 || err.status === 405) return { refused: refuse("not_netbird", "That address answered, but it doesn't look like NetBird.") };
    return { refused: refuse("unreachable", "The watcher can't reach NetBird right now.") };
  }
  if (me.restricted) return { refused: refuse("scope", "That token sees only its own devices. Make one for a service user with the Auditor role.") };
  try {
    const read = await nbRead(api, token, Date.now(), VALIDATE_MS);
    return { nodes: nbNodes(read).map(({ endpoint, ...n }) => n), readOnly: me.readOnly };
  } catch (err) {
    if (err.status === 401 || err.status === 403) return { refused: refuse("token_rejected", "NetBird didn't accept that token.") };
    return { refused: refuse("unreachable", "The watcher can't reach NetBird right now.") };
  }
}

const devCounts = (nodes) => {
  const list = nodes || [];
  const exits = list.filter((n) => n.exit);
  return { total: list.length, online: list.filter((n) => n.online).length, exitNodes: { total: exits.length, online: exits.filter((n) => n.online).length } };
};
const validName = (n) => typeof n === "string" && n.trim().length >= 1 && n.trim().length <= 24 && !/[\u0000-\u001f<>]/.test(n);

// PUT /api/v1/network: validates from where the watcher runs, then stores
// `config` and `source` (≤ 2 writes). Keys are sealed and never returned.
// A changed host or kind makes the cron learn the new tailnet's devices
// quietly (it compares the network it last read, state.netSig).
async function putNetwork({ env, core, body }) {
  const c = cfg(env);
  if (!isPublic(env)) return apiError(501, "unsupported", "This watcher's network is set in its own deploy.");
  if (body.name !== undefined && !validName(body.name)) return badRequest("name is 1 to 24 characters.");
  // The server's certificate expiry, at setup (1.3.4 config race): sent with the network, so both go in this one
  // config write, never a second one right behind it (POST /api/v1/cert stays for later changes). ms, a number or its
  // digits.
  let certIn = null;
  if (body.certNotAfter !== undefined && body.certNotAfter !== null) {
    const n = typeof body.certNotAfter === "string" && /^\d{1,16}$/.test(body.certNotAfter) ? Number(body.certNotAfter) : body.certNotAfter;
    if (!certMs(n)) return badRequest("certNotAfter is a time in ms.");
    certIn = { notAfter: n, at: Date.now(), by: hostKind(env) === "docker" ? "docker" : "phone" };
  }
  const src = (await loadSource(env)) || { v: 1 };
  const kind = body.kind || (c.configured ? c.kind : null);
  if (!KINDS.includes(kind)) return badRequest('kind is "headscale", "tailscale", "netbird", "wireguard", "sites" or "demo".');
  const next = { kind };
  const nextSrc = { ...src, v: 1, kind };
  let nodes = null, version = null;
  if (kind === "sites") {
    // A sites-only watcher: no tailnet, only sites & servers. Nothing to read
    // or keep: no address, key or secret.
    next.name = body.name ? body.name.trim() : c.kind === "sites" && c.configured ? c.name : defaultName("", "sites");
    Object.assign(next, { checks: [], adminPath: null, tailnet: null });
    delete nextSrc.hsKey; delete nextSrc.keyPrefix; delete nextSrc.ts; delete nextSrc.nb; delete nextSrc.nbReadOnly;
  } else if (kind === "wireguard") {
    // 1.2.1: a plain WireGuard server. Nothing to ask from here and no key: its server helper is the source, added
    // with the install command (capabilities.helper). Only the name, and the salt the helper digests addresses with.
    next.name = body.name ? body.name.trim() : c.kind === "wireguard" && c.configured ? c.name : defaultName("", "wireguard");
    Object.assign(next, { checks: [], adminPath: null, tailnet: null });
    delete nextSrc.hsKey; delete nextSrc.keyPrefix; delete nextSrc.ts; delete nextSrc.nb; delete nextSrc.nbReadOnly;
    if (!nextSrc.epSalt) nextSrc.epSalt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  } else if (kind === "demo") {
    next.name = body.name ? body.name.trim() : "homelab";
    delete nextSrc.hsKey; delete nextSrc.keyPrefix; delete nextSrc.ts; delete nextSrc.nb; delete nextSrc.nbReadOnly;
  } else if (kind === "headscale") {
    let host = c.kind === "headscale" ? c.host : "";
    if (body.address !== undefined) {
      try {
        const u = new URL(/^[a-z]+:\/\//i.test(String(body.address)) ? String(body.address) : `https://${body.address}`);
        if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
        host = u.origin;
      } catch { return badRequest("address isn't a web address."); }
    }
    if (!host) return badRequest("address is missing.");
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : null;
    if (body.apiKey !== undefined && body.apiKey !== null && !apiKey) return badRequest("apiKey is empty.");
    // The kept key goes only to the address it was given for. A new address without a key of its own starts
    // keyless (the app asks for the key), so a changed address can never carry the kept key to another server.
    const sameHost = c.kind === "headscale" && c.host === host;
    const v = await validateHeadscale(host, apiKey || (sameHost ? await storedKey(env, src) : null));
    if (v.refused) return v.refused;
    version = v.version;
    nodes = v.nodes || null;
    Object.assign(next, { host, checks: v.checks, adminPath: v.adminPath || null, adminName: "admin", tailnet: null });
    next.name = body.name ? body.name.trim() : c.kind === "headscale" && c.host === host && c.configured ? c.name : defaultName(host);
    if (apiKey) { nextSrc.hsKey = await seal(env, apiKey, "hs-key"); nextSrc.keyPrefix = keyPrefix(apiKey); }
    else if (body.apiKey === null || !sameHost) { delete nextSrc.hsKey; delete nextSrc.keyPrefix; }
    delete nextSrc.ts; delete nextSrc.nb; delete nextSrc.nbReadOnly;
  } else if (kind === "netbird") {
    // NetBird Cloud unless an address names the user's own
    // server; the token kept sealed (`source.nb`), as a tailnet's secret.
    const api = body.address !== undefined && body.address !== null ? nbApiOf(body.address) : c.kind === "netbird" ? c.nbApi : nbApiOf("");
    if (!api) return badRequest("address isn't a web address.");
    const token = typeof body.token === "string" ? body.token.trim() : null;
    const use = token || (c.kind === "netbird" && c.nbApi === api ? await nbTokenOf(env, src) : null);
    if (!use) return badRequest("token is missing.");
    const v = await validateNetbird(api, use);
    if (v.refused) return v.refused;
    nodes = v.nodes;
    next.name = body.name ? body.name.trim() : c.kind === "netbird" && c.configured ? c.name : defaultName("", "netbird");
    Object.assign(next, { nbApi: api, checks: [], adminPath: null, tailnet: null });
    if (token) nextSrc.nb = await seal(env, token, "nb-token");
    nextSrc.nbReadOnly = v.readOnly;
    delete nextSrc.hsKey; delete nextSrc.keyPrefix; delete nextSrc.ts;
    if (!nextSrc.epSalt) nextSrc.epSalt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    const secret = typeof body.secret === "string" ? body.secret.trim() : null;
    const use = secret || (c.kind === "tailscale" && src.ts ? await unseal(env, src.ts, "ts-secret").catch(() => null) : null);
    if (!use) return badRequest("secret is missing.");
    const v = await validateTailscale(use);
    if (v.refused) return v.refused;
    nodes = v.nodes;
    next.name = body.name ? body.name.trim() : c.kind === "tailscale" && c.configured ? c.name : "tailnet";
    Object.assign(next, { checks: [], adminPath: null, tailnet: v.tailnet });
    if (secret) nextSrc.ts = await seal(env, secret, "ts-secret");
    delete nextSrc.hsKey; delete nextSrc.keyPrefix; delete nextSrc.nb; delete nextSrc.nbReadOnly;
    // The endpoint salt, made here so the source doc is one write.
    if (!nextSrc.epSalt) nextSrc.epSalt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Another network: its server's place and certificate are found again,
  // and a server helper there was another server's (1.0.11): forgotten, with
  // what it reported (it gets 404 from now on and says so).
  const another = next.kind !== c.kind || (next.host || "") !== (c.kind === next.kind ? c.host : "") || (next.kind === "netbird" && next.nbApi !== c.nbApi);
  if (another) {
    Object.assign(next, { server: null, serverPlace: null, cert: null });
    if (nextSrc.helper) { delete nextSrc.helper; await env.STATE.delete("boxnodes"); }
  }
  // Kept as it was when it's the same date (so it's no change on its own).
  if (certIn) next.cert = c.cert && c.cert.notAfter === certIn.notAfter && !another ? c.cert : certIn;
  if (JSON.stringify(nextSrc) !== JSON.stringify(src)) await env.STATE.put(SOURCE_KEY, JSON.stringify(nextSrc));
  await updateConfig(env, { ...next, host: next.host || null, nbApi: next.nbApi || null });
  // The first real check, against what was just stored (no state written).
  const results = await core.probeAll(env);
  const s = await stateDoc(env, core, null, results);
  const counts = nodes ? devCounts(nodes) : s.devices;
  const net = await networkDoc(env, core);
  return json(200, { network: { ...net, version: version || net.version, actions: hsActions(cfg(env), version || net.version) }, state: { ...publicState(s), devices: { ...s.devices, ...counts } } });
}

async function storedKey(env, src) {
  if (!src || !src.hsKey) return null;
  try { return await unseal(env, src.hsKey, "hs-key"); } catch { return null; }
}

/* ------------------------------------------- the server's place, geo */

// A place as the app sends one: lat -90..90 and lon -180..180,
// kept to two places (about a kilometer); city, region and country strings
// of at most 64 characters, org a string (kept to 80: a provider's
// registered name can run long), asn a network number; each optional but
// the two numbers. {place} or {bad: field}.
const PLACE_TEXT = { city: 64, region: 64, country: 64, org: Infinity };
const round2 = (v) => Math.round(v * 100) / 100;
function readPlace(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { bad: "place" };
  const num = (v, max) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;
  if (!num(b.lat, 90)) return { bad: "lat" };
  if (!num(b.lon, 180)) return { bad: "lon" };
  const place = {};
  for (const [k, max] of Object.entries(PLACE_TEXT)) {
    const v = b[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" || v.trim().length > max || /[\u0000-\u001f\u007f<>]/.test(v)) return { bad: k };
    if (v.trim()) place[k] = v.trim().slice(0, 80);
  }
  // 0 is no network number (a lookup that found none says 0): absent.
  if (b.asn !== undefined && b.asn !== null && b.asn !== 0) {
    if (!Number.isInteger(b.asn) || b.asn < 1 || b.asn >= 2 ** 32) return { bad: "asn" };
    place.asn = b.asn;
  }
  return { place: { ...place, lat: round2(b.lat), lon: round2(b.lon) } };
}
// Two places the same, whenever they were sent.
const samePlace = (a, b) => {
  const strip = (p) => { if (!p) return null; const { at, ...rest } = p; return rest; };
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
};

// GET /api/v1/network's `server`: the place cfg.server picks (manual
// first), the demo's made-up one, or null. `org`: its network's short name,
// as the map's server card says it (mapServer; 1.0.9), when a lookup named one.
// 1.0.12: with neither, the server's own node's place (the helper names it;
// `box`, the stored node map, has it as `server`), source "self".
function serverOut(c, core, box = null) {
  const s = c.kind === "demo" ? c.server || DEMO_SERVER_PLACE : core.serverPlace(c, box);
  return s ? { city: s.city || null, region: s.region || null, country: s.country || null, lat: s.lat, lon: s.lon, source: s.source,
    org: (s.org && core.shortOrg(s.org)) || null } : null;
}
const placesDoc = (doc) => (doc.serverPlace && typeof doc.serverPlace === "object" ? doc.serverPlace : {});

// PUT /api/v1/server: where the server is. "manual" is
// a city picked in Settings › headscale › Server location and always wins; "phone" is the
// phone's own lookup of the server's address (GeoResolver), which fills in
// while there's no manual one and is kept for when it's cleared. One config
// write, only on a change. A phone lookup that names Cloudflare found the
// server's proxy, not the server, and is not kept.
async function putServer({ env, core, body }) {
  if (!isPublic(env)) return notFound();
  if (body.source !== "manual" && body.source !== "phone") return badRequest('source is "manual" or "phone".');
  const r = readPlace(body);
  if (r.bad) return badRequest(`${r.bad} isn't valid.`);
  const c = cfg(env);
  if (c.kind === "tailscale") return apiError(409, "conflict", "A Tailscale tailnet has no server of yours to place.");
  if (c.kind === "netbird") return apiError(409, "conflict", "pingaling reads a NetBird network through its API: there's no server of yours to place.");
  if (c.kind === "sites") return apiError(409, "conflict", "This watcher checks sites and servers only: there's no server of yours to place.");
  if (wgKind(c.kind)) return apiError(409, "conflict", "pingaling reads a WireGuard server through its helper: there's no address of yours to place.");
  if (!c.configured) return apiError(409, "not_configured", "Choose a network first.");
  const was = placesDoc(await storedConfig(env));
  // The demo's lasts a day (demoFresh): the same place again renews it there.
  // The phone's is asked for again a week on (getGeo), and the same answer
  // then renews its week: else GET /api/v1/geo would list the host on every open.
  const prev = was[body.source];
  const fresh = c.kind === "demo" ? demoFresh(prev && prev.at) : body.source !== "phone" || Date.now() - ((prev && prev.at) || 0) < PHONE_RENEW_MS;
  const same = samePlace(prev, r.place) && fresh;
  if (!(body.source === "phone" && /cloudflare/i.test(r.place.org || "")) && !same) {
    await updateConfig(env, { serverPlace: { ...was, [body.source]: { ...r.place, at: Date.now() } } });
  }
  return json(200, { ok: true, server: serverOut(cfg(env), core, await core.storedNodes(env, null, { raw: true })) });
}

// DELETE /api/v1/server: back to automatic. The manual place goes; the
// phone's stays. One write, only when there was a manual one.
async function deleteServer({ env, core }) {
  if (!isPublic(env)) return notFound();
  const was = placesDoc(await storedConfig(env));
  if (was.manual) {
    const { manual, ...rest } = was;
    await updateConfig(env, { serverPlace: rest });
  }
  return json(200, { ok: true, server: serverOut(cfg(env), core, await core.storedNodes(env, null, { raw: true })) });
}

// The host the phone may resolve for the server's place: a name or an
// IPv4 address, never a MagicDNS name (*.ts.net, the tailnet's own), an
// IPv6 literal, or a private or reserved address (10/8, 172.16/12,
// 192.168/16, 100.64/10, 127/8, 169.254/16) no lookup can place.
function geoHost(c) {
  let host = "";
  try { host = new URL(c.host).hostname; } catch { return ""; }
  if (!host || /\.ts\.net$/i.test(host) || host.includes(":") || host.startsWith("[")) return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)) return "";
  }
  return host;
}
const PHONE_RENEW_MS = 7 * 864e5;
// One HEAD to the server's /health: Cloudflare's proxy answers with its own
// cf-ray and "server: cloudflare". No answer is no proof either way: listed.
async function behindProxy(host) {
  try {
    const r = await fetch(host + "/health", { method: "HEAD", redirect: "manual", headers: uaHeaders(), signal: AbortSignal.timeout(5000) });
    return r.headers.has("cf-ray") || /^cloudflare/i.test(r.headers.get("server") || "");
  } catch {
    return false;
  }
}
const GEO_MAX = 64;          // endpoints in one answer, and places in one POST
const PLACES_MAX = 256;      // places kept

// GET /api/v1/geo: what the watcher can't place
// itself, for the phone to look up with the user's OK (geo-IP services
// refuse Workers). The server's host while no place was picked by hand
// and the phone's is missing or a week old, unless it answers through
// Cloudflare's proxy (behindProxy: its address is the proxy's, so a lookup
// would place it wherever Cloudflare is); on a tailnet, each device
// address with no place yet, beside its key. The addresses come from a
// read of the Tailscale API made for this answer and are kept nowhere;
// headscale's API names none, so on headscale they are the server helper's
// (1.0.11): its report keeps each unplaced one sealed (`pend` in boxnodes)
// until the phone's answer places it. Writes nothing.
async function getGeo({ env, core }) {
  if (!isPublic(env)) return notFound();
  const c = cfg(env);
  if (c.kind === "demo" || !c.configured) return json(200, { server: null, endpoints: [] });
  let server = null;
  if (c.kind === "headscale" && !(c.server && c.server.source === "manual") && !(c.server && Date.now() - (c.server.at || 0) < PHONE_RENEW_MS)) {
    const host = geoHost(c);
    const box = await core.storedNodes(env, null, { raw: true });
    if (host && !(box && box.server && box.server.lat != null) && !(await behindProxy(c.host))) server = { host };
  }
  const endpoints = [];
  // The server helper's addresses: headscale's devices, or a WireGuard server's peers (1.2.1).
  if (c.kind === "headscale" || wgKind(c.kind)) {
    const [raw, places] = await Promise.all([loadBoxNodesOf(env), loadPlaces(env)]);
    // Only while the helper reports: a silent one's devices may have moved,
    // and POST would keep its answers anyway (1.0.11).
    if (raw && typeof raw.pend === "string" && Date.now() - (raw.at || 0) < HELPER_STALE_MS) {
      try {
        const pend = JSON.parse(await unseal(env, raw.pend, PEND_PURPOSE));
        const have = (places && places.places) || {};
        for (const [key, ip] of Object.entries(pend)) {
          if (!/^[0-9a-f]{16}$/.test(key) || typeof ip !== "string" || (have[key] && Number.isFinite(have[key].lat))) continue;
          endpoints.push({ key, ip });
          if (endpoints.length >= GEO_MAX) break;
        }
      } catch (err) {
        console.error(`geo: the helper's addresses: ${err.message || err}`);
      }
    }
  }
  if (c.kind === "tailscale") {
    const src = await loadSource(env);
    const secret = await tsSecretOf(env, src);
    if (secret) {
      try {
        const [list, places] = await Promise.all([epSaltOf(env, src).then((salt) => tsEndpoints(secret, salt)), loadPlaces(env)]);
        const have = (places && places.places) || {};
        for (const e of list) {
          if ((have[e.key] && Number.isFinite(have[e.key].lat)) || endpoints.some((x) => x.key === e.key)) continue;
          endpoints.push({ key: e.key, ip: e.ip });
          if (endpoints.length >= GEO_MAX) break;
        }
      } catch (err) {
        console.error(`geo: Tailscale devices: ${err.message || err}`);
      }
    }
  }
  // A NetBird network's peers, the same way: from a read made
  // for this answer, kept nowhere.
  if (c.kind === "netbird") {
    const src = await loadSource(env);
    const token = await nbTokenOf(env, src);
    if (token) {
      try {
        const [list, places] = await Promise.all([epSaltOf(env, src).then((salt) => nbEndpoints(c.nbApi, token, salt)), loadPlaces(env)]);
        const have = (places && places.places) || {};
        for (const e of list) {
          if ((have[e.key] && Number.isFinite(have[e.key].lat)) || endpoints.some((x) => x.key === e.key)) continue;
          endpoints.push({ key: e.key, ip: e.ip });
          if (endpoints.length >= GEO_MAX) break;
        }
      } catch (err) {
        console.error(`geo: NetBird devices: ${err.message || err}`);
      }
    }
  }
  return json(200, { server, endpoints });
}

// POST /api/v1/geo: the phone's answers, by key. Only keys some device
// uses now count (the rest are ignored), at most 64 a call; places no
// device uses any more go, the newest 256 are kept. One write to KV
// `places`, only on a change. The map, the device rows and their weather
// read them from there (merge.js withPlaces). The stored device list can
// trail GET /api/v1/geo's live read by a tick or more (a fresh install, a
// phone that just changed networks), so a key it doesn't know yet gets one
// live read of the tailnet's own before it is ignored. One answer the
// phone got wrong is skipped and named (`skipped`); the rest still count.
async function postGeo({ env, core, body }) {
  if (!isPublic(env)) return notFound();
  const asked = body.endpoints;
  if (!asked || typeof asked !== "object" || Array.isArray(asked)) return badRequest("Expected {endpoints:{key:{…}}}.");
  const box = await core.storedNodes(env, null, { raw: true });
  const used = new Set(Object.values((box && box.nodes) || {}).flatMap((n) => (Array.isArray(n.ep) ? n.ep : [])));
  // headscale: every digest the server helper last reported counts, fresh or
  // not, so a helper silent for an hour doesn't cost every place it gave
  // (the merged map drops a stale helper's; 1.0.11).
  if (cfg(env).kind === "headscale" || wgKind(cfg(env).kind)) {
    const raw = await loadBoxNodesOf(env);
    for (const n of Object.values((raw && raw.nodes) || {})) for (const k of Array.isArray(n.ep) ? n.ep : []) used.add(k);
  }
  const isKey = (k) => /^[0-9a-f]{16}$/.test(k);
  if (cfg(env).kind === "tailscale" && Object.keys(asked).some((k) => isKey(k) && !used.has(k))) {
    try {
      const src = await loadSource(env);
      const secret = await tsSecretOf(env, src);
      if (secret) for (const e of await tsEndpoints(secret, await epSaltOf(env, src))) used.add(e.key);
    } catch (err) {
      console.error(`geo: Tailscale devices: ${err.message || err}`);
    }
  }
  if (cfg(env).kind === "netbird" && Object.keys(asked).some((k) => isKey(k) && !used.has(k))) {
    try {
      const src = await loadSource(env);
      const token = await nbTokenOf(env, src);
      if (token) for (const e of await nbEndpoints(cfg(env).nbApi, token, await epSaltOf(env, src))) used.add(e.key);
    } catch (err) {
      console.error(`geo: NetBird devices: ${err.message || err}`);
    }
  }
  const got = {}, skipped = [];
  for (const [k, v] of Object.entries(asked)) {
    if (!isKey(k) || !used.has(k)) continue;
    const r = readPlace(v);
    if (r.bad) { skipped.push(k); continue; }
    got[k] = r.place;
    if (Object.keys(got).length >= GEO_MAX) break;
  }
  const prev = (await loadPlaces(env)) || { v: 1, places: {} };
  const now = Date.now();
  const next = {};
  for (const [k, p] of Object.entries(prev.places)) if (used.has(k)) next[k] = p;
  for (const [k, p] of Object.entries(got)) next[k] = samePlace(next[k], p) ? next[k] : { ...p, at: now };
  const kept = Object.fromEntries(Object.entries(next).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, PLACES_MAX));
  if (JSON.stringify(kept) !== JSON.stringify(prev.places)) await env.STATE.put(PLACES_KEY, JSON.stringify({ v: 1, at: now, places: kept }));
  return json(200, { ok: true, placed: Object.keys(got).length, skipped });
}

/* ------------------------------------------------- one-tap Install */

// The one-tap Install job (onetap.js): the demo's made up by the clock; a
// real one only read while the helper says it can take one (helper 1.1.1),
// so a watcher without one spends no KV read on it.
async function helperJob(env, box, now = Date.now()) {
  if (!isPublic(env)) return null;
  const c = cfg(env);
  if (c.kind === "demo") {
    // The newest of the demo's made-up runs: an install or rollback, or (1.3) an action.
    const a = Actions.demoActionJob(c, now), i = OneTap.demoJob(c, now, Object.keys((box && box.nodes) || {}).length || 19);
    return a && (!i || a.at >= i.at) ? a : i;
  }
  return (c.kind === "headscale" || plainKind(c.kind)) && box && (box.jobs || box.onetap) ? OneTap.loadJob(env) : null;
}
// 1.3.26: and a Tailscale or NetBird network, for a plain helper's machine: its One-taps, never headscale's.
const oneTapOn = (env) => isPublic(env) && (cfg(env).kind === "headscale" || cfg(env).kind === "demo" || plainKind(cfg(env).kind)) && cfg(env).configured;
// Why One-tap isn't there, in the setup's own words (1.3.7): a WireGuard server and a
// sites-only watcher were told it's "for headscale". Same 501 unsupported as before.
const oneTapOff = (env) => {
  const c = cfg(env);
  if (c.configured && wgKind(c.kind)) return apiError(501, "unsupported", "One-tap isn't available on a WireGuard server.");
  if (c.configured && c.kind === "sites") return apiError(501, "unsupported", "One-tap needs the server helper, and this watcher checks sites and servers only.");
  return apiError(501, "unsupported", "One-tap is for headscale with the server helper.");
};

// Install and Roll back as signed asks, as every One-tap is. The app signs kind `update` or
// `rollback`, to the version, with its Secure Enclave key (Face ID or the passcode); the job carries the signature
// (`id`, `iat`, `exp`, `by`, `sig`, the helper's id) and the helper checks it, so the key alone starts neither. A helper
// that takes them only signed (`onetap.sj`) is never handed one without: an app before is told to update, one whose
// device the helper doesn't trust to set up One-tap. A helper before takes the job as ever and leaves the signature.
// {no: the 4xx} or {ask} (null: unsigned, for a helper before or the demo).
const JOB_COMMANDS = { update: "sudo pingaling-helper update headscale", rollback: OneTap.ROLLBACK_COMMAND };
function jobAsk(body, box, c, request, now, kind) {
  const shape = Actions.jobAskShape(body);
  if (shape) return { no: badRequest(shape) };
  const ot = box && box.onetap, host = c.name, command = JOB_COMMANDS[kind];
  const untrusted = () => ({ no: apiError(409, "untrusted", `This device isn't trusted on ${host} yet. Set up One-tap in Upkeep first.`) });
  if (body.sig === undefined) {
    if (c.kind === "demo" || !(ot && ot.sj)) return { ask: null };
    // An app that signs them (1.3.8, which knows ctl138) sends one unsigned only from a device the helper doesn't trust.
    if (appKnows(request, "ctl138")) return untrusted();
    const how = kind === "rollback" ? `roll back from here: the helper on ${host} now takes it only signed on a device it trusts. Or run this on ${host}:`
      : `install from here: the helper on ${host} now takes it only signed on a device it trusts. Or on ${host}, run: ${command}`;
    return { no: apiError(409, "conflict", `Update pingaling to ${how}`, { command }) };
  }
  const times = Actions.askTimes(body, now);
  if (times) return { no: apiError(409, "conflict", times) };
  if (c.kind !== "demo" && ot && !(ot.keys || []).some((k) => k.fp === body.by)) return untrusted();
  return { ask: { id: body.id, iat: body.iat, exp: body.exp, by: body.by, sig: body.sig, ...(ot && ot.hid ? { helper: ot.hid } : {}) } };
}

// POST /api/v1/upkeep/install {pkg: "headscale", version}: one-tap Install.
// The key only, and signed on the device (jobAsk). The page's
// cookie can't start one. One at a time, a newer
// patch only, and only while the helper reports and can take it. The helper
// picks it up from the answer to its next report, within a minute. One write.
// On the demo: "Demo: run an update", made up by the clock (one config write).
async function upkeepInstall({ env, core, body, request }) {
  if (!oneTapOn(env) || plainKind(cfg(env).kind)) return apiError(501, "unsupported", "One-tap Install is for headscale with the server helper.");
  if (body.pkg !== undefined && body.pkg !== "headscale") return badRequest("pkg is headscale.");
  if (body.version !== undefined && (typeof body.version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(body.version))) return badRequest("version is like 0.29.6.");
  const c = cfg(env), now = Date.now();
  const loaded = core.loadState(env);
  const [state, box] = await Promise.all([loaded, core.storedNodes(env, null, { seen: loaded })]);
  const job = await helperJob(env, box, now);
  const view = OneTap.jobView(job, c.name, now);
  const row = core.upkeepItems(env, c.kind === "demo" ? demoState(state, now) : state, box, job).find((i) => i.pkg === "headscale");
  // After the demo's rollback has finished, Install runs again at once.
  if (c.kind === "demo" && job && !(job.kind === "rollback" && view.state === "done")) {
    return apiError(409, "conflict", `The demo's update ran at ${clockText(job.at, now, c)}. It's ready to run again 10 minutes after.`,
      { retryAfter: Math.max(1, Math.ceil((job.at + OneTap.DEMO_INSTALL_MS - now) / 1000)) });
  }
  const no = OneTap.installRefusal(row, box, view, c.name, now);
  if (no) return apiError(409, "conflict", no);
  if (body.version && body.version !== row.latest) return apiError(409, "conflict", `headscale ${row.latest} is the newest now. Have a look at it, then install.`);
  const signed = jobAsk(body, box, c, request, now, "update");
  if (signed.no) return signed.no;
  if (c.kind === "demo") {
    await updateConfig(env, { demoInstall: { at: now } });
    return json(200, { job: OneTap.jobView(OneTap.demoJob({ ...c, demoInstall: now }, now), c.name, now) });
  }
  if (signed.ask && job && job.id === signed.ask.id) return apiError(409, "conflict", "That ask was sent already.");
  const next = OneTap.newJob(row, now, null, signed.ask);
  await env.STATE.put(OneTap.JOB_KEY, JSON.stringify(next));
  console.log(`one-tap install: headscale ${next.from} -> ${next.to} queued (${next.id})`);
  return json(200, { job: OneTap.jobView(next, c.name, now) });
}

// POST /api/v1/upkeep/rollback {pkg: "headscale", version}: one-tap Roll back,
// the same way as Install: the key only, and signed on the
// device (jobAsk), one job at a time, one write. The job names only the
// version the app showed: the helper (1.1.2) puts back its own newest update
// backup and refuses a job for any other version. 409 with `command`, the
// command to copy, when one tap can't (a helper before 1.1.2, one that can't
// take jobs or hasn't reported, one under way) or there's nothing to roll
// back. On the demo: a made-up one by the clock, after its made-up update.
async function upkeepRollback({ env, core, body, request }) {
  if (!oneTapOn(env) || plainKind(cfg(env).kind)) return apiError(501, "unsupported", "One-tap Roll back is for headscale with the server helper.");
  if (body.pkg !== undefined && body.pkg !== "headscale") return badRequest("pkg is headscale.");
  if (body.version !== undefined && (typeof body.version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(body.version))) return badRequest("version is like 0.29.5.");
  const c = cfg(env), now = Date.now();
  const loaded = core.loadState(env);
  const [state, box] = await Promise.all([loaded, core.storedNodes(env, null, { seen: loaded })]);
  const job = await helperJob(env, box, now);
  const view = OneTap.jobView(job, c.name, now);
  const row = core.upkeepItems(env, c.kind === "demo" ? demoState(state, now) : state, box, job).find((i) => i.pkg === "headscale");
  const command = OneTap.ROLLBACK_COMMAND;
  const target = OneTap.rollbackTarget(row, box, view, c);
  if (!target) return apiError(409, "conflict", `There's no update on ${c.name} to roll back.`, { command });
  const no = OneTap.rollbackRefusal(box, view, c, now);
  if (no) return apiError(409, "conflict", no, { command });
  if (body.version && body.version !== target.to) return apiError(409, "conflict", `A rollback would put back ${target.to} now. Have a look at it, then roll back.`, { command });
  const signed = jobAsk(body, box, c, request, now, "rollback");
  if (signed.no) return signed.no;
  if (c.kind === "demo") {
    await updateConfig(env, { demoRollback: { at: now } });
    return json(200, { job: OneTap.jobView(OneTap.demoJob({ ...c, demoRollback: now }, now), c.name, now) });
  }
  if (signed.ask && job && job.id === signed.ask.id) return apiError(409, "conflict", "That ask was sent already.", { command });
  const next = OneTap.newJob(row, now, target, signed.ask);
  await env.STATE.put(OneTap.JOB_KEY, JSON.stringify(next));
  console.log(`one-tap rollback: headscale ${next.from} -> ${next.to} queued (${next.id})`);
  return json(200, { job: OneTap.jobView(next, c.name, now) });
}

/* ------------------------------------------------- Smart One-tap (1.3) */

// Upkeep's One-tap (actions.js), for GET /api/v1/state: the Reboot and System
// updates rows' and Tailscale's row's `oneTap` (what one tap does, or why it
// can't now, the guard's words and the command, the free way), and
// `upkeep.oneTap`: the helper's id (the asks name it), the devices it trusts
// (by fingerprint), the devices waiting to be approved, why it leaves the
// actions alone here, and the action under way or finished in the last 6
// hours. No helper that reports: none.
// `dk` (1.3.17): the app knows Update Docker, so Docker's row gets its `oneTap`, or `byHand` (actions.js dockerUpkeep).
// `sf` (1.3.21): the app knows the server one-taps (srvfix): Caddy's and nginx's rows (`oneTap` or `byHand`,
// proxyUpkeep), Automatic updates', Services' and Disk's `oneTap`.
// A plain helper's machine (1.3.26): every word is about it, by its name (config.js boxConf).
// `nb` (1.3.27): the app knows Update NetBird (`app135`), so NetBird's row gets its `oneTap`, or `byHand` (netbirdUpkeep).
// `hp` (1.3.31): the app knows Update Headplane (`app136`), so Headplane's row gets its `oneTap`, or `byHand` (headplaneUpkeep).
// `rl` (1.3.7): the app knows Roll back the access rules (`rules137`), so the Access rules row gets its `oneTap` (rulesOneTap).
// `ctl` (1.3.8): the app knows server control (`ctl138`): Network speed's and Devices show offline's `oneTap` (tune), the
// Relay map row's (relay), and headscale's and Caddy's `restart` in the list (service).
async function oneTapState(env, core, box, job, state, vit, items, now = Date.now(), dk = false, sf = false, nb = false, hp = false, rl = false, lt = false, ctl = false) {
  const c = boxConf(cfg(env), box);
  const ot = c.kind === "demo" ? Actions.demoOneTap(c, now) : box && box.onetap;
  if (!box || (!ot && !(box.versions && box.versions.helper))) return null;
  const jv = OneTap.jobView(job, c.name, now);
  const m = vit && vit.model;
  const live = c.kind === "demo" ? demoState(state, now) : state;
  const guard = Actions.rebootGuard(live, box, c, now);
  // The hour's 10 asks, shown before the tap like the helper's own limits (1.3.7): one KV read, read alongside the
  // devices waiting to be approved; never on the demo.
  const [waiting, hourAsks] = c.kind === "demo" ? [[], null] : await Promise.all([Actions.loadTrustAsks(env, now), Actions.loadAsks(env)]);
  const args = { m, box, ot, view: jv, c, now, guard, freshMs: OneTap.HELPER_FRESH_MS, hour: Actions.hourRest(hourAsks, c, now), lt };
  const rows = ((vit && vit.rows) || []).map((r) => {
    if (r.id === "reboot" && m && m.reboot) return { ...r, oneTap: Actions.rebootOneTap(args) };
    if (r.id === "updates" && m && Number.isInteger(m.security) && m.security > 0) return { ...r, oneTap: Actions.securityOneTap(args) };
    if (r.id === "rules") { const tap = rl ? Actions.rulesOneTap(args) : null; return tap ? { ...r, oneTap: tap } : r; }
    if (ctl && (r.id === "speed" || r.id === "offline" || r.id === "relaymap" || r.id === "bootdns")) {
      const tap = r.id === "relaymap" ? Actions.relayOneTap(args) : r.id === "bootdns" ? Actions.bootDnsOneTap(args) : Actions.tuneOneTap(args, r.id);
      return tap ? { ...r, oneTap: tap } : r;
    }
    // Put back (1.3.8): each backup the Backups row lists gets its own.
    if (ctl && r.id === "backups" && Array.isArray(r.backups)) {
      return { ...r, backups: r.backups.map((b) => { const tap = Actions.restoreOneTap(args, b); return tap ? { ...b, oneTap: tap } : b; }) };
    }
    const fix = !sf ? null : r.id === "autoupdates" ? Actions.autoUpOneTap(args) : r.id === "services" ? Actions.restartOneTap(args)
      : r.id === "disk" ? Actions.cleanupOneTap(args)
      : r.id === "sshguard" ? Actions.guardOneTap(args) : r.id === "backup" ? Actions.backupOneTap(args) : null;
    return fix ? { ...r, oneTap: fix } : r;
  });
  const plainUpdate = (i) => i.update && VER.test(String(i.latest)) && VER.test(String(i.installed));
  const out = items.map((i) => (i.pkg === "tailscale" && plainUpdate(i) ? { ...i, oneTap: Actions.tailscaleOneTap({ ...args, row: i }) }
    : dk && i.pkg === "docker" && plainUpdate(i) ? { ...i, ...Actions.dockerUpkeep({ ...args, row: i }) }
    : sf && (i.pkg === "caddy" || i.pkg === "nginx") && plainUpdate(i) ? { ...i, ...Actions.proxyUpkeep({ ...args, row: i }) }
    : nb && i.pkg === "netbird" && plainUpdate(i) ? { ...i, ...Actions.netbirdUpkeep({ ...args, row: i }) }
    : hp && i.pkg === "headplane" && plainUpdate(i) ? { ...i, ...Actions.headplaneUpkeep({ ...args, row: i }) } : i))
    // 1.3.8 (10.2): Restart headscale or Caddy, where the helper says it can.
    .map((i) => { const t = ctl && (i.pkg === "headscale" || i.pkg === "caddy") ? Actions.serviceOneTap(args, i.pkg) : null; return t ? { ...i, restart: t } : i; });
  const keys = (ot && ot.keys) || [];
  const asks = waiting.filter((a) => !keys.some((k) => k.fp === a.fp));
  const shown = jv && Actions.isAction(jv) && (OneTap.underWay(jv) || now - (jv.ended || jv.at) < OneTap.JOB_SHOWN_MS) ? jv : null;
  return {
    rows, items: out,
    view: { helper: (ot && ot.hid) || null, keys, asks: asks.map((a) => ({ key: a.key, fp: a.fp, name: a.name, at: a.at, code: Actions.fpCode(a.fp),
        // 1.3.7: who asks, and the join it came with (join.js), so the phone that showed the code knows it.
        ...(a.who ? { who: a.who } : {}), ...(a.join ? { join: a.join } : {}) })),
      demo: c.kind === "demo", no: (ot && ot.no) || null, noWhy: ot && ot.no ? Actions.noWhy(ot.no, c.name) : null,
      // The helper takes Install and Roll back only signed, so this device needs One-tap for them too.
      ...(c.kind !== "demo" && ot && ot.sj ? { signs: true } : {}),
      ready: !Actions.commonWhy(box, ot, null, c, now, OneTap.HELPER_FRESH_MS), job: shown,
      // 1.3.8: the One-taps set for 3 AM, for an app that knows `tonight`: [{id, kind, to, at}] (ms), the server's offset `tz`.
      ...(lt && ot && ot.later ? { later: ot.later.map((e) => ({ id: e.id, kind: e.k, to: e.to, at: e.at * 1000 })), ...(Number.isInteger(ot.tz) ? { tz: ot.tz } : {}) } : {}) },
  };
}
const VER = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;

// Upkeep's server-control rows (1.3.8, control.js ctlRows) after the server's own, for an app that knows `ctl138` (`on`).
function withCtlRows(vit, on, c, box, now) {
  const rows = on && vit ? ctlRows(vit.model, now, boxConf(c, box), box) : [];
  return rows.length ? { ...vit, rows: [...(vit.rows || []), ...rows] } : vit;
}

// Upkeep's Access rules row (1.3.7, servertools.js rulesRow) after the server's own rows, for an app that knows `rules137`
// (`on`): where the helper reports headscale's access rules.
function withRulesRow(vit, on, c, box, now) {
  const r = on && vit ? rulesRow(vit.model, now, boxConf(c, box)) : null;
  return r ? { ...vit, rows: [...(vit.rows || []), r] } : vit;
}

// Upkeep's DNS at boot and Sign-in rows (1.3.8, hstools.js hsUpkeepRows) after those, for an app that knows `hs138`
// (`on`): where the helper reports them (the demo's made up). Seeing them is free; a45 and a46 are their alerts (Pro).
function withHsRows(vit, on, c, box, now) {
  const rows = on && vit ? hsUpkeepRows(vit.model, now, boxConf(c, box), c.kind === "demo") : [];
  return rows.length ? { ...vit, rows: [...(vit.rows || []), ...rows] } : vit;
}

// POST /api/v1/upkeep/action {kind, to, id, iat, exp, by, sig, name?}: one of
// Smart One-tap's asks, signed on the phone. The key only, one at a
// time, 10 asks an hour (refusals count). Checked here for what the watcher
// can see (the row still shows it, the reboot guard, the day's reboots, the
// signer is one the helper trusts), never for the signature: the helper
// checks that. One write for the count, one for the job. On the demo: a
// made-up run by the clock (one config write), nothing checked but shape.
async function upkeepAction({ env, core, body, request }) {
  if (!oneTapOn(env)) return oneTapOff(env);
  const shape = Actions.askShape(body);
  if (shape) return badRequest(shape);
  // Tonight at 3 AM (1.3.8): an ask with `run` (and Cancel) only from an app that knows it.
  const later = body.run === Actions.LATER_RUN;
  if ((later || body.kind === "cancel") && !appKnows(request, "tonight")) return badRequest("This app doesn't set One-taps for 3 AM.");
  const c0 = cfg(env), now = Date.now();
  let c = c0, host = c0.name;
  const asks = c.kind === "demo" ? null : await Actions.loadAsks(env);
  // `by` (1.3.7): when this key last asked, kept with the hour's count (One-tap devices' "Last asked").
  const count = asks ? Actions.askCount(asks, now, body.by) : null;
  if (count && count.over) {
    return apiError(429, "rate_limited", `That's ${Actions.ASKS_HOUR} asks this hour. Try again at ${clockText(now + count.retry, now, c)}.`, { retryAfter: Math.ceil(count.retry / 1000) });
  }
  // Counted before any refusal (a stuck button can't flood it).
  if (count) await env.STATE.put(Actions.ASKS_KEY, JSON.stringify(count.next));
  const times = Actions.askTimes(body, now);
  if (times) return apiError(409, "conflict", times);
  const loaded = core.loadState(env);
  const [state, sbox] = await Promise.all([loaded, core.storedNodes(env, null, { seen: loaded })]);
  // An ask for Docker comes only from an app that knows it (1.3.17); the server one-taps from one that knows srvfix (1.3.21).
  const dk = body.kind === "docker";
  const sf = Actions.SRVFIX_KINDS.includes(body.kind);
  // Update NetBird (1.3.27) from an app that knows it (app135); Update Headplane (1.3.31) from one that knows app136.
  const nb = Actions.NB_KINDS.includes(body.kind);
  const hp = Actions.HP_KINDS.includes(body.kind);
  // Roll back the access rules (1.3.7) from an app that knows rules137.
  const rl = Actions.RULES_KINDS.includes(body.kind);
  // Server control (1.3.8) from an app that knows ctl138.
  const ctl = Actions.CTL_KINDS.includes(body.kind);
  if (ctl && !appKnows(request, "ctl138")) return badRequest("This app doesn't know that One-tap.");
  const box = Actions.demoOneTapBox(sbox, c, now, dk, sf, hp, rl, ctl);
  const ltOn = later || body.kind === "cancel";
  // A plain helper's machine (1.3.26): the words name it.
  c = boxConf(c0, box); host = c.name;
  const job = await helperJob(env, box, now);
  const view = OneTap.jobView(job, host, now);
  // The DNS at boot row (1.3.8) for the boot trap's fix, as the app that asks saw it.
  const vit = withCtlRows(withHsRows(withRulesRow(core.vitalsView(env, box, now), rl, c0, box, now), body.kind === "bootdns" && (c0.kind === "headscale" || c0.kind === "demo"), c0, box, now), ctl, c0, box, now);
  const dview = c.kind === "demo" ? demoState(state, now) : state;
  const uview = c.kind === "demo" ? { ...dview, versions: { ...(dview.versions || {}), tailscale: Actions.DEMO_TS.latest, ...(dk ? { docker: Actions.DEMO_DK.latest } : {}),
    ...(sf ? { caddy: Actions.DEMO_CD.latest, nginx: Actions.DEMO_NG.latest } : {}), ...(hp ? { headplane: Actions.DEMO_HP.latest } : {}) } } : dview;
  const st = await oneTapState(env, core, box, job, state, vit, core.upkeepItems(env, uview, box, job), now, dk, sf, nb, hp, rl, ltOn, ctl);
  if (!st) return apiError(409, "conflict", `The helper on ${host} hasn't reported yet, so it wouldn't see the ask. Nothing was changed; on ${host}, sudo pingaling-helper status says why.`);
  if (OneTap.underWay(view)) return apiError(409, "conflict", Actions.oneAtATimeWords(view, host));
  const ot = c.kind === "demo" ? Actions.demoOneTap(c, now) : box.onetap;
  const why = Actions.commonWhy(box, ot, null, c, now, OneTap.HELPER_FRESH_MS, body.kind);
  if (why) return apiError(409, "conflict", why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.commandOf(body.kind, body.to) });
  if (c.kind !== "demo" && !ot.keys.some((k) => k.fp === body.by)) {
    return apiError(409, "untrusted", `This device isn't trusted on ${host} yet. Set up One-tap in Upkeep first.`);
  }
  if (later) {
    if (c.kind !== "demo" && !ot.lt) {
      return apiError(409, "conflict", `The helper on ${host} can't set a One-tap for 3 AM until it updates itself, so nothing was changed. It does that within a day.`);
    }
    const set = (ot.later || []).find((e) => e.k === body.kind && (body.kind !== "image" || e.to === body.to));
    if (set) return apiError(409, "conflict", `That's set for 3 AM on ${host} already. Cancel it first to change it.`);
    if ((ot.later || []).length >= Actions.LATER_MAX) return apiError(409, "conflict", `${Actions.LATER_MAX} One-taps are set for 3 AM on ${host} already. Cancel one first.`);
  }
  let row = null, wakeName = "";
  if (body.kind === "reboot") {
    row = st.rows.find((r) => r.id === "reboot");
    if (!row || !row.oneTap) return apiError(409, "conflict", `Nothing is waiting for a reboot on ${host} now.`);
    // One set for 3 AM (1.3.8) is looked at again then, as it comes due (index.js laterDrops), and a rest only says not now.
    if (row.oneTap.guard && !later) return apiError(409, "guard", row.oneTap.guard);
    if (row.oneTap.why && !(later && row.oneTap.after)) return apiError(409, "conflict", row.oneTap.why);
    const day = ((asks && asks.reboots) || []).filter((t) => now - t < 864e5);
    if (day.length >= Actions.REBOOTS_DAY) {
      // When the oldest of the day's last 3 is a day old (1.3.22: the time, not "tomorrow").
      const k = [...day].sort((a, b) => a - b)[day.length - Actions.REBOOTS_DAY];
      return apiError(409, "conflict", `${host} was rebooted from pingaling ${Actions.REBOOTS_DAY} times in the last day, so it wasn't rebooted. Try again at ${clockText(k + 864e5, now, c)}.`);
    }
  } else if (body.kind === "security") {
    row = st.rows.find((r) => r.id === "updates");
    if (!row || !row.oneTap) return apiError(409, "conflict", `No security fixes wait on ${host} now.`);
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `${host} has ${row.oneTap.to} security fixes waiting now, not ${body.to}. Have a look, then install.`);
    // Its rest (1.3.22): the helper's once an hour, said before the tap rather than after it (not for 3 AM, 1.3.8).
    if (row.oneTap.why && !(later && row.oneTap.after)) return apiError(409, "conflict", row.oneTap.why);
  } else if (body.kind === "tailscale") {
    row = st.items.find((i) => i.pkg === "tailscale");
    if (!row || !row.oneTap) return apiError(409, "conflict", `Tailscale on ${host} has no update waiting.`);
    if (row.oneTap.why) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.COMMANDS.tailscale });
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `Tailscale ${row.oneTap.to} is the newest now. Have a look at it, then update.`);
  } else if (body.kind === "docker") {
    row = st.items.find((i) => i.pkg === "docker");
    if (!row || !(row.oneTap || row.byHand)) return apiError(409, "conflict", `Docker on ${host} has no update waiting.`);
    if (!row.oneTap) return apiError(409, "conflict", row.byHand);
    if (row.oneTap.why && !(later && row.oneTap.after)) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.COMMANDS.docker });
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `Docker ${row.oneTap.to} is the newest now. Have a look at it, then update.`);
  } else if (body.kind === "caddy" || body.kind === "nginx") {
    const Name = body.kind === "caddy" ? "Caddy" : "nginx";
    row = st.items.find((i) => i.pkg === body.kind);
    if (!row || !(row.oneTap || row.byHand)) return apiError(409, "conflict", `${Name} on ${host} has no update waiting.`);
    if (!row.oneTap) return apiError(409, "conflict", row.byHand);
    if (row.oneTap.why) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.COMMANDS[body.kind] });
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `${Name} ${row.oneTap.to} is the newest now. Have a look at it, then update.`);
  } else if (body.kind === "netbird") {
    row = st.items.find((i) => i.pkg === "netbird");
    if (!row || !(row.oneTap || row.byHand)) return apiError(409, "conflict", `NetBird on ${host} has no update waiting.`);
    if (!row.oneTap) return apiError(409, "conflict", row.byHand);
    if (row.oneTap.why) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.COMMANDS.netbird });
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `NetBird ${row.oneTap.to} is the newest now. Have a look at it, then update.`);
  } else if (body.kind === "headplane") {
    row = st.items.find((i) => i.pkg === "headplane");
    if (!row || !(row.oneTap || row.byHand)) return apiError(409, "conflict", `Headplane on ${host} has no update waiting.`);
    if (!row.oneTap) return apiError(409, "conflict", row.byHand);
    if (row.oneTap.why) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command: Actions.COMMANDS.headplane });
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `Headplane ${row.oneTap.to} is the newest now. Have a look at it, then update.`);
  } else if (["autoupdates", "restart", "cleanup", "guard", "backup"].includes(body.kind)) {
    const id = { autoupdates: "autoupdates", restart: "services", cleanup: "disk", guard: "sshguard", backup: "backup" }[body.kind];
    row = st.rows.find((r) => r.id === id);
    // Why there's nothing to tap, and the next step (1.3.22): an older helper or a system without apt says so.
    const md = (vit && vit.model) || {};
    const old = row && !Actions.srvfixHelper(box, c)
      ? `The helper on ${host} is older than ${Actions.SRVFIX_MIN}, which this One-tap needs, so nothing was changed. It updates itself soon; until then, run the command in Upkeep there.` : "";
    const noApt = (what) => (row && c.kind !== "demo" && !(ot && ot.pm === "apt")
      ? `One-tap ${what} with apt only, and ${host} doesn't use apt, so nothing was changed. Run the command in Upkeep there.` : "");
    const none = { autoupdates: row && row.value === "on" ? `Automatic updates are on for ${host} already.`
        : old || noApt("switches on unattended-upgrades") || `One-tap can't switch automatic updates on for ${host}. Run the command in Upkeep there.`,
      restart: !row ? `Nothing has failed on ${host} now.` : old || `${body.to} isn't down on ${host} now, so nothing was restarted.`,
      cleanup: !row ? `${host}'s disk isn't filling up now.` : old || noApt("frees up space") || `One-tap can't free up space on ${host} now. Run the command in Upkeep there.`,
      guard: md.sshd && md.sshd.guard ? `The brute-force guard is on for ${host} already.`
        : md.sshd && md.sshd.pw === false ? `SSH on ${host} takes keys only, so it doesn't need the guard.`
        : old || noApt("turns on fail2ban") || `One-tap can't turn on the brute-force guard on ${host}. Run the command in Upkeep there.`,
      backup: !row ? `${host} has no nightly backup to run.` : old
        || (md.backupIs === "skipped" && c.nbServer ? `NetBird on ${host} keeps its store in ${md.backup && md.backup.skipped === "mysql" ? "MySQL" : "PostgreSQL"}, which pingaling doesn't back up. Back it up with your own tools.`
          : md.backupIs === "skipped" ? `headscale on ${host} keeps its data in PostgreSQL, which pingaling doesn't back up. Back it up with your own tools.`
          : c.nbServer && !Actions.atLeastVersion(box.versions && box.versions.helper, Actions.NETBIRD_MIN)
            ? `The helper on ${host} is older than ${Actions.NETBIRD_MIN}, which backs up NetBird, so nothing was changed. It updates itself soon; until then, run the command in Upkeep there.`
          : `One-tap can't back up ${host}. Run the command in Upkeep there.`) }[body.kind];
    if (!row || !row.oneTap) return apiError(409, "conflict", none);
    // A restart may name any service that's down now, not only the one the row offered first (one
    // that failed a moment after the app read the row isn't "not down"). The helper checks its own list again.
    const down = body.kind === "restart" ? ((vit && vit.model && vit.model.down) || []).filter((u) => Actions.UNIT_RE.test(u)) : [row.oneTap.to];
    if (!down.includes(body.to)) return apiError(409, "conflict", `${body.to} isn't down on ${host} now, so nothing was restarted.`);
    // Another service than the row's first: its own rest (1.3.22), not the first one's.
    const tap = body.kind === "restart" && body.to !== row.oneTap.to
      ? Actions.restartOneTap({ m: vit && vit.model, box, ot, view, c, now, freshMs: OneTap.HELPER_FRESH_MS, unit: body.to }) || row.oneTap : row.oneTap;
    if (tap.why) return apiError(409, "conflict", tap.why.replace(/ Run this on [^:]+:$/, ""), { command: tap.command });
  } else if (body.kind === "rules") {
    // Roll back the access rules (1.3.7): to the copy the row showed, while today's still differ from it.
    row = st.rows.find((r) => r.id === "rules");
    const p = vit && vit.model && vit.model.pol;
    const command = Actions.COMMANDS.rules;
    if (!row || !p) return apiError(409, "conflict", `The helper on ${host} doesn't report headscale's access rules, so nothing was changed.`);
    if (!p.bk) return apiError(409, "conflict", `There's no copy of the access rules from a nightly backup on ${host} yet, so nothing was changed.`);
    if (p.bk.d === (p.d || "")) return apiError(409, "conflict", `The access rules on ${host} are already the same as the nightly copy from before the change, so nothing was changed.`);
    if (!row.oneTap) {
      return apiError(409, "conflict", `The helper on ${host} can't roll back the access rules in one tap until it updates, so nothing was changed. Run the command on ${host} instead.`, { command });
    }
    if (row.oneTap.to !== body.to) return apiError(409, "conflict", `The nightly copy on ${host} isn't the one you saw (a newer backup ran since), so nothing was changed. Look again in Upkeep.`);
    if (row.oneTap.why) return apiError(409, "conflict", row.oneTap.why.replace(/ Run this on [^:]+:$/, ""), { command });
  } else if (body.kind === "container") {
    const d = c.kind === "demo" ? Actions.demoSrvfixDocker(box.docker, c, now) : box.docker;
    const ct = d && d.cs && Object.prototype.hasOwnProperty.call(d.cs, body.to) ? d.cs[body.to] : null;
    const tap = ct && Actions.containerOneTap({ name: body.to, state: ct.s, box, ot, view, c, now, freshMs: OneTap.HELPER_FRESH_MS });
    if (!tap) return apiError(409, "conflict", `${body.to} isn't stopped or unhealthy on ${host} now.`);
    if (tap.why) return apiError(409, "conflict", tap.why.replace(/ Run this on [^:]+:$/, ""), { command: tap.command });
  } else if (body.kind === "image") {
    // Update image (1.3.7): a container Docker Compose started there, from a helper that takes it, never one
    // stopped on purpose; the helper checks its compose labels again before it pulls.
    const d = c.kind === "demo" ? Actions.demoSrvfixDocker(box.docker, c, now) : box.docker;
    const ct = d && d.cs && Object.prototype.hasOwnProperty.call(d.cs, body.to) ? d.cs[body.to] : null;
    if (!ct) return apiError(409, "conflict", `${body.to} isn't in ${host}'s containers now, so nothing was changed.`);
    if (d.im !== true) return apiError(409, "conflict", `The helper on ${host} can't update an image in one tap until it updates, so nothing was changed.`);
    const image = { c: "compose", self: "self", own: "own" }[ct.im] || "run";
    if (image === "self") return apiError(409, "conflict", `${body.to} is part of pingaling's own watcher, so pingaling leaves its image alone. Nothing was changed.`);
    if (image === "own") return apiError(409, "conflict", `${body.to} runs headscale, Headplane or NetBird, which have their own updates, so pingaling leaves its image alone. Nothing was changed.`);
    if (image === "run") return apiError(409, "conflict", `${body.to} wasn't started with Docker Compose, so the helper can't update its image. Nothing was changed.`);
    if (ct.s === "off") return apiError(409, "conflict", `${body.to} is stopped on purpose on ${host}, and updating its image would start it, so nothing was changed.`);
    const tap = Actions.imageOneTap({ name: body.to, state: ct.s, image, box, ot, view, c, now, freshMs: OneTap.HELPER_FRESH_MS });
    if (!tap) return apiError(409, "conflict", `One-tap can't update the image for ${body.to} on ${host}, so nothing was changed.`);
    if (tap.why && !(later && tap.after)) return apiError(409, "conflict", tap.why.replace(/ Run this on [^:]+:$/, ""), { command: tap.command });
  } else if (body.kind === "wake") {
    // Wake (1.3.7): an offline device the helper said it can wake (its `wk`), never a phone, tablet or TV.
    const hit = Object.values((box && box.nodes) || {}).find((n) => n && n.wk === body.to);
    if (!hit) return apiError(409, "conflict", `The helper on ${host} doesn't see that device on its own network now, so nothing was sent.`);
    const name = String(hit.name || "That device").slice(0, 63);
    if (hit.online) return apiError(409, "conflict", `${name} is online already, so nothing was sent.`);
    const tap = Actions.wakeOneTap({ node: hit, box, ot, view, c, now, freshMs: OneTap.HELPER_FRESH_MS });
    if (!tap) return apiError(409, "conflict", `Wake-on-LAN can't wake ${name}, so nothing was sent.`);
    if (tap.why) return apiError(409, "conflict", tap.why.replace(/ Run this on [^:]+:$/, ""), { command: tap.command });
    wakeName = name;
  } else if (ctl) {
    // Server control (1.3.8): the One-tap the app showed, while it still shows the same.
    let tap = null, none = "";
    if (body.kind === "tune") {
      row = st.rows.find((r) => r.id === (body.to === "offline" ? "offline" : "speed"));
      tap = row && row.oneTap;
      none = body.to === "offline" ? `Devices show offline on ${host} as soon as pingaling can make them, or the helper can't change it here. Nothing was changed.`
        : `${host} is already tuned, or the helper can't change its network settings. Nothing was changed.`;
    } else if (body.kind === "service") {
      row = st.items.find((i) => i.pkg === body.to);
      tap = row && row.restart;
      none = `The helper on ${host} can't restart ${body.to === "caddy" ? "Caddy" : "headscale"} there, so nothing was restarted.`;
    } else if (body.kind === "exit") {
      const id = Object.entries((box && box.onetap && box.onetap.sc && box.onetap.sc.xr) || {}).find(([, n]) => n === body.to);
      tap = id ? Actions.exitOneTap({ box, ot, view, c, now, freshMs: OneTap.HELPER_FRESH_MS }, id[0]) : null;
      none = `${body.to} isn't an exit node's container the helper found on ${host} now, so nothing was restarted.`;
    } else if (body.kind === "bootdns") {
      row = st.rows.find((r) => r.id === "bootdns");
      tap = row && row.oneTap;
      none = `Tailscale on ${host} doesn't take your tailnet's DNS now, or the helper can't change it there, so nothing was changed.`;
    } else if (body.kind === "restore") {
      // Put back: a backup the row lists now, by its name.
      row = st.rows.find((r) => r.id === "backups");
      const b = row && (row.backups || []).find((x) => x.name === body.to);
      tap = b && b.oneTap;
      none = `That backup isn't kept on ${host} any more, or the helper can't put one back there, so nothing was changed.`;
    } else {
      row = st.rows.find((r) => r.id === "relaymap");
      tap = row && row.oneTap;
      none = `There's no relay setting to change on ${host} now, so nothing was changed.`;
    }
    if (!tap) return apiError(409, "conflict", none);
    if (tap.to !== body.to) return apiError(409, "conflict", `That isn't the change pingaling offers on ${host} now. Look again in Upkeep.`);
    if (tap.why) return apiError(409, "conflict", tap.why.replace(/ Run this on [^:]+:$/, ""), { command: tap.command });
  } else if (body.kind === "cancel") {
    // 1.3.8: one the helper lists as set for 3 AM now.
    if (!(ot.later || []).some((e) => e.id === body.to)) return apiError(409, "conflict", `Nothing with that id is set for 3 AM on ${host} now, so nothing was changed.`);
  } else if (body.kind === "trust") {
    const fp = await Actions.keyFp(body.to);
    if (c.kind !== "demo" && ot.keys.some((k) => k.fp === fp)) return apiError(409, "conflict", `${host} trusts that ${body.name} already.`);
  }
  // One-tap devices' Remove (1.3.7): one the helper trusts now, never its last one, and only from a helper
  // that takes the ask (`rm`); an older one gets the command. The job's name is the helper's own for that key.
  let named = body.name;
  if (body.kind === "untrust") {
    const list = c.kind === "demo" ? Actions.demoKeys(c, now, demoJoined()) : ot.keys;
    const k = list.find((x) => x.fp === body.to);
    const command = Actions.commandOf("untrust", body.to);
    if (!k) return apiError(409, "conflict", `${host} doesn't trust that device now, so nothing was changed.`);
    if (c.kind !== "demo" && !ot.rm) {
      return apiError(409, "conflict", `The helper on ${host} can't remove a device in one tap until it updates, so nothing was changed. Run the command on ${host} instead.`, { command });
    }
    if (list.length <= 1) return apiError(409, "conflict", `That's the only device ${host} takes One-tap asks from, so it stays. To turn One-tap off, run the command on ${host}.`, { command });
    named = k.name;
  }
  const withName = body.kind === "trust" || body.kind === "untrust" ? { name: named } : body.kind === "wake" ? { name: wakeName } : {};
  const run = later ? { run: Actions.LATER_RUN } : {};
  if (c.kind === "demo") {
    await updateConfig(env, { demoAction: { at: now, kind: body.kind, to: body.to, ...withName, ...run } });
    return json(200, { job: OneTap.jobView(Actions.demoActionJob({ ...c, demoAction: { at: now, kind: body.kind, to: body.to, ...withName, ...run } }, now), host, now) });
  }
  const next = { id: body.id, kind: body.kind, to: body.to, ...withName,
    ...(["tailscale", "docker", "caddy", "nginx", "netbird", "headplane"].includes(body.kind) && row ? { from: row.installed } : {}),
    // Headplane started by docker run (1.3.8): its job says so, for the app's own words.
    ...(body.kind === "headplane" && row && row.oneTap && row.oneTap.how === "docker" ? { how: "docker" } : {}),
    // Back up now of NetBird's server on a plain helper's machine (1.3.27): its job's words say NetBird's.
    ...(body.kind === "backup" && c.nbServer ? { of: "netbird" } : {}),
    iat: body.iat, exp: body.exp, by: body.by, sig: body.sig, helper: ot.hid, at: now, state: "queued", n: 0, ...run };
  if (job && job.id === next.id) return apiError(409, "conflict", "That ask was sent already.");
  const writes = [env.STATE.put(OneTap.JOB_KEY, JSON.stringify(next))];
  // A reboot counts toward the day's; one set for 3 AM is noted as this watcher's (only such a job is
  // taken up again from the helper's word, onetap.js advanceJob). One write for both.
  let asksDoc = body.kind === "reboot" ? { ...count.next, reboots: [...count.next.reboots, now] } : null;
  if (later) asksDoc = Actions.withLater(asksDoc || count.next, next, now);
  if (asksDoc) writes.push(env.STATE.put(Actions.ASKS_KEY, JSON.stringify(asksDoc)));
  await Promise.all(writes);
  console.log(`one-tap ${body.kind}: queued (${next.id})`);
  return json(200, { job: OneTap.jobView(next, host, now) });
}

// The demo's joining phone (join.js DEMO_JOIN) as One-tap devices lists it once a made-up approval trusts it.
const demoJoined = () => ({ key: Join.DEMO_JOIN.key, fp: Join.DEMO_JOIN.fp, who: Join.DEMO_JOIN.device.name });

// GET /api/v1/upkeep/keys (1.3.7): One-tap devices. The devices the helper takes One-tap asks from (its
// report's list: fingerprint and kind), each with who it belongs to when a paired device registered that fingerprint
// (`who`, as it goes by: its name, else its tailnet user; `you` for the asking device's own), and when it last asked
// (`used`, the watcher's note from its asks). `rm`: Remove works in one tap (a signed `untrust` ask); else `command`
// is the way. The key; reads only. On the demo: made-up devices (actions.js DEMO_KEYS) and the demo's own made-up runs.
async function upkeepKeys({ env, core, who }) {
  if (!oneTapOn(env)) return apiError(501, "unsupported", "One-tap is for headscale with the server helper.");
  const c0 = cfg(env), now = Date.now(), demo = c0.kind === "demo";
  const [sbox, doc, asks] = await Promise.all([core.storedNodes(env, null, {}), loadAppDevices(env), demo ? null : Actions.loadAsks(env)]);
  const box = demo ? Actions.demoOneTapBox(sbox, c0, now) : sbox;
  const c = boxConf(c0, box), host = c.name;
  const ot = demo ? Actions.DEMO_ONETAP : box && box.onetap;
  if (!ot) return apiError(409, "conflict", `The helper on ${host} hasn't reported yet. On ${host}, sudo pingaling-helper status says why.`);
  const nodes = box && box.nodes;
  const mine = who.device && doc.devices[who.device] ? doc.devices[who.device] : null;
  const claim = (fp) => {
    const hit = Object.entries(doc.devices).find(([, d]) => d && d.onetap === fp);
    return hit ? hit[1] : null;
  };
  const owner = (fp) => { const d = claim(fp); return d ? personName(d, nodes) : null; };
  // The name the device goes by on the network ("alex-iphone"), from its paired app's node, so several iPhones on one
  // network can be told apart (iOS gives an app only "iPhone" for its own name).
  const devName = (fp) => {
    const d = claim(fp), n = d && d.node && nodes ? nodes[d.node] : null;
    const name = n && typeof n.name === "string" ? n.name.trim().slice(0, 64) : "";
    return name || null;
  };
  const used = asks && asks.used && typeof asks.used === "object" ? asks.used : {};
  let keys = (demo ? Actions.demoKeys(c0, now, demoJoined()) : ot.keys).map((k) => {
    const w = owner(k.fp) || k.who || null;
    const at = Number.isFinite(used[k.fp]) ? used[k.fp] : Number.isFinite(k.used) ? k.used : null;
    const dn = devName(k.fp);
    return { fp: k.fp, name: k.name, code: Actions.fpCode(k.fp), ...(w ? { who: w } : {}), ...(dn ? { device: dn } : {}), ...(mine && mine.onetap === k.fp ? { you: true } : {}), ...(at ? { used: at } : {}) };
  });
  // The demo trusts any device that asks (App Review): the asking one heads its list once it has a key.
  if (demo && mine && mine.onetap && !keys.some((k) => k.fp === mine.onetap)) {
    const w = personName(mine, nodes);
    keys = [{ fp: mine.onetap, name: String(mine.label || "iPhone").replace(/ \d+$/, ""), code: Actions.fpCode(mine.onetap), ...(w ? { who: w } : {}), you: true, used: now - 60e3 }, ...keys];
  }
  return json(200, { host, helper: ot.hid || null, rm: demo || ot.rm === true, max: 5, keys, command: "sudo pingaling-helper keys" });
}

// POST /api/v1/upkeep/trust-ask {key, name}: this device's public key, left
// for a device the helper already trusts to approve (Approve another device).
// The key only; at most 3 waiting, an hour each; counts as an ask. The key is
// public; it's trusted only once a trusted device signs a `trust` ask for it.
async function upkeepTrustAsk({ env, ctx, core, who, body }) {
  if (!oneTapOn(env) || cfg(env).kind === "demo") return apiError(501, "unsupported", "One-tap is for headscale with the server helper.");
  if (!body || !Actions.keyOk(body.key) || !Actions.nameOk(body.name)) return badRequest("key is this device's public key (p256:…), name its kind (iPhone, iPad, Mac).");
  const c = cfg(env), now = Date.now();
  const count = Actions.askCount(await Actions.loadAsks(env), now);
  if (count.over) return apiError(429, "rate_limited", `That's ${Actions.ASKS_HOUR} asks this hour. Try again at ${clockText(now + count.retry, now, c)}.`, { retryAfter: Math.ceil(count.retry / 1000) });
  await env.STATE.put(Actions.ASKS_KEY, JSON.stringify(count.next));
  if (body.join !== undefined && !Join.tokenOk(body.join)) return badRequest("join is the code's 22 characters.");
  const box = await core.storedNodes(env, null, {});
  const fp = await Actions.keyFp(body.key);
  if (box && box.onetap && box.onetap.keys.some((k) => k.fp === fp)) return json(200, { ok: true, trusted: true, fp, code: Actions.fpCode(fp) });
  // 1.3.7: who asks, as the asking device goes by (its name, else its tailnet user), for the approve card
  // ("Sam's iPhone") and the push. Read only: its fingerprint reaches its record with its registration (`onetap`).
  const doc = who.device ? await loadAppDevices(env) : null;
  const asker = doc && doc.devices[who.device] ? personName(doc.devices[who.device], box && box.nodes) : null;
  // 1.3.7 (join.js): asked right after a join, with the code this device used: the phone that showed it shows the ask.
  let joined = null;
  if (body.join !== undefined && who.device) {
    const jid = await Join.joinId(body.join);
    const rec = await Join.loadJoin(env, jid);
    if (rec && rec.used && rec.used.dev === who.device && Join.live(rec, now)) joined = { jid, rec };
  }
  const waiting = await Actions.loadTrustAsks(env, now);
  const list = waiting.filter((a) => a.fp !== fp);
  const ask = { key: body.key, fp, name: body.name, at: now, ...(asker ? { who: asker } : {}), ...(joined ? { join: joined.jid } : {}) };
  const next = [...list, ask].slice(-Actions.TRUST_ASKS_MAX);
  // Gone with the last ask's hour (1.3.16): each is read only within its hour anyway (loadTrustAsks).
  await env.STATE.put(Actions.TRUST_KEY, JSON.stringify(next), { expirationTtl: Math.ceil(Actions.TRUST_ASK_MS / 1000) });
  if (joined) await Join.saveJoin(env, joined.jid, { ...joined.rec, ask: { key: body.key, fp, name: body.name, ...(asker ? { who: asker } : {}), at: now } }, now);
  // The devices are told (alerts.js "onetap.ask"): one push per ask, so the same device asking
  // again while its ask still waits sends nothing new. To every app that knows One-tap (the asking one too).
  if (waiting.length === list.length) {
    const named = boxConf(c, box).name;
    const data = { type: "onetap.ask", device: body.name, fp, ...(asker ? { who: asker } : {}), ...(named !== c.name ? { box: named } : {}) };
    const sent = sendToApp(env, ctx, buildEvent(null, data, now), { to: "all", rebuild: (cc) => buildEvent(null, data, now, cc) })
      .then((r) => { if (!r.ok && r.detail !== "not_registered") console.log(`one-tap ask push: ${r.detail}`); });
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(sent); else await sent;
  }
  return json(200, { ok: true, trusted: false, fp, code: Actions.fpCode(fp), until: now + Actions.TRUST_ASK_MS, ...(joined ? { join: true } : {}) });
}

// DELETE /api/v1/upkeep/job: Cancel, only while a One-tap action waits and the
// helper hasn't been handed it yet (once it has, stopping it halfway would be
// worse than letting it finish). The key only; one write.
async function upkeepCancel({ env, core }) {
  if (!oneTapOn(env)) return oneTapOff(env);
  const now = Date.now();
  // A plain helper's machine (1.3.26): named in the words (one read of the node map, there only).
  const c = plainKind(cfg(env).kind) ? boxConf(cfg(env), await core.storedNodes(env, null, {})) : cfg(env);
  if (c.kind === "demo") {
    const a = Actions.demoActionJob(c, now);
    if (!a || a.state !== "queued") return apiError(409, "conflict", `The helper on ${c.name} has it already, so it can't be stopped now.`);
    await updateConfig(env, { demoAction: null });
    return json(200, { ok: true, job: null });
  }
  const job = await OneTap.loadJob(env);
  const view = OneTap.jobView(job, c.name, now);
  if (!job || !Actions.isAction(job) || !view || view.state !== "queued") return apiError(409, "conflict", "There's nothing waiting to cancel.");
  if (job.handed) return apiError(409, "conflict", `The helper on ${c.name} has it already, so it can't be stopped now. Upkeep shows how it goes.`);
  const next = { ...job, state: "failed", step: "start", detail: "Canceled before the helper picked it up. Nothing was changed.", ended: now, cancelled: true, n: (job.n || 0) + 1 };
  const writes = [env.STATE.put(OneTap.JOB_KEY, JSON.stringify(next))];
  // One set for 3 AM leaves the watcher's notes too, so it can't be taken up later.
  if (job.run === Actions.LATER_RUN) {
    const asks = await Actions.loadAsks(env);
    if (Actions.latersOf(asks, now).some((e) => e.id === job.id)) writes.push(env.STATE.put(Actions.ASKS_KEY, JSON.stringify(Actions.withoutLater(asks, job.id, now))));
  }
  await Promise.all(writes);
  return json(200, { ok: true, job: OneTap.jobView(next, c.name, now) });
}

// GET /api/v1/upkeep/job: the job under way or finished in the last 6 hours
// (what the app's install steps draw), else null. Never writes.
async function upkeepJob({ env, core }) {
  if (!oneTapOn(env)) return json(200, { job: null });
  const now = Date.now();
  const box = await core.storedNodes(env, null, {});
  const c = boxConf(cfg(env), box);
  const view = OneTap.jobView(await helperJob(env, box, now), c.name, now);
  const shown = view && (OneTap.underWay(view) || now - (view.ended || view.at) < OneTap.JOB_SHOWN_MS) ? view : null;
  return json(200, { job: shown });
}

// The demo's install card: its made-up job moves by the clock, so
// no helper's word comes to push on. Once the card's token is here, the demo
// pushes each step to it as the clock reaches it, for up to DEMO_CARD_MS
// (Cloudflare keeps a request's waitUntil 30 s): the made-up install ends at
// 26 s and its rollback at 22, so a reviewer can lock the phone and watch it
// finish. One push per step, 4 in all.
export const DEMO_CARD_MS = 28e3;
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
let demoSleep = realSleep;
// Tests: a sleep that moves the clock instead.
export function useDemoSleep(fn) { demoSleep = typeof fn === "function" ? fn : realSleep; }
async function demoCards(env, ctx, core, device, jobId) {
  const c = cfg(env), until = Date.now() + DEMO_CARD_MS;
  const box = await core.storedNodes(env, null, {});
  const devices = Object.keys((box && box.nodes) || {}).length || 19;
  // The card starts as the Install answer said: queued.
  let last = "";
  for (;;) {
    const now = Date.now();
    const job = OneTap.demoJob(c, now, devices);
    if (!job || job.id !== jobId) return;
    const view = OneTap.jobView(job, c.name, now);
    const key = jobCardKey(view);
    if (key && key !== last) { await jobCards(env, view, { to: device, ctx }); last = key; }
    if (!OneTap.underWay(view) || now >= until) return;
    await demoSleep(500);
  }
}

/* ------------------------------------------------------ the demo outage */

// POST /api/v1/demo/outage: App Review's "Demo: start
// an outage" (the page's ⋯ menu item, with its cookie, or the key), on a
// demo watcher only (404 elsewhere). The made-up server stops answering for
// 60 seconds (demoDownNow), and one check runs now through the normal
// pipeline: Server down and the outage card go through the real relay to
// the paired devices with Alerts; on the demo Worker's every-minute cron
// the first minute after the 60 seconds says Back online and ends the card
// (`backAfter`, demoBackAt). Once in 10 minutes; one config write.
async function demoOutage({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const doc = await storedConfig(env);
  const last = Math.max(Number(doc.demoOutage && doc.demoOutage.at) || 0, cfg(env).demoOutage || 0);
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One demo outage every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoOutage: { at: now } });
  try {
    await core.runUptime(env);
  } catch (err) {
    // The next scheduled check sends it instead.
    console.error(`demo outage: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, startedAt: now, backAfter: demoBackAt(now) });
}

/* ------------------------------------------------------ check-in links */

// Check-in links (checkins.js). The link is the watcher's own address and
// /c/<secret>; the secret is in POST's answer once and never again (the app
// keeps it), the watcher only its digest. Public watchers only.
const checkinsDoc = async (env, core, url) => {
  const now = Date.now();
  const { links, beats } = await core.linksAndBeats(env, now);
  const p = env.PLATFORM;
  // curl wants the Docker watcher's pin as plain base64 (it's kept as base64url).
  const pin = p && p.kind === "docker" && typeof p.pin === "string" ? `${p.pin.replace(/-/g, "+").replace(/_/g, "/")}=` : null;
  return {
    checkins: links.map((l, i) => linkView(l, beats[i], now, conf())),
    max: MAX_CHECKINS,
    base: `${url.origin}/c/`,
    examples: examples(pin),
    // The Docker watcher answers on the tailnet only, so its links work only from there.
    ...(p && p.kind === "docker" ? { tailnetOnly: true } : {}),
  };
};
const checkinsOff = (env) => !isPublic(env);

async function getCheckins({ env, core, url }) {
  if (checkinsOff(env)) return notFound();
  return json(200, await checkinsDoc(env, core, url));
}

async function postCheckin({ env, core, url, body }) {
  if (checkinsOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's check-ins are made up. Use \"Demo: miss a check-in\" to see one alert.");
  const name = cleanName(body.name);
  if (!name) return badRequest("name is the check-in's name, 1 to 40 characters.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.checkins) ? doc.checkins : [];
  if (list.length >= MAX_CHECKINS) return apiError(409, "limit", `A watcher has at most ${MAX_CHECKINS} check-ins. Revoke one to add another.`);
  const secret = newSecret();
  const link = { id: newId(), name, d: await digestOf(secret), made: Date.now(), ...(EVERY[body.every] ? { every: body.every } : {}) };
  await updateConfig(env, { checkins: [...list, link] });
  const out = await checkinsDoc(env, core, url);
  return json(201, { ...out, checkin: out.checkins.find((c) => c.id === link.id), url: `${url.origin}/c/${secret}` });
}

// {name} and/or {every: "learn", "hourly", "daily" or "weekly"}.
async function patchCheckin({ env, core, url, body, args: [id] }) {
  if (checkinsOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's check-ins are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.checkins) ? doc.checkins : [];
  const i = ID_RE.test(id) ? list.findIndex((l) => l && l.id === id) : -1;
  if (i < 0) return notFound();
  const next = { ...list[i] };
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return badRequest("name is the check-in's name, 1 to 40 characters.");
    next.name = name;
  }
  if (body.every !== undefined) {
    if (body.every !== "learn" && !EVERY[body.every]) return badRequest("every is learn, hourly, daily or weekly.");
    if (body.every === "learn") delete next.every;
    else next.every = body.every;
  }
  await updateConfig(env, { checkins: list.map((l, j) => (j === i ? next : l)) });
  return json(200, await checkinsDoc(env, core, url));
}

// Revoke: the link stops working at once; its record and any alert state go.
async function deleteCheckin({ env, core, url, args: [id] }) {
  if (checkinsOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's check-ins are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.checkins) ? doc.checkins : [];
  if (!ID_RE.test(id) || !list.some((l) => l && l.id === id)) return notFound();
  await updateConfig(env, { checkins: list.filter((l) => l && l.id !== id) });
  try { await dropBeat(env, id); } catch (err) { console.error(`check-in record ${id}: ${err.message || err}`); }
  return json(200, await checkinsDoc(env, core, url));
}

// "Demo: miss a check-in" (App Review, 2.1): Photo sync goes two hours quiet
// for a minute, so its late alert goes through the real relay now, and the
// next minute's check sends Check-in back. Once in 10 minutes; one config write.
async function demoCheckin({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const last = cfg(env).demoBeat || 0;
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One missed check-in every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoBeat: { at: now } });
  try {
    await core.runUptime(env);
  } catch (err) {
    console.error(`demo check-in: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, startedAt: now, backAfter: Math.ceil((now + DEMO_MISS_MS) / 60e3) * 60e3 });
}

/* ----------------------------------------------------- incoming links */

// 1.3 groundwork (inbox.js). The link is the watcher's own address and
// /in/<secret>; the secret is in POST's answer once and never again (the app
// keeps it), the watcher only its digest. Public watchers only.
const inboxDoc = async (env, core, url) => {
  const now = Date.now();
  const { links, recs } = await core.inboxAndRecs(env, now);
  const p = env.PLATFORM;
  const pin = p && p.kind === "docker" && typeof p.pin === "string" ? `${p.pin.replace(/-/g, "+").replace(/_/g, "/")}=` : null;
  return {
    inbox: links.map((l, i) => Inbox.linkView(l, recs[i], now, conf())),
    max: Inbox.MAX_INBOX,
    base: `${url.origin}/in/`,
    caps: { ...Inbox.CAPS },
    examples: Inbox.examples(pin),
    // The Docker watcher answers on the tailnet only, so its links work only from there.
    ...(p && p.kind === "docker" ? { tailnetOnly: true } : {}),
  };
};
const inboxOff = (env) => !isPublic(env);

async function getInbox({ env, core, url }) {
  if (inboxOff(env)) return notFound();
  return json(200, await inboxDoc(env, core, url));
}

async function postInbox({ env, core, url, body }) {
  if (inboxOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's incoming links are made up. Use \"Demo: send an incoming alert\" to see one.");
  const name = Inbox.cleanName(body.name);
  if (!name) return badRequest("name is the link's name, 1 to 40 characters.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.inbox) ? doc.inbox : [];
  if (list.length >= Inbox.MAX_INBOX) return apiError(409, "limit", `A watcher has at most ${Inbox.MAX_INBOX} incoming links. Revoke one to add another.`);
  const secret = Inbox.newSecret();
  // The tool picked at Add, if the app says (1.3); anything else is left off.
  const tool = Inbox.cleanTool(body.tool);
  const link = { id: Inbox.newId(), name, ...(tool ? { tool } : {}), d: await Inbox.digestOf(secret), made: Date.now() };
  await updateConfig(env, { inbox: [...list, link] });
  const out = await inboxDoc(env, core, url);
  return json(201, { ...out, link: out.inbox.find((l) => l.id === link.id), url: `${url.origin}/in/${secret}` });
}

// {name}: a rename.
async function patchInbox({ env, core, url, body, args: [id] }) {
  if (inboxOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's incoming links are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.inbox) ? doc.inbox : [];
  const i = Inbox.ID_RE.test(id) ? list.findIndex((l) => l && l.id === id) : -1;
  if (i < 0) return notFound();
  const name = Inbox.cleanName(body.name);
  if (!name) return badRequest("name is the link's name, 1 to 40 characters.");
  await updateConfig(env, { inbox: list.map((l, j) => (j === i ? { ...l, name } : l)) });
  return json(200, await inboxDoc(env, core, url));
}

// Revoke: the link stops working at once; its record goes.
async function deleteInbox({ env, core, url, args: [id] }) {
  if (inboxOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's incoming links are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.inbox) ? doc.inbox : [];
  if (!Inbox.ID_RE.test(id) || !list.some((l) => l && l.id === id)) return notFound();
  await updateConfig(env, { inbox: list.filter((l) => l && l.id !== id) });
  try { await Inbox.dropRec(env, id); } catch (err) { console.error(`incoming record ${id}: ${err.message || err}`); }
  return json(200, await inboxDoc(env, core, url));
}

// "Demo: send an incoming alert" (App Review, 2.1): the demo's Uptime Kuma
// link says "Down · Shop" through the real relay now; its "Up · Shop" shows
// in the list two minutes on (not pushed). Once in 10 minutes; one config write.
async function demoInbox({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const last = cfg(env).demoInbox || 0;
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One incoming alert every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoInbox: { at: now } });
  try {
    await core.sendInbox(env, Inbox.DEMO_LINKS[0], Inbox.DEMO_ALERT);
  } catch (err) {
    console.error(`demo incoming: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, sentAt: now });
}

// "Demo: stop a container" (1.3, a20; App Review, 2.1): the demo's photos container stops with exit code 1 for 2
// minutes (sources/demo.js demoDocker), so with a20 on, Container stopped goes through the real relay on the next
// minute's tick and Running again a few minutes later. Once in 10 minutes; one config write.
async function demoContainer({ env }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const last = cfg(env).demoContainer || 0;
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One stopped container every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoContainer: { at: now } });
  return json(200, { ok: true, startedAt: now, backAfter: Math.ceil((now + DEMO_CTR_MS + 2 * 60e3) / 60e3) * 60e3 });
}

// "Demo: a device goes offline" (1.3, a22; App Review 2.1(a)): the demo's dns-pi (its a22 pick) reads offline for 4
// minutes (sources/demo.js demoNodes), and one check runs now, so Device offline goes through the real relay at once
// (with a22 on and dns-pi picked; the demo skips the delay). On the demo Worker's every-minute cron the first minute
// it reads online again says Back online (`backAfter`). Once in 10 minutes; one config write.
async function demoDevice({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const doc = await storedConfig(env);
  const last = Math.max(Number(doc.demoDevice && doc.demoDevice.at) || 0, cfg(env).demoDevice || 0);
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One device offline every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoDevice: { at: now } });
  try {
    await core.runUptime(env);
  } catch (err) {
    // The next minute's check sends it instead.
    console.error(`demo device: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, dev: DEMO_DEV_ID, name: "dns-pi", startedAt: now, backAfter: demoDevBackAt(now) });
}

// "Demo: network trouble" (1.3.4, a24-a26; App Review 2.1): for 4 minutes (sources/demo.js demoTrouble) nas-garage has
// reconnected 6 times this hour, dns-pi is off while it shares 192.168.1.0/24, and office-exit's pings lose 12%; one
// check runs now, so Flaky device and Shared network down go through the real relay at once, and Packet loss with
// a26 on. Shared network back comes the first minute dns-pi reads online again (`backAfter`). Once in 10 minutes; one
// config write.
async function demoNetwork({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const doc = await storedConfig(env);
  const last = Math.max(Number(doc.demoNet && doc.demoNet.at) || 0, cfg(env).demoNet || 0);
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "Network trouble once every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoNet: { at: now } });
  try {
    await core.runUptime(env);
  } catch (err) {
    // The next minute's check sends them instead.
    console.error(`demo network: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, flaky: "nas-garage", down: { cidr: DEMO_SUBNETS[0], dev: DEMO_SUBNET_ID, name: "dns-pi" }, loss: "office-exit", startedAt: now, backAfter: demoNetBackAt(now) });
}

/* ----------------------------------------------------- sites & servers */

// Sites & servers (sites.js). The list is the config doc's; each one's state and
// last day are the 5-minute check's, in `recent`. Public watchers only. A web
// address on Cloudflare can't be an IP (its own port is fine), and nothing
// on a home or tailnet address; the Docker watcher takes all of those.
const sitesOff = (env) => !isPublic(env);
// The list, paused ones too (1.3.6); `checked`: only the ones the watcher checks.
const sitesOf = (env, { checked = false } = {}) => (cfg(env).kind === "demo" ? Sites.DEMO_SITES : (checked ? cfg(env).sites : cfg(env).sitesAll || cfg(env).sites) || []);
const ownOrigins = (env, url) => [url.origin, cfg(env).pageOrigin].filter(Boolean);
const isDocker = (env) => !!(env.PLATFORM && env.PLATFORM.kind === "docker");
// Where this watcher runs and its network's kind, for what Add can check and the words it says (1.3.6).
const siteHost = (env) => ({ host: isDocker(env) ? "docker" : env.PLATFORM && env.PLATFORM.kind === "fly" ? "fly" : "cloudflare", net: cfg(env).kind });
async function sitesDoc(env) {
  const now = Date.now();
  let recent = null;
  try { recent = await env.STATE.get("recent", "json"); } catch { /* none yet */ }
  const recs = (recent && recent.sites) || {};
  return {
    sites: sitesOf(env).map((s) => Sites.siteView(s, recs[s.id], now, conf())),
    max: Sites.MAX_SITES, every: 5 * 60, slowMs: Sites.SLOW_MS,
    // 1.3.7: how long one must be down before its alert, unless a site says otherwise (its own `after`).
    after: Sites.AFTER_MIN,
    // What this watcher can't check, for Add's words: Cloudflare's limits, or Fly.io's (1.3.6); none on Docker.
    ...(Sites.hostLimits(siteHost(env).host) ? { limits: Sites.hostLimits(siteHost(env).host) } : {}),
  };
}

async function getSites({ env }) {
  if (sitesOff(env)) return notFound();
  return json(200, await sitesDoc(env));
}

// GET /api/v1/sites/<id> (1.3.7): one site as the list has it, with its week (`week`, 84 two-hour slots oldest
// first, `weekStep` 7200). Reads only. The demo's week is what its own ticks counted, as its 24 hours are.
async function getSite({ env, args: [id] }) {
  if (sitesOff(env)) return notFound();
  const site = sitesOf(env).find((s) => s.id === id);
  if (!site) return notFound();
  let recent = null;
  try { recent = await env.STATE.get("recent", "json"); } catch { /* none yet */ }
  const recs = (recent && recent.sites) || {};
  return json(200, { site: Sites.siteView(site, recs[id], Date.now(), { ...conf(), week: true }) });
}

// Add's "check it once": {kind: "web", url} or {kind: "port", host, port}. A
// result either way (200), or what's wrong with what was typed (400).
async function checkSite({ env, url, body }) {
  if (sitesOff(env)) return notFound();
  const t = Sites.parseTarget(body, { ...siteHost(env), own: ownOrigins(env, url) });
  if (t.error) return apiError(400, "target", t.error);
  if (cfg(env).kind === "demo") return json(200, { ok: true, ms: 212, code: t.kind === "web" ? 200 : null, line: Sites.resultLine(t, { ok: true, ms: 212, code: 200 }), target: Sites.targetText(t) });
  // `strict` (1.3.7): checked as it would be once added, up only on a 200; `says` (watcher 1.3.36) too, its page read.
  const r = await Sites.checkOne(env, t);
  return json(200, { ok: r.ok, ms: Math.round(r.ms), code: r.code || null, ...(r.why ? { why: r.why } : {}), line: Sites.resultLine(t, r), target: Sites.targetText(t) });
}

// Check now for sites (the sites card's ↻): every site checked this moment, in parallel, the answer only.
// Nothing is saved, so the 5-minute history and its uptime stay the tick's
// own, and nothing alerts: a site down now is alerted by the tick as always
// (two misses). 20 s apart at most, like Check now.
async function sitesCheckNow({ env }) {
  if (sitesOff(env)) return notFound();
  const sites = sitesOf(env, { checked: true }), now = Date.now();
  const cache = edgeCache(), key = new Request("https://watcher.invalid/__sites-check-now");
  if (cache) {
    try { const hit = await cache.match(key); if (hit) return json(200, await hit.json()); } catch { /* a miss */ }
  }
  const rs = cfg(env).kind === "demo" ? Sites.demoResults(now, cfg(env)) : await Sites.checkAll(env, sites);
  const out = sites.map((s, i) => {
    const r = rs[i] || { ok: false, ms: 0, code: 0, why: "no answer" };
    const state = !r.ok ? "down" : r.ms > Sites.slowOf(s) ? "slow" : "up";
    return { id: s.id, state, ms: Math.round(r.ms), code: r.code || null, line: Sites.resultLine(s, r) };
  });
  const count = (st) => out.filter((x) => x.state === st).length;
  const body = { at: now, sites: out, total: out.length, up: count("up"), down: count("down"), slow: count("slow") };
  if (cache) {
    try { await cache.put(key, Response.json(body, { headers: { "cache-control": `max-age=${CHECK_COOLDOWN_S}` } })); } catch { /* next time */ }
  }
  return json(200, body);
}

// {name, kind, url} or {name, kind: "port", host, port}. Added whether or not
// it answered just now: the app showed the result first.
async function postSite({ env, url, body }) {
  if (sitesOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's sites are made up. Use \"Demo: take a site down\" to see one alert.");
  const name = Sites.cleanName(body.name);
  if (!name) return badRequest("name is what to call it, 1 to 40 characters.");
  const t = Sites.parseTarget(body, { ...siteHost(env), own: ownOrigins(env, url) });
  if (t.error) return apiError(400, "target", t.error);
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.sites) ? doc.sites : [];
  if (list.length >= Sites.MAX_SITES) return apiError(409, "limit", `A watcher checks at most ${Sites.MAX_SITES} sites and servers. Remove one to add another.`);
  const same = list.find((s) => s && (t.kind === "web" ? s.url === t.url : s.host === t.host && s.port === t.port));
  if (same) return apiError(409, "duplicate", `That's already on the list, as ${same.name}.`);
  const site = { id: Sites.newId(), name, kind: t.kind, made: Date.now(), ...(t.kind === "web" ? { url: t.url } : { host: t.host, port: t.port }), ...(t.strict ? { strict: true } : {}),
    ...(t.says ? { says: t.says } : {}) };
  await updateConfig(env, { sites: [...list, site] });
  const out = await sitesDoc(env);
  return json(201, { ...out, site: out.sites.find((s) => s.id === site.id) });
}

// {name} and/or {paused: true|false}: what it's called, and whether it's checked (1.3.6). Paused: never checked, no
// alerts, in no count, kept with its history; whatever it had open closes at the next check without a word. Resumed:
// checked at the next run.
// 1.3.7: {strict: true|false} for a web address: up only on a 200 from its next check (a port has no answer code).
// 1.3.7, the rest of the sites revamp (`capabilities.sites2`): its own alert choices, {alerts: true|false, slowMs:
// 1000|2000|3000|5000|10000, after: 5|10|15|30, dns: true|false}, each kept only while it differs from today's (sites.js
// siteChoices); and a new address that keeps the site: {url} (web) or {host, port} (a port), `kind` to
// change which, checked as Add checks one. Its id, name, history, outages and choices stay; what belonged to the old
// address (its looked-up address, domain and certificate date) is read again. Any of these in one body, one write.
// Watcher 1.3.36: {says: "text"} for a web address, what its page must say (1 to 100 characters), or {says: null} (or
// "") to go back to today's check; 400 for a port. Kept on the config doc's site only when set; a move to a port drops it.
async function patchSite({ env, url, body, args: [id] }) {
  if (sitesOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's sites are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.sites) ? doc.sites : [];
  const i = Sites.ID_RE.test(id) ? list.findIndex((s) => s && s.id === id) : -1;
  if (i < 0) return notFound();
  const was = list[i];
  const hasName = body.name !== undefined, hasPaused = body.paused !== undefined, hasStrict = body.strict !== undefined, hasSays = body.says !== undefined;
  const hasTarget = body.url !== undefined || body.host !== undefined || body.port !== undefined || body.kind !== undefined;
  const choices = Sites.parseChoices(body);
  if (choices.error) return badRequest(choices.error);
  if (!hasName && !hasPaused && !hasStrict && !hasSays && !hasTarget && !Object.keys(choices).length) {
    return badRequest("Send a name (1 to 40 characters), paused, strict, alerts or dns (true or false), slowMs, after, says, a new url or host and port, or more than one.");
  }
  const name = hasName ? Sites.cleanName(body.name) : null;
  if (hasName && !name) return badRequest("name is what to call it, 1 to 40 characters.");
  if (hasPaused && typeof body.paused !== "boolean") return badRequest("paused is true or false.");
  if (hasStrict && typeof body.strict !== "boolean") return badRequest("strict is true or false.");
  const says = Sites.parseSays(body.says);
  if (says.error) return badRequest(says.error);
  // The new address, checked as Add checks one; its kind is the body's, else the one it is now.
  let target = null;
  if (hasTarget) {
    const kind = body.kind === "port" || body.kind === "web" ? body.kind : body.url !== undefined ? "web" : body.host !== undefined || body.port !== undefined ? "port" : was.kind;
    const t = Sites.parseTarget({ kind, url: body.url, host: body.host, port: body.port, ...(body.strict === true ? { strict: true } : {}) },
      { ...siteHost(env), own: ownOrigins(env, url) });
    if (t.error) return apiError(400, "target", t.error);
    const same = list.find((s, j) => j !== i && s && (t.kind === "web" ? s.url === t.url : s.host === t.host && s.port === t.port));
    if (same) return apiError(409, "duplicate", `That's already on the list, as ${same.name}.`);
    if (t.kind === "web" ? !(was.kind === "web" && was.url === t.url) : !(was.kind === "port" && was.host === t.host && was.port === t.port)) target = t;
  }
  const kindNow = target ? target.kind : was.kind;
  if (hasStrict && kindNow !== "web") return badRequest("Only a web address has an answer to be strict about.");
  const strictNow = kindNow === "web" && (hasStrict ? body.strict : was.strict === true);
  if (says.says && kindNow !== "web") return badRequest(Sites.SAYS_PORT_WORDS);
  const saysNow = kindNow !== "web" ? null : hasSays ? says.says : Sites.cleanSays(was.says);
  // Site DNS changed watches a name; an IP address has none to look up (a move to one turns it off).
  const named = !!Sites.ipHost(target || was);
  if (choices.dns === true && !named) return badRequest("An IP address has no name to watch for DNS changes.");
  const next = (s) => {
    const { paused: _, strict: __, says: _w, alerts: _a, slowMs: _s, after: _f, dns: _d, url: _u, host: _h, port: _p, kind: _k, moved: _m, ...rest } = s;
    const where = target ? (target.kind === "web" ? { kind: "web", url: target.url } : { kind: "port", host: target.host, port: target.port })
      : (s.kind === "web" ? { kind: "web", url: s.url } : { kind: "port", host: s.host, port: s.port });
    return { ...rest, ...where, ...(name ? { name } : {}), ...((hasPaused ? body.paused : s.paused === true) ? { paused: true } : {}),
      ...(strictNow ? { strict: true } : {}), ...(saysNow ? { says: saysNow } : {}), ...Sites.siteChoices({ ...s, ...choices, ...(named ? {} : { dns: false }) }),
      // When the address last changed, so the tick reads its name, domain and certificate again (sites.js forTarget).
      ...(target ? { moved: Date.now() } : Number.isFinite(s.moved) ? { moved: s.moved } : {}) };
  };
  // A new address's certificate is the phone's to read again: the old one's date goes in the same write.
  const certs = doc.siteCerts && typeof doc.siteCerts === "object" ? doc.siteCerts : null;
  const { [id]: oldCert, ...otherCerts } = certs || {};
  await updateConfig(env, { sites: list.map((s, j) => (j === i ? next(s) : s)), ...(target && oldCert ? { siteCerts: otherCerts } : {}) });
  return json(200, await sitesDoc(env));
}

// Removed at once; its record and any open problem go with the next check.
async function deleteSite({ env, args: [id] }) {
  if (sitesOff(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's sites are made up.");
  const doc = await storedConfig(env);
  const list = Array.isArray(doc.sites) ? doc.sites : [];
  if (!Sites.ID_RE.test(id) || !list.some((s) => s && s.id === id)) return notFound();
  const { [id]: gone, ...certs } = doc.siteCerts && typeof doc.siteCerts === "object" ? doc.siteCerts : {};
  await updateConfig(env, { sites: list.filter((s) => s && s.id !== id), ...(gone ? { siteCerts: certs } : {}) });
  return json(200, await sitesDoc(env));
}

// {certs: [{id, notAfter}]}: what the phone read from each web address's own TLS handshake (app SiteCertWatch). One
// write at most, and only when a date changed or one is a week old (config's `siteCerts`). The demo's are made up.
async function siteCerts({ env, body }) {
  if (sitesOff(env)) return notFound();
  if (cfg(env).kind === "demo") return json(200, { ok: true });
  const list = Array.isArray(body.certs) ? body.certs : null;
  if (!list || list.length > Sites.MAX_SITES) return badRequest(`certs is a list of at most ${Sites.MAX_SITES}.`);
  const now = Date.now();
  const doc = await storedConfig(env);
  // Paused ones aren't watched (1.3.6): what they had stays, and nothing new is taken for them.
  const all = (Array.isArray(doc.sites) ? doc.sites : []).filter((s) => s && s.kind === "web");
  const web = new Set(all.filter((s) => !s.paused).map((s) => s.id));
  const rest = new Set(all.filter((s) => s.paused).map((s) => s.id));
  const was = doc.siteCerts && typeof doc.siteCerts === "object" ? doc.siteCerts : {};
  const next = {};
  for (const id of Object.keys(was)) if (web.has(id) || rest.has(id)) next[id] = was[id];
  let moved = Object.keys(next).length !== Object.keys(was).length;
  for (const c of list) {
    const n = c && c.notAfter;
    if (!c || typeof c.id !== "string" || !Number.isSafeInteger(n) || n < Date.UTC(2020, 0, 1) || n > now + 20 * 365 * 864e5) return badRequest("Each is an id and notAfter, a time in ms.");
    if (!web.has(c.id)) continue;
    const old = next[c.id];
    if (!old || old.notAfter !== n || now - (old.at || 0) >= Sites.CERT_REWRITE_MS) { next[c.id] = { notAfter: n, at: now }; moved = true; }
  }
  if (moved) await updateConfig(env, { siteCerts: next });
  return json(200, { ok: true });
}

/* ------------------- Slack, Discord, webhooks; Telegram, ntfy, Pushover, Gotify */

const DEMO_HOOK = { id: "hDemo0001", kind: "slack", host: "hooks.slack.com", line: null, at: null, stopped: false };
// `kinds` (1.2): where this watcher can send, so the app offers Telegram, ntfy, Pushover and Gotify only to one that can.
// `backup` (1.3.15): whether they're kept in the owner's backups (Settings › Backup's switch).
const hooksDoc = async (env) => ({ hooks: cfg(env).kind === "demo" ? [DEMO_HOOK] : await Hooks.hooksList(env), max: Hooks.MAX_HOOKS, kinds: Hooks.HOOK_KINDS,
  backup: await Hooks.backupOn(env) });

async function getHooks({ env }) {
  if (!isPublic(env)) return notFound();
  return json(200, await hooksDoc(env));
}

// {url}, or (1.2) {kind: "telegram"|"ntfy"|"pushover"|"gotify", …its fields}: sealed and kept; the answer shows only
// the host it posts to.
async function postHook({ env, body, url }) {
  if (!isPublic(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's is made up, and posts nowhere.");
  const p = Hooks.parseAdd(body, { own: ownOrigins(env, url) });
  if (p.error) return apiError(400, "target", p.error);
  const r = await Hooks.addHook(env, p);
  if (r.error) return apiError(409, "limit", r.error);
  return json(201, await hooksDoc(env));
}

// PUT /api/v1/hooks/backup {on} (1.3.15): the switch. The demo keeps it too (it has no secrets to give).
async function putHooksBackup({ env, body }) {
  if (!isPublic(env)) return notFound();
  if (typeof body.on !== "boolean") return badRequest("Expected {on: true|false}.");
  await Hooks.setBackup(env, body.on);
  return json(200, await hooksDoc(env));
}

async function deleteHook({ env, args: [id] }) {
  if (!isPublic(env)) return notFound();
  if (cfg(env).kind === "demo") return apiError(403, "demo", "The demo's is made up, and posts nowhere.");
  if (!(await Hooks.removeHook(env, id))) return notFound();
  return json(200, await hooksDoc(env));
}

async function hookTest({ env, args: [id] }) {
  if (!isPublic(env)) return notFound();
  if (cfg(env).kind === "demo") return json(200, { ok: true, line: "Sent.", hook: DEMO_HOOK });
  const c = cfg(env);
  const r = await Hooks.testHook(env, id, { type: "test", title: `Test · ${c.name}`, body: "Ding dong! This is a test from your pingaling watcher. Your crew is wired up.", level: "active", name: c.name, at: Date.now(), state: null, about: c.name });
  return r ? json(200, r) : notFound();
}

/* ----------------------------------------------------- maintenance mode */

// Quiet hours (1.3.36, quiethours.js): the schedule, {tz, windows: [{days, from, to}], max}. No windows: off.
async function getQuietHours({ env }) {
  if (!isPublic(env)) return notFound();
  return json(200, quietHoursView(cfg(env)));
}

// The whole schedule, from the app's Quiet hours page: {tz, windows}. One config write (none when it's the same). A
// window quiet hours started that's on now moves to the new end, or ends now when no window covers now any more.
async function putQuietHours({ env, body }) {
  if (!isPublic(env)) return notFound();
  const p = parseQuietHours(body, validZone);
  if (p.error) return apiError(400, "quiet_hours", p.error);
  const now = Date.now();
  await updateConfig(env, applyQuietHours(await storedConfig(env), p.value, now, { demo: cfg(env).kind === "demo" }));
  return json(200, quietHoursView(cfg(env)));
}

// {minutes: 30, 60 or 120}: every device goes quiet from now (maint.js). The outage card, if one is up, goes at once.
async function maintStart({ env, body, core }) {
  if (!isPublic(env)) return notFound();
  if (!MAINT_MINUTES.includes(body.minutes)) return badRequest("minutes is 30, 60 or 120.");
  const now = Date.now();
  const doc = await storedConfig(env);
  await updateConfig(env, { maint: startWindow(doc.maint, body.minutes, now) });
  try {
    const state = await core.loadState(env);
    const since = state.core && state.core.down ? state.core.firstFailAt || state.core.since : null;
    if (since) await liveDismiss(env, { name: cfg(env).name, since });
    // And a site's or exit node's card (app 1.1): the tick then forgets it without a push.
    await islandDismiss(env, state.islands);
  } catch (err) {
    console.error(`maintenance: ${err.message || err}`);
  }
  return json(200, { maintenance: maintView(cfg(env), now) });
}

// End now: the next check says what's still down. No notification of its own.
async function maintEnd({ env }) {
  if (!isPublic(env)) return notFound();
  const doc = await storedConfig(env);
  const next = endWindow(doc.maint);
  if (next) await updateConfig(env, { maint: next });
  return json(200, { maintenance: null });
}

// I'm on it (1.3.6, pingaling Pro): the person on this device has the server's outage. From the button on
// Server down and Still down (the `outage` category), with the key and this device's Pingaling-Device header, as every
// app call. `at` (optional): the alert's own time, Unix seconds, so a tap on an old alert can't take a newer outage.
// The device must get alerts here with pingaling Pro (its ticket, as the relay checks it): 402 not_unlocked else.
// No outage open (it came back, or the alert was for an earlier one): 409 not_down. The first take wins: a second
// one answers who has it (`mine` false) and changes nothing. A take is one config write (`took`, config.js
// validTook): Still down stops for everyone (index.js), the outage's record keeps who took it for its report, and
// the other devices that get alerts each get one push, `On it · homelab 👋`, "Sam is on it: homelab is down since
// 3:12 PM." (alerts.js server.taken), in their own zone and clock, as a1's row sends (its switch, its devices, the
// app channel). Never back to this device. `told`: how many of them it could reach (registered, Pro, notifications
// on). Who: the device's own tailnet node (its THIS DEVICE, the registration's `node`): its user, else its name, else
// "Someone".
async function takeOutage({ env, ctx, core, who, body }) {
  if (!isPublic(env)) return notFound();
  if (!who.device) return badRequest("This needs the device's Pingaling-Device header.");
  if (body.at !== undefined && !(Number.isFinite(body.at) && body.at > 1e9 && body.at < 4e9)) return badRequest("at is the alert's time, in Unix seconds.");
  const now = Date.now();
  const [doc, state, settings] = await Promise.all([loadAppDevices(env), core.loadState(env), core.loadSettings(env)]);
  const d = doc.devices[who.device];
  if (!d) return apiError(404, "not_registered", "This device doesn't get alerts from this watcher.");
  if (!ticketState(d, Math.floor(now / 1000)).paid) return apiError(402, "not_unlocked", "I'm on it is part of pingaling Pro.");
  const since = state.core && state.core.down ? state.core.firstFailAt || state.core.since : null;
  if (!since || (body.at !== undefined && since > body.at * 1000 + 60e3)) {
    return json(409, { ok: false, reason: "not_down", detail: `${cfg(env).name} isn't down now.` });
  }
  const held = tookFor(cfg(env), since);
  if (held) return json(200, { ok: true, took: { who: held.who, at: held.at }, mine: held.dev === who.device, told: 0 });
  const box = await core.storedNodes(env, null, {}).catch(() => null);
  // 1.3.7: the name set on the device first, else its node's user or name, else "Someone".
  const name = personName(d, box && box.nodes) || "Someone";
  await updateConfig(env, { took: { since, dev: who.device, who: name, at: now } });
  const a1 = core.alertSettings(env, settings, "a1");
  const to = a1.on && hasApp(a1.chan) && (settings.channels || channelDefaults(env)).app !== false ? appTargets(a1.chan) : null;
  const others = Object.entries(doc.devices).filter(([id]) => id !== who.device && (to === "all" || (to instanceof Set && to.has(id))));
  const reach = others.filter(([, x]) => x.apns && x.w && x.allowed !== false && ticketState(x, Math.floor(now / 1000)).paid).map(([id]) => id);
  if (reach.length) {
    const build = (cc) => buildEvent("a1", { type: "server.taken", who: name, since }, now, cc);
    const r = await sendToApp(env, ctx, build(conf()), { to: new Set(reach), rebuild: build });
    if (!r.ok) console.log(`on it: ${r.detail}`);
  }
  return json(200, { ok: true, took: { who: name, at: now }, mine: true, told: reach.length });
}
// The words for who took it: the node's user ("alex" → "Alex"; an email's name before the @), else the node's name,
// else "Someone". 32 at most.
export function takerName(node) {
  const user = node && typeof node.user === "string" ? node.user.trim().replace(/@.*$/, "") : "";
  const raw = user || (node && typeof node.name === "string" && node.name.trim() ? node.name.trim() : "");
  const clean = raw.replace(/[\u0000-\u001f\u007f<>]/g, "").slice(0, 32);
  return clean ? clean[0].toUpperCase() + clean.slice(1) : "Someone";
}

// "Demo: take a site down" (App Review, 2.1): Blog misses its check for a
// minute, so its down alert goes through the real relay now, and the next
// minute's check brings it back. Once every 10 minutes.
async function demoSite({ env, core }) {
  if (!isPublic(env) || cfg(env).kind !== "demo") return notFound();
  const now = Date.now();
  const last = cfg(env).demoSite || 0;
  if (last && now - last < DEMO_EVERY_MS) {
    return apiError(429, "too_many", "One site down every 10 minutes.", { retryAfter: Math.max(1, Math.ceil((last + DEMO_EVERY_MS - now) / 1000)) });
  }
  await updateConfig(env, { demoSite: { at: now } });
  try {
    await core.runUptime(env);
  } catch (err) {
    console.error(`demo site: ${err.stack || err.message || err}`);
  }
  return json(200, { ok: true, startedAt: now, backAfter: Math.ceil((now + Sites.DEMO_DOWN_MS) / 60e3) * 60e3 });
}

/* --------------------------------------------- prefs, cert, helper code */

// The phone's zone, units and clock. With the page's cookie instead
// of the key, only the zone, and only while the watcher has none yet.
async function prefs({ env, who, body }) {
  if (!who.key) {
    if (!validZone(body.tz)) return badRequest("tz isn't a time zone.");
    if (!(await storedConfig(env)).tz && !env.WATCH_TZ) await savePrefs(env, { tz: body.tz });
    return json(200, { ok: true });
  }
  const r = await savePrefs(env, body);
  if (!r.ok) return badRequest(`${r.detail} isn't valid.`);
  return json(200, { ok: true });
}

// The headscale server's certificate expiry as the phone read it,
// for the cockpit's TLS countdown; written only when it changed.
const certMs = (n) => Number.isSafeInteger(n) && n >= Date.UTC(2020, 0, 1) && n <= Date.now() + 20 * 365 * 864e5;
async function cert({ env, body }) {
  const n = body.notAfter;
  if (!certMs(n)) return badRequest("notAfter is a time in ms.");
  const c = cfg(env);
  if (!(c.cert && c.cert.notAfter === n)) await updateConfig(env, { cert: { notAfter: n, at: Date.now(), by: hostKind(env) === "docker" ? "docker" : "phone" } });
  return json(200, { ok: true });
}

// A helper code: 8 characters, good for 24 hours and one use, kept as a
// digest; the install command the app shows.
// DELETE /api/v1/helper (1.0.11): the app's Remove for a server helper that
// can't say goodbye itself (its server wiped, or uninstalled while the watcher
// was out of reach). Its token and what it reported go, as with goodbye; one
// that still runs gets 404 from then on and stops itself after a day.
async function deleteHelper({ env }) {
  if (!isPublic(env)) return notFound();
  const src = await loadSource(env);
  if (src && src.helper) {
    const { helper: _, ...rest } = src;
    await Promise.all([env.STATE.put(SOURCE_KEY, JSON.stringify(rest)), env.STATE.delete("boxnodes")]);
  }
  return json(200, { ok: true, helper: null });
}

async function helperCode({ env, url }) {
  const A = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let code = "";
  while (code.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && code.length < 8) code += A[b % 62];
  }
  const expires = Date.now() + HELPER_CODE_MS;
  await env.STATE.put(HELPER_CODE_KEY, JSON.stringify({ v: 1, digest: await sha256Hex(code), expires, at: Date.now() }));
  const origin = cfg(env).pageOrigin || url.origin;
  const p = env.PLATFORM;
  const command = p && p.pin
    ? `curl -fsSL -k --pinnedpubkey sha256//${String(p.pin).replace(/-/g, "+").replace(/_/g, "/")}${"=".repeat((4 - (String(p.pin).length % 4)) % 4)} ${origin}/helper/${code} | sudo sh`
    : `curl -fsSL ${origin}/helper/${code} | sudo sh`;
  return json(200, { code, command, expires });
}

// POST /api/v1/selftest: storage written and read back (the `selftest` key,
// its one write), the relay's ping, one round of checks and one read of the
// source. No alert state is touched.
async function selftest({ env, core }) {
  const t0 = Date.now();
  let storage = { ok: false, ms: null };
  try {
    const stamp = String(t0);
    await env.STATE.put("selftest", stamp);
    const back = await env.STATE.get("selftest");
    storage = { ok: back === stamp, ms: Date.now() - t0 };
  } catch { storage = { ok: false, ms: null }; }
  let relay = { ok: false, ms: null }, skew = null;
  const t1 = Date.now();
  try {
    const r = await fetch(`${relayOrigin(env)}/v1/ping`, { headers: { "user-agent": conf().ua }, signal: AbortSignal.timeout(5000) });
    relay = { ok: r.status === 204 || r.ok, ms: Date.now() - t1 };
    const d = Date.parse(r.headers.get("date") || "");
    if (Number.isFinite(d)) skew = Math.abs(Math.round((t1 + Date.now()) / 2) - d);
  } catch { relay = { ok: false, ms: null }; }
  const results = await core.probeAll(env);
  const source = await sourceRead(env);
  return json(200, { ok: storage.ok, version: WATCHER_VERSION, storage, relay, clockSkewMs: skew,
    checks: results.map((r) => ({ key: r.key, ok: r.ok, ms: r.ok ? r.ms : null })), source });
}

// One read of the network's device list, written nowhere.
async function sourceRead(env) {
  const c = cfg(env);
  if (c.kind === "demo") return { ok: true, devices: 6 };
  const src = await loadSource(env);
  if (c.kind === "headscale") {
    const key = await storedKey(env, src);
    if (!key) return { ok: false, devices: null };
    const r = await pollHeadscale(c, key, VALIDATE_MS);
    return r.ok ? { ok: true, devices: r.nodes.size } : { ok: false, devices: null };
  }
  if (c.kind === "tailscale" && src && src.ts) {
    try {
      const raw = await tsDevicesRaw(await unseal(env, src.ts, "ts-secret"));
      return { ok: true, devices: raw.filter((d) => !d.isExternal).length };
    } catch { return { ok: false, devices: null }; }
  }
  if (c.kind === "netbird" && src && src.nb) {
    try {
      const token = await nbTokenOf(env, src);
      if (!token) return { ok: false, devices: null };
      return { ok: true, devices: nbNodes(await nbRead(c.nbApi, token, Date.now(), VALIDATE_MS)).length };
    } catch { return { ok: false, devices: null }; }
  }
  return { ok: false, devices: null };
}

// Docker only; the launcher's code path does the work.
async function update({ env, body }) {
  const p = env.PLATFORM;
  if (!p || typeof p.applyUpdate !== "function") return apiError(501, "unsupported", "This watcher is updated by the app through its Cloudflare account.");
  const r = await p.applyUpdate(body);
  if (r && r.status === 409) return apiError(409, "conflict", "That version isn't newer than the one running.");
  if (!r || r.status !== 202) return badRequest((r && r.message) || "That update didn't check out.");
  return json(202, { from: r.from, to: r.to, restarting: true });
}

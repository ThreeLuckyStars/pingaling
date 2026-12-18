// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The "This iPhone" channel: the app
// devices registered with this watcher, their tickets and keys, the
// end-to-end sealing per device, and the POST to the relay in batches of up
// to 10 (the relay's /v1/send, in exactly the shapes relay/src/index.js checks).
//
// What lives where:
//   KV `appdevices`  the paired and registered devices, at most 8,
//                    written only on a change
//   KV `appkey:<id>` each device's sealed alert key and its w, written
//                    only when the app sends a new key (see keyName)
//   KV `outbox`      messages the relay could not take, at most 50,
//                    written only while the relay is failing
// A send that goes through writes nothing, unless it changes a device (a
// token Apple called gone, a refusal to show on the Alerts tile).
//
// fire() hands every event bound for the app to sendToApp(env, ctx, evt,
// opts). Tests can put a recording sender in place (useAppSender); without
// one the relay sender below runs.
import { conf } from "./config.js";
import { seal as sealSecret, unseal } from "./auth.js";
import { b64urlDecode, b64urlEncode, seal, validAlertKey } from "./seal.js";
import { validZone } from "./time.js";
import { CHECK_PKGS, failingText, isPublic, ROW_KNOWS, TYPE_KIND, TYPE_ROW } from "./alerts.js";
import { isId } from "./ids.js";

// On the project's own domain, so the address stays put
// if the relay ever moves account again.
export const RELAY_ORIGIN = "https://pingaling-relay.threeluckystars.com";
// RELAY_URL: tests, and a watcher pointed at a relay of its own.
export const relayOrigin = (env) => String((env && env.RELAY_URL) || RELAY_ORIGIN).replace(/\/+$/, "");

export const DEVICES_KEY = "appdevices";
export const OUTBOX_KEY = "outbox";
export const MAX_DEVICES = 8;
const DROPPED_MAX = 4;                // gone devices kept for the warning (reachModel)
const DROPPED_DAYS = 30;
const OUTBOX_MAX = 50;
const BATCH = 10;                     // the relay's per-request limit
const BATCH_BYTES = 15 * 1024;        // under its 16 KB body limit
const PER_TICK = 6;                   // alert messages per device per tick
const SEALED_MAX = 2400;              // bytes of sealed JSON
const WEEK_S = 7 * 86400;
const RELAY_TIMEOUT_MS = 10_000;
const LA_STALE_S = 20 * 60;           // stale = checked + 20 min; dismiss = until + 20 min
const RENEW_NUDGE_S = 14 * 86400;     // a background push under 14 days left
const GRACE_S = 30 * 86400;           // the relay's grace for background and notice
const RETRY_REASONS = /^(relay_unreachable|rate_limited|apns_unreachable|apns_auth)$/;

/* ------------------------------------------------------------ the seam */

let sender = null;

// The last events handed over, newest last, for tests (at most 50).
export const recorded = [];

export function useAppSender(fn) {
  sender = typeof fn === "function" ? fn : null;
}

// {ok, detail, status?}: detail is "sent", or why nothing reached a device:
// the relay's own word on a refusal, shown as it is ("This
// iPhone: ticket_mismatch"), or one of this watcher's (not_registered,
// not_unlocked, notifications_off, ticket_expired, relay_unreachable).
// `opts`:
//   to       "all" (every app device), a Set of device ids, one id, or null
//   rebuild  (c) => the same event in another zone and clock (each device's own)
//   state    the tick's state, for the badge
//   live     {failing} for the Live Activity's line
export async function sendToApp(env, ctx, evt, opts = {}) {
  recorded.push(evt);
  if (recorded.length > 50) recorded.shift();
  try {
    const r = sender ? await sender(env, ctx, evt, opts) : await relaySender(env, ctx, evt, opts);
    if (!r || typeof r !== "object") return { ok: false, detail: "no answer" };
    return { ok: !!r.ok, detail: String(r.detail || (r.ok ? "sent" : "refused")), ...(Number.isInteger(r.status) ? { status: r.status } : {}) };
  } catch (err) {
    return { ok: false, detail: String(err.message || err) };
  }
}

/* ------------------------------------------------------- the devices doc */

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HEX_RE = /^[0-9a-f]+$/;
const W_RE = /^[A-Za-z0-9]{8}$/;
export const isDeviceId = (v) => typeof v === "string" && ID_RE.test(v);
const validToken = (t) => typeof t === "string" && t.length >= 64 && t.length <= 200 && t.length % 2 === 0 && HEX_RE.test(t);
const cleanText = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max) : "");

export async function loadAppDevices(env) {
  let raw = null;
  try { raw = await env.STATE.get(DEVICES_KEY, "json"); } catch (err) { console.error(`appdevices read failed: ${err.message || err}`); }
  const doc = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const devices = {};
  for (const [id, d] of Object.entries(doc.devices && typeof doc.devices === "object" ? doc.devices : {})) {
    if (isDeviceId(id) && d && typeof d === "object") devices[id] = d;
  }
  // The devices Apple called gone (deliver), named on the Alerts tile's
  // warning and in the Notifications sheet while alerts reach nobody (reachModel). Public only.
  const dropped = (Array.isArray(doc.dropped) ? doc.dropped : [])
    .filter((x) => x && typeof x.label === "string" && Number.isFinite(x.at)).slice(-DROPPED_MAX);
  return { v: 1, ...(doc.added ? { added: true } : {}), devices, ...(dropped.length ? { dropped } : {}) };
}

export async function saveAppDevices(env, doc) {
  await env.STATE.put(DEVICES_KEY, JSON.stringify(doc));
}

// The paired devices as the app lists them: [{id, label, you?}], in pairing order. 1.3.7: and each device's
// `name` (the person's own, set on that device), `node` (its tailnet node, for the name it goes by until one is set) and
// `onetap` (its One-tap key's fingerprint, so One-tap devices can say whose key is whose), each only when it has one.
export function deviceList(doc, you = "") {
  return Object.entries(doc.devices)
    .sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
    .map(([id, d]) => ({ id, label: d.label, ...(id === you ? { you: true } : {}), ...deviceFacts(d) }));
}
export const deviceFacts = (d) => ({ ...(d && d.name ? { name: d.name } : {}), ...(d && d.node ? { node: d.node } : {}),
  ...(d && d.onetap ? { onetap: d.onetap } : {}) });

// The person's name for a device (1.3.7): 1 to 32 characters, no control characters or angle brackets,
// trimmed; "" for anything else. Shown in I'm on it, in Getting alerts and on One-tap's approve card.
export const NAME_MAX = 32;
export const cleanName = (v) => (typeof v === "string" ? cleanText(v.replace(/\s+/g, " "), 400).slice(0, NAME_MAX).trim() : "");
// A One-tap key's fingerprint (actions.js keyFp): 16 lowercase hex.
export const isFp = (v) => typeof v === "string" && /^[0-9a-f]{16}$/.test(v);

// Who a device is, in words (1.3.7): the name set on it, else its tailnet node's user ("alex" → "Alex"; an email's
// name before the @), else the node's name, else null (the caller says "Someone" or the device's kind). `nodes`: the
// stored node map (boxnodes or the source's), or null.
export function personName(d, nodes) {
  if (d && d.name) return d.name;
  const node = d && d.node && nodes ? nodes[d.node] : null;
  const user = node && typeof node.user === "string" ? node.user.trim().replace(/@.*$/, "") : "";
  const raw = user || (node && typeof node.name === "string" ? node.name.trim() : "");
  const clean = cleanName(raw);
  return clean ? clean[0].toUpperCase() + clean.slice(1) : null;
}

/* --------------------------------------------------- who alerts reach */

// Who an alert would reach now (Home's Alerts tile, the Notifications sheet's
// warnings, the alerts answer's `reach`), from the devices doc and the outbox, with nothing written. A
// device counts once it is registered for notifications (an APNs token and
// its key ID). One that never bought Alerts is left out: the Notifications sheet's lock line says
// so in the app, and the free app is not a problem to warn about.
//   devices           how many are registered
//   notificationsOff  every one with Alerts has pingaling's notifications off
//   timeSensitiveOff  every one that gets them has Time Sensitive off, so
//                     Server down no longer comes through Focus and Sleep
//   nobody            {since, why, device, dropped}: no device registered, or
//                     every one's last alert was refused (or its Alerts ran
//                     out); `since` when that began (null when nothing ever
//                     reached one), `why` the relay's word, `device` the label
//                     of the one whose trouble began last, `dropped` the
//                     devices Apple called gone in the last 30 days
//   relay             {since}: the relay not answering, held alerts retried
//                     every tick since; only once a tick has
//                     retried them, so the per-tick cap's holds don't count
export function reachModel(doc, outbox = [], now = Date.now()) {
  const nowSec = Math.floor(now / 1000);
  const regs = Object.values(doc.devices).filter((d) => d && d.apns && d.w);
  const dropped = (doc.dropped || []).filter((g) => now - g.at < DROPPED_DAYS * 86400e3);
  const held = (outbox || []).filter((x) => x && x.m && x.m.expires > nowSec && (x.tries || 1) >= 2);
  const out = {
    devices: regs.length, notificationsOff: false, timeSensitiveOff: false, nobody: null,
    relay: held.length ? { since: Math.min(...held.map((x) => Number(x.first) || now)) } : null,
  };
  const nobody = (since, why, device) => ({ since, why, device, dropped: dropped.map((g) => g.label) });
  if (!regs.length) {
    const last = dropped.length ? dropped.reduce((a, b) => (b.at > a.at ? b : a)) : null;
    out.nobody = nobody(last ? last.at : null, "", last ? last.label : null);
    return out;
  }
  const bought = regs.filter((d) => { const t = ticketState(d, nowSec); return t.paid || t.expired; });
  if (!bought.length) return out;
  const on = bought.filter((d) => d.allowed !== false);
  if (!on.length) { out.notificationsOff = true; return out; }
  const failed = on.map((d) => {
    if (d.fail && Number.isFinite(d.fail.at)) return { at: d.fail.at, why: String(d.fail.reason || ""), device: d.label };
    const t = ticketState(d, nowSec);
    return t.expired ? { at: t.t.x * 1000, why: "ticket_expired", device: d.label } : null;
  });
  if (failed.every(Boolean)) {
    const last = failed.reduce((a, b) => (b.at > a.at ? b : a));
    out.nobody = nobody(last.at, last.why, String(last.device || "") || null);
    return out;
  }
  out.timeSensitiveOff = on.filter((d, i) => !failed[i]).every((d) => d.timeSensitive === false);
  return out;
}

// The same, read now: two KV reads, nothing written.
export async function appReach(env, now = Date.now()) {
  const [doc, held] = await Promise.all([loadAppDevices(env), loadOutbox(env)]);
  return reachModel(doc, held, now);
}

// "iPhone", then "iPhone 2", "iPhone 3" for more of the same kind:
// the generic model name, never the device's own name. A Mac is a Mac (1.3.6:
// it used to register as "iPhone 2").
const baseLabel = (v) => (/^ipad/i.test(String(v || "")) ? "iPad" : /^mac/i.test(String(v || "")) ? "Mac" : "iPhone");
function labelFor(doc, base, self) {
  const taken = new Set(Object.entries(doc.devices).filter(([id]) => id !== self).map(([, d]) => d.label));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

// POST /api/v1/pair's work: idempotent per device id; a new device is one
// write; a ninth is refused. `knows`: the app's Pingaling-Knows (setKnows).
export async function pairDevice(env, dev, knows) {
  const doc = await loadAppDevices(env);
  const id = dev.id;
  if (doc.devices[id]) {
    // The same device again writes nothing, unless its app now knows more (or less).
    if (setKnows(doc.devices[id], knows)) await saveAppDevices(env, doc);
    seenKnows(env, id, doc.devices[id]);
    return { ok: true, created: false, doc, device: { id, label: doc.devices[id].label } };
  }
  if (Object.keys(doc.devices).length >= MAX_DEVICES) return { ok: false, full: true };
  const label = labelFor(doc, baseLabel(dev.label), id);
  doc.devices[id] = {
    label, platform: dev.platform === "ipados" ? "ipados" : "ios",
    app: cleanText(dev.app, 24), os: cleanText(dev.os, 16), at: Date.now(),
  };
  setKnows(doc.devices[id], knows);
  await saveAppDevices(env, doc);
  seenKnows(env, id, doc.devices[id]);
  return { ok: true, created: true, doc, device: { id, label } };
}

/* --------------------------------------------- what each device's app knows */

// What a device's app said it can show beyond 1.0 (`Pingaling-Knows`),
// kept on its record as `knows` (sorted words, absent for none) from
// its pairing, its registration and its other calls (noteKnows), so its
// alerts can be held to it (knowsRow): a 1.0 iPad beside a 1.1 iPhone gets no
// site or check-in alert it couldn't switch off or open. A record without it
// is a 1.0 app's. `knows` undefined (not the app's call) leaves it as it is.
// → whether the record changed.
export function setKnows(d, knows) {
  if (!Array.isArray(knows)) return false;
  const was = Array.isArray(d.knows) ? d.knows.join(",") : "";
  if (was === knows.join(",")) return false;
  if (knows.length) d.knows = knows.slice(); else delete d.knows;
  return true;
}
export const deviceKnows = (d, what) => !!d && Array.isArray(d.knows) && d.knows.includes(what);
// Whether any device's app knows `what` (1.3.25: a27 folds a9's and a22's offline alerts into it only then, so a watcher
// whose apps are all older keeps sending those). One read of the devices doc, no write.
export async function anyKnows(env, what) {
  const doc = await loadAppDevices(env);
  return Object.values(doc.devices).some((d) => deviceKnows(d, what));
}

// What each device's record was last seen to hold, per KV namespace and per
// isolate, so the app's other calls read the devices doc only when that may
// have changed: once per device per isolate, and a write only on a change.
const knowsMemo = new WeakMap();
const memoOf = (env) => {
  if (!env || !env.STATE || typeof env.STATE !== "object") return null;
  if (!knowsMemo.has(env.STATE)) knowsMemo.set(env.STATE, new Map());
  return knowsMemo.get(env.STATE);
};
function seenKnows(env, id, d) {
  const m = memoOf(env);
  if (m) m.set(id, d && Array.isArray(d.knows) ? d.knows.join(",") : "");
}

// Any call from the app (its user agent, Pingaling-Device and
// Pingaling-Knows on every call) but pairing and registration, which keep it
// themselves: an app updated since it last registered is known at once, not
// at its next registration. A device this watcher doesn't have is left out.
export async function noteKnows(env, id, knows) {
  const m = memoOf(env);
  if (!m || !Array.isArray(knows) || !isDeviceId(id) || m.get(id) === knows.join(",")) return;
  // Noted before the read: the app's first calls after an update come in parallel, and each used to load and
  // write the whole devices doc, so one could put back a doc read before a registration's new push token.
  m.set(id, knows.join(","));
  try {
    const doc = await loadAppDevices(env);
    const d = doc.devices[id];
    if (d && setKnows(d, knows)) await saveAppDevices(env, doc);
  } catch (err) {
    m.delete(id);
    throw err;
  }
}

// What a device must know to get this alert: a15's, a16's and a17's (their
// Send tests too) need what their rows need (ROW_KNOWS); an a5 release of
// nginx or Traefik needs `srvchecks`, as their Software rows do (CHECK_PKGS);
// the rest, nothing.
export function knowsRow(evt) {
  if (evt.type === "release" && CHECK_PKGS.includes(evt.pkg)) return "srvchecks";
  // NetBird's own server's release (1.3.27): its Upkeep row is an app135 app's (appapi.js).
  if (evt.type === "release" && evt.pkg === "netbird" && !evt.devices) return "app135";
  // a19 that's only a failing disk (SMART), and its healthy, need the Disk health row's `app134`.
  if ((evt.type === "server.trouble" || evt.type === "server.healthy") && evt.onlySmart) return "app134";
  // An ask to be approved for One-tap: only an app that has One-tap can approve it, or ask.
  if (evt.type === "onetap.ask") return "onetap";
  const row = evt.type === "test" ? evt.id : TYPE_ROW[evt.type] || evt.id;
  return ROW_KNOWS[row] || null;
}

// The registration's fields, each checked: a field sent as null
// clears it; one that breaks its rule refuses the whole body and nothing is
// written. Unchanged writes nothing. `knows`: the app's Pingaling-Knows (setKnows).
const TOKEN_FIELDS = ["apns", "start", "widgets", "controls"];
export async function registerDevice(env, id, body, knows) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const doc = await loadAppDevices(env);
  const was = doc.devices[id];
  if (!was && Object.keys(doc.devices).length >= MAX_DEVICES) return { ok: false, status: 409, detail: "full" };
  const d = structuredClone(was || { at: Date.now() });
  const bad = (field) => ({ ok: false, status: 400, detail: field });
  if (!was || (b.label !== undefined && baseLabel(b.label) !== baseLabel(d.label))) d.label = labelFor(doc, baseLabel(b.label), id);
  if (b.env !== undefined) { if (b.env !== "p" && b.env !== "s") return bad("env"); d.env = b.env; }
  else if (!d.env) return bad("env");
  if (b.platform !== undefined) d.platform = b.platform === "ipados" ? "ipados" : "ios";
  if (b.app !== undefined) d.app = cleanText(b.app, 24);
  for (const f of TOKEN_FIELDS) {
    if (b[f] === undefined) continue;
    if (b[f] === null) { delete d[f]; continue; }
    if (!validToken(b[f])) return bad(f);
    d[f] = b[f];
  }
  if (b.w !== undefined) {
    if (b.w === null) delete d.w;
    else if (typeof b.w !== "string" || !W_RE.test(b.w)) return bad("w");
    else d.w = b.w;
  }
  // The alert key goes to its own entry (keyName), written before the doc. The
  // doc keeps a copy only so a rollback to 1.0.0 still finds it (stored
  // formats only ever add); the entry is the one alerts use.
  let keyWrite;   // undefined: leave it; null: delete it; a string: the sealed key
  if (b.alertKey !== undefined) {
    if (b.alertKey === null) { keyWrite = null; delete d.key; }
    else if (!validAlertKey(b.alertKey)) return bad("alertKey");
    // Kept sealed under KEY_ENC_SECRET like every secret here; left as it is
    // when it is the same key for the same w (a fresh IV would read as a change).
    else {
      const e = await keyEntry(env, id);
      if (!(e && e.w === d.w && e.key === b.alertKey)) d.key = keyWrite = await sealSecret(env, b.alertKey, "alert-key");
    }
  }
  if (b.ticket !== undefined) {
    if (b.ticket === null) { delete d.ticket; delete d.paused; }
    else if (!ticketInfo(b.ticket)) return bad("ticket");
    else if (d.ticket !== b.ticket) { d.ticket = b.ticket; delete d.fail; delete d.paused; }
  }
  if (b.tz !== undefined) {
    if (b.tz === null) delete d.tz;
    else if (!validZone(b.tz)) return bad("tz");
    else d.tz = b.tz;
  }
  // 1.3.7: the person's name for this device, set on it ("" or null: none, so it goes by its tailnet
  // user), and its One-tap key's fingerprint, so One-tap devices can say whose key is whose. Both optional.
  if (b.name !== undefined) {
    if (b.name === null || b.name === "") delete d.name;
    else if (typeof b.name !== "string" || !cleanName(b.name)) return bad("name");
    else d.name = cleanName(b.name);
  }
  if (b.onetap !== undefined) {
    if (b.onetap === null) delete d.onetap;
    else if (!isFp(b.onetap)) return bad("onetap");
    else d.onetap = b.onetap;
  }
  // The tailnet node this device is (app 1.1, its THIS DEVICE), for the exit node it goes out through (islandCards).
  if (b.node !== undefined) {
    if (b.node === null) delete d.node;
    else if (!isId(b.node)) return bad("node");
    else d.node = String(b.node);
  }
  for (const f of ["hour12", "allowed", "timeSensitive"]) {
    if (b[f] === undefined) continue;
    if (b[f] === null) delete d[f];
    else if (typeof b[f] !== "boolean") return bad(f);
    else d[f] = b[f];
  }
  if (!d.apns) delete d.fail;
  setKnows(d, knows);
  if (keyWrite === null) await env.STATE.delete(keyName(id));
  else if (keyWrite !== undefined) await env.STATE.put(keyName(id), JSON.stringify({ w: d.w, k: keyWrite }));
  const changed = JSON.stringify(was || null) !== JSON.stringify(d);
  doc.devices[id] = d;
  // The first app device to register on this watcher: every alert row that
  // is on gains This iPhone, and nothing is taken away. Once ever.
  const firstEver = !doc.added && !!d.apns;
  if (firstEver) doc.added = true;
  if (changed || firstEver) await saveAppDevices(env, doc);
  seenKnows(env, id, d);
  return { ok: true, doc, isNew: !was || (!was.apns && !!d.apns), firstEver, changed };
}

export async function deleteDevice(env, id) {
  const doc = await loadAppDevices(env);
  if (!doc.devices[id]) return { ok: true, doc, existed: false };
  delete doc.devices[id];
  await saveAppDevices(env, doc);
  await forgetKeys(env, [id]);
  seenKnows(env, id, null);
  return { ok: true, doc, existed: true };
}

// Each device's alert key has its own KV entry, not a field in the devices
// doc: the app sends the key only when it's new, so a registration without it
// that read the doc at the same moment as one with it would save over it, and
// alerts would stop with no way back (it happened: two PUTs in one second).
// The entry is {w, k}: the key belongs to that watcher key ID, which the app
// sends with every registration, so the doc's w says which key the phone holds.
const keyName = (id) => `appkey:${id}`;

// → {w, key} | null. w is undefined for an entry written before it carried one.
async function keyEntry(env, id) {
  let raw = null;
  try { raw = await env.STATE.get(keyName(id)); } catch (err) { console.error(`appkey read failed: ${err.message || err}`); }
  if (!raw) return null;
  let w, sealed = raw;
  if (raw.startsWith("{")) {
    try { ({ w, k: sealed } = JSON.parse(raw)); } catch { return null; }
  }
  const key = typeof sealed === "string" ? await openKey(env, sealed) : null;
  return key ? { w, key } : null;
}

// The key to seal with: the entry when it's for the device's current w; else
// the doc's copy (a rollback to 1.0.0 that took a new key wrote only that);
// else an entry from before w was stored.
async function deviceKey(env, id, d) {
  const e = await keyEntry(env, id);
  if (e && e.w !== undefined && e.w === d.w) return e.key;
  if (d && d.key) {
    const k = await openKey(env, d.key);
    if (k) return k;
  }
  return e && e.w === undefined ? e.key : null;
}

async function forgetKeys(env, ids) {
  for (const id of ids) {
    try { await env.STATE.delete(keyName(id)); } catch (err) { console.error(`appkey delete failed: ${err.message || err}`); }
  }
}

// An outage's id is "o_" and its start: the app sends the card's own
// content-state `since` (Unix seconds); the watcher's ids, like
// /api/v1/state's outage.id, carry milliseconds. Either names the same start.
const outageSecs = (id) => {
  const n = Number(String(id).slice(2));
  return n >= 1e11 ? Math.floor(n / 1000) : n;
};

// The outage Live Activity's own update token.
// `late`: its outage is over (lateCard), so it's ended, and never takes the place of the card that is up now (1.3.47).
export async function setActivity(env, id, token, outageId, late = false) {
  const doc = await loadAppDevices(env);
  const d = doc.devices[id];
  if (!d) return { ok: false, status: 404 };
  if (!validToken(token) || typeof outageId !== "string" || !/^o_\d{1,16}$/.test(outageId)) return { ok: false, status: 400 };
  if (!late && !(d.activity && d.activity.token === token && d.activity.outageId === outageId)) {
    d.activity = { token, outageId };
    await saveAppDevices(env, doc);
  }
  return { ok: true };
}

// The install card's own update token: the card the
// app started itself for one one-tap Install or Roll back, after Face ID.
// Kept on the device as `job: {token, jobId}`, one write when it changed.
const JOB_ID_RE = /^[0-9a-f]{16}$/;
export async function setJobActivity(env, id, token, jobId) {
  const doc = await loadAppDevices(env);
  const d = doc.devices[id];
  if (!d) return { ok: false, status: 404 };
  if (!validToken(token) || typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { ok: false, status: 400 };
  if (!(d.job && d.job.token === token && d.job.jobId === jobId)) {
    d.job = { token, jobId };
    await saveAppDevices(env, doc);
  }
  return { ok: true };
}

async function openKey(env, sealed) {
  try { return await unseal(env, sealed, "alert-key"); } catch { return null; }
}

// What the watcher may read of a ticket: its kind, expiry and
// environment. It can't check the HMAC; only the relay holds that key.
export function ticketInfo(ticket) {
  if (typeof ticket !== "string" || ticket.length > 512) return null;
  const parts = ticket.split(".");
  if (parts.length !== 3 || parts[0] !== "pt1") return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (!p || (p.k !== "a" && p.k !== "f") || !Number.isSafeInteger(p.x) || (p.e !== "p" && p.e !== "s")) return null;
    return { k: p.k, x: p.x, e: p.e };
  } catch {
    return null;
  }
}

// paid: Alerts, good now. first: a ticket the first ping may use (the relay
// sends nothing else to a device whose ticket is kind f or past x, but the
// notice).
export function ticketState(d, nowSec = Math.floor(Date.now() / 1000)) {
  const t = d && d.ticket ? ticketInfo(d.ticket) : null;
  return {
    t,
    paid: !!(t && t.k === "a" && nowSec <= t.x),
    first: !!(t && nowSec <= t.x),
    expired: !!(t && t.k === "a" && nowSec > t.x),
  };
}

/* ------------------------------------------------------- collapse labels */

// A collapse ID: "c1" + base64url(HMAC-SHA256(COLLAPSE_SECRET, deviceId|label))
// cut to 22, COLLAPSE_SECRET = HMAC-SHA256(KEY_ENC_SECRET, "pingaling/collapse").
// Opaque to the relay, stable per device and label, so replacement works.
const enc = new TextEncoder();
let collapseKey = { secret: null, key: null };
async function hmac(keyBytes, text) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
export async function collapseId(env, deviceId, label) {
  if (collapseKey.secret !== env.KEY_ENC_SECRET) {
    collapseKey = { secret: env.KEY_ENC_SECRET, key: await hmac(enc.encode(String(env.KEY_ENC_SECRET || "")), "pingaling/collapse") };
  }
  return "c1" + b64urlEncode(await hmac(collapseKey.key, `${deviceId}|${label}`)).slice(0, 22);
}

/* ------------------------------------------------------- the sealed text */

// Delivery by sealed kind: thread, category, relevance, whether the badge is
// recounted, and the APNs priority. The app's category is "pingaling." + cat:
// "problem" carries Check now, which re-checks the server only, so only the
// server's own down and still have it; every other problem is a "notice"
// (1.1.1: no actions; Check now on "Site down" answered "All up" while the
// site was still down); "info" has none either; "approve" carries Approve.
const DELIVERY = {
  down: { th: "server", cat: "problem", rel: 1, badge: true, prio: 10 },
  still: { th: "server", cat: "problem", rel: 0.8, badge: true, prio: 10 },
  up: { th: "server", cat: "info", rel: 0.4, badge: true, prio: 10 },
  "node-off": { th: "nodes", cat: "notice", rel: 0.9, badge: true, prio: 10 },
  "node-back": { th: "nodes", cat: "info", rel: 0.4, badge: true, prio: 10 },
  "new-device": { th: "devices", cat: "info", rel: 0.6, prio: 10 },
  // 1.0.17 (a14): its notification carries Approve (category "approve").
  "exit-pending": { th: "devices", cat: "approve", rel: 0.7, prio: 10 },
  "key-expiring": { th: "keys", cat: "info", rel: 0.5, prio: 10 },
  access: { th: "keys", cat: "info", rel: 0.7, prio: 10 },
  update: { th: "updates", cat: "info", rel: 0.3, prio: 5 },
  daily: { th: "daily", cat: "info", rel: 0.1, badge: true, prio: 5 },
  first: { th: "setup", cat: "info", rel: 0.2, prio: 10 },
  // Every watcher's: a4, a9's not-carrying-internet pair, and
  // a7 from the watcher. None of them recounts the badge.
  "admin-down": { th: "server", cat: "notice", rel: 0.6, prio: 10 },
  "admin-up": { th: "server", cat: "info", rel: 0.3, prio: 10 },
  "node-noexit": { th: "nodes", cat: "notice", rel: 0.8, prio: 10 },
  "node-exit": { th: "nodes", cat: "info", rel: 0.4, prio: 10 },
  "cert-expiring": { th: "certs", cat: "info", rel: 0.5, prio: 10 },
  // a15's check-in links. None recounts the badge.
  "checkin-late": { th: "checkins", cat: "notice", rel: 0.6, prio: 10 },
  "checkin-failed": { th: "checkins", cat: "notice", rel: 0.6, prio: 10 },
  "checkin-back": { th: "checkins", cat: "info", rel: 0.3, prio: 10 },
  // a16 and a17's sites & servers. None recounts the badge.
  "site-down": { th: "sites", cat: "notice", rel: 0.7, prio: 10 },
  "site-up": { th: "sites", cat: "info", rel: 0.3, prio: 10 },
  "site-slow": { th: "sites", cat: "notice", rel: 0.4, prio: 5 },
  "site-fast": { th: "sites", cat: "info", rel: 0.2, prio: 5 },
  // A site's certificate or domain date (a18): news, not a problem yet. Doesn't recount the badge.
  "site-expiring": { th: "sites", cat: "info", rel: 0.5, prio: 10 },
  // 1.3.7, a36's Site DNS changed: a notice, as a31's is for the server. Thread "sites", no badge.
  "site-dns": { th: "sites", cat: "notice", rel: 0.6, prio: 10 },
  // 1.1, a19's server trouble from its helper, and healthy again: as a4's pair. Neither recounts the badge.
  "server-trouble": { th: "server", cat: "notice", rel: 0.6, prio: 10 },
  "server-healthy": { th: "server", cat: "info", rel: 0.3, prio: 10 },
  // 1.3.31, from the helper: a29's SSH sign-in, a30's restart and a32's heat are notices, its back to normal info; a31's
  // DNS change a notice. Thread "server", as a19's; none recounts the badge.
  ssh: { th: "server", cat: "notice", rel: 0.7, prio: 10 },
  restarted: { th: "server", cat: "notice", rel: 0.5, prio: 10 },
  dns: { th: "server", cat: "notice", rel: 0.6, prio: 10 },
  hot: { th: "server", cat: "notice", rel: 0.6, prio: 10 },
  cool: { th: "server", cat: "info", rel: 0.3, prio: 10 },
  // 1.3, a20's container health from the helper (docker.js): problems are notices, running again is info. No badge.
  "container-down": { th: "containers", cat: "notice", rel: 0.7, prio: 10 },
  "container-unhealthy": { th: "containers", cat: "notice", rel: 0.6, prio: 10 },
  "container-loop": { th: "containers", cat: "notice", rel: 0.6, prio: 10 },
  "container-up": { th: "containers", cat: "info", rel: 0.3, prio: 10 },
  // 1.3, a22's devices you pick (index.js PICKED_ROWS): off and keeps dropping are notices, back and steady info.
  // Thread "devices", no badge (the badge stays the server and watched exit nodes).
  "device-off": { th: "devices", cat: "notice", rel: 0.7, prio: 10 },
  "device-back": { th: "devices", cat: "info", rel: 0.3, prio: 10 },
  "device-flap": { th: "devices", cat: "notice", rel: 0.6, prio: 10 },
  "device-steady": { th: "devices", cat: "info", rel: 0.2, prio: 10 },
  // 1.3.2, a23's Relay only: slower, not down, so a notice of low relevance. Thread "devices", no badge.
  relay: { th: "devices", cat: "notice", rel: 0.4, prio: 10 },
  // 1.3.4: a24's Flaky device and a26's Packet loss are notices of low relevance; a25's Shared network down a notice
  // like a device off, its back info. Thread "devices", no badge.
  flaky: { th: "devices", cat: "notice", rel: 0.5, prio: 10 },
  loss: { th: "devices", cat: "notice", rel: 0.4, prio: 10 },
  // 1.3.7: a37's Exit node slow, slower and not down, as a23's and a26's: a notice of low relevance, thread "devices".
  "node-slow": { th: "devices", cat: "notice", rel: 0.4, prio: 10 },
  "net-down": { th: "devices", cat: "notice", rel: 0.7, prio: 10 },
  "net-back": { th: "devices", cat: "info", rel: 0.3, prio: 10 },
  // 1.3.25: a27's Internet down is a notice like a device off, its back info; a28's New address info. Thread
  // "devices", no badge.
  "home-down": { th: "devices", cat: "notice", rel: 0.7, prio: 10 },
  "home-back": { th: "devices", cat: "info", rel: 0.3, prio: 10 },
  "home-addr": { th: "devices", cat: "info", rel: 0.4, prio: 10 },
  // 1.3 groundwork, a21's incoming alerts (inbox.js): another tool's problem is a notice, its good news info.
  inbox: { th: "inbox", cat: "notice", rel: 0.6, prio: 10 },
  "inbox-ok": { th: "inbox", cat: "info", rel: 0.3, prio: 10 },
  // 1.3.6: I'm on it's word to the others (appapi.js takeOutage): news about the outage, so info; and a33's Disk filling,
  // a notice like a19's. Neither recounts the badge.
  taken: { th: "server", cat: "info", rel: 0.6, prio: 10 },
  "disk-fill": { th: "server", cat: "notice", rel: 0.5, prio: 10 },
  // 1.3.7: a34's Headplane down and back, as a4's pair. Neither recounts the badge.
  "hp-down": { th: "server", cat: "notice", rel: 0.6, prio: 10 },
  "hp-up": { th: "server", cat: "info", rel: 0.3, prio: 10 },
  // 1.3.7: a35's access rules changed or not accepted, a notice as a12's keys and access. Doesn't recount the badge.
  rules: { th: "server", cat: "notice", rel: 0.7, prio: 10 },
  // Approve another device (appapi.js upkeepTrustAsk): a device asked to use One-tap. News to act on in Upkeep, so
  // info, in the keys' thread (it's a device key). No badge.
  "onetap-ask": { th: "keys", cat: "info", rel: 0.6, prio: 10 },
  // a11's monthly recap: quiet, low relevance, no badge.
  recap: { th: "recap", cat: "info", rel: 0.2, prio: 5 },
};
// 1.3.36 (a39, gadgets.js): a home-network gadget you watch went offline, a notice in the devices' thread as a22's (a
// little less relevant than a device on the tailnet), and its back online, info. Neither recounts the badge.
DELIVERY["gadget-off"] = { th: "devices", cat: "notice", rel: 0.6, prio: 10 };
DELIVERY["gadget-back"] = { th: "devices", cat: "info", rel: 0.3, prio: 10 };
// 1.3.8 (a40, serverwatch.js checkCpu): a CPU busy 15 minutes and more, a notice in the server's thread as a32's heat.
// No back alert; doesn't recount the badge.
DELIVERY.cpu = { th: "server", cat: "notice", rel: 0.6, prio: 10 };
// 1.3.8 (a41, exitip.js): an exit node going out from a new address, info in the devices' thread as a28's New address.
// No back alert; doesn't recount the badge.
DELIVERY["exit-ip"] = { th: "devices", cat: "info", rel: 0.4, prio: 10 };
// 1.3.8 (calls.js): a50 a device's home relay flapping and a51 its exit path slow, notices in the devices' thread as a23's;
// a52 the server's own relay broken, and fixed, and a53 a certificate renewal failing, in the server's. No badge.
DELIVERY["home-relay-flap"] = { th: "devices", cat: "notice", rel: 0.4, prio: 10 };
DELIVERY["exit-path-slow"] = { th: "devices", cat: "notice", rel: 0.5, prio: 10 };
DELIVERY["server-derp"] = { th: "server", cat: "notice", rel: 0.6, prio: 10 };
DELIVERY["server-derp-ok"] = { th: "server", cat: "info", rel: 0.3, prio: 10 };
DELIVERY["cert-renew-fail"] = { th: "server", cat: "notice", rel: 0.6, prio: 10 };
// 1.3.8 (hstools.js): a45's MagicDNS boot trap, a notice in the server's thread as a35's access rules; a46's
// sign-in provider down, a notice there too (new devices can't join), and back, info. None recounts the badge.
DELIVERY.bootdns = { th: "server", cat: "notice", rel: 0.7, prio: 10 };
DELIVERY.signin = { th: "server", cat: "notice", rel: 0.7, prio: 10 };
DELIVERY["signin-back"] = { th: "server", cat: "info", rel: 0.3, prio: 10 };
// 1.3.8 (a70, control.js checkPeerRelay): a pair of devices new to the server's peer relay, info in the devices' thread;
// the relay off for 10 minutes, a notice in the server's thread, and its back, info there. None recounts the badge.
DELIVERY["peer-relay-pair"] = { th: "devices", cat: "info", rel: 0.4, prio: 10 };
DELIVERY["peer-relay-off"] = { th: "server", cat: "notice", rel: 0.6, prio: 10 };
DELIVERY["peer-relay-back"] = { th: "server", cat: "info", rel: 0.3, prio: 10 };
// 1.3.8 (a60, exits.js checkNoNet): an exit node on the server with no internet behind it, a notice in the devices'
// thread as a9's exit node offline is in its own; its way back info. Neither recounts the badge.
DELIVERY["exit-no-internet"] = { th: "devices", cat: "notice", rel: 0.8, prio: 10 };
DELIVERY["exit-internet-back"] = { th: "devices", cat: "info", rel: 0.3, prio: 10 };
// The kinds whose notification carries I'm on it (1.3.6): the server's own outage, never its Send test.
const TAKE_TYPES = new Set(["server.down", "server.still"]);
// A row's own kind, for its Send test's category and relevance: a9 is its
// offline alert's, a8 its key's, a4 its down alert's, a7 its certificate's.
const ROW_TYPE = {};
for (const [type, row] of Object.entries(TYPE_ROW)) if (row && !ROW_TYPE[row]) ROW_TYPE[row] = type;
function deliveryOf(evt) {
  if (evt.type === "test") {
    const row = DELIVERY[TYPE_KIND[ROW_TYPE[evt.id]]] || { cat: "info", rel: 0.5 };
    return { th: "setup", cat: row.cat, rel: row.rel, prio: 10, k: "test" };
  }
  const k = TYPE_KIND[evt.type];
  return { ...(DELIVERY[k] || { th: "setup", cat: "info", rel: 0.5, prio: 10 }), k };
}

// "Open problems": 1 while the server is down, plus one per
// watched exit node offline, as they stand once this event has happened.
export function openProblems(state, evt) {
  if (!state) return null;
  const server = evt.type === "server.up" ? 0 : evt.type === "server.down" || evt.type === "server.still" ? 1 : state.core && state.core.down ? 1 : 0;
  let nodes = Object.keys(state.nodeAlerts || {}).length;
  if (evt.type === "node.offline") nodes += evt.nodes.length;
  if (evt.type === "node.online") nodes -= evt.nodes.length;
  return server + Math.max(0, nodes);
}

// The sealed alert JSON, under 2,400 bytes: the body is shortened from
// its end with "…", never the title.
export function sealedText(evt, { badge = null, now = Date.now() } = {}) {
  const dl = deliveryOf(evt);
  const out = { v: 1, k: dl.k, t: evt.title, b: evt.body, th: dl.th, cat: dl.cat, rel: dl.rel };
  if (dl.badge && Number.isInteger(badge)) out.badge = badge;
  if (evt.sheet) {
    out.open = { sheet: evt.sheet, ...(evt.dev ? { dev: String(evt.dev) } : {}), ...(evt.devs ? { devs: evt.devs } : {}), ...(evt.pkg ? { pkg: String(evt.pkg) } : {}),
      ...(evt.site ? { site: String(evt.site) } : {}), ...(evt.ci ? { ci: String(evt.ci) } : {}), ...(evt.inb ? { inb: String(evt.inb) } : {}) };
  }
  out.at = Math.floor((evt.at || now) / 1000);
  const size = () => enc.encode(JSON.stringify(out)).length;
  for (let over = size() - SEALED_MAX; over > 0 && out.b.length > 1; over = size() - SEALED_MAX) {
    out.b = out.b.replace(/…$/, "").slice(0, Math.max(1, out.b.length - over - 4)) + "…";
  }
  return out;
}

// The zone and clock a device reads its times in (its registration's tz and hour12).
export function deviceConf(d, c = conf()) {
  return { ...c, tz: d && validZone(d.tz) ? d.tz : c.tz, clock: d && d.hour12 === false ? "24h" : d && d.hour12 === true ? "12h" : c.clock };
}

/* ------------------------------------------------------- the relay sender */

// One tick's counts (at most 6 alerts per device per tick) and its ctx,
// set by the scheduled handler around the tick.
let tick = null;
export function beginTick(ctx) { tick = { ctx, counts: new Map() }; }
export function endTick() { tick = null; }

function targetsOf(doc, to) {
  const all = Object.entries(doc.devices);
  if (to === null) return [];
  if (to === "all" || to === undefined) return all;
  return all.filter(([id]) => (to instanceof Set ? to.has(id) : id === to));
}

async function relaySender(env, ctx, evt, opts) {
  const doc = await loadAppDevices(env);
  const now = Date.now(), nowSec = Math.floor(now / 1000);
  const targets = targetsOf(doc, opts.to);
  if (!targets.length) return { ok: false, detail: Object.keys(doc.devices).length ? "not_in_send_to" : "not_registered" };
  const dl = deliveryOf(evt);
  const need = knowsRow(evt);
  const msgs = [];          // {m, d: device id, field}
  const held = [];          // past the per-tick cap: to the outbox, for the next tick
  let why = "";
  for (const [id, d] of targets) {
    const ts = ticketState(d, nowSec);
    const key = await deviceKey(env, id, d);
    const ticketOk = evt.type === "first" ? ts.first : ts.paid;
    if (!d.apns || !d.w || !key) why ||= "not_registered";
    // An app that can't show this alert's row isn't sent it.
    else if (need && !deviceKnows(d, need)) why ||= "app_too_old";
    else if (!ticketOk) why ||= ts.expired ? "ticket_expired" : "not_unlocked";
    else if (d.allowed === false) why ||= "notifications_off";
    else {
      const e = (opts.rebuild && opts.rebuild(deviceConf(d))) || evt;
      const sealed = sealedText(e, { badge: openProblems(opts.state, evt), now });
      // I'm on it (1.3.6): Server down and Still down carry it, in the `outage` category (Check now, I'm on
      // it and the quiet buttons), for an app that knows `take`; any other app keeps `problem`.
      if (sealed.cat === "problem" && TAKE_TYPES.has(evt.type) && deviceKnows(d, "take")) sealed.cat = "outage";
      const m = {
        id: "", ticket: d.ticket, token: d.apns, env: d.env || ts.t.e, type: "alert",
        priority: dl.prio, expires: nowSec + Math.min(WEEK_S, Math.max(60, Math.round(Number(evt.ttl) || 86400))),
        collapse: await collapseId(env, id, evt.collapse || evt.type),
        alert: { level: evt.level, sound: evt.level !== "passive", w: d.w, e: await seal(key, sealed) },
      };
      const n = tick && evt.type !== "test" && evt.type !== "first" ? (tick.counts.get(id) || 0) + 1 : 0;
      if (n) tick.counts.set(id, n);
      if (n > PER_TICK) held.push({ d: id, m });
      else msgs.push({ m, d: id, field: "apns" });
    }
    // The outage Live Activity: Alerts only, notifications allowed or not.
    if (evt.live && ts.paid && key && d.w) {
      const la = await liveMessage(evt, d, key, opts, nowSec);
      if (la) msgs.push({ ...la, d: id });
    }
  }
  if (held.length) await outboxAdd(env, held);
  if (!msgs.length) return { ok: false, detail: held.length ? "held" : why || "not_registered" };
  const res = await deliver(env, ctx || (tick && tick.ctx), doc, msgs, { hold: evt.type !== "test" && evt.type !== "first" });
  const alerts = res.filter((r) => r.field === "apns");
  if (alerts.some((r) => r.ok)) return { ok: true, detail: "sent" };
  const first = alerts[0];
  return { ok: false, detail: (first && first.reason) || why || "not_registered", ...(first && first.status ? { status: first.status } : {}) };
}

// One Live Activity message for an a1, a2 or a3 event, or null. The card
// shows the server's name and its line, sealed like an alert (the card's
// outage detail); times are Unix seconds.
async function liveMessage(evt, d, key, opts, nowSec) {
  const since = Math.floor((evt.since || evt.at) / 1000);
  const failing = (opts.live && opts.live.failing) || [];
  const detail = evt.live === "end" ? evt.body : `${failingText(failing)} not answering`;
  const sealed = await seal(key, { server: evt.name, detail });
  if (evt.live === "start") {
    if (!d.start) return null;
    return { field: "start", m: { id: "", ticket: d.ticket, token: d.start, env: d.env, type: "liveactivity", priority: 10,
      expires: nowSec + 8 * 3600, activity: { event: "start", timestamp: nowSec, attributes: { watcher: d.w },
        state: { phase: "down", since, checked: nowSec, sealed }, stale: nowSec + LA_STALE_S, relevance: 100 } } };
  }
  // Updates and the end go to the card this device started for this outage.
  if (!d.activity || outageSecs(d.activity.outageId) !== since) return null;
  if (evt.live === "update") {
    return { field: "activity", m: { id: "", ticket: d.ticket, token: d.activity.token, env: d.env, type: "liveactivity",
      priority: opts.live && opts.live.priority === 10 ? 10 : 5, expires: nowSec + 3600,
      activity: { event: "update", timestamp: nowSec, state: { phase: "down", since, checked: nowSec, sealed }, stale: nowSec + LA_STALE_S } } };
  }
  const until = Math.floor((evt.until || evt.at) / 1000);
  return { field: "activity", m: { id: "", ticket: d.ticket, token: d.activity.token, env: d.env, type: "liveactivity", priority: 10,
    expires: nowSec + 3600, activity: { event: "end", timestamp: nowSec, state: { phase: "up", since, until, checked: nowSec, sealed }, dismiss: until + LA_STALE_S } } };
}

// A Live Activity update between alerts (every third check while
// down at priority 5, or at 10 when the failing checks change), from the cron.
export async function liveUpdate(env, { name, since, failing, priority }) {
  if (sender) return;   // a test's recording sender sees the alerts only
  const doc = await loadAppDevices(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const evt = { live: "update", since, at: Date.now(), name };
  const msgs = [];
  for (const [id, d] of Object.entries(doc.devices)) {
    const key = ticketState(d, nowSec).paid ? await deviceKey(env, id, d) : null;
    if (!key) continue;
    const la = await liveMessage(evt, d, key, { live: { failing, priority } }, nowSec);
    if (la) msgs.push({ ...la, d: id });
  }
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: true });
}

// Maintenance began while the outage card is up (maint.js): it goes at once, with no alert. If the server is still
// down when the window ends, the normal Down alert starts a new one. `dismiss` is now: the card never says "back",
// which it isn't.
export async function liveDismiss(env, { name, since }) {
  if (sender) return 0;
  const doc = await loadAppDevices(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const secs = Math.floor(since / 1000);
  const msgs = [];
  for (const [id, d] of Object.entries(doc.devices)) {
    const key = ticketState(d, nowSec).paid ? await deviceKey(env, id, d) : null;
    if (!key || !d.activity || outageSecs(d.activity.outageId) !== secs) continue;
    const sealed = await seal(key, { server: name, detail: "Staying quiet" });
    msgs.push({ d: id, field: "activity", m: { id: "", ticket: d.ticket, token: d.activity.token, env: d.env, type: "liveactivity", priority: 10,
      expires: nowSec + 3600, activity: { event: "end", timestamp: nowSec, state: { phase: "down", since: secs, checked: nowSec, sealed }, dismiss: nowSec } } });
  }
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: true });
  return msgs.length;
}

/* ------------------------------- the outage card for a site or exit node */

// App 1.1: the same outage card (the same message type
// and attributes, so push-to-start works as it does for the server) for a
// site or server down (a16) and for the exit node a device goes out through
// (a9's offline). What's new rides in the sealed words only: `kind` ("site" or
// "exit"; none is the server's), `server` the site's or exit node's name,
// `count` the sites down when more than one, and `from` when the first of them
// is no longer the card's start.
//   - Only to a device whose app knows `islands` (Pingaling-Knows), so a 1.0
//     app, or a 1.1 build from before, never gets one; and Alerts only, as
//     the server's card.
//   - One card a device: the server's outage wins (its own card, a1's), and
//     ends any of these; a card already showing keeps going while its own
//     outage lasts; else the exit node's, else the sites'.
//   - A site counts once a16 said it down (two missed checks), until its
//     back; an exit node once a9 said it offline, until it's back or the
//     device stops going out through it (its own Tailscale's `x`, kept with
//     the helper's report, for the tailnet node the app said it is: `node`).
//   - Nothing starts during maintenance: the cards end when it begins
//     (islandDismiss), and it is forgotten here without a push.
// Kept in state.islands, {deviceId: {k, s, t, n, d, c?, f?, x?}}: the kind,
// the card's start (its content-state `since`, which names it), the
// tick it started on, the name, the detail, the count, the first site's own
// start and the exit node's id. Written only when a card starts, changes or ends.
// `state.islandsOver`, the same by device with `u` (when it ended) and `b` (it was back): a card that ended before its
// token came, for endLateCard; kept 8 hours, a Live Activity's longest.
export const ISLANDS = "islands";
const LATE_S = 8 * 3600;
const ISLAND_RELEVANCE = 100;
const secs = (ms) => Math.floor(Number(ms) / 1000);
const inSendTo = (to, id) => to === "all" || (to instanceof Set ? to.has(id) : !!to && to === id);

// "Not answering", or which ones: "Blog and Shop not answering", three by name, then "and 2 more". One that answers
// without the words its page must say (watcher 1.3.36, `says`): "Its words are missing".
export function sitesDetail(sites) {
  if (sites.length < 2) return sites[0] && sites[0].says ? "Its words are missing" : "Not answering";
  const names = sites.map((s) => s.name);
  const shown = names.length <= 3 ? names : [...names.slice(0, 2), `${names.length - 2} more`];
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]} not answering`;
}

// The card a device should hold now, or null. `was`: the one it holds.
function islandWant(id, d, plan, was) {
  if (plan.serverDown || plan.quiet) return null;
  const sites = plan.sitesFor(d) ? plan.sites : [];
  const site = sites.length && inSendTo(plan.siteTo, id)
    ? { k: "site", s: secs(sites[0].since), n: sites[0].name, d: sitesDetail(sites), c: sites.length, f: secs(sites[0].since) } : null;
  const node = d.node && plan.nodes[d.node];
  const via = node && node.online && node.x ? String(node.x) : "";
  const ex = via && plan.exits[via] && inSendTo(plan.exitTo, id)
    ? { k: "exit", s: secs(plan.exits[via].since), n: plan.exits[via].name, d: `This ${baseLabel(d.label)}'s exit node is offline`, x: via } : null;
  if (was && was.k === "site" && site) return { ...site, s: was.s, t: was.t };
  if (was && was.k === "exit" && ex && ex.x === was.x) return { ...ex, s: was.s, t: was.t };
  return ex || site;
}

// What the card's words seal: the name, the detail, and what's new in 1.1.
const islandWords = (c, detail = c.d) => ({ server: c.n, detail, kind: c.k, ...(c.c > 1 ? { count: c.c } : {}), ...(c.f && c.f !== c.s ? { from: c.f } : {}) });
const sameCard = (a, b) => a.n === b.n && a.d === b.d && (a.c || 0) === (b.c || 0) && (a.f || 0) === (b.f || 0);

// Once a tick (the public cron, after the sites): each device's card started,
// updated (at once when what it says changes, else every third check at
// priority 5, as the server's) or ended. `plan`:
//   serverDown  the server's own outage: its card has the floor
//   quiet       maintenance is on
//   sites       [{id, name, since}] a16 said down and not back, oldest first
//   sitesPaused one that was down was paused this tick (1.3.6)
//   sitesFor    (device) => whether its app shows sites
//   siteTo      a16's Send to (appTargets), null when the row is off
//   exits       {id: {name, since}} a9 said offline
//   exitTo      a9's Send to, null when off
//   nodes       the merged tailnet nodes, for each one's `online` and `x`
export async function islandCards(env, state, plan, now = Date.now()) {
  if (sender) return;
  const memo = state.islands && typeof state.islands === "object" ? state.islands : {};
  const over = { ...(state.islandsOver || {}) };
  for (const [id, c] of Object.entries(over)) if (!c || !(secs(now) - Number(c.u) < LATE_S)) delete over[id];
  const keepOver = () => { if (Object.keys(over).length) state.islandsOver = over; else delete state.islandsOver; };
  // Nothing open and no card held: no read.
  if (!Object.keys(memo).length && (plan.serverDown || plan.quiet || (!plan.sites.length && !Object.keys(plan.exits).length))) return keepOver();
  const doc = await loadAppDevices(env);
  const nowSec = secs(now);
  const next = {};
  const msgs = [];
  for (const [id, d] of Object.entries(doc.devices)) {
    const was = memo[id] && typeof memo[id] === "object" ? memo[id] : null;
    const paid = ticketState(d, nowSec).paid && deviceKnows(d, ISLANDS) && !!d.w;
    const want = paid ? islandWant(id, d, plan, was) : null;
    const kept = !!(was && want && want.k === was.k && want.s === was.s);
    const key = paid && (was || want) ? await deviceKey(env, id, d) : null;
    const own = was && d.activity && outageSecs(d.activity.outageId) === was.s ? d.activity.token : null;
    const toCard = (activity, priority, expires) => msgs.push({ d: id, field: "activity", m: { id: "", ticket: d.ticket, token: own, env: d.env,
      type: "liveactivity", priority, expires: nowSec + expires, activity: { event: activity.event, timestamp: nowSec, ...activity.rest } } });
    if (was && !kept) {
      // Over: back (the site answers, the exit node is online again) ends it green, as the server's Back online
      // does; anything else (the server down, maintenance, the device off that exit node, the row off) at once.
      // Maintenance ended it when it began (islandDismiss): nothing more is sent.
      // A site paused while down (plan.sitesPaused) isn't back: its card just ends.
      const back = !plan.serverDown && !plan.quiet && (was.k === "site" ? !plan.sites.length && !plan.sitesPaused
        : !plan.exits[was.x] && !!plan.nodes[was.x] && !!plan.nodes[was.x].online);
      // An exit node was back when it came online, not now, once it has stayed on 5 minutes (1.3.47), as a9 says it.
      const on = back && was.k === "exit" ? secs(plan.nodes[was.x].since) : NaN;
      const until = on > was.s && on < nowSec ? on : nowSec;
      if (own && key && !plan.quiet) toCard(await islandEnd(key, was, back, until, nowSec), 10, 3600);
      else if (!own && key) over[id] = { ...was, u: until, ...(back ? { b: true } : {}) };
    }
    if (!want || !key) continue;
    if (!kept) {
      if (!d.start) continue;
      const c = { ...want, t: nowSec };
      const sealed = await seal(key, islandWords(c));
      msgs.push({ d: id, field: "start", m: { id: "", ticket: d.ticket, token: d.start, env: d.env, type: "liveactivity", priority: 10,
        expires: nowSec + 8 * 3600, activity: { event: "start", timestamp: nowSec, attributes: { watcher: d.w },
          state: { phase: "down", since: c.s, checked: nowSec, sealed }, stale: nowSec + LA_STALE_S, relevance: ISLAND_RELEVANCE } } });
      next[id] = c;
      // This outage again: not over. Another one's record stays, for its late token (lateCard).
      if (over[id] && over[id].s === c.s) delete over[id];
      continue;
    }
    next[id] = want;
    // The same card: what it says moved (at once), or every third check (the heartbeat).
    const moved = !sameCard(was, want);
    const beat = Math.round((nowSec - (Number(want.t) || nowSec)) / 300);
    if (own && (moved || (beat > 0 && beat % 3 === 0))) {
      const sealed = await seal(key, islandWords(want));
      toCard({ event: "update", rest: { state: { phase: "down", since: want.s, checked: nowSec, sealed }, stale: nowSec + LA_STALE_S } }, moved ? 10 : 5, 3600);
    }
  }
  if (Object.keys(next).length) state.islands = next;
  else delete state.islands;
  keepOver();
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: true });
}

// A card's last push: green and back since `until`, or gone at once as it was.
async function islandEnd(key, c, back, until, nowSec) {
  const sealed = await seal(key, islandWords(c, back ? (c.k === "site" ? "Answering again" : "Online again") : c.d));
  return { event: "end", rest: back
    ? { state: { phase: "up", since: c.s, until, checked: nowSec, sealed }, dismiss: nowSec + LA_STALE_S }
    : { state: { phase: "down", since: c.s, checked: nowSec, sealed }, dismiss: nowSec } };
}

// A card's token that came after its outage was over (1.3.47; the phone was asleep or off the internet, say): the end
// went to nobody, and the card stayed on DOWN until the app was opened. Ended now, and only on a record that says so:
// the server's outage in the history, a site's or exit node's in `islandsOver`, never just "nothing is down", which a
// state a few seconds old says of an outage that has just begun. → {s, past | over}, or null.
export function lateCard(state, id, outageId) {
  const s = outageSecs(outageId), held = state.islands && state.islands[id];
  if (sender || (held && held.s === s) || (state.core && state.core.down && secs(state.core.firstFailAt || state.core.since) === s)) return null;
  const past = (state.history || []).find((h) => h.kind === "core" && secs(h.at - h.ms) === s);
  const over = state.islandsOver && state.islandsOver[id] && state.islandsOver[id].s === s ? state.islandsOver[id] : null;
  return past || over ? { s, past, over } : null;
}

// → whether one was sent. Sent once, not held for later: the app ends it too, the next time it opens. Its field is its
// own, so a token Apple calls gone never takes the card that is up now with it.
export async function endLateCard(env, ctx, id, token, { s, past, over }, name) {
  const doc = await loadAppDevices(env);
  const d = doc.devices[id], nowSec = secs(Date.now());
  if (!d || !ticketState(d, nowSec).paid) return false;
  const key = await deviceKey(env, id, d);
  if (!key) return false;
  const until = past ? secs(past.at) : 0;
  const end = over ? await islandEnd(key, over, !!over.b, Number(over.u), nowSec)
    : { event: "end", rest: { state: { phase: "up", since: s, until, checked: nowSec, sealed: await seal(key, { server: name, detail: "All checks passing." }) }, dismiss: nowSec + LA_STALE_S } };
  await deliver(env, ctx, doc, [{ d: id, field: "late", m: { id: "", ticket: d.ticket, token, env: d.env, type: "liveactivity", priority: 10,
    expires: nowSec + 3600, activity: { event: end.event, timestamp: nowSec, ...end.rest } } }], { hold: false });
  return true;
}

// Maintenance began (maint.js): every site and exit-node card goes at once, as the server's does (liveDismiss).
// The tick then forgets them without a push. → how many were sent.
export async function islandDismiss(env, held) {
  if (sender || !held || typeof held !== "object" || !Object.keys(held).length) return 0;
  const doc = await loadAppDevices(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const msgs = [];
  for (const [id, c] of Object.entries(held)) {
    const d = doc.devices[id];
    if (!d || !c || !d.activity || outageSecs(d.activity.outageId) !== c.s || !ticketState(d, nowSec).paid) continue;
    const key = await deviceKey(env, id, d);
    if (!key) continue;
    const sealed = await seal(key, islandWords(c, "Staying quiet"));
    msgs.push({ d: id, field: "activity", m: { id: "", ticket: d.ticket, token: d.activity.token, env: d.env, type: "liveactivity", priority: 10,
      expires: nowSec + 3600, activity: { event: "end", timestamp: nowSec, state: { phase: "down", since: c.s, checked: nowSec, sealed }, dismiss: nowSec } } });
  }
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: true });
  return msgs.length;
}

/* ------------------------------------------------- the install card */

// the install card moves at each new step and ends with the job,
// one push each to the device that started it (it holds the card's token),
// Alerts only, sealed like the outage card. What changes the card: a step
// after the helper's start (it backs up at once), or the end. So an install
// or a roll back that goes well is 4 pushes (back up, install or put back,
// check, the end), and an install whose check fails 5 (its own rollback).
export const JOB_CARD_STALE_S = 5 * 60;      // no new step for this long: the card says when it last heard
export const JOB_CARD_DISMISS_S = 5 * 60;    // a finished card stays this long
export const jobCardKey = (v) => !v ? "" : v.state === "running" ? (v.step && v.step !== "start" ? `running:${v.step}` : "")
  : v.state === "done" || v.state === "failed" ? v.state : "";

// The job as the app draws it (onetap.js jobView) to each device whose card
// is this job's; `to`, one device id only. → how many were sent.
export async function jobCards(env, view, { to = null, ctx = null } = {}) {
  if (sender || !view || !jobCardKey(view)) return 0;
  const doc = await loadAppDevices(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const end = view.state === "done" || view.state === "failed";
  const msgs = [];
  for (const [id, d] of Object.entries(doc.devices)) {
    if ((to && id !== to) || !d.job || d.job.jobId !== view.id || !d.ticket || !ticketState(d, nowSec).paid) continue;
    const key = await deviceKey(env, id, d);
    if (!key) continue;
    const sealed = await seal(key, { ...(end && view.detail ? { detail: view.detail } : {}), ...(view.backup && view.backup.size ? { size: view.backup.size } : {}) });
    const state = { state: view.state, ...(view.step ? { step: view.step } : {}), at: nowSec, sealed };
    msgs.push({ d: id, field: "job", m: { id: "", ticket: d.ticket, token: d.job.token, env: d.env, type: "liveactivity", priority: 10,
      expires: nowSec + (end ? 1800 : 600),
      activity: { event: end ? "end" : "update", timestamp: nowSec, state, ...(end ? { dismiss: nowSec + JOB_CARD_DISMISS_S } : { stale: nowSec + JOB_CARD_STALE_S }) } } });
  }
  if (!msgs.length) return 0;
  const res = await deliver(env, ctx || (tick && tick.ctx), doc, msgs, { hold: true });
  return res.filter((r) => r.ok).length;
}

// Batches of at most 10 messages and 15 KB.
function batches(msgs) {
  const out = [];
  let cur = [], bytes = 0;
  for (const x of msgs) {
    const n = enc.encode(JSON.stringify(x.m)).length + 1;
    if (cur.length && (cur.length >= BATCH || bytes + n > BATCH_BYTES)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(x);
    bytes += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

// POST the messages to the relay and act on each result:
// ok, done; gone deletes that token (the whole device for its apns token);
// retry holds it in the outbox; anything else is kept on the device as its
// last refusal until the next success, and logged. `msgs`: [{m, d, field}].
// Returns one {field, ok, reason, status, retry} per message, in order.
async function deliver(env, ctx, doc, msgs, { hold = true } = {}) {
  const out = [];
  let dirty = false;
  for (const batch of batches(msgs)) {
    batch.forEach((x, j) => { x.m.id = `m${j + 1}`; });
    let results = null;
    try {
      const res = await fetch(`${relayOrigin(env)}/v1/send`, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": conf().ua },
        body: JSON.stringify({ v: 1, messages: batch.map((x) => x.m) }),
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
      });
      if (res.status === 200) {
        const body = await res.json().catch(() => null);
        results = body && Array.isArray(body.results) ? body.results : null;
      } else if (res.status < 500) {
        // A whole-request refusal from the relay itself (400 or 413, with its
        // JSON error) is this watcher's bug, not an outage. Anything else
        // under 500 never reached the relay (1.0.10: a challenge page in front
        // of its domain, a 404 where no relay is): held and retried like an
        // outage, so the Alerts tile says so instead of the alert being lost.
        const body = await res.json().catch(() => null);
        if ((res.status === 400 || res.status === 413) && body && typeof body.error === "string") {
          console.error(`relay: HTTP ${res.status}`);
          for (const x of batch) out.push({ field: x.field, ok: false, reason: `relay_${res.status}`, status: res.status, retry: false });
          continue;
        }
        console.error(`relay: HTTP ${res.status}, not the relay's own answer`);
      }
    } catch (err) {
      console.error(`relay: ${err.name === "TimeoutError" ? "no answer" : err.message || err}`);
    }
    if (!results) {
      if (hold) await outboxAdd(env, batch.map((x) => ({ d: x.d, m: x.m, ...(x.field === "job" ? { f: "job" } : {}) })), ctx);
      for (const x of batch) out.push({ field: x.field, ok: false, reason: "relay_unreachable", retry: true });
      continue;
    }
    const retry = [];
    batch.forEach((x, j) => {
      const r = results.find((y) => y && y.id === x.m.id) || results[j] || { ok: false, reason: "no_result" };
      const d = doc.devices[x.d];
      out.push({ field: x.field, ok: !!r.ok, reason: r.ok ? "" : String(r.reason || r.status || "refused"), status: r.status, retry: !!r.retry });
      if (r.ok) {
        if (d && d.fail && x.field === "apns") { delete d.fail; dirty = true; }
      } else if (r.gone) {
        if (x.field === "apns") {
          if (d) {
            delete doc.devices[x.d]; dirty = true;
            // Named while alerts reach nobody (reachModel), on the same write.
            if (isPublic(env)) doc.dropped = [...(doc.dropped || []).filter((g) => g.label !== d.label), { label: d.label, at: Date.now() }].slice(-DROPPED_MAX);
          }
        }
        else if (d && d[x.field]) { delete d[x.field]; dirty = true; }
      } else if (r.retry) {
        retry.push({ d: x.d, m: x.m, ...(x.field === "job" ? { f: "job" } : {}) });
      } else if (d && x.field === "apns") {
        const fail = { reason: String(r.reason || r.status), at: Date.now() };
        if (!d.fail || d.fail.reason !== fail.reason) { d.fail = fail; dirty = true; }
        console.log(`relay refused an alert: ${r.status} ${r.reason}`);
      }
    });
    if (retry.length && hold) await outboxAdd(env, retry, ctx);
  }
  if (dirty) await saveAppDevices(env, doc);
  const dropped = msgs.map((x) => x.d).filter((id, i, a) => id && a.indexOf(id) === i && !doc.devices[id]);
  if (dropped.length) { await forgetInSendTo(env, dropped); await forgetKeys(env, dropped); }
  return out;
}

// A device Apple called gone leaves every Send to as DELETE would take it.
// Written only when a row named it.
async function forgetInSendTo(env, ids) {
  try {
    const raw = await env.STATE.get("settings", "json");
    if (!raw || !raw.alerts) return;
    let changed = false;
    for (const a of Object.values(raw.alerts)) {
      if (!a || typeof a.chan !== "string") continue;
      const next = a.chan.split(",").filter((c) => c && !ids.some((id) => c === `app:${id}`)).join(",");
      if (next !== a.chan) { a.chan = next; changed = true; }
    }
    if (changed) await env.STATE.put("settings", JSON.stringify(raw));
  } catch (err) {
    console.error(`settings, dropping a gone device: ${err.message || err}`);
  }
}

/* ------------------------------------------------------------- outbox */

const sameSlot = (a, b) => a.d === b.d && a.m.type === b.m.type &&
  (a.m.type === "alert" ? !!a.m.collapse && a.m.collapse === b.m.collapse
    : a.m.type === "liveactivity" ? a.m.token === b.m.token
      : a.m.type === "widgets" || a.m.type === "controls");

async function loadOutbox(env) {
  try {
    const raw = await env.STATE.get(OUTBOX_KEY, "json");
    return raw && Array.isArray(raw.items) ? raw.items : [];
  } catch { return []; }
}

// a new message with the same device and collapse ID replaces a held
// one (a held Server down is replaced by the Back online that answers it); a
// Live Activity event replaces older ones for the same card; widget and
// control pushes keep the newest per device. Expired ones go; the oldest go
// first when full. "Now or never" (expires 0) is never held.
export async function outboxAdd(env, items, ctx) {
  const nowSec = Math.floor(Date.now() / 1000);
  let list = (await loadOutbox(env)).filter((x) => x.m.expires > nowSec);
  const wasEmpty = !list.length;
  for (const it of items) {
    if (!it.m.expires) continue;
    list = list.filter((x) => !sameSlot(x, it));
    // `f: "job"`: the install card's, whose token is the device's `job.token`.
    list.push({ d: it.d, m: it.m, ...(it.f ? { f: it.f } : {}), first: Date.now(), tries: 1 });
  }
  list = list.slice(-OUTBOX_MAX);
  await env.STATE.put(OUTBOX_KEY, JSON.stringify({ v: 1, items: list }));
  // Retried 5 seconds after the first failure, then once per tick.
  if (wasEmpty && ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(new Promise((r) => setTimeout(r, 5000)).then(() => flushOutbox(env)).catch(() => {}));
  }
}

// Every tick, before anything new: what is held, in the order it was made,
// with each device's current ticket and token. No read past the empty doc's,
// and one write when it changes.
export async function flushOutbox(env) {
  const list = await loadOutbox(env);
  if (!list.length) return { sent: 0, held: 0 };
  const nowSec = Math.floor(Date.now() / 1000);
  const doc = await loadAppDevices(env);
  const live = [];
  for (const x of list) {
    const d = doc.devices[x.d];
    if (!d || !(x.m.expires > nowSec)) continue;
    const field = x.f === "job" ? "job" : x.m.type === "alert" || x.m.type === "background" ? "apns"
      : x.m.type === "liveactivity" ? (x.m.activity && x.m.activity.event === "start" ? "start" : "activity") : x.m.type;
    const token = field === "activity" || field === "job" ? d[field] && d[field].token : d[field];
    if (!token || !d.ticket) continue;
    // A held step of an earlier job never reaches the next job's card.
    if (field === "job" && token !== x.m.token) continue;
    live.push({ ...x, field, m: { ...x.m, ticket: d.ticket, token } });
  }
  const res = await deliver(env, null, doc, live.map((x) => ({ m: x.m, d: x.d, field: x.field })), { hold: false });
  const keep = live.filter((x, i) => !res[i].ok && (res[i].retry || RETRY_REASONS.test(res[i].reason)))
    .map(({ field, ...x }) => ({ ...x, tries: (x.tries || 1) + 1 }));
  await env.STATE.put(OUTBOX_KEY, JSON.stringify({ v: 1, items: keep }));
  return { sent: res.filter((r) => r.ok).length, held: keep.length };
}

/* ------------------------------------------- widgets, controls, nudges */

// a widget push when what the widgets show changes, a
// control push when the Check now label changes; at most once a tick, only
// to devices with Alerts and that token. `seen` is what the last push was
// for (state.appSurf); the answer is the new one, or `seen` unchanged.
// `now`: the server's status, devices online and total, exit nodes up and
// in all, what's open (the server or each watched exit node, plus each site
// down), updates, and since 1.1.1 the sites down, slow and in all (the cron
// calls this after the sites are checked, so a site's change is pushed on
// the tick it happens).
export async function surfacePushes(env, seen, now) {
  if (sender) return seen;
  const doc = await loadAppDevices(env);
  const devs = Object.entries(doc.devices).filter(([, d]) => (d.widgets || d.controls) && ticketState(d).paid);
  if (!devs.length) return seen;
  const sites = now.sites || { down: 0, slow: 0, total: 0 };
  const w = [now.status, now.online, now.total, now.exitsOn, now.exits, now.open, now.updates, sites.down, sites.slow, sites.total].join("|");
  const label = now.open ? `${now.open} down` : "All up";
  // The first look only learns: nothing has changed for a widget yet.
  if (!seen) return { w, c: label };
  const prev = seen;
  if (prev.w === w && prev.c === label) return seen;
  const nowSec = Math.floor(Date.now() / 1000);
  const p = (prev.w || "").split("|");
  // A memo from before 1.1.1 has no site counts: none down then.
  const urgent = p[0] !== String(now.status) || p[3] !== String(now.exitsOn) || (p[7] || "0") !== String(sites.down);
  const msgs = [];
  for (const [id, d] of devs) {
    if (prev.w !== w && d.widgets) msgs.push({ d: id, field: "widgets", m: { id: "", ticket: d.ticket, token: d.widgets, env: d.env, type: "widgets", priority: urgent ? 10 : 5, expires: nowSec + 3600 } });
    if (prev.c !== label && d.controls) msgs.push({ d: id, field: "controls", m: { id: "", ticket: d.ticket, token: d.controls, env: d.env, type: "controls", priority: 10, expires: nowSec + 3600 } });
  }
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: true });
  return { w, c: label };
}

// From the daily run, which is once a day, so no memo is kept for the
// nudge: a background push to a device whose paid ticket has under 14 days
// left, so it renews; the relay's "Alerts paused" notice to one whose ticket
// ran out, within the relay's 30-day grace. In public only
// twice: on the first daily run after it ran
// out and six days after that, the device's `paused` memo {x, n, at} saying
// which were sent (one devices write each); the relay sends it silently. A
// refunded device has no paid ticket left (the app sends `ticket: null`),
// so it gets none. The personal edition's daily notice is as it was.
const PAUSED_AGAIN_S = 6 * 86400 - 3600;   // the daily run drifts with the zone's clock changes
export async function dailyNudges(env) {
  if (sender) return;
  const doc = await loadAppDevices(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const pub = isPublic(env);
  const msgs = [];
  let memo = false;
  for (const [id, d] of Object.entries(doc.devices)) {
    const t = d.ticket ? ticketInfo(d.ticket) : null;
    if (!t || t.k !== "a" || !d.apns) continue;
    if (nowSec <= t.x && t.x - nowSec < RENEW_NUDGE_S) {
      msgs.push({ d: id, field: "apns", m: { id: "", ticket: d.ticket, token: d.apns, env: d.env, type: "background", priority: 5, expires: nowSec + 12 * 3600 } });
    } else if (nowSec > t.x && nowSec <= t.x + GRACE_S) {
      if (pub) {
        const p = d.paused && d.paused.x === t.x ? d.paused : null;
        if (p && (p.n >= 2 || nowSec - p.at < PAUSED_AGAIN_S)) continue;
        d.paused = { x: t.x, n: p ? 2 : 1, at: nowSec };
        memo = true;
      }
      msgs.push({ d: id, field: "apns", m: { id: "", ticket: d.ticket, token: d.apns, env: d.env, type: "notice", priority: 10 } });
    }
  }
  if (memo) await saveAppDevices(env, doc);
  if (msgs.length) await deliver(env, tick && tick.ctx, doc, msgs, { hold: false });
}

/* ------------------------------------------------------- Send to lists */

// An alert row's Send to, in its `chan` comma list: "app" is
// every app device (the default, so a new device is in it by itself);
// "app:<id>" one device. Other entries (email, push, bark) are the personal
// channels'.
export const hasApp = (chan) => String(chan || "").split(",").some((c) => c === "app" || c.startsWith("app:"));
export function appTargets(chan) {
  const list = String(chan || "").split(",").filter(Boolean);
  if (list.includes("app")) return "all";
  const ids = list.filter((c) => c.startsWith("app:")).map((c) => c.slice(4));
  return ids.length ? new Set(ids) : null;
}
export function sendToList(chan, doc) {
  const t = appTargets(chan);
  const ids = deviceList(doc).map((x) => x.id);
  const apps = t === "all" ? ids : t ? ids.filter((id) => t.has(id)) : [];
  return [...apps.map((id) => `app:${id}`), ...String(chan || "").split(",").filter((c) => c && c !== "app" && !c.startsWith("app:"))];
}

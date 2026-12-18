// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Incoming alerts (1.3; docs/toolkit/incoming-alerts.md): a secret
// link another tool posts to (Uptime Kuma, Home Assistant, Proxmox, Beszel,
// Grafana, a script), and the watcher turns what it sent into a pingaling
// alert (a21). Built like check-in links (checkins.js): the app makes a link,
// the secret is in that answer once, and the watcher keeps only its digest.
//
// What it keeps and sends: a title and a message, cleaned (one line, at most
// 80 characters; at most 4 lines and 400 characters; no emoji, no control
// characters), and whether it reads as a recovery. Never the rest of the
// payload, the sender's address, its headers or a URL in it.
//
// Caps, for the relay (each alert is a push the pingaling relay sends) and the
// free plan's 1,000 KV writes a day:
// - the same title and message from one link within 10 minutes is said once;
// - one link: at most 10 an hour;
// - one watcher: at most 20 an hour and 50 a day, all links together.
// Past a cap the sender gets 429 with Retry-After, and nothing is sent. An
// accepted alert costs one KV write (its link's record); a capped hour costs
// at most one more, so the app can say it held some back.
// No import from config.js, which reads its list through validInbox.
import { readCapped } from "./capped.js";
import { clockText } from "./time.js";

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const MAX_INBOX = 10;
export const CAPS = { link: 10, hour: 20, day: 50 };
export const SAME_MS = 10 * MIN;
export const BODY_MAX_BYTES = 16 * 1024;
export const NAME_MAX = 40;
export const TITLE_MAX = 80;
export const TEXT_MAX = 400;
const TEXT_LINES = 4;
const RECENT = 5;
const SECRET_LEN = 24;          // base62, about 143 bits
const SECRET_RE = /^[A-Za-z0-9]{24}$/;
export const ID_RE = /^i[A-Za-z0-9]{8}$/;
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const recKey = (id) => `inbox:${id}`;

function base62(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 248 && s.length < n) s += B62[b % 62];
  return s;
}
export const newSecret = () => base62(SECRET_LEN);

// The tool picked at Add (1.3): the peek and the lists name it even
// when the link has its own name ("House"). Older links have none; the app
// then goes by the name.
export const TOOLS = ["uptime-kuma", "home-assistant", "proxmox", "beszel", "other"];
export const cleanTool = (v) => (typeof v === "string" && TOOLS.includes(v) ? v : null);
export const newId = () => `i${base62(8)}`;

// The secret's digest, the only form of it the watcher keeps (its own prefix,
// so a check-in secret can never pass as an incoming one or the other way).
export async function digestOf(secret) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`pingaling/inbox|${secret}`)));
  return btoa(String.fromCharCode(...h)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Characters that draw nothing or turn the text around (zero-width ones,
// direction marks and overrides, the byte-order mark): dropped, so a sender
// can't make "Up" read as "Down" in a push or the list.
const INVISIBLE_RE = /[\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

// A link's name as typed: trimmed, one line, at most 40 characters; null if empty.
export function cleanName(v) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(INVISIBLE_RE, "").replace(/\s+/g, " ").trim();
  return s ? [...s].slice(0, NAME_MAX).join("") : null;
}

// The config doc's list, as stored (cfg's `inbox`).
export function validInbox(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((l) => l && ID_RE.test(l.id) && typeof l.d === "string" && typeof l.name === "string")
    .slice(0, MAX_INBOX)
    .map((l) => ({ id: l.id, name: l.name, d: l.d, made: Number(l.made) || 0, ...(cleanTool(l.tool) ? { tool: l.tool } : {}) }));
}

/* ------------------------------------------------------------ the words */

// Emoji and their joiners and selectors go: pingaling's alerts carry one
// emoji, at the end of the title, chosen by the watcher.
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200d\ufe0e\ufe0f\u20e3]/gu;
const CTRL_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;
const clip = (s, max) => {
  const cp = [...s];
  return cp.length > max ? `${cp.slice(0, max - 1).join("").trimEnd()}…` : s;
};
export function cleanTitle(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const s = String(v).replace(EMOJI_RE, "").replace(INVISIBLE_RE, "").replace(CTRL_RE, " ").replace(/\s+/g, " ").trim();
  return clip(s, TITLE_MAX);
}
export function cleanText(v) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const lines = String(v).replace(/\r\n?/g, "\n").replace(EMOJI_RE, "").replace(INVISIBLE_RE, "").replace(CTRL_RE, " ").split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const kept = lines.slice(0, TEXT_LINES);
  let s = kept.join("\n");
  if (lines.length > TEXT_LINES) s += "…";
  return clip(s, TEXT_MAX);
}

// Words that read as good news: the alert is a quiet one (passive, ✅).
const GOOD = /^(up|ok|okay|resolved|recovered|recovery|success|succeeded|healthy|online|good|info|information|notice|normal|cleared?|pass(ed)?)$/i;
const levelWord = (v) => (typeof v === "string" && GOOD.test(v.trim()) ? "passive" : null);
// ntfy's 1 to 5 (or its words): 1 and 2 are quiet.
function levelOfPriority(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim().toLowerCase();
  if (["1", "2", "min", "low"].includes(s)) return "passive";
  return null;
}
const firstString = (o, keys) => {
  for (const k of keys) {
    const v = o[k];
    if ((typeof v === "string" && v.trim()) || typeof v === "number") return v;
  }
  return "";
};
const TITLE_KEYS = ["title", "subject", "summary", "alertname", "event", "name", "heading"];
const TEXT_KEYS = ["message", "body", "text", "msg", "description", "content", "details", "detail", "value"];
const LEVEL_KEYS = ["status", "severity", "level", "state", "type"];

// Uptime Kuma's webhook (its JSON preset): {heartbeat: {status, msg}, monitor: {name, …}, msg}.
// 0 down, 1 up, 2 pending, 3 maintenance. Its test has heartbeat and monitor null and only msg.
function fromKuma(o) {
  const hb = o.heartbeat, mon = o.monitor;
  if (!hb || typeof hb !== "object" || !mon || typeof mon !== "object") return null;
  const name = cleanTitle(mon.name) || "monitor";
  const status = Number(hb.status);
  const word = { 0: "Down", 1: "Up", 2: "Pending", 3: "Maintenance" }[status] || "Alert";
  return { title: `${word} · ${name}`, body: cleanText(hb.msg), level: status === 1 || status === 3 ? "passive" : "active", key: `m:${name}`, from: "kuma" };
}

// Prometheus Alertmanager's webhook (Grafana's has title and message too, which the generic read takes first).
function fromAlertmanager(o) {
  if (!Array.isArray(o.alerts) || !(o.commonLabels || o.commonAnnotations)) return null;
  const labels = o.commonLabels && typeof o.commonLabels === "object" ? o.commonLabels : {};
  const ann = o.commonAnnotations && typeof o.commonAnnotations === "object" ? o.commonAnnotations : {};
  const first = (o.alerts[0] && typeof o.alerts[0] === "object" ? o.alerts[0] : {});
  const fa = first.annotations && typeof first.annotations === "object" ? first.annotations : {};
  const what = cleanTitle(ann.summary || labels.alertname || fa.summary || "alert");
  const resolved = String(o.status || "").toLowerCase() === "resolved";
  const n = o.alerts.length;
  return {
    title: `${resolved ? "Resolved" : "Firing"} · ${what}${n > 1 ? ` (${n})` : ""}`,
    body: cleanText(ann.description || fa.description || fa.summary || ""),
    level: resolved ? "passive" : "active", key: `a:${labels.alertname || what}`, from: "alertmanager",
  };
}

// Any JSON object: the first title-ish and message-ish strings, and a status-ish word.
function fromObject(o) {
  const title = cleanTitle(firstString(o, TITLE_KEYS));
  const body = cleanText(firstString(o, TEXT_KEYS));
  let level = null;
  for (const k of LEVEL_KEYS) if (!level) level = levelWord(o[k]);
  level ||= levelOfPriority(o.priority);
  return { title, body, level: level || "active", key: null, from: "json" };
}

// What was sent, as {title, body, level, key, from}, or null when there is
// nothing to say. `type`: the content type; `text`: the body as text;
// `header(name)`: a request header; `query`: the URL's search params.
// Plain text is the message, with ntfy's Title and Priority headers (or
// ?title= and ?priority=), so a tool that speaks ntfy can post here too.
export function readAlert({ type = "", text = "", header = () => null, query = new URLSearchParams() } = {}) {
  const ct = String(type).toLowerCase();
  let obj = null;
  const t = String(text || "");
  if (ct.includes("json") || /^\s*\{/.test(t)) {
    try { const v = JSON.parse(t); if (v && typeof v === "object" && !Array.isArray(v)) obj = v; } catch { /* plain text, then */ }
  } else if (ct.includes("application/x-www-form-urlencoded")) {
    const p = new URLSearchParams(t);
    // Uptime Kuma's form preset sends its JSON as `data`.
    if (p.has("data")) { try { const v = JSON.parse(p.get("data")); if (v && typeof v === "object" && !Array.isArray(v)) obj = v; } catch { /* fields, then */ } }
    obj ||= Object.fromEntries(p);
    // `curl -d 'words'` (ntfy's habit) sends plain words as a form: with no field we know, they're the message.
    if (!fromKuma(obj) && !fromAlertmanager(obj)) { const f = fromObject(obj); if (!f.title && !f.body) obj = null; }
  }
  let out;
  if (obj) out = fromKuma(obj) || fromAlertmanager(obj) || fromObject(obj);
  else {
    const h = (n) => header(n) || "";
    out = {
      title: cleanTitle(h("title") || h("x-title") || h("t") || query.get("title") || ""),
      body: cleanText(t),
      level: levelOfPriority(h("priority") || h("x-priority") || h("p") || query.get("priority")) || "active",
      key: null, from: "text",
    };
  }
  // A query's title fills in for a JSON body that has none.
  if (!out.title && query.get("title")) out.title = cleanTitle(query.get("title"));
  if (!out.title && !out.body) return null;
  return out;
}

/* ------------------------------------------------------------ the caps */

const cleanRec = (r) => ({
  w: Array.isArray(r && r.w) ? r.w.map(Number).filter((x) => Number.isFinite(x) && x > 0).slice(-CAPS.day) : [],
  last: Array.isArray(r && r.last) ? r.last.filter((x) => x && Number.isFinite(x.at) && typeof x.t === "string" && typeof x.b === "string").slice(0, RECENT) : [],
  capped: Number(r && r.capped) || 0,
});

export async function loadRec(env, id) {
  try { return cleanRec(await env.STATE.get(recKey(id), "json")); } catch { return cleanRec(null); }
}

// Whether this one goes out: {ok, why?, retryAfter? (seconds), rec?: the record to write}.
// `recs`: every link's record, in the list's order; `i`: this link's.
// `quiet`: maintenance (one kept quietly then is a repeat only while it lasts).
// A repeat is the same words as the newest one said for the same thing (the
// tool's key, else the newest of all): Down, Up, Down again is news, said.
// Good news that closes the newest problem for its key (Up after Down) goes
// past the link's and the hour's caps, so a Down is never left standing; the
// day's cap still holds.
export function admit(recs, i, msg, now = Date.now(), { quiet = false } = {}) {
  const all = recs.map(cleanRec);
  const mine = all[i];
  const prev = msg.key ? mine.last.find((x) => x.k === msg.key) : mine.last[0];
  if (prev && now - prev.at < SAME_MS && prev.t === msg.title && prev.b === msg.body && (prev.l || "active") === msg.level && (!prev.q || quiet)) {
    return { ok: false, why: "same" };
  }
  const closes = !!msg.key && msg.level === "passive" && !!prev && (prev.l || "active") === "active";
  const inHour = (x) => now - x < HOUR && now >= x;
  const inDay = (x) => now - x < DAY && now >= x;
  const wait = (times, span) => Math.max(1, Math.ceil((Math.min(...times) + span - now) / 1000));
  const linkHour = mine.w.filter(inHour);
  const hour = all.flatMap((r) => r.w.filter(inHour));
  const day = all.flatMap((r) => r.w.filter(inDay));
  let why = null, retryAfter = 0;
  if (!closes && linkHour.length >= CAPS.link) { why = "link"; retryAfter = wait(linkHour.slice(-CAPS.link), HOUR); }
  else if (!closes && hour.length >= CAPS.hour) { why = "hour"; retryAfter = wait(hour.sort((a, b) => a - b).slice(-CAPS.hour), HOUR); }
  else if (day.length >= CAPS.day) { why = "day"; retryAfter = wait(day.sort((a, b) => a - b).slice(-CAPS.day), DAY); }
  if (why) {
    // Said in the app ("Held back at …"), written at most once an hour per link.
    const rec = now - mine.capped >= HOUR ? { ...mine, capped: now } : null;
    return { ok: false, why, retryAfter, rec };
  }
  const entry = { at: now, t: msg.title, b: msg.body, ...(msg.level === "passive" ? { l: "passive" } : {}), ...(msg.key ? { k: msg.key } : {}) };
  return { ok: true, rec: { ...mine, w: [...mine.w.filter(inDay), now].slice(-CAPS.day), last: [entry, ...mine.last].slice(0, RECENT) } };
}

/* ------------------------------------------------------------- the route */

const plain = (status, text, headers = {}) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers } });

// POST or PUT /in/<secret>: 204 when it's said (or was just said), 429 past
// a cap, 400 with nothing to say, 413 over 16 KB, 405 for GET and the rest
// on a real link (a link preview never sends an alert), and the same flat
// 404 for every wrong guess. null for a path that isn't /in/.
// `send(link, msg, {quiet})` makes the alert (index.js sendInbox); `quiet`:
// maintenance, so it is kept for the app but not pushed.
export async function inboxRoute(env, request, url, { links, demo = false, quiet = false, send } = {}) {
  const path = url.pathname;
  if (path !== "/in" && !path.startsWith("/in/")) return null;
  const none = () => plain(404, "Not found.\n");
  const m = /^\/in\/([^/]+)\/?$/.exec(path);
  if (!m || !SECRET_RE.test(m[1]) || demo) return none();
  const d = await digestOf(m[1]);
  const list = links || [];
  const i = list.findIndex((l) => l.d === d);
  if (i < 0) return none();
  const link = list[i];
  if (request.method !== "POST" && request.method !== "PUT") return plain(405, "This link takes POST or PUT.\n", { allow: "POST, PUT" });
  const len = Number(request.headers.get("content-length") || 0);
  if (len > BODY_MAX_BYTES) return plain(413, `At most ${BODY_MAX_BYTES / 1024} KB.\n`);
  let buf;
  try { buf = await readCapped(request, BODY_MAX_BYTES); } catch { return plain(400, "Couldn't read that.\n"); }
  if (!buf) return plain(413, `At most ${BODY_MAX_BYTES / 1024} KB.\n`);
  const msg = readAlert({
    type: request.headers.get("content-type") || "",
    text: new TextDecoder().decode(buf),
    header: (n) => request.headers.get(n),
    query: url.searchParams,
  });
  if (!msg) return plain(400, "Nothing to say: send a title or a message.\n");
  const now = Date.now();
  // This link's own record first: a repeat or the link's own cap needs no other read (each post would
  // otherwise read every link's record, up to 10 KV reads, even for a 204 or a 429).
  const own = await loadRec(env, link.id);
  let r = admit([own], 0, msg, now, { quiet });
  if (r.ok || r.why === "hour" || r.why === "day") {
    const recs = await Promise.all(list.map((l, j) => (j === i ? own : loadRec(env, l.id))));
    r = admit(recs, i, msg, now, { quiet });
  }
  if (r.rec) {
    const rec = r.ok && quiet ? { ...r.rec, last: r.rec.last.map((x, j) => (j === 0 ? { ...x, q: 1 } : x)) } : r.rec;
    await env.STATE.put(recKey(link.id), JSON.stringify(rec));
  }
  if (!r.ok) {
    if (r.why === "same") return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
    const words = { link: `This link sends at most ${CAPS.link} alerts an hour.`, hour: `This watcher sends at most ${CAPS.hour} incoming alerts an hour.`, day: `This watcher sends at most ${CAPS.day} incoming alerts a day.` }[r.why];
    return plain(429, `${words} Try again later.\n`, { "retry-after": String(r.retryAfter) });
  }
  if (!quiet && send) {
    try { await send(link, msg); } catch (err) { console.error(`inbox ${link.id}: ${err.name || "send failed"}`); }
  }
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export const dropRec = (env, id) => env.STATE.delete(recKey(id));

/* ------------------------------------------------------------- the event */

// a21's event (alerts.js TYPES): a problem, or good news (passive, ✅). A
// tool's own key (Uptime Kuma's monitor, Alertmanager's alert name) lets Up
// replace Down on the Lock Screen; anything else stands alone.
export function inboxEvent(link, msg, now = Date.now()) {
  return {
    type: msg.level === "passive" ? "inbox.ok" : "inbox.alert",
    id: link.id, name: link.name, t: msg.title, b: msg.body,
    key: msg.key || `t:${now}`,
  };
}

/* ------------------------------------------------------------- the API */

// One link as GET /api/v1/inbox shows it.
export function linkView(link, rec, now = Date.now(), c) {
  const r = cleanRec(rec);
  const today = r.w.filter((x) => now - x < DAY && now >= x).length;
  const at = r.last[0] ? r.last[0].at : null;
  const held = r.capped && now - r.capped < DAY ? r.capped : null;
  const line = held && (!at || held >= at)
    ? `Held some back at ${clockText(held, now, c)}: too many at once.`
    : at ? `Last alert at ${clockText(at, now, c)}. ${today === 1 ? "1 today" : `${today} today`}.`
      : "Waiting for its first alert.";
  return {
    id: link.id, name: link.name, ...(cleanTool(link.tool) ? { tool: link.tool } : {}), made: link.made, at, today, held, line,
    recent: r.last.map((x) => ({ at: x.at, title: x.t, body: x.b, level: x.l || "active", ...(x.q ? { quiet: true } : {}) })),
  };
}

// The examples the app shows under Add, with {url} for the link it keeps
// (the watcher never has the secret again). `pin`: the Docker watcher's own
// certificate, which curl can't check by name.
export function examples(pin) {
  const curl = pin ? `curl -fsS -m 10 -k --pinnedpubkey 'sha256//${pin}'` : "curl -fsS -m 10";
  return [
    { id: "kuma", title: "Uptime Kuma", text: "Settings › Notifications › Setup Notification: type Webhook, Post URL {url}, Request Body \"Preset - application/json\"." },
    { id: "hass", title: "Home Assistant", text: "rest_command:\n  pingaling:\n    url: \"{url}\"\n    method: POST\n    content_type: \"application/json\"\n    payload: '{\"title\": {{ title | tojson }}, \"message\": {{ message | tojson }} }'" },
    { id: "proxmox", title: "Proxmox VE", text: "Datacenter › Notifications › Add › Webhook: Method POST, URL {url}, header Content-Type: application/json, body {\"title\": \"{{ escape title }}\", \"message\": \"{{ escape message }}\", \"severity\": \"{{ severity }}\"}." },
    { id: "script", title: "A script", text: `${curl} -H 'Title: Backup failed' -d 'The nightly backup stopped at step 3.' {url}` },
  ];
}

/* ------------------------------------------------------------- the demo */

// Two made-up links (App Review, 2.1): "Uptime Kuma" and "Home Assistant",
// each with a made-up alert or two. "Demo: send an incoming alert" (POST
// /api/v1/demo/inbox) sends Uptime Kuma's "Down · Shop" through the real
// relay now, and its "Up · Shop" is shown (not pushed) two minutes on.
export const DEMO_LINKS = [
  { id: "iDemoKuma1", name: "Uptime Kuma", tool: "uptime-kuma", d: "", made: 0 },
  { id: "iDemoHass1", name: "Home Assistant", tool: "home-assistant", d: "", made: 0 },
];
export const DEMO_ALERT = { title: "Down · Shop", body: "connect ECONNREFUSED 203.0.113.5:443", level: "active", key: "m:Shop", from: "kuma" };
export function demoRecs(now = Date.now(), c = {}) {
  const asked = Number.isFinite(c.demoInbox) && now >= c.demoInbox && now - c.demoInbox < DAY ? c.demoInbox : null;
  const kuma = [
    { at: now - 26 * HOUR, t: "Up · Photo library", b: "200 - OK", l: "passive" },
    { at: now - 26 * HOUR - 4 * MIN, t: "Down · Photo library", b: "timeout of 48000ms exceeded" },
  ];
  if (asked) {
    if (now - asked >= 2 * MIN) kuma.unshift({ at: asked + 2 * MIN, t: "Up · Shop", b: "200 - OK", l: "passive" });
    kuma.splice(now - asked >= 2 * MIN ? 1 : 0, 0, { at: asked, t: DEMO_ALERT.title, b: DEMO_ALERT.body });
  }
  return [
    { w: kuma.map((x) => x.at), last: kuma.slice(0, RECENT), capped: 0 },
    { w: [now - 9 * HOUR], last: [{ at: now - 9 * HOUR, t: "Garage door open", b: "Open for 30 minutes." }], capped: 0 },
  ];
}

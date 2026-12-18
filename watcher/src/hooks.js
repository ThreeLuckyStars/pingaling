// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Alerts to Slack, Discord or any webhook (pingaling Pro; docs/toolkit/ping-the-crew.md), and since 1.2 to Telegram, ntfy,
// Pushover and Gotify. The watcher posts straight from the user's own account: the relay isn't involved.
// The same alerts the phone gets: each row's switch and maintenance mode decide (fire() only gets here for what would
// be sent). Plain facts, never an upsell.
//
// A webhook address, and a channel's tokens, keys and topic, are secrets: sealed in their own KV doc (`hooks`), out of
// backups (unless the owner switches them in, 1.3.15, below) and out of the config doc, never answered by the API
// (only the host it posts to; a backup the owner switched them into is the one exception) and never logged. https
// only, no private or local address, no IP address, and redirects aren't followed. Each service's API as read on
// 2026-11-12.
//
// A failed post never holds up the phone's alert: this runs after it, each post has its own timer, and nothing here
// throws. Three rejections in a row (401, 403, 404, 410) stop that destination with a clear line until a Send test
// works. The free plan's subrequests: at most HOOK_POSTS_PER_TICK posts in a tick (pub-88). KV: one read when an alert
// goes out, and a write only when a destination's state changes.
import { seal, unseal } from "./auth.js";
import { privateHost } from "./sites.js";

export const HOOKS_KEY = "hooks";
export const MAX_HOOKS = 3;
export const HOOK_POSTS_PER_TICK = 6;
const REJECTS_STOP = 3;
const TIMEOUT_MS = 5000;
const PURPOSE = "hook-url";
const UA = "pingaling-watcher (alert; https://www.threeluckystars.com/pingaling)";
const REJECTED = new Set([401, 403, 404, 410]);
const NAMES = { slack: "Slack", discord: "Discord", webhook: "It", hass: "Home Assistant", telegram: "Telegram", ntfy: "ntfy", pushover: "Pushover", gotify: "Gotify" };
// What a watcher can send to (GET /api/v1/hooks `kinds`): the app offers the 1.2 channels only to a watcher that names them.
// `hass` (1.3): a Home Assistant webhook, posted as a plain webhook; only the row's name differs.
export const HOOK_KINDS = ["slack", "discord", "webhook", "hass", "telegram", "ntfy", "pushover", "gotify"];
// The 1.2 channels: a service's API with the user's own token, not an address they paste whole.
const CHANNELS = new Set(["telegram", "ntfy", "pushover", "gotify"]);
const TELEGRAM_API = "https://api.telegram.org";
const PUSHOVER_API = "https://api.pushover.net/1/messages.json";
export const NTFY_DEFAULT = "https://ntfy.sh";

export const hookKind = (u) => {
  const host = u.hostname.toLowerCase();
  if (host === "hooks.slack.com") return "slack";
  if ((host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) && u.pathname.startsWith("/api/webhooks/")) return "discord";
  // Home Assistant's webhook trigger (1.3): /api/webhook/<id> on its own address, or its Cloud's hooks.nabu.casa. The same
  // JSON as any webhook; the kind only names the row "Home Assistant · host".
  if (host === "hooks.nabu.casa" || u.pathname.startsWith("/api/webhook/")) return "hass";
  return "webhook";
};

// Why a host can't be posted to, or null: a Worker on Cloudflare can't reach a home or tailnet address.
const notPublic = (host) => !host || !host.includes(".") || privateHost(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")
  || host.endsWith(".test") || host.endsWith(".lan") || host.endsWith(".home");

// What was pasted: {url, kind, host}, or {error} in words for the app.
export function parseHook(raw, { own = [] } = {}) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 500) return { error: "Paste the whole webhook address." };
  let u;
  try { u = new URL(s); } catch { return { error: "That isn't a web address." }; }
  if (u.protocol !== "https:") return { error: "Only https:// addresses." };
  if (u.username || u.password) return { error: "Leave the user name and password out of the address." };
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (notPublic(host)) {
    return { error: "It needs a public address, not a home, private or IP one." };
  }
  if (own.includes(u.origin)) return { error: "That's this watcher's own address." };
  u.hash = "";
  return { url: u.href, kind: hookKind(u), host };
}

// A self-hosted server's address (ntfy, Gotify): https, public, its path kept (a server behind a proxy at
// example.org/gotify), no query. {base, host} or {error}.
function serverBase(raw, name, { own = [] } = {}) {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 300) return { error: `Type your ${name} server's address.` };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return { error: "That isn't a web address." }; }
  if (u.protocol !== "https:") return { error: "Only https:// addresses." };
  if (u.username || u.password) return { error: "Leave the user name and password out of the address." };
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  // Not "Cloudflare" (1.3.7): a Fly.io or Docker watcher is asked for one too.
  if (notPublic(host)) return { error: `Your watcher needs a public ${name} address, not a home, private or IP one.` };
  if (own.includes(u.origin)) return { error: "That's this watcher's own address." };
  return { base: `${u.origin}${u.pathname.replace(/\/+$/, "")}`, host };
}

const str = (v) => (typeof v === "string" ? v.trim() : "");

// One of the 1.2 channels, from its fields: {url (the sealed text: the fields as JSON), kind, host} or {error}.
// Each field's form is its service's.
export function parseChannel(body, { own = [] } = {}) {
  const kind = body && body.kind;
  if (kind === "telegram") {
    const token = str(body.token), chat = str(body.chat);
    // Telegram's bot token: the bot's number, a colon, then its secret (core.telegram.org/bots/api, Authorizing your bot).
    if (!/^\d{5,16}:[A-Za-z0-9_-]{30,64}$/.test(token)) return { error: "That isn't a bot token. BotFather gives one like 123456789:AAE…" };
    // A chat's number (a group's starts with -), or a public channel's @name.
    if (!/^-?\d{1,20}$/.test(chat) && !/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(chat)) return { error: "The chat ID is a number, like 123456789 or -1001234567890, or a channel's @name." };
    return { url: JSON.stringify({ token, chat }), kind, host: "api.telegram.org" };
  }
  if (kind === "ntfy") {
    const b = serverBase(str(body.server) || NTFY_DEFAULT, "ntfy", { own });
    if (b.error) return b;
    const topic = str(body.topic), token = str(body.token);
    // ntfy's topic names: letters, numbers, _ and -, up to 64 (docs.ntfy.sh/publish).
    if (!/^[-_A-Za-z0-9]{1,64}$/.test(topic)) return { error: "A topic is letters, numbers, - and _ only, up to 64." };
    // An access token (tk_…, docs.ntfy.sh/publish, Access tokens), only for a topic that needs one.
    if (token && !/^tk_[A-Za-z0-9]{20,64}$/.test(token)) return { error: "An ntfy access token starts with tk_. Leave it empty if your topic doesn't need one." };
    return { url: JSON.stringify({ server: b.base, topic, ...(token ? { token } : {}) }), kind, host: b.host };
  }
  if (kind === "pushover") {
    const user = str(body.user), token = str(body.token);
    // Both are 30 letters and numbers (pushover.net/api).
    if (!/^[A-Za-z0-9]{30}$/.test(user)) return { error: "Your user key is the 30 letters and numbers on your Pushover dashboard." };
    if (!/^[A-Za-z0-9]{30}$/.test(token)) return { error: "The app token is the 30 letters and numbers Pushover gives the app you made for your watcher." };
    return { url: JSON.stringify({ user, token }), kind, host: "api.pushover.net" };
  }
  if (kind === "gotify") {
    const b = serverBase(str(body.server), "Gotify", { own });
    if (b.error) return b;
    const token = str(body.token);
    if (!/^[A-Za-z0-9._-]{8,128}$/.test(token)) return { error: "Paste the app token from your Gotify server's Apps page." };
    return { url: JSON.stringify({ server: b.base, token }), kind, host: b.host };
  }
  return { error: "Pick where alerts go." };
}

// POST /api/v1/hooks's body: {url} as before, or {kind, …fields} for a 1.2 channel.
export const parseAdd = (body, opts) => (body && CHANNELS.has(body.kind) ? parseChannel(body, opts) : parseHook(body && body.url, opts));

async function loadDoc(env) {
  let doc = null;
  try { doc = await env.STATE.get(HOOKS_KEY, "json"); } catch { doc = null; }
  // `backup` (1.3.15): the owner's switch for keeping these in their backups (Settings › Backup › Ping the crew).
  return { v: 1, hooks: doc && Array.isArray(doc.hooks) ? doc.hooks : [], ...(doc && doc.backup === true ? { backup: true } : {}) };
}
const saveDoc = (env, doc) => env.STATE.put(HOOKS_KEY, JSON.stringify(doc));

// A destination as the API shows it: never the address.
export const hookView = (h) => ({ id: h.id, kind: h.kind, host: h.host, line: h.line || null, at: h.at || null, stopped: !!h.stopped });
export async function hooksList(env) { return (await loadDoc(env)).hooks.map(hookView); }

export async function addHook(env, parsed) {
  const doc = await loadDoc(env);
  if (doc.hooks.length >= MAX_HOOKS) return { error: `At most ${MAX_HOOKS}. Remove one to add another.` };
  for (const h of doc.hooks) {
    let same = false;
    try { same = (await unseal(env, h.url, PURPOSE)) === parsed.url; } catch { /* sealed under an older secret */ }
    if (same) return { error: CHANNELS.has(parsed.kind) ? "That one is already on the list." : "That address is already on the list." };
  }
  const id = `h${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  // `url`: the address, or a channel's fields as JSON, sealed either way (one field, so 1.1's docs read as they are).
  doc.hooks.push({ id, kind: parsed.kind, host: parsed.host, url: await seal(env, parsed.url, PURPOSE), made: Date.now() });
  await saveDoc(env, doc);
  return { id };
}

export async function removeHook(env, id) {
  const doc = await loadDoc(env);
  const next = doc.hooks.filter((h) => h.id !== id);
  if (next.length === doc.hooks.length) return false;
  // The last one gone: the doc goes too, unless it holds the backup switch.
  if (next.length || doc.backup) await saveDoc(env, { ...doc, hooks: next });
  else await env.STATE.delete(HOOKS_KEY);
  return true;
}

/* --------------------------------------------------------- in backups */

// 1.3.15: Ping the crew in the owner's backups, an option. Off
// unless they turn it on in Settings › Backup; while it's off, nothing here ever leaves the watcher, as before. While
// it's on, GET /api/v1/backup hands the app each one's secret (its address, or a channel's fields as JSON) for the app
// to keep in iCloud Keychain, never in the backup file, and a restore adds back the ones this watcher lacks.
export async function backupOn(env) { return (await loadDoc(env)).backup === true; }

export async function setBackup(env, on) {
  const doc = await loadDoc(env);
  if ((doc.backup === true) === on) return;
  const next = { v: 1, hooks: doc.hooks, ...(on ? { backup: true } : {}) };
  if (next.hooks.length || on) await saveDoc(env, next);
  else await env.STATE.delete(HOOKS_KEY);
}

// Each destination's kind and secret, unsealed: only for a backup the owner switched on. One that can't be opened
// (sealed under an older secret) is left out.
export async function exportHooks(env) {
  const out = [];
  for (const h of (await loadDoc(env)).hooks) {
    try { out.push({ kind: h.kind, secret: await unseal(env, h.url, PURPOSE) }); } catch { /* left out */ }
  }
  return out;
}

// A backup's {kind, secret}, checked the way Add checks it: {url, kind, host} or {error}.
export function parseBackup(item, opts) {
  if (!item || typeof item !== "object" || typeof item.secret !== "string" || item.secret.length > 2048) return { error: "bad" };
  if (CHANNELS.has(item.kind)) {
    let f;
    try { f = JSON.parse(item.secret); } catch { return { error: "bad" }; }
    return f && typeof f === "object" && !Array.isArray(f) ? parseChannel({ ...f, kind: item.kind }, opts) : { error: "bad" };
  }
  return parseHook(item.secret, opts);
}

/* ------------------------------------------------------------ the post */

const slackEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Discord's markdown, escaped: a name can't make a masked link ([text](address)), a heading, a
// quote, a spoiler or code. A backslash before punctuation shows the punctuation itself.
export const discordEscape = (s) => String(s).replace(/[\\*_~`|>\[\]()#<-]/g, "\\$&");
// A plain webhook's `state` and `name` (1.3, for every webhook, so an automation needn't read the title): "down" when
// something is wrong (down, offline, slow, stopped, late), "up" when it's fine again, null for a notice (an update, the
// daily summary, a test); `name`: the server, device, site, check-in or container it's about.
const DOWN = new Set(["server.down", "server.still", "server.trouble", "node.offline", "node.noexit", "device.offline", "device.flap", "admin.down",
  "container.down", "container.unhealthy", "container.loop", "checkin.late", "checkin.failed", "site.down", "site.slow", "net.down", "home.down",
  // 1.3.31: Too hot (a32) and its back to normal; SSH sign-in, Restarted on its own and DNS changed are notices.
  "server.hot"]);
// 1.3.7: a34 Headplane down and back, as a4's pair.
DOWN.add("hp.down");
const UP = new Set(["server.up", "server.healthy", "node.online", "node.exit", "device.online", "device.steady", "admin.up", "container.up", "checkin.back",
  "site.up", "site.fast", "net.back", "home.back", "server.cool"]);
UP.add("hp.up");
export function hookFacts(event, c = {}) {
  const e = event || {};
  const type = String(e.type || "");
  const names = (xs) => (Array.isArray(xs) ? xs.map((x) => x && x.name).filter((n) => typeof n === "string" && n).join(", ") : "");
  // A shared network (1.3.4, a25) is about its networks, not the devices that share them.
  const nets = Array.isArray(e.cidrs) ? e.cidrs.filter((x) => typeof x === "string").join(", ") : "";
  // A place (1.3.25, a27 and a28) is about the place: "Metro ISP · Quillport".
  const name = (typeof e.name === "string" && e.name) || (typeof e.place === "string" && e.place) || nets || names(e.nodes) || names(e.containers) || names(e.devices)
    || (typeof e.domain === "string" && e.domain) || (typeof e.box === "string" && e.box) || c.name || null;
  return { state: DOWN.has(type) ? "down" : UP.has(type) ? "up" : null, about: name };
}

// Each one's own format: Slack's `text`, Discord's `content` (with no one mentioned, whatever a name says), else plain JSON
// (a Home Assistant webhook too). `state` and `name` come after the older fields, which stay as they were.
export function hookBody(kind, evt) {
  if (kind === "slack") return { text: `*${slackEscape(evt.title)}*\n${slackEscape(evt.body)}`.slice(0, 3000) };
  if (kind === "discord") return { content: `**${discordEscape(evt.title)}**\n${discordEscape(evt.body)}`.slice(0, 2000), allowed_mentions: { parse: [] } };
  return { title: evt.title, body: evt.body, type: evt.type, level: evt.level, at: evt.at || Date.now(), network: evt.name || null, ...(evt.site ? { site: evt.site } : {}),
    state: evt.state || null, name: evt.about || null };
}

// How loud, as the phone's level: Time Sensitive is each service's high, passive its quiet one. ntfy 1-5
// (docs.ntfy.sh/publish, Message priority), Pushover -2 to 2 (2 asks for a receipt, never used), Gotify 0-10 (its
// Android app: 1-3 no sound, 4-7 sound, 8-10 sound and vibration).
const LOUD = { ntfy: [4, 3, 2], pushover: [1, 0, -1], gotify: [8, 5, 2] };
const loud = (kind, level) => LOUD[kind][level === "time-sensitive" ? 0 : level === "passive" ? 2 : 1];
const cap = (s, n) => [...String(s)].slice(0, n).join("");

// The request for one destination: {url, headers, body}. `secret`: the unsealed address, or a channel's fields as
// JSON. The words are the phone's: the title (ending with its emoji), then the body. Exported for the tests.
export function hookRequest(kind, secret, evt) {
  const json = { "content-type": "application/json", "user-agent": UA };
  if (!CHANNELS.has(kind)) return { url: secret, headers: json, body: hookBody(kind, evt) };
  const f = JSON.parse(secret);
  if (kind === "telegram") {
    // sendMessage with HTML (only <, > and & escaped), no link preview, and silent for a passive alert. 4096 at most.
    return { url: `${TELEGRAM_API}/bot${f.token}/sendMessage`, headers: json, body: {
      chat_id: /^-?\d+$/.test(f.chat) ? Number(f.chat) : f.chat,
      text: `<b>${slackEscape(cap(evt.title, 250))}</b>\n${slackEscape(cap(evt.body, 3000))}`,
      parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(evt.level === "passive" ? { disable_notification: true } : {}) } };
  }
  if (kind === "ntfy") {
    // JSON to the server's root URL, the topic inside (docs.ntfy.sh/publish, Publish as JSON); a token as Bearer.
    return { url: `${f.server}/`, headers: { ...json, ...(f.token ? { authorization: `Bearer ${f.token}` } : {}) },
      body: { topic: f.topic, title: cap(evt.title, 250), message: cap(evt.body, 3500), priority: loud(kind, evt.level) } };
  }
  if (kind === "pushover") {
    // Title up to 250 characters, message up to 1024 (pushover.net/api).
    return { url: PUSHOVER_API, headers: json, body: { token: f.token, user: f.user, title: cap(evt.title, 250), message: cap(evt.body, 1024), priority: loud(kind, evt.level) } };
  }
  // Gotify: POST /message with the app token in X-Gotify-Key (gotify.net/docs/pushmsg).
  return { url: `${f.server}/message`, headers: { ...json, "x-gotify-key": f.token }, body: { title: cap(evt.title, 250), message: cap(evt.body, 3500), priority: loud(kind, evt.level) } };
}

// What a refusal means, in words: the 1.2 channels say which part to check. Pushover asks that a 4xx is never sent
// again unchanged (pushover.net/api, Being friendly), and the same holds for the others: each 4xx but a rate limit
// counts toward the stop.
const rejected = (kind, status) => (CHANNELS.has(kind) ? status >= 400 && status < 500 && status !== 408 && status !== 429 : REJECTED.has(status));
function refusedLine(kind, status) {
  if (status === 429) return `${NAMES[kind]} says too many messages right now.`;
  if (kind === "telegram") {
    if (status === 401 || status === 404) return "Telegram didn't accept the bot token.";
    if (status === 400) return "Telegram can't find that chat. Send your bot a message first, then check the chat ID.";
    if (status === 403) return "Your bot can't post in that chat. Start a chat with it, or add it to the group.";
  }
  if (kind === "ntfy" && (status === 401 || status === 403)) return "ntfy refused it: this topic needs an access token that can post to it.";
  if (kind === "pushover" && status >= 400 && status < 500) return "Pushover refused it: check your user key and the app token.";
  if (kind === "gotify" && (status === 401 || status === 403)) return "Gotify didn't accept the app token.";
  return `${NAMES[kind]} answered ${status}.`;
}

// {ok} or {ok: false, status, line}: never the address or a token, and never throws.
async function postOne(env, h, evt) {
  let secret;
  try { secret = await unseal(env, h.url, PURPOSE); } catch { return { ok: false, line: CHANNELS.has(h.kind) ? "Couldn't open what you added. Remove it and add it again." : "Couldn't open this address. Remove it and paste it again." }; }
  let req;
  try { req = hookRequest(h.kind, secret, evt); } catch { return { ok: false, line: "Couldn't open what you added. Remove it and add it again." }; }
  try {
    // On Node (Docker, Fly.io), the platform's fetch checks the address as it connects.
    const go = env && env.PLATFORM && typeof env.PLATFORM.targetFetch === "function" ? env.PLATFORM.targetFetch : fetch;
    const res = await go(req.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: req.headers, body: JSON.stringify(req.body) });
    try { if (res.body) await res.body.cancel(); } catch { /* nothing to read */ }
    if (res.status >= 200 && res.status < 300) return { ok: true };
    return { ok: false, status: res.status, line: refusedLine(h.kind, res.status) };
  } catch (err) {
    return { ok: false, line: err && (err.name === "TimeoutError" || err.name === "AbortError") ? "No answer in 5 s." : "Couldn't connect." };
  }
}

// Sets `h` from a post's result: whether anything changed, so what to write is only ever a change.
function note(h, r, now) {
  const was = JSON.stringify([h.line, h.rejects, h.stopped]);
  if (r.ok) { delete h.line; delete h.at; delete h.rejects; delete h.stopped; }
  else {
    h.rejects = rejected(h.kind, r.status) ? (h.rejects || 0) + 1 : 0;
    if (!h.rejects) delete h.rejects;
    h.stopped = h.rejects >= REJECTS_STOP || undefined;
    if (!h.stopped) delete h.stopped;
    h.line = h.stopped ? `${NAMES[h.kind]} refused it ${REJECTS_STOP} times (${r.status}), so alerts stopped going here. ${CHANNELS.has(h.kind) ? "Add it again" : "Paste the address again"}, or Send test once it's fixed.` : r.line;
    h.at = now;
  }
  return JSON.stringify([h.line, h.rejects, h.stopped]) !== was;
}

// A tick's posts, so 20 sites down at once can't run out the free plan's 50 subrequests. Reset by the tick (index.js).
let spent = 0;
export const beginHooksTick = () => { spent = 0; };

// The phone's alert has gone: every destination that isn't stopped, at once.
export async function sendHooks(env, evt, now = Date.now()) {
  const doc = await loadDoc(env);
  const live = doc.hooks.filter((h) => !h.stopped);
  if (!live.length) return 0;
  const go = [];
  let moved = false;
  for (const h of live) {
    if (spent >= HOOK_POSTS_PER_TICK) {
      const line = "Too many alerts at once: some weren't sent here.";
      if (h.line !== line) { h.line = line; h.at = now; moved = true; }
      continue;
    }
    spent++;
    go.push(h);
  }
  const results = await Promise.all(go.map((h) => postOne(env, h, evt)));
  go.forEach((h, i) => { if (note(h, results[i], now)) moved = true; });
  if (moved) await saveDoc(env, doc);
  return go.length;
}

// Send test: its own answer, and a working test brings a stopped one back.
export async function testHook(env, id, evt, now = Date.now()) {
  const doc = await loadDoc(env);
  const h = doc.hooks.find((x) => x.id === id);
  if (!h) return null;
  const r = await postOne(env, h, evt);
  if (note(h, r.ok ? r : { ...r, status: undefined }, now)) await saveDoc(env, doc);
  return { ok: r.ok, line: r.ok ? "Sent." : r.line, hook: hookView(h) };
}

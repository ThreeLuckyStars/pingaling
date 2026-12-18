// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.8's headscale and Headplane tools. Pingaling stays the watcher and
// the one-taps; deep edits (access rules, DNS) stay in Headplane. The watcher's part of each, apart from the API handlers
// (appapi.js), which only call what's here:
//
//   Rename a device      headscale's own rename (POST /api/v1/node/{id}/rename/{name}), in a name every headscale from
//                        0.26 to 0.29 takes (DEVICE_NAME_RE). Pingaling's own labels (devtags.names) and gadgets are
//                        untouched. pingaling Pro in the app.
//   People and keys      headscale's users with the devices each owns, and the add-device (pre-auth) keys still good:
//                        one that never expires, or a reusable one, flagged. Read live when the page opens (no KV).
//                        Add a person (a user and its first single-use key) and Expire a key are pingaling Pro.
//
// Nothing here writes KV itself.
import { clockText } from "./time.js";
import { NODE_USER_MAX } from "./sources/headscale.js";

// A device's name on the server: 2 to 63 lowercase letters, numbers and hyphens, not starting or ending with a hyphen.
// headscale 0.26's CheckForFQDNRules and 0.27-0.29's ValidateHostname take more (dots), but one label is what MagicDNS
// names a device by, and every version takes this.
export const DEVICE_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])$/;
export const DEVICE_NAME_RULE = "A name on the server is 2 to 63 lowercase letters, numbers and hyphens, not starting or ending with a hyphen.";

// The demo (App Review guideline 2.1): a made-up device renamed keeps its new name this long (config `demoNames`, one write a
// rename), then goes back to its own.
export const DEMO_NAME_MS = 3600e3;
// The demo's renames still in force: {id: name}.
export function demoNamesNow(c, now = Date.now()) {
  const out = {};
  const d = c && c.kind === "demo" && c.demoNames && typeof c.demoNames === "object" ? c.demoNames : {};
  for (const [id, r] of Object.entries(d)) if (r && typeof r.n === "string" && Number.isFinite(r.at) && now >= r.at && now - r.at < DEMO_NAME_MS) out[id] = r.n;
  return out;
}
// What the config keeps of them (config.js): ids of made-up devices, names the rule takes, a time.
export function validDemoNames(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out = {};
  for (const [id, r] of Object.entries(v).slice(0, 24)) {
    if (/^\d{1,2}$/.test(id) && r && typeof r.n === "string" && DEVICE_NAME_RE.test(r.n) && Number.isFinite(r.at)) out[id] = { n: r.n, at: r.at };
  }
  return out;
}

// ---------------------------------------------------------------- People and add-device keys

// A person's name on the server, as every headscale from 0.26 to 0.29 takes it (0.26: at least 2 characters, not
// starting with a number; 0.27+: starting with a letter; letters, numbers, ".", "-", "_" and one "@"): here lowercase,
// starting with a letter, 2 to 32.
export const PERSON_NAME_RE = /^[a-z][a-z0-9._-]{1,31}$/;
export const PERSON_NAME_RULE = "A person's name is 2 to 32 lowercase letters, numbers, dots, hyphens and underscores, starting with a letter.";
// Past this many people, headscale 0.26 and 0.27's keys (listed one person at a time) are left unread rather than read
// in part: each is a request.
export const PEOPLE_KEYS_MAX = 20;
const ZERO_TIME = 946684800000;
const when = (t) => {
  const v = typeof t === "string" ? Date.parse(t) : t && typeof t === "object" && t.seconds != null ? Number(t.seconds) * 1000 : NaN;
  return Number.isFinite(v) && v > ZERO_TIME ? v : 0;
};
const idOf = (x) => (/^\d{1,20}$/.test(String(x ?? "")) ? String(x) : "");
const clean = (x, max = 64) => (typeof x === "string" ? x.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "");
const TAG_RE = /^tag:[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;

// headscale lists every key in one read from 0.28 (and ignores `?user=`); 0.26 and 0.27 one person at a time. Unknown:
// the one read first.
export function keysByPerson(version) {
  const m = /^(\d+)\.(\d+)/.exec(String(version || ""));
  return !!m && Number(m[1]) === 0 && Number(m[2]) < 28;
}

// The users and the keys, as headscale lists them (raw, the keys' secrets included where an older version shows them
// whole): {users, keys, keysUnread}. `get` is hsGet bound to the server and key.
export async function readPeople(get, version) {
  const users = (((await get("user")) || {}).users || []).filter((u) => u && idOf(u.id));
  const one = async (path) => (((await get(path)) || {}).preAuthKeys || []);
  const each = async () => {
    if (users.length > PEOPLE_KEYS_MAX) return null;
    const lists = await Promise.all(users.map((u) => one(`preauthkey?user=${encodeURIComponent(idOf(u.id))}`).then((l) => l.map((k) => ({ ...k, user: k.user || u })))));
    return lists.flat();
  };
  let keys = null;
  if (keysByPerson(version)) keys = await each();
  else {
    try { keys = await one("preauthkey"); } catch (err) {
      // 0.26 and 0.27 refuse a list without a person; the key check and a proxy say so as themselves.
      if (!err || err.status === 401 || err.blocked || !err.status) throw err;
      keys = await each();
    }
  }
  keys = keys && keys.filter((k, i, a) => k && idOf(k.id) && a.findIndex((x) => x && String(x.id) === String(k.id)) === i);
  return { users, keys: keys || [], keysUnread: keys === null };
}

// One key as the app sees it, or null when it can't be used any more (expired, or single-use and used). Never any part
// of the key itself. `flag`: "never" (no end date) or "reuse" (reusable and still good), the ones worth a look.
export function keyView(k, now, ownIds = []) {
  const exp = when(k.expiration), created = when(k.createdAt ?? k.created_at);
  const reusable = k.reusable === true, used = k.used === true;
  if ((exp && exp <= now) || (used && !reusable)) return null;
  const u = k.user && typeof k.user === "object" ? k.user : null;
  const flag = !exp ? "never" : reusable ? "reuse" : null;
  const tags = (Array.isArray(k.aclTags) ? k.aclTags : Array.isArray(k.acl_tags) ? k.acl_tags : []).filter((t) => TAG_RE.test(t)).slice(0, 8);
  return {
    id: idOf(k.id), user: u ? clean(u.name, 64) || null : null, reusable, eph: k.ephemeral === true, used, exp: exp || null, created: created || null,
    ...(tags.length ? { tags } : {}), ...(flag ? { flag } : {}), ...(ownIds.includes(`${idOf(k.id)}:${created}`) ? { own: true } : {}),
  };
}

// The people as the page lists them: each user with the devices it owns (by name, from the stored list), most first.
// A device's owner is kept cut at NODE_USER_MAX (sources/headscale.js), so a longer name matches on the same cut (1.3.8:
// 64 here against 32 there left a long-named person with no devices).
export function peopleView(users, nodes) {
  const by = new Map();
  for (const n of Object.values(nodes || {})) {
    if (!n || typeof n.user !== "string" || !n.user) continue;
    const e = by.get(n.user) || { devices: [], online: 0 };
    e.devices.push(String(n.name || ""));
    if (n.online) e.online++;
    by.set(n.user, e);
  }
  return users.map((u) => {
    const name = clean(u.name, 64) || clean(u.displayName ?? u.display_name, 64) || `user ${idOf(u.id)}`;
    const display = clean(u.displayName ?? u.display_name, 64);
    const e = by.get(name.slice(0, NODE_USER_MAX)) || { devices: [], online: 0 };
    return {
      id: idOf(u.id), name, ...(display && display.toLowerCase() !== name.toLowerCase() ? { display } : {}),
      ...(String(u.provider || "") === "oidc" ? { signIn: "oidc" } : {}),
      devices: e.devices.length, online: e.online, names: e.devices.sort().slice(0, 50), created: when(u.createdAt ?? u.created_at) || null,
    };
  }).sort((a, b) => b.devices - a.devices || a.name.localeCompare(b.name)).slice(0, 100);
}

// The demo's (App Review guideline 2.1): alex with every made-up device, sam with none yet and a day's key waiting, and a
// reusable key of alex's with no end date left over. Add a person keeps one for an hour (config `demoPeople`, one
// write), Expire takes a key off for an hour; both answers made up.
export const DEMO_PEOPLE_MS = 3600e3;
export function demoPeople(c, now, nodes) {
  const d = (c && c.demoPeople) || {};
  const fresh = (at) => Number.isFinite(at) && now >= at && now - at < DEMO_PEOPLE_MS;
  const added = (Array.isArray(d.added) ? d.added : []).filter((x) => x && PERSON_NAME_RE.test(x.n) && fresh(x.at));
  const gone = Object.entries(d.gone || {}).filter(([, at]) => fresh(at)).map(([id]) => id);
  const users = [
    { id: "1", name: "alex", createdAt: new Date(now - 400 * 86400e3).toISOString() },
    { id: "2", name: "sam", createdAt: new Date(now - 2 * 86400e3).toISOString() },
    ...added.map((x, i) => ({ id: String(3 + i), name: x.n, createdAt: new Date(x.at).toISOString() })),
  ];
  const keys = [
    { id: "4", user: users[1], reusable: false, used: false, expiration: new Date(now + 20 * 3600e3).toISOString(), createdAt: new Date(now - 4 * 3600e3).toISOString() },
    { id: "2", user: users[0], reusable: true, used: true, expiration: null, createdAt: new Date(now - 200 * 86400e3).toISOString(), aclTags: ["tag:server"] },
    ...added.map((x, i) => ({ id: String(10 + i), user: users[2 + i], reusable: false, used: false, expiration: new Date(x.at + x.h * 3600e3).toISOString(), createdAt: new Date(x.at).toISOString() })),
  ].filter((k) => !gone.includes(k.id));
  return { users, keys, keysUnread: false, nodes };
}
export function validDemoPeople(v) {
  const d = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  const added = (Array.isArray(d.added) ? d.added : []).filter((x) => x && PERSON_NAME_RE.test(x.n) && Number.isFinite(x.at) && [1, 24].includes(x.h)).slice(-4).map((x) => ({ n: x.n, at: x.at, h: x.h }));
  const gone = {};
  for (const [id, at] of Object.entries(d.gone && typeof d.gone === "object" ? d.gone : {}).slice(0, 16)) if (/^\d{1,3}$/.test(id) && Number.isFinite(at)) gone[id] = at;
  return { added, gone };
}

// ---------------------------------------------------------------- MagicDNS boot trap and sign-in health
//
//   a45 MagicDNS boot trap  the helper's `mdns` (1.3.25): the server looks names up through its own tailnet's MagicDNS
//                           (100.100.100.100 in resolv.conf, `rc`) or Tailscale runs on it with accept-dns on (`ad`), so
//                           a reboot can leave headscale waiting on DNS that waits on headscale. Upkeep's "DNS at boot"
//                           row says it, with the fix to run by hand (seeing is free); the alert says it once (Pro).
//                           No one-tap fix here (the DNS at boot row's own is in actions.js).
//   a46 Sign-in down        the helper's `oidc` (1.3.25): headscale's OpenID provider (oidc.issuer) not answering its
//                           discovery document since `since`; said once it's SIGNIN_MIN minutes, and once when it's back.
//                           Without it nobody can sign a new device in. Upkeep's "Sign-in" row says how it is.
//
// Nothing here writes KV itself: what was said rides in `state` (bootDns, signIn), written on the tick that changes it.
export const BOOTDNS_ROW = "a45";
export const SIGNIN_ROW = "a46";
export const SIGNIN_MIN = 10;
// A helper report this old says nothing (the helper silent), as a32's.
const FRESH_MS = 25 * 60e3;
const fresh = (box, now) => !!box && Number.isFinite(box.helperAt) && now - box.helperAt <= FRESH_MS;
export const BOOTDNS_FIX = "sudo tailscale set --accept-dns=false";
const HOST_RE = /^[A-Za-z0-9.:-]{1,253}$/;

// The helper's words, bounded (vitals.js helperHealth): mdns {rc, ad?, tn?, tw?} (rc and ad booleans; tn a tailnet name
// the server's own Caddy or Headplane config reaches something by, tw which: helper 1.3.25); oidc {h, ok, since?}.
const TN_RE = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
export function healthMdns(v) {
  if (!v || typeof v !== "object" || typeof v.rc !== "boolean") return null;
  return { rc: v.rc, ...(typeof v.ad === "boolean" ? { ad: v.ad } : {}),
    ...(typeof v.tn === "string" && TN_RE.test(v.tn) && (v.tw === "caddy" || v.tw === "headplane") ? { tn: v.tn, tw: v.tw } : {}) };
}
export function healthOidc(v) {
  if (!v || typeof v !== "object" || typeof v.ok !== "boolean" || typeof v.h !== "string" || !HOST_RE.test(v.h)) return null;
  return { h: v.h, ok: v.ok, ...(!v.ok && Number.isInteger(v.since) && v.since > 1e9 && v.since < 4e9 ? { since: v.since } : {}) };
}
export const bootTrap = (m) => !!(m && (m.rc || m.ad));

// a45 for one cron tick: said once while the trap is there (`state.bootDns`: {at}), forgotten once it's gone, so a
// trap that comes back is said again. Held in a quiet window (someone's working on it). Off: nothing kept.
export async function checkBootDns({ state, box, now, on, quiet = false, send }) {
  if (!on) { delete state.bootDns; return; }
  const m = box && box.health && box.health.mdns;
  if (!m || !fresh(box, now)) return;
  if (!bootTrap(m)) { delete state.bootDns; return; }
  if (state.bootDns || quiet) return;
  state.bootDns = { at: now };
  await send({ type: "server.bootdns", rc: !!m.rc, ad: !!m.ad });
}

// a46 for one cron tick: the provider not answering for SIGNIN_MIN minutes or more is said once (`state.signIn`:
// {at, since, h}); answering again after that, back once. Held in a quiet window. OpenID taken out of the config: what
// was said is forgotten quietly. Off: nothing kept.
export async function checkSignIn({ state, box, now, on, quiet = false, send }) {
  if (!on) { delete state.signIn; return; }
  if (!fresh(box, now)) return;
  const o = box.health && box.health.oidc;
  const was = state.signIn;
  if (!o) { delete state.signIn; return; }
  if (o.ok) {
    if (was) { delete state.signIn; await send({ type: "server.signin-back", h: o.h, since: was.since, until: now }); }
    return;
  }
  if (was || quiet || !Number.isInteger(o.since)) return;
  const since = o.since * 1000;
  if (now - since < SIGNIN_MIN * 60e3) return;
  state.signIn = { at: now, since, h: o.h };
  await send({ type: "server.signin", h: o.h, since });
}
export const validBootDns = (v) => !!(v && Number.isFinite(v.at));
export const validSignIn = (v) => !!(v && Number.isFinite(v.at) && Number.isFinite(v.since) && typeof v.h === "string");

// Upkeep's two rows (an app that knows hs138), from the helper's words (the demo's made up: safe and answering).
// "DNS at boot": the trap, with the fix to run by hand; safe otherwise. "Sign-in": where headscale uses OpenID.
export function hsUpkeepRows(m, now, c, demo = false) {
  const h = demo ? { mdns: { rc: false, ad: false }, oidc: { h: "sso.example.net", ok: true } } : m && !m.stale ? m : null;
  if (!h) return [];
  const host = c.name, rows = [];
  const md = h.mdns;
  if (md) {
    const why = `${host} looks names up through your tailnet's own MagicDNS${md.rc ? " (100.100.100.100 in /etc/resolv.conf)" : ", since Tailscale on it takes your tailnet's DNS"}. After a reboot, headscale can wait on DNS that needs headscale, and never start.`;
    const trap = { id: "bootdns", tier: 1, name: "DNS at boot", value: "can freeze headscale", badge: "", warn: true };
    rows.push(!bootTrap(md)
      ? { id: "bootdns", tier: 2, name: "DNS at boot", value: "safe", badge: "", warn: false,
        what: `${host} looks names up without your tailnet's MagicDNS, so headscale can start on its own after a reboot.` }
      : md.ad
        ? { ...trap, what: `${why} Stop Tailscale on ${host} taking your tailnet's DNS, and it uses ${host}'s own DNS servers again.${md.tn ? ` First put ${md.tn}'s 100.x address in ${md.tw === "headplane" ? "Headplane" : "Caddy"}'s config there: that tailnet name stops resolving on ${host} after.` : ""}`, command: BOOTDNS_FIX }
        : { ...trap, what: `${why} On ${host}, put plain DNS servers (your router's, or your host's) in /etc/resolv.conf in place of 100.100.100.100.` });
  }
  const o = h.oidc;
  if (o) {
    rows.push(o.ok
      ? { id: "signin", tier: 2, name: "Sign-in", value: "answering", badge: "", warn: false,
        what: `headscale signs people in through ${o.h}, and it answers.` }
      : { id: "signin", tier: 0, name: "Sign-in", value: "not answering", badge: "failed", warn: true,
        what: `headscale signs people in through ${o.h}, and it isn't answering${Number.isInteger(o.since) ? ` (since ${clockText(o.since * 1000, now, c)})` : ""}. Until it does, nobody can sign a new device in. Devices already in stay connected. Check the provider, and that ${host} can reach it.` });
  }
  return rows;
}

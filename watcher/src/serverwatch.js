// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.31 (pingaling 1.3.6, pingaling Pro as a23 and a26): four alerts about the server itself, each off until switched
// on, and only to an app that knows app136 (alerts.js ROW_KNOWS). Three come from the server helper's report (helper
// 1.3.15) and one from a daily look-up of the server's own name:
//
//   a29 SSH sign-in          the helper's `logins`: sshd's "Accepted ..." lines from outside the tailnet (checkSsh)
//   a30 Restarted on its own the helper's boot id (`bid`) changed when pingaling didn't ask for a reboot (checkRestart)
//   a31 DNS changed          the server's name points to an address it hasn't in 30 days (checkDns, the daily run)
//   a32 Too hot              the helper's `temp` at HOT_C or more on 2 readings in a row, or a Pi throttling (checkHot)
//   a40 Runaway CPU          (1.3.8) the helper's `cpu`: busy CPU_BUSY% or more for CPU_RUN_MIN minutes (checkCpu)
//
// Nothing here writes KV itself: the memos ride in `state` (lasting ones written only on the tick that changes them)
// or in its volatile part (`hotRun`, in `recent`, which the cron writes every tick anyway). No raw address is ever
// kept: an SSH sign-in's address is sealed in `boxnodes` (receiveReport), and the DNS answers (and, 1.3.39,
// the SSH sign-ins' user and address pairs) are kept as digests (digest16 with the endpoint salt), the new address said
// only from that day's read.
import { HOT_C, HOT_CLEAR } from "./vitals.js";

export const SSH_ROW = "a29";
export const RESTART_ROW = "a30";
export const DNS_ROW = "a31";
export const HOT_ROW = "a32";
export const CPU_ROW = "a40";
// a40's numbers (1.3.8): the helper's (CPU_BUSY, CPU_RUN_S in pingaling-helper), said in the row's words, and the
// fewest hours between two alerts.
export const CPU_BUSY = 90;
export const CPU_RUN_MIN = 15;
export const CPU_GAP_H = 6;
// The sealed sign-ins' purpose (auth.js seal), apart from the addresses waiting to be placed (helper-pend).
export const SSH_PURPOSE = "helper-ssh";
const SSH_KEEP = 10;
const SSH_USER_RE = /^[A-Za-z0-9._@?-]{1,32}$/;

// An address as a sign-in's: "lan" (a private one: 10/8, 172.16/12, 192.168/16, 169.254/16, fc00::/7, fe80::/10),
// "public", or "" (the tailnet's own 100.64.0.0/10 and fd7a:115c:a1e0::/48, loopback, or not an address: never a
// sign-in from outside, whatever the helper said).
export function ipWhere(ip) {
  const s = String(ip || "").trim().toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if ([a, b, c, d].some((x) => x > 255)) return "";
    if (a === 127 || a === 0 || (a === 100 && b >= 64 && b <= 127)) return "";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return "lan";
    return "public";
  }
  if (!s.includes(":") || s.length > 39 || !/^[0-9a-f:]+$/.test(s) || (s.match(/::/g) || []).length > 1) return "";
  if (s === "::1" || s === "::" || s.startsWith("fd7a:115c:a1e0:")) return "";
  if (/^f[cd][0-9a-f]{0,2}:/.test(s) || /^fe[89ab][0-9a-f]:/.test(s)) return "lan";
  return "public";
}

// The helper's `logins` as the watcher keeps them (sealed, receiveReport): [{at, u, ip, m?}], oldest first, at most
// SSH_KEEP, each checked; anything else is dropped rather than refused, like the rest of the health.
export function sshLogins(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v.slice(-SSH_KEEP * 2)) {
    if (!x || typeof x !== "object" || !Number.isInteger(x.at) || x.at < 1e9 || x.at > 4e9) continue;
    if (typeof x.u !== "string" || !SSH_USER_RE.test(x.u)) continue;
    const ip = typeof x.ip === "string" ? x.ip.trim().toLowerCase() : "";
    if (!ipWhere(ip)) continue;
    out.push({ at: x.at, u: x.u, ip, ...(x.m === "key" || x.m === "password" ? { m: x.m } : {}) });
  }
  return out.sort((a, b) => a.at - b.at).slice(-SSH_KEEP);
}
// Each sign-in's mark beside the sealed list (`sshKeys`): when and who, never where, so the tick opens the list only
// when one is new, and an unchanged list costs no write.
export const sshKey = (x) => `${x.at}:${x.u}`;
const keyAt = (k) => Number(String(k).split(":")[0]) || 0;

// a29 for one cron tick. `state.ssh` while the row is on, and the helper's report keeps the sign-ins only while it's
// there (receiveReport reads it from the state doc). Off: none kept, so switching it on counts from then (a sign-in
// before isn't news). Said in maintenance too: someone signing in isn't the work going on (maint.js). `open`: unseals
// the stored list (auth.js unseal), null when it can't. `digest`: digest16 with the endpoint salt, as a31's.
//
// 1.3.39 (before it, 39 SSH sign-in pushes in 3 days, 31 in one day setting up a server): said only for a user and
// address pair not seen in the last SSH_KNOWN_DAYS days, and at most one push an hour. `state.ssh`: {at, seen, last?,
// held?, hm?}. `at`: the newest sign-in looked at (epoch seconds). `seen`: {digest: when that pair last signed in}, the
// pair's digest only (never the address), pruned past SSH_KNOWN_DAYS and kept to the newest SSH_KNOWN_MAX.
// `last`: when the last push went. `held`: new pairs that came inside the hour, as `sshKey`s (when and who, as
// boxnodes' `sshKeys`; never where), at most SSH_HELD_MAX, `hm` counting any past that; said in the next push, which
// goes once the hour is up (their addresses from the helper's list then; one that has left it says "a new address").
// A known pair signing in again: no push, and its 30 days start again. The seed: a memo from before 1.3.39 (no `seen`)
// counts every sign-in in the list at or before `at` (already said) as seen, so the update says none of them again.
// Lasting, as before: written on a tick with a sign-in (as before), and on the tick the held ones go.
export const SSH_KNOWN_DAYS = 30;
export const SSH_KNOWN_MAX = 200;
export const SSH_GAP_S = 3600;
export const SSH_HELD_MAX = 20;
const pairOf = (x) => `ssh|${x.u}|${x.ip}`;
const HEX16 = /^[0-9a-f]{16}$/;
export async function checkSsh({ state, box, now, on, named = {}, open, digest, send }) {
  if (!on) { delete state.ssh; return; }
  const nowS = Math.floor(now / 1000);
  if (!state.ssh || !Number.isFinite(state.ssh.at)) { state.ssh = { at: nowS }; return; }
  if (!box) return;
  const was = state.ssh;
  const keys = Array.isArray(box.sshKeys) ? box.sshKeys : [];
  const seeding = !was.seen || typeof was.seen !== "object" || Array.isArray(was.seen);
  const held = Array.isArray(was.held) ? was.held.filter((k) => typeof k === "string" && keyAt(k) > 0).slice(-SSH_HELD_MAX) : [];
  const hm = Number.isInteger(was.hm) && was.hm > 0 ? was.hm : 0;
  const quietFor = Number.isFinite(was.last) && nowS - was.last < SSH_GAP_S;
  const newer = keys.some((k) => keyAt(k) > was.at);
  const due = (held.length > 0 || hm > 0) && !quietFor;
  if (!newer && !seeding && !due) return;
  let list = [];
  if (box.ssh) {
    try { list = sshLogins(JSON.parse(await open(box.ssh))); } catch { if (newer || seeding) return; }
  }
  const seen = {};
  if (!seeding) for (const [d, at] of Object.entries(was.seen)) if (HEX16.test(d) && Number.isInteger(at) && nowS - at <= SSH_KNOWN_DAYS * 86400) seen[d] = at;
  // The seed: every sign-in already said counts as seen.
  if (seeding) for (const x of list) if (x.at <= was.at) { const d = await digest(pairOf(x)); seen[d] = Math.max(seen[d] || 0, x.at); }
  const fresh = list.filter((x) => x.at > was.at);
  const news = [];
  for (const x of fresh) {
    const d = await digest(pairOf(x));
    if (!(d in seen)) news.push(x);
    seen[d] = Math.max(seen[d] || 0, x.at);
  }
  const at = Math.max(was.at, ...fresh.map((x) => x.at));
  const kept = Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, SSH_KNOWN_MAX));
  const next = { at, seen: kept, ...(Number.isFinite(was.last) ? { last: was.last } : {}) };
  const sayNow = (news.length > 0 || held.length > 0 || hm > 0) && !quietFor;
  if (!sayNow) {
    const all = [...held, ...news.map(sshKey)];
    const more = hm + Math.max(0, all.length - SSH_HELD_MAX);
    if (all.length) next.held = all.slice(-SSH_HELD_MAX);
    if (more) next.hm = more;
  }
  // Nothing newer in the list after all: left as it was, so it costs no write.
  if (!sayNow && !seeding && !fresh.length) return;
  state.ssh = next;
  if (!sayNow) return;
  // The held ones by their key in the list (with where); one that has left the helper's list, by when and who alone.
  const byKey = new Map(list.map((x) => [sshKey(x), x]));
  const out = [...held.map((k) => byKey.get(k) || { at: keyAt(k), u: String(k).slice(String(k).indexOf(":") + 1) }), ...news]
    .filter((x, i, xs) => xs.findIndex((y) => sshKey(y) === sshKey(x)) === i).sort((a, b) => a.at - b.at);
  state.ssh = { ...next, last: nowS };
  await send({ type: "server.ssh", logins: out.map((x) => ({ at: x.at * 1000, u: x.u, ...(x.ip ? { ip: x.ip } : {}), ...(x.m ? { m: x.m } : {}),
    ...(x.ip && ipWhere(x.ip) === "lan" ? { lan: true } : {}) })), ...(hm ? { more: hm } : {}), ...named });
}

// a30 for one cron tick. `state.restart` ({bid, rb?}: the boot id last seen, and whether a reboot was waiting for
// updates then) while the row is on; written only when it changes (once a boot). The first sight learns quietly, and
// so does a boot inside a quiet window (`windows`, the config's `maint`: Stay quiet, or a reboot from Upkeep, which
// opens one as the helper says it's rebooting, actions.js windowMoved), or while one is on (`quiet`). Only a helper
// that reports `bid` (1.3.15): a boot time alone moves when a Pi without a clock syncs it.
// A reboot from Upkeep that comes back slow (after its 10 quiet minutes, as rebootUnback allows for) is still its own.
const BOOT_SLACK_MS = 2 * 60e3, REBOOT_SLACK_MS = 20 * 60e3;
export async function checkRestart({ state, box, now, on, quiet = false, windows = [], named = {}, send }) {
  if (!on) { delete state.restart; return; }
  const h = box && box.health;
  if (!h || typeof h.bid !== "string") return;
  const rb = !!h.reboot;
  const was = state.restart && typeof state.restart.bid === "string" ? state.restart : null;
  const memo = { bid: h.bid, ...(rb ? { rb: true } : {}) };
  if (!was || was.bid === h.bid) {
    if (!was || !!was.rb !== rb) state.restart = memo;
    return;
  }
  state.restart = memo;
  const boot = Number.isFinite(h.boot) ? h.boot * 1000 : (box.helperAt || now);
  const asked = (Array.isArray(windows) ? windows : []).some((w) => w && Number.isFinite(w.from) && Number.isFinite(w.until) &&
    boot >= w.from - BOOT_SLACK_MS && boot <= w.until + (w.reboot ? REBOOT_SLACK_MS : BOOT_SLACK_MS));
  if (quiet || asked) return;
  await send({ type: "server.restarted", boot, ...(was.rb ? { waited: true } : {}), ...named });
}

// a32 for one cron tick. The readings are counted in `state.hotRun` ({at, n}: the helper's report time of the last hot
// reading the tick saw, and how many in a row), the state's volatile part; a reading under HOT_C ends the run. The
// stretch said is `state.hot` ({since}), lasting: written when it's said and when it ends. Said at 2 hot readings in a
// row (`n`), or as soon as a Pi says it's throttling; back to normal once the reading is under HOT_CLEAR with nothing
// throttled. Held while a quiet window is on (as a19): nothing said or ended then; still hot after, it's said then.
// Off, or a helper that reports no temperature or throttling (any more): nothing kept, and nothing said. No health at
// all (the helper silent, the server off): the stretch is kept as it is, for its next report.
const HOT_FRESH_MS = 25 * 60e3;
export async function checkHot({ state, box, now, on, quiet = false, named = {}, send }) {
  const h = box && box.health;
  if (!on || !h || (h.temp == null && !h.thr)) { delete state.hotRun; if (!on || h) delete state.hot; return; }
  const at = box.helperAt;
  if (!Number.isFinite(at) || now - at > HOT_FRESH_MS) return;
  const temp = Number.isInteger(h.temp) ? h.temp : null;
  const thr = !!(h.thr && h.thr.now), uv = !!(h.thr && h.thr.uv);
  const run = state.hotRun && Number.isFinite(state.hotRun.at) ? state.hotRun : null;
  if (temp !== null && temp >= HOT_C) {
    if (!run || run.at !== at) state.hotRun = { at, n: Math.min(((run && run.n) || 0) + 1, 9) };
  } else delete state.hotRun;
  const n = state.hotRun ? state.hotRun.n : 0;
  if (quiet) return;
  if (state.hot) {
    if ((temp === null || temp < HOT_CLEAR) && !thr) {
      delete state.hot;
      await send({ type: "server.cool", ...(temp !== null ? { temp } : {}), ...named });
    }
    return;
  }
  if (n < 2 && !thr) return;
  state.hot = { since: now };
  await send({ type: "server.hot", ...(temp !== null ? { temp } : {}), now: thr, uv, since: now, ...named });
}

// a40 for one cron tick (1.3.8). The helper says a run only once it's CPU_RUN_MIN minutes old (`cpu`: {since, pct, top?,
// tp?}, since in epoch seconds), so the tick says it as it comes: once a run, and never within CPU_GAP_H hours of the
// last one said. What was said is `state.cpu` ({at, since}: when, and the run's start in ms), lasting, written only when
// it's said. No back alert: the run just ends. Held while a quiet window is on (busy on purpose); still busy after, it's
// said then. A report over HOT_FRESH_MS old (the helper silent) says nothing. Off: nothing kept.
export async function checkCpu({ state, box, now, on, quiet = false, named = {}, send }) {
  if (!on) { delete state.cpu; return; }
  const cpu = box && box.health && box.health.cpu;
  if (!cpu || !Number.isFinite(cpu.since) || quiet) return;
  const at = box.helperAt;
  if (!Number.isFinite(at) || now - at > HOT_FRESH_MS) return;
  const since = cpu.since * 1000;
  const was = state.cpu && Number.isFinite(state.cpu.at) ? state.cpu : null;
  if (was && (was.since === since || now - was.at < CPU_GAP_H * 3600e3)) return;
  state.cpu = { at: now, since };
  await send({ type: "server.cpu", since, pct: Number.isInteger(cpu.pct) ? cpu.pct : CPU_BUSY, ...(cpu.top ? { top: cpu.top } : {}),
    ...(Number.isInteger(cpu.tp) ? { tp: cpu.tp } : {}), ...named });
}

// a31: the server's name looked up over DNS over HTTPS, at Cloudflare's public resolver (1.1.1.1; its JSON API,
// developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/), its IPv4 addresses only:
// one subrequest a day. [addresses], or null when it didn't answer (that day is skipped quietly).
export const DOH_URL = "https://cloudflare-dns.com/dns-query";
export async function dnsAddrs(host, { timeout = 10_000, ua = "" } = {}) {
  const res = await fetch(`${DOH_URL}?name=${encodeURIComponent(host)}&type=A`, {
    headers: { accept: "application/dns-json", ...(ua ? { "user-agent": ua } : {}) }, signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  if (!body || body.Status !== 0 || !Array.isArray(body.Answer)) return null;
  const addrs = [...new Set(body.Answer.filter((a) => a && a.type === 1 && typeof a.data === "string" && /^\d{1,3}(\.\d{1,3}){3}$/.test(a.data))
    .map((a) => a.data))].filter((a) => a.split(".").every((x) => Number(x) <= 255)).slice(0, 16);
  return addrs.length ? addrs : null;
}

// a31 for the daily run. `state.dns` ({host, seen: {digest: day}}: each address's digest and the UTC day it last
// answered, kept 30 days) while the row is on and the server has a name of its own; the daily run's save writes it
// with the rest, so it costs no write of its own. The first look-up (or a new name) learns quietly. A new address that
// is where one of the network's own devices is now (its endpoint digest, `ep`) isn't said: a home server's dynamic DNS
// following its own address, or a place's new address, which a28 says. `digest`: digest16 with the endpoint salt.
export const DNS_KEEP_DAYS = 30;
export async function checkDns({ state, box, now, on, host, lookup, digest, send }) {
  if (!on || !host) { delete state.dns; return; }
  const day = Math.floor(now / 864e5);
  const was = state.dns && state.dns.host === host && state.dns.seen && typeof state.dns.seen === "object" ? state.dns : null;
  const addrs = await lookup(host);
  if (!addrs) { if (!was) delete state.dns; return; }
  const seen = {};
  if (was) for (const [d, at] of Object.entries(was.seen)) if (/^[0-9a-f]{16}$/.test(d) && Number.isInteger(at) && day - at <= DNS_KEEP_DAYS) seen[d] = at;
  const read = await Promise.all(addrs.map(async (a) => ({ a, d: await digest(a) })));
  const fresh = was ? read.filter((x) => !(x.d in seen)) : [];
  for (const x of read) seen[x.d] = day;
  const kept = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 32);
  state.dns = { host, seen: Object.fromEntries(kept) };
  const eps = new Set(Object.values((box && box.nodes) || {}).flatMap((n) => (n && Array.isArray(n.ep) ? n.ep : [])));
  const said = fresh.filter((x) => !eps.has(x.d));
  if (!said.length) return;
  await send({ type: "server.dns", host, addrs: said.map((x) => x.a) });
}

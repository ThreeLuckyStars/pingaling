// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Put back a backup (1.3.8), the watcher's part. The helper keeps headscale's
// nightly backups and Back up now's on the server (helper 1.3.25's `bl`, with `l` naming each); Upkeep's Backups row lists
// them, and each gets Put this back… (pingaling Pro, like every change to the server): a signed `restore` job, `to` the
// backup's name (nightly-<UTC stamp> or now-<UTC stamp>), only where the helper says it can (`onetap.sc.ro`: headscale as
// a service or a container, its database SQLite). The helper checks the backup, keeps today's database, stops headscale,
// puts the backup's database in, starts it and waits for the devices that answered before; when they don't come back it
// puts today's back by itself. PostgreSQL (`bl.pg`): the row says the One-tap doesn't do it, with the steps by hand.
//
// Nothing here writes KV, and nothing here imports actions.js (which imports this): its One-tap is built there
// (actions.js restoreOneTap) from these words.
import { clockText, dateText } from "./time.js";

export const RO_RE = /^(nightly|now)-\d{8}T\d{6}Z$/;
// The most the helper lists (its RO_LIST).
export const RO_LIST_MAX = 20;
// Checked, today's kept, stopped and put in, the devices back; today's put back by itself if not.
export const RO_STEPS = ["start", "check", "keep", "restore", "verify", "putback"];
// Its longest: the check (a big database) and 5 minutes for the devices, then the put-back.
export const RO_RUN_MS = 20 * 60e3;
// The helper's RO_GAP_S: once in 10 minutes.
export const RO_GAP_S = 600;
export const roCommand = (to) => `sudo pingaling-helper restore ${to}`;
export const RO_UNDO = "sudo pingaling-helper restore --undo";

const epoch = (x) => Number.isInteger(x) && x >= 1e9 && x <= 4e9;

// A name's UTC stamp in epoch seconds ("nightly-20261210T034100Z" → 1796874060); null when it isn't one.
export function roStamp(name) {
  const m = /^(?:nightly|now)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(name));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

// health.bl, bounded (control.js ctlHealth): {n, new?, old?, now?, l?, pg?}. `l` each backup by name, newest first, its
// time the name's own stamp; `pg` headscale's database in PostgreSQL (none kept then: n 0). null when it isn't one.
export function blHealth(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const n = Number.isInteger(b.n) && b.n >= 0 && b.n <= 999 ? b.n : null;
  if (n == null || (n === 0 && b.pg !== true)) return null;
  const out = { n, ...(epoch(b.new) ? { new: b.new } : {}), ...(epoch(b.old) ? { old: b.old } : {}),
    ...(Number.isInteger(b.now) && b.now >= 1 && b.now <= 99 ? { now: b.now } : {}) };
  const seen = new Set();
  const l = (Array.isArray(b.l) ? b.l : [])
    .filter((x) => x && typeof x.f === "string" && RO_RE.test(x.f) && !seen.has(x.f) && seen.add(x.f))
    .map((x) => ({ f: x.f, at: roStamp(x.f) }))
    .filter((x) => epoch(x.at))
    .sort((x, y) => y.at - x.at)
    .slice(0, RO_LIST_MAX);
  if (l.length) out.l = l;
  if (b.pg === true) out.pg = true;
  return out;
}

// When a backup was made, on the server's own clock (`tz`, its offset from UTC in minutes, from the helper's onetap.tz),
// else the watcher's zone: {label: "Dec 10, 3:41 AM", day: "Dec 10"} (with the year when it isn't this year's).
export function roWhen(at, tz, c, now = Date.now()) {
  const ms = at * 1000;
  if (Number.isInteger(tz) && tz >= -840 && tz <= 840) {
    const d = new Date(ms + tz * 60e3), n = new Date(now + tz * 60e3);
    const o = { timeZone: "UTC", month: "short", day: "numeric", ...(d.getUTCFullYear() !== n.getUTCFullYear() ? { year: "numeric" } : {}) };
    const day = d.toLocaleDateString("en-US", o);
    const time = d.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit", ...(c && c.clock === "24h" ? { hourCycle: "h23" } : {}) })
      .replace(/[  ]/g, " ");
    return { label: `${day}, ${time}`, day };
  }
  const day = dateText(ms, now, c);
  const time = clockText(ms, ms, c);
  return { label: `${day}, ${time}`, day };
}

// The Backups row's list (control.js ctlRows): each backup kept, newest first, by name, with when it was made. Its
// `oneTap` comes after (appapi.js oneTapState). `restoreGuide`: PostgreSQL's steps by hand.
export function roRowBits(bl, tz, c, now) {
  const out = {};
  if (bl.l && bl.l.length) {
    out.backups = bl.l.map((x) => ({ name: x.f, kind: x.f.startsWith("now-") ? "now" : "nightly", at: x.at * 1000, ...roWhen(x.at, tz, c, now) }));
  }
  if (bl.pg) out.restoreGuide = PG_STEPS;
  return out;
}

// headscale on PostgreSQL: the helper's backups never hold its database, so putting one back is by hand, with
// PostgreSQL's own tools (its database's name is database.postgres.name in config.yaml; headscale here).
export const PG_STEPS = [
  { label: "Stop headscale first", command: "sudo systemctl stop headscale" },
  { label: "Keep today's database before anything goes in", command: "sudo -u postgres pg_dump -Fc -f /tmp/headscale-today.dump headscale" },
  { label: "Put your backup back over it", command: "sudo -u postgres pg_restore --clean --if-exists -d headscale headscale-backup.dump" },
  { label: "Start headscale and check every device is listed", command: "sudo systemctl start headscale && sudo headscale nodes list" },
];

// A Backups row's words for PostgreSQL (no backups kept here).
export function pgWhat(host) {
  return `headscale on ${host} keeps its database in PostgreSQL, which the helper's nightly backup doesn't hold, so there's nothing here to put back. Back it up and put it back with PostgreSQL's own tools, as below.`;
}

// The One-tap's words (actions.js restoreOneTap).
export function roTapWhat(label, host) {
  return `Puts the ${label} backup back as headscale's database on ${host}. Devices that joined after it sign in again, and renames, routes and keys since are undone. Devices may drop for a minute. Today's database is kept first, and goes back by itself if the devices don't come back. To undo after: ${RO_UNDO}`;
}

// The day a job's backup was made, as the helper said it (its `restore` note, on the server's clock: "The Dec 10 backup
// in · headscale started"), else from its name on the watcher's clock.
function jobDay(job, c) {
  const m = /^The (.{3,20}) backup in\b/.exec(String((job.notes && job.notes.restore) || ""));
  if (m) return m[1];
  const at = roStamp(job.to);
  return at ? dateText(at * 1000, Date.now(), c) : "";
}

// Done: "Put back the Dec 10 backup · 7 of 7 devices back."
export function roDone(job, c) {
  const day = jobDay(job, c);
  const back = /^\d+ of \d+ devices back$/.test(String((job.notes && job.notes.verify) || "")) ? ` · ${job.notes.verify}` : "";
  return `Put back the ${day ? `${day} ` : ""}backup${back}.`;
}

// Under way, step by step.
export function roStep(job, step, host, c) {
  const day = jobDay(job, c);
  const it = day ? `the ${day} backup` : "the backup";
  switch (step) {
    case "check": return `Checking ${it} is whole and made by this headscale or an older one…`;
    case "keep": return `Keeping today's database on ${host} first…`;
    case "restore": return `Stopping headscale and putting ${it} in… Devices may drop for a minute.`;
    case "verify": return job.notes && /so far$/.test(String(job.notes.verify || "")) ? `Waiting for the devices: ${job.notes.verify}…` : "Checking headscale answers and the devices come back…";
    case "putback": return "The devices didn't come back. Putting today's database back…";
    default: return "";
  }
}

// Its rest (actions.js oneTapRest): once in 10 minutes, from the helper's acts.ro {at, to}.
export function roRest(a, host, at, ms, s) {
  const ran = a.ro && epoch(a.ro.at) ? a.ro.at : null;
  if (!ran) return { ran: null, rest: null };
  return { ran, rest: s - ran < RO_GAP_S ? { after: ms(ran + RO_GAP_S), why: `A backup was put back on ${host} from pingaling at ${at(ran)}. It runs at most once every 10 minutes.` } : null };
}

// The fixes a failed restore may suggest (actions.js fixOk): headscale's own status or its container's last lines, and
// room on the disk.
export function roFixOk(fix) {
  return fix === "sudo systemctl status headscale" || fix === "sudo pingaling-helper free-space"
    || /^sudo docker logs --tail 50 [A-Za-z0-9][A-Za-z0-9_.-]{0,52}$/.test(String(fix));
}

// ------------------------------------------------------------------ the demo

// The demo's (App Review guideline 2.1): its 14 nightly backups at 3:41 AM on its own clock (`off`, minutes from UTC) and one from
// Back up now 2 hours ago, by name (control.js demoCtl).
export function demoBl(nowS, off = 0) {
  const o = Number.isInteger(off) ? off * 60 : 0, at = 3 * 3600 + 41 * 60;
  const night = Math.floor((nowS + o - at) / 86400) * 86400 + at - o;
  const stamp = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const l = [{ f: `now-${stamp(nowS - 2 * 3600 - 17 * 60)}`, at: nowS - 2 * 3600 - 17 * 60 }];
  for (let i = 0; i < 14; i++) l.push({ f: `nightly-${stamp(night - i * 86400)}`, at: night - i * 86400 });
  return l.sort((x, y) => y.at - x.at);
}
// Its made-up job (actions.js DEMO_ACT): checked, today's kept, put in, every device back.
export const DEMO_RO_ACT = [[3e3, "check"], [6e3, "keep"], [8e3, "restore"], [14e3, "verify"], [26e3, "done"]];
export function demoRoNotes(a, t, day, kept) {
  const notes = { check: "Whole · headscale 0.29.5 · 6 devices in it · 6 answer now" };
  if (t >= 8e3) notes.keep = kept ? `Today's kept · ${kept}` : "Today's kept";
  if (t >= 14e3) notes.restore = `The ${day} backup in · headscale started`;
  if (t >= 18e3) notes.verify = "4 of 6 devices back so far";
  if (t >= 26e3) notes.verify = "6 of 6 devices back";
  return notes;
}
export const demoRoDone = (label) => `The ${label} backup is back on homelab: 6 of 6 devices back. To undo: ${RO_UNDO}`;

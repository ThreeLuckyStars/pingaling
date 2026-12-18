// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Container health (1.3; the a20 row, "Containers"). Opt-in: the row starts off, and only while it
// is on does the watcher's answer to the server helper's report say `docker: true`, which is the helper's one cue
// to read the server's containers (helper/pingaling-helper, "Docker containers"). The helper reports each
// container's name and how it is, never anything else of it:
//
//   docker: {on: false}                                     a helper that can, while the row is off
//   docker: {on: true, read: false, why}                    docker couldn't be read there (none, denied, daemon, error)
//   docker: {on: true, rt, n, cs: [{n, s, x?, oom?, r?}], part?}
//     s: running | unhealthy | loop | stopped | off         (off: stopped on purpose, created, paused)
//     x: a stopped container's exit code, oom: it ran out of memory, r: a loop's restarts in 15 minutes
//     n: how many there are; part: the list isn't whole (over 256, or trimmed to fit the 64 KiB report)
//   Update image (after helper 1.3.17): `im: true` on the part when docker compose is there to update with,
//     and each container Docker Compose started carries `im`: "c" (one Update image can take), "self" (pingaling's own
//     watcher) or "own" (headscale, Headplane or NetBird, with their own updates). One with none wasn't from compose.
//
// receiveReport (index.js) keeps it in `boxnodes` as `docker` (dockerReport); a container going into trouble or out
// of it, or docker no longer answering, is written at once, inside the helper's write limits; the rest rides along.
// The cron tick (checkDocker) turns it into a20's alerts: Container stopped, Unhealthy and Restart loop once per
// container per trouble, grouped by kind in one tick, and Running again once it has been fine for two
// ticks, replacing the alert it answers when the whole set is back (the same collapse label, as a9's).
// Names the user ignores (settings.alerts.a20.ignore) are never judged.
//
// Two consents (the list free, the alerts Pro): `a20.read` lets the helper read the containers for
// the app's list (Settings › Containers, free; "Show containers" sets it), and `a20.on` is the alerts (pingaling
// Pro), which reads them too and sets `read` when it's switched on. The helper reads while either is set
// (dockerWanted). A container in trouble carries `t`, when the watcher first saw it so (dockerSince), for the list's
// "since"; none on the first read, when the watcher can't know.

export const DOCKER_ROW = "a20";
// The helper's own limits (pingaling-helper DOCKER_MAX, LOOP_N, LOOP_S), for the words and the API.
export const DOCKER_MAX = 256;
export const LOOP_N = 3;
export const LOOP_MIN = 15;
export const IGNORE_MAX = 64;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const STATES = new Set(["running", "unhealthy", "loop", "stopped", "off"]);
export const TROUBLE = ["stopped", "loop", "unhealthy"];
const WHY = new Set(["none", "denied", "daemon", "error"]);
const IM_MARKS = new Set(["c", "self", "own"]);
// A container's `image` in the API: how Update image sees it, only from a helper that says it takes it.
const IMAGE_OF = { c: "compose", self: "self", own: "own" };

export const containerName = (v) => (typeof v === "string" && NAME_RE.test(v) ? v : "");

// The report's docker part as the watcher keeps it, or null (no helper that can, or junk).
// {on, read?: false, why?, rt?, n?, part?, im?, cs?: {name: {s, x?, oom?, r?, im?}}}
export function dockerReport(d) {
  if (!d || typeof d !== "object" || Array.isArray(d) || typeof d.on !== "boolean") return null;
  if (!d.on) return { on: false };
  if (d.read === false) return { on: true, read: false, why: WHY.has(d.why) ? d.why : "error" };
  if (!Array.isArray(d.cs)) return null;
  const cs = {};
  for (const c of d.cs.slice(0, DOCKER_MAX)) {
    const name = containerName(c && c.n);
    if (!name || !STATES.has(c.s) || cs[name]) continue;
    const e = { s: c.s };
    if (c.s === "stopped" && Number.isInteger(c.x) && Math.abs(c.x) < 1e6) e.x = c.x;
    if (c.s === "stopped" && c.oom === true) e.oom = true;
    if (c.s === "loop" && Number.isInteger(c.r) && c.r > 0 && c.r < 100) e.r = c.r;
    if (d.im === true && IM_MARKS.has(c.im)) e.im = c.im;
    cs[name] = e;
  }
  const n = Number.isInteger(d.n) && d.n >= 0 && d.n < 1e6 ? d.n : Object.keys(cs).length;
  return { on: true, rt: d.rt === "podman" ? "podman" : "docker", n, ...(d.part === true ? { part: true } : {}), ...(d.im === true ? { im: true } : {}), cs };
}

const troubleOf = (d) => {
  if (!d || !d.on || d.read === false || !d.cs) return "";
  return Object.entries(d.cs).filter(([, c]) => TROUBLE.includes(c.s)).map(([k, c]) => `${k}:${c.s}`).sort().join(",");
};

// A new report's containers with `t`, when each one in trouble was first seen so: kept from the last report while it
// stays in the same trouble, now for one that went into it since. None on a first read (or after docker didn't
// answer), since it may have been so for a while; none once it's out of trouble.
export function dockerSince(prev, next, now) {
  if (!next || !next.cs) return next;
  const before = prev && prev.on && prev.read !== false && prev.cs ? prev.cs : null;
  const cs = {};
  for (const [name, c] of Object.entries(next.cs)) {
    const { t: _, ...e } = c;
    const p = before && before[name];
    if (TROUBLE.includes(c.s) && before) e.t = p && p.s === c.s ? (Number.isFinite(p.t) ? p.t : undefined) : now;
    if (e.t === undefined) delete e.t;
    cs[name] = e;
  }
  return { ...next, cs };
}

// Whether a new report's docker part is news to write at once (`changed`): a container into or out of trouble,
// docker answering or not, the switch taking hold, a helper that can (or no longer). Anything else (a new container that runs, an exit code, the
// count) is `minor`, which rides the next write.
export function dockerNews(prev, next) {
  const a = prev || null, b = next || null;
  const changed = troubleOf(a) !== troubleOf(b) || !!a !== !!b || !!(a && a.on) !== !!(b && b.on) || (!!a && a.read === false) !== (!!b && b.read === false);
  const minor = !changed && JSON.stringify(a) !== JSON.stringify(b);
  return { changed, minor };
}

// The row's switch, as the tick last saw it (`state.docker.on`): what the helper is told in the answer to its
// report. Read from the `state` doc the report reads anyway (helper.js), so a report costs no extra read; a switch
// reaches the helper within a tick and a minute.
// `read` alone ({read: true}, no alerts) is the free list's consent, kept the same way.
export const dockerWanted = (state) => !!(state && state.docker && (state.docker.on === true || state.docker.read === true));

// Whether a20's settings ask the helper to read: the list (`read`) or the alerts (`on`).
export const readWanted = (row) => !!(row && (row.on === true || row.read === true));

// The names a20's Edit ignores: valid container names, deduplicated, at most IGNORE_MAX.
export const ignoreList = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => containerName(String(x))).filter(Boolean))].slice(0, IGNORE_MAX) : null);

// The API's view of a20 (GET /api/v1/alerts): what the helper read, for the app's list and its ignore switches.
// null while no helper that can has reported.
// `read`: the list is asked for (a20.read, or the alerts on), whether or not the helper has caught up yet. A
// container's `since` (epoch ms) is when the watcher first saw it in its trouble, when it knows.
// The demo's made-up containers (`demo`) are read exactly while they're asked for.
export function dockerView(box, settings) {
  const d = box && box.docker;
  const row = settings && settings.alerts && settings.alerts[DOCKER_ROW];
  const ignore = ignoreList(row && row.ignore) || [];
  const read = readWanted(row);
  if (!d) return { ignore, read, containers: null };
  if (d.demo && !read) return { ignore, read, containers: { reading: false, read: null, why: null, runtime: null, total: null, partial: false, at: (box && (box.helperAt || box.at)) || null, list: [] } };
  const containers = { reading: !!d.on, read: d.on ? d.read !== false : null, why: d.read === false ? d.why : null, runtime: d.rt || null,
    total: Number.isInteger(d.n) ? d.n : null, partial: !!d.part, at: (box && (box.helperAt || box.at)) || null,
    list: Object.entries(d.cs || {}).map(([name, c]) => ({ name, state: c.s === "loop" ? "restart-loop" : c.s,
      ...(c.x !== undefined ? { exitCode: c.x } : {}), ...(c.oom ? { outOfMemory: true } : {}), ...(c.r ? { restarts: c.r } : {}),
      ...(Number.isFinite(c.t) ? { since: c.t } : {}), ...(ignore.includes(name) ? { ignored: true } : {}),
      // "compose" (Update image can take it), "self", "own", or "run" (not from Docker Compose).
      ...(d.im === true ? { image: IMAGE_OF[c.im] || "run" } : {}) })) };
  return { ignore, read, containers };
}

const KIND_TYPE = { stopped: "container.down", unhealthy: "container.unhealthy", loop: "container.loop" };
const STALE_MS = 60 * 60 * 1000; // the helper's report this old says nothing (index.js BOX_STALE_MS)

// a20 for one cron tick. `state.docker` ({on: true, said: {name: {k, since, g, fine?}}}) while the row is on (none
// while it's off), lasting, written with the tick's state when it changes. `send(event)` fires a20 (index.js).
// Holds (says nothing, keeps what was said) while the row is off (then forgets), docker isn't read, the report is stale or the server's own checks fail (a1's to say).
// In maintenance (`quiet`) nothing is sent: a container that's fine again is forgotten, one still in trouble when
// it ends was already said or is said then.
export async function checkDocker({ settings, box, state, now, serverOk, quiet, send }) {
  const row = settings && settings.alerts && settings.alerts[DOCKER_ROW];
  if (!row || row.on !== true) {
    // The list alone (a20.read): the helper keeps reading, and nothing is judged or said.
    if (readWanted(row)) { if (!(state.docker && state.docker.read === true && !state.docker.on)) state.docker = { read: true }; }
    else delete state.docker;
    return;
  }
  if (!state.docker || state.docker.on !== true) state.docker = { on: true, said: {} };
  const d = box && box.docker;
  const at = box && (box.helperAt || box.at);
  if (!d || !d.on || d.read === false || !d.cs || !at || now - at > STALE_MS || !serverOk) return;
  const ignore = new Set(ignoreList(row.ignore) || []);
  const said = { ...((state.docker && state.docker.said) || {}) };
  let moved = false;
  const fresh = {};
  for (const [name, c] of Object.entries(d.cs)) if (!ignore.has(name)) fresh[name] = c;
  // Said before, and now ignored, stopped on purpose or gone (not just left off a partial list): forgotten quietly.
  for (const name of Object.keys(said)) {
    const c = fresh[name];
    if (ignore.has(name) || (c && c.s === "off") || (!c && !d.part)) { delete said[name]; moved = true; }
  }
  // Fine again: Running again on the second tick that finds it so; trouble again before then is still the same.
  const back = [];
  for (const [name, h] of Object.entries(said)) {
    const c = fresh[name];
    if (!c) continue;
    if (c.s === "running") {
      if (!h.fine) { said[name] = { ...h, fine: now }; moved = true; }
      else back.push(name);
    } else if (h.fine) { const { fine: _, ...rest } = h; said[name] = rest; moved = true; }
  }
  // New trouble, or another kind of it, grouped by kind.
  const news = { stopped: [], loop: [], unhealthy: [] };
  for (const [name, c] of Object.entries(fresh)) {
    if (!TROUBLE.includes(c.s)) continue;
    const h = said[name];
    if (h && h.k === c.s) continue;
    news[c.s].push(name);
  }
  if (quiet) {
    for (const name of back) delete said[name];
    if (back.length) moved = true;
    if (moved) setSaid(state, said);
    return;
  }
  const events = [];
  for (const k of TROUBLE) {
    const names = news[k].sort();
    if (!names.length) continue;
    const g = `ctr:${names.join(",")}`;
    for (const name of names) said[name] = { k, since: (said[name] && said[name].since) || now, g };
    events.push({ type: KIND_TYPE[k], group: g, since: now,
      containers: names.map((name) => ({ name, ...fresh[name] })) });
    moved = true;
  }
  if (back.length) {
    back.sort();
    // The same collapse label as the alert it answers when that whole set is back together, else its own (as a9's).
    const groups = new Set(back.map((n) => said[n].g));
    const whole = groups.size === 1 && Object.entries(said).filter(([, h]) => h.g === [...groups][0]).every(([n]) => back.includes(n)) ? [...groups][0] : null;
    events.push({ type: "container.up", group: whole || `ctrback:${back.join(",")}`, since: Math.min(...back.map((n) => said[n].since)), until: now,
      containers: back.map((name) => ({ name, k: said[name].k, since: said[name].since, until: now })) });
    for (const name of back) delete said[name];
    moved = true;
  }
  if (moved) setSaid(state, said);
  for (const event of events) await send(event);
}

function setSaid(state, said) {
  state.docker = { on: true, said };
}

// A stored memo that isn't one is none (loadState): the alerts' ({on, said}) or the list's alone ({read}).
export const dockerMemo = (m) => (m && typeof m === "object" && m.on === true && m.said && typeof m.said === "object" && !Array.isArray(m.said) ? { on: true, said: m.said }
  : m && typeof m === "object" && m.read === true ? { read: true } : undefined);

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Smart One-tap (1.3): Update
// Tailscale, Security updates and Reboot from Upkeep, plus Approve another
// device; and (1.3.17) Update Docker, from Docker's own apt repository;
// and (1.3.21) the server one-taps: Update Caddy, Update nginx, Turn on
// automatic updates, Restart a service, Free up disk space and Restart a container;
// and (1.3.27) Update NetBird, a self-hosted NetBird server's docker compose setup on a plain helper's machine.
// Pingaling Pro in the app; the free way stays the helper's commands.
//
// Each ask is signed on the phone (Face ID or the passcode, a P-256 key in its
// Secure Enclave), and the helper on the server checks that signature against
// the keys its owner trusted there (helper 1.3.0). This watcher never checks
// or makes a signature, and never needs to be trusted: it keeps the ask as
// data, one job at a time (onetap.js's `helper:job`, beside Install and Roll
// back), hands it to the helper in the answer to its next report, and moves it
// forward as the helper says. So a stolen watcher key can hold an ask back or
// drop it, never make one, change one or replay one.
//
// What the watcher adds, because only it can see them:
//   - The reboot guard: no reboot while an outage that opened in the last
//     6 hours is open (Server down, Admin down, a site down, an exit node
//     offline, a late check-in, a stopped container), checked when asked and
//     again when the helper is handed the job.
//   - The rate limits it can say: 10 asks an hour (refusals count), 3
//     reboots a day, none within 15 minutes of a boot. The helper keeps its own.
//   - A 10-minute quiet window while the server reboots (maint.js, marked as
//     this reboot): Server down doesn't page for a reboot the person asked
//     for. It ends early once the reboot checks out; if the server isn't back
//     in 10 minutes, the job fails and Server down says so in plain words.
//   - The job's state for the app: queued, then the helper's steps, each with
//     its note, then done or failed in the helper's own words.
//
// Approve another device: a device the helper doesn't trust yet leaves its
// public key here (`POST /api/v1/upkeep/trust-ask`, at most 3, an hour each);
// a device it trusts shows it, with a code to compare on both screens, and
// signs a `trust` ask for it. The helper adds the key only on that signature.
//
// One-tap devices (1.3.7): the devices the helper trusts, and Remove, an `untrust` ask for one of them
// (`to` its fingerprint), signed on a device the helper trusts like every ask. Only for a helper that says it takes
// them (its report's `onetap.rm`); else the command, the free way. When each last asked is the watcher's own note
// (the asks doc's `used`, by the signing key's fingerprint, written with the hour's count: no extra write).
import { clockText, dateText, localParts } from "./time.js";
import { conf, noHeadscale, plainKind } from "./config.js";
import { netWord } from "./alerts.js";
import { demoCtl, offlineSecs } from "./control.js";
import { DEMO_RO_ACT, RO_RE, RO_RUN_MS, RO_STEPS, demoRoDone, demoRoNotes, roCommand, roDone, roFixOk, roRest, roStamp, roStep, roTapWhat, roWhen } from "./restore.js";

// Where no headscale answers through Caddy or nginx (1.3.26): a WireGuard server, a plain helper's machine. `c`, else
// the config of the request or tick under way.
const noHs = (c) => noHeadscale((c && c.kind) || conf().kind);

export const JOB_KEY = "helper:job";
export const ASKS_KEY = "helper:asks";          // the hour's asks, and the day's reboots
export const TRUST_KEY = "helper:trustasks";    // devices waiting to be approved
// The server one-taps (1.3.21): only for an app that knows `srvfix` (appapi.js), only with helper 1.3.9 or later.
// And Turn on the brute-force guard (`guard`, fail2ban's SSH jail) and Back up now (`backup`, the nightly backup).
export const SRVFIX_KINDS = ["caddy", "nginx", "autoupdates", "restart", "cleanup", "container", "guard", "backup"];
// Update NetBird (1.3.27): only for an app that knows `app135` (appapi.js), only with helper 1.3.13 or later.
export const NB_KINDS = ["netbird"];
// Update Headplane (1.3.31): only for an app that knows `app136` (appapi.js), only with helper 1.3.15 or later.
export const HP_KINDS = ["headplane"];
// Roll back the access rules (1.3.7): only for an app that knows `rules137` (appapi.js), only with a helper
// that says it takes it (its report's `onetap.rl`, helper 1.3.17).
export const RULES_KINDS = ["rules"];
// Update a container's image and Wake a device: only for an app that knows `imgwake` (appapi.js), only
// with a helper that says it takes them: its docker part's `im: true` (image), a device's `wk` (wake).
export const IMGWAKE_KINDS = ["image", "wake"];
export const KINDS = ["tailscale", "security", "reboot", "trust", "docker", ...SRVFIX_KINDS, ...NB_KINDS, ...HP_KINDS, ...RULES_KINDS, ...IMGWAKE_KINDS, "untrust"];
// Tonight at 3 AM (1.3.8): these One-taps may be set for the next 3:00 AM in the server's own time (the ask's
// signed `run`, the only one there is), for an app that knows `tonight`, with a helper that takes it (its report's
// `onetap.lt`). The helper keeps them (later.json) and starts each then; `cancel` takes one off again, signed like any
// ask (`to`: its id).
export const LATER_KINDS = ["security", "reboot", "docker", "image"];
export const LATER_RUN = "03:00";
KINDS.push("cancel");
export const STEPS = {
  tailscale: ["start", "check", "install", "verify", "putback"],
  security: ["start", "check", "download", "install", "verify"],
  reboot: ["start", "check", "reboot", "back"],
  trust: ["start"],
  untrust: ["start"],
  docker: ["start", "check", "install", "verify", "putback"],
  caddy: ["start", "check", "install", "verify", "putback"],
  nginx: ["start", "check", "install", "verify", "putback"],
  autoupdates: ["start", "check", "install", "verify"],
  restart: ["start", "check", "restart", "verify"],
  cleanup: ["start", "check", "clean", "verify"],
  container: ["start", "check", "restart", "verify"],
  guard: ["start", "check", "install", "verify"],
  backup: ["start", "backup", "verify"],
  netbird: ["start", "check", "install", "verify", "putback"],
  headplane: ["start", "check", "install", "verify", "putback"],
  // 1.3.7: the nightly copy from before the change checked by this headscale, today's kept, the copy put back,
  // headscale answers.
  rules: ["start", "check", "backup", "rules", "verify"],
  // checked, the old image kept as the way back and the new one pulled, the service recreated on it, watched
  // for 30 seconds; the old image put back by itself when it doesn't stay up.
  image: ["start", "check", "pull", "up", "verify", "putback"],
  // checked it's on the server's own network, the wake-up sent, up to 2 minutes for it to come online.
  wake: ["start", "check", "send", "wait"],
  // 1.3.8: Cancel, a One-tap set for 3 AM taken off.
  cancel: ["start"],
};
// 1.3.8: a One-tap set for 3 AM ends its ask at "later" (done: set; failed: dropped before it ran), and starts again
// then: a step of its own outside the kind's list (actionSaid), so the steps the app counts stay as they were.
export const LATER_STEP = "later";
// Started, then no word from the helper this long: given up on. A security
// run is never stopped partway on the server; the app stops waiting at 45
// minutes. A reboot has 10 minutes to come back from "rebooting".
export const RUN_MS = { tailscale: 10 * 60e3, security: 45 * 60e3, reboot: 10 * 60e3, trust: 10 * 60e3, untrust: 10 * 60e3, docker: 15 * 60e3,
  caddy: 15 * 60e3, nginx: 15 * 60e3, autoupdates: 15 * 60e3, restart: 5 * 60e3, cleanup: 30 * 60e3, container: 5 * 60e3,
  // Back up now (1.3.4): sqlite3's copy and its check get 10 minutes each on the helper, then tar, after up
  // to 2 minutes for the helper's lock: 25 before it's given up on.
  guard: 15 * 60e3, backup: 25 * 60e3,
  // Update NetBird (1.3.27): its store's backup and NetBird's images pulled in its check, then up to 2 minutes each for
  // it to come back and, failing that, for the put-back; each step says so as it starts.
  netbird: 20 * 60e3,
  // Update Headplane (1.3.31): its image pulled in its check (up to 10 minutes), then up to 2 minutes each for it to come
  // back and, failing that, for the put-back.
  headplane: 20 * 60e3,
  // Roll back the access rules (1.3.7): headscale's own check of the copy, then up to 2 minutes for it to restart and
  // answer, and as long again to put today's back if it doesn't.
  rules: 15 * 60e3,
  // Update image: a pull of up to 15 minutes on the helper, then up to 5 for the recreate, 30 seconds of
  // watching, and as long again to put the old one back.
  image: 25 * 60e3,
  // Wake: up to 2 minutes for it to come online.
  wake: 5 * 60e3,
  // Cancel (1.3.8): the helper's own list, at once.
  cancel: 10 * 60e3 };
export const GUARD_MS = 6 * 3600e3;             // an outage this recent blocks a reboot
export const ASKS_HOUR = 10;
export const REBOOTS_DAY = 3;
export const BOOT_MIN_MS = 15 * 60e3;
// The helper's own rate limits (its act_limits, same numbers), mirrored so a One-tap's rest shows before the tap
// (1.3.22, oneTapRest): security at most once an hour, a version that didn't work waits an hour, a service or
// a container 3 restarts an hour, Back up now once in 10 minutes, Free up disk space once an hour, a reboot 3 a day and
// never in the 15 minutes after a boot (REBOOTS_DAY, BOOT_MIN_MS).
export const SEC_GAP_S = 3600;
export const RETRY_S = 3600;
export const RS_HOUR_MAX = 3;
export const CT_HOUR_MAX = 3;
// Update image: a container's image at most 3 times an hour (the helper's IM_HOUR_MAX).
export const IM_HOUR_MAX = 3;
export const BK_GAP_S = 600;
export const CU_GAP_S = 3600;
// Roll back the access rules (1.3.7): once in 10 minutes (the helper's RL_GAP_S).
export const RL_GAP_S = 600;
export const ASK_LIFE_S = 15 * 60;
export const ASK_SKEW_S = 5 * 60;
export const TRUST_ASKS_MAX = 3;
export const TRUST_ASK_MS = 60 * 60e3;
// The helper that takes them, and the commands, the free way.
export const ACTIONS_MIN = "1.3.0";
// Update Docker (1.3.17): the helper that takes it, and says how Docker is installed (its report's `dk`).
export const DOCKER_MIN = "1.3.5";
// The server one-taps (1.3.21): the helper that takes them.
export const SRVFIX_MIN = "1.3.9";
// Update NetBird and NetBird's backup (1.3.27): the helper that finds NetBird's server and takes them.
export const NETBIRD_MIN = "1.3.13";
// Update Headplane (1.3.31): the helper that says how Headplane runs (its report's `hp`) and takes it.
export const HEADPLANE_MIN = "1.3.15";
export const COMMANDS = {
  tailscale: "sudo pingaling-helper update tailscale",
  security: "sudo pingaling-helper security-updates",
  reboot: "sudo pingaling-helper reboot",
  docker: "sudo pingaling-helper update docker",
  caddy: "sudo pingaling-helper update caddy",
  nginx: "sudo pingaling-helper update nginx",
  autoupdates: "sudo pingaling-helper auto-updates",
  cleanup: "sudo pingaling-helper free-space",
  guard: "sudo pingaling-helper guard-on",
  backup: "sudo pingaling-helper backup",
  netbird: "sudo pingaling-helper update netbird",
  headplane: "sudo pingaling-helper update headplane",
  rules: "sudo pingaling-helper rules --rollback",
};
// The command for a kind, the free way: a restart names its service or container (`to`).
export const commandOf = (kind, to) => (kind === "restart" ? `sudo pingaling-helper restart ${to}`
  : kind === "container" ? `sudo pingaling-helper restart-container ${to}`
  : kind === "image" ? `sudo pingaling-helper update-image ${to}`
  : kind === "wake" ? `sudo pingaling-helper wake ${to}`
  : kind === "untrust" ? `sudo pingaling-helper keys --remove ${to}`
  // 1.3.8: the server-control One-taps name what they change.
  : CTL_COMMAND[kind] ? CTL_COMMAND[kind](to) : COMMANDS[kind] || null);
// The only commands a failed step may suggest (the helper's `fix`); a restart's also its own service's status, a
// container's its own last log lines (fixOk).
export const FIXES = ["sudo dpkg --configure -a", "sudo systemctl restart tailscaled", "sudo systemctl status tailscaled", "sudo pingaling-helper status",
  "sudo systemctl status docker", "sudo systemctl status caddy", "sudo systemctl status nginx", "sudo nginx -t",
  "sudo caddy validate --config /etc/caddy/Caddyfile", "sudo systemctl status apt-daily-upgrade.timer",
  "sudo systemctl status fail2ban", "sudo pingaling-helper backup",
  // 1.3.22: "There isn't room on homelab …": Free up disk space, the free way.
  "sudo pingaling-helper free-space"];
export const fixOk = (fix, kind, to) => FIXES.includes(fix)
  || (kind === "restart" && UNIT_RE.test(String(to)) && fix === `sudo systemctl status ${to}`)
  || (kind === "container" && CTR_RE.test(String(to)) && (fix === `sudo docker logs --tail 50 ${to}` || fix === `sudo podman logs --tail 50 ${to}`))
  // Update image: the container's own last log lines.
  || (kind === "image" && CTR_RE.test(String(to)) && fix === `sudo docker logs --tail 50 ${to}`)
  // Update NetBird (1.3.27) and Update Headplane (1.3.31): its own container's last lines, by the container's name.
  || ((kind === "netbird" || kind === "headplane") && /^sudo docker logs --tail 50 [A-Za-z0-9][A-Za-z0-9_.-]{0,52}$/.test(String(fix)))
  // Roll back the access rules (1.3.7): headscale that doesn't answer after today's went back.
  || (kind === "rules" && fix === "sudo systemctl status headscale")
  // 1.3.8: headscale's own status or container's logs after a restart or a relay change, Caddy's, and an
  // exit's container's own last lines.
  || ((kind === "service" || kind === "relay") && (fix === "sudo systemctl status headscale" || fix === "sudo systemctl status caddy"
    || /^sudo docker logs --tail 50 [A-Za-z0-9][A-Za-z0-9_.-]{0,52}$/.test(String(fix)) || /^sudo caddy validate --config \/[A-Za-z0-9_./-]{1,120}$/.test(String(fix))))
  // 1.3.8 (helper 1.3.25): a restart refused because headscale turns away its own config: its configtest, by hand.
  || (kind === "service" && (fix === "sudo headscale configtest" || /^sudo docker exec [A-Za-z0-9][A-Za-z0-9_.-]{0,52} headscale configtest$/.test(String(fix))))
  || (kind === "exit" && CTR_RE.test(String(to)) && (fix === `sudo docker logs --tail 50 ${to}` || fix === `sudo podman logs --tail 50 ${to}`))
  // The boot trap's fix: what the server's resolv.conf says, or Tailscale's own settings.
  || (kind === "bootdns" && (fix === "cat /etc/resolv.conf" || fix === "tailscale debug prefs"))
  // Put back: headscale's own status or its container's last lines.
  || (kind === "restore" && roFixOk(fix));

const ID_RE = /^[0-9a-f]{16}$/;
const FP_RE = /^[0-9a-f]{16}$/;
const VER_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const KEY_RE = /^p256:A[g-z0-9+/][A-Za-z0-9+/]{42}$/;
const NAME_RE = /^[A-Za-z0-9-]{1,24}$/;
const SIG_RE = /^[A-Za-z0-9+/]{8,200}={0,2}$/;
// What a restart may name (1.3.21): a systemd service (58 characters at most, so its status command fits 80), and a
// container (53 at most, for its logs command); as the helper's unit_ok and ctr_ok.
export const UNIT_RE = /^[A-Za-z0-9][A-Za-z0-9@._:-]{0,49}\.service$/;
export const CTR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,52}$/;
const NOS = ["openssl", "container", "synology", "unraid", "qnap", "truenas", "proxmox", "image", "apk", "pacman", "pm", "systemd"];
const TS_HOW = ["apt", "dnf", "static", "other"];
// How Docker's engine is installed (helper 1.3.5's `dk`): only `apt` (Docker's own apt repository) updates in one tap.
const DK_HOW = ["apt", "dnf", "distro", "snap", "static", "other"];
// How Caddy is installed (helper 1.3.9's `cd`): only `apt` (Caddy's own apt repository, its program as the package put
// it there) updates in one tap.
const CD_HOW = ["apt", "custom", "distro", "dnf", "other"];
// Where the nginx program came from (the helper's `ng`): nginx.org's own repository, the system's
// own package (`distro`, never compared with nginx.org's releases: index.js aroundOn), or by hand.
const NG_HOW = ["nginx.org", "distro", "other"];
// NetBird's server on a plain helper's machine (helper 1.3.13's `nb`, `nbset`, `nbdb`): how it runs (only `compose`
// updates in one tap; `pinned`, a compose setup whose images are pinned to a tag the helper doesn't move), which setup
// (`combined`: netbird-server, `split`: management, signal and relay), and its store's engine.
const NB_HOW = ["compose", "pinned", "docker", "podman", "systemd", "k8s", "other"];
const NB_SET = ["combined", "split"];
const NB_DB = ["sqlite", "postgres", "mysql"];
// Headplane beside headscale (helper 1.3.15's `hp`): how it runs. Only `compose` (Headplane's own image in docker compose,
// tagged with a version, latest or its minor) updates in one tap; `pinned`, a compose setup whose image is pinned to a
// digest or a tag the helper doesn't move (next, a beta); `image`, compose with another image than Headplane's own;
// `native`, its own systemd service (a build from its source).
const HP_HOW = ["compose", "pinned", "image", "docker", "podman", "native", "k8s", "other"];
// 1.3.8 (helper 1.3.25's `hpr`, with `hp` docker): Headplane started by plain docker run, and whether its update can make
// its container again with exactly the same settings: ok, or why not (a word the helper's hourly look reads from docker
// inspect; HPR_SAID says each). No `hpr`: a helper that doesn't update docker run.
const HPR = ["ok", "pinned", "image", "autorm", "link", "netctr", "volfrom", "gpu", "ipc", "pid", "uts", "userns", "mac", "entrypoint",
  "healthcheck", "seccomp", "mount", "device", "io", "netopt", "envline", "labelline", "other"];
const HPR_SAID = {
  autorm: "--rm", link: "a legacy --link", netctr: "another container's network", volfrom: "--volumes-from", gpu: "a GPU (--gpus)",
  ipc: "another container's IPC", pid: "another container's PID space", uts: "another container's UTS space", userns: "a user namespace setting",
  mac: "a fixed MAC address", entrypoint: "a multi-word entrypoint", healthcheck: "an exec-form health check", seccomp: "its own seccomp profile",
  mount: "a --mount with options", device: "a device path with a colon", io: "per-disk I/O limits", netopt: "network driver options",
  envline: "an env value with a line break", labelline: "a label with a line break",
};

const ver = (s) => String(s).split(".").map(Number);
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
export const isAction = (job) => !!job && KINDS.includes(job.kind);
export const keyOk = (k) => typeof k === "string" && KEY_RE.test(k);
export const nameOk = (n) => typeof n === "string" && NAME_RE.test(n);

// A key's fingerprint, as the helper and the app make it: the first 16 hex of
// SHA-256 over its 33 bytes.
export async function keyFp(key) {
  const raw = Uint8Array.from(atob(key.slice(5)), (ch) => ch.charCodeAt(0));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// The code both screens show while one device approves another: 12 of the
// fingerprint's characters (48 bits: too many for a watcher to make a key of
// its own that shows the same), in fours of three. The app works its own out
// from the key it signs and never shows this one; it's here for the page and tests.
export const fpCode = (fp) => fp.slice(0, 12).match(/.{1,3}/g).join(" ").toUpperCase();

// The report's `onetap` (helper 1.3.0), bounded: {hid, keys: [{fp, name}],
// pm?, no?, ts?, auto?, dk?, cd?, ng?, ssh?}; null for anything else. `ssh` (helper
// 1.3.8): the port sshd answers on, for the Firewall row (vitals.js firewallOff).
// `cd` (helper 1.3.9): how Caddy is installed.
export function helperOneTap(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || typeof v.hid !== "string" || !ID_RE.test(v.hid)) return null;
  const keys = (Array.isArray(v.keys) ? v.keys : []).filter((k) => k && FP_RE.test(String(k.fp)) && NAME_RE.test(String(k.name)))
    .slice(0, 5).map((k) => ({ fp: k.fp, name: k.name }));
  const out = { hid: v.hid, keys };
  if (v.pm === "apt" || v.pm === "dnf") out.pm = v.pm;
  if (NOS.includes(v.no)) out.no = v.no;
  if (TS_HOW.includes(v.ts)) out.ts = v.ts;
  if (DK_HOW.includes(v.dk)) out.dk = v.dk;
  if (CD_HOW.includes(v.cd)) out.cd = v.cd;
  if (NG_HOW.includes(v.ng)) out.ng = v.ng;
  if (Number.isInteger(v.ssh) && v.ssh >= 1 && v.ssh <= 65535) out.ssh = v.ssh;
  if (NB_HOW.includes(v.nb)) out.nb = v.nb;
  if (NB_SET.includes(v.nbset)) out.nbset = v.nbset;
  if (NB_DB.includes(v.nbdb)) out.nbdb = v.nbdb;
  if (HP_HOW.includes(v.hp)) out.hp = v.hp;
  if (v.hp === "docker" && HPR.includes(v.hpr)) out.hpr = v.hpr;
  if (v.auto === true) out.auto = true;
  // 1.3.7 (helper source after 1.3.15): it takes `untrust` asks, so One-tap devices can remove one in one tap.
  if (v.rm === true) out.rm = true;
  // 1.3.7 (helper 1.3.17): it takes `rules` asks (Roll back the access rules), where it reads headscale.
  if (v.rl === true) out.rl = true;
  // It takes Install and Roll back only as signed asks (`sj`), so none goes to it without one.
  if (v.sj === true) out.sj = true;
  // 1.3.8: what the server-control One-taps can do here (ctlCaps): restart headscale or Caddy (`sv`), an
  // exit's container by its node (`xr`), headscale's relay settings (`ry`).
  const sc = ctlCaps(v.sc);
  if (sc) out.sc = sc;
  const acts = helperActs(v.acts);
  if (acts) out.acts = acts;
  // 1.3.8: it takes asks set for 3 AM (`lt`), the server's offset from UTC in minutes (`tz`, for the app's
  // "3:00 AM, homelab's time"), and the ones set now (`later`: [{id, k, to, at}], `at` its 3 AM in epoch seconds). Read
  // from its later.json as it is, never against the clock: a steady report stays the same.
  if (v.lt === true) out.lt = true;
  if (Number.isInteger(v.tz) && v.tz >= -840 && v.tz <= 840) out.tz = v.tz;
  const later = (Array.isArray(v.later) ? v.later : []).filter((e) => e && ID_RE.test(String(e.id)) && LATER_KINDS.includes(e.k) && EPOCH(e.at)
    && laterTo(e.k, e.to)).slice(0, LATER_MAX).map((e) => ({ id: e.id, k: e.k, to: e.to, at: e.at }));
  if (later.length) out.later = later;
  return out;
}
// The most One-taps set for 3 AM at once (the helper's LATER_MAX): one of each kind, a container's image each.
export const LATER_MAX = 4;
// What a One-tap set for 3 AM is for, by its kind: the count of security fixes, "-" for a reboot, Docker's version, a
// container's name (as askShape takes them).
const laterTo = (k, to) => typeof to === "string" && (k === "security" ? /^[1-9]\d{0,4}$/.test(to) : k === "reboot" ? to === "-"
  : k === "docker" ? VER_RE.test(to) : CTR_RE.test(to));

// The times the helper's rate limits read (helper 1.3.10's `onetap.acts`, its acts.json as it is, epoch seconds), bounded:
// {rb: [t], sec: t, ts|dk|caddy|nginx|nb|hp: {to, at, ok}, rs: {unit: [t]}, ct: {name: [t]}, im: {name: [t]}, bk: {at, ok}, cu: t,
// rl: {at, ok}}; null for none. `rl` (1.3.7): Roll back the access rules. `im`: each container's image updates.
// Never read against the clock here, so a steady report stays the same and costs no write (oneTapRest reads them).
const EPOCH = (t) => Number.isInteger(t) && t >= 1e9 && t < 1e10;
function helperActs(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  const times = (a, n) => (Array.isArray(a) ? a.filter(EPOCH).sort((x, y) => x - y).slice(-n) : []);
  const rb = times(v.rb, REBOOTS_DAY);
  if (rb.length) out.rb = rb;
  if (EPOCH(v.sec)) out.sec = v.sec;
  for (const k of ["ts", "dk", "caddy", "nginx", "nb", "hp"]) {
    const t = v[k];
    if (t && typeof t === "object" && VER_RE.test(String(t.to)) && EPOCH(t.at)) out[k] = { to: t.to, at: t.at, ok: t.ok === true };
  }
  for (const [k, re, n] of [["rs", UNIT_RE, RS_HOUR_MAX], ["ct", CTR_RE, CT_HOUR_MAX], ["im", CTR_RE, IM_HOUR_MAX]]) {
    const m = v[k];
    if (!m || typeof m !== "object" || Array.isArray(m)) continue;
    const kept = Object.entries(m).filter(([name]) => re.test(name)).map(([name, a]) => [name, times(a, n)]).filter(([, a]) => a.length).slice(0, 8);
    if (kept.length) out[k] = Object.fromEntries(kept);
  }
  if (v.bk && typeof v.bk === "object" && EPOCH(v.bk.at)) out.bk = { at: v.bk.at, ok: v.bk.ok === true };
  if (EPOCH(v.cu)) out.cu = v.cu;
  if (v.rl && typeof v.rl === "object" && EPOCH(v.rl.at)) out.rl = { at: v.rl.at, ok: v.rl.ok === true };
  // 1.3.8: a network setting changed (`tn`) or headscale's relay settings (`ry`), {at, w}; headscale's or Caddy's restarts
  // (`sv`, [{s, at}]) and an exit's container's (`xr`, [{n, at}]), the hour's.
  for (const k of ["tn", "ry"]) if (v[k] && typeof v[k] === "object" && EPOCH(v[k].at) && /^[a-z0-9-]{1,16}$/.test(String(v[k].w))) out[k] = { at: v[k].at, w: v[k].w };
  if (v.bd && typeof v.bd === "object" && EPOCH(v.bd.at)) out.bd = { at: v.bd.at };
  // Put back: the last backup put back from pingaling, {at, to}.
  if (v.ro && typeof v.ro === "object" && EPOCH(v.ro.at) && RO_RE.test(String(v.ro.to))) out.ro = { at: v.ro.at, to: v.ro.to };
  for (const [k, f, re] of [["sv", "s", /^(headscale|caddy)$/], ["xr", "n", CTR_RE]]) {
    const list = (Array.isArray(v[k]) ? v[k] : []).filter((e) => e && EPOCH(e.at) && re.test(String(e[f]))).slice(-20).map((e) => ({ [f]: e[f], at: e.at }));
    if (list.length) out[k] = list;
  }
  return Object.keys(out).length ? out : null;
}

// Why the helper leaves the actions alone on this server, in the app's words.
export function noWhy(no, host) {
  return {
    openssl: `${host} has no OpenSSL, which the helper checks each ask's signature with. Install openssl there.`,
    container: `The helper runs inside a container here, not on ${host} itself, so One-tap can't update or reboot it.`,
    synology: `${host} runs Synology DSM, which updates and reboots itself from its own Control Panel.`,
    unraid: `${host} runs Unraid, which updates from its own web page.`,
    qnap: `${host} runs QNAP QTS, which updates from its own App Center and Control Panel.`,
    truenas: `${host} runs TrueNAS, which updates from its own web page.`,
    proxmox: `${host} runs Proxmox VE, which wants its full updates, and a reboot there takes every VM down. Update it from its own web page.`,
    image: `${host}'s system is image-based, so it updates as a whole, not package by package. Update it its own way.`,
    apk: `${host} uses apk, which has no security-only updates. Update it with apk upgrade.`,
    pacman: `${host} uses pacman, which has no security-only updates. Update it with pacman -Syu.`,
    pm: `${host} has neither apt nor dnf, which One-tap uses.`,
    systemd: `${host} doesn't run systemd, which One-tap needs to reboot and to run its updates on their own.`,
  }[no] || "";
}

/* ----------------------------------------------------- what the helper said */

// What the helper says about an action's job: the kind's own steps, a note
// per step (120 characters), and a fix from FIXES (fixOk). Added to onetap.js jobSaid.
export function actionSaid(v, kind, to = null) {
  const out = {};
  const later = LATER_KINDS.includes(kind);
  if (typeof v.step === "string" && ((STEPS[kind] || []).includes(v.step) || (later && v.step === LATER_STEP))) out.step = v.step;
  if (v.notes && typeof v.notes === "object" && !Array.isArray(v.notes)) {
    const notes = {};
    for (const s of [...(STEPS[kind] || []), ...(later ? [LATER_STEP] : [])]) {
      if (typeof v.notes[s] === "string" && v.notes[s].trim()) notes[s] = v.notes[s].trim().replace(/\s+/g, " ").slice(0, 160);
    }
    if (Object.keys(notes).length) out.notes = notes;
  }
  if (fixOk(v.fix, kind, to)) out.fix = v.fix;
  // 1.3.8: a One-tap set for 3 AM, its time (epoch seconds, kept as ms).
  if (v.step === "later" && LATER_KINDS.includes(kind) && EPOCH(v.when)) out.when = v.when * 1000;
  // 1.3.8 (helper 1.3.25): the security fixes really installed (`count`), said over the ask's own number. Digits
  // only.
  if (kind === "security" && /^\d{1,4}$/.test(String(v.count))) out.count = Number(v.count);
  return out;
}

// 1.3.8: the helper's word on a One-tap set for 3 AM that it started then (`later`: its 3 AM, epoch
// seconds), with what it's for, so the job can be taken up again when another took its place meanwhile:
// {id, kind, to, later} or null.
export function laterSaid(v) {
  if (!v || typeof v !== "object" || !ID_RE.test(String(v.id)) || !EPOCH(v.later) || !LATER_KINDS.includes(v.kind) || !laterTo(v.kind, v.to)) return null;
  return { id: v.id, kind: v.kind, to: v.to, later: v.later * 1000 };
}

// The next 3:00 AM on a clock `tz` minutes off UTC, at least 5 minutes away (the helper's later_at: the same rule), in ms.
export function next3am(tz, now = Date.now()) {
  const d = new Date(now + tz * 60e3);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3) - tz * 60e3;
  while (t < now + 5 * 60e3) t += 864e5;
  return t;
}
// The demo's server keeps the phone's zone: its offset now, in minutes.
export function zoneOffset(tz, now = Date.now()) {
  const p = localParts(now, tz);
  const [y, m, d] = p.day.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d, p.hour, p.minute) - Math.floor(now / 60e3) * 60e3) / 60e3);
}

// Tonight at 3 AM on a row's One-tap (1.3.8): `later` {id, at, tz?} while one of its kind (a container's image: that
// container's) is set, so the row offers Cancel; else `tonight` {at, tz} where it may be set: an app that knows it
// (`args.lt`) and a helper that takes it (`onetap.lt`). Times in ms; `tz` the server's offset, for "homelab's time".
function laterBits(args, kind, to) {
  const { ot, now } = args;
  if (!args.lt || !ot || !LATER_KINDS.includes(kind)) return {};
  const tz = Number.isInteger(ot.tz) ? ot.tz : null;
  const e = (ot.later || []).find((x) => x.k === kind && (kind !== "image" || x.to === to));
  if (e) return { later: { id: e.id, at: e.at * 1000, ...(tz !== null ? { tz } : {}) } };
  if (!ot.lt || tz === null) return {};
  return { tonight: { at: next3am(tz, now), tz } };
}

// The job as the helper is handed it: the signed fields, as data.
export const actionHandOut = (job) => ({ id: job.id, kind: job.kind, to: job.to, ...(job.kind === "trust" ? { name: job.name } : {}),
  ...(job.run === LATER_RUN ? { run: LATER_RUN } : {}), iat: job.iat, exp: job.exp, by: job.by, sig: job.sig, helper: job.helper });

/* ---------------------------------------------------------- the app's view */

// The job as the app draws it: given up on when never picked up (10 min), or
// started and then quiet too long for its kind; each step's note; `line`.
export function actionView(job, host, now = Date.now(), c = undefined, pickupMs = 10 * 60e3) {
  let { state, detail = null } = job;
  let ended = job.ended || null;
  const quiet = now - (job.heard || job.started || job.at);
  if (state === "queued" && now - job.at > pickupMs) {
    state = "failed";
    ended = job.at + pickupMs;
    detail = `The helper on ${host} didn't pick it up in 10 minutes, so nothing was changed. Upkeep says when it last reported.`;
  } else if (state === "running" && quiet > (RUN_MS[job.kind] || RUN_MS.tailscale)) {
    state = "failed";
    ended = (job.heard || job.started || job.at) + (RUN_MS[job.kind] || RUN_MS.tailscale);
    detail = job.kind === "reboot" && (job.step === "reboot" || job.step === "back")
      ? `No word from ${host} in 10 minutes. If you can reach it, its console or your host's control panel says why.`
      : job.kind === "security"
        ? `No word from ${host} in 45 minutes. On ${host}, sudo pingaling-helper status says how it went.`
        : `No word from the helper on ${host} on how it went. On ${host}, sudo pingaling-helper status says.`;
  }
  const step = state === "running" ? job.step || "start" : job.step || null;
  return {
    id: job.id, kind: job.kind, to: job.to, ...(job.kind === "trust" || job.kind === "untrust" || job.kind === "wake" ? { name: job.name || null } : {}), from: job.from || null,
    // 1.3.8: Headplane started by docker run (`how`), so the app says its own steps.
    ...(job.kind === "headplane" && job.how === "docker" ? { how: "docker" } : {}),
    state, step, at: job.at, started: job.started || null, ended, detail,
    notes: job.notes || null, fix: state === "failed" ? job.fix || null : null, by: job.by || null,
    ...(job.cancelled ? { cancelled: true } : {}),
    // 1.3.8: set for 3 AM (`run`), and that 3 AM once the helper said it (`when`, ms).
    ...(job.run ? { run: job.run } : {}), ...(Number.isFinite(job.when) ? { when: job.when } : {}),
    // 1.3.8: the security fixes really installed, once the helper says it (actionSaid).
    ...(Number.isInteger(job.count) ? { count: job.count } : {}),
    // Explain the log (1.3.25, helper 1.3.11): the failure's last lines as the helper read them on the server, scrubbed
    // there and here (joblog.js), for the app's What now?. Only on a job that failed with lines to show; never in a push.
    ...(state === "failed" && Array.isArray(job.log) && job.log.length ? { log: job.log } : {}),
    line: actionLine(state, step, job, host, detail, now, c),
  };
}

function actionLine(state, step, job, host, detail, now, c) {
  if (state === "queued") return `Waiting for the helper on ${host} to pick it up, within a minute.`;
  if (state === "failed") { const w = detail || "It didn't finish."; return /[.!?:]$/.test(w) ? w : `${w}.`; }
  const at = job.ended ? ` at ${clockText(job.ended, now, c)}` : "";
  if (state === "done") {
    // 1.3.8: set for 3 AM, by the server's own clock; then run as any.
    if (step === "later") return `Set for 3:00 AM, ${host}'s time. Upkeep shows how it went after.`;
    if (job.kind === "cancel") return detail || "Canceled. It won't run at 3 AM.";
    if (job.kind === "reboot") return `Rebooted${at}, back and healthy.`;
    // None waiting (a 3 AM run, or every one held back) ends at the check, nothing installed: the helper's own words.
    if (job.kind === "security" && step === "check") return detail || `No security fixes waited on ${host}${at}. Nothing was installed.`;
    // The count the helper really installed, once it says it (1.3.8); else one set for 3 AM installs the fixes
    // waiting then, however many, and one now the ask's own count.
    if (job.kind === "security" && Number.isInteger(job.count)) return `Installed ${job.count} security fix${job.count === 1 ? "" : "es"}${at}, healthy.`;
    if (job.kind === "security" && job.run) return `Installed the security fixes waiting${at}, healthy.`;
    if (job.kind === "security") return `Installed ${job.to} security fix${job.to === "1" ? "" : "es"}${at}, healthy.`;
    if (job.kind === "trust") return detail || `${host} trusts the ${job.name || "device"} now.`;
    if (job.kind === "untrust") return detail || `${host} no longer takes One-tap from that ${job.name || "device"}.`;
    if (job.kind === "docker") return `Updated Docker to ${job.to}${at}, its containers back.`;
    if (job.kind === "caddy") return `Updated Caddy to ${job.to}${at}, ${noHs(c) ? "and it's running" : "headscale answers through it"}.`;
    if (job.kind === "nginx") return `Updated nginx to ${job.to}${at}, ${noHs(c) ? "and it's running" : "headscale answers through it"}.`;
    if (job.kind === "autoupdates") return `Turned on automatic updates${at}.`;
    if (job.kind === "restart" || job.kind === "container") return `Restarted ${job.to}${at}. It stayed up.`;
    if (job.kind === "cleanup") return `Freed up space on ${host}${at}.`;
    if (job.kind === "guard") return `Turned on the brute-force guard${at}.`;
    if (job.kind === "backup") return `Backed up ${host}${at}.`;
    if (job.kind === "netbird") return `Updated NetBird to ${job.to}${at}, its management answers.`;
    if (job.kind === "headplane" && job.how === "docker") return `Updated Headplane to ${job.to}${at} with the same settings, and it's healthy.`;
    if (job.kind === "headplane") return `Updated Headplane to ${job.to}${at}, and it's healthy.`;
    if (job.kind === "rules") return `Rolled back the access rules${at}. headscale answers.`;
    if (CTL_KINDS.includes(job.kind)) return ctlDone(job, at);
    // Update image: the same image as before ends at the pull, nothing changed.
    if (job.kind === "image") return step === "pull" ? `${job.to} already runs its newest image. Nothing changed.` : `Updated the image for ${job.to}${at}. It stayed up.`;
    // Wake: one online already ends at the check, nothing sent.
    if (job.kind === "wake") return step === "check" ? `${job.name || "It"} is online already. Nothing was sent.` : `Woke ${job.name || "it"} up${at}. It's online.`;
    return `Updated Tailscale to ${job.to}${at}, back on the tailnet.`;
  }
  // Headplane started by docker run (1.3.8): its container made again with the same settings.
  if (job.kind === "headplane" && job.how === "docker") {
    switch (step) {
      case "check": return `Backing up Headplane's config, data and container settings, and pulling its ${job.to} image…`;
      case "install": return `Starting a new Headplane container from ${job.to} with the same settings… Its web page is away for about a minute.`;
      case "verify": return "Checking Headplane came back healthy, with the same settings…";
      case "putback": return `It didn't come back healthy. Putting the ${job.from || "old"} container and its data back…`;
    }
  }
  switch (`${job.kind}:${step}`) {
    case "security:later": case "reboot:later": case "docker:later": case "image:later": return `Setting it for 3:00 AM, ${host}'s time…`;
    case "reboot:check": return `Checking ${host}…`;
    case "reboot:reboot": return `Rebooting ${host}…`;
    case "reboot:back": return noHs(c) ? `Checking ${host} came back healthy…` : "Checking headscale and devices…";
    case "security:check": return "Refreshing the package lists…";
    case "security:download": return `Downloading ${job.to} fix${job.to === "1" ? "" : "es"}…`;
    case "security:install": return `Installing ${job.to} fix${job.to === "1" ? "" : "es"}…`;
    case "security:verify": return `Checking ${host} is healthy…`;
    case "tailscale:check": return `Checking ${host}…`;
    case "tailscale:install": return `Installing ${job.to}…`;
    case "tailscale:verify": return "Checking it's back on the tailnet…";
    case "tailscale:putback": return `It didn't come back. Putting ${job.from || "the old version"} back…`;
    case "docker:check": return `Checking ${host}…`;
    case "docker:install": return `Installing Docker ${job.to}… Containers restart for a few seconds.`;
    case "docker:verify": return "Checking Docker and its containers came back…";
    case "docker:putback": return `It didn't come back healthy. Putting ${job.from || "the old version"} back…`;
    case "caddy:check": case "nginx:check": case "autoupdates:check": case "cleanup:check": return `Checking ${host}…`;
    case "caddy:install": return `Installing Caddy ${job.to}… Sites behind it pause for about a second.`;
    case "nginx:install": return `Installing nginx ${job.to}… Sites behind it pause for about a second.`;
    case "caddy:verify": return noHs(c) ? "Checking Caddy came back…" : "Checking headscale answers through Caddy…";
    case "nginx:verify": return noHs(c) ? "Checking nginx came back…" : "Checking headscale answers through nginx…";
    case "caddy:putback": case "nginx:putback": return `It didn't come back healthy. Putting ${job.from || "the old version"} back…`;
    case "autoupdates:install": return "Switching on automatic updates…";
    case "autoupdates:verify": return "Checking they're on…";
    case "restart:check": return `Checking ${job.to} is still down…`;
    case "container:check": return `Checking ${job.to} on ${host}…`;
    case "restart:restart": case "container:restart": return `Restarting ${job.to}…`;
    case "restart:verify": case "container:verify": return `Checking ${job.to} stays up for 30 seconds…`;
    case "cleanup:clean": return `Freeing up space on ${host}…`;
    case "cleanup:verify": return "Checking the disk again…";
    case "guard:check": return `Checking ${host}…`;
    case "guard:install": return "Installing fail2ban and switching on its SSH guard…";
    case "guard:verify": return "Checking the SSH guard is up…";
    // NetBird's server on a plain helper's machine (1.3.27): the job says it was asked for it (`of`).
    case "backup:backup": return `Backing up ${job.of === "netbird" ? "NetBird" : "headscale"} on ${host}…`;
    case "netbird:check": return `Backing up NetBird's store and pulling its ${job.to} images…`;
    case "netbird:install": return `Restarting NetBird's server with ${job.to}… New sign-ins wait about a minute.`;
    case "netbird:verify": return "Checking NetBird's management answers…";
    case "netbird:putback": return `It didn't come back healthy. Putting ${job.from || "the old version"} and its store back…`;
    case "headplane:check": return `Backing up Headplane's compose file and config, and pulling its ${job.to} image…`;
    case "headplane:install": return `Restarting Headplane with ${job.to}… Its web page is away for about a minute.`;
    case "headplane:verify": return "Checking Headplane came back healthy…";
    case "headplane:putback": return `It didn't come back healthy. Putting ${job.from || "the old version"} and its data back…`;
    case "backup:verify": return "Checking the backup…";
    // Roll back the access rules (1.3.7).
    case "rules:check": return "Checking headscale accepts the nightly copy…";
    case "rules:backup": return `Keeping today's access rules on ${host}…`;
    case "rules:rules": return "Putting the nightly copy back…";
    case "rules:verify": return "Checking headscale answers with every device…";
    // Update image.
    case "image:check": return `Checking ${job.to} on ${host}…`;
    case "image:pull": return `Pulling the newest image for ${job.to}…`;
    case "image:up": return `Recreating ${job.to} on the new image…`;
    case "image:verify": return `Checking ${job.to} stays up for 30 seconds…`;
    case "image:putback": return "It didn't stay up. Putting the old image back…";
    // Wake.
    case "wake:check": return `Checking ${job.name || "it"} is on ${host}'s network…`;
    case "wake:send": return "Sending the wake-up…";
    case "wake:wait": return "Waiting up to 2 minutes for it to come online…";
    default: return ctlStep(job, step, host) || `Starting on ${host}…`;
  }
}

/* ------------------------------------------------------------- the guard */

// The outages open right now, newest first: {what, kind, since}. From the
// state the tick keeps (no extra read), the helper's devices for names.
export function openOutages(state, box, c, now = Date.now()) {
  if (!state) return [];
  const out = [];
  const nodes = (box && box.nodes) || {};
  const core = state.core || {};
  // The checked server by its own name (`serverName`: a plain helper's machine is named in `name`, 1.3.26).
  if (core.down || core.failStreak > 1) out.push({ kind: "server", what: c.serverName || c.name, since: core.firstFailAt || core.since || now });
  const admin = state.admin || {};
  if (admin.down) out.push({ kind: "admin", what: "headscale's admin page", since: admin.firstFailAt || admin.since || now });
  const sites = c.kind === "demo" ? [] : c.sites || [];
  // A paused one's problem lingers until the next check closes it (1.3.6): not an outage.
  const paused = new Set((c.kind === "demo" ? [] : c.sitesAll || []).filter((s) => s.paused).map((s) => s.id));
  for (const [id, p] of Object.entries(state.sites || {})) {
    if (!p || !p.down || paused.has(id)) continue;
    const s = sites.find((x) => x.id === id);
    out.push({ kind: "site", what: (s && s.name) || "a site", unnamed: !(s && s.name), since: p.down });
  }
  for (const [id, since] of Object.entries(state.nodeAlerts || {})) {
    out.push({ kind: "exit", what: (nodes[id] && nodes[id].name) || `device ${id}`, unnamed: !(nodes[id] && nodes[id].name), since: Number(since) || now });
  }
  // The check-in links (state.beats is by check-in id): their names, not the incoming links'.
  const links = c.checkins || [];
  for (const [id, b] of Object.entries(state.beats || {})) {
    const l = links.find((x) => x.id === id);
    if (b && b.late) out.push({ kind: "checkin", what: (l && l.name) || "a check-in", unnamed: !(l && l.name), since: b.lateAt || b.late });
    else if (b && b.fail) out.push({ kind: "checkin-failed", what: (l && l.name) || "a check-in", unnamed: !(l && l.name), since: b.fail });
  }
  for (const [name, h] of Object.entries((state.docker && state.docker.said) || {})) {
    if (h && !h.fine) out.push({ kind: "container", what: name, since: h.since || now });
  }
  return out.filter((o) => Number.isFinite(o.since)).sort((a, b) => b.since - a.since);
}

const SINCE = {
  server: (o) => `${o.what} has been failing its checks since`,
  admin: (o) => `${o.what} has been down since`,
  site: (o) => `${o.what} has been down since`,
  exit: (o) => `${o.what} has been offline since`,
  checkin: (o) => `${o.what} has been late since`,
  "checkin-failed": (o) => `${o.what} has been failing since`,
  container: (o) => `the container ${o.what} has been in trouble since`,
};
const BACK = { server: "it's back", admin: "it answers again", site: "it's back", exit: "it's online", checkin: "it checks in", "checkin-failed": "it checks in", container: "it's running" };
const WENT = { server: "started failing its checks", admin: "went down", site: "went down", exit: "went offline", checkin: "is late", "checkin-failed": "failed", container: "stopped" };

// The reboot guard: `{block, older, olderSince}`. `block`: the words that
// keep Reboot grayed ("" when none), for the newest outage that opened in the
// last 6 hours. `older`: the outages open longer, for the confirm sheet to
// list. `olderSince` (1.3.12): the same ones as `{what, since}` (epoch ms),
// so an app says "since 9:12 PM" the same day; `older` stays for older apps.
export function rebootGuard(state, box, c, now = Date.now()) {
  const open = openOutages(state, box, c, now);
  const recent = open.filter((o) => now - o.since < GUARD_MS);
  const long = open.filter((o) => now - o.since >= GUARD_MS);
  // A capital only where fixed words lead ("The container jellyfin …", "A site …", "Device 7 …"); a name keeps its
  // own spelling ("nas-garage has been offline …", "headscale's admin page …").
  const cap = (o, t) => (o.kind === "container" || o.unnamed ? t.replace(/^./, (x) => x.toUpperCase()) : t);
  const older = long.map((o) => cap(o, `${SINCE[o.kind](o)} ${dateText(o.since, now, c)}.`));
  const olderSince = long.map((o) => ({ what: cap(o, SINCE[o.kind](o).replace(/ since$/, "")), since: o.since }));
  if (!recent.length) return { block: "", older, olderSince };
  const o = recent[0];
  const more = recent.length > 1 ? ` (and ${recent.length - 1} more)` : "";
  return {
    block: `Not now: ${SINCE[o.kind](o)} ${clockText(o.since, now, c)}${more}. Rebooting ${c.name} now could hide what's wrong. Reboot comes back once ${BACK[o.kind]}.`,
    older, olderSince, newest: o,
  };
}

// At hand-out: an outage that opened while the reboot waited drops it.
export function guardAtHandOut(job, state, box, c, now = Date.now()) {
  if (!job || job.kind !== "reboot" || job.state !== "queued") return "";
  const o = openOutages(state, box, c, now).find((x) => now - x.since < GUARD_MS);
  if (!o) return "";
  return `Not rebooted: ${o.what} ${WENT[o.kind]}${o.since >= job.at ? " just now" : ` at ${clockText(o.since, now, c)}`}. Nothing was changed; Reboot comes back once ${BACK[o.kind]}.`;
}

// Tonight at 3 AM (1.3.8): a reboot the helper set for 3 AM is looked at once more as it comes due (its time
// within 2 minutes), as one handed out then would be: an outage open in the last 6 hours drops it. {drop: [id], doc}:
// the ids for the answer's `drop` (the helper takes it off and never starts it), and the job doc to write once, failed in
// the guard's words (null when it's written already, or another job is under way and keeps its place).
// `asks`: a job doc is written for an id that isn't the stored job's only when this watcher queued it (laterAsked).
export function laterDrops(job, ot, state, box, c, now = Date.now(), underWay = () => false, asks = null) {
  const due = ((ot && ot.later) || []).filter((e) => e.k === "reboot" && e.at * 1000 <= now + 120e3);
  if (!due.length) return null;
  const o = openOutages(state, box, c, now).find((x) => now - x.since < GUARD_MS);
  if (!o) return null;
  const e = due[0];
  const detail = `Not rebooted at 3 AM: ${o.what} ${WENT[o.kind]} at ${clockText(o.since, now, c)}. Nothing was changed; Reboot comes back once ${BACK[o.kind]}.`;
  const same = job && job.id === e.id;
  let doc = null;
  if (!(same && job.state === "failed")) {
    if (same) doc = { ...job, state: "failed", step: "later", detail, ended: now, n: (job.n || 0) + 1 };
    else if (!underWay(job) && laterAsked(asks, { id: e.id, kind: "reboot", to: "-", later: Math.min(e.at * 1000, now) }, now)) {
      doc = { id: e.id, kind: "reboot", to: "-", run: LATER_RUN, when: e.at * 1000, at: now, state: "failed", step: "later", detail, ended: now, n: 1 };
    }
  }
  return { drop: [e.id], doc };
}

/* ------------------------------------------------------------ the asks */

// A POST /api/v1/upkeep/action body, checked for shape: {kind, to, id, iat,
// exp, by, sig, name?}. Returns an error message (400), or "".
export function askShape(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return "Expected {kind, to, id, iat, exp, by, sig}.";
  if (!KINDS.includes(b.kind)) return "kind is tailscale, security, reboot, docker, trust, untrust, caddy, nginx, autoupdates, restart, cleanup, container, guard, backup, netbird, headplane, rules, image, wake, tune, service, exit, relay, bootdns or restore.";
  if (typeof b.id !== "string" || !ID_RE.test(b.id)) return "id is 16 lowercase hex characters.";
  if (!Number.isInteger(b.iat) || !Number.isInteger(b.exp)) return "iat and exp are whole seconds.";
  if (typeof b.by !== "string" || !FP_RE.test(b.by)) return "by is the signing key's fingerprint, 16 hex characters.";
  if (typeof b.sig !== "string" || !SIG_RE.test(b.sig)) return "sig is the signature, in base64.";
  const to = b.to;
  if (b.kind === "tailscale" && !(typeof to === "string" && VER_RE.test(to))) return "to is the version, like 1.106.1.";
  if (b.kind === "docker" && !(typeof to === "string" && VER_RE.test(to))) return "to is the version, like 29.2.1.";
  if ((b.kind === "caddy" || b.kind === "nginx") && !(typeof to === "string" && VER_RE.test(to))) return "to is the version, like 2.11.0.";
  if (b.kind === "netbird" && !(typeof to === "string" && VER_RE.test(to))) return "to is the version, like 0.60.2.";
  if (b.kind === "headplane" && !(typeof to === "string" && VER_RE.test(to))) return "to is the version, like 0.8.2.";
  if (["autoupdates", "cleanup", "guard", "backup"].includes(b.kind) && to !== "-") return "to is - for this one.";
  if (b.kind === "restart" && !(typeof to === "string" && UNIT_RE.test(to))) return "to is the service's name, like caddy.service.";
  if ((b.kind === "container" || b.kind === "image") && !(typeof to === "string" && CTR_RE.test(to))) return "to is the container's name.";
  if (b.kind === "wake" && !(typeof to === "string" && FP_RE.test(to))) return "to is the device's wake digest, 16 hex characters.";
  if (b.kind === "security" && !(typeof to === "string" && /^[1-9]\d{0,4}$/.test(to))) return "to is the count of security fixes shown.";
  if (b.kind === "reboot" && to !== "-") return "to is - for a reboot.";
  if (b.kind === "trust" && !(keyOk(to) && nameOk(b.name))) return "to is the device's key (p256:…), name its kind (iPhone, iPad, Mac).";
  if (b.kind === "untrust" && !(typeof to === "string" && FP_RE.test(to))) return "to is the fingerprint of the device to remove, 16 hex characters.";
  if (b.kind === "rules" && !(typeof to === "string" && FP_RE.test(to))) return "to is the nightly copy of the access rules from before the change, its 16 hex characters.";
  // 1.3.8: Cancel names the One-tap set for 3 AM by its id; `run` is 03:00, for the kinds that take it, or absent.
  if (b.kind === "cancel" && !(typeof to === "string" && ID_RE.test(to))) return "to is the id of the One-tap set for 3 AM, 16 lowercase hex characters.";
  if (b.run !== undefined && !(b.run === LATER_RUN && LATER_KINDS.includes(b.kind))) return "run is 03:00, for security, reboot, docker or image.";
  // 1.3.8: the server-control One-taps.
  if (b.kind === "tune" && to !== "speed" && to !== "offline") return "to is speed or offline.";
  if (b.kind === "service" && to !== "headscale" && to !== "caddy") return "to is headscale or caddy.";
  if (b.kind === "exit" && !(typeof to === "string" && CTR_RE.test(to))) return "to is the exit's container's name.";
  if (b.kind === "relay" && !(typeof to === "string" && /^(refresh-off|avoid-[1-9]\d{0,2})$/.test(to))) return "to is refresh-off, or avoid- and a region's number.";
  if (b.kind === "bootdns" && to !== "-") return "to is -.";
  if (b.kind === "restore" && !(typeof to === "string" && RO_RE.test(to))) return "to is the backup's name, like nightly-20261210T034100Z.";
  return "";
}

// A POST /api/v1/upkeep/install or rollback body signed as a One-tap ask is, beside its version:
// `id`, `iat`, `exp`, `by`, `sig` (the app signs kind `update` or `rollback`, to the version). "" when it has none of
// them (an app before signed none) or all of them, well formed; else the 400's words.
export function jobAskShape(b) {
  if (!["id", "iat", "exp", "by", "sig"].some((k) => b[k] !== undefined)) return "";
  if (typeof b.id !== "string" || !ID_RE.test(b.id)) return "id is 16 lowercase hex characters.";
  if (!Number.isInteger(b.iat) || !Number.isInteger(b.exp)) return "iat and exp are whole seconds.";
  if (typeof b.by !== "string" || !FP_RE.test(b.by)) return "by is the signing key's fingerprint, 16 hex characters.";
  if (typeof b.sig !== "string" || !SIG_RE.test(b.sig)) return "sig is the signature, in base64.";
  if (typeof b.version !== "string") return "version is the version the ask was signed for.";
  return "";
}

// The ask's times: fresh, at most 15 minutes, not ahead. "" when fine.
export function askTimes(b, now = Date.now()) {
  const s = Math.floor(now / 1000);
  if (b.exp <= s) return "That ask is more than 15 minutes old. Ask again.";
  if (b.exp <= b.iat || b.exp - b.iat > ASK_LIFE_S) return "An ask lasts 15 minutes at most, so nothing was changed. Ask again.";
  if (b.iat > s + ASK_SKEW_S) return "That ask is dated ahead of the watcher's clock. Check this device's time.";
  return "";
}

// The hour's asks and the day's reboots, as kept: {h, n, reboots: [ms], laters?}.
// `laters`: the One-taps set for 3 AM that this watcher queued from a signed ask,
// [{id, kind, to, at}], the newest LATERS_MAX for LATER_KEEP_MS. Only these may be taken up again from the helper's word
// once another job took their place (onetap.js advanceJob), so a helper can't make up a job of its own.
export async function loadAsks(env) {
  try {
    const a = await env.STATE.get(ASKS_KEY, "json");
    return a && typeof a === "object" ? a : {};
  } catch { return {}; }
}
// The rate limit before anything else: 10 asks an hour, refusals counted.
// Returns {over, next} (next: the doc to write with this ask counted).
// `by` (1.3.7): the asking key's fingerprint, kept with when it last asked (`used`, the 8 newest), for One-tap devices.
export const USED_MAX = 8;
export const LATERS_MAX = 8;
export const LATER_KEEP_MS = 2 * 864e5;
export const latersOf = (a, now = Date.now()) => (a && Array.isArray(a.laters) ? a.laters : [])
  .filter((e) => e && ID_RE.test(String(e.id)) && LATER_KINDS.includes(e.kind) && laterTo(e.kind, e.to) && Number.isFinite(e.at) && now - e.at < LATER_KEEP_MS)
  .slice(-LATERS_MAX).map((e) => ({ id: e.id, kind: e.kind, to: e.to, at: e.at }));
export function askCount(a, now = Date.now(), by = null) {
  const h = Math.floor(now / 3600e3);
  const n = a.h === h ? a.n || 0 : 0;
  const reboots = (Array.isArray(a.reboots) ? a.reboots : []).filter((t) => Number.isFinite(t) && now - t < 864e5);
  const was = a.used && typeof a.used === "object" && !Array.isArray(a.used) ? Object.entries(a.used).filter(([k, t]) => FP_RE.test(k) && Number.isFinite(t)) : [];
  const used = Object.fromEntries([...was.filter(([k]) => k !== by), ...(by && FP_RE.test(by) ? [[by, now]] : [])].sort((x, y) => x[1] - y[1]).slice(-USED_MAX));
  const laters = latersOf(a, now);
  return { over: n >= ASKS_HOUR, retry: (h + 1) * 3600e3 - now,
    next: { h, n: n + 1, reboots, ...(Object.keys(used).length ? { used } : {}), ...(laters.length ? { laters } : {}) } };
}
// The asks doc with one more One-tap set for 3 AM noted (`next`: askCount's), or with `id` taken off once it's been
// taken up again (`drop`).
export const withLater = (next, job, now = Date.now()) => ({ ...next, laters: [...latersOf(next, now).filter((e) => e.id !== job.id), { id: job.id, kind: job.kind, to: job.to, at: now }].slice(-LATERS_MAX) });
export function withoutLater(a, id, now = Date.now()) {
  const laters = latersOf(a, now).filter((e) => e.id !== id);
  const { laters: _, ...rest } = a || {};
  return laters.length ? { ...rest, laters } : rest;
}
// The helper's word on a job set for 3 AM (laterSaid), checked against what this watcher queued: the note, or null. Its
// 3 AM falls after the ask and no later than a few minutes from now (a helper's clock may run a little fast).
export function laterAsked(asks, lt, now = Date.now()) {
  if (!lt) return null;
  return latersOf(asks, now).find((e) => e.id === lt.id && e.kind === lt.kind && e.to === lt.to && lt.later >= e.at - 5 * 60e3 && lt.later <= now + 10 * 60e3) || null;
}
// The same limit's words, the 429's and the rows' (1.3.7).
export const asksWhy = (until, now, c) => `That's ${ASKS_HOUR} asks this hour. Try again at ${clockText(until, now, c)}.`;
// The hour's asks used up, as a rest every row's `oneTap` carries before the tap (1.3.7): {after, why}, or null. `asks`
// is the `helper:asks` doc (loadAsks), read once per answer; nothing is written.
export function hourRest(asks, c, now = Date.now()) {
  if (!asks || c.kind === "demo") return null;
  const n = askCount(asks, now);
  return n.over ? { after: now + n.retry, why: asksWhy(now + n.retry, now, c) } : null;
}

// The devices waiting to be approved: [{key, fp, name, at}], each an hour.
export async function loadTrustAsks(env, now = Date.now()) {
  try {
    const a = await env.STATE.get(TRUST_KEY, "json");
    return (Array.isArray(a) ? a : []).filter((x) => x && keyOk(x.key) && FP_RE.test(String(x.fp)) && nameOk(x.name) && now - x.at < TRUST_ASK_MS);
  } catch { return []; }
}

/* -------------------------------------------- the rows' One-tap for the app */

const atLeast = (v, min) => VER_RE.test(String(v || "")) && !newer(min, String(v));
export const atLeastVersion = atLeast;

// Why none of the three can be asked for now ("" when they can): no helper
// reporting lately, one older than 1.3.0, one that leaves them alone here,
// one under way. `ot`: the helper's `onetap`.
export function commonWhy(box, ot, view, c, now, freshMs, kind = "") {
  const host = c.name;
  if (c.kind === "demo") return view && (view.state === "queued" || view.state === "running") ? oneAtATime(view, host) : "";
  if (!box || !box.helperAt || now - box.helperAt > freshMs) return `The helper on ${host} hasn't reported in the last half hour, so it wouldn't see the ask. Run this on ${host}:`;
  if (!ot || !atLeast(box.versions && box.versions.helper, ACTIONS_MIN)) return `The helper on ${host} is older than ${ACTIONS_MIN}. Set up One-tap, above, to update it.`;
  // Update NetBird (1.3.27) and Update Headplane (1.3.31) move their own images, never the system's packages: only a
  // helper in a container or without OpenSSL leaves them alone.
  // Roll back the access rules (1.3.7) touches headscale alone too, and needs systemd to run on its own. Update image and
  // Wake move a container's own image and send a packet: never the system's packages either.
  if (ot.no && !((kind === "netbird" || kind === "headplane" || kind === "image" || kind === "wake" || (kind === "rules" && ot.no !== "systemd"))
    && ot.no !== "openssl" && ot.no !== "container")) return noWhy(ot.no, host);
  if (view && (view.state === "queued" || view.state === "running")) return oneAtATime(view, host);
  return "";
}
export const oneAtATimeWords = (view, host) => oneAtATime(view, host);
const oneAtATime = (view, host) => ({
  reboot: `Waits for ${host}'s reboot to finish. One at a time.`,
  security: "Waits for the security updates to finish. One at a time.",
  tailscale: "Waits for Tailscale's update to finish. One at a time.",
  docker: "Waits for Docker's update to finish. One at a time.",
  caddy: "Waits for Caddy's update to finish. One at a time.",
  nginx: "Waits for nginx's update to finish. One at a time.",
  autoupdates: "Waits for automatic updates to switch on. One at a time.",
  restart: "Waits for the service restart to finish. One at a time.",
  cleanup: "Waits for the disk cleanup to finish. One at a time.",
  guard: "Waits for the brute-force guard to switch on. One at a time.",
  backup: "Waits for the backup to finish. One at a time.",
  netbird: "Waits for NetBird's update to finish. One at a time.",
  headplane: "Waits for Headplane's update to finish. One at a time.",
  container: "Waits for the container restart to finish. One at a time.",
  trust: "Waits for the device approval to finish. One at a time.",
  untrust: "Waits for the device to come off One-tap. One at a time.",
  rules: "Waits for the access rules' rollback to finish. One at a time.",
  image: "Waits for the image update to finish. One at a time.",
  wake: "Waits for the wake-up to finish. One at a time.",
  cancel: "Waits for the cancel to finish. One at a time.",
  rollback: "Waits for headscale's rollback to finish. One at a time.",
  // 1.3.8.
  tune: "Waits for the network settings to change. One at a time.",
  service: "Waits for the restart to finish. One at a time.",
  exit: "Waits for the exit node's restart to finish. One at a time.",
  relay: "Waits for the relay setting to change. One at a time.",
  bootdns: "Waits for Tailscale's DNS setting to change. One at a time.",
  restore: "Waits for the backup to go back. One at a time.",
}[view.kind] || "Waits for headscale's install to finish. One at a time.");

// A One-tap's rest (1.3.22): the helper's own rate limits (act_limits, the same numbers), from the times its
// report carries (helper 1.3.10's `onetap.acts`, epoch seconds) and the server's boot. `{ran}`: when pingaling last ran it
// (the try, for a version that didn't work), whenever that's known; `{after, why}` too while the limit holds now:
// when it may run again, and the limit in plain words with the clock time (older apps show only `why`). Every time is
// epoch ms. Read against this clock, never written: no KV write.
export function oneTapRest(kind, to, { ot, m, c, now }) {
  const a = (ot && ot.acts) || {};
  const s = Math.floor(now / 1000), host = c.name;
  const at = (t) => clockText(t * 1000, now, c);
  const ms = (t) => t * 1000;
  const lastOf = (list) => (list && list.length ? list[list.length - 1] : null);
  // A count in a window (reboots a day, restarts an hour): it holds while the max-th newest is still inside it.
  const counted = (list, max, win, why) => {
    const inside = (list || []).filter((t) => t > s - win);
    if (inside.length < max) return null;
    const k = inside[inside.length - max];
    return { after: ms(k + win), why: why(k) };
  };
  let ran = null, rest = null;
  switch (kind) {
    case "reboot": {
      ran = lastOf(a.rb);
      rest = counted(a.rb, REBOOTS_DAY, 86400, (k) => `${host} was rebooted from pingaling ${REBOOTS_DAY} times since ${at(k)}. It reboots at most ${REBOOTS_DAY} times a day.`);
      const boot = m && Number.isInteger(m.boot) ? m.boot : null;
      if (!rest && boot && s - boot < BOOT_MIN_MS / 1000) {
        rest = { after: ms(boot + BOOT_MIN_MS / 1000), why: `${host} started at ${at(boot)}. A reboot from pingaling waits until it has been up 15 minutes.` };
      }
      break;
    }
    case "security":
      ran = a.sec || null;
      if (ran && s - ran < SEC_GAP_S) rest = { after: ms(ran + SEC_GAP_S), why: `Security updates ran from pingaling at ${at(ran)}. They run at most once an hour.` };
      break;
    case "tailscale": case "docker": case "caddy": case "nginx": case "netbird": case "headplane": {
      const t = a[{ tailscale: "ts", docker: "dk", netbird: "nb", headplane: "hp" }[kind] || kind];
      if (!t) break;
      ran = t.at;
      const Name = { tailscale: "Tailscale", docker: "Docker", caddy: "Caddy", nginx: "nginx", netbird: "NetBird", headplane: "Headplane" }[kind];
      if (!t.ok && t.to === to && t.at > s - RETRY_S) rest = { after: ms(t.at + RETRY_S), why: `Updating ${Name} to ${to} didn't work at ${at(t.at)}. It can be tried again an hour after that.` };
      break;
    }
    case "restart": case "container": {
      const list = ((kind === "restart" ? a.rs : a.ct) || {})[to];
      ran = lastOf(list);
      rest = counted(list, kind === "restart" ? RS_HOUR_MAX : CT_HOUR_MAX, 3600, (k) => `${to} was restarted from pingaling ${kind === "restart" ? RS_HOUR_MAX : CT_HOUR_MAX} times since ${at(k)}. ${kind === "restart" ? "Its status says why it keeps failing." : "Its last log lines say why it keeps stopping."}`);
      break;
    }
    case "image": {
      const list = (a.im || {})[to];
      ran = lastOf(list);
      rest = counted(list, IM_HOUR_MAX, 3600, (k) => `The image for ${to} was updated from pingaling ${IM_HOUR_MAX} times since ${at(k)}. Its last log lines may say why.`);
      break;
    }
    case "backup":
      ran = a.bk ? a.bk.at : null;
      if (ran && s - ran < BK_GAP_S) rest = { after: ms(ran + BK_GAP_S), why: a.bk.ok
        ? `${host} was backed up from pingaling at ${at(ran)}. It runs at most once every 10 minutes.`
        : `A backup from pingaling started on ${host} at ${at(ran)}. It runs at most once every 10 minutes.` };
      break;
    case "rules":
      ran = a.rl ? a.rl.at : null;
      if (ran && s - ran < RL_GAP_S) rest = { after: ms(ran + RL_GAP_S), why: `The access rules on ${host} were rolled back from pingaling at ${at(ran)}. It runs at most once every 10 minutes.` };
      break;
    // 1.3.8: a network or relay setting once in 10 minutes; headscale, Caddy or an exit's container 3 restarts
    // an hour (the helper's TN_GAP_S, RY_GAP_S, SV_HOUR_MAX, XR_HOUR_MAX).
    case "tune": case "relay": {
      const t = a[kind === "tune" ? "tn" : "ry"];
      ran = t ? t.at : null;
      if (ran && s - ran < CTL_GAP_S) rest = { after: ms(ran + CTL_GAP_S), why: kind === "tune" ? `A network setting changed on ${host} from pingaling at ${at(ran)}. It changes at most once every 10 minutes.` : `headscale's relay settings changed on ${host} from pingaling at ${at(ran)}. They change at most once every 10 minutes.` };
      break;
    }
    // The boot trap's fix: once in 10 minutes (the helper's BD_GAP_S).
    case "bootdns": {
      ran = a.bd ? a.bd.at : null;
      if (ran && s - ran < CTL_GAP_S) rest = { after: ms(ran + CTL_GAP_S), why: `Tailscale's DNS setting changed on ${host} from pingaling at ${at(ran)}. It changes at most once every 10 minutes.` };
      break;
    }
    case "service": case "exit": {
      const list = (a[kind === "service" ? "sv" : "xr"] || []).filter((e) => e[kind === "service" ? "s" : "n"] === to).map((e) => e.at).sort((x, y) => x - y);
      ran = lastOf(list);
      const Name = to === "caddy" ? "Caddy" : to;
      rest = counted(list, CTL_HOUR_MAX, 3600, (k) => `${Name} was restarted from pingaling ${CTL_HOUR_MAX} times since ${at(k)}. ${kind === "service" ? "Its status says why it needs it." : "Its last log lines may say why."}`);
      break;
    }
    // Put back: once in 10 minutes (the helper's RO_GAP_S).
    case "restore":
      ({ ran, rest } = roRest(a, host, at, ms, s));
      break;
    case "cleanup":
      ran = a.cu || null;
      if (ran && s - ran < CU_GAP_S) rest = { after: ms(ran + CU_GAP_S), why: `Space was freed up on ${host} from pingaling at ${at(ran)}. It runs at most once an hour.` };
      break;
  }
  return { ...(ran ? { ran: ms(ran) } : {}), ...(rest || {}) };
}
// A row's `oneTap` with its rest (1.3.22): `why` an earlier reason (the helper quiet, one under way, …) when there is one,
// which leaves `after` out; else the rest's words and `after` while it holds. `ran` whenever it's known.
// 1.3.7: the watcher's own 10 asks an hour (`args.hour`, hourRest) is a rest too; of two, the one that lasts longer.
function withRest(tap, why, args) {
  const own = oneTapRest(tap.kind, tap.to, args);
  const hour = args.hour;
  const r = hour && !(own.after && own.after >= hour.after) ? { ...own, after: hour.after, why: hour.why } : own;
  // 1.3.8: Tonight at 3 AM, where an earlier reason doesn't hold it back (a rest only says not now; 3 AM is later).
  const lt = why ? {} : laterBits(args, tap.kind, tap.to);
  return { ...tap, why: why || r.why || "", ...(r.ran ? { ran: r.ran } : {}), ...(!why && r.after ? { after: r.after } : {}), ...lt };
}

// The Reboot row's `oneTap` (only while a reboot waits).
export function rebootOneTap(args) {
  const { m, box, ot, view, c, now, guard, freshMs } = args;
  const host = c.name;
  const why = commonWhy(box, ot, view, c, now, freshMs);
  return withRest({
    kind: "reboot", to: "-", for: (m && m.rebootWhy) || null, since: m && m.reboot ? m.reboot * 1000 : null,
    what: `${host} is off the air about a minute. pingaling checks it came back healthy, and tells you if it hasn't in 10 minutes.`,
    guard: why ? "" : guard.block, older: guard.older, olderSince: guard.olderSince,
    command: COMMANDS.reboot,
  }, why, args);
}

// The System updates row's `oneTap` (only while security fixes wait).
export function securityOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const host = c.name;
  const n = m.security, all = m.updates;
  const pmName = ot && ot.pm === "dnf" ? "dnf" : "apt";
  const others = all - n;
  return withRest({
    kind: "security", to: String(n), count: n, total: all, pm: (ot && ot.pm) || null, auto: !!(ot && ot.auto),
    what: `Only the ${n} security fix${n === 1 ? "" : "es"}, with ${pmName}.${others > 0 ? ` The other ${others} wait for you.` : ""} Can't be undone in one tap.`,
    autoLine: ot && ot.auto ? `${host} installs these by itself each day.` : null,
    command: COMMANDS.security,
  }, commonWhy(box, ot, view, c, now, freshMs), args);
}

// The tailscale row's `oneTap` (only while a newer stable waits).
export function tailscaleOneTap(args) {
  const { row, box, ot, view, c, now, freshMs } = args;
  const host = c.name;
  let why = commonWhy(box, ot, view, c, now, freshMs);
  const how = ot && ot.ts;
  if (!why && c.kind !== "demo" && !(how === "apt" || how === "dnf" || how === "static")) {
    why = `Tailscale on ${host} didn't come from Tailscale's own package repository, so it's updated the way it was installed. Run this on ${host}:`;
  }
  const from = how === "static" || (c.kind === "demo") ? "Tailscale's own updater" : "Tailscale's own package repository";
  return withRest({
    kind: "tailscale", to: row.latest, from: row.installed, how: how || (c.kind === "demo" ? "apt" : null),
    what: `From ${from}. ${host} drops off the tailnet for about 10 seconds; headscale keeps running.`,
    command: COMMANDS.tailscale,
  }, why, args);
}

// Docker's row (1.3.17), while a newer release waits: `oneTap` when
// it came from Docker's own apt repository and the release is the same major
// (`why` then says why one tap can't right now, with the command); else
// `byHand`, the plain reason it's updated by hand, and the copy-the-command
// card stays as it was. Never both.
export function dockerUpkeep(args) {
  const { row, box, ot, view, c, now, freshMs } = args;
  const host = c.name;
  const demo = c.kind === "demo";
  const how = demo ? "apt" : ot && ot.dk;
  const major = (v) => String(v).split(".")[0];
  if (major(row.latest) !== major(row.installed)) {
    return { byHand: `${row.latest} is a new major version of Docker, so it isn't updated in one tap: read its release notes, then update it the way it was installed.` };
  }
  if (!demo && box && box.helperAt && now - box.helperAt <= freshMs && !atLeast(box.versions && box.versions.helper, DOCKER_MIN)) {
    return { byHand: `The helper on ${host} is older than ${DOCKER_MIN}, so it can't tell how Docker was installed yet. It updates itself soon; until then, update Docker the way it was installed.` };
  }
  if (how !== "apt") {
    const why = {
      distro: `Docker on ${host} is the system's own package (docker.io), which follows the system's releases, not Docker's. It's updated with the system's updates.`,
      dnf: `Docker on ${host} came from Docker's dnf repository. One-tap updates Docker from Docker's apt repository only, so update it with dnf.`,
      snap: `Docker on ${host} is a snap, which refreshes by itself.`,
      static: `Docker on ${host} was put in place by hand from Docker's own files, so it's updated the same way.`,
    }[how] || `pingaling can't tell where Docker on ${host} came from, so it's updated the way it was installed.`;
    return { byHand: why };
  }
  return { oneTap: withRest({
    kind: "docker", to: row.latest, from: row.installed, how: "apt",
    what: `From Docker's own apt repository. Docker restarts, so every container on ${host} restarts for a few seconds. If it doesn't come back healthy, the helper puts ${row.installed} back by itself.`,
    command: COMMANDS.docker,
  }, commonWhy(box, ot, view, c, now, freshMs), args) };
}

// The server one-taps (1.3.21): offered only with a helper that takes them (1.3.9; the demo's does). A
// helper that reports and is older: none, and the row stays as it was (its own command, the free way).
export const srvfixHelper = (box, c) => c.kind === "demo" || atLeast(box && box.versions && box.versions.helper, SRVFIX_MIN);
const major = (v) => String(v).split(".")[0];

// Caddy's and nginx's rows (1.3.21), while a newer release waits: `oneTap` when it came from its own apt repository
// (Caddy: the helper's `cd` is apt; nginx: its `ng` is nginx.org, on apt) and the release is the same major; else
// `byHand`, the plain reason, and the copy-the-command steps stay. Never both.
export function proxyUpkeep(args) {
  const { row, box, ot, view, c, now, freshMs } = args;
  const host = c.name, kind = row.pkg, demo = c.kind === "demo";
  const Name = kind === "caddy" ? "Caddy" : "nginx";
  if (major(row.latest) !== major(row.installed)) {
    return { byHand: `${row.latest} is a new major version of ${Name}, so it isn't updated in one tap: read its release notes, then update it the way it was installed.` };
  }
  if (!demo && box && box.helperAt && now - box.helperAt <= freshMs && !srvfixHelper(box, c)) {
    return { byHand: `The helper on ${host} is older than ${SRVFIX_MIN}, so it can't tell how ${Name} was installed yet. It updates itself soon; until then, update ${Name} the way it was installed.` };
  }
  if (!demo && ot && ot.no) return { byHand: noWhy(ot.no, host) };
  const how = demo ? "apt" : kind === "caddy" ? ot && ot.cd : ot && ot.ng === "nginx.org" ? (ot.pm === "dnf" ? "dnf" : "apt") : ot && ot.ng;
  if (how !== "apt") {
    const why = kind === "caddy" ? {
      distro: `Caddy on ${host} is the system's own package, which follows the system's releases, not Caddy's. It's updated with the system's updates.`,
      custom: `Caddy on ${host} has plugins built in, which its package would replace with plain Caddy. Update it the way you added them.`,
      dnf: `Caddy on ${host} came from an rpm repository. One-tap updates Caddy from Caddy's own apt repository only, so update it with dnf.`,
      other: `Caddy on ${host} didn't come from Caddy's own apt repository, so it's updated the way it was installed.`,
    }[how] || `Caddy on ${host} runs in a container, so it's updated in its compose file.` : {
      dnf: `nginx on ${host} came from nginx.org's rpm repository. One-tap updates nginx from nginx.org's apt repository only, so update it with dnf.`,
      other: `nginx on ${host} didn't come from nginx.org's own apt repository, so it's updated the way it was installed.`,
    }[how] || `nginx on ${host} runs in a container, so it's updated in its compose file.`;
    return { byHand: why };
  }
  return { oneTap: withRest({
    kind, to: row.latest, from: row.installed, how: "apt",
    what: kind === "caddy"
      ? `From Caddy's own apt repository. Caddy restarts (its package may restart it as it installs), so the sites behind it on ${host} pause for about a second. Then the helper checks Caddy's config loads and ${noHs(c) ? "Caddy runs" : "headscale answers through it"}. If not, it puts ${row.installed} back by itself.`
      : `From nginx.org's own apt repository. nginx restarts (its package may restart it as it installs), so the sites behind it on ${host} pause for about a second. Then the helper checks nginx -t and that ${noHs(c) ? "nginx runs" : "headscale answers through it"}. If not, it puts ${row.installed} back by itself.`,
    command: COMMANDS[kind],
  }, commonWhy(box, ot, view, c, now, freshMs), args) };
}

// NetBird's row (1.3.27) on a plain helper's machine that runs NetBird's own server, while a newer release
// waits: `oneTap` for NetBird's docker compose setup (the helper's `nb` compose) with its store in SQLite and the release
// the same major; else `byHand`, the plain reason, and the copy-the-command steps stay. Never both.
export function netbirdUpkeep(args) {
  const { row, box, ot, view, c, now, freshMs } = args;
  const host = c.name;
  if (major(row.latest) !== major(row.installed)) {
    return { byHand: `${row.latest} is a new major version of NetBird, so it isn't updated in one tap: read its release notes, then update it by hand.` };
  }
  if (box && box.helperAt && now - box.helperAt <= freshMs && !atLeast(box.versions && box.versions.helper, NETBIRD_MIN)) {
    return { byHand: `The helper on ${host} is older than ${NETBIRD_MIN}, so it can't update NetBird yet. It updates itself soon; until then, update NetBird by hand.` };
  }
  const how = ot && ot.nb;
  if (how !== "compose") {
    return { byHand: {
      pinned: `NetBird's images on ${host} are pinned in its compose file to a tag the helper doesn't move, so it's updated there by hand.`,
      docker: `NetBird's server on ${host} was started with docker run, not docker compose, so it's updated the way it was started.`,
      podman: `NetBird's server on ${host} runs in Podman. One-tap updates NetBird's docker compose setup only, so update it with podman.`,
      systemd: `NetBird's server on ${host} runs as a systemd service, not in Docker, so it's updated the way it was installed.`,
      k8s: `NetBird's server on ${host} runs in Kubernetes, so it's updated with your cluster's own tools.`,
    }[how] || `pingaling can't tell how NetBird's server on ${host} was installed, so it's updated the way it was installed.` };
  }
  if (ot.nbdb === "postgres" || ot.nbdb === "mysql") {
    return { byHand: `NetBird on ${host} keeps its store in ${ot.nbdb === "mysql" ? "MySQL" : "PostgreSQL"}, which the helper can't back up or put back, so it's updated by hand: back the database up first.` };
  }
  const svcs = ot.nbset === "split" ? "management, signal, relay and the dashboard" : "netbird-server and the dashboard";
  return { oneTap: withRest({
    kind: "netbird", to: row.latest, from: row.installed, how: "compose",
    what: `Backs up NetBird's store first, then pulls NetBird's own ${row.latest} images and restarts ${svcs} on ${host}. Devices stay connected; new sign-ins wait about a minute. If its management doesn't answer, the helper puts ${row.installed} and its store back by itself.`,
    command: COMMANDS.netbird,
  }, commonWhy(box, ot, view, c, now, freshMs, "netbird"), args) };
}

// Headplane's row (1.3.31) on headscale's server, while a newer release waits: `oneTap` for Headplane's own
// image in docker compose (the helper's `hp` compose) and a release of the same minor version (Headplane's settings change
// between minor versions: 0.7.0 changed and merged some); else `byHand`, the plain reason, and the copy-the-command steps
// stay. Never both. headscale itself is never touched: only Headplane's own service is recreated. (1.3.8) Started by plain
// docker run (`hp` docker): `oneTap` too (`how` docker) when the helper says it can make its container again with exactly
// the same settings (`hpr` ok); else `byHand` naming the setting it can't carry over.
const minorOf = (v) => String(v).split(".").slice(0, 2).join(".");
export function headplaneUpkeep(args) {
  const { row, box, ot, view, c, now, freshMs } = args;
  const host = c.name, demo = c.kind === "demo";
  if (minorOf(row.latest) !== minorOf(row.installed)) {
    return { byHand: `${row.latest} is a new minor version of Headplane, and its settings can change between those, so it isn't updated in one tap: read its release notes, then update it by hand.` };
  }
  if (!demo && box && box.helperAt && now - box.helperAt <= freshMs && !atLeast(box.versions && box.versions.helper, HEADPLANE_MIN)) {
    return { byHand: `The helper on ${host} is older than ${HEADPLANE_MIN}, so it can't update Headplane yet. It updates itself soon; until then, update Headplane by hand.` };
  }
  const how = demo ? "compose" : ot && ot.hp;
  if (how === "docker" && ot.hpr === "ok") {
    return { oneTap: withRest({
      kind: "headplane", to: row.latest, from: row.installed, how: "docker",
      what: `Backs up Headplane's config, data and container settings first, then starts a new Headplane container on ${host} from its own ${row.latest} image, with the same settings. The old one is kept stopped until the new one answers, and comes back by itself if it doesn't. headscale and your devices aren't touched; its web page is away for about a minute.`,
      command: COMMANDS.headplane,
    }, commonWhy(box, ot, view, c, now, freshMs, "headplane"), args) };
  }
  if (how === "docker" && ot.hpr) {
    const said = HPR_SAID[ot.hpr];
    return { byHand: said
      ? `Headplane on ${host} was started with ${said}, which One-tap can't carry over exactly, so it's updated the way it was started.`
      : ot.hpr === "pinned" ? `Headplane's image on ${host} is pinned in its docker run command to a digest or a tag the helper doesn't move, so it's updated by hand.`
        : ot.hpr === "image" ? `Headplane on ${host} runs an image other than Headplane's own (ghcr.io/tale/headplane), so it's updated the way it was set up.`
          : `Headplane on ${host} was started with a setting One-tap can't carry over exactly, so it's updated the way it was started.` };
  }
  if (how !== "compose") {
    return { byHand: {
      pinned: `Headplane's image on ${host} is pinned in its compose file to a digest or a tag the helper doesn't move, so it's updated there by hand.`,
      image: `Headplane on ${host} runs an image other than Headplane's own (ghcr.io/tale/headplane), so it's updated the way it was set up.`,
      docker: `Headplane on ${host} was started with docker run, and the helper there doesn't update that yet, so it's updated the way it was started.`,
      podman: `Headplane on ${host} runs in Podman. One-tap updates Headplane in Docker only, so update it with podman.`,
      native: `Headplane on ${host} runs as its own service, not in Docker, so it's updated the way it was installed.`,
      k8s: `Headplane on ${host} runs in Kubernetes, so it's updated with your cluster's own tools.`,
    }[how] || `pingaling can't tell how Headplane on ${host} was installed, so it's updated the way it was installed.` };
  }
  return { oneTap: withRest({
    kind: "headplane", to: row.latest, from: row.installed, how: "compose",
    what: `Backs up Headplane's compose file, config and data first, then pulls Headplane's own ${row.latest} image and restarts only Headplane on ${host}. headscale and your devices aren't touched; its web page is away for about a minute. If it doesn't come back healthy, the helper puts ${row.installed} back by itself.`,
    command: COMMANDS.headplane,
  }, commonWhy(box, ot, view, c, now, freshMs, "headplane"), args) };
}

// The Automatic updates row's `oneTap` (1.3.21): only while it says off, with apt's unattended-upgrades, on apt.
export function autoUpOneTap({ m, box, ot, view, c, now, freshMs }) {
  const a = m && m.auto;
  if (!a || a.on || a.by !== "unattended-upgrades" || !srvfixHelper(box, c) || (c.kind !== "demo" && !(ot && ot.pm === "apt"))) return null;
  const host = c.name;
  return { kind: "autoupdates", to: "-",
    what: `${a.inst ? "Switches on unattended-upgrades and apt's daily timers" : "Installs unattended-upgrades and switches it on with apt's daily timers"}, so ${host} installs its security fixes by itself each day (on Debian, its stable point updates too). By default it also removes kernels nothing uses.`,
    why: commonWhy(box, ot, view, c, now, freshMs), command: COMMANDS.autoupdates };
}

// The Services row's `oneTap` (1.3.21): the first failed service by its systemd name (headscale's own too), the one the
// helper may restart. Not for a container's word ("headscale" alone) or a name too long for its status command.
// `unit` (1.3.22): that one instead, for an ask that names another service that's down (upkeepAction), so its own rest counts.
export function restartOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const unit = args.unit || ((m && m.down) || []).find((u) => UNIT_RE.test(u));
  if (!unit || !UNIT_RE.test(unit) || !srvfixHelper(box, c)) return null;
  const host = c.name;
  return withRest({ kind: "restart", to: unit,
    what: `Restarts ${unit} on ${host}, then checks it stays up for 30 seconds. The helper restarts only a service in ${host}'s own failed list.`,
    command: commandOf("restart", unit) }, commonWhy(box, ot, view, c, now, freshMs), args);
}

// The Disk row's `oneTap` (1.3.21): Free up disk space, on apt. `how: "docker"` with Docker on the server.
export function cleanupOneTap(args) {
  const { box, ot, view, c, now, freshMs } = args;
  if (!srvfixHelper(box, c) || (c.kind !== "demo" && !(ot && ot.pm === "apt"))) return null;
  const docker = !!(box && box.versions && box.versions.docker);
  // 1.3.22: what else apt would remove said plainly, its own sentence.
  return withRest({ kind: "cleanup", to: "-", ...(docker ? { how: "docker" } : {}),
    what: `apt's download cache, old kernels and the libraries nothing uses any more, and the system journal down to 200 MB${docker ? ", plus Docker's build cache and dangling images (untagged leftovers)" : ""}. Anything else apt would remove stays put, and you'll see its name. Never a volume, a container or your own files. Nothing to put back.`,
    command: COMMANDS.cleanup }, commonWhy(box, ot, view, c, now, freshMs), args);
}

// The Brute-force guard row's `oneTap`: Turn on the brute-force guard, fail2ban's SSH jail, only while SSH
// takes passwords and nothing guards it, on apt. With keys only there's nothing to guess (the row says "not needed").
export function guardOneTap({ m, box, ot, view, c, now, freshMs }) {
  const s = m && m.sshd;
  // Never on a WireGuard server: its peers' addresses aren't the tailnet's, so the helper can't tell
  // them from the ones to turn away (it refuses too).
  if (!s || !s.pw || s.guard !== false || c.kind === "wireguard" || !srvfixHelper(box, c) || (c.kind !== "demo" && !(ot && ot.pm === "apt"))) return null;
  const host = c.name;
  return { kind: "guard", to: "-",
    // A NetBird machine's are the network's (1.3.7; alerts.js netWord).
    what: `Installs fail2ban and switches on its SSH guard, so ${host} turns away the addresses that keep failing to sign in. Never the ${netWord(c)}'s, ${host}'s own, or any you've told fail2ban to leave alone. If it doesn't come up, the helper takes its settings out again.`,
    why: commonWhy(box, ot, view, c, now, freshMs), command: COMMANDS.guard };
}

// The Nightly backup row's `oneTap`: Back up now, headscale's own nightly backup run at once. Not for
// Postgres (the helper never backs that up) or a WireGuard server (nothing of headscale's to back up).
export function backupOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  // Before the first nightly one too: the row says "first one tonight".
  // 1.3.27: and NetBird's server on a plain helper's machine (c.nbServer), with a helper that backs it up.
  const nb = !!c.nbServer && plainKind(c.kind);
  if (!m || m.backupIs === "skipped" || (noHeadscale(c.kind) && !nb) || !srvfixHelper(box, c)) return null;
  if (nb && !atLeast(box && box.versions && box.versions.helper, NETBIRD_MIN)) return null;
  const host = c.name;
  return withRest({ kind: "backup", to: "-",
    what: nb ? `Backs up NetBird's store and config on ${host} now into a folder of its own: the last 3 stay there, and the 14 nightly ones are never touched. Never sent anywhere.`
      : `Backs up headscale's database and keys on ${host} now, as the nightly backup does, into a folder of its own: the last 3 stay there, and the 14 nightly ones are never touched. Never sent anywhere.`,
    command: COMMANDS.backup }, commonWhy(box, ot, view, c, now, freshMs), args);
}

// The Access rules row's `oneTap` (1.3.7): Roll back the access rules, to the copy the nightly backup kept
// (`m.pol.bk`), only while today's differ from it, only with a helper that takes it (`ot.rl`). `to` is that copy's
// digest: the helper refuses if a newer backup ran since. Never the rules themselves.
export function rulesOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const p = m && m.pol;
  if (!p || !p.bk || p.bk.d === (p.d || "") || (c.kind !== "demo" && !(ot && ot.rl))) return null;
  const host = c.name;
  return withRest({ kind: "rules", to: p.bk.d, at: p.bk.at * 1000, how: p.m === "db" ? "db" : "file",
    what: p.m === "db"
      ? `Puts the nightly copy of headscale's access rules from before the change (${clockText(p.bk.at * 1000, now, c)}) back on ${host} with headscale's own policy set, which checks them first. No restart. Today's are kept on ${host}, and if headscale doesn't answer well after, the helper puts them back by itself.`
      : `Puts the nightly copy of headscale's access rules from before the change (${clockText(p.bk.at * 1000, now, c)}) back on ${host}, once headscale says it accepts it. headscale restarts, so new sign-ins wait about 10 seconds; devices stay connected. Today's are kept on ${host}, and if headscale doesn't come back well, the helper puts them back by itself.`,
    command: COMMANDS.rules }, commonWhy(box, ot, view, c, now, freshMs, "rules"), args);
}

// A container's `oneTap` in a20's list (1.3.21): one that stopped unexpectedly or is unhealthy, by its name.
export function containerOneTap(args) {
  const { name, state, box, ot, view, c, now, freshMs } = args;
  if ((state !== "stopped" && state !== "unhealthy") || !CTR_RE.test(String(name)) || !srvfixHelper(box, c)) return null;
  const host = c.name;
  return withRest({ kind: "container", to: name,
    what: `docker restart ${name} on ${host}, then the helper checks it stays running (and healthy, if it has a health check) for 30 seconds. Only a container that's stopped or unhealthy there.`,
    command: commandOf("container", name) }, commonWhy(box, ot, view, c, now, freshMs), args);
}

// A container's Update image in a20's list: one Docker Compose started, from a helper that takes it (the list's
// `image` "compose", docker.js dockerView), never one stopped on purpose (an up would start it). pingaling's own watcher
// ("self") and headscale, Headplane or NetBird ("own", their own updates) get none, nor one not from compose ("run").
export function imageOneTap(args) {
  const { name, state, image, box, ot, view, c, now, freshMs } = args;
  if (image !== "compose" || state === "off" || !CTR_RE.test(String(name))) return null;
  const host = c.name;
  return withRest({ kind: "image", to: name,
    what: `The helper keeps the image ${name} runs now as the way back, then docker compose pulls the newest image for ${name} and recreates it, that service alone. If it doesn't stay running (and healthy, if it has a health check) for 30 seconds, the old image goes back by itself.`,
    command: commandOf("image", name) }, commonWhy(box, ot, view, c, now, freshMs, "image"), args);
}

// A device's Wake: one that's offline, on the server's own network, that the helper can wake (its report's
// `wk`: a digest of the LAN address it last had there, never the address or its hardware address). `to` is that digest.
// Never a phone, tablet or TV (Tailscale's OS names): Wake-on-LAN can't wake them, so the button would promise what can't work.
export const NO_WAKE_OS = /^(ios|ipados|android|tvos|watchos|visionos)$/i;
export function wakeOneTap(args) {
  const { node, box, ot, view, c, now, freshMs } = args;
  if (!node || node.online || !FP_RE.test(String(node.wk || "")) || NO_WAKE_OS.test(String(node.os || ""))) return null;
  const host = c.name;
  const name = node.name || "this device";
  return withRest({ kind: "wake", to: node.wk,
    what: `The helper on ${host} sends a Wake-on-LAN packet to ${name} on its own network, then waits up to 2 minutes for it to come online. ${name} needs Wake-on-LAN turned on in its own settings, and only a helper on the same network can wake it.`,
    command: commandOf("wake", node.wk) }, commonWhy(box, ot, view, c, now, freshMs, "wake"), args);
}

/* ------------------------------------------------- the quiet window */

// The helper's word moved a job (receiveReport's `moved`): a reboot that
// starts ("rebooting") opens a 10-minute quiet window, marked as this reboot
// (maint.js); one that ends while its window is on closes it, so anything
// else that goes down after is said as ever. One config write each.
// Only for a reboot the app asked for (signed, or set for 3 AM from a signed ask and
// taken up again: `asked`), once per job, and at most REBOOTS_DAY windows a day, so a helper can't keep alerts quiet.
export const rebootAsked = (job) => !!job && job.kind === "reboot" && (typeof job.sig === "string" || job.asked === true);
export function rebootWindowOk(maint, job, now = Date.now()) {
  const list = Array.isArray(maint) ? maint : [];
  if (list.some((w) => w && w.reboot === job.id)) return false;
  return list.filter((w) => w && typeof w.reboot === "string" && Number.isFinite(w.from) && now - w.from < 864e5).length < REBOOTS_DAY;
}
export async function windowMoved(env, was, next, { storedConfig, updateConfig, startReboot, endWindow, now = Date.now() }) {
  if (!next || next.kind !== "reboot") return;
  if (next.state === "running" && next.step === "reboot" && was.step !== "reboot") {
    if (!rebootAsked(next)) { console.log("reboot quiet window: not opened (no ask from the app)"); return; }
    const doc = await storedConfig(env);
    if (!rebootWindowOk(doc.maint, next, now)) { console.log("reboot quiet window: not opened (one per reboot, 3 a day)"); return; }
    await updateConfig(env, { maint: startReboot(doc.maint, next, now) });
  } else if (next.state !== "running" && was.state === "running") {
    const doc = await storedConfig(env);
    const w = Array.isArray(doc.maint) ? doc.maint[0] : null;
    if (w && w.reboot === next.id && now < w.until) {
      const list = endWindow(doc.maint, now);
      if (list) await updateConfig(env, { maint: list });
    }
  }
}

/* ------------------------------------------------------------ the demo */

// "Demo: reboot homelab", "Demo: install 1 security fix", "Demo: update
// Tailscale" (for App Review): on the demo watcher an ask runs a
// made-up job by the clock from when it was asked (`c.demoAction`, one config
// write): picked up after 3 s, then each step, done within 30 s. Nothing runs
// anywhere. It stays done for 10 minutes; the demo's rows follow it.
export const DEMO_ACTION_MS = 10 * 60e3;
export const DEMO_ACT = {
  reboot: [[3e3, "check"], [7e3, "reboot"], [19e3, "back"], [27e3, "done"]],
  security: [[3e3, "check"], [7e3, "download"], [12e3, "install"], [20e3, "verify"], [26e3, "done"]],
  tailscale: [[3e3, "check"], [6e3, "install"], [12e3, "verify"], [18e3, "done"]],
  trust: [[3e3, "done"]],
  untrust: [[3e3, "done"]],
  docker: [[3e3, "check"], [6e3, "install"], [14e3, "verify"], [22e3, "done"]],
  caddy: [[3e3, "check"], [6e3, "install"], [12e3, "verify"], [18e3, "done"]],
  nginx: [[3e3, "check"], [6e3, "install"], [12e3, "verify"], [18e3, "done"]],
  autoupdates: [[3e3, "check"], [6e3, "install"], [12e3, "verify"], [16e3, "done"]],
  restart: [[3e3, "check"], [5e3, "restart"], [7e3, "verify"], [37e3, "done"]],
  cleanup: [[3e3, "check"], [6e3, "clean"], [16e3, "verify"], [20e3, "done"]],
  container: [[3e3, "check"], [5e3, "restart"], [7e3, "verify"], [37e3, "done"]],
  guard: [[3e3, "check"], [6e3, "install"], [12e3, "verify"], [16e3, "done"]],
  backup: [[3e3, "backup"], [8e3, "verify"], [12e3, "done"]],
  headplane: [[3e3, "check"], [8e3, "install"], [12e3, "verify"], [20e3, "done"]],
  rules: [[3e3, "check"], [5e3, "backup"], [7e3, "rules"], [12e3, "verify"], [18e3, "done"]],
  image: [[3e3, "check"], [5e3, "pull"], [10e3, "up"], [12e3, "verify"], [42e3, "done"]],
  wake: [[3e3, "check"], [5e3, "send"], [7e3, "wait"], [19e3, "done"]],
  // 1.3.8: Cancel, the One-tap set for 3 AM taken off.
  cancel: [[3e3, "done"]],
};
export function demoActionJob(c, now = Date.now()) {
  const a = c && c.kind === "demo" ? c.demoAction : null;
  if (!a || !Number.isFinite(a.at) || !DEMO_ACT[a.kind] || now < a.at || now - a.at >= DEMO_ACTION_MS) return null;
  const t = now - a.at;
  const job = { id: `de0de0de0de0d${KINDS.indexOf(a.kind) + 10}0`.slice(0, 16), kind: a.kind, to: a.to, at: a.at, state: "queued", n: 0,
    ...(a.kind === "tailscale" ? { from: DEMO_TS.installed } : {}), ...(a.kind === "docker" ? { from: DEMO_DK.installed } : {}),
    ...(a.kind === "caddy" ? { from: DEMO_CD.installed } : {}), ...(a.kind === "nginx" ? { from: DEMO_NG.installed } : {}), ...(a.kind === "trust" || a.kind === "untrust" ? { name: a.name || "iPad" } : {}),
    ...(a.kind === "wake" ? { name: a.name || "dns-pi" } : {}),
    ...(a.kind === "headplane" ? { from: DEMO_HP.installed } : {}), ...(a.run === LATER_RUN && LATER_KINDS.includes(a.kind) ? { run: LATER_RUN } : {}) };
  const steps = DEMO_ACT[a.kind];
  if (t < steps[0][0]) return job;
  // 1.3.8: one set for 3 AM is set 3 s after the ask, for the next 3:00 AM on the demo server's clock (the phone's zone),
  // and stays set for the made-up job's 10 minutes (demoOneTapBox lists it); it never runs.
  if (a.run === LATER_RUN && LATER_KINDS.includes(a.kind)) {
    Object.assign(job, { state: "done", step: "later", started: a.at + 3e3, ended: a.at + 3e3, heard: now,
      when: next3am(zoneOffset(c.tz, a.at), a.at), detail: "Set for 3:00 AM, homelab's time. It runs then, by itself; Upkeep shows how it went after." });
    return job;
  }
  job.started = a.at + steps[0][0];
  job.heard = now;
  job.state = "running";
  job.step = "start";
  for (const [ms, step] of steps) if (t >= ms) job.step = step;
  const notes = {};
  if (a.kind === "reboot") {
    notes.check = "Nothing else running · up 6 days";
    if (t >= 19e3) notes.reboot = "Back online after 58 s";
    if (t >= 23e3) notes.back = "5 of 19 devices back so far";
    if (t >= 27e3) notes.back = "headscale answers, all 19 devices listed, nothing new failed, no reboot waiting";
  } else if (a.kind === "security") {
    notes.check = `Lists refreshed · ${a.to} security fix${a.to === "1" ? "" : "es"}, one of them the kernel`;
    if (t >= 12e3) notes.download = "18.4 MB";
    if (t >= 20e3) notes.install = `Installed ${a.to} fix${a.to === "1" ? "" : "es"}`;
    if (t >= 26e3) notes.verify = "headscale answers, all 19 devices listed, nothing new failed";
  } else if (a.kind === "tailscale") {
    notes.check = `Tailscale's repository has ${a.to} · Running now`;
    if (t >= 18e3) notes.verify = `Version ${a.to} · Running · on the tailnet`;
  } else if (a.kind === "docker") {
    notes.check = `Docker's repository has ${a.to} · 14 containers running`;
    if (t >= 14e3) notes.install = `docker-ce 5:${a.to}-1~ubuntu.24.04~noble`;
    if (t >= 22e3) notes.verify = `Version ${a.to} · 14 of 14 containers running`;
  } else if (a.kind === "caddy" || a.kind === "nginx") {
    notes.check = `${a.kind === "caddy" ? "Caddy's" : "nginx.org's"} repository has ${a.to} · ${a.kind === "caddy" ? "caddy validate" : "nginx -t"} passes · headscale answers through it`;
    if (t >= 12e3) notes.install = a.kind === "caddy" ? `caddy ${a.to}` : `nginx ${a.to}-1~noble`;
    if (t >= 18e3) notes.verify = `Version ${a.to} · active · headscale answers through it`;
  } else if (a.kind === "autoupdates") {
    notes.check = "unattended-upgrades installed · switched off";
    if (t >= 12e3) notes.install = "Switched on";
    if (t >= 16e3) notes.verify = "On · apt's daily timers on";
  } else if (a.kind === "restart" || a.kind === "container") {
    notes.check = a.kind === "restart" ? "In homelab's failed list" : "Stopped with exit code 1";
    if (t >= 7e3) notes.restart = "Restarted";
    if (t >= 37e3) notes.verify = "Up 30 seconds · no restarts";
  } else if (a.kind === "cleanup") {
    notes.check = "91% full · 3.4 GB free";
    if (t >= 16e3) notes.clean = "apt's cache 412 MB · old kernels and libraries 1.1 GB · journal 640 MB · Docker's images 1.0 GB";
    if (t >= 20e3) notes.verify = "3.2 GB freed · 83% full now";
  } else if (a.kind === "guard") {
    notes.check = "fail2ban not installed yet · SSH takes passwords";
    if (t >= 12e3) notes.install = "fail2ban 1.0.2 · SSH guard on";
    if (t >= 16e3) notes.verify = "The SSH guard is up · never homelab's own or the tailnet's";
  } else if (a.kind === "backup") {
    if (t >= 8e3) notes.backup = "412 KB · 6 devices";
    if (t >= 12e3) notes.verify = "Kept with the last 3 from pingaling";
  } else if (a.kind === "headplane") {
    notes.check = `Backed up its compose file and config · pulled Headplane's ${a.to} image · it answers`;
    if (t >= 12e3) notes.install = `Copied its data · headplane recreated on ${a.to}`;
    if (t >= 20e3) notes.verify = `Version ${a.to} · running and healthy · it answers`;
  } else if (a.kind === "image") {
    notes.check = `${a.to}:latest · service ${a.to}`;
    if (t >= 10e3) notes.pull = "Pulled a newer image";
    if (t >= 12e3) notes.up = "Recreated on the new image";
    if (t >= 42e3) notes.verify = "Up 30 seconds · no restarts";
  } else if (a.kind === "wake") {
    notes.check = "Last seen on eth0 5 min ago";
    if (t >= 7e3) notes.send = "Sent with etherwake on eth0";
    if (t >= 19e3) notes.wait = "Online after 12 s";
  } else if (CTL_KINDS.includes(a.kind)) {
    Object.assign(notes, demoCtlNotes(a, t, c));
  } else if (a.kind === "rules") {
    if (t >= 5e3) notes.check = "headscale accepts the nightly copy";
    if (t >= 7e3) notes.backup = "Today's rules kept on homelab";
    if (t >= 18e3) notes.verify = "All 6 devices listed";
  }
  if (Object.keys(notes).length) job.notes = notes;
  if (job.step === "done") {
    job.state = "done";
    job.step = steps.length > 1 ? steps[steps.length - 2][1] : "start";
    job.ended = a.at + steps[steps.length - 1][0];
    job.detail = a.kind === "reboot" ? "Back in 1 min 12 s. headscale healthy, all 19 devices listed, nothing new failed."
      : a.kind === "security" ? `Installed ${a.to} security fix${a.to === "1" ? "" : "es"} on homelab. A reboot is waiting for linux-image-6.8.0-49-generic.`
      : a.kind === "tailscale" ? `Tailscale ${a.to} is running on homelab and back on the tailnet.`
      : a.kind === "docker" ? `Docker ${a.to} is running on homelab.`
      : a.kind === "caddy" || a.kind === "nginx" ? `${a.kind === "caddy" ? "Caddy" : "nginx"} ${a.to} is running on homelab, and headscale answers through it.`
      : a.kind === "autoupdates" ? "Automatic updates are on for homelab: unattended-upgrades installs security fixes by itself each day, and removes kernels nothing uses."
      : a.kind === "restart" || a.kind === "container" ? `${a.to} restarted on homelab and stayed up for 30 seconds.`
      : a.kind === "cleanup" ? "Freed 3.2 GB on homelab, now 83% full."
      : a.kind === "guard" ? "The brute-force guard is on for homelab: fail2ban turns away addresses that keep failing to sign in over SSH, never its own or the tailnet's."
      : a.kind === "backup" ? "Backed up homelab just now: 412 KB, 6 devices. It's kept on homelab with the last 3 from pingaling, never sent anywhere."
      : a.kind === "headplane" ? `Headplane ${a.to} is running on homelab, and it's healthy.`
      : a.kind === "image" ? `${a.to} runs its newest image on homelab, and stayed up for 30 seconds.`
      : a.kind === "wake" ? "It woke up and came online 12 s after the wake-up."
      : a.kind === "rules" ? "The access rules on homelab are back to the nightly copy from before the change, and headscale answers with all 6 devices. Today's are kept on homelab."
      : a.kind === "cancel" ? "Canceled. It won't run at 3 AM; nothing was changed."
      : CTL_KINDS.includes(a.kind) ? DEMO_CTL_DONE[a.kind](a.to, c)
      : `homelab takes One-tap asks from the ${a.name || "iPad"} now.`;
  }
  return job;
}

// The demo's box for an app that knows One-tap (never the page, never an older
// app): a reboot waits for a new kernel (since 2 days after its boot),
// Tailscale 1.104.2 runs with 1.106.1 out, and its helper takes every kind. A
// made-up action that finished moves them: rebooted (nothing waits), the
// security fix installed, Tailscale updated.
export const DEMO_ONETAP = { hid: "de0de0de0de0de0d", keys: [], pm: "apt", ts: "apt" };
// 1.3.8: the demo's helper takes Tonight at 3 AM, on the demo server's clock (the phone's zone), and lists a made-up one
// set for 3 AM for the made-up job's 10 minutes (it never runs).
export function demoOneTap(c, now = Date.now()) {
  const act = demoActionJob(c, now);
  const later = act && act.state === "done" && act.step === "later" ? [{ id: act.id, k: act.kind, to: act.to, at: Math.floor(act.when / 1000) }] : null;
  return { ...DEMO_ONETAP, lt: true, tz: zoneOffset(c.tz, now), ...(later ? { later } : {}) };
}
// One-tap devices on the demo (1.3.7, App Review guideline 2.1): three made-up devices it trusts, one of them long unused, so
// Remove has something to take off. A made-up Remove (demoActionJob, `untrust`) leaves its device off for the job's
// 10 minutes; a made-up approval of the demo's joining phone (join.js DEMO_JOIN) adds it for as long.
export const DEMO_KEYS = [
  { fp: "4c1d9e0a7b3f2e61", name: "iPhone", who: "Alex", ago: 2 * 3600e3 },
  { fp: "a07e5b2c9d1f4e38", name: "Mac", who: "Alex", ago: 3 * 864e5 },
  { fp: "e3b8027d6c5a9f14", name: "iPad", who: "Sam", ago: 51 * 864e5 },
];
export function demoKeys(c, now = Date.now(), joined = null) {
  const a = demoActionJob(c, now);
  const done = a && a.state === "done" ? a : null;
  const list = DEMO_KEYS.filter((k) => !(done && done.kind === "untrust" && done.to === k.fp))
    .map((k) => ({ fp: k.fp, name: k.name, who: k.who, used: now - k.ago }));
  if (done && done.kind === "trust" && joined && done.to === joined.key) list.push({ fp: joined.fp, name: done.name || "iPhone", who: joined.who });
  return list;
}
export const DEMO_TS = { installed: "1.104.2", latest: "1.106.1" };
// Docker (1.3.17), for an app that knows its One-tap (`dk`): 29.1.3 runs, from Docker's apt repository, with 29.2.1 out.
export const DEMO_DK = { installed: "29.1.3", latest: "29.2.1" };
// The server one-taps (1.3.21), for an app that knows `srvfix`: Caddy 2.10.2 (from its apt repository) with 2.11.0 out,
// nginx 1.26.3 (nginx.org's) with 1.28.0 out, automatic updates off, media-sync.service failed, the disk 91% full,
// SSH taking passwords with no brute-force guard, and in Containers photos stopped (appapi.js alertsDoc).
// A made-up job that finished moves each one.
export const DEMO_CD = { installed: "2.10.2", latest: "2.11.0" };
export const DEMO_NG = { installed: "1.26.3", latest: "1.28.0" };
// Headplane (1.3.31), for an app that knows its One-tap (`app136`): 0.8.1 in docker compose, with 0.8.2 out.
export const DEMO_HP = { installed: "0.8.1", latest: "0.8.2" };
// The access rules (1.3.7), for an app that knows `rules137`: today's (DEMO_POL.now, changed 2 hours ago) differ from
// the nightly copy from before the change (DEMO_POL.bk), so Roll back shows; a made-up rollback puts that copy back.
export const DEMO_POL = { now: "7d1e0c4b9a2f5e38", bk: "c2a94f0e6b1d7a53" };
export const DEMO_UNIT = "media-sync.service";
// Wake: dns-pi's made-up wake digest. It's offered while dns-pi is offline ("Demo: a device goes offline",
// "Demo: network trouble"); a made-up wake that finished brings it back online (sources/demo.js demoNodes).
export const DEMO_WK = "5d2a8c1e7b3f9046";
export const DEMO_CTR = "photos";
export function demoOneTapBox(box, c, now = Date.now(), dk = false, sf = false, hp = false, rl = false, ctl = false) {
  if (!box || !c || c.kind !== "demo" || !box.health) return box;
  const act = demoActionJob(c, now);
  // One set for 3 AM (1.3.8) hasn't run: its row stays as it was (demoOneTap lists it).
  const done = act && act.state === "done" && act.step !== "later" ? act.kind : "";
  const h = { ...box.health };
  if (done === "reboot") { h.boot = Math.floor(act.ended / 1000) - 12; delete h.reboot; delete h.rebootWhy; }
  else { h.reboot = (h.boot || Math.floor(now / 1000) - 3 * 86400) + 2 * 86400; h.rebootWhy = "linux-image-6.8.0-49-generic"; }
  if (done === "security" && Number.isInteger(h.security) && h.security > 0) { h.updates = Math.max(0, (h.updates || 0) - h.security); h.security = 0; }
  const ts = done === "tailscale" ? act.to : DEMO_TS.installed;
  const docker = dk ? { docker: done === "docker" ? act.to : DEMO_DK.installed } : {};
  let sv = {};
  let fill = {};
  if (sf) {
    sv = { caddy: done === "caddy" ? act.to : DEMO_CD.installed, nginx: done === "nginx" ? act.to : DEMO_NG.installed };
    h.auto = { by: "unattended-upgrades", inst: true, on: done === "autoupdates" };
    h.failed = [...(h.failed || []).filter((u) => u !== DEMO_UNIT), ...(done === "restart" ? [] : [DEMO_UNIT])];
    h.disk = done === "cleanup" ? 83 : 91;
    // The disk's readings to match (1.3.7): 14 days rising about 0.4 points a day to today's 91%, so Upkeep's Disk row
    // says it fills in about 23 days (the demo's readings rising to 41% said about 120 beside 91% full). Never a33's 14
    // days: the demo never alerts. After a made-up Free up disk space, today's 83% is a cleanup (vitals.js FILL_DROP): no
    // forecast.
    const day = Math.floor(now / 864e5);
    fill = { diskDays: Array.from({ length: 14 }, (_, i) => ({ d: day - 13 + i, p: i === 13 ? h.disk : 91 - Math.round((13 - i) * 0.4) })) };
    // A healthy disk, so Disk health shows on the demo for a 1.3.4 app.
    h.smart = { disks: [{ n: "sda", ok: true, re: 0, pend: 0 }] };
    // SSH takes passwords with nothing guarding it, so Turn on the brute-force guard shows (only here: the
    // demo's other apps keep keys only), until a made-up guard run ends. A made-up Back up now leaves the Nightly
    // backup row as it is, as the helper does (its own folder, never backup.json).
    h.ssh = { pw: true, root: "keys", guard: done === "guard" ? "fail2ban" : false };
  }
  const hpv = hp ? { headplane: done === "headplane" ? act.to : DEMO_HP.installed } : {};
  if (rl) h.pol = demoPol(now, done === "rules" ? act.ended : 0);
  // 1.3.8 (control.js demoCtl): the network settings, the peer relay and the backups kept, for an app that
  // knows `ctl138`; its helper restarts headscale and Caddy and the office's exit node's container.
  if (ctl) Object.assign(h, demoCtl(now, done && act.kind === "tune" ? act : null, box.nodes, zoneOffset(c.tz, now)));
  const sc = ctl ? demoCaps(box.nodes) : null;
  return { ...box, health: h, ...fill, versions: { ...(box.versions || {}), tailscale: ts, ...docker, ...sv, ...hpv },
    onetap: { ...demoOneTap(c, now), ...(dk ? { dk: "apt" } : {}), ...(sf ? { cd: "apt", ng: "nginx.org" } : {}), ...(hp ? { hp: "compose" } : {}), ...(rl ? { rl: true } : {}), ...(sc ? { sc } : {}) } };
}
// The demo's access rules (1.3.7): kept in a file, changed 2 hours ago (never before the nightly copy), headscale
// accepts them, and the copy from the demo's nightly backup at 3:41 (sources/demo.js demoHealth). `back`: when a made-up
// rollback ended (then they're the nightly copy, by pingaling).
export function demoPol(now = Date.now(), back = 0) {
  const s = Math.floor(now / 1000), t = 3 * 3600 + 41 * 60;
  const night = Math.floor((s - t) / 86400) * 86400 + t;
  const bk = { d: DEMO_POL.bk, at: night };
  return back ? { m: "file", d: DEMO_POL.bk, ch: Math.floor(back / 1000), ok: true, by: "pingaling", bk }
    : { m: "file", d: DEMO_POL.now, ch: Math.max(night + 60, s - 2 * 3600), ok: true, bk };
}

// The demo's containers for an app that knows `srvfix`: photos stopped (exit code 1), until a made-up restart of it ends
// (or a made-up Update image of it, which starts it on the new image).
export function demoSrvfixDocker(d, c, now = Date.now()) {
  if (!d || !d.cs || !c || c.kind !== "demo") return d;
  const act = demoActionJob(c, now);
  if (act && act.state === "done" && (act.kind === "container" || (act.kind === "image" && act.to === DEMO_CTR))) return d;
  return { ...d, cs: { ...d.cs, [DEMO_CTR]: { ...(d.cs[DEMO_CTR] && d.cs[DEMO_CTR].im ? { im: d.cs[DEMO_CTR].im } : {}), s: "stopped", x: 1, t: now - 25 * 60e3 } } };
}

/* ------------------------------------------- server control (1.3.8) */

// The server-control One-taps (pingaling Pro): Turn on faster networking and Show offline sooner (`tune`,
// to speed or offline), Restart headscale or Caddy (`service`), Restart an exit's container (`exit`, to its name), and
// headscale's relay settings (`relay`, to refresh-off or avoid-<region>). Only for an app that knows `ctl138`
// (appapi.js), only where the helper says it can (its report's `onetap.sc`, and `tn.can` for the network settings).
// Each is a signed job the helper checks, confirms, can put back by itself, and reports on.
// 1.3.8 too: Turn off on the DNS at boot row (`bootdns`, to "-"):
// Tailscale on headscale's server stops taking the tailnet's DNS (tailscale set --accept-dns=false).
export const CTL_KINDS = ["tune", "service", "exit", "relay", "bootdns"];
KINDS.push(...CTL_KINDS);
Object.assign(STEPS, {
  // Checked, set (and kept across reboots), checked the kernel took it; put back by itself when it didn't.
  tune: ["start", "check", "apply", "verify"],
  // Checked (its config one it can run on), restarted, answering again; the config it last ran well on put back if not.
  service: ["start", "check", "restart", "verify", "putback"],
  // Checked it hosts an exit node headscale approved, restarted, its tunnel's handshake and a fetch out through it.
  exit: ["start", "check", "restart", "verify"],
  // Checked, the config changed (the old one kept), headscale restarted and its relay map checked; put back if not.
  relay: ["start", "check", "change", "verify", "putback"],
  // Checked Tailscale takes the tailnet's DNS, turned off, names checked (turned back on if they don't resolve), the trap
  // read again.
  bootdns: ["start", "check", "change", "verify", "putback"],
});
Object.assign(RUN_MS, { tune: 5 * 60e3, service: 10 * 60e3, exit: 10 * 60e3, relay: 10 * 60e3, bootdns: 5 * 60e3 });
const CTL_COMMAND = {
  tune: (to) => `sudo pingaling-helper tune ${to}`,
  service: (to) => `sudo pingaling-helper service-restart ${to}`,
  exit: (to) => `sudo pingaling-helper restart-exit ${to}`,
  relay: (to) => `sudo pingaling-helper relay ${to}`,
  bootdns: () => "sudo pingaling-helper boot-dns",
};
// The helper's own limits, mirrored (oneTapRest): a setting once in 10 minutes, a restart 3 times an hour.
export const CTL_GAP_S = 600;
export const CTL_HOUR_MAX = 3;

// The report's `onetap.sc`, bounded: {sv?: ["headscale", "caddy"], xr?: {node id: container}, ry?: true}; null for none.
function ctlCaps(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  const sv = (Array.isArray(v.sv) ? v.sv : []).filter((s) => s === "headscale" || s === "caddy");
  if (sv.length) out.sv = [...new Set(sv)];
  if (v.xr && typeof v.xr === "object" && !Array.isArray(v.xr)) {
    const xr = Object.entries(v.xr).filter(([id, n]) => /^\d{1,10}$/.test(id) && CTR_RE.test(String(n))).slice(0, 8);
    if (xr.length) out.xr = Object.fromEntries(xr);
  }
  if (v.ry === true) out.ry = true;
  if (v.bd === true) out.bd = true;
  if (v.ro === true) out.ro = true;
  return Object.keys(out).length ? out : null;
}

const svName = (to) => (to === "caddy" ? "Caddy" : "headscale");
const regionOf = (to) => (/^avoid-(\d+)$/.exec(String(to)) || [])[1];
function ctlDone(job, at) {
  if (job.kind === "restore") return roDone(job);
  switch (job.kind) {
    case "tune": return job.to === "offline" ? `Devices show offline in about 2 minutes now${at}.` : `Turned on faster networking${at}. Kept across reboots.`;
    case "service": return job.to === "caddy" ? `Restarted Caddy${at}. It stayed up.` : `Restarted headscale${at}. It answers with every device.`;
    case "exit": return `Restarted ${job.to}${at}. Its tunnel is up and the internet answers through it.`;
    case "bootdns": return `Tailscale stopped taking your tailnet's DNS${at}.`;
    default: return job.to === "refresh-off" ? `headscale keeps its relay map as it is now${at}.` : `Left relay region ${regionOf(job.to)} out of the relay map${at}.`;
  }
}
function ctlStep(job, step, host) {
  if (job.kind === "restore") return roStep(job, step, host);
  switch (`${job.kind}:${step}`) {
    case "tune:check": return `Checking ${host}'s network settings…`;
    case "tune:apply": return job.to === "offline" ? "Setting tcp_retries2 to 8…" : "Turning on BBR, fq and UDP GRO forwarding…";
    case "tune:verify": return "Checking the kernel took it…";
    case "service:check": return `Checking ${svName(job.to)} on ${host}…`;
    case "service:restart": return `Restarting ${svName(job.to)}… Devices going out through an exit node may lose the internet for about 20 seconds.`;
    case "service:verify": return job.to === "caddy" ? "Checking Caddy stays up…" : "Checking headscale answers with every device…";
    case "service:putback": return "It didn't come back. Putting the config it last ran well on back…";
    case "exit:check": return `Checking ${job.to} hosts an exit node…`;
    case "exit:restart": return `Restarting ${job.to}…`;
    case "exit:verify": return "Checking its tunnel and the internet through it…";
    case "relay:check": return `Checking headscale's config on ${host}…`;
    case "relay:change": return job.to === "refresh-off" ? "Turning off the relay map's refresh…" : `Leaving relay region ${regionOf(job.to)} out of the relay map…`;
    case "relay:verify": return "Restarting headscale and checking its relay map…";
    case "relay:putback": return "It didn't take. Putting the config back…";
    case "bootdns:check": return `Checking Tailscale's DNS setting on ${host}…`;
    case "bootdns:change": return "Turning off Tailscale's DNS for the tailnet (accept-dns)…";
    case "bootdns:verify": return `Checking ${host} still looks names up…`;
    case "bootdns:putback": return "Names didn't resolve. Turning it back on…";
    default: return "";
  }
}

// The devices going out through an exit node now (the helper's `exitVia` on each, online ones), by name, for the words
// of a restart that pauses them.
function exitUsers(box) {
  return Object.values((box && box.nodes) || {}).filter((n) => n && n.online && n.x).map((n) => String(n.name || "")).filter(Boolean).sort().slice(0, 8);
}
const namesList = (list) => (list.length <= 1 ? list[0] || "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

// Network speed's and Devices show offline's `oneTap`: Turn on faster networking (BBR with fq, and UDP GRO
// forwarding on the internet card) or Show offline sooner (tcp_retries2 8), while it isn't so already, only where the
// helper can change them (`tn.can`: never in a container) and the kernel has BBR.
export function tuneOneTap(args, to) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const t = m && m.tn;
  if (!t || !t.can) return null;
  const host = c.name;
  let what;
  if (to === "speed") {
    const gro = t.if && t.gro === "off";
    if (!t.bbr || (t.cc === "bbr" && t.qd === "fq" && !gro)) return null;
    what = `Turns on BBR with fq${gro ? ` and UDP GRO forwarding on ${t.if}` : ""} on ${host}, kept across reboots. The helper checks the kernel took it, and puts it back by itself if not. Nothing restarts, and sudo pingaling-helper tune --undo speed there puts Linux's defaults back.`;
  } else {
    if (!(c.kind === "headscale" || c.kind === "demo") || !Number.isInteger(t.r2) || t.r2 <= 8 || t.r2 > 99) return null;
    // 1.3.8: the server's own tcp_retries2 (`r2`) and how many minutes late it shows a device offline (`min`),
    // for the app's confirm, never a made-up 15.
    const min = Math.max(1, Math.round(offlineSecs(t.r2) / 60));
    what = `Sets tcp_retries2 to 8 on ${host}, kept across reboots, so a device that drops off without saying so shows offline in about 2 minutes, not ${min}. The trade: a device whose network drops out for over 2 minutes reconnects instead of carrying on, which takes a few seconds. Nothing restarts, and sudo pingaling-helper tune --undo offline there puts 15 back.`;
    return withRest({ kind: "tune", to, r2: t.r2, min, what, command: commandOf("tune", to) }, commonWhy(box, ot, view, c, now, freshMs, "tune"), args);
  }
  return withRest({ kind: "tune", to, what, command: commandOf("tune", to) }, commonWhy(box, ot, view, c, now, freshMs, "tune"), args);
}

// headscale's and Caddy's `restart` in Upkeep's list: Restart, where the helper says it can (`sc.sv`). `exits`:
// the devices going out through an exit node now, named in the confirm first; they may lose the internet for about 20
// seconds. The helper keeps the config each last ran well on and puts it back by itself if it doesn't come back.
export function serviceOneTap(args, to) {
  const { box, ot, view, c, now, freshMs } = args;
  const sc = c.kind === "demo" ? demoCaps(box && box.nodes) : ot && ot.sc;
  if (!sc || !(sc.sv || []).includes(to)) return null;
  const host = c.name, Name = svName(to);
  const users = exitUsers(box);
  const pause = users.length ? `${namesList(users)} ${users.length === 1 ? "goes" : "go"} out through an exit node now and may lose the internet for about 20 seconds.`
    : "Devices going out through an exit node may lose the internet for about 20 seconds.";
  return withRest({ kind: "service", to, exits: users,
    what: `Restarts ${Name} on ${host}, then checks it ${to === "caddy" ? "stays up" : "answers with every device"}. ${pause} New sign-ins wait too. If it doesn't come back, the helper puts back the config it last ran well on, by itself.`,
    command: commandOf("service", to) }, commonWhy(box, ot, view, c, now, freshMs, "service"), args);
}

// An exit node's `oneTap` on its own page: Restart its container on the server, where the helper found it runs in
// one there (`sc.xr`, from 9.1's exits list). Then the helper checks its WireGuard tunnel shakes hands again and the
// internet answers through it.
export function exitOneTap(args, id) {
  const { box, ot, view, c, now, freshMs } = args;
  const sc = c.kind === "demo" ? demoCaps(box && box.nodes) : ot && ot.sc;
  const n = box && box.nodes && box.nodes[id];
  const ctr = sc && sc.xr && sc.xr[id];
  if (!n || !n.exit || !ctr) return null;
  const host = c.name, name = n.name || "this exit node";
  return withRest({ kind: "exit", to: ctr,
    what: `Restarts ${ctr}, the container ${name} runs in on ${host}, then checks its WireGuard tunnel shakes hands again and the internet answers through it. Devices going out through ${name} lose the internet for about 30 seconds.`,
    command: commandOf("exit", ctr) }, commonWhy(box, ot, view, c, now, freshMs, "exit"), args);
}

// The Relay map row's `oneTap`: Stop the refresh (derp.auto_update_enabled false) while headscale refreshes its
// relay map, else Leave out the public region that ties with the server's own (a small map file headscale reads, its
// region key bare). headscale's own config on this server only (`sc.ry`); it restarts, and the helper puts the config
// back by itself when headscale doesn't come back or still gives the region out. Its words: what changes
// in plain words, never the config key, which the app shows in its own code line; "relay region N" (the reports carry
// no region names); and the undo by hand (relay --undo, helper 1.3.25).
export const RELAY_UNDO = "sudo pingaling-helper relay --undo";
export function relayOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const d = m && m.derp;
  const ry = c.kind === "demo" || !!(ot && ot.sc && ot.sc.ry);
  if (!d || !ry) return null;
  const host = c.name;
  const users = exitUsers(box);
  const pause = `headscale restarts, so ${users.length ? `${namesList(users)}, going out through an exit node now,` : "devices going out through an exit node"} may lose the internet for about 20 seconds.`;
  // `au` (calls.js): headscale refreshes the map, every `au` seconds (0: it doesn't say how often); absent: it doesn't.
  if (d.au != null) {
    return withRest({ kind: "relay", to: "refresh-off", exits: users,
      what: `headscale on ${host} stops reloading Tailscale's relay list every few hours, with one line in its config, so its relay map stays as it is until headscale next starts. ${pause} If headscale doesn't come back, the helper puts the config back by itself. To undo: ${RELAY_UNDO}`,
      command: commandOf("relay", "refresh-off") }, commonWhy(box, ot, view, c, now, freshMs, "relay"), args);
  }
  const r = d.near && d.near[0] && Number.isInteger(d.near[0].r) && d.near[0].r >= 1 && d.near[0].r <= 899 ? d.near[0].r : null;
  if (!r) return null;
  return withRest({ kind: "relay", to: `avoid-${r}`, exits: users,
    what: `Leaves Tailscale's relay region ${r} out of ${host}'s relay map, with a small map file headscale reads, so devices nearby stop switching between it and ${host}'s own. ${pause} If headscale still gives it out or doesn't come back, the helper puts the config back by itself. To undo: ${RELAY_UNDO}`,
    command: commandOf("relay", `avoid-${r}`) }, commonWhy(box, ot, view, c, now, freshMs, "relay"), args);
}

// The demo's (App Review guideline 2.1): its helper restarts headscale and Caddy, and changes headscale's relay settings. No exit's
// container: the demo's exit nodes aren't on homelab.
function demoCaps() {
  return { sv: ["headscale", "caddy"], ry: true, bd: true, ro: true };
}
Object.assign(DEMO_ACT, {
  tune: [[3e3, "check"], [5e3, "apply"], [8e3, "verify"], [12e3, "done"]],
  service: [[3e3, "check"], [5e3, "restart"], [9e3, "verify"], [25e3, "done"]],
  exit: [[3e3, "check"], [5e3, "restart"], [9e3, "verify"], [30e3, "done"]],
  relay: [[3e3, "check"], [5e3, "change"], [8e3, "verify"], [24e3, "done"]],
  bootdns: [[3e3, "check"], [5e3, "change"], [8e3, "verify"], [12e3, "done"]],
});
function demoCtlNotes(a, t, c) {
  if (a.kind === "restore") {
    // Today's kept 6 s in, said on the server's clock ("Dec 12, 11:11 PM"), as the helper says it.
    const kept = roWhen(Math.floor((a.at + 6e3) / 1000), zoneOffset(c && c.tz, a.at), c).label;
    return demoRoNotes(a, t, demoRoWhen(a.to, c).day, kept);
  }
  const notes = {};
  if (a.kind === "tune") {
    notes.check = a.to === "offline" ? "Gives up after 15 retries now" : "Now cubic · fq_codel";
    if (t >= 8e3) notes.apply = a.to === "offline" ? "tcp_retries2 8 · kept across reboots" : "BBR with fq · UDP GRO on eth0";
    if (t >= 12e3) notes.verify = a.to === "offline" ? "8" : "bbr · fq";
  } else if (a.kind === "service") {
    notes.check = a.to === "caddy" ? "caddy validate passes" : "Its config is the one it runs on";
    if (t >= 9e3) notes.restart = "Restarted";
    if (t >= 25e3) notes.verify = a.to === "caddy" ? "Active 15 s · headscale answers through it" : "Answers · all 6 devices";
  } else if (a.kind === "exit") {
    notes.check = `Hosts an exit node · running`;
    if (t >= 9e3) notes.restart = "Restarted";
    if (t >= 30e3) notes.verify = "Tunnel up · Internet answers";
  } else if (a.kind === "bootdns") {
    notes.check = "Takes your tailnet's DNS";
    if (t >= 8e3) notes.change = "accept-dns off";
    if (t >= 12e3) notes.verify = "Its own DNS servers";
  } else if (a.kind === "relay") {
    notes.check = "headscale's own config · its relay maps read";
    if (t >= 8e3) notes.change = a.to === "refresh-off" ? "Relay list refresh off" : `Relay region ${regionOf(a.to)} left out`;
    if (t >= 24e3) notes.verify = "Answers · all 6 devices · relay map checked";
  }
  return notes;
}
const DEMO_CTL_DONE = {
  tune: (to) => (to === "offline" ? "Devices that drop silently show offline on homelab in about 2 minutes now, kept across reboots. To undo: sudo pingaling-helper tune --undo offline"
    : "homelab uses BBR with fq now, and UDP GRO forwarding is on for eth0, kept across reboots. To undo: sudo pingaling-helper tune --undo speed"),
  service: (to) => (to === "caddy" ? "Caddy restarted on homelab and stayed up, and headscale answers through it." : "headscale restarted on homelab and answers again with all 6 devices."),
  exit: (to) => `${to} restarted on homelab, its tunnel shook hands again, and its exit node reaches the internet.`,
  bootdns: () => "Tailscale on homelab no longer takes your tailnet's DNS, and homelab looks names up through its own DNS servers, so headscale starts on its own after a reboot.",
  relay: (to) => (to === "refresh-off" ? `headscale on homelab keeps its relay map as it is now, and answers with all 6 devices. To undo: ${RELAY_UNDO}`
    : `Relay region ${regionOf(to)} is out of homelab's relay map, and headscale answers with all 6 devices. To undo: ${RELAY_UNDO}`),
};

// The DNS at boot row's `oneTap`: Turn off, while Tailscale on headscale's own server
// takes the tailnet's DNS (the helper's `mdns.ad`) and the helper can change it (`sc.bd`). Only that setting: the helper
// never edits /etc/resolv.conf; one that still names 100.100.100.100 after keeps the row's by-hand fix. Tailnet
// (MagicDNS) names stop resolving on the server itself after it: said always, and where the helper found
// one in the server's own Caddy or Headplane config (`mdns.tn`, `mdns.tw`), named, on the tap too for the app's confirm.
export function bootDnsOneTap(args) {
  const { m, box, ot, view, c, now, freshMs } = args;
  const md = m && m.mdns;
  const can = c.kind === "demo" || !!(ot && ot.sc && ot.sc.bd);
  if (!md || !md.ad || !can) return null;
  const host = c.name;
  const tw = md.tn ? (md.tw === "headplane" ? "Headplane" : "Caddy") : "";
  const names = md.tn
    ? `${tw}'s config on ${host} reaches ${md.tn} by its tailnet name, which stops resolving on ${host} after this: put that device's 100.x address there first.`
    : `Tailnet names (MagicDNS) stop resolving on ${host} itself, so anything there that reaches a device by one (a Caddy upstream, Headplane, a backup target) needs the device's 100.x address instead. Your devices keep MagicDNS.`;
  return withRest({ kind: "bootdns", to: "-", ...(md.tn ? { tn: md.tn, tw: md.tw } : {}),
    what: `Turns off Tailscale on ${host} taking your tailnet's DNS (tailscale set --accept-dns=false), so ${host} looks names up through its own DNS servers again. ${names} The helper checks names still resolve after, and turns it back on by itself if they don't. It never edits /etc/resolv.conf${md.rc ? ": if that still names 100.100.100.100 after, Upkeep says what's left" : ""}.`,
    command: commandOf("bootdns", "-") }, commonWhy(box, ot, view, c, now, freshMs, "bootdns"), args);
}

/* ------------------------------------- put back a backup (1.3.8) */

// Put this back… on each backup the Backups row lists (restore.js): kind `restore`, to the backup's name, pingaling Pro.
// Part of server control (CTL_KINDS: an app that knows `ctl138`), only where the helper says it can (`sc.ro`).
CTL_KINDS.push("restore");
KINDS.push("restore");
STEPS.restore = RO_STEPS;
RUN_MS.restore = RO_RUN_MS;
CTL_COMMAND.restore = roCommand;
DEMO_ACT.restore = DEMO_RO_ACT;
DEMO_CTL_DONE.restore = (to, c) => demoRoDone(demoRoWhen(to, c).label);

// A backup's `oneTap` (appapi.js oneTapState): `b` the row's item ({name, label}); null where the helper can't put one back.
export function restoreOneTap(args, b) {
  const { box, ot, view, c, now, freshMs } = args;
  const sc = c.kind === "demo" ? demoCaps() : ot && ot.sc;
  if (!sc || !sc.ro || !b || !RO_RE.test(String(b.name))) return null;
  return withRest({ kind: "restore", to: b.name, what: roTapWhat(b.label, c.name), command: commandOf("restore", b.name) },
    commonWhy(box, ot, view, c, now, freshMs, "restore"), args);
}

// The demo's words for one, on its own clock (the phone's zone: demoOneTapBox's tz), as its Backups row shows them.
const demoRoWhen = (to, c) => roWhen(roStamp(to) || 0, zoneOffset(c && c.tz, Date.now()), c);

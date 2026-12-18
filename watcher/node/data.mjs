// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The volume's layout (the contract the app and the launcher
// share): /data/secrets.json, /data/tls/{key,cert}.pem, /data/kv.sqlite,
// /data/run.json and /data/ready. PINGALING_DATA moves it (tests).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const dataDir = () => process.env.PINGALING_DATA || "/data";

export function paths(dir = dataDir()) {
  return {
    dir,
    secrets: path.join(dir, "secrets.json"),
    tls: path.join(dir, "tls"),
    key: path.join(dir, "tls", "key.pem"),
    cert: path.join(dir, "tls", "cert.pem"),
    kv: path.join(dir, "kv.sqlite"),
    run: path.join(dir, "run.json"),
    ready: path.join(dir, "ready"),
  };
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

// Written whole and renamed into place, so a reader never sees half a file.
export function writeJson(file, value, mode = 0o600) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode });
  fs.renameSync(tmp, file);
}

// 32 random bytes, base64url: 43 characters, the pairing link's `k`.
export const newKey = () => crypto.randomBytes(32).toString("base64url");

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function base62(n) {
  let s = "";
  while (s.length < n) for (const b of crypto.randomBytes(n)) if (b < 248 && s.length < n) s += B62[b % 62];
  return s;
}

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
// The id the watcher makes is base62; one the app made for a public host may carry - and _ too.
const validSecrets = (s) => !!s && KEY_RE.test(s.watcherKey) && KEY_RE.test(s.sessionSecret) && KEY_RE.test(s.keyEncSecret) && /^w_[A-Za-z0-9_-]{22}$/.test(s.watcherId);

// Public mode (1.3.5): the app that installs the watcher on a host (Fly.io)
// makes the three secrets and the id itself, as it does for Cloudflare, and
// sets them as the host's secrets, which reach the watcher as these variables.
export const SECRET_ENV = { watcherKey: "WATCHER_KEY", sessionSecret: "SESSION_SECRET", keyEncSecret: "KEY_ENC_SECRET", watcherId: "WATCHER_ID" };

// All four from the environment, or null when none is set. Some but not all,
// or one of the wrong shape, is an error: a watcher started on half its
// secrets would make new ones the app doesn't know.
export function envSecrets(env = process.env) {
  const s = Object.fromEntries(Object.entries(SECRET_ENV).map(([k, name]) => [k, String(env[name] || "").trim()]));
  if (!Object.values(s).some(Boolean)) return null;
  if (!validSecrets(s)) throw new Error("WATCHER_KEY, SESSION_SECRET and KEY_ENC_SECRET (43 characters each) and WATCHER_ID go together: set all four, or none.");
  return s;
}

// The environment's secrets win: written to secrets.json (mode 0600) when it
// has other ones or none, so the server and pair read one file as always.
export function adoptSecrets(p, s) {
  const kept = readJson(p.secrets);
  if (kept && Object.keys(SECRET_ENV).every((k) => kept[k] === s[k])) return { secrets: kept, made: false };
  writeJson(p.secrets, { ...s }, 0o600);
  return { secrets: s, made: !kept };
}

// First start makes the three secrets and the id, mode 0600, and
// never again: a watcher whose KEY_ENC_SECRET changed couldn't open what it
// sealed.
export function ensureSecrets(p) {
  const s = readJson(p.secrets);
  if (validSecrets(s)) return { secrets: s, made: false };
  if (fs.existsSync(p.secrets)) throw new Error(`${p.secrets} is damaged. Move it away to start this watcher afresh.`);
  const made = { watcherKey: newKey(), sessionSecret: newKey(), keyEncSecret: newKey(), watcherId: `w_${base62(22)}` };
  writeJson(p.secrets, made, 0o600);
  return { secrets: made, made: true };
}

// `pair --new`: a fresh WATCHER_KEY; the server notices the file
// changed and uses it from the next request.
export function rotateKey(p) {
  const s = readJson(p.secrets);
  if (!validSecrets(s)) throw new Error("This watcher hasn't finished its first start yet.");
  writeJson(p.secrets, { ...s, watcherKey: newKey() }, 0o600);
}

// The secrets as the server reads them: the file again only when it changed,
// checked at most once a second.
export function secretsReader(p) {
  let kept = null, mtime = 0, checked = 0;
  return () => {
    const now = Date.now();
    if (kept && now - checked < 1000) return kept;
    checked = now;
    try {
      const m = fs.statSync(p.secrets).mtimeMs;
      if (!kept || m !== mtime) {
        const s = readJson(p.secrets);
        if (validSecrets(s)) { kept = s; mtime = m; }
      }
    } catch { /* keep the last good one */ }
    return kept;
  };
}

// On a public host the volume comes up owned by root: Fly.io mounts a fresh
// ext4 volume at /data, which the image's own `node` user (1000:1000) can't
// write. So there the Machine starts the watcher as root (the app's machine
// config, processes[].user), and this hands /data to that user and drops to
// it before anything else runs. Nothing runs as root past this point. False
// when not root (the image as Docker runs it), so nothing changes there.
export const NODE_UID = 1000, NODE_GID = 1000;
export function dropRoot(dir, { uid = NODE_UID, gid = NODE_GID, proc = process } = {}) {
  if (typeof proc.getuid !== "function" || proc.getuid() !== 0) return false;
  fs.mkdirSync(dir, { recursive: true });
  fs.chownSync(dir, uid, gid);
  for (const name of fs.readdirSync(dir, { recursive: true })) {
    try { fs.lchownSync(path.join(dir, String(name)), uid, gid); } catch { /* gone meanwhile */ }
  }
  if (typeof proc.setgroups === "function") proc.setgroups([gid]);
  proc.setgid(gid);
  proc.setuid(uid);
  return true;
}

// run.json: {port, addrs?} (`current` and `previous` join with the
// signed updates). `addrs` are tailnet addresses added with
// `pair --addr`.
export const readRun = (p) => readJson(p.run, {}) || {};
export function updateRun(p, fields) {
  writeJson(p.run, { ...readRun(p), ...fields }, 0o644);
}

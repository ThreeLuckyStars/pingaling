// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The extras registry. One slot per extra, each null in the
// public edition. The personal edition (its own entry) fills them with
// useExtras() before the first request or tick; the public entry (main.js)
// never does, so no extra's code is in the public bundle.
//
// The core reaches an extra only through on(env, name): the module, or null.
// An extra acts only when the deploy also lists it in env.EXTRAS ("all" or a
// comma list). Listed but missing what it needs (a secret, a binding, another
// extra) means off, with one log line per isolate. A need counts as missing
// when the env has no such key at all: a value that is set but unusable is
// the extra's own to judge, as each did before it moved here.

export const EXTRA_NAMES = [
  "bark", "webpush", "email", "deadman", "checktoken", "box", "install", "access", "relay",
  "openmeteo", "ctlog", "leakcheck", "offprobes", "turn", "hslogin", "classic",
];

export const X = Object.seal(Object.fromEntries(EXTRA_NAMES.map((n) => [n, null])));

export function useExtras(mods) {
  for (const [name, mod] of Object.entries(mods || {})) {
    if (!Object.hasOwn(X, name)) throw new Error(`unknown extra ${name}`);
    X[name] = mod || null;
  }
}

function listed(env, name) {
  const raw = String((env && env.EXTRAS) || "").trim().toLowerCase();
  if (!raw) return false;
  const list = raw.split(",").map((s) => s.trim());
  return list.includes("all") || list.includes(name);
}

const said = new Set();

export function on(env, name) {
  const mod = X[name];
  if (!mod || !listed(env, name)) return null;
  for (const need of mod.NEEDS || []) {
    const ok = Object.hasOwn(X, need) ? !!on(env, need) : env[need] !== undefined && env[need] !== null;
    if (!ok) {
      if (!said.has(name)) {
        said.add(name);
        console.log(`extra ${name}: on, but ${need} is ${Object.hasOwn(X, need) ? "off" : "unset"}`);
      }
      return null;
    }
  }
  return mod;
}

// Every slot as on() has it, for code that has no env (the page renderers).
export function extrasOn(env) {
  return Object.fromEntries(EXTRA_NAMES.map((n) => [n, on(env, n)]));
}

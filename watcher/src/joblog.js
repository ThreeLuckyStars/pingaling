// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Explain the log (watcher 1.3.25, helper 1.3.11). A One-tap job that fails carries `log`: up
// to 20 lines from the failure's own source on the server (the service's journal, the container's last lines, Caddy's
// or nginx's own config check, apt's output, the backup's errors), so the app's "What now?" can have Apple
// Intelligence explain the cause on the phone. The helper scrubs them before they leave the server; the watcher keeps
// them only on the failed job in `helper:job` (the job write it makes anyway), bounded and scrubbed again here (an
// older or a broken helper's are never kept as they came), and serves them as the job's `log`. Never in a push.
//
// Scrubbed: escape codes and other control characters; a URL's user part; the value after password=, passwd=,
// token=, key=, secret= or auth… (and their `--flag value` and `Bearer …` forms), any case; email addresses; IPv4 and
// IPv6 addresses; runs of 24 or more hex characters, and long base64 or base64url runs that read as keys. Device and
// unit names stay (they're the owner's own). Each line 200 characters at most, 20 lines, the list 1,500 bytes as JSON
// at most (the oldest lines go first). The helper's twin is its JQ_LOG, with the same rules.
export const LOG_LINES = 20;
export const LOG_LINE_MAX = 200;
export const LOG_BYTES = 1500;
const enc = new TextEncoder();
const UNIT_TYPES = /^(?:service|socket|timer|mount|automount|target|path|slice|scope|device|swap)$/i;
const IPV6 = /(?<![0-9A-Za-z:])(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?::(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?)(?:%[0-9A-Za-z_.-]+)?(?![0-9A-Za-z:])/g;
// A base64url run reads as a key when one of its parts (between - and _) is 16 or more characters of both cases and
// digits, or 20 or more of letters and digits: a device's or a unit's name has short parts.
const keyLike = (t) => t.split(/[-_]/).some((x) => (x.length >= 16 && /[A-Z]/.test(x) && /[a-z]/.test(x) && /[0-9]/.test(x))
  || (x.length >= 20 && /[0-9]/.test(x) && /[A-Za-z]/.test(x)));

export function scrubLine(raw) {
  let s = String(raw).slice(0, 1000)
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "")
    .replace(/\u001b[@-_]?/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\t/g, " ");
  s = s.replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@\s]+@/g, "$1<secret>@")
    .replace(/\b((?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1<secret>")
    .replace(/(?<!\S)(--?[a-z0-9-]*(?:auth|key|token|secret|passw)[a-z0-9-]*(?:\s+|=))[^\s"']+/gi, "$1<secret>")
    .replace(/([a-z0-9_.-]*(?:password|passwd|token|secret|key|auth[a-z0-9_.-]*)["']?\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&"']+)/gi, "$1<secret>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,})/g, (m, t) => (UNIT_TYPES.test(t) ? m : "<email>"))
    .replace(/(?<![0-9.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9]|\.[0-9])/g, "<ip>")
    .replace(IPV6, "<ip>")
    .replace(/[0-9A-Fa-f]{24,}/g, "<secret>")
    .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{24,}/g, (t) => (keyLike(t) ? "<secret>" : t))
    .replace(/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{22,}={0,2}(?![A-Za-z0-9+/=])/g, (t) => (/[0-9]/.test(t) && /[A-Za-z]/.test(t) && /\+|=$/.test(t) ? "<secret>" : t));
  return s.replace(/\s+/g, " ").trim();
}

const cut = (s) => {
  const cps = [...s];
  return cps.length > LOG_LINE_MAX ? `${cps.slice(0, LOG_LINE_MAX - 1).join("")}…` : s;
};

// The helper's `log`, bounded and scrubbed: an array of 1 to 20 strings, or null.
export function jobLog(v) {
  if (!Array.isArray(v)) return null;
  let lines = v.slice(-2 * LOG_LINES).filter((x) => typeof x === "string").map(scrubLine).filter(Boolean).map(cut).slice(-LOG_LINES);
  while (lines.length && enc.encode(JSON.stringify(lines)).length > LOG_BYTES) lines = lines.slice(1);
  return lines.length ? lines : null;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Device ids. headscale's are numbers ("4"); Tailscale's
// nodeId is like "nAbCdEf1CNTRL". Every id check in the core takes both, and
// every sort by id stays numeric where both sides are all digits, so a
// headscale tailnet sorts exactly as before.
export const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

export const isId = (v) => (typeof v === "string" || typeof v === "number") && ID_RE.test(String(v));

const DIGITS = /^\d+$/;
export function idCmp(a, b) {
  const x = String(a), y = String(b);
  if (DIGITS.test(x) && DIGITS.test(y)) return Number(x) - Number(y);
  return x < y ? -1 : x > y ? 1 : 0;
}

// A comma-joined, sorted list of ids: collapse labels (node:4,5) and memo keys.
export const idList = (ids) => [...new Set(ids.map(String))].sort(idCmp).join(",");

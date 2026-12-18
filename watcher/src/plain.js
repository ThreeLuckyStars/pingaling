// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Someone else's words as one plain line: node and user names, a provider's name and a city
// from headscale, Tailscale, NetBird or the server helper reach alerts, webhooks and the app. No control characters
// (a newline that starts a made-up line), no direction overrides or invisible marks (text that reads backwards or
// hides a part), one space at a time. Joiners stay, so an emoji sequence keeps its look.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const INVISIBLE = /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

// One line, at most `max` characters (whole ones: an emoji is never cut in half).
export function plainLine(v, max = 200) {
  if (typeof v !== "string") return "";
  const s = v.replace(CONTROL, " ").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join("").trim() : s;
}

// Text we wrote, with someone else's words inside: its own line breaks kept, nothing else unseen let through.
export function cleanLines(v) {
  return String(v).split("\n").map((l) => l.replace(CONTROL, " ").replace(INVISIBLE, "")).join("\n");
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The watcher's own numbers. The release script and the
// update handshake grow from here; the user agent reads the
// version already.
export const WATCHER_VERSION = "1.3.47";
export const CONTRACT = 1;   // the app↔watcher API
export const SCHEMA = 2;     // KV document shapes (2: each device's alert key also in appkey:<id>)

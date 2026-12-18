// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// DeviceCheck validation for the free first-ping ticket.
// Validation only: the two per-device bits are never read or written, so
// nothing is stored on Apple's side or ours.

import { providerToken } from "./apns.js";

export const DEVICECHECK_URL = "https://api.devicecheck.apple.com/v1/validate_device_token";

// { ok: true } | { ok: false, error: "device_check_failed" | "apple_unreachable" }
export async function validateDeviceToken(env, teamId, dc, nowMs, timeoutMs) {
  let jwt;
  try {
    jwt = await providerToken("devicecheck", { p8: env.DEVICECHECK_KEY_P8, kid: env.DEVICECHECK_KEY_ID, iss: teamId }, nowMs);
  } catch {
    // The relay's own key is missing or broken: not the device's fault, so it
    // reads as "try again later" to the app rather than a verdict on the phone.
    return { ok: false, error: "apple_unreachable" };
  }
  let res;
  try {
    res = await fetch(DEVICECHECK_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify({ device_token: dc, transaction_id: crypto.randomUUID(), timestamp: nowMs }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: "apple_unreachable" };
  }
  try { await res.body?.cancel(); } catch {}
  // 200 means valid. Anything else from Apple is a no (403 device_check_failed).
  return res.status === 200 ? { ok: true } : { ok: false, error: "device_check_failed" };
}

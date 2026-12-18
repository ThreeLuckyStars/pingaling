// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Bodies read only as far as they may go: a request's on the routes anyone can
// reach, and the answers of the servers the watcher asks. A chunked body has
// no length to check first, so the stream is read and dropped the moment it passes the cap. Works on a Request or a Response.

// The body as bytes, up to `max` and no further; null past it.
export async function readCapped(r, max) {
  const cl = Number(r.headers && r.headers.get("content-length"));
  if (cl > max) { try { if (r.body) await r.body.cancel(); } catch { /* gone already */ } return null; }
  if (!r.body) return new Uint8Array(0);
  const reader = r.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch { /* gone already */ } return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}

const tooBig = (max) => Object.assign(new Error(`answer over ${Math.round(max / 1024)} KB`), { tooBig: true });

// The body as text, up to `max` bytes; throws (`.tooBig`) past it.
export async function cappedText(r, max) {
  const buf = await readCapped(r, max);
  if (!buf) throw tooBig(max);
  return new TextDecoder().decode(buf);
}

// The body as JSON, up to `max` bytes; throws (`.tooBig`) past it, or as JSON.parse does.
export async function cappedJson(r, max) {
  return JSON.parse(await cappedText(r, max));
}

// The first `max` bytes as text, never more read, never a throw: what an error answer says.
export async function headText(r, max) {
  try {
    if (!r.body) return "";
    const reader = r.body.getReader();
    const parts = [];
    let n = 0;
    while (n < max) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.byteLength;
    }
    try { await reader.cancel(); } catch { /* done already */ }
    const out = new Uint8Array(Math.min(n, max));
    let o = 0;
    for (const p of parts) { const take = p.subarray(0, out.length - o); out.set(take, o); o += take.length; if (o >= out.length) break; }
    return new TextDecoder().decode(out);
  } catch {
    return "";
  }
}

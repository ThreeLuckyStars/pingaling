// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// caches.default, as the watcher uses it: in memory, keyed by
// URL, kept for the response's cache-control max-age, at most 1,000 entries
// or 20 MB, oldest-used out first. The watcher keeps only short-lived things
// there (the wrong-key count, 10-second live reads), so a restart that
// empties it costs nothing.
export class MemoryCache {
  constructor({ maxEntries = 1000, maxBytes = 20 * 1024 * 1024, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.now = now;
    this.m = new Map();
    this.bytes = 0;
  }

  // By path and query, never the host: on one computer every name and address a request used reaches this
  // same watcher, and a host the client chose (its Host header) mustn't open a fresh wrong-key count.
  static key(req) {
    const str = typeof req === "string" || req instanceof URL;
    const u = new URL(str ? String(req) : req.url);
    return { url: u.pathname + u.search, method: str ? "GET" : req.method || "GET" };
  }

  async match(req) {
    const { url, method } = MemoryCache.key(req);
    if (method !== "GET") return undefined;
    const e = this.m.get(url);
    if (!e) return undefined;
    if (e.expires <= this.now()) { this.drop(url); return undefined; }
    this.m.delete(url);
    this.m.set(url, e);
    return new Response(e.body.slice(0), { status: e.status, headers: e.headers });
  }

  async put(req, res) {
    const { url, method } = MemoryCache.key(req);
    if (method !== "GET") throw new TypeError("Cache put takes a GET request only");
    if (res.status === 206) throw new TypeError("Cache put doesn't take a partial response");
    const cc = (res.headers.get("cache-control") || "").toLowerCase();
    const body = await res.arrayBuffer();
    if (/\b(no-store|private)\b/.test(cc)) return;
    const m = /\b(?:s-maxage|max-age)\s*=\s*(\d+)/.exec(cc);
    const ttl = m ? Number(m[1]) * 1000 : Infinity;
    if (ttl <= 0) return;
    this.drop(url);
    this.m.set(url, { body, status: res.status, headers: [...res.headers], expires: this.now() + ttl });
    this.bytes += body.byteLength;
    for (const k of this.m.keys()) {
      if (this.m.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.drop(k);
    }
  }

  async delete(req) {
    const { url } = MemoryCache.key(req);
    return this.drop(url);
  }

  drop(url) {
    const e = this.m.get(url);
    if (!e) return false;
    this.bytes -= e.body.byteLength;
    this.m.delete(url);
    return true;
  }
}

// globalThis.caches: `default`, and `open(name)` for a store of its own.
export function cacheStorage(opts) {
  const named = new Map();
  return {
    default: new MemoryCache(opts),
    async open(name) {
      if (!named.has(name)) named.set(name, new MemoryCache(opts));
      return named.get(name);
    },
  };
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Cloudflare KV, as the watcher uses it, over one SQLite file: get with
// "text" | "json" | "arrayBuffer" | "stream" (or {type}), put with
// expirationTtl or expiration, delete, and list with prefix, limit and cursor.
// Expired rows read as missing; sweep() deletes them (hourly). Writes are immediate here, which only makes the code's allowances for KV's
// 60-second lag unnecessary, not wrong. Limits that would make Cloudflare
// throw throw here too, so the two can't drift.
import { DatabaseSync } from "node:sqlite";

const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_KEY_BYTES = 512;
const MAX_VALUE_BYTES = 25 * 1024 * 1024;

function checkKey(key) {
  const k = String(key);
  if (k === "" || k === "." || k === "..") throw new TypeError(`KV key "${k}" isn't allowed`);
  if (enc.encode(k).length > MAX_KEY_BYTES) throw new TypeError(`KV key is longer than ${MAX_KEY_BYTES} bytes`);
  return k;
}

function toBytes(value) {
  if (typeof value === "string") return { bytes: enc.encode(value), bin: 0 };
  if (value instanceof ArrayBuffer) return { bytes: new Uint8Array(value), bin: 1 };
  if (ArrayBuffer.isView(value)) return { bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength), bin: 1 };
  throw new TypeError("KV put takes a string, an ArrayBuffer or a typed array");
}

export class SqliteKV {
  constructor(file, { now = Date.now, readOnly = false } = {}) {
    this.now = now;
    this.db = new DatabaseSync(file, readOnly ? { readOnly: true } : {});
    this.db.exec("PRAGMA busy_timeout = 5000");
    if (!readOnly) {
      this.db.exec(`PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, bin INTEGER NOT NULL, expires_at INTEGER);
        CREATE INDEX IF NOT EXISTS kv_expires ON kv (expires_at);`);
      this.q = {
        put: this.db.prepare("INSERT INTO kv (key, value, bin, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, bin = excluded.bin, expires_at = excluded.expires_at"),
        del: this.db.prepare("DELETE FROM kv WHERE key = ?"),
        sweep: this.db.prepare("DELETE FROM kv WHERE expires_at IS NOT NULL AND expires_at <= ?"),
      };
    }
    this.q = {
      ...this.q,
      get: this.db.prepare("SELECT value, bin FROM kv WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)"),
      list: this.db.prepare("SELECT key, expires_at FROM kv WHERE key > ? AND substr(key, 1, length(?)) = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY key LIMIT ?"),
    };
  }

  async get(key, opts) {
    const type = typeof opts === "string" ? opts : (opts && opts.type) || "text";
    if (!["text", "json", "arrayBuffer", "stream"].includes(type)) throw new TypeError(`KV get type "${type}" isn't one of text, json, arrayBuffer, stream`);
    const row = this.q.get.get(checkKey(key), this.now());
    if (!row) return null;
    const bytes = new Uint8Array(row.value);
    if (type === "arrayBuffer") return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (type === "stream") return new Response(bytes).body;
    const text = dec.decode(bytes);
    return type === "json" ? JSON.parse(text) : text;
  }

  async put(key, value, opts = {}) {
    const k = checkKey(key);
    const { bytes, bin } = toBytes(value);
    if (bytes.length > MAX_VALUE_BYTES) throw new TypeError("KV value is larger than 25 MiB");
    let expires = null;
    if (opts && opts.expiration != null) {
      const e = Number(opts.expiration);
      if (!Number.isFinite(e) || e * 1000 < this.now() + 60_000) throw new TypeError("KV expiration must be at least 60 seconds from now");
      expires = Math.floor(e) * 1000;
    } else if (opts && opts.expirationTtl != null) {
      const t = Number(opts.expirationTtl);
      if (!Number.isFinite(t) || t < 60) throw new TypeError("KV expirationTtl must be at least 60 seconds");
      expires = this.now() + Math.floor(t) * 1000;
    }
    this.q.put.run(k, bytes, bin, expires);
  }

  async delete(key) {
    this.q.del.run(checkKey(key));
  }

  // Keys in byte order, as Cloudflare lists them; `cursor` is opaque.
  async list({ prefix = "", limit = 1000, cursor } = {}) {
    const max = Math.min(Math.max(1, Math.floor(Number(limit) || 1000)), 1000);
    const after = cursor ? Buffer.from(String(cursor), "base64url").toString("utf8") : "";
    const p = String(prefix);
    const rows = this.q.list.all(after, p, p, this.now(), max + 1);
    const page = rows.slice(0, max);
    const keys = page.map((r) => (r.expires_at == null ? { name: r.key } : { name: r.key, expiration: Math.floor(r.expires_at / 1000) }));
    const complete = rows.length <= max;
    return complete ? { keys, list_complete: true, cacheStatus: null }
      : { keys, list_complete: false, cursor: Buffer.from(page[page.length - 1].key, "utf8").toString("base64url"), cacheStatus: null };
  }

  sweep() {
    return Number(this.q.sweep.run(this.now()).changes);
  }

  close() {
    try { this.db.close(); } catch { /* already closed */ }
  }
}

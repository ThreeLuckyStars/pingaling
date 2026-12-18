// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// TrueType to WOFF2, with no dependency: Node's own Brotli.
// Every table keeps its bytes (WOFF2's "null transform": version 3 for glyf
// and loca, version 0 for the rest), so the font is exactly the .ttf once a
// browser has unpacked it; only the Brotli step makes it smaller. The glyf
// transform and a Latin subset would save more and are not done here.
//   import { ttfToWoff2, woff2ToTables } from "./woff2.mjs";
// woff2ToTables reads back what ttfToWoff2 wrote (the test's round trip).
import zlib from "node:zlib";

const u32 = (b, o) => b.readUInt32BE(o);
const u16 = (b, o) => b.readUInt16BE(o);
const tagOf = (n) => String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const round4 = (n) => (n + 3) & ~3;

// The tables of an sfnt (a .ttf), in its own directory order.
export function sfntTables(buf) {
  const flavor = u32(buf, 0);
  if (flavor !== 0x00010000 && flavor !== 0x74727565) throw new Error("not a TrueType font");
  const n = u16(buf, 4);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const r = 12 + 16 * i;
    const tag = tagOf(u32(buf, r)), offset = u32(buf, r + 8), length = u32(buf, r + 12);
    if (offset + length > buf.length) throw new Error(`table ${tag} runs past the end`);
    tables.push({ tag, data: buf.subarray(offset, offset + length) });
  }
  return { flavor, tables };
}

// UIntBase128: big-endian, 7 bits a byte, the high bit on all but the last.
function base128(n) {
  const out = [];
  do { out.unshift(n & 0x7f); n = Math.floor(n / 128); } while (n > 0);
  for (let i = 0; i < out.length - 1; i++) out[i] |= 0x80;
  if (out.length > 5) throw new Error("too long for UIntBase128");
  return out;
}
function readBase128(b, o) {
  let n = 0;
  for (let i = 0; i < 5; i++) {
    const c = b[o + i];
    if (i === 0 && c === 0x80) throw new Error("leading zero in UIntBase128");
    n = n * 128 + (c & 0x7f);
    if (!(c & 0x80)) return [n, o + i + 1];
  }
  throw new Error("UIntBase128 over 5 bytes");
}

export function ttfToWoff2(ttf) {
  const { flavor, tables } = sfntTables(Buffer.from(ttf));
  // Each entry names its tag outright (flag 63), so no known-tag table is needed.
  const dir = [];
  for (const t of tables) {
    const nullXform = t.tag === "glyf" || t.tag === "loca" ? 3 : 0;
    dir.push((nullXform << 6) | 0x3f);
    for (const c of t.tag) dir.push(c.charCodeAt(0));
    dir.push(...base128(t.data.length));
  }
  const stream = Buffer.concat(tables.map((t) => t.data));
  const packed = zlib.brotliCompressSync(stream, {
    params: {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT,
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: stream.length,
    },
  });
  const sfntSize = 12 + 16 * tables.length + tables.reduce((s, t) => s + round4(t.data.length), 0);
  const length = round4(48 + dir.length + packed.length);
  const out = Buffer.alloc(length);
  out.writeUInt32BE(0x774f4632, 0);          // 'wOF2'
  out.writeUInt32BE(flavor, 4);
  out.writeUInt32BE(length, 8);
  out.writeUInt16BE(tables.length, 12);
  out.writeUInt16BE(0, 14);
  out.writeUInt32BE(sfntSize, 16);
  out.writeUInt32BE(packed.length, 20);
  out.writeUInt16BE(1, 24);                  // majorVersion
  out.writeUInt16BE(0, 26);                  // minorVersion; no metadata, no private block
  Buffer.from(dir).copy(out, 48);
  packed.copy(out, 48 + dir.length);
  return out;
}

// The tables back out of a WOFF2 this file wrote (null transforms only).
export function woff2ToTables(woff) {
  const b = Buffer.from(woff);
  if (u32(b, 0) !== 0x774f4632) throw new Error("not WOFF2");
  if (u32(b, 8) !== b.length) throw new Error("length field is not the file's length");
  const n = u16(b, 12), packedLen = u32(b, 20);
  let o = 48;
  const dir = [];
  for (let i = 0; i < n; i++) {
    const flags = b[o++];
    let tag;
    if ((flags & 0x3f) === 0x3f) { tag = b.subarray(o, o + 4).toString("latin1"); o += 4; } else throw new Error("known-tag index not written by ttfToWoff2");
    const xf = flags >> 6;
    if ((tag === "glyf" || tag === "loca") ? xf !== 3 : xf !== 0) throw new Error(`${tag} is transformed`);
    let len;
    [len, o] = readBase128(b, o);
    dir.push({ tag, len });
  }
  const stream = zlib.brotliDecompressSync(b.subarray(o, o + packedLen));
  let at = 0;
  const tables = dir.map((d) => { const data = stream.subarray(at, at + d.len); at += d.len; return { tag: d.tag, data }; });
  if (at !== stream.length) throw new Error("stream length does not match the directory");
  return { flavor: u32(b, 4), sfntSize: u32(b, 16), tables };
}

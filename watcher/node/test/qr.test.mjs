// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The terminal QR: a correct code, drawn so it reads back.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { formatBits, qrMatrix, terminalQr } from "../qr.mjs";
import { unterminal } from "./util.mjs";

const bits = (m) => m.map((r) => r.map((d) => (d ? "1" : "0")).join(""));
const digest = (m) => crypto.createHash("sha256").update(bits(m).join("\n")).digest("hex");

// Known answers. Each matrix was checked when this encoder was written: equal
// module for module to the `qrcode` Python package's at the same version and
// mask, and decoded back to its text by ZXing.
const HELLO = ["111111100110001111111", "100000101100001000001", "101110100101101011101", "101110100011001011101",
  "101110101100101011101", "100000100000101000001", "111111101010101111111", "000000000011100000000", "101010100101000010010",
  "001011000010001000011", "010100101110100011111", "110010000000001000010", "011010110010101010000", "000000001111010100111",
  "111111100011011100111", "100000100011110110000", "101110101011011100011", "101110100100001100110", "101110101110100010101",
  "100000100100001010010", "111111101110101100011"];
const LINK = "https://www.threeluckystars.com/pingaling/pair#v=1&k=Q8m2abcdefGHIJKLmnopqrstUVWXyz0123456789-_A&c=Zz9_-abcdefGHIJKLmnopqrstUVWXyz0123456789AB&u=https%3A%2F%2F100.101.102.103%3A8443&u=https%3A%2F%2F%5Bfd7a%3A115c%3Aa1e0%3A%3Aab12%3A3456%5D%3A8443";

test("known answers: version, mask and every module", () => {
  const h = qrMatrix("hello");
  assert.equal(h.version, 1);
  assert.equal(h.mask, 0);
  assert.deepEqual(bits(h), HELLO);
  const l = qrMatrix(LINK);
  assert.deepEqual([l.version, l.mask], [11, 2]);
  assert.equal(digest(l), "570a69882ca5c101111c28a5fe5accc040edaea1d8f606afd90c1a9b86076477");
  const big = qrMatrix("z".repeat(1074));
  assert.deepEqual([big.version, big.mask], [27, 1]);
  assert.equal(digest(big), "38e69bf2d9d409d434e3ffcb1ad85f05a03116d7400fbdb6df8e59e6bf1793da");
});

test("structure: size, finders, timing, error correction M in the format bits", () => {
  for (const text of ["a", "z".repeat(100), LINK, "z".repeat(400)]) {
    const m = qrMatrix(text);
    const size = m.version * 4 + 17;
    assert.equal(m.length, size);
    for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
          assert.equal(m[y0 + dy][x0 + dx], ring !== 2, `finder at ${x0},${y0}`);
        }
      }
    }
    for (let i = 8; i < size - 8; i++) {
      assert.equal(m[6][i], i % 2 === 0);
      assert.equal(m[i][6], i % 2 === 0);
    }
    assert.equal(m[size - 8][8], true, "the dark module");
    let f = 0;
    for (let i = 0; i < 8; i++) if (m[8][size - 1 - i]) f |= 1 << i;
    for (let i = 8; i < 15; i++) if (m[size - 15 + i][8]) f |= 1 << i;
    assert.equal(f, formatBits(m.mask));
    assert.equal((f ^ 0x5412) >>> 13, 0, "level M");
  }
});

test("the smallest version that fits; a four-address pairing link still fits an 80-column terminal", () => {
  assert.equal(qrMatrix("z".repeat(14)).version, 1);
  assert.equal(qrMatrix("z".repeat(15)).version, 2);
  const four = `${LINK}&u=https%3A%2F%2F100.64.0.8%3A8443&u=https%3A%2F%2F%5Bfd7a%3A115c%3Aa1e0%3A%3A8%5D%3A8443`;
  const lines = terminalQr(qrMatrix(four), { color: false });
  assert.ok(lines[0].length + 2 <= 80, `${lines[0].length} columns`);
  assert.throws(() => qrMatrix("z".repeat(2400)), /too long/);
});

test("half blocks read back to the same modules, with a 2-module quiet zone, in color and plain", () => {
  const m = qrMatrix(LINK);
  for (const color of [true, false]) {
    const lines = terminalQr(m, { color });
    assert.equal(lines.length, Math.ceil((m.length + 4) / 2));
    if (color) assert.ok(lines.every((l) => l.startsWith("\x1b[30;107m") && l.endsWith("\x1b[0m")));
    else assert.ok(lines.every((l) => !l.includes("\x1b")));
    const rows = unterminal(lines, { plain: !color }).slice(0, m.length + 4);
    for (let y = 0; y < m.length + 4; y++) {
      for (let x = 0; x < m.length + 4; x++) {
        const inside = y >= 2 && x >= 2 && y < m.length + 2 && x < m.length + 2;
        assert.equal(rows[y][x], inside ? m[y - 2][x - 2] : false, `module ${x},${y} (${color ? "color" : "plain"})`);
      }
    }
  }
});

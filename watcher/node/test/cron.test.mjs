// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The 5-minute check on a fake clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CRON, isDue, startCron } from "../cron.mjs";

function fakeClock(start) {
  let now = start;
  const q = [];
  const settle = () => new Promise((r) => setImmediate(r));
  return {
    now: () => now,
    setTimer: (fn, ms) => { const t = { fn, at: now + ms }; q.push(t); return t; },
    clearTimer: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    // Runs every timer due by `to`, each at its own time.
    async advance(to) {
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const t = q[0];
        if (!t || t.at > to) break;
        q.shift();
        now = t.at;
        t.fn();
        await settle();
      }
      now = to;
      await settle();
    },
    // The computer sleeps: time passes, no timer runs until it wakes.
    async sleepUntil(to) {
      now = to;
      q.sort((a, b) => a.at - b.at);
      const t = q.shift();
      if (t) t.fn();
      await settle();
    },
    pending: () => q.length,
  };
}
const logger = () => {
  const lines = [];
  return { lines, log: (s) => lines.push(s), warn: (s) => lines.push(`warn ${s}`), error: (s) => lines.push(`error ${s}`) };
};
const at = (h, m, s = 0) => Date.UTC(2026, 9, 26, h, m, s);

test("the cron string and its minutes", () => {
  assert.equal(CRON, "3-59/5 * * * *");
  const due = Array.from({ length: 60 }, (_, m) => m).filter((m) => isDue(at(10, m)));
  assert.deepEqual(due, [3, 8, 13, 18, 23, 28, 33, 38, 43, 48, 53, 58]);
});

test("ticks at :03, :08 … on the minute, with scheduledTime that minute", async () => {
  const clock = fakeClock(at(9, 59, 30));
  const seen = [];
  const log = logger();
  const cron = startCron({ tick: async (t) => { seen.push({ t, now: clock.now() }); }, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log });
  await clock.advance(at(10, 20));
  assert.deepEqual(seen.map((s) => s.t), [at(10, 3), at(10, 8), at(10, 13), at(10, 18)]);
  assert.ok(seen.every((s) => s.now === s.t), "fired at second 0");
  assert.deepEqual(log.lines, []);
  await cron.stop();
  assert.equal(clock.pending(), 0);
});

test("a check still running makes the next one skip", async () => {
  const clock = fakeClock(at(10, 0, 10));
  const seen = [];
  let release;
  const log = logger();
  const cron = startCron({
    tick: (t) => { seen.push(t); return seen.length === 1 ? new Promise((r) => { release = r; }) : Promise.resolve(); },
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log,
  });
  await clock.advance(at(10, 9));
  assert.deepEqual(seen, [at(10, 3)]);
  assert.match(log.lines.join("\n"), /skipped the 10:08 UTC check: the last one is still running/);
  release();
  await clock.advance(at(10, 14));
  assert.deepEqual(seen, [at(10, 3), at(10, 13)]);
  await cron.stop();
});

test("a check missed while asleep isn't made up", async () => {
  const clock = fakeClock(at(10, 2, 50));
  const seen = [];
  const log = logger();
  const cron = startCron({ tick: async (t) => { seen.push(t); }, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log });
  await clock.sleepUntil(at(10, 6, 40));   // the 10:03 timer fires on waking
  assert.deepEqual(seen, []);
  assert.match(log.lines.join("\n"), /skipped the 10:03 UTC check: the computer was asleep/);
  await clock.advance(at(10, 9));
  assert.deepEqual(seen, [at(10, 8)]);
  await cron.stop();
});

test("stop waits for a check under way, up to its limit", async () => {
  const clock = fakeClock(at(10, 2, 59));
  let done = false;
  const cron = startCron({ tick: () => new Promise((r) => setTimeout(() => { done = true; r(); }, 150)), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log: logger() });
  await clock.advance(at(10, 3));
  assert.ok(cron.running);
  await cron.stop(5000);
  assert.equal(done, true);
  assert.equal(clock.pending(), 0, "no timer left after stop");

  const clock2 = fakeClock(at(10, 2, 59));
  const slow = startCron({ tick: () => new Promise(() => {}), now: clock2.now, setTimer: clock2.setTimer, clearTimer: clock2.clearTimer, log: logger() });
  await clock2.advance(at(10, 3));
  const t0 = Date.now();
  await slow.stop(100);
  assert.ok(Date.now() - t0 < 2000, "gives up at the limit");
});

test("a check that throws is logged and the next one still runs", async () => {
  const clock = fakeClock(at(10, 0));
  const seen = [];
  const log = logger();
  const cron = startCron({ tick: async (t) => { seen.push(t); if (seen.length === 1) throw new Error("boom"); }, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log });
  await clock.advance(at(10, 9));
  assert.deepEqual(seen, [at(10, 3), at(10, 8)]);
  assert.match(log.lines.join("\n"), /error check at 10:03 UTC failed: Error: boom/);
  await cron.stop();
});

test("a check that never finishes is let go after 9 minutes: one skip, then the next runs, and the log says so", async () => {
  const clock = fakeClock(at(10, 2, 50));
  const seen = [], done = [];
  const log = logger();
  const cron = startCron({
    tick: (t) => { seen.push(t); return seen.length === 1 ? new Promise(() => {}) : Promise.resolve(); },
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log, onDone: (t) => done.push(t),
  });
  await clock.advance(at(10, 9));
  assert.deepEqual(seen, [at(10, 3)]);
  assert.match(log.lines.join("\n"), /skipped the 10:08 UTC check: the last one is still running/);
  await clock.advance(at(10, 14));
  assert.match(log.lines.join("\n"), /the 10:03 UTC check hasn't finished after 9 minutes; the next ones run anyway/);
  assert.deepEqual(seen, [at(10, 3), at(10, 13)], "the 10:13 check ran");
  assert.deepEqual(done, [at(10, 13)], "only finished checks are noted (Docker's health check reads them)");
  await cron.stop(0);
});

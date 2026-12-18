// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Cloudflare's cron trigger "3-59/5 * * * *": a check at each
// UTC minute where minute % 5 == 3, at second 0, with scheduledTime set to
// that minute. It wakes at every minute boundary, so a clock that jumps
// moves it by a minute at most. A check still running when the next is due
// makes that next one skip; a minute missed while the computer slept isn't
// made up, as on Cloudflare. A check that never finishes (a hung fetch) is let
// go after `maxMs` (9 minutes: one skip, then the next runs), as Cloudflare
// ends a cron run that runs too long, and said in the log.
export const CRON = "3-59/5 * * * *";
const MIN = 60_000;
const LATE_MS = 30_000;

export const isDue = (minuteMs) => new Date(minuteMs).getUTCMinutes() % 5 === 3;
export const nextMinute = (now) => (Math.floor(now / MIN) + 1) * MIN;

// `tick(scheduledTime)` runs a check and resolves when it is done.
export const MAX_CHECK_MS = 9 * MIN;

export function startCron({ tick, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, log = console, maxMs = MAX_CHECK_MS, onDone = () => {} }) {
  let timer = null, running = null, stopped = false, last = 0;
  const arm = () => {
    if (stopped) return;
    const at = nextMinute(Math.max(now(), last));
    timer = setTimer(() => fire(at), Math.max(0, at - now()));
  };
  const fire = (at) => {
    timer = null;
    last = at;
    if (stopped) return;
    if (isDue(at)) {
      const when = new Date(at).toISOString().slice(11, 16);
      if (now() - at > LATE_MS) log.warn(`skipped the ${when} UTC check: the computer was asleep or busy`);
      else if (running) log.warn(`skipped the ${when} UTC check: the last one is still running`);
      else {
        let limit = null;
        const done = Promise.resolve().then(() => tick(at)).then(() => { onDone(at); },
          (err) => log.error(`check at ${when} UTC failed: ${err.stack || err.message || err}`));
        const gaveUp = new Promise((r) => { limit = setTimer(() => r("stuck"), maxMs); });
        running = Promise.race([done, gaveUp]).then((how) => {
          if (how === "stuck") log.error(`the ${when} UTC check hasn't finished after ${Math.round(maxMs / MIN)} minutes; the next ones run anyway`);
        }).finally(() => { clearTimer(limit); running = null; });
      }
    }
    arm();
  };
  arm();
  return {
    get running() { return running; },
    // Stops the timer, then waits up to `waitMs` for a check under way.
    async stop(waitMs = 20_000) {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
      if (running) {
        let t;
        await Promise.race([running, new Promise((r) => { t = setTimeout(r, waitMs); })]);
        clearTimeout(t);
      }
    },
  };
}

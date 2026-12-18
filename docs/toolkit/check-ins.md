# Check-ins

A check-in link is a dead man's switch for jobs that run on a schedule: backups, cron jobs, syncs. The job calls
its link each time it finishes. If the calls stop coming, pingaling tells you. A job can also call the link's
`/fail` address to say it ran and failed.

The code is `watcher/src/checkins.js`; the route is wired up in `watcher/src/index.js`.

## The link

Add one in pingaling under Settings › Check-ins. Give it a name (at most 40 characters) and say how often the job
runs: **Learn** (the default), **Hourly**, **Daily** or **Weekly**. A watcher holds up to 10 links.

```
https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123
https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123/fail
```

| Call | Means |
|---|---|
| `/c/<secret>` | The job ran and worked. |
| `/c/<secret>/fail` | The job ran and failed. |

- **Any of `GET`, `POST`, `HEAD` or `PUT`** works, and the answer is always an empty `204`. Nothing you send is read:
  not the body, the query or the headers. The watcher keeps only when the call came, never the caller's address.
- **A wrong link** (or any other method) gets `404` with `Not found.`
- **No start signal.** There is no `/start`: call the link when the job ends, not when it begins.
- **The secret** is the last part of the link: 24 letters and digits. pingaling shows the link when you add it; the
  watcher keeps only a digest of the secret and can never show it again. Anyone with the link can check in for your
  job, so keep it out of public repositories. Revoke it in the app if it leaks.
- **Watcher in Docker on your tailnet:** the link works only from your tailnet. A watcher with its own self-signed
  certificate needs curl's certificate pin; the examples pingaling shows under Add include it.
- **Check-ins are part of pingaling Pro.** The app offers them to Pro, and the relay pushes their alerts only to a
  device with a Pro ticket.

## When a job is late

**How often it runs** is what you picked (an hour, a day or a week), or what pingaling learns. Learning takes three
check-ins: after two gaps it uses the larger of the two, and after that the middle of the last three. It is never
less than an hour. Only regular gaps teach it: a late run, a flip between failed and working, or an extra run less
than half the usual gap after the one before (a test by hand) leaves it alone. While a link is still learning it
can't be late, but a `/fail` still alerts.

**The grace** is 10% of how often it runs, at least 15 minutes and at most 6 hours.

| How often | Grace |
|---|---|
| Hourly | 15 min |
| Daily | 2 h 24 min |
| Weekly | 6 h |

**Late** means no call (a check-in or a `/fail`) by the last call plus how often it runs plus the grace. The watcher
looks every 5 minutes, so the alert comes within 5 minutes of that. A backup that checks in daily at 3:30 AM is late
at 5:54 AM the next day if it hasn't called by then.

A job that runs more often than hourly still counts in hours: one that runs every 10 minutes is late after about
1 hour 15 minutes of silence.

## Alerts

| Alert | Example | When |
|---|---|---|
| Check-in late | **Check-in late · NAS backup ⏰**<br>NAS backup hasn't checked in since 3:30 AM. It usually checks in every day. | Once per silence. |
| Check-in failed | **Check-in failed · NAS backup ⚠️**<br>NAS backup reported a failure at 3:31 AM. | When a `/fail` arrives. |
| Check-in back | **Check-in back · NAS backup ✅**<br>Checked in at 6:12 AM, 18 min late.<br>or: Ran OK at 3:30 AM after a failure. | Once, quietly, when it works again. |

They go out like any pingaling alert: the Check-ins row's switch in your alert settings applies. A link that is late
or failed is also named in the morning All clear, when that row is on.

## Limits

| Limit | How much |
|---|---|
| Links | 10 per watcher |
| Shortest usual gap | 1 hour |
| Stored calls | The watcher stores a call only when it matters: the first one, a failure, the run after a failure or after being late, the calls that teach it how often the job runs, and otherwise once the last stored call is half a grace old. At most 2 routine and 2 changes an hour per link. |

Every call still answers `204`, so a job that calls too often costs nothing and breaks nothing; the extra calls just
aren't kept.

## Examples

In each, swap in your own link. `-fsS` makes curl quiet but still print errors, and `-m 10` gives up after 10
seconds, so a slow network never holds the job up.

### A crontab line

Check in only when the backup worked:

```
30 3 * * * /usr/local/bin/backup.sh && curl -fsS -m 10 https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123 > /dev/null
```

### The end of a script

Say which way it went:

```sh
#!/bin/sh
LINK=https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123

if rsync -a --delete /srv/photos/ nas-garage:/backup/photos/; then
  curl -fsS -m 10 "$LINK" > /dev/null
else
  curl -fsS -m 10 "$LINK/fail" > /dev/null
  exit 1
fi
```

### A systemd service

`ExecStartPost=` runs only after `ExecStart=` succeeds. `ExecStopPost=` runs either way, and systemd sets
`$SERVICE_RESULT` for it, so the failure call goes there (`$$` is how a unit file passes a `$` to the shell):

```ini
[Unit]
Description=Nightly backup

[Service]
Type=oneshot
ExecStart=/usr/local/bin/backup.sh
ExecStartPost=/usr/bin/curl -fsS -m 10 https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123
ExecStopPost=/bin/sh -c '[ "$$SERVICE_RESULT" = success ] || /usr/bin/curl -fsS -m 10 https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123/fail'
```

Start it from a timer (`OnCalendar=*-*-* 03:30:00`) as usual.

### A Docker health check

A container that checks in every hour while it runs (the image needs curl):

```dockerfile
HEALTHCHECK --interval=1h CMD curl -fsS -m 10 https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123 > /dev/null
```

### A backup script that reports a failure as an alert

A `/fail` says only that the job failed. To send the reason too, add an [incoming alert](incoming-alerts.md) on
failure and keep the check-in for "it ran":

```sh
LINK=https://pingaling.example.workers.dev/c/EXAMPLEexampleEXAMPLE123
INBOX=https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE456

if out=$(/usr/local/bin/backup.sh 2>&1); then
  curl -fsS -m 10 "$LINK" > /dev/null
else
  curl -fsS -m 10 "$LINK/fail" > /dev/null
  printf '%s\n' "$out" | tail -n 4 |
    curl -fsS -m 10 -H 'Content-Type: text/plain' -H 'Title: Backup failed' --data-binary @- "$INBOX" > /dev/null
fi
```

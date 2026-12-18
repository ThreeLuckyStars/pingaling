# Alerts

Every alert the watcher can send: 48 rows, ids `a1` to `a70`. Ids that are missing (a13, a42 to a44, a47 to a49,
a54 to a59, a61 to a69) are not used by this watcher.

The source of truth is the code. The table of rows is `PUBLIC_ALERTS` in `watcher/src/alerts.js` (names, defaults,
what each row needs, `ROW_KNOWS`, `rowApplies`). The rules that fire each one live in `watcher/src/index.js` and the
module named next to each area below. House words (tick, spell, helper, ticket) are defined in
[GLOSSARY.md](GLOSSARY.md).

## How to read this

- **Name** is the row's name as the app and the cockpit page show it. `{name}` is the server's name (for a
  Tailscale or NetBird network, the network's), `{host}` is the server's host name, `name` is a device, site or link.
  The app adds an emoji to the end of every title; it is left out here.
- **Default** is whether the row is on before anyone touches it. A row that is off sends nothing, but what happened
  still goes into the app's "While you were away" history.
- **Back** is what the alert says, if anything, when the problem ends. "Once" means once per **spell**: it is not
  repeated while the problem lasts.
- **Needs** is where the row exists at all (`rowApplies` in alerts.js). A row whose needs aren't met is not listed in
  the app and never fires. "Helper" means the **server helper** is installed and reporting.
- **App** is the capability word the device's app must know before the watcher shows it the row or sends it the
  alert (`ROW_KNOWS`). Blank means any app version. See [App versions](#app-versions) at the end.

**Plan.** Every alert in this file is part of **pingaling Pro**. The watcher sends an alert to a device only while
that device holds a paid **ticket**, and the relay refuses one without it (`relaySender` in `watcher/src/appchan.js`,
`ticketRule` in `relay/src/ticket.js`). The one push that is free is the **First ping**, on a 10-minute free ticket.
A row's Send test needs the paid ticket too.

**Levels.** Three rows are Time Sensitive, so they come through Focus: Server down (a1), Exit node offline (a9) and
Exit has no internet (a60). The rest are active or passive notifications.

## Server

Checks every 5 minutes from the watcher: headscale's `/health` and `/derp/probe`, a NetBird server's
`/api/instance`, or, on a plain WireGuard server, whether the helper's report is fresh and says the interface is up.
Code: `runUptime` and `probeAll` in `watcher/src/index.js`; a31 in `watcher/src/serverwatch.js`.

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a1 | Server down · {name} | The core checks fail 2 ticks in a row (about 10 minutes). On WireGuard: the helper has been silent about 15 minutes, or says WireGuard is down. Starts the outage Live Activity. | a3 | On | headscale, your own NetBird server, or WireGuard with the helper | |
| a2 | Still down · {name} | A reminder while the server stays down, with how long. Every 30 minutes by default (15 min, 30 min, 1 hour or 2 hours). "I'm on it" from any device stops the reminders for everyone. | a3 | On | As a1 | |
| a3 | Back online · {name} | Once, when the server answers again, with how long it was down. Passive. | | On | As a1 | |
| a4 | Admin down · {name} | The admin page fails 2 checks in a row. Judged only while the core checks pass. Held while a34 covers Headplane. | "Admin back", once | On | headscale whose admin page answered at setup | |
| a7 | Certificate expiring · {host} | 14 days before the server's TLS certificate expires. The app reads the date when it opens and posts it to the watcher. Once per certificate. | | On | headscale | |
| a31 | DNS changed · {host} | Once a day the watcher looks up the server's own name over DNS-over-HTTPS. Fires when it points to an address not seen in the last 30 days. The first lookup only learns. Not when the new address is one of the network's own device addresses. | | Off | headscale or your own NetBird server, with a host name (not an IP address) | app136 |

## The server's own health

All from the **helper's report**, which arrives every minute. Code: `checkTrouble`, `checkDiskFill` and
`checkHeadplane` in `watcher/src/index.js`, `watcher/src/vitals.js`, `watcher/src/docker.js`,
`watcher/src/serverwatch.js`, `watcher/src/servertools.js`, `watcher/src/hstools.js`, `watcher/src/calls.js`,
`watcher/src/control.js`.

"Box" in the Needs column means a **plain helper** on one of your own always-on machines on a Tailscale or NetBird
network.

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a19 | Server trouble · {name} | The disk reaches 85% (it clears under 80%), a disk fails its SMART check, a systemd service fails, the kernel stops a program for memory (at most once a day), or the nightly backup fails. Once per kind of trouble; a new kind says it again. Held while the server is down. | "Server healthy", once | On | Helper: headscale, WireGuard, or a box | vitals (SMART and memory alone: app134) |
| a33 | Disk filling · {name} | Daily disk readings (7 or more) rise steadily and the disk will be full in 14 days or less. Again only if the days left halve. | None; ends quietly past 21 days | On | Helper: headscale, WireGuard, or a box | diskcast |
| a20 | Container stopped · name | A Docker or Podman container stops on its own (non-zero exit, out of memory, dead), fails its health check, or restarts 3 times in 15 minutes. Once per container per trouble. Containers stopped on purpose, or switched off in the list, never count. The helper reads containers only while this row is on. | "Running again", once, after 2 good ticks | Off | Helper: headscale, WireGuard, or a box | docker |
| a29 | SSH sign-in · {name} | Someone signs in over SSH from outside the network as a user, or from an address, not seen in 30 days. Says who, from where, key or password. At most one push an hour; held ones are summed into the next. | | Off | Helper: headscale, WireGuard, or a box | app136 |
| a30 | Restarted on its own · {name} | The server's boot id changes when no Upkeep reboot or **Stay quiet** window explains it. Once per boot. | | Off | Helper: headscale, WireGuard, or a box | app136 |
| a32 | Too hot · {name} | 80 °C (176 °F) or more on 2 readings in a row, or a Raspberry Pi reports throttling or under-voltage. | "Back to normal", once, under 75 °C and not throttled | Off | Helper: headscale, WireGuard, or a box | app136 |
| a40 | Runaway CPU · {name} | The CPU stays 90% busy or more for 15 minutes. Names the busiest program. At most once every 6 hours. | | Off | Helper: headscale, WireGuard, or a box | cpu138 |
| a53 | Certificate renewal failing · {name} | Caddy keeps failing to renew a certificate (the helper reads Caddy's log), with why: DNS, a rate limit, a port it can't be reached on, CAA, or other. Said once the failures have lasted 2 hours. | None; ends quietly after 2 hours without a failure | On | Helper: headscale or a box (not WireGuard) | calls138 |
| a34 | Headplane down · {name} | The helper sees Headplane's container or service stopped, restarting, unhealthy or gone on 2 ticks in a row, or its page fails from outside while the helper knows it runs. Held while the server checks fail. | "Headplane back", once | Off | headscale with the helper, Headplane installed | tools137 |
| a35 | Access rules changed · {name} | The digest of headscale's ACL policy changes, or headscale rejects the policy. The first reading only learns. Not for a Roll back started from pingaling. While on, a12 leaves out its "ACL policy edited" line. | | Off | headscale with the helper | rules137 |
| a45 | MagicDNS boot trap · {name} | The server resolves names through the tailnet's own MagicDNS, which can stop headscale from starting after a reboot. Once, and again if it comes back. Upkeep shows the fix. | | Off | headscale with the helper | hs138 |
| a46 | Sign-in down · {name} | The OpenID provider headscale signs people in with doesn't answer for 10 minutes. Nobody can add a device until it's back. | "Sign-in back", once | Off | headscale with OpenID, with the helper | hs138 |
| a52 | Server's relay · {name} | The server's own **DERP** relay doesn't answer from the internet, or headscale still hands devices an old address for it after a move. | Once when fixed | On | headscale with the helper, running its own relay | calls138 |
| a70 | Peer relay · {name} | Tailscale's peer relay on the helper's machine starts carrying a new pair of devices (again only after 30 minutes off it), or the relay has been off 10 minutes after being seen on. The first reading only learns. | "Peer relay back", once | Off | Helper on a machine running a Tailscale peer relay (not WireGuard) | ctl138 |

## Devices and exits

Device lists come from the network's API (headscale, Tailscale, NetBird) merged with the helper's report. Code:
`checkPickedNodes`, `checkHome`, `checkNewNodes`, `checkExitPending`, `checkNetDown` in `watcher/src/index.js`,
`watcher/src/exits.js`, `watcher/src/exitip.js`, `watcher/src/gadgets.js`.

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a9 | Exit node offline · name | A watched exit node has been off 10 minutes, or online but not carrying internet for 10 minutes. Watches every exit node until you save a list (up to 16). Names who rides it and a standby exit to switch to. A third drop within 2 hours says "Keeps dropping" once instead and holds the device until it is steady. On WireGuard it is "Peer went quiet": a picked peer has made no handshake for about 15 minutes. Folded into a27 while that place's Internet down is open. | Once, after 5 minutes online ("Steady again" after a flapping hold) | On | Any network with devices | |
| a22 | Device offline · name | A picked device has been off for the chosen delay: 10 minutes by default (5, 10 or 30 minutes, or 1 hour). Watches nothing until you pick devices (up to 32). Flapping rule as a9. Held while the server is down. | Once, after 5 minutes online | On | headscale, Tailscale or NetBird (not WireGuard) | devwatch |
| a39 | Gadget offline · name | A home-network gadget you watch (a printer, a camera, a plug: not on the tailnet) misses 2 of the helper's pings in a row. Held while the server is down or the helper is quiet. | Once, after answering 5 minutes | On | A helper that lists the network's gadgets | gadgets |
| a60 | Exit has no internet · name | An exit node running on the server stays online, but the helper's reads through it (every 15 minutes) fail twice. Names riders and a standby. Once per spell. | "Exit has internet again", once | On | headscale with the helper, an exit node on the server | exits138 |
| a41 | Exit IP changed · name | An exit node starts going out to the internet from a new address. Learned from app requests made through that exit, or from the helper's reads of an exit on the server; stored only as a salted digest. The first address only learns. Held during a quiet window. | | On | headscale with the helper, or Tailscale | exitip138 |
| a27 | Internet down · place | Every online device at one **place** (2 or more devices sharing one public address) drops within a few minutes of each other and stays off 5 minutes while the server still answers. Folds that place's a9 and a22 into one push. | "Internet back", once, when one returns | On | headscale with the helper, or Tailscale | app134 |
| a28 | New address · place | A place's devices move to one new public address together. A lone exit node counts. The server's own node moving says "Server's address changed". | | Off | headscale with the helper, or Tailscale | app134 |
| a10 | New device · name | A device joins for the first time (ephemeral devices skipped), with where it joined from and its user when there is more than one person. The first list only learns. On WireGuard: a new peer. | | On | Any network with devices | |
| a14 | Exit node waiting · name | A device offers to be an exit node and isn't approved yet. Once per offer. The notification has an Approve button. | | On | headscale | |
| a25 | Shared network down · name | Every device sharing an approved subnet route has been off 10 minutes. Held while the server is down. | "Shared network back", once | On | headscale | app134 |

## Network quality

Only where the helper pings the devices from the server, which it does when the server is itself a device on its
own tailnet. Code: `checkRelayed`, `checkLoss`, `checkFlaky`, `sayConnTrouble` in `watcher/src/index.js`,
`watcher/src/exitslow.js`, `watcher/src/calls.js`.

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a23 | Relay only (15 min) | A device reaches the server only through a relay, not directly, on 3 checks in a row (about 15 minutes). The alert's title is "On a relay · name". Once per stretch. | None; ends after 3 direct readings | Off | headscale with the helper pinging | relaywatch |
| a26 | Packet loss (15 min) | The helper's pings to a device lose 40% or more (not 100%) on every reading for 15 minutes. Title "Packet loss · name". Once per stretch. | None; ends after 3 good readings | Off | headscale with the helper pinging | app134 |
| a37 | Exit node slow · name | An exit node's round trip is at least twice its own usual (the median of its last 12 readings, judged after 6) and at least 40 ms over it, for 10 minutes. Names a standby. Once per spell. | None; ends after 3 good readings | Off | headscale with the helper pinging | exitslow |
| a24 | Flaky device · name | A watched exit node or device drops and returns 4 or more times in an hour. Server-wide reconnect bursts are ignored. At most once in 6 hours per device. | | On | headscale, Tailscale or NetBird | app134 |
| a50 | Home relay flapping · name | A device switches its home DERP region 6 or more times in a day. Once until it settles, not again within 24 hours. | | Off | headscale with the helper | calls138 |
| a51 | Exit path slow · name | A device whose exit node is the server reaches it only through a relay, or at 150 ms or slower, on 2 checks in a row (about 10 minutes). Held if a23, a26 or a37 just spoke for it. Once per spell. | None; ends after 3 good readings | Off | headscale with the helper pinging | calls138 |

**Connection trouble.** When two or more of a23, a26 and a37 fire for the same device in one tick, they go out as one
push, "Connection trouble · name". One device gets at most one push from these three in 6 hours.

## Sites, check-ins and incoming

Code: `checkSites`, `checkBeats`, `sendInbox` in `watcher/src/index.js`, `watcher/src/sites.js`,
`watcher/src/checkins.js`, `watcher/src/inbox.js`. The formats for check-ins and incoming links are in
[toolkit/check-ins.md](toolkit/check-ins.md) and [toolkit/incoming-alerts.md](toolkit/incoming-alerts.md).

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a16 | Site or server down · name | A watched site misses 2 checks (about 10 minutes; each site can pick 5, 10, 15 or 30 minutes). A "Page must say" text that is missing counts as a miss. | "Back · name", once | On | A site added (up to 20) | sites |
| a17 | Site or server slow · name | A site takes over 3 seconds to answer (each site can pick 1, 2, 3, 5 or 10 s) for 15 minutes: one check longer than down. Passive. | "Quick again", once | Off | A site added | sites |
| a18 | Site expiring · name | A site's TLS certificate has 14, 7 or 1 days left, or its domain (read over RDAP) 30, 14, 7 or 1. Once at each step. | | On | A site added; not on a sites-only watcher | expiry |
| a36 | Site DNS changed · name | Once a day the watcher looks up each site whose Site DNS changed switch is on. Fires when it points to an address not seen in 30 days. Not for sites behind a CDN. Said during Stay quiet too. | | On, but each site's switch starts off | A site with its switch on | sites2 |
| a15 | Check-ins · name | A **check-in** link is late (last check-in, plus its usual gap, plus a grace of 10% of the gap, at least 15 minutes and at most 6 hours), or a check-in reports failure ("Check-in failed"). The usual gap is set by hand or learned from past gaps (at least 1 hour). | "Check-in back", once | On | A check-in link (up to 10) | checkins |
| a21 | Incoming · name | A tool you connect posts to its **incoming link**. Title and message cleaned and shortened. The same message within 10 minutes goes once. Caps: 10 an hour per link, 20 an hour and 50 a day per watcher. Good-news posts ("up", "resolved") go out quietly. Never forwarded to Ping the crew. | | On | An incoming link (up to 10) | inbox |

## Upkeep and reports

Code: `runDaily`, `dailyPublic`, `checkExpiries`, `checkAccessPublic`, `monthlyRecap`, `weeklyRecap` in
`watcher/src/index.js`. The daily run rides the first tick after the a6 time.

| ID | Name | Fires when | Back | Default | Needs | App |
|----|------|-----------|------|---------|-------|-----|
| a5 | Update available · headscale | A new release is out, once per version: headscale on a headscale server, and Caddy, Headplane, Tailscale, nginx, Traefik, Docker or the NetBird server where the helper reports them. Also a newer server helper (unless it updates itself), Tailscale device updates, and NetBird peers behind. A release that fixes a security problem says "Security fix". On Tailscale and NetBird the title is "Update available · name". Passive. | | On | Any network (on WireGuard: the server helper only) | nginx and Traefik: srvchecks; NetBird server: app135 |
| a8 | Key expiring · name | 14 days before a device's key (NetBird: its login) expires, or the headscale API key pingaling reads with. Also "Domain expiring" for the headscale server's own domain (over RDAP). Once per expiry date. | | On | headscale, Tailscale or NetBird | |
| a12 | Keys or access changed · {name} | Read hourly: a new API key, a reusable pre-auth key or one that lasts a week or more (not pingaling's own), a new user, or an edited ACL policy. The first read only learns. | | On | headscale | |
| a6 | All clear · {name} | Every morning at 6:03 AM local by default (7:03, 7:33 or 9:03 AM): "All clear", or "Daily check" with the problems still open. Skipped during Stay quiet. | | Off | Any | |
| a38 | Weekly recap · {name} | Mondays: last week in a few lines (uptime and outages, new devices, the updates, backups and reboots the helper saw). Passive. | | Off | Any | weekly |
| a11 | Monthly recap · {name} | On the 1st: last month in a few lines. Passive. | | On | Any | |

## Quiet times

- **Stay quiet (maintenance mode)**, `watcher/src/maint.js`: checks keep running and history stays accurate, but
  outage alerts stop (Server down, Still down, Back online, Admin down, Exit node offline, the site rows, check-ins,
  the daily a6 and the outage card). Other rows keep coming (New device, Keys or access changed, Update available,
  Key and certificate expiring). A window ends by itself.
- **Quiet hours**, `watcher/src/quiethours.js`: scheduled Stay quiet windows (days, plus a from and to time in your
  time zone, which may cross midnight).
- **I'm on it**: from Server down or Still down, one device takes the outage and the Still down reminders stop for
  everyone (`POST /api/v1/outage/take`, app version 1.3.6 or later, pingaling Pro).

## Delivery limits

From `watcher/src/appchan.js`: up to 8 devices per watcher; 6 alerts per device per tick, the rest held in an
outbox (at most 50) and sent on the next ticks; each alert **sealed** to its device before it leaves. Ping the crew
(`watcher/src/hooks.js`) posts the same alerts to up to 3 outside destinations, 6 posts a tick.

## Events that are not rows

These reach the app but have no row to switch:

- **First ping**: the free test push (`POST /api/v1/push/test` with kind `first`).
- **Send test** results (titles end in "· test").
- **wants One-tap**: another device asks to be trusted for One-tap (`onetap.ask`).
- **On it**: someone took the outage (`server.taken`).

## App versions

The watcher learns what each device's app can show in two ways (`watcher/src/appapi.js`):

- From the app's version in its user agent (`VERSION_WORDS`). These words mean a minimum app version:

  | Word | Minimum app |
  |------|-------------|
  | app135 | 1.3.5 |
  | app136, diskcast | 1.3.6 |
  | tools137, rules137, sites2, exitslow, weekly, gadgets | 1.3.7 |
  | cpu138, exitip138, calls138, hs138, ctl138, exits138 | 1.3.8 |

- From words the app names in its `Pingaling-Knows` header: checkins, sites, expiry, vitals, docker, inbox,
  devwatch, relaywatch, app134, srvchecks and onetap. I couldn't verify from the watcher's code which app version first sent each of
  these.

The cockpit web page gets every row, whatever the app knows.

# Glossary

The words the code and the docs use, in alphabetical order. Each entry names the file where the idea lives. Paths
are relative to the repository root. For the alerts themselves, see [ALERTS.md](ALERTS.md); for how the parts fit,
[ARCHITECTURE.md](../ARCHITECTURE.md).

**Admin page.** The headscale server's web admin page (found at setup: `/admin`, `/web` or `/headplane`), checked
every tick apart from the core checks. Its failure is a4, Admin down, judged only while the core checks pass. `watcher/src/index.js`

**Alert row** (or **row**). One switchable alert, `a1` to `a70`, with its name, default, level and what it needs.
The table is `PUBLIC_ALERTS`. `watcher/src/alerts.js`

**App API.** The JSON API the app talks to, under `/api/v1/`, on the same Worker as everything else. Calls carry the
**watcher key** as `Authorization: Bearer`, or the **session** cookie on routes the cockpit page also uses.
`watcher/src/appapi.js`

**App capability** (or **knows word**). A short word that says the device's app can show something newer, such as
`devwatch` or `calls138`. The watcher reads it from the app's `Pingaling-Knows` header or from its version
(`VERSION_WORDS`), keeps it on the device's record, and never sends a row or an alert the app can't show.
`watcher/src/appapi.js`, `watcher/src/appchan.js`

**Back.** The alert that says a problem ended: Back online, Admin back, Internet back, Running again. Each is said
once per **spell**, and only when the down alert was said. `watcher/src/alerts.js`

**Box.** The machine the **server helper** runs on, and the watcher's stored copy of its report (KV `boxnodes`). On a
Tailscale or NetBird network it is one of your own always-on machines (an exit node, a NAS, a Pi), and the server
rows and One-taps are named for it. `watcher/src/config.js`

**Check-in.** A secret link (`/c/<secret>`) that a backup, cron job or script calls each time it runs. The watcher
learns how often it runs and alerts (a15) when it goes quiet longer than usual or reports a failure. Format:
[toolkit/check-ins.md](toolkit/check-ins.md). `watcher/src/checkins.js`

**Cockpit.** The server-rendered status page: one status card and panels for checks, devices, uptime and more. The
watcher serves it after sign-in, and it reads the same API as the app. `watcher/src/ui.js`

**Connection trouble.** One push for a device when two or more of Relay only (a23), Packet loss (a26) and Exit node
slow (a37) fire for it in the same tick. `watcher/src/alerts.js`, `watcher/src/index.js`

**Contract.** The version of the app-to-watcher API (`CONTRACT`, now 1). A release manifest names the oldest app that
speaks it. `watcher/src/version.js`, `watcher/scripts/build.mjs`

**Core checks.** The checks that decide Server down: headscale's `/health` and `/derp/probe`, a NetBird server's
`/api/instance`, or a WireGuard server's fresh helper report. `watcher/src/index.js`

**Daily run.** The once-a-day work (release scan, expiries, DNS lookups, recaps, the a6 All clear). It rides the first
tick after the a6 time in the watcher's time zone. `watcher/src/index.js`

**Demo watcher.** A watcher set to the `demo` network kind. It makes no network calls: the server `homelab` at
`hs.example.net`, its devices, checks and history are all made up, and its outages are started by hand from the app.
`watcher/src/sources/demo.js`

**DERP.** Tailscale's relay servers, which carry traffic when two devices can't connect directly. headscale serves its
own; the watcher checks it with `/derp/probe`, and a23, a50, a51 and a52 watch how devices use relays. Not to be
confused with the push **relay**. `watcher/src/calls.js`

**Edition.** Which build of the watcher this is: `public` (this repository, `src/main.js`) or `personal` (a private
build with **extras**). Read from `env.EDITION`. `watcher/src/config.js`

**Endpoint digest.** A device's public address is never stored as is: the helper and the watcher keep a salted
SHA-256 digest of it (16 hex characters), with a salt (`epSalt`) the watcher hands the helper at enrollment.
**Places** and a41 work from these digests. `watcher/src/sources/merge.js`

**Exit node.** A device that other devices can send all their internet traffic through. The watcher watches them
(a9), checks their internet (a60), speed (a37) and address (a41), and names a **standby**. `watcher/src/exits.js`

**Extras seam.** The one place a private build plugs in optional add-ons (`EXTRA_NAMES`: other push channels, email
and more). In this repository every slot is empty and the public entry never fills one, so no extra's code is in the
public bundle. `watcher/src/extras.js`, `watcher/src/main.js`

**First ping.** The one free push: a test (`POST /api/v1/push/test` with kind `first`) on a 10-minute free
**ticket**. Every other alert needs pingaling Pro. `watcher/src/appchan.js`, `relay/src/ticket.js`

**Gadget.** A device on the server's home network that isn't on the tailnet (a printer, a camera, a smart plug). The
helper pings the ones you watch; a39 says when one stops answering. `watcher/src/gadgets.js`

**Helper code.** The one-time code in the helper's install command (`/helper/<code>`), made by
`POST /api/v1/helper/code` and good for 24 hours. Enrolling burns it. `watcher/src/helper.js`, `watcher/src/appapi.js`

**Helper token.** The secret the helper gets when it enrolls and sends with every report. The watcher keeps only its
SHA-256. `watcher/src/helper.js`

**I'm on it.** From Server down or Still down, one device takes the outage, and the Still down reminders stop for
everyone. pingaling Pro. `POST /api/v1/outage/take` in `watcher/src/appapi.js`

**Incoming link.** A secret link (`/in/<secret>`) another tool posts its alerts to (Uptime Kuma, Home Assistant,
Proxmox, a script). The watcher cleans the title and message and sends them as a21. Format:
[toolkit/incoming-alerts.md](toolkit/incoming-alerts.md). `watcher/src/inbox.js`

**isPublic.** `isPublic(env)` is true unless a private build turns on its `classic` extra. Public-only behavior (the
app channel, Ping the crew, "While you were away") hangs off it. `watcher/src/alerts.js`

**Join code.** A one-time token one phone shows so another phone can pair with one scan. It lasts 10 minutes, pairs
one device, and is never the watcher key; the watcher keeps only its hash. `watcher/src/join.js`

**Kind** (network kind). What the watcher watches: `headscale`, `tailscale`, `netbird`, `wireguard`, `sites` (sites
and servers only) or `demo`. It decides the **source**, the checks and which alert rows exist. `watcher/src/config.js`

**KV.** Cloudflare Workers KV, the watcher's only storage, bound as `STATE`. On Docker the same calls go to one SQLite
file. `watcher/node/kv.mjs`

**Maintenance mode.** See **Stay quiet**.

**Merge.** How the device list is built: the network API's list, with the helper's fresher details laid over it while
both are recent. The API wins on names, online state and keys; the helper adds addresses, pings and versions.
`watcher/src/sources/merge.js`

**Mothership.** The cockpit's name for the node that is the server itself (it runs headscale). It wears the server's
state and carries a "mothership" badge in the device list. `watcher/src/ui.js`

**One-tap.** A server job started from the app's Upkeep. Install and Roll back (headscale updates) run on the watcher
key; **Smart One-taps** (Update Tailscale, security updates, reboot, and more) run only on a **signed ask**. One job at
a time. `watcher/src/onetap.js`, `watcher/src/actions.js`

**Outage card.** The Live Activity the app shows during an outage. The watcher starts, updates and ends it through
the relay. `watcher/src/appchan.js`

**Outbox.** Alerts held for later: past 6 alerts per device in one tick, or while the relay doesn't answer. Sent on
the next ticks, at most 50 kept. `watcher/src/appchan.js`

**Pairing link.** The link (shown as a QR) that pairs the app with a watcher. It carries the watcher's address, its
certificate pin where it has its own certificate, and either the **watcher key** or a **join code**.
`watcher/node/pair.mjs`, `watcher/src/join.js`

**Personal edition.** A private build of the same watcher with its own entry file and **extras** filled in. It ships
nothing here. `watcher/src/extras.js`

**Ping the crew.** Sends the same alerts to Slack, Discord, Telegram, ntfy, Pushover, Gotify, Home Assistant or any
webhook: up to 3 destinations, posted straight from your watcher. Their secrets are sealed in KV. pingaling Pro.
Format: [toolkit/ping-the-crew.md](toolkit/ping-the-crew.md). `watcher/src/hooks.js`

**Pingaling-Knows.** The request header in which the app lists its **app capability** words.
`watcher/src/appapi.js`

**pingaling Pro.** The paid part of the app. On the watcher's side it means a device's paid **ticket**: without one,
no alert is sent to it. `watcher/src/appchan.js`

**Place.** A public internet address shared by two or more devices seen together for an hour (a home, an office).
Internet down (a27) and New address (a28) are about places. `watcher/src/index.js`

**Plain helper.** The server helper installed on a machine of a Tailscale or NetBird network, where there's no
headscale. It reports that machine's own health, not devices. `helper/pingaling-helper`, `watcher/src/config.js`

**Quiet hours.** Scheduled **Stay quiet** windows: days, and a from and to time in your time zone.
`watcher/src/quiethours.js`

**recent.** The KV document the tick writes every time, which carries short-lived memos (device logs, readings,
spells) so they cost no writes of their own. `watcher/src/index.js`, `watcher/src/devlog.js`

**Relay** (push relay). The stateless Worker that takes sealed alerts from watchers and forwards them to Apple's push
service. It keeps nothing. `relay/src/index.js`. Not the same as a **DERP** relay.

**Release key.** The Ed25519 key that signs official releases: the watcher's manifest and the helper script. Its
public half is in `watcher/release-config.json` and in the helper; the private half never enters the repository.
`watcher/scripts/signature.mjs`

**ROW_KNOWS.** The map from an alert row to the **app capability** word it needs. `watcher/src/alerts.js`

**Said.** The code's word for an alert that went out. A problem that was said gets its **back**; one that wasn't
ends quietly. `watcher/src/index.js`

**Sealed.** Two uses. An alert is sealed end to end with its device's own 32-byte key (AES-256-GCM) before it leaves
the watcher, so the relay and Apple see only ciphertext (`watcher/src/seal.js`). Stored secrets, such as a network's
API key, are sealed at rest in KV with the watcher's `KEY_ENC_SECRET` (`watcher/src/auth.js`).

**Server helper** (or **helper**). A bash script on your server that reports to your watcher every minute (health,
devices, versions) and runs One-tap jobs. `helper/pingaling-helper`; report format in
[toolkit/helper-report.md](toolkit/helper-report.md).

**Session.** A signed sign-in cookie (`pl_session`, 30 days) for the cockpit page. `watcher/src/auth.js`

**Signed ask.** A Smart One-tap request, signed on the phone by a P-256 key in its Secure Enclave after Face ID or the
passcode. The helper checks the signature against the keys it trusts and refuses one that is stale, reused or from
an unknown key. The watcher only passes it along. `watcher/src/actions.js`, `helper/pingaling-helper`

**Source.** Where the device list comes from: headscale's API, Tailscale's API, NetBird's API, the helper alone, or
the demo. `watcher/src/sources/`

**Spell.** One stretch of a problem, from when it starts to when it ends. Most alerts are said once per spell.
`watcher/src/alerts.js`

**Standby.** The best other exit node to switch to, named in a9, a37 and a60. `watcher/src/exits.js`

**Stay quiet** (maintenance mode). A window when checks keep running but outage alerts stop. It ends by itself.
`watcher/src/maint.js`

**Tick.** One run of the checks, every 5 minutes (cron `3-59/5 * * * *`). `runUptime` in `watcher/src/index.js`

**Ticket.** A relay-signed pass a device holds: kind `a` (paid, 60 days) or `f` (the free first ping, 10 minutes).
The watcher reads it but can't forge it; the relay checks it on every send. `relay/src/ticket.js`

**Trust ask.** How a new device joins One-tap: it leaves its public key on the watcher, and a device the helper
already trusts approves it with a signed `trust` ask after both screens show the same code. `watcher/src/actions.js`

**Upkeep.** The app's sheet for keeping the server healthy: software and its updates, server rows, expiring keys
and certificates, and the One-taps. The watcher builds its rows and runs its jobs (`/api/v1/upkeep/*`).
`watcher/src/appapi.js`, `watcher/src/vitals.js`

**Watcher.** The program that checks your server and devices and sends the alerts. It runs in your own Cloudflare
account as a Worker, or on your own computer as a Docker image. `watcher/src/index.js`

**Watcher key.** The secret that opens a watcher's API (`WATCHER_KEY`). Compared as a SHA-256 digest in constant
time; after 8 wrong tries in 15 minutes, that client gets a 429 for 15 minutes. `watcher/src/appapi.js`

**While you were away.** The app's list of what happened, kept even for rows that are switched off: facts, not
notifications. `noteEvents` in `watcher/src/index.js`

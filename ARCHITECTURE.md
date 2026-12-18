# Architecture

A five-minute tour of the open-source parts of pingaling: the **watcher**, the **server helper** and the push
**relay**. The iPhone and iPad app is not in this repository; it appears here only as the thing these parts talk to.
House words are defined in [docs/GLOSSARY.md](docs/GLOSSARY.md), and every alert is listed in
[docs/ALERTS.md](docs/ALERTS.md).

## What runs where

| Where | What | Code |
|-------|------|------|
| Your iPhone or iPad | The pingaling app. It sets everything up, shows the network, receives alerts, and signs One-tap asks with a key in its Secure Enclave. | Not in this repository |
| Your Cloudflare account, or a computer of yours with Docker | The **watcher**: checks every 5 minutes, keeps the state, serves the app's API and the cockpit page, and sends the alerts. One watcher per person; nobody else's data is in it. | `watcher/` |
| Your server | The **server helper**: a bash script that reports the server's health and devices to your watcher every minute, and runs One-tap jobs. Optional. | `helper/` |
| The official relay | A stateless Cloudflare Worker that forwards sealed alerts to Apple. It is the only thing pingaling runs for its users. It keeps nothing and can't read an alert. | `relay/` |
| Apple | The Apple Push Notification service delivers the push to the device. | |

The watcher lives off the server on purpose: a watcher on the server would go down with it.

```mermaid
flowchart LR
  subgraph phone["Your iPhone or iPad"]
    app["pingaling app"]
  end
  subgraph host["Your Cloudflare account or Docker host"]
    watcher["watcher"]
    store[("KV or SQLite")]
  end
  subgraph server["Your server"]
    net["headscale, NetBird or WireGuard"]
    helper["server helper"]
  end
  cloudapi["Tailscale or NetBird API"]
  relay["official relay (keeps nothing)"]
  apns["Apple push service"]
  crew["Slack, Discord, ntfy, webhooks"]
  tools["your scripts and tools"]

  app -- "/api/v1/* with the watcher key" --> watcher
  watcher --- store
  watcher -- "checks and API reads, every 5 min" --> net
  watcher -- "device list, every 5 min" --> cloudapi
  helper -- "report, every minute" --> watcher
  watcher -- "next job, in the answer" --> helper
  watcher -- "sealed alerts with tickets" --> relay
  relay --> apns --> app
  app -- "purchase proof for a ticket" --> relay
  watcher -- "Ping the crew" --> crew
  tools -- "check-in and incoming links" --> watcher
```

## Who holds which secret

Each hop holds only what its own job needs. The arrows say what crosses; the boxes say what stays.

```mermaid
flowchart LR
  phone["<b>Phone</b> (the app)<br/>holds: the watcher key, its own alert key,<br/>a signing key in the Secure Enclave (never leaves it),<br/>its relay ticket"]
  watcher["<b>Watcher</b><br/>holds: the watcher key, its session and sealing secrets,<br/>your network's API key and each device's alert key (sealed at rest),<br/>the helper token's SHA-256 only<br/>can't: sign an ask, make a ticket"]
  helper["<b>Server helper</b> (root on your server)<br/>holds: its token, the phones' public keys,<br/>the release key's public half<br/>can only check signatures, never make one"]
  relay["<b>Relay</b><br/>holds: Apple's push key, the ticket-signing key<br/>reads: tickets only; alerts pass through sealed"]
  apns["<b>Apple push</b><br/>carries the sealed alert, can't read it"]

  phone -- "watcher key; signed asks" --> watcher
  watcher -- "the signed ask, passed on unchanged" --> helper
  helper -- "report, with its token" --> watcher
  watcher -- "sealed alert + ticket" --> relay
  phone -- "purchase proof, for a ticket" --> relay
  relay -- "sealed alert" --> apns --> phone
```

- **Only the phone can open an alert.** The watcher seals each one with that device's own key; the relay and Apple
  see ciphertext.
- **Only the phone can sign an ask.** The watcher carries it and can hold it back, but can't make, change or replay
  one: the helper checks it against the public keys it trusts (from the install command, or added by an ask a
  trusted key signed) and refuses one it has seen before.
- **Only the relay can make a ticket.** The watcher reads a ticket's expiry; the relay checks every ticket it gets.

## The watcher

One program, two hosts. `watcher/src/main.js` is the public entry; `watcher/src/index.js` exports the Worker's
`fetch` and `scheduled` handlers.

- **On Cloudflare**, it is a Worker in your own account with one KV namespace (`STATE`), a 5-minute cron and three
  secrets (`WATCHER_KEY`, `SESSION_SECRET`, `KEY_ENC_SECRET`). The app creates and updates it through Cloudflare's
  API in your account. `watcher/wrangler.public.jsonc` documents the shape; nobody deploys from it.
- **On Docker**, `watcher/node/launcher.mjs` runs the very same bundle unchanged and stands in for Cloudflare: KV over
  one SQLite file, an in-memory cache, and a timer that copies Cloudflare's cron. It is reached over your tailnet
  (behind Tailscale Serve, or on the machine's tailnet address) or on a Fly.io machine. See
  [docs/build-and-run.md](docs/build-and-run.md) and `watcher/node/README.md`.

### The tick

The cron `3-59/5 * * * *` runs `runUptime` every 5 minutes (minutes 3, 8, 13 and so on, in UTC). Many checks only
learn on their first reading (the first device list, the first access rules) and speak from the next change on.
Each step runs in its own `try`, so one failure can't stop the rest. In order:

1. Start any scheduled quiet window, and resend alerts waiting in the outbox.
2. Probe the server: the **core checks** (headscale's `/health` and `/derp/probe`, a NetBird server's
   `/api/instance`, or a WireGuard server's fresh helper report) and the admin page. A failure counts after 2 ticks in
   a row. Each probe waits up to 10 seconds.
3. Read the network's device list (below) and merge in the helper's report.
4. Judge the server (a1 to a4), then devices and exits (a9, a22, a24, a25, a27, a28, a41, a60), connection quality
   (a23, a26, a37), gadgets (a39), new devices and exit offers (a10, a14), keys and access (a12, hourly), the
   server's own health from the helper (a19, a20, a29, a30, a32 to a35, a40, a45, a46, a50 to a53, a70), check-ins
   (a15) and sites (a16 to a18, a36).
5. Update the outage card, widgets and Control Center, and save the tick's state.

Once a day, on the first tick after the a6 time (6:03 AM in your time zone unless changed; a brand-new watcher
starts the next day), the daily run adds the release scan (a5), key, certificate and domain expiries (a7, a8), the
server's DNS lookup (a31), the VPN list refresh (weekly), the recaps (a11 on the 1st, a38 on Mondays) and All clear
(a6).

### Network sources and the merge

The watcher's **kind** (`watcher/src/config.js`) says what it watches: `headscale`, `tailscale`, `netbird`,
`wireguard`, `sites` (sites and servers only) or `demo`.

| Source | How it reads | File |
|--------|--------------|------|
| headscale | headscale's API with the API key you paste in the app, sealed in KV | `watcher/src/sources/headscale.js` |
| Tailscale | A read-only OAuth client (scope `devices:core:read`), sealed in KV | `watcher/src/sources/tailscale.js` |
| NetBird | A personal access token, NetBird Cloud or your own management server, sealed in KV | `watcher/src/sources/netbird.js` |
| WireGuard | The helper's report alone (`wg show` on the server) | `watcher/src/helper.js` |
| Demo | Nothing: the `homelab` network at `hs.example.net` is made up | `watcher/src/sources/demo.js` |

`mergeNodes` in `watcher/src/sources/merge.js` builds one device list. The API's list (KV `src:nodes`) is used while
it is less than an hour old, and the helper's report (KV `boxnodes`) is laid over it while that is fresh too. The API
wins on names, online state, users, exit routes and key expiry; the helper adds what only the server can see: each
device's network and endpoint, round trip, reconnects, versions and the server's own health. With no API, the
helper's list stands alone.

Public addresses are never stored as they are. The helper sends each one as a salted SHA-256 digest (the salt comes
from the watcher at enrollment), so the watcher can tell "same place" or "new address" without knowing the address.
Turning an address into a place on the map is done by the phone (`GET` and `POST /api/v1/geo`).

### The server helper

`helper/pingaling-helper` runs every minute from a systemd timer (or cron) on your server. See
`helper/README.md` and the report format in [docs/toolkit/helper-report.md](docs/toolkit/helper-report.md).

1. **Enroll.** The app asks the watcher for a one-time code (`POST /api/v1/helper/code`, good for 24 hours) and shows
   an install command. `GET /helper/<code>` serves the installer; `POST /helper/enroll` burns the code and returns
   the helper's token and the endpoint salt. The watcher keeps only the token's SHA-256.
2. **Report.** `POST /helper/report` with the token, every minute. The answer can carry the newest headscale
   version, the next One-tap job, and switches such as "read containers now".
3. **Self-update.** The helper replaces itself only with a script signed by the release key, checked with OpenSSL 3
   against the public keys it carries (`RELEASE_KEYS`). The watcher's word alone never changes it.
4. **Removed.** A watcher that answers 404 for a whole day makes the helper stop its own timer.

Every helper route answers a flat 404 to anyone without the code or token. It also runs as a **plain helper** on an
always-on machine of a Tailscale or NetBird network (that machine's health, no devices), and as the whole source on a
WireGuard server.

### One-tap jobs

A One-tap is a server job started from the app's Upkeep. The watcher holds at most one job at a time (KV
`helper:job`) and hands it to the helper in its next report answer; the helper reports each step back, and the app
follows them with `GET /api/v1/upkeep/job`.

- **Install and Roll back** (headscale updates) need a **signed ask** from your device, like every other One-tap;
  the watcher key alone can't start them. The helper then takes only headscale's own release. `watcher/src/onetap.js`
- **Smart One-taps** (Update Tailscale, security updates, reboot, Docker, Caddy, nginx and more) need a **signed
  ask** too. `watcher/src/actions.js`

```mermaid
sequenceDiagram
  participant P as Phone (Secure Enclave key)
  participant W as Watcher
  participant H as Server helper
  P->>P: Face ID or passcode, sign the ask (P-256)
  P->>W: POST /api/v1/upkeep/action
  W->>W: Limits: one job at a time, asks per hour, reboot guards
  H->>W: POST /helper/report (every minute)
  W-->>H: the job, in the answer
  H->>H: Check: trusted key, this helper, signature, not stale, never seen
  H->>H: Run it, then check the result
  H->>W: Steps and outcome in the next reports
  W-->>P: GET /api/v1/upkeep/job
```

The helper keeps the trusted public keys in `/etc/pingaling-helper/trusted`. A key gets there only from an install
command you ran as root (`--trust p256:...`), or from a `trust` ask signed by a key already there, after both screens
show the same code. An ask is good for 15 minutes at most and is refused if its id was seen before. The watcher never
makes or checks a signature: a stolen watcher key can hold an ask back or drop it, never forge one. The watcher adds
its own guards, such as no reboot while a recent outage is still open and a limit on reboots a day.

### The app API

All under `/api/v1/` (`watcher/src/appapi.js`), JSON, times in epoch milliseconds.

- **Auth.** `Authorization: Bearer <watcher key>`, compared as SHA-256 digests in constant time. Routes the cockpit
  page also uses accept the session cookie instead (and refuse a cross-origin write). After 8 wrong keys from one
  client in 15 minutes, that client gets `429` for 15 minutes. `GET /api/v1/hello` is the only open route.
- **Errors** are `{"error": {"code", "message", "retryAfter"?}}`. Every answer carries `Pingaling-Watcher: <version>`.
- **Capabilities.** The app says what it can show in the `Pingaling-Knows` header and its user agent; the watcher
  never sends it a row it can't show. See [docs/ALERTS.md](docs/ALERTS.md#app-versions).
- **Main groups.** Pairing and joining (`pair`, `join`, `session`); the network view (`state`, `devices`, `uptime`,
  `trends`, `events`, `seen`, `geo`, `weather`); alert rows and quiet times (`alerts`, `maintenance`, `quiethours`,
  `outage/take`); push registration (`push/devices/<id>`, `push/test`); sites, check-ins, incoming links and Ping the
  crew (`sites`, `checkins`, `inbox`, `hooks`); setup (`network`, `server`, `prefs`, `cert`, `helper/code`); Upkeep
  and device actions (`upkeep/*`, `devices/*`, `people`, `gadgets`); `backup`; and the demo's scenes (`demo/*`).

Outside `/api/v1/`, the watcher serves the sign-in page and the cockpit (`/`, `/login`), the helper's routes
(`/helper/*`), check-in links (`/c/<secret>`) and incoming links (`/in/<secret>`).

### Storage

| Host | Store | Notes |
|------|-------|-------|
| Cloudflare | Workers KV, bound as `STATE` | The free plan allows 1,000 writes a day and the tick needs about 288, so most short-lived memos ride in one document (`recent`) the tick writes anyway. |
| Docker | One SQLite file, `/data/kv.sqlite` | `watcher/node/kv.mjs` implements the same KV calls, limits and expiry. |

The busiest KV documents each have one writer: the tick writes `state`, `recent` and `src:nodes`; the helper route
writes `boxnodes`; the phone's place lookups write `places`. Secrets the watcher must keep (a network's API key, each device's
alert key, Ping the crew destinations) are sealed at rest with `KEY_ENC_SECRET` (`watcher/src/auth.js`).

## Alerts, end to end

```mermaid
sequenceDiagram
  participant W as Watcher
  participant R as Relay
  participant A as Apple push service
  participant D as Device
  W->>W: A check changes: fire(row, event)
  W->>W: Row on? Device knows it? Paid ticket?
  W->>W: Words for this device, sealed with its own key
  W->>R: POST /v1/send (up to 10 sealed messages)
  R->>R: Check each ticket, rate limits
  R->>A: Push with the sealed text
  A->>D: Notification
  D->>D: The app opens the sealed text with its key
```

1. **Register.** Each device pairs with the watcher and registers its push token, its own 32-byte alert key and its
   **ticket** (`PUT /api/v1/push/devices/<id>`). At most 8 devices per watcher. The relay never sees the alert key.
2. **Fire.** `fire()` in `watcher/src/index.js` notes the event for "While you were away", stops if the row is off,
   and hands it to the app channel (`watcher/src/appchan.js`).
3. **Seal.** For each device whose app knows the row and whose ticket is paid, the watcher writes the words and seals
   them: AES-256-GCM with that device's key, a fresh nonce, the result in CryptoKit's combined form
   (`watcher/src/seal.js`).
4. **Send.** Up to 6 alerts per device per tick, in batches of 10 to the relay's `POST /v1/send`. What doesn't go
   (over the limit, or the relay not answering) waits in the outbox, at most 50, and is retried on the next ticks.
5. **Relay.** `relay/src/index.js` checks each ticket's signature and kind, applies rate limits, builds the Apple
   request itself, sends it, returns Apple's answer and forgets. No database, no stored logs.
6. **Ping the crew.** After the app channel, the same alert is posted to your Slack, Discord, ntfy or webhook
   destinations straight from your watcher; the relay isn't involved (`watcher/src/hooks.js`, format in
   [docs/toolkit/ping-the-crew.md](docs/toolkit/ping-the-crew.md)).

**Tickets** (`relay/src/ticket.js`) are signed by the relay and carry everything needed to check them, so the relay
stores nothing. The app gets one by sending Apple's signed purchase to `POST /v1/ticket` (checked offline against
Apple's root certificate) for a 60-day paid ticket, or a DeviceCheck token for the free 10-minute first-ping ticket.
The watcher can read a ticket's expiry but can't make one.

The official relay's address is `RELAY_ORIGIN` in `watcher/src/appchan.js`; a watcher can be pointed at another relay
with `RELAY_URL`.

## Editions and the extras seam

There is one watcher codebase and two builds. This repository is the **public edition**: `watcher/src/main.js`
imports the core and nothing else. A private **personal edition** has its own entry that fills optional add-ons
(**extras**) through one registry, `watcher/src/extras.js`. In the public build every extra slot is `null`, the core
reaches extras only through `on(env, name)`, and no extra's code is in the bundle. `isPublic(env)` is true here.

## Build and release

```
node watcher/scripts/build.mjs
```

1. Generates `watcher/src/generated/` from `watcher/assets/` and `helper/`: the fonts, the icons, and the helper
   script with its installer (gzipped, with its version, SHA-256 and signature).
2. Bundles `watcher/src/main.js` with `wrangler deploy --dry-run --minify -c wrangler.public.jsonc`. A dry run uploads
   nothing and needs no Cloudflare account.
3. Writes `watcher/dist/watcher.js` and `watcher/dist/manifest.json` (version, API contract, oldest app, schema,
   cron, SHA-256, size, bindings and secrets), runs the scrub check (`watcher/scripts/scrub.mjs`) and a size cap.
4. Only with `--sign` and the release key (kept outside the repository): signs the helper, then the manifest, into
   `watcher/dist/manifest.json.sig` and `watcher/dist/release.json`. Self-built copies are unsigned.

The Docker image builds from `watcher/node/Dockerfile` around the same `dist/watcher.js`. See
[docs/build-and-run.md](docs/build-and-run.md) for building, testing and running each part, and
[SECURITY.md](SECURITY.md) for reporting a security problem.

## Folder map

### watcher/src

| File | What it is |
|------|------------|
| `main.js` | The public entry: the core alone, no extras. |
| `index.js` | The core: the Worker's `fetch` and `scheduled` handlers, the tick, the daily run, `fire()`, and most alert rules. |
| `alerts.js` | The alert table (`PUBLIC_ALERTS`), which rows apply where, what each app must know, and each alert's words. |
| `appapi.js` | The app API, `/api/v1/*`: routes, auth, capabilities. |
| `appchan.js` | The app channel: registered devices, tickets and keys, sealing, batches to the relay, the outbox, Live Activity, widget and control pushes. |
| `seal.js` | End-to-end sealing of alert text (AES-256-GCM, per device key). |
| `auth.js` | Sessions, sealing secrets at rest, wrong-key throttling. |
| `config.js` | The config model: environment, then KV `config`, then defaults; network kinds and the edition. |
| `version.js` | The watcher's version, API contract and storage schema numbers. |
| `extras.js` | The extras registry; every slot empty in the public build. |
| `helper.js` | The server helper's routes: install, enroll, script and signature, report, goodbye. |
| `vitals.js` | The server's health from the helper's report: disk, memory, services, SMART, backups, temperature, CPU, forecasts. |
| `serverwatch.js` | SSH sign-ins, unplanned restarts, heat, runaway CPU and the server's DNS (a29 to a32, a40). |
| `servertools.js` | Clean up old devices, Headplane health and access-rule changes (a34, a35). |
| `hstools.js` | headscale and Headplane tools: renames, people and keys, the MagicDNS boot trap and OpenID sign-in (a45, a46). |
| `docker.js` | Container health from the helper (a20). |
| `calls.js` | What makes calls drop: relays, home relay flapping, the server's own relay, certificate renewals (a50 to a53). |
| `control.js` | Server control: network speed, offline delay, peer relay (a70), backups. |
| `exits.js` | Exit checks: an exit's internet (a60) and the standby to switch to. |
| `exitslow.js` | Exit node slow (a37). |
| `exitip.js` | Exit IP changed (a41). |
| `gadgets.js` | Home-network gadgets watched from the server (a39). |
| `onetap.js` | One-tap Install and Roll back of headscale updates. |
| `actions.js` | Smart One-tap: signed asks, trusting and removing devices, limits and reboot guards. |
| `joblog.js` | A failed job's scrubbed log lines, to explain what went wrong. |
| `restore.js` | Put back a backup the helper keeps. |
| `join.js` | One scan to join: one-time join codes. |
| `maint.js` | Maintenance mode (Stay quiet). |
| `quiethours.js` | Quiet hours: Stay quiet on a schedule. |
| `hooks.js` | Ping the crew: Slack, Discord, Telegram, ntfy, Pushover, Gotify, Home Assistant and webhooks. |
| `checkins.js` | Check-in links (a15). |
| `inbox.js` | Incoming links: other tools' alerts (a21). |
| `sites.js` | Sites and servers: checks, slowness, certificates, domains, DNS (a16 to a18, a36). |
| `devlog.js` | Each device's last 7 days online and offline. |
| `trends.js` | 30-day trends: response times, disk, memory, uptime and boot times. |
| `netkind.js` | What kind of network a device connects from (cloud, cellular, home, office). |
| `seen.js` | What sites see: the address a request came from and whether it is a known VPN. |
| `leaks.js` | The leak test (what sites see through an exit node), and the hosts it asks. |
| `vpnlist.js` | The open VPN list, refreshed weekly. |
| `weather.js` | Weather for the app, fetched by the watcher (MET Norway or the US National Weather Service) and cached. |
| `ui.js` | Server-rendered pages: the sign-in page and the cockpit. |
| `time.js` | Time in the watcher's own zone: days, hours, durations. |
| `ids.js` | Device ids for every source. |
| `sources/headscale.js` | headscale's API source. |
| `sources/tailscale.js` | Tailscale's API source. |
| `sources/netbird.js` | NetBird's API source. |
| `sources/demo.js` | The made-up demo network. |
| `sources/access.js` | headscale keys, users and ACL policy, read hourly (a12). |
| `sources/merge.js` | One device model for every source, and the merge with the helper's report. |
| `generated/fonts.js` | Generated: the bundled fonts (SIL Open Font License). |
| `generated/icons.js` | Generated: the logo and icon. |
| `generated/helper.js` | Generated: the helper script and installer, with version, SHA-256 and signature. |
| `generated/vpnlist.js` | Generated: the packed VPN list the watcher starts with. |

### watcher/node (the Docker build)

`launcher.mjs` (entry point), `server.mjs` (HTTPS or loopback HTTP in front of the watcher), `kv.mjs` (KV over
SQLite), `caches.mjs` (in-memory cache), `cron.mjs` (the 5-minute timer), `data.mjs` (the `/data` volume and
secrets), `cert.mjs` (its own certificate), `platform.mjs` (tailnet addresses), `pair.mjs` and `qr.mjs` (the pairing
QR), `healthcheck.mjs` (Docker's health check), `Dockerfile` and `docker-compose.yml`.

### watcher/scripts

`build.mjs` (the build above), `signature.mjs` (release signatures, Ed25519), `scrub.mjs` (the bundle must name no
private host or person), `fonts.mjs` and `woff2.mjs` (font packing), `feed.mjs` (reads the release feed the way the
app does), `check-release.sh` (the signed release must match the manifest).

### helper/

`pingaling-helper` (the script), `pingaling-helper.sig` (its release signature), `install.sh` (the installer the
watcher fills in), `README.md`, and `test/` (`bash helper/test/run.sh`).

### relay/

`src/index.js` (routes, rate limits, sending), `src/ticket.js` (tickets), `src/storekit.js` (checking Apple's signed
purchases offline), `src/devicecheck.js` (the free first ping), `src/apns.js` (Apple push requests), `src/b64.js`,
`README.md`, and `test/`.

## More reading

- [docs/ALERTS.md](docs/ALERTS.md): every alert, what fires it and what it needs.
- [docs/GLOSSARY.md](docs/GLOSSARY.md): the house words.
- [docs/toolkit/](docs/toolkit/): the helper report, check-ins, incoming alerts and Ping the crew formats, for
  writing your own helper or feeding pingaling from your scripts.
- [docs/build-and-run.md](docs/build-and-run.md): building, testing and running each part.
- [SECURITY.md](SECURITY.md): how to report a security problem.

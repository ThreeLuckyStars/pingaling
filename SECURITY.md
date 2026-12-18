# Security

## Reporting a problem

Please report security problems privately, never in a public issue:

- **First choice:** GitHub's private vulnerability reporting, under
  [Security › Report a vulnerability](https://github.com/ThreeLuckyStars/pingaling/security/advisories/new).
- **Or email** pingaling@threeluckystars.com, with "Security:" at the start of the subject.

Say what you found, how to reproduce it, and what it lets someone do. Fixes ship in a release of the watcher, the
helper or the relay, and the release notes credit you if you'd like.

**What counts:** anything in this repository: the watcher, the server helper, the relay, the build and the
release signing. Problems in the iPhone app are welcome by the same address.

**Supported versions:** the newest release of each part. The app keeps your watcher and your helper up to date,
so fixes reach everyone through those updates.

## How pingaling is built to be trusted

This is the honest model: what each part can do, what it holds, and where the trust goes.

### Your watcher

- It runs in **your** Cloudflare account, or on **your** computer in Docker. It holds your network's state and the
  keys you gave it (your headscale API key, your Tailscale or NetBird token), encrypted at rest with a secret of
  its own (`KEY_ENC_SECRET`).
- **The watcher key is an admin credential for your tailnet.** The app and every paired device hold it. With it,
  someone can do what the app can: read your network, approve routes and exit nodes, make one-time keys, add
  people, rename and remove devices, and change your alert settings.
- **Signing out, from least to most:**
  - **Remove a device** in the app: its alerts stop and its sessions end. Every other session made before then
    ends too; the apps sign in again by themselves, and a browser asks for the key again. The removed device still
    holds the key, though.
  - **Sign out everywhere** (`DELETE /api/v1/session`, with the key): every session ends. The key still works.
  - **Change the key** to cut a lost device off completely. In Docker, run `pair --new` in the container. On
    Cloudflare, give the Worker a new `WATCHER_KEY` secret. Then pair your devices again. Every session made under
    the old key ends with it.
- **Sessions.** The web page signs in with the same key and keeps a session cookie, and the app gets one of its
  own. A session counts only while three things hold: the sign-out epoch it was made in is still current, it was
  made under the current key (it carries the key's fingerprint, never the key), and, for a device's session, that
  device is still paired. On a watcher on its own https address the cookie is `__Host-pl_session`: https only,
  this host only, so nothing else under the same domain can set or shadow it.
- **The page runs only its own scripts.** Each answer carries a fresh nonce and every script on the page has it;
  no other inline script runs. Pages also send `nosniff`, a Permissions-Policy and Cross-Origin-Opener-Policy.
- Wrong keys are counted and slowed down per address (an IPv6 address by its /64). The right key always gets in.
- **Your targets.** On Node (Docker, Fly.io), Sites & servers checks and webhooks connect only to allowed
  addresses, checked as they connect, so a name can't later point somewhere else: never link-local or a cloud
  metadata service, and on a public host nothing private. On Cloudflare the Worker's own fetch can't reach a home
  address anyway. Calls made with your headscale key or NetBird token follow no redirects, and every answer the
  watcher reads, and every body on a route anyone can reach, is read only up to a cap.
- **Names from elsewhere are plain text.** Device, user and provider names from headscale, Tailscale, NetBird or the
  helper lose control characters, direction overrides and invisible marks before they reach an alert, a webhook or
  the app, so a name can't fake a second line or read backwards.
- **Logs.** The Node watcher cuts secret paths (check-in and incoming links) from its own logs. On Cloudflare,
  `wrangler.public.jsonc` turns on Workers Logs, which may record a request's full path, secret part included.
  A later app version turns those logs off; until then, treat them as holding your links, or set
  `observability` off yourself.

### Your alerts

- Your watcher writes each alert and **seals it for your devices alone** before it leaves. The relay checks a
  ticket, wraps the sealed message for Apple and passes it on. Neither the relay nor Apple can read it.
- **What the relay and Apple can still see:** when a push goes, to which push address, its type and priority, whether
  it's Time Sensitive or has a sound, and the watcher's short random id. An outage card (Live Activity) also carries,
  unsealed, whether it says down or back up, when that began and ended, and when it was last checked. The names and
  the rest of its words are sealed like an alert.
- The relay stores nothing: no database, no saved logs. Its code is in [`relay/`](relay/).
- **Tickets.** A device sends through the relay with a ticket the relay signed. A ticket is a bearer token: whoever
  holds it can send, but only to the alert token it was made for, and an alerts ticket draws on its purchase's
  own budget. Every rate limit fails closed: if one is missing or down, the relay turns the send away. Widget,
  Control Center and Live Activity pushes aren't bound to the ticket yet; that comes later.
- Alerts you send on with Ping the crew (Slack, Discord, a webhook) go to those services as plain text, because
  you asked them to read it.

### Your server helper

- **The installer checks the helper's signature.** The install command fetches the helper from your watcher,
  checks its SHA-256, and checks its Ed25519 signature by pingaling's release key (id `be9c2203af8cb95c`, pinned in
  the installer as `RELEASE_KEYS`) with the server's own OpenSSL 3. Where the server has no OpenSSL 3, or the
  watcher serves no signature, it says so and trusts the script as the watcher served it.
- **The installer itself comes from your watcher.** So the first install trusts whoever controls your watcher at
  that moment (see "If your watcher is compromised" below for how to check it). Read
  [`helper/pingaling-helper`](helper/pingaling-helper) and [`helper/install.sh`](helper/install.sh) first if you'd
  like; they're plain shell.
- **After that, updates are signed and never go backwards.** The helper replaces itself only with a newer script
  signed by the release key, checked with OpenSSL 3, and never with one older than the newest signed version it
  has seen on that server. Without OpenSSL 3 it doesn't update itself, and the app shows the command to run.
- **The helper is root on your server, and trusted for what it reports**: the device list and the server's
  health. It can't make up work of its own, though. A One-tap set for 3 AM runs only if your watcher queued it
  from a phone-signed ask, and only once; a reboot's quiet window opens only for a reboot the app asked for. A
  helper's own writes share one hourly budget, so it can't spend the watcher's daily storage writes either.
- **One-tap fixes are signed on your phone.** Security updates, reboots, Tailscale, Docker, Caddy and nginx
  updates, restarts and the rest are each signed with Face ID or the passcode by a key in your device's Secure
  Enclave. The helper checks the signature against the keys you trusted on that server (given in the install command
  you ran as root), takes each ask once, and refuses anything else. The watcher only carries asks: it can hold one
  back, never make, change or replay one.
- **headscale's own Install and Roll back are signed the same way.** On top of the signature, the helper takes
  only headscale's own release, checked against its checksums, and only a newer patch of the version that runs; a
  Roll back puts back only its own newest update backup.
- **What it sends**, every minute, to your watcher alone: your devices as headscale lists them (ids, names, online,
  versions), salted digests of their public addresses plus one address each for the map, and your server's health
  (disk, memory, services that failed by name, waiting updates by count, backups by date and size). The full list
  is in [`helper/README.md`](helper/README.md) and [docs/toolkit/helper-report.md](docs/toolkit/helper-report.md).
- **What it never sends:** headscale's node store, keys, tokens, passwords, your files, your backups, or which
  packages you have. Counts of its own warnings, never the lines.
- **Failure lines do leave the server.** When a One-tap fails, up to 20 lines from the failure's own source (the
  service's journal, a config check, the package tool) go to your watcher, so the app can explain what went wrong.
  They're scrubbed on the server first: escape codes go, and keys, tokens, passwords, URL credentials, email
  addresses, IP addresses and long hex or base64 runs become `<secret>`, `<email>` or `<ip>`. Device and unit
  names stay. The watcher scrubs them again by the same rules. Each line is at most 200 characters, all of them
  1,500 bytes at most.

### What only an app-signed ask can do

**Everything the helper does as root for the app needs an ask signed on one of your devices.** That's Install and
Roll back (headscale), and every One-tap: Update Tailscale, Docker, Caddy, nginx, NetBird, Headplane and a
container's image; Security updates and automatic updates; Reboot; restart a service, a container or an exit's
container; Free up disk space; the SSH guard; Back up now and Put back a backup; Roll back the access rules; Wake a
device; faster networking (tune); the relay settings; the DNS at boot; trusting or removing a device; and canceling
a job set for 3 AM.

- **A job set for 3 AM** carries `run=03:00` inside the signed ask. At 3 AM the helper checks its limits again, but
  it isn't signed again.
- **A device's first trust** comes only from the install command's `--trust` text, run on the server as root. After
  that, a trusted device can sign an ask to trust another one, or to remove one.

**Your watcher key alone, with no signature,** can only:

- pick which newer official version a by-hand `update` offers by default (the official sources and the newer-patch
  rules still apply);
- turn container health watching on or off;
- set which LAN devices are watched (only ids the helper itself saw);
- set the report's timing, within 3 to 30 seconds;
- drop a job set for 3 AM;
- announce a newer helper. That only starts a self-update fetch, which takes nothing that isn't signed by the
  release key, and nothing older than the newest signed version seen on that server.

If the watcher answers 404 for a whole day (it was removed, or a new install replaced this helper), the helper
stops its own timer.

#### No replays

- Every ask has its own random id (16 hex characters), the time it was made (`iat`) and its end (`exp`), all
  inside the signed text. So are the helper's own id, the kind of ask and its target: an ask signed for one server
  or one container can't be used on another.
- The helper takes an ask only if it lasts 15 minutes at most (`exp` − `iat` ≤ 900 seconds), isn't dated more
  than 5 minutes ahead of the server's clock, and hasn't ended.
- Each id it has taken is kept until an hour after that ask's end, and the job running now blocks its own id, so
  the same ask can't run twice.

#### Where the signing key lives

- One P-256 key per device, made in that device's **Secure Enclave**. It never leaves the device, isn't in
  backups and never syncs to your other devices.
- Every use needs you there: Face ID, Touch ID or the passcode.
- Each server trusts at most **5** keys. `sudo pingaling-helper keys` lists them, and
  `keys --remove <fingerprint>` takes one off (a lost phone).

#### If your watcher is compromised

Someone with full control of your watcher **can**:

- hold asks back or delay them, and deliver a real signed ask once, within its 15 minutes;
- drop jobs set for 3 AM;
- change the few settings the watcher key sets alone (above);
- stop your reports, so the app shows stale data or a quiet server;
- serve a harmful install script to anyone who runs a **new** install command. The installer comes from your
  watcher, so a new install trusts it the first time.

They **can't**:

- forge an ask, or change one;
- add a trusted device;
- push an unsigned helper, or an older signed one, through self-update;
- replay an ask.

**Check an install command before you run it.** Download it instead of piping it to `sh` (fetching it doesn't
use up its code), and compare its `RELEASE_KEYS` line with the release key published here, in
[`helper/pingaling-helper`](helper/pingaling-helper) and [`watcher/release-config.json`](watcher/release-config.json):

```sh
curl -fsSL "<the URL from your install command>" -o install.sh
grep '^RELEASE_KEYS=' install.sh
sudo sh install.sh    # add the --trust and --name words from your install command, after "sh install.sh"
```

### Releases

- Official releases of the watcher bundle and the helper are signed with the release key. You can check a
  signature and rebuild the bundle yourself: see "Signed releases" in the [README](README.md).
- Your own builds are unsigned. They run, but the helper never updates itself to an unsigned script.

## Known limits

- **A headscale API key is full admin.** headscale 0.29's API keys have no scopes: any key can do anything the API
  can, including adding devices and people to your tailnet. pingaling can't ask for less, so it limits what it does
  with the key you give it:
  - It's sealed at rest on your watcher (`KEY_ENC_SECRET`), the watcher's API only ever shows its first characters,
    and it goes only to your headscale's own address, following no redirects.
  - Each check only reads: devices, people, and the list of API keys (to warn before yours expires).
  - It writes only when you ask, from the app or the page, with the watcher key: approve a device's routes; rename,
    expire or remove a device; add a person; make a single-use key good for an hour or a day (never a reusable
    one); expire a key; and register a device you're adding. It never makes or deletes API keys and never edits
    your policy.
  - Every one-time key it makes is announced at once to every paired device, naming the device that asked.
  - So the watcher key is the real admin credential (see "Your watcher" above). Give the headscale key an expiry:
    the app's Upkeep warns before it runs out.
- **A first install trusts your watcher** (see "If your watcher is compromised" above).
- **One release key.** Releases are signed with a single key, so there's no second, offline key to move to yet.
  There's also no signed list of current releases, no window after which a signed release counts as stale, and no
  way to revoke a signed release yet. The helper's "never older than the newest signed version it has seen" rule
  covers part of that.

# pingaling server helper

headscale's API doesn't say where devices connect from. The helper is a small
script that runs on your own headscale server, once a minute, reads
headscale's local node store and node list, and reports to your own watcher.
That is what puts your devices on the map. Since 1.1.0 it also reports the
server's own health (Uptime's vitals, Upkeep's server rows, and the line on
Server down that says where it broke).

Install it from pingaling (Settings › headscale): it shows a one-line command
with a one-time code, to run on the headscale server:

```
curl -fsSL https://pingaling.example.workers.dev/helper/<code> | sudo sh
```

`install.sh` is that script. The watcher serves it with its address and the
code filled in (`@@WATCHER@@` and `@@CODE@@`, each written once). It enrolls
first (the code and the server's hostname, sent on stdin), which uses the code
up; then it installs jq and bash if needed, finds headscale (systemd unit or
Docker container), fetches the helper script with its new token and checks its
SHA-256 against the one the watcher announced before writing anything. Where
the server has OpenSSL 3, it also checks the helper's signature by pingaling's
release key (the same check the helper's own updates use, against the keys
`install.sh` carries) and stops if it doesn't check out. Where it can't (no
OpenSSL 3, or a watcher with no signature for it), it says so in one line, and
the helper is trusted as your watcher served it. `install.sh` itself comes
from your watcher too, so the first install trusts your watcher either way
(trust on first install); after that, only a signed helper replaces it. If a
step after enrolling fails, it says so and asks for a new command. It ends
with:

```
✓ pingaling helper 1.3.25 is running on <hostname>.
  Open pingaling: your devices show on the map once Device locations is on.
  headscale is backed up each night, on this server only: /var/backups/pingaling-helper/nightly
  Update headscale safely any time:  sudo pingaling-helper update headscale
  One-tap updates and reboots from pingaling on this <device> are on: it asks with Face ID or its passcode.
  Remove it any time:  sudo pingaling-helper uninstall
Thanks for running pingaling ⚡ ThreeLuckyStars.com
```

The "Open pingaling" line shows only when headscale's node store answered;
otherwise it adds "The map needs headscale's debug listener
(metrics_listen_addr) on this server." The One-tap line shows when the command
trusted a device (`--trust`, which the app adds).

On a plain WireGuard server (1.2.0, no headscale) the same helper reads
WireGuard's peers instead: see [A plain WireGuard server](#a-plain-wireguard-server-120)
below. On a Tailscale or NetBird network (1.3.12) it watches one of your own
machines: see [One of your machines](#one-of-your-machines-on-a-tailscale-or-netbird-network-1312).
The rest of this page is about headscale unless it says otherwise.

## What it sends

Only to your watcher (`WATCHER` in its config, over https), every minute:

- each device's id, name, user, whether it is online, and whether it offers
  an exit node;
- `os` and `client`: its OS as headscale has it (e.g. `iOS`, `macOS`,
  `linux`; at most 16 characters) and its Tailscale version (x.y.z), as last
  heard, so offline devices have them too;
- `ep`: up to 8 salted digests of the device's public addresses (an IPv6
  counts by its /64). The salt (`EPSALT`) is your network's own;
- `eip`: one public address per device, so the phone can place it on the map;
- `x`: the exit node the device uses;
- `u`, `h`, `d`, `r` for online devices: whether UDP gets out, whether its
  network is hard to reach directly, its home relay region, and how often it
  reconnected this hour;
- `ping`: round trip and direct/relay from this server, every 5 minutes, only
  when this server runs Tailscale on the same network;
- `self`: which device is this server, when it runs Tailscale on this
  network (matched by its node key);
- headscale's version and the helper's;
- `health` (1.1.0), this server's own:
  - `boot`: when it last started;
  - `disk`: how full its main disk (`/`) is, in percent;
  - `memTotal`, `memAvail`: its memory and how much is free, in MB;
  - `reboot`, `rebootWhy`: a reboot waiting since when, and for which package
    (Debian and Ubuntu's `/run/reboot-required`; dnf's `needs-restarting`;
    on Alpine and Arch, a running kernel whose modules were replaced);
  - `svc.headscale`, `hsLocal`: headscale's own state ("active", "failed", a
    container's "exited"...) and what its `/health` answers on this server;
  - `failed`: the names of failed systemd services, at most 10 (names only,
    never their logs);
  - `updates`, `security`: how many OS updates wait, and how many of them are
    security fixes where the package lists say so (apt, dnf). Counted once an
    hour from the package lists this server already has (`apt-get -s
    dist-upgrade`, `dnf -C check-update` and `dnf -C updateinfo`, `apk
    --no-network version`, `pacman -Qu`), never by asking a mirror;
  - `backup`: how last night's backup went (`at`, `ok`, its size in `bytes`,
    how many devices it holds in `nodes`, and `why` when it failed; or
    `skipped: "postgres"`). Never the backup itself;
  - `warn` (1.3.25): how many warnings the helper itself wrote to its log in
    the last 24 hours (`n`), when the newest came (`at`), and `j` when the
    journal keeps them (a systemd run). Lines other tools print while it
    reports (an awk or a package tool complaining), not its own words. A
    count only, never the lines, which can name paths and hosts. Only while
    there are some; pingaling shows it in Upkeep as Helper warnings.
  - `tn` (1.3.25): this server's network settings: its TCP congestion
    control and queue, whether its kernel has BBR, `tcp_retries2` where
    headscale runs here, the internet-facing card's name and whether UDP GRO
    forwarding is on for it, and which of them pingaling set;
  - `pr` (1.3.25): Tailscale's peer relay on this server: its UDP port (0
    when off) and the pairs of devices going through it now, by headscale's
    node ids and how many bytes went through (never addresses);
  - `bl` (1.3.25): how many nightly backups are kept here and the dates of the
    newest and oldest (never the backups themselves).
- `update` (1.1.0): how the last `update headscale` or `rollback headscale`
  went: when, from and to which version, whether it worked, a few words, and
  the name of its backup folder.
- `selfUpdate` (1.1.0): `true` when the helper will replace itself with a
  newer one signed by pingaling's release key (this server has OpenSSL 3, the
  helper carries a release key, and its last try didn't fail). Absent
  otherwise, and pingaling then offers the new install command.
- `jobs` (1.1.1): `true` when this server takes an install asked for in
  pingaling (one-tap Install, below): headscale from its package, a program or
  compose, and `systemd-run` (or `setsid` without systemd) to run it apart from
  the report. Absent otherwise, and Upkeep keeps the command to copy.
- `job` (1.1.1): how the last install asked for in pingaling is going, for a
  day: its id, `running`, `done` or `failed`, the step (`start`, `backup`,
  `install`, `check`, `rollback`), the update's own last words, and the
  backup's size in bytes. While the update runs it also sends just this, on
  its own (`{v: 1, job}`), at each step: the minute's report waits for the
  update's lock. A rollback asked for in pingaling (1.1.2) reports the same
  way, with the steps `backup` (today's database kept), `rollback`, `check`.
- `rollback` (1.1.2): what a rollback would put back, while there is one:
  the version (`to`), the version that runs (`from`) and when its backup was
  made (`at`). Only the newest update backup, only while the update it was
  made for is what runs and went through. Absent otherwise.

When headscale's own list doesn't answer (headscale is down, say), that
minute's report carries no devices, only the versions and `health`, so the
watcher keeps the devices it has and can say where it broke.

A report is at most 64 KiB (counted exactly as sent) and 256 devices (the
first 256 by id). On a very large network it trims, in this order, until it
fits: address digests to 2 per device, then 1 (the chosen address's);
netcheck details and reconnects (`u`, `h`, `d`, `r`); `os` and `client`;
pings; addresses of offline devices. Every device stays listed.

It never sends the node store itself (it holds user emails and key hashes),
any other address, keys or tokens, logs, or what packages are installed. It
asks no other service anything: the update counts come from the package
lists already on the server, never from a mirror, and a newer helper comes
from your own watcher (see Updates). Only when you run `sudo
pingaling-helper update headscale`, or tap Install in pingaling, does it
download headscale's own release and its checksums from GitHub (or, in Docker,
the image from its registry).

The watcher's answer can carry one more thing (1.1.1): `job`, an install you
asked for in pingaling, as `{id, kind: "update", pkg: "headscale", to}`. It is
data, never a command: the helper takes it only when the id is 16 hex
characters, the kind `update`, the package `headscale` and the version a plain
x.y.z, and only once per id; anything else is ignored. While a One-tap ask
waits for your approval, it can also carry `soon: N` (1.3.23; a whole number
of seconds, 3 to 30): with systemd, the next report then goes in N seconds,
on one timer at most, instead of at the next minute.

## A plain WireGuard server (1.2.0)

A WireGuard server has no API, and nothing on it answers anyone without a
key, so pingaling can't read or check it from outside. Choose **WireGuard**
when you add your network in pingaling: it shows the same kind of one-line
command, and the helper it installs is the whole source. The installer is
told which kind of server it is on. It looks for WireGuard on the server
itself (the `wg` command with an interface up), and else in a running
container whose image is named for WireGuard (wg-easy and the like) that has
an interface up; the config then names that container (`CONTAINER`), and
`wg` and the config are read inside it (`docker exec`). It installs no
`sqlite3` and no nightly backup: those are headscale's. It ends with:

```
✓ pingaling helper 1.3.25 is running on <hostname>.
  Open pingaling: your WireGuard peers show in Devices within a minute.
  Remove it any time:  sudo pingaling-helper uninstall
Thanks for running pingaling ⚡ ThreeLuckyStars.com
```

Every minute it runs `wg show all dump` (as root, the way it already runs)
and sends your watcher, for each peer:

- `id`: "p" and the first 16 hex characters of the SHA-256 of its public key.
  Never the key itself;
- `name`: the name your interface's config gives it in a comment by its
  `[Peer]`, when there is one: `# Name = laptop`, `# laptop`,
  `### Client laptop`, `# Client: laptop (id)` (wg-easy), `### begin laptop
  ###` (PiVPN), `# BEGIN_PEER laptop`, `# friendly_name = laptop`, or
  `# peer_laptop` inside the block. Without one, "peer" and the first 8
  characters of its public key, so you can tell which it is;
- `online`: whether it made a handshake in the last 3 minutes, by this
  server's own clock. WireGuard makes a new handshake about every two minutes
  while traffic flows, and an idle peer that keeps no tunnel alive
  (PersistentKeepalive) makes none: quiet is not the same as off, and
  pingaling says "quiet" and when the last handshake was, never "down";
- `hs`: when its last handshake was (none for a peer that never connected);
- `ips`: up to 4 of its allowed addresses (a single host without its /32 or
  /128);
- `rx`, `tx`: how many bytes it has received and sent since the interface
  came up, as `wg` counts them;
- `ep`, `eip`: where it connects from, as on headscale: a salted digest of
  its public address (an IPv6 by its /64), and the address itself so the
  phone can place it on the map. Nothing for a LAN address or a peer with no
  endpoint.

And at the top: `wg.ifaces`, the names of the interfaces that are up (at
most 8), `wg.read: false` when `wg` itself didn't answer, the helper's
version, and the same `health` as on headscale (boot, disk, memory, a
waiting reboot, failed services, OS updates), without headscale's parts.
With no interface up, or when `wg` doesn't answer, the report carries no
peers and says which it was; your watcher keeps the peers it has. The first
256 peers are reported; over 64 KiB it drops, in this order, the transfer
counters, the addresses of quiet peers, then all but one allowed address.

What it never sends, keeps or writes anywhere: the interface's private key
and the peers' preshared keys (the dump prints both, and only the columns
above ever leave `wg`), the config file (it holds the private key; only the
name comments and the public keys they belong to are read, in memory), and
any peer's whole public key.

What pingaling makes of it: the peers are your device list (map, Devices,
widgets). A peer you pick in Your alerts gets **Peer went quiet** after about
15 minutes with no handshake, and **Peer back**. The server itself can't be
checked from outside, so its check is this helper's report: when no report
has arrived for about 15 minutes pingaling says **Helper stopped reporting**
(the server, its internet or the helper itself may be down), and it says
**WireGuard down** only when the helper reports that no interface is up.

`update headscale`, `rollback headscale` and `backup` have nothing to do on a
WireGuard server and say so. `status`, `--print`, `uninstall`, the signed
self-update and the removed-watcher rule work as on headscale.

Not tried on a real server yet: wg-easy 15, PiVPN and the linuxserver image
are read from their documented formats and the tests' fixtures.

## One of your machines, on a Tailscale or NetBird network (1.3.12)

Tailscale and NetBird have no server of yours to watch, so pingaling reads
their devices from their own API. The helper goes on any always-on Linux
machine of yours on that network (an exit node, a NAS, a Pi) and watches that
machine: its updates, disk, services, SSH, open ports, memory, clock, firewall,
automatic updates, containers and disks, with the One-tap fixes for a machine.
Get the command from Upkeep's "Watch one of your machines"; the watcher tells
the script it's `plain`. It enrolls with the machine's tailnet address too
(`tailscale ip -4`, else `netbird status`), so pingaling names it as your
device list does, and ends with:

```
✓ pingaling helper 1.3.12 is running on nas-garage. Upkeep shows it within a minute.
  Remove it any time:  sudo pingaling-helper uninstall
```

The report is that machine's health alone (`nodes` empty, no `wg`, no `self`).
No nightly backup, and `backup`, `update headscale` and `rollback headscale`
say there's no headscale here. One-tap doesn't update Tailscale there (a
tailnet's devices show their own updates) or back anything up; every other
One-tap works as on a server. Not tried on a real Tailscale or NetBird machine
yet.

### A self-hosted NetBird server on that machine (1.3.13)

When the machine runs NetBird's own server (a container of
`netbirdio/netbird-server`, NetBird's combined server, or `netbirdio/management`
with signal and relay beside it; or a systemd service of it), the helper finds
it and reports its version (`versions.netbird`) and how it runs (`onetap.nb`,
`nbset`, `nbdb`), and does for it what it does for headscale:

- `sudo pingaling-helper backup` (and the nightly timer, which the install
  command adds where it finds NetBird's server): NetBird's store (`store.db`,
  and `idp.db`, its built-in sign-in's users) copied with sqlite3's online
  `.backup` and checked, with its own config files (`docker-compose.yml`,
  `config.yaml`, `management.json`, `dashboard.env`, `.env` and the like, by
  name, never another service's keys or certificates), as
  `/var/backups/pingaling-helper/nightly/netbird-<time>.tar.gz`. A store in
  PostgreSQL or MySQL is left to its own tools.
- `sudo pingaling-helper update netbird [--to X.Y.Z] [--yes]`: for NetBird's
  docker compose setup only. It backs the store up, pulls NetBird's own images
  for that version (never Traefik's, Caddy's, coturn's or Zitadel's), recreates
  NetBird's containers, then checks every one stays up and its management
  answers; if not, it puts the old images and the store back by itself. A new
  major version, docker run, Podman, systemd and Kubernetes are updated by hand.

The install command ends with the backup's and the update's lines there too.
Not tried on a real NetBird server yet.

## Container health (1.3, off until you switch it on)

Off unless you turn on **Containers** in pingaling's alerts. Your watcher's
answer to each report says `docker: true` while it's on (a watcher that
doesn't say is off), and only then does the helper ask this server's
`docker` command (Podman's docker-compatible one counts; `podman` itself when
there is no `docker`) about its containers, once a run: `docker ps -aq`, then
`docker inspect --format` with a template that names only the fields below.
It always uses this server's own socket: `DOCKER_HOST`, `DOCKER_CONTEXT` and
any saved docker context are left out, so it never talks to the Docker API
over TCP. A container's environment, labels, mounts, image, command and logs
never leave `docker` itself.

The report then carries `docker`:

- `{on: false}` while it's off (so your watcher knows this helper can);
- `{on: true, read: false, why}` when containers couldn't be read: `none` (no
  docker or podman command), `denied` (the socket refused, permission
  denied), `daemon` (docker isn't answering) or `error`. Docker's own words
  stay on the server;
- otherwise `{on: true, rt, n, cs, part?}`: `rt` `docker` or `podman`, `n`
  how many containers there are, and `cs`, each one's `n` (name) and `s`
  (state), trouble first, at most 256 (`part: true` when the list isn't
  whole):

| `s` | When |
|---|---|
| `running` | running (a health check still starting, or one restart under way, counts) |
| `unhealthy` | running, and its health check is failing (docker decides, after its retries) |
| `loop` | 3 restarts within 15 minutes, as `RestartCount` rises between runs; it lasts until 10 minutes pass with none. `r`: the restarts counted |
| `stopped` | exited and won't start again by itself: a non-zero exit code, out of memory, or dead. `x`: the exit code, `oom: true` when it ran out of memory |
| `off` | stopped on purpose: exit code 0, 130 or 143 (the SIGTERM `docker stop` sends), or any stop of a container whose restart policy is `always` or `unless-stopped` (docker restarts those after a crash, so one that stays stopped was stopped by someone); also created and paused |

A `docker stop` of a container with no restart policy whose program ignores
SIGTERM ends with 137 after docker's 10 seconds, and reads as `stopped`;
ignore its name in pingaling if that's how you stop it. The restart counts
stay in `/var/lib/pingaling-helper/docker.json`. Over 64 KiB the report
leaves out containers stopped on purpose, then running ones, then all but
16; the device list always leaves room for that much. When your watcher
says it's off again, the helper stops asking and forgets the counts.

What pingaling makes of it: **Container stopped**, **Unhealthy** and
**Restart loop** once per container, and **Running again** once it has been
fine for two checks. Containers stopped on purpose, removed ones and names
you ignore never alert. Container names leave this server for your own
watcher, and nothing else of them does.

Not tried on a real server yet: Docker 29 and Podman 5's output are read from
their documented formats and the tests' fixtures.

## What runs as root

The helper runs as root because it reads headscale's own files and, when you ask, updates software on your server.
This is everything it does with that, read from `pingaling-helper` and `install.sh`.

**No telemetry, no phone-home.** It talks to your own watcher and to the places listed below, nothing else.
Nothing goes to pingaling's makers, and nothing is sent anywhere you didn't set up.

### On its own

| When | What it runs | What it writes | What it talks to |
|---|---|---|---|
| **Install** (`install.sh`, once, by you) | `curl`; `openssl` (the helper's signature); `systemctl` (the timers); `docker inspect` (finding headscale); your package manager (`apt-get`, `dnf`, `yum`, `apk` or `pacman`) only to add `jq`, `bash` or `sqlite3` | `/usr/local/bin/pingaling-helper`; `/etc/pingaling-helper/` (`config`, `token`, `id`, and `trusted` when the command has `--trust`); `/var/lib/pingaling-helper/`; the units in `/etc/systemd/system` (or `/etc/cron.d`) | your watcher (enroll, then the helper and its signature); headscale's debug listener here; your package mirrors, only if it adds a package |
| **Every report** (each minute) | Reading only: `headscale` (or inside its container), `systemctl` and `journalctl` (state, failed units by name), `df`, `free`, `ip`, `ss`, `uname`, `dpkg-query` or `rpm` (versions; update counts from the package lists already here, never refreshed), `tailscale status` and `tailscale ping`, `wg show` (WireGuard), `docker` or `podman` (`ps`, `inspect`, only while container health is on), sshd's own log lines, the temperature | only its own files: `/var/lib/pingaling-helper/` and `/run/pingaling-helper.lock` | your watcher (the report); headscale here (its CLI, its debug listener, its `/health`); your server's public `/health`, through the web server here; your devices (`tailscale ping`, every 5 minutes, when Tailscale runs here); LAN devices you chose to watch (`ping`, `arping`); headscale's sign-in provider's discovery page, every 5 minutes, only when its config sets `oidc.issuer`; from inside an exit node's container, your watcher's `/helper/wayout`, every 5 to 15 minutes, only for approved exit nodes running here in containers; NetBird's or Headplane's page here, when they run here; container registries, only while container health is on (a `HEAD` per image every 6 hours, a `GET` of an image's index at most once a day) |
| **Self-update** (in a report, when your watcher has a newer helper) | `curl`, `openssl` (the signature), `bash -n` | `/usr/local/bin/pingaling-helper` (one rename); `self.json`, `signed.json` | your watcher (`/helper/script.sig`, `/helper/script`) |
| **Nightly backup** (about 3:30 AM) | `sqlite3` (`.backup`, `PRAGMA integrity_check`), `tar` | `/var/backups/pingaling-helper/nightly/` (0700, the newest 14), with a copy of the access rules; `backup.json` | nothing |
| **Uninstall** (`sudo pingaling-helper uninstall`) | `systemctl`; `sysctl` and `ethtool` (the tunes, when they're on) | removes the timers or cron lines and their unit files, `/usr/local/bin/pingaling-helper`, `/etc/pingaling-helper` and `/var/lib/pingaling-helper`; takes off the network tunes as `tune --undo` does (the tune files and `pingaling-udp-gro.service`); **keeps** every backup in `/var/backups/pingaling-helper`, and the other One-tap changes (see [Removing it](#removing-it)) | your watcher (`/helper/goodbye`, so it forgets this helper) |

### When you ask

Each of these runs only when you type it on the server, or when one of your trusted devices signs an ask for it in
the app (see [SECURITY.md](../SECURITY.md#what-only-an-app-signed-ask-can-do)). Each checks first, keeps a way back
where there is one, and checks again after.

| Command (One-tap) | What it runs | What it changes | What it talks to |
|---|---|---|---|
| `update headscale` (Install) | `dpkg -i`, a binary swap, or `docker compose pull` and `up`; `systemctl` | headscale's package, program or image; headscale backed up first to `/var/backups/pingaling-helper/headscale-<version>-<time>/` | headscale's releases on GitHub (the release and its `checksums.txt`), or its image's registry |
| `rollback headscale` (Roll back) | the same | the backup's headscale and database back | nothing |
| `update tailscale` | `apt-get` or `dnf` | the `tailscale` package | Tailscale's package repository |
| `security-updates` | `apt-get` or `dnf` | the OS's security fixes | your OS's mirrors |
| `auto-updates` | `apt-get install unattended-upgrades`; `systemctl` (apt's daily timers) | `/etc/apt/apt.conf.d/20auto-upgrades` (other lines kept) | your OS's mirrors |
| `update docker` | `apt-get` | Docker's packages; the set before, in `docker-was.txt` | `download.docker.com` |
| `update caddy`, `update nginx` | `apt-get`; `caddy validate` or `nginx -t`; `systemctl restart` | the `caddy` or `nginx` package (its config kept); the version before, in `caddy-was.txt` or `nginx-was.txt` | Caddy's apt repository, or nginx.org's |
| `update netbird` | `docker compose pull` and `up`; `sqlite3` | NetBird's own images; its store backed up first to `netbird-<version>-<time>/` | NetBird's image registry |
| `update headplane`, `headplane --undo` | `docker compose pull` and `up`, or `docker create` and `start` | Headplane's container; its config and settings backed up first to `headplane-<version>-<time>/`; then your own `/etc/pingaling-helper/after-update.d/headplane`, if you made one (root's alone) | Headplane's image registry (`ghcr.io`) |
| `update-image <container>` | `docker compose pull` and `up -d --no-deps` | that one service's image; the one before tagged `pingaling-rollback:<project>.<service>` | that image's registry |
| `reboot` | `systemctl reboot` | `reboot.json` | nothing |
| `restart <name>.service` | `systemctl reset-failed`, `systemctl restart` | nothing | nothing |
| `restart-container <name>` | `docker restart` (or `podman`'s) | nothing | nothing |
| `restart-exit <container>` | `docker restart`; `wg` inside it | nothing | your watcher, from inside it (the way out works) |
| `service-restart headscale\|caddy` | `systemctl restart` (or headscale's container); the config checks | if it doesn't come back, the config it last ran well on goes back, and the changed one is kept in `/var/backups/pingaling-helper/<name>-config-<time>` | nothing |
| `free-space` | `apt-get clean`, `apt-get autoremove` (old kernels and libraries only), `journalctl --vacuum-size=200M`, `docker builder prune -f`, `docker image prune -f`, `dpkg --audit`, `du` | frees space; never a volume, a container, or a package your server runs on | nothing |
| `guard-on` | `apt-get install fail2ban` (and `python3-systemd` where SSH logs only to the journal), `fail2ban-client` | `/etc/fail2ban/jail.d/pingaling-sshd.local` | your OS's mirrors |
| `tune speed\|offline`, `tune --undo` | `sysctl`, `modprobe`, `ethtool`, `systemctl` | `/etc/sysctl.d/90-pingaling-speed.conf`, `/etc/sysctl.d/90-pingaling-offline.conf`, `/etc/modules-load.d/pingaling-speed.conf`, `pingaling-udp-gro.service`; `--undo` takes each away, and so does uninstall | nothing |
| `relay refresh-off\|avoid-<n>` | headscale's restart | headscale's config (its relay settings) and `/etc/headscale/derp-avoid.yaml`; the config before kept in `headscale-config-<time>.yaml` | nothing |
| `boot-dns` | `tailscale set --accept-dns=false` | Tailscale's own setting (never `/etc/resolv.conf`) | nothing |
| `backup` (Back up now) | `sqlite3`, `tar` | `/var/backups/pingaling-helper/now/` (the newest 3) | nothing |
| `restore <backup>` (Put back) | `systemctl` (or the container), `sqlite3` | headscale's database; today's kept first in `before-restore-<time>` | nothing |
| `rules --rollback` | `headscale policy check` (and `policy set` when the rules live in the database) | headscale's access rules; today's kept first in `rules-<time>/` | nothing |
| `wake <address>` | `etherwake`, `ether-wake`, `wakeonlan` or `python3` | nothing | one Wake-on-LAN packet on your LAN |
| `keys --remove`, and trusting a device from the app | none | `/etc/pingaling-helper/trusted` | nothing |

Every backup named above sits in `/var/backups/pingaling-helper/` (0700, root's alone) and stays on your server.

## Files

| Path | What |
|---|---|
| `/usr/local/bin/pingaling-helper` | the script |
| `/etc/pingaling-helper/config` | `WATCHER`, `NAME`, `EPSALT`, `METRICS`, `LISTEN`, `KIND` (`deb`, `binary`, `docker`, `compose`, `wireguard`, or `plain`), `CONTAINER` (0644) |
| `/etc/pingaling-helper/token` | this helper's token for the watcher (0600) |
| `/var/lib/pingaling-helper/` | `sessions.json`, `pings.json`, `last.json`, `os.json` (the hourly update count) (0700) |
| `pingaling-helper.service` + `.timer` | in `/etc/systemd/system`; without systemd, `/etc/cron.d/pingaling-helper` |
| `pingaling-helper-backup.service` + `.timer` | the nightly backup, about 3:30 AM server time; without systemd, `/etc/cron.d/pingaling-helper-backup` |
| `/var/backups/pingaling-helper/nightly/` | the nightly backups, one `headscale-<UTC time>.tar.gz` each (0700, root's alone; the newest 14) |
| `/var/backups/pingaling-helper/headscale-<version>-<UTC time>/` | the backup each update makes (0700; 14 days, at most 5) |
| `/var/backups/pingaling-helper/headplane-<version>-<UTC time>/` | the backup each Headplane update makes (1.3.15): its compose files, config and data (0700; the newest 3) |
| `/var/lib/pingaling-helper/latest.json`, `update.json` | the newest headscale your watcher knows, and the last update's result |
| `/var/lib/pingaling-helper/self.json` | the helper's last self-update: when, from and to which version, and why not if it didn't take |
| `/var/lib/pingaling-helper/signed.json` | the newest helper version whose signature checked out here, and when; it never goes down, and a new install command keeps it |
| `/var/lib/pingaling-helper/docker.json` | container health on or off (1.3), each container's restart count and the times it rose, when they were last read |
| `/var/lib/pingaling-helper/job.json`, `job.log` | the last install asked for in pingaling (1.1.1): its id, version, state, step and last words; and what its update printed |
| `/etc/pingaling-helper/id` | this helper's own id (1.3), which every One-tap ask names; not a secret (0644) |
| `/etc/pingaling-helper/trusted` | the devices this server takes One-tap asks from (1.3): their public keys and kinds, 5 at most (0600) |
| `/var/lib/pingaling-helper/hp.json` | Headplane beside headscale, read hourly (1.3.15): how it runs, its version, its image and how that's tagged |
| `/var/lib/pingaling-helper/seen.json`, `acts.json`, `reboot.json` | the ids of the asks taken, each kept until an hour after it ends (each runs once), when each action last ran (the rate limits), a reboot waiting to come back (1.3) |
| `/var/lib/pingaling-helper/warn.json` | how many warnings it wrote each hour of the last day, and when the newest came (1.3.25); a count only, gone after a day with none |

## Commands

```
sudo pingaling-helper report      # build and send the report (what the timer runs)
sudo pingaling-helper --print     # build and print it; sends nothing (1.3.25 may save its memory counter's starting point on this server)
pingaling-helper status           # version, watcher, last send, timer
pingaling-helper version          # pingaling-helper 1.3.25 · ThreeLuckyStars.com
sudo pingaling-helper backup      # back headscale up now, as the nightly timer does
sudo pingaling-helper update headscale [--to X.Y.Z] [--dry-run] [--yes] [--no-backup]
sudo pingaling-helper rollback headscale [--yes]
sudo pingaling-helper update tailscale [--to X.Y.Z] [--yes]   # 1.3: Tailscale's own package only
sudo pingaling-helper update docker|caddy|nginx [--to X.Y.Z] [--yes]   # from each one's own apt repository
sudo pingaling-helper update netbird|headplane [--to X.Y.Z] [--yes]    # their own images, backed up first
sudo pingaling-helper headplane --plan | --undo [--yes]       # Headplane started by docker run
sudo pingaling-helper update-image <container> [--yes]        # a Docker Compose service's image
sudo pingaling-helper security-updates [--yes]                # 1.3: the security fixes only (apt or dnf)
sudo pingaling-helper auto-updates [--yes]                    # apt's unattended-upgrades, switched on
sudo pingaling-helper reboot [--yes]                          # 1.3: then checks it came back healthy
sudo pingaling-helper restart <name>.service [--yes]          # a service in the failed list
sudo pingaling-helper restart-container <name> [--yes]        # a stopped or unhealthy container
sudo pingaling-helper free-space [--yes]                      # apt's cache, old kernels, the journal, Docker's leftovers
sudo pingaling-helper guard-on [--yes]                        # fail2ban's SSH jail
sudo pingaling-helper wake <address> [--yes]                  # Wake-on-LAN, for a device on this LAN
sudo pingaling-helper rules [--rollback [--yes]]              # headscale's access rules: last night's copy back
sudo pingaling-helper restore [<backup> | --undo] [--yes]     # a kept backup back as headscale's database
sudo pingaling-helper keys [--remove <fingerprint>]           # 1.3: the devices One-tap trusts here
sudo pingaling-helper tune speed|offline [--yes]              # 1.3.25: faster networking, or devices offline sooner
sudo pingaling-helper tune --undo speed|offline               # 1.3.25: put Linux's defaults back
sudo pingaling-helper service-restart headscale|caddy [--yes] # 1.3.25: puts its last config back if it won't start
sudo pingaling-helper restart-exit <container> [--yes]        # 1.3.25: an exit node's container
sudo pingaling-helper relay refresh-off|avoid-<n> [--yes]     # 1.3.25: headscale's relay settings
sudo pingaling-helper boot-dns [--yes]                        # 1.3.25: Tailscale stops taking the tailnet's DNS here
sudo pingaling-helper uninstall   # stop it, tell the watcher goodbye, remove every file above but the backups
```

`status` also says whether container health is on and how the last read
went, whether the helper updates itself and how its last
self-update went, when the watcher has a newer helper, and when the watcher
has been answering 404.

## The nightly backup

Each night at about 3:30 AM (server time; a night it was off is caught up at
the next start), `pingaling-helper backup` copies headscale's database with
sqlite3's online backup, so headscale never stops, checks the copy (`PRAGMA
integrity_check`), counts its devices, and writes one `tar.gz` with it,
`config.yaml`, `noise_private.key` and `derp_server_private.key` to
`/var/backups/pingaling-helper/nightly/` (a folder only root can open). It
keeps the newest 14. The backup stays on this server and is never sent
anywhere; the report says only how the last run went. headscale on PostgreSQL
is skipped ("back it up with your own tools"). The installer adds `sqlite3`
the way it adds `jq`. To put a backup back by hand: stop headscale, unpack the
archive, copy `db.sqlite` over headscale's database (and the keys if they were
lost), start headscale.

## Updating headscale

```
sudo pingaling-helper update headscale
```

It updates headscale to the newest patch of the version you run (0.29.5 to
0.29.6), the one your watcher has seen released. A bigger step (0.30) can
change headscale's config, so it takes `--to 0.30.0` and a typed `y` after you
read its notes. Before anything changes it checks that headscale is healthy,
that there is room for a backup, and that headscale's release (and, for a
package, the one you run now, the way back) downloads from GitHub and matches
its checksum; in Docker, that the image is there. Then it stops headscale for a
few seconds and backs up its database, keys and config (new sign-ins wait;
devices stay connected), installs the new one (`dpkg -i`, the program itself,
or the image tag in your compose file), and checks headscale answers, says the
new version and lists every device. If it doesn't within a minute, it puts the
old version and the database back by itself. It says each step as it goes:

```
Backing up headscale 0.29.5 … done (412 KB)
Installing 0.29.6 … done
Checking headscale … healthy: /health answers, all 6 devices listed
headscale 0.29.6 is running. The backup is kept 14 days:
  /var/backups/pingaling-helper/headscale-0.29.5-20261023T154102Z
```

Before it installs, and before anything else here starts headscale again
(Roll back, Restart, Reboot, Update Docker), it reads each relay map your
config lists under `derp.paths` the way headscale 0.27 to 0.29 will as it
starts, since one it can't read stops it (1.3.23): there, readable by
headscale's user, valid YAML, and region keys that are plain numbers (`900:`,
not `"900":`). A bad one stops the step and names the file and its line
(1.3.25): "The relay map /etc/headscale/derp.yaml has region "900" in quotes
(line 2); headscale needs a plain number there, so it won't start." The YAML
itself is checked with what the server already has: mikefarah's `yq` 4
(built on the same YAML parser as headscale), else python3 with PyYAML; with
neither, it says the syntax wasn't checked. It never installs either.

`--dry-run` does every check and download and changes nothing. A container
started with plain `docker run` gets headscale's own commands instead (the
helper can't remake it the way it was made). PostgreSQL: back it up with your own
tools, then add `--no-backup`. `sudo pingaling-helper rollback headscale` puts
back the newest update backup's version and database, after a typed `y` (devices
added since are lost; today's database is kept beside the backup). pingaling shows
the update command with Copy in Upkeep, the last result there, and since 1.1.2
Roll back in one tap (below).

## One-tap Install (1.1.1)

With helper 1.1.1, Upkeep in pingaling also has **Install 0.29.6**. Your iPhone,
iPad or Mac signs the ask with its own key, after Face ID or your passcode, the
same way as every One-tap (below); your watcher keeps it (one at a time) and
hands it to this helper in the answer to its next report, within a minute. The
helper checks the signature first: signed on a device it trusts, for this
helper, for an install of exactly that version, in the last 15 minutes, and
used once. An unsigned ask (from a pingaling before) is refused, with words that
say to update pingaling, so your watcher's key alone can't start one. The helper runs
its own `update headscale --to 0.29.6` as above, apart from the report (its own
`systemd-run` unit, or `setsid` without systemd), and tells your watcher each
step in the update's own words; pingaling shows them as it goes (backing up,
installing, checking) and how it ended. Its output is kept in
`/var/lib/pingaling-helper/job.log`, and `status` says how the last one went.

What it will install is the same as by hand, and nothing else: only headscale's
official release from its GitHub, checked against the release's checksums, and
only a newer patch of the version you run (0.29.5 to 0.29.6). A newer version
(0.30), a downgrade, `--no-backup` or anything else is refused, whatever the
watcher says, so even a signed ask can't make this server run anything else.
A bigger step stays the command to copy, with its notes first. A container
started with plain `docker run` keeps headscale's own commands. An ask the
helper never picks up gives up after 10 minutes, and one it never finishes
reporting on, after 25.

## One-tap Roll back (1.1.2)

After an update, Upkeep in pingaling has **Roll back to 0.29.5**. Your device
signs the ask after Face ID or your passcode, your watcher hands it to this
helper the same way, and the helper checks the signature as an Install's (a
rollback, to exactly that version), then runs its own `rollback headscale --yes`
apart from the report: it keeps today's
database beside the backup, puts back the backup's version and database, and
checks headscale is healthy, telling your watcher each step.

It only ever puts back its own newest update backup, and only while the update
that backup was made for is what runs and went through (after a rollback, or an
update that rolled back by itself, there is nothing to roll back). The ask names
only the version pingaling showed, never a folder or a command, and one for any
other version is refused. A stolen watcher key alone can't start one, and even a
signed ask can, at most, put back the backup this helper made before its last
update. With an older helper, pingaling shows the command to run here instead.

## Smart One-tap (1.3)

Upkeep in pingaling (pingaling Pro) can also ask for **Update Tailscale**,
**Install 4 security fixes** and **Reboot homelab** (only while a reboot is
waiting). Each is the command above, run by this helper apart from the report,
with the same checks as by hand, and each tells your watcher how it goes, step
by step.

These don't rest on your watcher's key. Each ask is signed on your iPhone, iPad
or Mac, with Face ID or the passcode, by a key that lives in that device's
Secure Enclave and never leaves it. This helper checks the signature itself,
against the devices in `/etc/pingaling-helper/trusted`, and only that device's
public key is in there:

- **A new install:** the install command pingaling shows ends in
  `-s -- --trust p256:… --name iPhone`. That's this device's public key, in the
  command's own text, never from the watcher.
- **A helper already installed:** pingaling's Set up One-tap shows the update
  command (a new install command), which carries the key the same way.
- **Another iPhone or iPad:** a device this helper already trusts approves it
  in pingaling, after both screens show the same code. That's a signed `trust`
  ask, checked like the others.

`sudo pingaling-helper keys` lists them; `keys --remove <fingerprint>` takes one
off (a lost phone). From pingaling 1.3.7 (this helper's next version), One-tap
devices in Upkeep lists them too, and its Remove is a signed `untrust` ask for
one fingerprint, checked like the others: the helper takes that key out at once,
but never the last one (that would turn One-tap off, which is set up again only
here; `keys --remove` by hand still can). Its report says it takes these
(`onetap.rm`); with an older helper, pingaling shows the command instead. An ask is refused, in plain words, when its signature
doesn't check out, it was signed by a device not trusted here or for another
server's helper, it's more than 15 minutes old or dated ahead of this clock, or
it was used before; and the action itself checks what you saw still holds (the
Tailscale version, the security count), the system is one it's for, and its
limits for asks from pingaling: 3 reboots a day and none within 15 minutes of a
boot, security updates once an hour (running the commands here by hand doesn't
count toward them). It leaves alone, and pingaling says why: a container, Synology,
Unraid, QNAP, TrueNAS, Proxmox, image-based systems, Alpine and Arch.

So a stolen watcher key can hold an ask back or drop it, and nothing more.

### Update Headplane (1.3.15)

On headscale's server, the helper finds Headplane, headscale's web admin
panel, once an hour (`hp.json`): its version and how it runs (`onetap.hp`:
docker compose, docker run, Podman, Kubernetes, another image, or its own
systemd service built from its source). Nothing is asked of Headplane itself.

`sudo pingaling-helper update headplane [--to X.Y.Z] [--yes]` (and **Update
Headplane** in Upkeep, pingaling Pro) updates Headplane's own image
(`ghcr.io/tale/headplane`) in docker compose, within its minor version (0.8.1
to 0.8.2; a new minor version is read about first and updated by hand, since
Headplane's settings change between those). It backs up its compose file and
config, pulls the new image, copies its data (`hp_persist.db`) with Headplane
stopped, recreates only Headplane's own service (`--no-deps`), then checks it
stays up on the new image, passes Docker's health check and answers on
`/admin/healthz`. If not, it puts the old image, compose file and data back by
itself. A version tag moves in the compose file; `latest` or Headplane's minor
tag moves onto the new image here. headscale, its config and its database are
never touched. Docker run, Podman, Kubernetes, its own service, another image
and a digest or `next` tag are updated by hand. Not tried on a real Headplane
yet.

### Server control (1.3.25)

Upkeep in pingaling (pingaling Pro) can also ask for these, each signed and
checked like the others, each confirmed first, each with its own limit:

- **Faster networking** (`tune speed`): BBR with the fq queue, and UDP GRO
  forwarding on the internet-facing card as Tailscale recommends for exit
  nodes, each in a file of its own and kept across reboots. Only where the
  kernel has BBR. Once in 10 minutes.
- **Show offline sooner** (`tune offline`, headscale's server only):
  `tcp_retries2` 8, so a device that drops off without saying so shows
  offline in about 2 minutes, not 15. The trade: a device whose network drops
  out for over 2 minutes reconnects, which takes a few seconds.
  `tune --undo` takes either away. Nothing restarts.
- **Restart headscale or Caddy** (`service-restart`, systemd only): its config
  checked and kept first; it must answer again (headscale with every device),
  else the config it last ran well on goes back. Devices going out through an
  exit node may lose the internet for about 20 seconds. 3 an hour each.
- **Restart an exit node** (`restart-exit`): the container hosting an exit
  node headscale approved; it must stay up, its tunnel must shake hands and a
  fetch out through it must answer. 3 an hour each.
- **Relay settings** (`relay`, systemd headscale only): stop the relay map's
  refresh (`derp.auto_update_enabled: false`), or leave one of Tailscale's
  relay regions out of the map with a small file headscale reads. Config kept,
  headscale restarted and checked, put back by itself if not. Once in 10
  minutes.
- **The MagicDNS boot trap** (`boot-dns`): `tailscale set --accept-dns=false`
  where Tailscale here takes the tailnet's DNS, then a check names still
  resolve (turned back on if not). It never edits `/etc/resolv.conf`. Once in
  10 minutes.

Its report says which of these this server can take (`onetap.sc`) and when
each last ran from pingaling (`onetap.acts`), so pingaling never offers what
can't work here and says a limit before the tap. SSH and the helper itself are
never touched.

## Updates

Since 1.1.0 the helper updates itself, but only to a helper signed by
pingaling's release key. A watcher alone can never hand it new code. When
your watcher has a newer helper, the next report run:

1. fetches the newer helper's signature (`/helper/script.sig`) and then the
   helper (`/helper/script`) from your own watcher, with its token;
2. checks the signature with OpenSSL 3 against the public keys the helper
   carries (`RELEASE_KEYS`, the same keys as `watcher/release-config.json`).
   The signature covers `pingaling-signed-v1:helper-script`, a newline, then
   the script's exact bytes;
3. checks the new script is a newer version than this one, and not older than
   the newest signed helper this server has seen (`signed.json`, so a watcher
   can't hand it a stale signed release once it has seen a newer one), and
   that it parses (`bash -n`);
4. swaps it in with one rename, still holding the report's lock, so it never
   runs beside an update, a rollback or the nightly backup.

The log says "updated itself from X to Y". If any check fails, nothing is
replaced. The log and `status` say why, it tries again an hour later, and
until then the report stops saying it updates itself, so pingaling offers the
new install command instead.

Servers older than Debian 12 or Ubuntu 22.04 have no OpenSSL 3, and a helper
with no release key in it can't check anything. Those don't update themselves.
When the watcher has a newer helper, `status` says "A newer helper (X) is
available: get a new command in pingaling (Settings › headscale) and run it
here.", the log says it once a day, and pingaling shows it in Upkeep. Running
a new command from pingaling installs the new helper over the old one.

## A removed watcher

When the watcher answers 404 to every report for a whole day (it was removed,
or this helper was replaced by a new install on another server), the helper
stops its own timer (or removes its cron line), logs that once, and `status`
says so. A 200 in between starts the day again. The files stay until
`sudo pingaling-helper uninstall`.

## Removing it

```
sudo pingaling-helper uninstall
```

That stops and removes the timers (or cron lines) and their unit files, tells
the watcher to forget this helper and its data, and deletes the script,
`/etc/pingaling-helper` (the config, the token, the id, the trusted devices and
any after-update step of yours) and `/var/lib/pingaling-helper`. It also takes
off pingaling's network tunes (faster networking and show offline sooner, from
Upkeep) the way `sudo pingaling-helper tune --undo` does: the tune files and
`pingaling-udp-gro.service` go, and Linux's defaults come back. If a step
doesn't take, it says what to run by hand and still finishes. It keeps every
backup in `/var/backups/pingaling-helper` until you remove them, and the other
One-tap changes: updated packages, automatic updates, the SSH guard, the relay
settings and the `pingaling-rollback` image tags. If the watcher can't be reached it still removes everything,
and pingaling shows the helper as quiet until you remove it there (Settings ›
Network › Server helper).

## Tests

From the repo root, on a Mac (its own bash 3.2 and `/usr/bin/jq`) or Linux:

```
bash helper/test/run.sh          # the helper and install.sh, with stand-ins on PATH
node helper/test/digest.mjs      # digests against the watcher's addrKey and digest16
```

`test/stubs/` holds stand-ins for `headscale`, `curl`, `tailscale`,
`systemctl`, `docker`, `nsenter`, `id`, `uname`, `dpkg`, `df`, `apt-get`,
`dnf`, `apk`, `pacman`, `sqlite3` and `wg`, so nothing reaches the network or the system.
`test/fixtures/` is a node list and a node store modeled on headscale 0.29.6,
with documentation addresses only, each package manager's output, and (1.2.0)
`wg show all dump` as wireguard-tools prints it (`wg-dump.tsv` and its
configs in `wireguard/`; every key in them is made up, the SHA-256 of a test
word), and (1.3) what `docker inspect` prints for containers (`docker/`:
healthy, unhealthy, out of memory, stopped on purpose, 200 of them, and
docker's own words for a refused socket and a daemon that isn't running). The
tests move every path the helper touches into a temporary folder with
`PINGALING_HELPER_ETC`, `_STATE`, `_BIN`, `_LOCK`, `_UNITS`, `_CRON` and, for
`install.sh`, `PINGALING_HELPER_ROOT`, the backups with `_BACKUPS`, and the
system files the helper reads with `PINGALING_HELPER_SYS`; real installs never
set them.

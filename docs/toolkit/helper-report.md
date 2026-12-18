# Server helper report

A server helper is a small program on a machine you own. Once a minute it tells your watcher how that machine is
doing. pingaling ships one: `helper/pingaling-helper`, a bash script for Linux servers. This page is its wire format,
so you can write your own for a box the shipped one doesn't run on: a Synology or Unraid NAS, a router, an appliance
with no bash.

The watcher's side lives in `watcher/src/helper.js` (the routes), `receiveReport` in `watcher/src/index.js` (the
report), `watcher/src/vitals.js` (`health`) and `watcher/src/sources/merge.js` (how a report meets the network's own
device list). If this page and the code ever disagree, the code is right and this page has a bug.

## Before you start

**Where a helper works.** A watcher on Cloudflare or on Fly.io that watches a headscale server, a plain WireGuard
server, or a Tailscale or NetBird network. A watcher in Docker that answers only on your tailnet takes no helper:
every `/helper/` route answers `404` there.

**What a helper reports depends on the network.**

| Network | The helper runs on | It reports | The device list comes from |
|---|---|---|---|
| headscale | the headscale server | its devices, by headscale's node ids, and the server's health | headscale's API; the helper adds detail |
| WireGuard | the WireGuard server | its peers and the server's health | the helper alone |
| Tailscale or NetBird | one always-on machine of yours (a *plain* helper) | that machine's health only | the network's API; a plain helper's `nodes` are ignored |

**One helper per watcher.** Enrolling hands out a new token, and the one before it stops working. If pingaling's own
helper is installed, yours replaces it, and the other way around.

**The token is a password.** Send it only to your watcher's own `https://` address.

## 1. Enroll

In pingaling, ask for the helper's install command: Settings › headscale, Settings › WireGuard, or Upkeep on a
Tailscale or NetBird network. It looks like this:

```sh
curl -fsSL https://pingaling.example.workers.dev/helper/Ab3dE5gH | sudo sh
```

The last part of the address (`Ab3dE5gH` here) is a one-time code: 8 letters and digits, good for 24 hours, used up
by one enrollment. Asking for a new command replaces the code. Don't run the command; take the code and enroll:

```sh
curl -fsS -m 30 -H 'content-type: application/json' \
  -d '{"code":"Ab3dE5gH","hostname":"nas-garage","ip":"100.64.0.12"}' \
  https://pingaling.example.workers.dev/helper/enroll
```

`POST /helper/enroll` takes a JSON body of at most 4,096 bytes:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `code` | string | yes | The one-time code. |
| `hostname` | string | no | The machine's name: a letter or digit, then letters, digits, dots and dashes, 63 at most. Anything else is kept as empty. |
| `ip` | string | plain helper | The machine's own address on the tailnet (`tailscale ip -4`, or the NetBird IP). The watcher uses it to find the machine in the device list and name it. Ignored on headscale and WireGuard. |

The answer (`200`):

```json
{
  "token": "EXAMPLE-64-lowercase-hex-characters",
  "epSalt": "EXAMPLE-32-lowercase-hex-characters",
  "name": "nas-garage",
  "watcher": "https://pingaling.example.workers.dev",
  "version": "1.3.25",
  "sha256": "EXAMPLE-64-lowercase-hex-characters"
}
```

| Field | Meaning |
|---|---|
| `token` | 64 lowercase hex characters: your helper's key for every call after this. The watcher keeps only its SHA-256, so it can't show it again. |
| `epSalt` | 32 hex characters: your network's salt for address digests (`ep`, `wk`, below). It never changes for the life of the watcher. |
| `name` | What pingaling calls the machine. On headscale and WireGuard, the server's name. For a plain helper, the device it matched by `ip` or `hostname`, else the hostname, else `this machine`. |
| `watcher` | The watcher's own address. |
| `version`, `sha256` | The version and SHA-256 of pingaling's own helper script that this watcher carries. Yours can ignore them. |

Only enrolling uses up a code; fetching `GET /helper/<code>` (the install script) doesn't. A wrong or used code gets
a plain `404`. Eight wrong codes from one address (an IPv6 address counts by its /64) shut that address out until 15
minutes after its last wrong try. Wrong tokens on the other routes aren't counted.

## 2. Report

```
POST /helper/report
Authorization: Bearer <token>
Content-Type: application/json
```

The body is one JSON object, at most 64 KiB (65,536 characters). Send it once a minute.

**What a report must have:**

- **headscale and WireGuard:** `nodes`, an array of at most 256 devices, each with an `id` and a boolean `online`.
  An empty `nodes` is fine when `health` (or, on WireGuard, `wg`) is there: the watcher keeps the devices it already
  has. pingaling's helper does this when headscale's own list doesn't answer.
- **A plain helper:** `health` with at least one valid field. Its `nodes` are ignored, so send `[]`.

**Everything else is optional.** The watcher ignores fields it doesn't know. A field that breaks its rule is dropped,
not refused, and the rest of the report still counts. Only the shape errors in [Errors](#errors) refuse a report.

### Top level

| Field | Type | Networks | Meaning |
|---|---|---|---|
| `v` | number | all | The format version, `1`. The watcher doesn't check it today; send it anyway. |
| `nodes` | array | headscale, WireGuard | The devices. See [Devices](#devices). |
| `self` | string | headscale | The `id` of the device that is this server, when the server is on its own tailnet. Must be one of `nodes`. |
| `versions` | object | all | Software versions. See [Versions](#versions). |
| `health` | object | all | This machine's health. See [Health](#health). |
| `wg` | object | WireGuard | `{ifaces: [...], read?: false}`: the names of the WireGuard interfaces that are up (at most 8, each 1 to 15 of `A-Z a-z 0-9 _ = + . -`). An empty list means no interface is up, and the server-down alert says so. `read: false` means `wg` didn't answer. |
| `docker` | object | all | The machine's containers. See [Containers](#containers). |
| `gadgets` | object | all | Things on the machine's home network that aren't on the tailnet. See [Gadgets](#gadgets). |
| `update`, `selfUpdate`, `jobs`, `rollback`, `onetap`, `job` | | | One-tap and self-update, spoken only by pingaling's own helper. Leave them out: a helper that claims them gets jobs it can't run. |

### Devices

Each entry in `nodes`:

| Field | Type | Rule | Meaning |
|---|---|---|---|
| `id` | string or number | 1 to 32 of `A-Z a-z 0-9 _ -`. **Required.** | headscale: the node id headscale's API uses (`"3"`; `headscale nodes list --output json` shows it). WireGuard: `p` and the first 16 hex of the SHA-256 of the peer's public key as `wg` prints it (base64). |
| `online` | boolean | **Required.** | headscale: as headscale has it. WireGuard: pingaling's helper says `true` when the last handshake was within 180 seconds. |
| `name` | string | at most 63 characters | The device's name. |
| `user` | string | at most 32 characters | Who it belongs to (the new-device alert names them). |
| `os` | string | a letter or digit, then letters, digits, spaces and `. _ -`; at most 16 | Its OS, as its own client reports it: `iOS`, `macOS`, `linux`. |
| `client` | string | `x.y.z` | Its Tailscale version. |
| `exit` | boolean | read while online | It offers itself as an exit node. |
| `x` | string | an `id` in this report; read while online | The exit node it is using right now. |
| `au` | `true` | read while online | Its Tailscale updates itself. |
| `ep` | array of strings | at most 8 distinct, each 16 lowercase hex | Salted digests of the public addresses it connects from. See [Address digests](#address-digests). |
| `eip` | string | an IP address, at most 45 characters | One public address, for the phone to place on the map. Kept sealed, and only while its digest is in `ep` and the phone hasn't placed it yet. Never send private, CGNAT or tailnet addresses. |
| `net` | object | `{org, city, asn?, lat?, lon?}`; `org` at most 80, `city` at most 48, one of them required | Where it connects from, if your helper already knows. `lat` and `lon` are rounded to 2 decimals. pingaling's helper doesn't send it: the phone looks places up itself. |
| `ping` | object | `{ms, via, pl?}` or `{pl: 100}` | Round trip from this server: `ms` 0 to 60000 (integer), `via` `direct` or `relay`, `pl` packet loss 0 to 100 (percent). `{pl: 100}` alone means no answer. Kept while online. |
| `u` | boolean | read while online | UDP gets out from where it is. |
| `h` | boolean | read while online | Its network is hard to reach directly (hard NAT). |
| `d` | integer | 1 to 99999; read while online | Its home relay (DERP) region. |
| `r` | integer | 0 to 1000; read while online | How many times it reconnected this hour. |
| `wk` | string | 16 lowercase hex | The salted digest of a hardware address this server can wake it at on its own network (for Wake). Never the address itself. |
| `ips` | array of strings | WireGuard only; at most 4 addresses or CIDRs | The peer's allowed IPs. |
| `hs` | integer | WireGuard only; epoch seconds | Its last handshake. Becomes the device's "last seen". |
| `rx`, `tx` | integer | WireGuard only; 0 or more | Bytes received and sent. |

### Address digests

pingaling never stores a public address as it is. A helper sends each one as a digest, and the watcher compares
digests to tell "same place" from "new address".

```
digest = the first 16 hex characters of SHA-256("<epSalt>|<key>")
```

The key is an IPv4 address as written (`203.0.113.7`), or an IPv6 address's /64: its first four groups, lowercase,
leading zeros dropped, `::` expanded (`2001:db8:1234:5678::1` becomes `2001:db8:1234:5678`). With the salt
`0123456789abcdef0123456789abcdef`:

```sh
printf '%s|%s' 0123456789abcdef0123456789abcdef 203.0.113.7 | sha256sum | cut -c1-16
# f6a3504636caad52
```

`wk` and the gadget ids use the same salt and digest. `helper/test/digest.mjs` checks pingaling's helper against the
watcher's own functions; run yours against the same cases.

### Versions

`versions` maps a name to a version string. The watcher drops a leading `v` and any `+build` suffix and keeps a
plain `x.y.z`; anything else, pre-releases included, is dropped. It keeps these names:

| Name | Notes |
|---|---|
| `headscale` | headscale networks only. |
| `tailscale`, `headplane`, `caddy`, `nginx`, `traefik`, `docker`, `netbird` | The software around the server. Send the whole list each time: a name missing from a report is forgotten. |
| `helper` | pingaling's own helper's version. **Leave it out of yours.** The watcher compares it with the helper it carries and offers pingaling's update when yours reads older. Without it, pingaling shows no helper version and offers no helper update; health, devices and alerts work the same. |

pingaling shows these in Upkeep and says when a newer release is out.

### Health

Every field is optional. Times are epoch seconds, memory is MB, and every number is a whole number.

| Field | Type | Meaning |
|---|---|---|
| `boot` | integer | When the machine last started. |
| `bid` | string, 16 hex | This boot's id (pingaling's helper sends the first 16 hex of the kernel's `boot_id`). A new one means a restart, whatever the clock says. |
| `disk` | 0 to 100 | How full the main disk (`/`) is, in percent. 85 or more is trouble. One reading a day also feeds the disk-full forecast. |
| `memTotal`, `memAvail` | 1 to 10,000,000 | Total memory and the memory free for use, in MB. Send both or neither. |
| `updates` | 0 to 100,000 | OS updates waiting. |
| `security` | 0 or more | How many of `updates` are security fixes. Read only with `updates`. |
| `reboot` | integer | A reboot has been waiting since then. |
| `rebootWhy` | string | The package that wants it: 1 to 63 of letters, digits and `_ . + : ~ -`. Read only with `reboot`. |
| `failed` | array of strings | Failed services, names only, at most 10 (each 1 to 80 of letters, digits and `_ @ . : \ -`). `[]` means "this machine has systemd and nothing failed"; leave the field out where there's no service manager to ask. |
| `temp` | 1 to 150 | The hottest temperature sensor, in °C. 80 or more twice in a row raises Too hot; under 75 is back to normal. |
| `thr` | `{uv, now}` | A Raspberry Pi's own word (`vcgencmd get_throttled`): `uv` under-voltage now, `now` throttled now. Both booleans. |
| `clock` | `{sync, ntp}` | Whether the clock is synchronized, and whether time sync (NTP) is on. Both booleans. |
| `fw` | `{by, on}` | The firewall: `by` is `ufw` or `firewalld`, `on` a boolean. |
| `auto` | `{by, on, inst?}` | Automatic security updates: `by` is `unattended-upgrades` or `dnf-automatic`, `on` a boolean, `inst: false` when it is set up but not installed. |
| `smart` | `{none: true}` or `{disks: [...]}` | Disk health, at most 8 disks. Each: `n` the device name (`sda`, `nvme0n1`; 1 to 16 letters and digits), `ok` whether it passes its own check, and optional counts `re` (reallocated sectors), `pend` (pending sectors), `crit` (NVMe critical warning), `used` (percent of rated life used). `{none: true}`: no disk here can say. |
| `ports` | `{pub: [{p, t, d?}]}` | Ports open on a public address, at most 24: `p` 1 to 65535, `t` `tcp` or `udp`, `d: 1` when Docker publishes it. |
| `oom` | `{today, last?, cg?}` | Programs the kernel stopped for lack of memory today: `today` 1 or more, `last` the last one's name (1 to 32 of letters, digits and `. _ : + -`), `cg: true` when it happened inside a container's own memory limit. |
| `ld` | `{p, b?}` | The CPU right now: `p` percent busy (0 to 100), `b` busy since. |
| `cpu` | `{since, pct, top?, tp?}` | **A runaway CPU.** Send it only once the CPU has been 90% busy or more for 15 minutes: the watcher alerts on what it gets. `since` when the run started, `pct` percent busy, `top` the program using the most (1 to 32 of letters, digits and `. _ : + / -`), `tp` its percent. |
| `ssh` | `{pw, root?, guard?}` | SSH settings: `pw` password sign-in allowed (boolean), `root` one of `yes`, `keys`, `commands`, `no`, `guard` one of `fail2ban`, `sshguard`, `crowdsec`, or `false`. |
| `warn` | `{n, at?, j?}` | Warnings your helper wrote to its own log in the last 24 hours: `n` 1 or more, `at` the newest, `j: true` when the system journal keeps them. A count only, never the lines. |
| `ob` | array | Other nightly backups this machine runs, at most 3: `{n, w, at?, ok?}`, `n` its name (1 to 63 of letters, digits and `_ @ . : + -`), `w` `timer` or `cron`, `at` when it last ran, `ok` whether it worked. |
| `backup` | object | The network's own nightly backup: `{at, ok, bytes?, nodes?}` when it ran (`bytes` its size, `nodes` the devices in it), `{at, ok: false, why}` when it failed (`why` at most 160 characters), `{at, skipped: "postgres"}` or `"mysql"` when the database isn't a file the helper backs up, or `{off: true}`. |

**Alerts from health.** Server trouble goes out when `disk` reaches 85%, a disk fails its own check, a service fails,
the kernel stops a program for memory, or the nightly backup fails, and once when it's fixed. Restarted on its own,
Too hot, Runaway CPU and Disk filling also read `health`. Each is a row in pingaling's alert settings, and
[ALERTS.md](../ALERTS.md) lists them all.

pingaling's own helper also sends health fields about headscale and the software beside it. A helper of your own can
leave them out. Each is checked by the function named.

| Field | About | Checked in |
|---|---|---|
| `svc.headscale`, `hsLocal` | headscale's service state, and the status its `/health` answers on the server | `vitals.js` `helperHealth` |
| `images` | running containers whose image has a newer build | `vitals.js` `helperHealth` |
| `hpl` | the Headplane admin panel's state | `vitals.js` `helperHealth` |
| `pol` | headscale's access rules: where they live, a digest, whether headscale accepts them | `vitals.js` `helperHealth` |
| `mdns`, `oidc` | a boot-time DNS trap, and the sign-in provider's reachability | `hstools.js` `healthMdns`, `healthOidc` |
| `ex`, `tl` | exit nodes on the server, and a timeline of server events | `exits.js` `exHealth`, `tlHealth` |
| `derp`, `acme` | the server's own relay, and certificate renewals | `calls.js` `callsHealth` |
| `tn`, `pr`, `bl` | network tuning, Tailscale's peer relay, the nightly backups kept | `control.js` `ctlHealth` |
| `logins` | SSH sign-ins from outside the tailnet, kept sealed | `serverwatch.js` `sshLogins` |

### Containers

`docker` lists the machine's containers for the Container stopped alert. The watcher keeps it only while its answer
says `docker: true` (that alert row is on); otherwise it keeps `{on: false}`, so stop reading containers when the
answer says `false`.

| Field | Meaning |
|---|---|
| `on` | `true` when this machine runs Docker or Podman. `{on: false}` alone otherwise. |
| `read` | `false` when the container engine didn't answer; then `why`: `none`, `denied`, `daemon` or `error`. |
| `rt` | `docker` or `podman`. |
| `n` | How many containers there are in all. |
| `part` | `true` when `cs` lists only some of them. |
| `cs` | At most 256: `{n, s, x?, oom?, r?}`. `n` the name. `s` one of `running`; `unhealthy` (fails its health check); `loop` (3 restarts within 15 minutes; `r` the restarts counted); `stopped` (exited and won't start by itself; `x` its exit code, `oom: true` when it ran out of memory); `off` (stopped on purpose). |

`helper/README.md` spells out exactly how pingaling's helper tells `stopped` from `off`.

### Gadgets

`gadgets` lists things on the machine's own home network (a printer, a camera, a smart plug):
`{n, part?, gs: [{id, ip, name?, up?, ms?, miss?, ago?}]}`, at most 64. `id` is the salted digest of the gadget's
hardware address (as `wk`), `ip` its private IPv4 address, `name` the name the network gives it. The answer's
`gadgets` names the ids you chose to watch in pingaling; ping those once a report and add `up`, `ms` (round trip),
`miss` (misses in a row) and `ago` (seconds since the first miss). Two misses in a row raise Gadget offline.

## How the watcher uses a report

- **headscale.** The device list comes from headscale's API, read every 5 minutes. For each device it lists, a
  helper report under an hour old adds `net`, `ep`, `x`, `ping`, `u`, `h`, `d`, `r`, `os`, `client` and `wk`.
  The API wins on whether a device is online, names, users, exit nodes, key expiry and tailnet addresses. Devices the
  API doesn't list are ignored. When the API's list is over an hour old, the helper's list stands in on its own.
- **WireGuard.** The helper's list is the only one.
- **Tailscale or NetBird.** The devices are the API's. A plain helper adds its machine's health, software and
  containers.
- **Silence.** A helper that hasn't reported for an hour raises a problem in pingaling ("The helper hasn't reported
  for over an hour."). On a WireGuard server, 13 minutes of silence is the server not reporting. During an outage,
  the alert's second line says where it broke from the last report, or that the helper has been silent since when.

The watcher doesn't store every report; its storage has a daily write budget. A change that matters (a device going
on or offline, a version, a failed service, a new address) is stored at once, but no sooner than 50 seconds after the
last write and at most 12 times an hour. Small changes (a ping time, free memory) wait up to 10 minutes. An unchanged
report is stored every 20 minutes (every 10 on WireGuard). Reporting more often than once a minute makes nothing
faster.

## The answer

`200`, JSON:

| Field | Meaning |
|---|---|
| `ok` | `true`. |
| `stored` | Whether this report was written now (see above). |
| `helper` | `{version, sha256}` of pingaling's helper that this watcher carries. |
| `docker` | `true`: send containers. `false`: leave them out. |
| `gadgets` | The gadget ids to ping. |
| `latest` | The newest releases the watcher knows, when it knows them: `headscale`, `tailscale`, `docker`, `caddy`, `nginx`, `netbird`, `headplane`. |
| `soon` | Optional: report again in this many seconds, not at the next minute. Sent while pingaling waits on an approval. |
| `job`, `drop` | One-tap work for pingaling's own helper. Ignore them. |

The answer is data, never a command: pingaling's helper checks every value it acts on, and yours should too.

## Errors

| Status | Body | Why |
|---|---|---|
| `400` | `{"detail":"expected {nodes:[{id,name,online}]}"}` | Not a JSON object; `nodes` isn't an array or lists more than 256; or there's nothing to read (no devices, no valid `health`, no `wg`). |
| `400` | `{"detail":"each node needs an id and a boolean online"}` | A device without a valid `id` or a boolean `online`. |
| `413` | `{"detail":"too large"}` | Over 64 KiB. |
| `404` | `Not found` | A wrong token, a helper that was removed, or a watcher that takes no helper. |

pingaling's helper stops its own timer after a whole day of `404`s. Do the same.

## Removing a helper

`POST /helper/goodbye` with the token: the watcher forgets the helper and what it reported, and answers
`{"ok":true}`. Removing the helper in pingaling does the same from the other side, and the token gets `404` from
then on.

## Versioning

Send `"v": 1`. The format grows by adding fields. A watcher ignores fields it doesn't know and drops values that
break their rules, so a helper that sends what this page lists keeps working as the watcher adds fields.

## A minimal helper

For a machine on a Tailscale or NetBird network (a plain helper): its boot time, disk and memory, once a minute.
Linux with `/proc`, `curl` and `awk`; no `jq`.

Enroll once, and keep the token:

```sh
mkdir -p /etc/my-helper && chmod 700 /etc/my-helper
curl -fsS -m 30 -H 'content-type: application/json' \
  -d '{"code":"Ab3dE5gH","hostname":"nas-garage","ip":"100.64.0.12"}' \
  https://pingaling.example.workers.dev/helper/enroll |
  sed -n 's/.*"token":"\([0-9a-f]\{64\}\)".*/\1/p' > /etc/my-helper/token
```

`/usr/local/bin/my-helper`:

```sh
#!/bin/sh
# Reports this machine's boot time, disk and memory to a pingaling watcher.
set -eu
WATCHER=https://pingaling.example.workers.dev
TOKEN=$(cat /etc/my-helper/token)

boot=$(awk '$1 == "btime" { print $2 }' /proc/stat)
disk=$(df -P / | awk 'NR == 2 { sub(/%$/, "", $5); print $5 }')
total=$(awk '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo)
avail=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)

body=$(printf '{"v":1,"nodes":[],"health":{"boot":%s,"disk":%s,"memTotal":%s,"memAvail":%s}}' \
  "$boot" "$disk" "$total" "$avail")

# The token goes through curl's config on stdin, so it never shows in the process list.
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" |
  curl -fsS -m 20 -K - -H 'content-type: application/json' \
    --data-binary "$body" "$WATCHER/helper/report" > /dev/null
```

Run it every minute:

```
* * * * * /usr/local/bin/my-helper
```

## A full report

A headscale server, `homelab`, on its own tailnet, with Docker. The salt behind the digests is the example one above.

```json
{
  "v": 1,
  "nodes": [
    {
      "id": "1", "name": "macbook-pro", "user": "home", "online": true,
      "os": "macOS", "client": "1.90.4",
      "ep": ["f6a3504636caad52"], "eip": "203.0.113.7",
      "x": "5", "u": true, "h": false, "d": 1, "r": 0,
      "ping": { "ms": 23, "via": "direct", "pl": 0 }
    },
    {
      "id": "2", "name": "iphone", "user": "home", "online": true,
      "os": "iOS", "client": "1.90.4",
      "ep": ["818fcff52c99d3f4"], "eip": "2001:db8:1234:5678::1",
      "u": true, "h": true, "d": 1, "r": 2,
      "ping": { "ms": 61, "via": "relay" }
    },
    {
      "id": "3", "name": "nas-garage", "user": "home", "online": false,
      "os": "linux", "client": "1.88.3",
      "ep": ["0b3e3494f63b5696"], "wk": "5d1c0f9a7e3b2468"
    },
    {
      "id": "5", "name": "office-exit", "user": "home", "online": true,
      "os": "linux", "client": "1.90.4", "exit": true, "au": true,
      "ep": ["11c13b5bdc183748"], "eip": "203.0.113.40",
      "u": true, "h": false, "d": 1, "r": 0,
      "ping": { "ms": 9, "via": "direct" }
    },
    {
      "id": "7", "name": "homelab", "user": "home", "online": true,
      "os": "linux", "client": "1.90.4"
    }
  ],
  "self": "7",
  "versions": { "headscale": "0.27.1", "caddy": "2.10.2", "docker": "28.5.1" },
  "health": {
    "boot": 1765400000,
    "disk": 63,
    "memTotal": 7936, "memAvail": 5120,
    "updates": 4, "security": 1,
    "reboot": 1765700000, "rebootWhy": "linux-image-generic",
    "failed": [],
    "svc": { "headscale": "active" },
    "hsLocal": 200,
    "auto": { "by": "unattended-upgrades", "on": true },
    "fw": { "by": "ufw", "on": true },
    "smart": { "disks": [{ "n": "sda", "ok": true, "used": 12 }] },
    "ports": { "pub": [{ "p": 443, "t": "tcp" }, { "p": 3478, "t": "udp" }] },
    "clock": { "sync": true, "ntp": true },
    "temp": 52,
    "backup": { "at": 1765767600, "ok": true, "bytes": 4194304, "nodes": 7 }
  },
  "docker": {
    "on": true, "rt": "docker", "n": 3,
    "cs": [
      { "n": "headscale", "s": "running" },
      { "n": "caddy", "s": "running" },
      { "n": "uptime-kuma", "s": "stopped", "x": 1 }
    ]
  }
}
```

And the watcher's answer:

```json
{
  "ok": true,
  "stored": true,
  "helper": { "version": "1.3.25", "sha256": "EXAMPLE-64-lowercase-hex-characters" },
  "docker": false,
  "gadgets": []
}
```

`docker: false` here: the Container stopped row is off, so the watcher kept `{on: false}` and the next report can
leave `docker` out.

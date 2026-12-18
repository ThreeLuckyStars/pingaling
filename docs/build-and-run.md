# Build, test and run

How to build the watcher, run every test suite, run a watcher of your own in Docker, and put the server helper on a
server. For how the parts fit together, see [ARCHITECTURE.md](../ARCHITECTURE.md).

## What you need

- **Node 24.** Everything is plain JavaScript on Node's own modules.
- **Nothing to install with npm.** No part has npm dependencies. The only `package.json` files
  (`relay/package.json` and `watcher/node/package.json`) list none, and there are no lockfiles.
- **wrangler**, Cloudflare's command-line tool, on your `PATH` as `wrangler`, for the watcher's build. The build runs
  `wrangler deploy --dry-run`, which bundles the Worker without uploading anything and needs no Cloudflare account or
  login. The bundle is tested with wrangler 4.97.0; another version can bundle a different `dist/watcher.js`.

  ```sh
  npm install -g wrangler@4.97.0
  wrangler --version   # 4.97.0
  ```

- **For the helper's tests:** bash, `jq`, `shasum` and OpenSSL 3. A Mac's own bash 3.2 and `/usr/bin/jq` work.
  Without OpenSSL 3 the self-update and One-tap checks are skipped, and one check of the app's message format is
  skipped without `swiftc`.
- **Docker**, only to build the watcher's image.

## Build the watcher

From the repository root:

```sh
node watcher/scripts/build.mjs
```

It:

1. Writes `fonts.js`, `icons.js` and `helper.js` in `watcher/src/generated/`, from `watcher/assets/` and `helper/`:
   the fonts, the icons, and the helper script with its installer, version and SHA-256.
2. Bundles `watcher/src/main.js` with `wrangler deploy --dry-run --minify -c wrangler.public.jsonc`.
3. Writes `watcher/dist/watcher.js` and `watcher/dist/manifest.json` (version, API contract, cron, SHA-256, size,
   the bindings and secrets a host must provide).
4. Runs the scrub check (`watcher/scripts/scrub.mjs`) over the bundle and holds it under 2 MiB. Either failing exits
   with `1`.

It ends like this:

```
dist/watcher.js <version>: <size> KB, sha256 <first 16 hex>…
unsigned (sign with --sign)
helper <version>: unsigned, so it never updates itself
scrub: clean
```

**Your build is unsigned, and that's expected.** Leave `--sign` off: it signs with pingaling's release key, which
lives only on the maintainers' machine. An unsigned build removes `watcher/dist/manifest.json.sig` and
`watcher/dist/release.json`. One exception: when `helper/pingaling-helper.sig` is pingaling's signature over the very
script in `helper/pingaling-helper` (an official release's helper, unchanged), the build keeps it and says
`helper <version>: signed`. Change one byte of the helper and that line says unsigned. See
[Signed and unsigned](#signed-and-unsigned) below.

After changing anything under `watcher/src/`, `watcher/assets/` or `helper/`, build again: the harness checks that
`watcher/dist/` matches a fresh build of today's source.

## Test

Run from the repository root. Every suite stands in for the services it talks to, so none needs an account,
a server or a key.

| Suite | Command | Needs | Takes |
|---|---|---|---|
| Watcher | `node watcher/scripts/build.mjs && node watcher/test/harness.mjs` | wrangler | seconds |
| Docker launcher | `node --test watcher/node/test/*.test.mjs` | | seconds |
| Release signing | `node watcher/test/release.mjs` | wrangler | seconds |
| Relay | `cd relay && node --test test/*.test.mjs` | | seconds |
| Helper | `bash helper/test/run.sh` | bash, jq, OpenSSL 3, shasum | 15 to 30 minutes |
| Address digests | `node helper/test/digest.mjs` | jq | seconds |

- **The watcher harness** drives the public entry with a fake KV and a fake network, and ends with `ALL OK`. It
  compares `dist/` with a fresh build, so build first, as the command does. A few checks read files that aren't in
  this repository (the iPhone app's sources and the maintainers' own edition) and print `SKIPPED`; that's expected.
- **The Docker launcher tests** skip one check for the same reason.
- **The release tests** make throwaway keys in a temporary folder; no key, real or test, is ever written into the
  repository. The one that builds a real bundle is skipped where wrangler isn't installed.
- **The helper tests** put stand-ins for headscale, curl, systemctl, docker, apt and the rest first on `PATH`, and
  move every path the helper writes into a temporary folder, so they are safe to run anywhere, even as root on a
  server where the helper is installed. `PATH=/path/to/older-jq:$PATH bash helper/test/run.sh` runs them with
  another jq (Debian 12 and Ubuntu 22.04 ship jq 1.6).

## Run a watcher in Docker

The image runs the very same `dist/watcher.js` under Node: SQLite stands in for Cloudflare's KV and a timer for the
5-minute cron. [`watcher/node/README.md`](../watcher/node/README.md) has the full setup, in three ways:

- **With Tailscale Serve**, the way pingaling sets it up: [`watcher/node/docker-compose.yml`](../watcher/node/docker-compose.yml)
  runs a Tailscale container beside the watcher. Serve answers HTTPS on the machine's tailnet name with a real
  certificate, and the watcher answers only on your tailnet.
- **Without Serve**, the watcher serves HTTPS itself with a self-signed certificate. The shipped app can't use it (iOS
  refuses the certificate before the app's pin check runs); it stays for tests.
- **On Fly.io**, set up by the app in your own Fly account.

To run your own build of the image:

```sh
node watcher/scripts/build.mjs
cd watcher && docker build -f node/Dockerfile -t pingaling-watcher:dev .
```

Then follow the Tailscale Serve steps in `watcher/node/README.md` with one change: in `docker-compose.yml`, set the
`pingaling` service's `image:` to `pingaling-watcher:dev`. In short: turn on MagicDNS and HTTPS Certificates for your
tailnet, then

```sh
docker compose up -d && docker compose exec pingaling pair
```

and scan the QR code `pair` prints with pingaling. `docker compose -f watcher/node/docker-compose.yml config` checks
the compose file.

Good to know:

- **The volume `/data` holds your secrets.** `secrets.json` and `kv.sqlite` together can open your network's API key.
  Don't share or sync it.
- **A watcher on your tailnet is limited by being there.** It takes no server helper, its check-in and incoming
  links answer only on your tailnet, and at home it stops when your power or internet does.
- **The image is pinned** to `node:24-slim` by digest, runs as the `node` user, and has its own health check.
- **No updates from the app.** A Docker watcher takes updates as a new image; yours is yours to rebuild.

## On Cloudflare

pingaling creates a watcher in your own Cloudflare account and uploads releases to it through Cloudflare's API.
`watcher/wrangler.public.jsonc` is for building only: it records the shape the app creates (the `pingaling` script,
the `STATE` KV binding, the 5-minute cron and the three secrets), and nobody deploys from it. This repository has no
deploy step for Cloudflare, and the app installs only official signed releases.

## Install the server helper

The helper is a bash script, `helper/pingaling-helper`, that runs once a minute on a Linux server and reports to your
watcher. [`helper/README.md`](../helper/README.md) has everything it does and sends, and
[toolkit/helper-report.md](toolkit/helper-report.md) is its wire format.

**The normal way is from the app.** In pingaling (Settings › headscale, Settings › WireGuard, or Upkeep on a
Tailscale or NetBird network), copy the one-line command and run it on the server:

```sh
curl -fsSL https://pingaling.example.workers.dev/helper/<code> | sudo sh
```

Your watcher serves [`helper/install.sh`](../helper/install.sh) with its own address and a one-time code filled in
(good for 24 hours, used up by one install). The installer:

1. checks it runs as root, on Linux, with curl;
2. enrolls with the watcher at once, which uses up the code;
3. installs jq and bash if they're missing, and sqlite3 where there's a nightly backup to make (apt, dnf, yum, apk
   or pacman);
4. finds what to watch: headscale (its systemd unit or Docker container, and its debug listener), WireGuard, or on a
   Tailscale or NetBird network the machine itself;
5. downloads the helper with its new token and checks its SHA-256 against the one the watcher announced, before
   writing anything;
6. installs `/usr/local/bin/pingaling-helper`, its config in `/etc/pingaling-helper/`, and a systemd timer (or a
   cron entry) that runs it every minute, then sends the first report.

It talks only to your watcher, and to your package manager when something is missing. `sudo pingaling-helper status`
shows what it's doing, `sudo pingaling-helper --print` prints the report it would send without sending it, and
`sudo pingaling-helper uninstall` removes it.

**Changing the helper.** Edit `helper/pingaling-helper` and run its tests. The watcher's build packs the script into
the bundle, and a watcher serves that copy to every server that installs from it. On a server that already runs the
helper you can also put your changed script in place of `/usr/local/bin/pingaling-helper` by hand. A helper that
carries pingaling's release key replaces itself with a newer signed release when its watcher has one, so set
`RELEASE_KEYS=""` in that copy to keep it as it is.

## Your own relay

[`relay/`](../relay/README.md) is the push relay, published so anyone can check that it stores nothing and can't read
an alert. You can run a copy: it is a Cloudflare Worker with no dependencies, and `relay/README.md` lists its settings
and secrets. Copy `relay/wrangler.example.jsonc` to `relay/wrangler.jsonc` and set your own IDs and domain first. pingaling's app only works with the official relay, though. The relay signs each device's ticket with
its own key and pushes with Apple's key for pingaling's app, so a relay of your own can deliver only to an app you
build and sign yourself. A watcher can be pointed at another relay with its `RELAY_URL` setting, for tests.

## Signed and unsigned

Official releases are signed with pingaling's Ed25519 release key. Its public half is in
`watcher/release-config.json` and in the helper's `RELEASE_KEYS` line; the private half never leaves the
maintainers' machine. A copy you build yourself is unsigned. In practice:

- **The helper never updates itself to an unsigned build.** A helper replaces itself only with a newer script signed
  by a key it carries, checked with OpenSSL 3. A watcher whose helper script has no matching signature answers `404`
  for the signature, so helpers that report to it stay as they are until someone runs a new install command.
- **The app installs and updates only official releases.** It checks a release's signature against the release key
  before it uploads anything to Cloudflare. It never uploads a bundle you built.
- **The Docker image runs whatever bundle it was built with.** It checks no signature, which is how a self-built
  image runs your changes.

To sign releases of your own changed copy with your own key, see
[running-a-changed-copy.md](running-a-changed-copy.md).

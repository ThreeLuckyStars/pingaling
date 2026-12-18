# pingaling

[![tests](https://github.com/ThreeLuckyStars/pingaling/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ThreeLuckyStars/pingaling/actions/workflows/ci.yml)
[![shellcheck](https://github.com/ThreeLuckyStars/pingaling/actions/workflows/shellcheck.yml/badge.svg?branch=main)](https://github.com/ThreeLuckyStars/pingaling/actions/workflows/shellcheck.yml)

Made with 💕 by [ThreeLuckyStars.com](https://www.threeluckystars.com) · [Get the app](https://apps.apple.com/app/id6826265589)

**pingaling pings you when things go down.** It watches your headscale, Tailscale or NetBird network, your server
and the devices on it, and tells your iPhone the moment something breaks, then again when it's back.
This repository is everything that runs outside the phone: the watcher, the server helper and the push relay.

<p align="center">
  <img src="docs/img/cockpit-globe.jpg" width="330" alt="The pingaling app's home screen on an iPhone, under the words &quot;Your whole network on one night-sky map&quot;: a globe map with the server in the middle and lines out to each device, each labeled with its name and ping time, then cards for devices online (34 of 37), health (99.99%) and the connection (Wi-Fi, out through an exit node). Demo data.">
</p>

The app is on the App Store: [pingaling for iPhone and iPad](https://apps.apple.com/app/id6826265589).
The app itself is not open source. Everything it installs on your accounts and servers is, and it's all here.

```mermaid
flowchart LR
  app["pingaling app<br/>(your iPhone)"] -- "API, your watcher key" --> watcher["watcher<br/>(your Cloudflare or Docker)"]
  helper["server helper<br/>(your server)"] -- "report, every minute" --> watcher
  watcher -- "checks, every 5 min" --> net["your headscale, Tailscale<br/>or NetBird network"]
  watcher -- "sealed alerts" --> relay["relay<br/>(keeps nothing)"] --> apple["Apple push"] --> app
```

## Check it yourself

- **Tested on every push.** The badges above are the watcher's, the relay's and the helper's test suites, and
  ShellCheck over the helper.
- **The helper's tests don't need your server.** About 2,600 checks run without root, against a fake filesystem:
  stand-ins for headscale, systemctl, the package tools and the rest come first on `PATH`, and every path the helper
  would write lands in a temporary folder.
- **You can see what runs as root.** The helper is the one piece with root on your server, and
  [What runs as root](helper/README.md#what-runs-as-root) lists every command it runs, every file it writes and
  every place it talks to. Nothing goes anywhere you didn't set up.
- **No dependencies, signed releases.** No npm packages, releases signed with one published key and rebuildable from
  this source, and every secret's home in [Who holds which secret](ARCHITECTURE.md#who-holds-which-secret). The full
  model is in [SECURITY.md](SECURITY.md).

## What's in here

| Folder | What it is | Where it runs |
|---|---|---|
| [`watcher/`](watcher/) | The watcher. Checks your network every 5 minutes, keeps its state, serves the app's API and a web page, and sends the alerts. A Cloudflare Worker, or the same bundle in Docker. | Your Cloudflare account, or a computer of yours |
| [`helper/`](helper/README.md) | The server helper. One bash script that reports your server's health to your watcher and runs the One-tap fixes you approve on your phone. Optional. | Your server |
| [`relay/`](relay/README.md) | The push relay. Takes sealed alerts from watchers and hands them to Apple. It can't read them and stores nothing. | pingaling's Cloudflare account |

There is no pingaling cloud. Your watcher runs in your own account, holds only your network's data, and talks to
your network with your own keys. The relay is the one piece pingaling runs for everyone. The words of
every alert reach it sealed; [what it can see](SECURITY.md#your-alerts) is that a push went out, to which push address, and
whether an outage card says down or back up, since when.

## What you can run yourself

- **The watcher, on Cloudflare.** The app installs it into your own free Cloudflare account and keeps it updated.
  You can also build it from this repository and compare it with what the app installed.
- **The watcher, in Docker.** The same bundle on any computer you own, reached over your tailnet, or on Fly.io.
  See [`watcher/node/README.md`](watcher/node/README.md).
- **The server helper.** Installed with one command the app gives you. You can read every line first: it's
  [`helper/pingaling-helper`](helper/pingaling-helper).
- **Your own tools.** Feed alerts in, get them out, or write your own helper: see the [toolkit](docs/toolkit/README.md).
- **A relay.** You can run one to see how it works, but the app only sends through the official one (the relay
  signs with pingaling's Apple push key).

## Quick start

**The normal way:** install the app, pick your network, and let it set up your watcher. Nothing to build.

**Build and test it yourself.** You need Node.js 24 and Cloudflare's `wrangler` (the build uses it to bundle;
nothing is uploaded):

```sh
npm install -g wrangler@4.97.0
node watcher/scripts/build.mjs        # writes watcher/dist/watcher.js (unsigned)
node watcher/test/harness.mjs         # the watcher's tests, against that build
node --test watcher/node/test/*.test.mjs
(cd relay && node --test test/*.test.mjs)
bash helper/test/run.sh               # slow: about half an hour, needs jq and openssl
```

Everything is in [docs/build-and-run.md](docs/build-and-run.md): Docker, installing the helper, and what changes
when a build isn't signed.

## Zero npm dependencies

No `node_modules`, no lockfile, nothing to audit but the code you see. The watcher, the relay and the Docker
launcher use only what their platforms give them (the Workers runtime, Node.js 24's built-ins, `node:sqlite`).
The helper is bash and `jq`. The one outside tool is `wrangler`, and only at build time, to bundle the watcher the
way Cloudflare runs it.

## Security

The short version. The long one, with how to report a problem, is [SECURITY.md](SECURITY.md).

- **The watcher key is the key to your watcher.** Every device you pair holds it, and with it the watcher can
  manage your tailnet (approve routes, make one-time keys, remove devices). Treat it like an admin password.
  Removing a device stops its alerts and ends its sessions; to cut a lost phone off completely, change the key.
- **Sessions are short-lived and bound.** A page or app session ends when you remove its device, sign out
  everywhere or change the key, and the page runs only its own scripts.
- **Alerts are sealed on your watcher** for your devices alone. The relay and Apple carry them without being able
  to read their words.
- **The helper's first install trusts your watcher.** After that, it only updates itself to a script signed with
  pingaling's release key, and the fixes it runs as One-taps are signed on your phone, in its Secure Enclave.
- **The helper sends health, never secrets.** Counts, states and versions; never its node store, keys, tokens or
  your files. When a One-tap fails, up to 20 lines of the failure's own log go to your watcher so the app can explain
  it, scrubbed of keys, tokens, emails and addresses first.

## Signed releases

Official releases are signed with one Ed25519 key, id `be9c2203af8cb95c`. Its public half is in
[`watcher/release-config.json`](watcher/release-config.json) and in the helper (`RELEASE_KEYS`). Each signature
covers `pingaling-signed-v1:<kind>` and a newline, then the file's exact bytes:

| File | Signature | Kind |
|---|---|---|
| `watcher/dist/manifest.json` (names `watcher.js` by SHA-256 and size) | `watcher/dist/manifest.json.sig` | `watcher-manifest` |
| `helper/pingaling-helper` | `helper/pingaling-helper.sig` | `helper-script` |

Check both, from the repository's root:

```sh
node --input-type=module -e '
import fs from "node:fs"; import crypto from "node:crypto";
import { verify, KIND } from "./watcher/scripts/signature.mjs";
const read = (f) => fs.readFileSync(f), sig = (f) => read(f).toString().trim();
const m = read("watcher/dist/manifest.json"), js = read("watcher/dist/watcher.js"), man = JSON.parse(m);
console.log("manifest:", verify(KIND.manifest, m, sig("watcher/dist/manifest.json.sig")) ? "signed" : "NOT SIGNED");
console.log("watcher.js:", crypto.createHash("sha256").update(js).digest("hex") === man.sha256 ? "matches" : "DIFFERS");
console.log("helper:", verify(KIND.helper, read("helper/pingaling-helper"), sig("helper/pingaling-helper.sig")) ? "signed" : "NOT SIGNED");'
```

Then rebuild (`node watcher/scripts/build.mjs`) and `git diff --stat watcher/dist/watcher.js`: no difference means
the signed bundle is this source. Builds made on macOS match byte for byte today; on Linux, the helper's gzip header
records a different OS byte, so the bundle differs there until that byte is pinned.

Your own builds are unsigned. They run fine; the helper just never updates itself to them.

## Toolkit

pingaling talks to more than the app:

- [Incoming alerts](docs/toolkit/incoming-alerts.md): a link any tool can POST to (Uptime Kuma, Grafana,
  Alertmanager, a cron job), and the alert lands on your phone.
- [Check-ins](docs/toolkit/check-ins.md): a link your backups and cron jobs call when they finish. Miss one, get
  pinged.
- [Ping the crew](docs/toolkit/ping-the-crew.md): send alerts on to Slack, Discord, Telegram, ntfy, Pushover,
  Gotify, Home Assistant or any webhook.
- [The helper's report](docs/toolkit/helper-report.md): the wire format, to write your own helper for a NAS, a
  router or anything without bash.

Every alert the watcher can send is in [docs/ALERTS.md](docs/ALERTS.md). How it all fits together is in
[ARCHITECTURE.md](ARCHITECTURE.md), and the house words (tick, spell, mothership) are in
[docs/GLOSSARY.md](docs/GLOSSARY.md).

## Extras

You'll see calls like `extra(env, "...")` and checks like `isPublic(env)` in the watcher. They're the seam for
optional add-ons: code that plugs into the watcher without changing it. The slots are listed in
[`watcher/src/extras.js`](watcher/src/extras.js). None ship here: the public entry (`watcher/src/main.js`) fills no
slot, so no add-on code is in the bundle, and every call through the seam is a no-op. The public build is the whole
watcher.

## Running a changed copy

Fork it, change it, run it. Use your own name and logo, and change the User-Agent the watcher sends to weather and
list services, so a changed copy is never mistaken for pingaling. The details are in
[docs/running-a-changed-copy.md](docs/running-a-changed-copy.md).

## Contributing

Issues and pull requests are welcome, especially "the helper does something odd on my distro". A pull request is
merged only with its contribution grant checked (AGPL-3.0, plus MIT to Three Lucky Stars): see
[CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

pingaling's own code is by [ThreeLuckyStars.com](https://www.threeluckystars.com). It also carries the Michroma and Chakra Petch fonts (SIL Open Font
License), a QR encoder adapted from Project Nayuki's library (MIT), and X4BNet's VPN network list (MIT, with IP data
from IPLocate.io under CC BY-SA 4.0). Every credit, with its license, is in [NOTICE](NOTICE) and
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).

## License

[GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`). If you run a changed watcher for other
people, offer them its source.

One additional term (AGPL-3.0 section 7(b)): copies and changed versions keep the author attribution
"Built on pingaling ⚡ ThreeLuckyStars.com" in the legal notices they display (an About or credits screen, for example). See
[NOTICE](NOTICE).

The pingaling name and logo aren't covered by the license: see [TRADEMARK.md](TRADEMARK.md).

Tailscale is a registered trademark of Tailscale Inc. NetBird is a registered trademark of NetBird GmbH.
Cloudflare is a registered trademark of Cloudflare, Inc. Docker is a trademark of Docker, Inc. "WireGuard" and the
"WireGuard" logo are registered trademarks of Jason A. Donenfeld. Apple, iPhone and iPad are trademarks of Apple
Inc., registered in the U.S. and other countries and regions. App Store is a service mark of Apple Inc. Other names
are the trademarks of their respective owners. pingaling is independent and not affiliated with or endorsed by them
or the headscale project.

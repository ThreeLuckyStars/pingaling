# pingaling watcher on your own computer

The same watcher that runs in a Cloudflare account, run instead on a computer of your own with Docker.
A small Node program stands in for Cloudflare: SQLite for storage, a timer for the
check every 5 minutes, and an in-memory cache.

## With Tailscale Serve (1.3, the way the app sets it up)

A `tailscale/tailscale` container runs beside the watcher and shares its network. Tailscale Serve answers
HTTPS on the machine's own tailnet name, `https://pingaling.<your tailnet>.ts.net`, with a real Let's Encrypt
certificate that Tailscale gets and renews, and passes each request to the watcher over plain HTTP on
127.0.0.1:8080. The iPhone trusts that certificate the way it trusts any website, so the app needs no App
Transport Security exception and the pairing link carries no pin. It works the same on Linux, a Mac with
Docker Desktop and Windows.

`PINGALING_SERVE` is new in 1.3: the published image has it from 1.3.3.
From 1.3 the app offers this setup itself: Where should your watcher live? › On your own computer,
for Tailscale tailnets until headscale 0.30 ships.

1. In your Tailscale admin console, on the DNS page, turn on **MagicDNS** and **HTTPS Certificates**.
2. Make a folder and save [`docker-compose.yml`](docker-compose.yml) in it (the app shows the same file, with Copy):
   ```
   mkdir pingaling && cd pingaling && nano docker-compose.yml
   ```
3. Start it, and scan the QR that `pair` prints:
   ```
   docker compose up -d && docker compose exec pingaling pair
   ```

- **Signing in to your tailnet.** With no auth key, the tailscale container prints a sign-in link
  (`docker compose logs tailscale`) and waits up to 30 minutes for it (`TS_BOOT_TIMEOUT`, Tailscale 1.104 or
  later; the stock 60 seconds is too short to sign in by hand). Or make an auth key in the admin console
  and type it into your own terminal: `TS_AUTHKEY=<your key> docker compose up -d`. Only the first start uses it
  (`TS_AUTH_ONCE`); the login is kept in the `tailscale` volume. Never paste the key into the app or a chat.
- **headscale.** `TS_EXTRA_ARGS=--login-server=https://<your headscale server> docker compose up -d`, then approve
  it with `headscale auth register --auth-id ...` (the register page shows an auth ID, not an mkey). HTTPS
  certificates for headscale tailnets come with **headscale 0.30** (merged Oct 18, 2026 in
  [PR #3554](https://github.com/juanfont/headscale/pull/3554), not released yet; 0.29.7 is the newest). It
  needs `dns.base_domain` to be a public domain you control and a supported DNS provider. Until then the
  Docker watcher is for Tailscale tailnets; `pair` says so when no trusted certificate answers.
- **The machine's name is public.** Every Let's Encrypt certificate goes into public Certificate
  Transparency logs, so `pingaling.<your tailnet>.ts.net` can be looked up by anyone. Tailscale says not to
  turn on HTTPS if any machine name holds something private. The compose file names it `pingaling`; keep it
  plain. (Your tailnet's own name is `tail` and a few random characters unless you picked one.)
- **What `pair` does.** It finds the machine's name through MagicDNS (100.100.100.100), then asks
  `https://<name>/api/v1/hello` with only the public certificate authorities trusted, as the iPhone will.
  The first answer can take a few seconds while Tailscale gets the certificate. No trusted certificate: it
  says to turn on HTTPS Certificates and shows no code. If MagicDNS can't find the name, give it
  yourself: add `PINGALING_URL: https://<name>` under the `pingaling` service's `environment:` in
  docker-compose.yml, run `docker compose up -d`, then pair again. (Set there, the watcher knows it too; `-e` on
  `docker compose exec` reaches only `pair`.)
- **Tailnet only.** Serve answers only on your tailnet (Funnel is off in the serve config), and the watcher
  listens only on 127.0.0.1, where only the tailscale container reaches it. Nothing is published on the
  computer's own addresses. The tailscale container needs `/dev/net/tun` and `net_admin`, as in Tailscale's
  own Docker guide, so the watcher can also reach your tailnet's devices.
- **Update:** `cd pingaling && docker compose pull && docker compose up -d`. **Remove:**
  `cd pingaling && docker compose down --volumes` (devices pair again after a fresh start).

## Without Tailscale Serve

Started without `PINGALING_SERVE`, the watcher serves HTTPS itself on the computer's **tailnet address
only** (Linux with `--network host`), with its own self-signed certificate, and the QR carries that
certificate's pin. The app as built can't use it: iOS refuses a self-signed certificate before the app's pin
check runs (App Transport Security), and the app now says so instead of "isn't the
one in this code". It stays for a build of the app that has the exception, and for the tests.

```
docker run -d --name pingaling --restart unless-stopped \
  --network host -v pingaling:/data ghcr.io/threeluckystars/pingaling-watcher \
  && docker exec -it pingaling pair
```

`--network host` doesn't work on a Mac with Docker Desktop: the container can't see the Mac's tailnet
address. Use the compose file there.

- **Tailnet only.** The watcher answers only on the tailnet (100.64.0.0/10, fd7a:115c:a1e0::/48) and on
  the computer itself. `pair` never offers a LAN address, so the iPhone never asks for Local Network
  access. Not on your tailnet yet? `pair` says so and shows nothing to scan.
- **The QR** carries the watcher's tailnet address, its certificate's pin and the pairing key. Nothing
  else. **`pair --addr <ip>`** adds a tailnet address the container can't see.
- **Port** 8443, or the first free one up to 8453, kept for good. `-e PORT=` picks one.

## On Fly.io (1.3.5, set up by the app)

The app can put the watcher in your own Fly.io account: you paste an organization token from Fly.io's
Tokens page, and it makes an app named `pingaling-<6 letters>` with a shared IPv4 and an IPv6 address, a
1 GB volume, and one always-on Machine (shared-cpu-1x, 256 MB) running this image with
`PINGALING_PUBLIC=fly`. Fly answers `https://<app>.fly.dev` with its own certificate and passes plain HTTP
to port 8080, so the watcher has no certificate or pin of its own, and the QR, when you run `pair` there
(`fly ssh console -a <app> -C pair`), carries that one address.

- **Secrets.** The app makes `WATCHER_KEY`, `SESSION_SECRET` and `KEY_ENC_SECRET` and the id
  `WATCHER_ID`, as it does for Cloudflare, and sets them as the app's Fly secrets. All four or none: a
  start with only some of them stops with an error. They win over `secrets.json`, which the watcher
  writes from them for `pair`.
- **The volume.** Fly mounts a fresh volume owned by root, so the Machine starts the watcher as root, which
  hands `/data` to the image's `node` user and drops to it before anything else runs (`dropRoot`).
- **Reached from anywhere**, like a watcher on Cloudflare: it watches every kind of network, and check-in
  and incoming links work from the internet. The client's address is Fly's `Fly-Client-IP`.
- **Cost.** About $0 a month on Fly's free usage, with a card on file at Fly.
- **Update and remove** happen from the app (a new image on the Machine; Remove watcher deletes the app).

## Both ways

- **At home** it stops when your power or internet does, and it can't tell whether your server answers
  from outside your home. Inside a container the watcher sees its own network, not the computer's, so `pair`
  says "If this computer is at home…" there (it says nothing on a cloud server it recognizes).
- **`pair --new`** makes a new pairing key (devices paired before pair again). **`pair --plain`** prints
  without colors.

## The volume (`/data`)

`secrets.json` (the pairing key and two secrets, made once), `tls/key.pem` and `tls/cert.pem` (without
Serve only; the key never changes, so the pin never does), `kv.sqlite` (the watcher's storage), `run.json`
(the port, and behind Serve the name it found, `serveUrl`), `ready`. Removing the volume starts the watcher afresh: devices pair again.

Keep the volume as safe as your headscale key. `kv.sqlite` holds that key sealed, and `secrets.json`, beside
it, holds what unseals it: anyone with a copy of `/data` has the key. Don't share or sync the volume, and leave
it readable only by its owner (the watcher writes `secrets.json`, `kv.sqlite` and its TLS key 0600; `run.json`
and `ready` hold no secrets).

## Build and test

```
node --test 'watcher/node/test/*.test.mjs'
cd watcher && docker build -f node/Dockerfile -t pingaling-watcher:dev .
docker compose -f watcher/node/docker-compose.yml config   # a lint, with Docker running
```

The image runs `dist/watcher.js`, the bundle the app uploads to Cloudflare, unchanged. Not here yet:
updates the app pushes (`POST /api/v1/update`) and the crash fallback; the image takes its updates as
a new image (Update above).

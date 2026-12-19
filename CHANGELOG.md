# Changelog

What changed in the parts that run outside your phone: the watcher, the server helper and the relay. Each heading
is the app release that brought it. The app keeps your watcher and your helper up to date by itself.

This file starts with the first public release; earlier history isn't published.

## 1.3.8

Watcher 1.3.47, server helper 1.3.25.

**Security**

- **Install and Roll back are signed on your device.** headscale's Install and Roll back now need an ask signed by
  your device's Secure Enclave key, like every other One-tap; the watcher key alone no longer starts them. Turn on
  One-tap for the device first.
- **The installer checks the helper's signature** by pingaling's release key, where the server has OpenSSL 3. Where
  it can't, it says so.
- **The helper never updates itself backwards.** It refuses a signed helper older than the newest one it has seen on
  that server.
- **No writing through links.** Put back, Roll back and the backups never read or write headscale's database
  through a link someone left there, and the relay settings write headscale's config as a new file renamed into
  place.
- **SSH sign-ins come from sshd itself.** A log line any local user could fake no longer counts as a sign-in.
- **More hardening.** A new headscale release's config check runs as headscale's own user. A used ask's id is kept
  until an hour after it ends, however many asks come after it. The installer refuses a line break in anything the
  watcher sends it. Headplane's undo puts back settings only from that update's own backup.
- **Sessions end when they should.** Removing a device ends its sessions, Sign out everywhere ends every one, and
  a new watcher key ends every session made under the old one. A session also ends once its device isn't paired.
  Sessions from before this release keep working until one of those happens.
- **A new one-time key is announced at once** to every paired device, naming the device that asked for it.
- **The page runs only its own scripts**, each by a nonce new for every answer, and on its own https address the
  session cookie is `__Host-pl_session`.
- **A helper can't make up work.** A One-tap set for 3 AM runs only if this watcher queued it from a signed ask,
  and only once; a reboot's quiet window opens only for a reboot the app asked for; and the helper's writes share
  one hourly budget.
- **Your targets reach only allowed addresses** on Docker and Fly.io: Sites & servers and webhooks never reach a
  link-local address or a cloud metadata service, and on a public host nothing private. Calls with your headscale
  key or NetBird token follow no redirects, and answers and public request bodies are read up to a cap.
- **Names from elsewhere are plain text** in alerts, webhooks and the app: no control characters, direction
  overrides or invisible marks.
- **Wrong keys are counted per network** for IPv6 (by the /64), and the right key always gets in.
- **The Node watcher's logs cut secret paths.**
- **Relay:** every rate limit fails closed, an alerts ticket draws on its own purchase's budget, the bundle and
  team IDs are deploy settings (the code carries placeholders), and sandbox tickets without proof are off on the
  live relay.

**New alerts**

- **Exit IP changed:** an exit node starts going out to the internet from a new address. On by default.
- **Exit has no internet:** an exit node on your server stays online but can't reach the internet. Names who
  goes out through it, and a standby exit if you have one.
- **Runaway CPU:** your server stays 90% busy or more for 15 minutes, with the busiest program's name.
- **MagicDNS boot trap:** your server looks names up through the tailnet's own DNS, which can keep headscale from
  starting after a reboot.
- **Sign-in down:** the sign-in provider headscale uses stops answering, so nobody can add a device.
- **Why calls drop:** a device's home relay keeps switching, the way out through your server's exit gets slow,
  your server's own relay can't be reached, and Caddy keeps failing to renew a certificate. The last two are on by
  default.
- **Peer relay:** Tailscale's peer relay on your server starts carrying a new pair of devices, or stops.
- **New device** now says whose device it is when the tailnet has more than one person, and **New address**
  counts a lone exit node and the server as places of their own.

**Alerts and outage cards, fixed**

- **Check now** reads your devices as they are at that moment, not as the last 5-minute check had them.
- **An outage card that starts late** (the phone was asleep or offline) ends at once when its outage is already over, and
  never takes the place of the card that's up now. An exit node's card says when it really came back.
- **An alert that names several exit nodes** counts each one on the widgets.
- **A device that came back for a moment between two checks** shows when it last went off, not the time before.

**One-taps**

- **Tonight at 3 AM:** set One-taps to run at your server's next 3:00 AM. A reboot set with them runs last.
- **Put back a backup:** restore headscale's database from one of the nightly backups.
- **Update Headplane started by `docker run`:** its container is made again from the new image with the settings
  it had, backed up first. `headplane --plan` shows what it would run, and `headplane --undo` puts the version before
  back.
- **Server control:** faster networking, devices marked offline sooner (each with an undo), restart headscale or
  Caddy (its last good config goes back if it won't start), restart an exit node's container, headscale's relay
  settings, and stop Tailscale from taking the tailnet's DNS at boot.
- **Switch to this exit**, and **Rename on server** for a device's headscale name.
- A security run with nothing to install now says so, instead of reporting fixes installed.

**Upkeep**

- **Open ports** names each expected port by what it's for ("6 open, all expected").
- **Backups** lists the nightly backups kept on the server, newest and oldest.
- **Helper warnings** counts the warnings the helper wrote in the last day (the count only, never the lines).
- The server's relays: which home relays your devices use, a relay map that names its bad line, your own relay,
  and Caddy's certificate renewals.
- An exit node on your server is checked on a clock, and the server keeps a short timeline of what happened to it.

**Known issues**

- On Linux, `pingaling-helper --print` saves its memory counter's starting point (`oom.json` in the helper's
  state folder) instead of changing nothing. It's never sent anywhere. The next helper fixes it.
- Where the server's `awk` is GNU awk in a UTF-8 locale, a headscale config that starts with a byte-order mark
  has its first setting missed. The next helper fixes it.

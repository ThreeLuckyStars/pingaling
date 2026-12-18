# Running a changed copy

The watcher, the server helper and the relay are free software under the GNU Affero General Public License, version
3 only ([LICENSE](../LICENSE)). You can change them and run your changes. If you run a changed copy, or share one,
four things need doing. [build-and-run.md](build-and-run.md) covers building and testing.

## 1. Use your own name and logo

pingaling's name and logo are trademarks, and the AGPL doesn't license them; [TRADEMARK.md](../TRADEMARK.md) says
what you may do with them. A changed copy that you share, or run for other people, goes by a name and logo of its
own. One line stays, though: the author attribution the license's additional term asks for (section 7(b), in
[NOTICE](../NOTICE)). Keep "Built on pingaling ⚡ ThreeLuckyStars.com" in the legal notices your copy displays, an About or credits screen for
example, and keep NOTICE with your source. Where it goes beyond that is up to you; pingaling's own watcher pages
happen to show it as a faint last line (`ATTRIBUTION` in `watcher/src/attribution.js`). Your own name goes around
it, never in place of it. The places your name and logo show up:

| Where | What to change |
|---|---|
| The watcher's page | `APP_NAME` (a setting; `pingaling` when unset) and the icon in `watcher/assets/icons/` |
| The helper | Its name and messages in `helper/pingaling-helper` and `helper/install.sh`, its paths (`/usr/local/bin/pingaling-helper`, `/etc/pingaling-helper/`, `/var/lib/pingaling-helper/`) and its systemd units |
| The relay | Its one-line description at `GET /` (`ROOT_TEXT` in `relay/src/index.js`) |
| User-Agents | See the next section |

Some strings name pingaling but are part of how the pieces talk to each other, not branding. Change them only with
everything that reads them, or your copy stops working with what it talks to:

- `app: "pingaling-watcher"` in `GET /api/v1/hello`, and the `pingaling-watcher` header on the API's answers, are how
  a client recognizes a watcher.
- `pingaling/checkin|` and `pingaling/inbox|` go into the digests of existing check-in and incoming links.
  Changing them breaks every link already handed out.
- `pingaling-signed-v1:` starts every signed message. Changing it breaks every signature.

## 2. Change the User-Agent

Services the watcher calls tell clients apart by their User-Agent, which names the client and how to reach whoever
runs it. MET Norway's weather API requires one, and can block a client that leaves it out or asks too much. A
changed copy that still says it's pingaling speaks in pingaling's name: if it misbehaves, the block lands on every
pingaling watcher. Name your own project and your own contact page.

Every User-Agent the watcher sends:

| File | What it sends now | Where it goes |
|---|---|---|
| `watcher/src/weather.js` | `UA`: `Pingaling-watcher/<version>` and pingaling's support page | Weather from MET Norway (`api.met.no`) and the US National Weather Service (`api.weather.gov`). `watcher/src/vpnlist.js` imports the same `UA` for its weekly read of a public VPN address list on GitHub (`raw.githubusercontent.com`). |
| `watcher/src/sites.js` | `UA`: `pingaling-watcher (site check; <support page>)` | Your Sites & servers checks, and their DNS-over-HTTPS lookups at Cloudflare's resolver (`cloudflare-dns.com`) |
| `watcher/src/hooks.js` | `UA`: `pingaling-watcher (alert; <support page>)` | Ping the crew: Slack, Discord, Telegram, ntfy, Pushover, Gotify, Home Assistant and webhooks |
| `watcher/src/config.js` | `ua`: the `UA_NAME` setting, else `pingaling-watcher/<version>` | Everything else: the server checks, the headscale, Tailscale and NetBird APIs, release feeds on GitHub, Tailscale's and Docker's download sites, RDAP domain lookups, Tailscale's security bulletins, the server checks' DNS-over-HTTPS lookups, and the relay |

The first three are constants in the code; change them there. The last can be set without a code change, with
`UA_NAME`. To find them all again after you merge new code:

```sh
grep -rn -i "user-agent\|UA_NAME\|const UA" watcher/src watcher/node
```

The helper and the Docker launcher send no User-Agent of their own (the helper uses curl's default), and the relay
calls only Apple's push and DeviceCheck services.

## 3. Sign with your own release key

Official releases are signed with pingaling's Ed25519 release key. Its public half is listed in three places that
must agree: `watcher/release-config.json`, the helper's `RELEASE_KEYS` line in `helper/pingaling-helper`, and the
iPhone app. The build refuses a helper whose list differs from `release-config.json`'s.

You can't sign with pingaling's key, and the official app accepts no other. If you sign releases of your own changed
copy (so your own helpers update themselves, say), use your own key:

1. **Make a key.** `node scripts/release-key.mjs` writes an Ed25519 key to `~/.pingaling-release/ed25519.pem`,
   encrypted with a passphrase you type twice, readable only by you, and refuses to write it inside the repository.
   It prints the public key (44 characters of base64). Give another file as its argument to keep the key elsewhere.
2. **List it.** Put it in `watcher/release-config.json` in place of pingaling's:

   ```json
   {
     "feed": null,
     "keys": [{ "id": "<first 16 hex of the SHA-256 of the key's 32 raw bytes>", "key": "<the 44-character public key>" }]
   }
   ```

   The build refuses an `id` that doesn't match its key. Put the same key in the helper:
   `RELEASE_KEYS="<the 44-character public key>"` (several keys go space-separated).
3. **Build signed.** `node watcher/scripts/build.mjs --sign` asks for the key's passphrase at the terminal (or reads
   `PINGALING_RELEASE_PASSPHRASE`), then writes `helper/pingaling-helper.sig`, `watcher/dist/manifest.json.sig` and
   `watcher/dist/release.json`. `--key <file>` or `PINGALING_RELEASE_KEY` points at a key somewhere else.

`watcher/scripts/signature.mjs` holds the details: what a signature covers (`pingaling-signed-v1:<kind>`, a newline,
then the file's exact bytes) and how a release is opened and checked. `node watcher/test/release.mjs` tests all of
it with throwaway keys.

Helpers that are already installed trust only the keys they carry. A helper installed from an official watcher
carries pingaling's key and never takes your signed releases; one installed from your watcher carries yours.

## 4. Offer your source to the people who use it

The AGPL has one rule the ordinary GPL doesn't (section 13 of the license). In plain words: **if you change the
watcher, the helper or the relay, and other people use your changed version over a network, you must offer them
its complete source code, under the same license.** That covers hosting watchers for friends or customers, running
one for a team, or offering it as a service. A link that anyone using it can find, such as on the watcher's own
page, is the usual way.

If only you use your changed copy, there is no one to offer it to. Running it unchanged asks nothing more of you,
though pointing people to this repository is a kindness. Sharing a copy (handing out the code or an image you built) needs the source too, as with any
GPL program.

This is a summary, not legal advice; the license's own text is what counts.

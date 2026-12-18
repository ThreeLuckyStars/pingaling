# pingaling relay

**In plain words.** When something breaks, a user's own watcher writes the alert, seals it so only their
iPhone or iPad can open it, and hands the sealed message to this relay. The relay checks the message's
ticket (proof the phone has Alerts), wraps it in a push request signed with pingaling's Apple push key and
passes it to Apple, which delivers it. The relay keeps nothing and can't read the alert. It is the one
service pingaling runs for its users, published here so anyone can check what it does.

It's a small Cloudflare Worker: plain JavaScript, no npm packages, no database, no stored logs.

## What it does

| Route | Who calls it | What happens |
|---|---|---|
| `GET /` | anyone | A one-line description |
| `GET /v1/ping` | the cockpit's Connection test, the app's "Didn't get it?" check | `204`, nothing else |
| `POST /v1/ticket` | the app | Trades Apple's signed purchase (or, for the free first ping, a DeviceCheck token) for a ticket. Purchases are checked offline against Apple's root certificate. |
| `POST /v1/send` | watchers | Up to 10 messages per request (alerts, widget, Control Center and outage-card pushes, renewal nudges, the "Alerts paused" notice). Each one's ticket is checked, then it goes to Apple. One result per message. |

It builds every Apple payload itself, and alert text only ever reaches it sealed. Bad requests are
turned away in the cheapest order: size, JSON, field rules, the ticket's signature, rate limits, and only
then Apple.

## Why it can't read the alerts

Each of a user's devices makes its own 32-byte key and hands it to their watcher once, when it registers.
The watcher seals every alert with that key (AES-256-GCM, `watcher/src/seal.js`) before it sends it, so
what reaches the relay is a sealed string, the watcher's short id, the device's push token and a ticket.
The relay never has a device's key. It puts the sealed string into a notification with the app's generic
words and `mutable-content`, and the app opens it on the device. Outage-card (Live Activity) updates show
only down or back up, since and until when, and when it was last checked; the rest rides sealed the same way.

## What it keeps

Nothing. No KV, D1, R2, Durable Objects or Queues, and `observability` is off in `wrangler.jsonc`. Each
request writes one log line (the route, the status, counts by type and outcome), never a token, ticket, IP
address, receipt or message, and it is seen only by someone watching live with `wrangler tail`. Between
requests it holds only in-memory caches: imported keys and the current Apple sign-in token.

Tickets need no storage either: each is signed with the relay's own key and carries what it needs (the
device, the kind, when it expires), so the relay checks one without looking anything up.

## Rate limits

Cloudflare's Workers Rate Limiting keeps the counters (per location, 60-second windows), not the relay. A
missing or failing limiter fails closed: the message is turned away with `rate_limited`, and the watcher keeps it
and tries again.

| Limit | How many | Counted by |
|---|---|---|
| `SEND_LIMIT` | 30 messages a minute | the ticket's device; widget, Control Center and outage-card pushes also by their own push token |
| `FIRST_LIMIT` | 3 a minute | the device, for the free first ping |
| `NOTICE_LIMIT` | 1 a minute | the device, for the "Alerts paused" notice |
| `TICKET_LIMIT` | 20 a minute | the caller's IP address (IPv6 by its /64), on `POST /v1/ticket` |

The keys carry the environment, so a development (sandbox) ticket never spends a production device's
budget. Before any of these, a body over 16 KB or more than 10 messages is turned away.

## Files

```
wrangler.example.jsonc  the Worker's settings with placeholders: name, vars, rate limits; copy it to
                     wrangler.jsonc and set your own (no account ID, no secrets in either)
wrangler.jsonc       the deploy config with the app's real IDs; kept private, not in the public copy
src/index.js         routes, the 16 KB body limit, the per-message loop, rate limits, the log line
src/apns.js          the Apple push sign-in token (cached 30-minute buckets), one send, Apple's answers
src/ticket.js        making and checking tickets
src/storekit.js      checking Apple's signed purchase: certificate reader, chain to Apple Root CA - G3
src/devicecheck.js   the free first-ping check with Apple's DeviceCheck
src/b64.js           base64 helpers
test/harness.mjs     fake Apple push service, fake DeviceCheck, fake rate limits, test certificates
test/*.test.mjs      the tests
```

## Tests

```sh
cd relay
node --test test/*.test.mjs
```

Node 24, nothing to install. The tests run the Worker's own `fetch` handler with a fake Apple push
service and a fake DeviceCheck; any other network call fails the test, so nothing real is ever
contacted.

## Settings and secrets

Not secrets: the bundle ID, team ID and product ID are plain settings (`vars`) in `wrangler.jsonc`, the
deploy config. The code only has placeholders (`com.example.pingaling`, `TEAMID0000`), so the real ones
must be set there; `test/config.test.mjs` fails if they're missing or still the placeholders. So is
`ALLOW_UNVERIFIED_SANDBOX`, which must stay `"0"` on a live relay. `"1"` lets anyone mint sandbox tickets
with no proof at all (a first ticket without DeviceCheck, an alerts ticket from an Xcode-signed receipt).
To test a development build that way, run a relay of your own (`wrangler dev`) with it on. TestFlight,
App Review and the App Store never need it.

Every rate limit in `wrangler.jsonc` (`SEND_LIMIT`, `FIRST_LIMIT`, `TICKET_LIMIT`, `NOTICE_LIMIT`,
`MINT_LIMIT`, `PURCHASE_LIMIT`) must be bound: a missing or failing one fails closed (`429 rate_limited`
with `retry`) and names itself in the log line as `limit_down=<NAME>`.

Secrets, set with `wrangler secret put <name>` and never in the repo (`.gitignore` blocks `*.p8`):

| Secret | What it is |
|---|---|
| `APNS_KEY_P8` | The Apple push key file's contents (.p8; the full file or just its one-line middle both work) |
| `APNS_KEY_ID` | That key's 10-character ID |
| `DEVICECHECK_KEY_P8` | A key with DeviceCheck turned on (for the free first ping); may be the same push key |
| `DEVICECHECK_KEY_ID` | Its key ID |
| `TICKET_KEY_1` | 32 random bytes, base64url, that sign tickets |

The Apple push key is team-scoped with both environments, Sandbox & Production (Apple offers both only on a
team-scoped key). The relay itself confines every send to the app's own topics.

**Changing the ticket key:** set a fresh value as `TICKET_KEY_2`. New tickets use the highest number; old
ones keep working. After **90 days** (the last old ticket lives 60 days, and the "Alerts paused" notice
rides it 30 more), delete `TICKET_KEY_1`.

## Where it runs

Deploys with the project's account, at `https://pingaling-relay.threeluckystars.com` (the custom domain in
`wrangler.jsonc`, no workers.dev name). Every watcher sends there.

## If the relay is down

Watchers hold their alerts and keep retrying (anything with `retry: true`, any 5xx, a timeout). The
cockpit, Check now, Siri and the map talk to the watcher directly and keep working. Widgets and Control
Center fall back to iOS's own refresh schedule. If the relay's Apple key is broken, every send answers
`503 apns_auth` with `retry: true`; watchers never delete a device over it.

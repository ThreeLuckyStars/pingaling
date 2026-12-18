# Ping the crew

Ping the crew sends pingaling's alerts to the places your people already look: Slack, Discord, Telegram, ntfy,
Pushover, Gotify, Home Assistant, or any webhook. Your watcher posts them itself, from wherever it runs; the relay
isn't involved.

Ping the crew is part of pingaling Pro: the app offers it to Pro. The code is `watcher/src/hooks.js`; it is called
from `fire()` in `watcher/src/index.js`.

## How it works

- **Up to 3 destinations**, added in pingaling under Your alerts › Ping the crew.
- **The same alerts your phone gets.** Each alert row's switch, and Stay quiet, decide for the crew as they do for
  your phone. The crew's copy goes right after the phone's, and a slow or failing destination never holds up your
  phone's alert.
- **The same words.** The title (ending with the alert's emoji) and the message, as on your phone. Times in the words
  are in your watcher's time zone.
- **Not sent:** alerts that came in through an [incoming link](incoming-alerts.md) (so a crew webhook pointed back at
  a link can't loop), and anything from the demo.
- **What you add is a secret.** Webhook addresses, tokens and keys are encrypted in the watcher's storage, apart from
  its settings, and never logged. The watcher's API shows only the host each one posts to. They stay out of backups
  unless you turn on Settings › Backup › Ping the crew; then the watcher hands them to the app, which keeps them in
  your iCloud Keychain, not in the backup file.

## Destinations

| Destination | What you give pingaling | Where it posts |
|---|---|---|
| Slack | An incoming webhook address on `hooks.slack.com` | That address |
| Discord | A channel webhook address on `discord.com/api/webhooks/` | That address |
| Home Assistant | A webhook trigger's address: `https://<your Home Assistant>/api/webhook/<id>` on a public address, or Home Assistant Cloud's on `hooks.nabu.casa` | That address |
| Any webhook | Any `https://` address that passes the rules below | That address |
| Telegram | A bot token from BotFather, and a chat ID (a number, negative for a group, or a public channel's `@name`) | `api.telegram.org`, the bot's `sendMessage` |
| ntfy | A topic (1 to 64 of letters, digits, `-` and `_`), the server (`https://ntfy.sh` unless you run your own), and an access token (`tk_…`) only if the topic needs one | The server |
| Pushover | Your user key and an application token you made for the watcher (30 letters and digits each) | `api.pushover.net` |
| Gotify | Your server's address and an application token | `<server>/message` |

The watcher tells the first four apart by the address: `hooks.slack.com` is Slack, a `discord.com` (or
`discordapp.com`) address under `/api/webhooks/` is Discord, `hooks.nabu.casa` or a path starting `/api/webhook/` is
Home Assistant, and anything else is a plain webhook. Home Assistant gets the plain webhook's JSON; only the name in
the app differs.

**Address rules.** `https://` only, at most 500 characters, no user name or password in it. The host must be a
public name: not an IP address, not a name without a dot, not a private or local name (`.lan`, `.home`, `.test`
included), and not the watcher's own address. That holds wherever the watcher runs, Docker included, so a Home
Assistant or Gotify server needs a public `https://` address. ntfy and Gotify server addresses follow the same rules
(at most 300 characters) and may include a path, for a server behind a proxy.

## What it sends

Every destination gets one `POST` per alert with `Content-Type: application/json` and the User-Agent
`pingaling-watcher (alert; <pingaling's support page>)`.

### Any webhook and Home Assistant

```json
{
  "title": "Server down · homelab 🚨",
  "body": "Not answering since 3:12 AM. Tap to see where it broke.\nServer and relay failed two checks in a row. Last good check 3:11 AM.",
  "type": "server.down",
  "level": "time-sensitive",
  "at": 1792744200000,
  "network": "homelab",
  "state": "down",
  "name": "homelab"
}
```

| Field | Type | Meaning |
|---|---|---|
| `title` | string | The alert's title, ending with its emoji. |
| `body` | string | The message, lines joined with `\n`. |
| `type` | string | What happened, such as `server.down`, `node.offline`, `checkin.late`, `site.down`, `release`. A Send test is `test`. |
| `level` | string | How loud it is on the phone: `time-sensitive`, `active` or `passive`. |
| `at` | number | When, in milliseconds since 1970 (UTC). |
| `network` | string or null | Your network's name, as pingaling shows it. |
| `site` | string | Only for a site alert: the site's id. |
| `state` | string or null | `"down"` when something is wrong, `"up"` when it's fine again, `null` for news (an update, the daily All clear, a test). |
| `name` | string or null | What the alert is about: a device, site, check-in, container or the server. |

`state` and `name` are there so an automation doesn't have to read the title.

| `state` | Types |
|---|---|
| `"down"` | `server.down`, `server.still`, `server.trouble`, `server.hot`, `node.offline`, `node.noexit`, `device.offline`, `device.flap`, `admin.down`, `hp.down`, `container.down`, `container.unhealthy`, `container.loop`, `checkin.late`, `checkin.failed`, `site.down`, `site.slow`, `net.down`, `home.down` |
| `"up"` | `server.up`, `server.healthy`, `server.cool`, `node.online`, `node.exit`, `device.online`, `device.steady`, `admin.up`, `hp.up`, `container.up`, `checkin.back`, `site.up`, `site.fast`, `net.back`, `home.back` |
| `null` | everything else |

Every alert and what sets it off is in [ALERTS.md](../ALERTS.md); the types and their words are `TYPES` in
`watcher/src/alerts.js`.

### Slack and Discord

```json
{ "text": "*Server down · homelab 🚨*\nNot answering since 3:12 AM. Tap to see where it broke.\n…" }
```

```json
{ "content": "**Server down · homelab 🚨**\nNot answering since 3:12 AM. Tap to see where it broke.\n…", "allowed_mentions": { "parse": [] } }
```

Slack's text is cut at 3,000 characters with `&`, `<` and `>` escaped. Discord's content is cut at 2,000, and
`allowed_mentions` keeps a name in an alert from pinging anyone.

### The services

| Service | Body | Loudness |
|---|---|---|
| Telegram | `sendMessage` with `parse_mode: "HTML"`: the title in bold (at most 250 characters), then the message (at most 3,000), link previews off | Quiet alerts go with `disable_notification` |
| ntfy | JSON to the server's root: `topic`, `title` (at most 250), `message` (at most 3,500), `priority`; the access token as `Authorization: Bearer` | `priority` 4, 3 or 2 |
| Pushover | `token`, `user`, `title` (at most 250), `message` (at most 1,024), `priority` | `priority` 1, 0 or -1 |
| Gotify | `title` (at most 250), `message` (at most 3,500), `priority`; the token in `X-Gotify-Key` | `priority` 8, 5 or 2 |

Loudness follows the phone's level: Time Sensitive, then ordinary, then quiet.

## Limits and failures

| | |
|---|---|
| Destinations | 3 |
| Posts | At most 6 per 5-minute check, across all destinations. Past that, the destination's row says "Too many alerts at once: some weren't sent here." |
| Time | 5 seconds per post. Redirects aren't followed. |
| Retries | None. A post that fails is not sent again; the row shows why, in words. |
| Stops | Three rejections in a row stop a destination until a Send test works. For Slack, Discord, Home Assistant and webhooks a rejection is `401`, `403`, `404` or `410`. For Telegram, ntfy, Pushover and Gotify it is any `4xx` but `408` and `429`. |

A webhook receiver should answer `2xx` quickly. The answer's body isn't read.

**Send test** posts one message to one destination: title `Test · homelab`, type `test`, level `active`, `state`
null, and a short friendly line. A test that works brings a stopped destination back.

## A Home Assistant automation

Turn the office lamp red when the server goes down. The webhook trigger must accept calls from outside your home
network, since the watcher posts from the internet:

```yaml
triggers:
  - trigger: webhook
    webhook_id: EXAMPLE-pingaling-crew
    allowed_methods: [POST]
    local_only: false
conditions:
  - condition: template
    value_template: "{{ trigger.json.type == 'server.down' }}"
actions:
  - action: light.turn_on
    target:
      entity_id: light.office_lamp
    data:
      color_name: red
```

Its address for pingaling is `https://<your public Home Assistant address>/api/webhook/EXAMPLE-pingaling-crew`.
Treat the webhook id like a password.

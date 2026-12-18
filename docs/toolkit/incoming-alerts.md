# Incoming alerts

An incoming link lets another tool send an alert to your phone through pingaling: Uptime Kuma, Grafana,
Alertmanager, Home Assistant, Proxmox, a cron job, anything that can make an HTTP request. The tool posts to the
link; your watcher cleans up what it sent and pushes it like any pingaling alert.

The code is `watcher/src/inbox.js`; the route is wired up in `watcher/src/index.js`.

## The link

Add one in pingaling under Settings › Incoming alerts. Give it a name (at most 40 characters; it ends every alert's
title) and, if you like, the tool it's for, so the app shows that tool's setup. A watcher holds up to 10 links.

```
https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123
```

- **The secret is the last part:** 24 letters and digits. pingaling shows the whole link when you add it. The watcher
  keeps only a digest of the secret, so it can never show it again.
- **Anyone with the link can send you alerts.** Keep it out of public repositories and screenshots. If it leaks,
  revoke it in the app and add a new one; the old link answers `404` from then on.
- **Watcher in Docker on your tailnet:** the link works only from your tailnet. A watcher with its own self-signed
  certificate needs curl's certificate pin; the examples pingaling shows under Add include it.
- **Incoming alerts are part of pingaling Pro.** The app offers them to Pro, and the relay pushes them only to a
  device with a Pro ticket.

## Sending

`POST` or `PUT` to the link. Nothing else sends: a `GET` (a chat app previewing the link, say) gets `405`.

| Status | Body | When |
|---|---|---|
| `204` | | Sent. Also when it repeats one sent in the last 10 minutes (see [Limits](#limits)). |
| `400` | `Nothing to say: send a title or a message.` | No title and no message could be read. |
| `400` | `Couldn't read that.` | The body couldn't be read. |
| `404` | `Not found.` | Not a link this watcher has. |
| `405` | `This link takes POST or PUT.` | Any other method. The `Allow` header says `POST, PUT`. |
| `413` | `At most 16 KB.` | The body is over 16 KB. |
| `429` | `This link sends at most 10 alerts an hour. Try again later.` (or the watcher's hourly or daily cap) | Over a cap. `Retry-After` gives the seconds to wait. |

## What it reads

The watcher reads the body in this order and takes the first that fits.

1. **JSON** (a `Content-Type` with `json` in it, or a body that starts with `{`), one object:
   - **Uptime Kuma**, when it has `heartbeat` and `monitor` objects.
   - **Alertmanager and Grafana**, when it has an `alerts` array and `commonLabels` or `commonAnnotations`.
   - **Anything else**, by the [field names](#field-names) below.
2. **A form** (`application/x-www-form-urlencoded`): a `data` field holding JSON (Uptime Kuma's form preset) is read as
   JSON; otherwise the form's fields are read by the same field names.
3. **Plain text**, for any other type: the whole body is the message. The title comes from the `Title`, `X-Title` or
   `T` header, or `?title=` on the link; the priority from the `Priority`, `X-Priority` or `P` header, or
   `?priority=`. That's ntfy's way, so a tool that can post to ntfy can post here.

`?title=` on the link also fills in a title that a JSON or form body left out.

> **curl's `-d` sends a form.** Without a `Content-Type` of its own, `curl -d 'Backup failed'` arrives as a form
> whose only field is named `Backup failed`, with nothing in it, and gets `400`. Send plain text with
> `-H 'Content-Type: text/plain'`, or send JSON.

### Field names

Each value can be a string or a number. The first field present wins.

| Part | Read from |
|---|---|
| Title | `title`, `subject`, `summary`, `alertname`, `event`, `name`, `heading` |
| Message | `message`, `body`, `text`, `msg`, `description`, `content`, `details`, `detail`, `value` |
| Good news | `status`, `severity`, `level`, `state` or `type` holding one of `up`, `ok`, `okay`, `resolved`, `recovered`, `recovery`, `success`, `succeeded`, `healthy`, `online`, `good`, `info`, `information`, `notice`, `normal`, `clear`, `cleared`, `pass`, `passed` (any case); or `priority` of `1`, `2`, `min` or `low` |

Good news arrives as a quiet alert. Everything else is an ordinary alert.

### The tools it knows

| Tool | Title | Message | Good news |
|---|---|---|---|
| Uptime Kuma | `Down · <monitor>`, `Up · <monitor>`, `Pending · <monitor>` or `Maintenance · <monitor>` (`Alert · <monitor>` for any other status) | the heartbeat's message | Up and Maintenance |
| Alertmanager, Grafana | `Firing · <summary>` or `Resolved · <summary>` (the common `summary` annotation, else the `alertname` label, else the first alert's summary), with ` (n)` when several alerts fire together | the common description, else the first alert's description or summary | Resolved |

For these two, the monitor's or the alert's name keys the alert, so on your Lock Screen an Up replaces its Down.
Alerts from anything else stand on their own. Uptime Kuma's Test button sends no monitor; its message still comes
through by the field names.

### Cleaning

- The title is one line of at most 80 characters.
- The message keeps at most 4 lines and 400 characters.
- Anything cut ends with `…`.
- Emoji, invisible characters and control characters are removed. pingaling adds its own emoji.

## What your phone shows

The tool's title, then the link's name, then 📥 (✅ for good news); the message below.

```
Down · Shop · Uptime Kuma 📥
connect ECONNREFUSED 192.0.2.10:443
```

With no title, the link's name is the title. Incoming alerts go out like any pingaling alert: the Incoming row's
switch in your alert settings applies, and while Stay quiet is on an incoming alert is kept in the link's recent list
but not pushed. They are never passed on to [Ping the crew](ping-the-crew.md), so a crew webhook pointed back at a
link can't loop.

## Limits

| Limit | How much |
|---|---|
| Body | 16 KB |
| The same alert again | Said once in 10 minutes. The same title, message and level for the same thing answers `204` and sends nothing. |
| Per link | 10 alerts an hour |
| Per watcher | 20 alerts an hour and 50 a day, across all links |
| Links | 10 per watcher |

Good news that closes a problem (an Up after its Down, from Uptime Kuma or Alertmanager) gets past the per-link and
hourly caps, so a Down is never left standing. The daily cap still holds. When a cap holds alerts back, the link's
row in pingaling says so.

## Examples

### curl

Plain text, with a title:

```sh
curl -fsS -m 10 -H 'Content-Type: text/plain' -H 'Title: Backup failed' \
  --data-binary 'The nightly backup on nas-garage stopped at step 3.' \
  https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123
```

JSON:

```sh
curl -fsS -m 10 -H 'Content-Type: application/json' \
  -d '{"title":"Disk almost full","message":"nas-garage is at 91%.","severity":"warning"}' \
  https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123
```

At the end of a backup script:

```sh
LINK=https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123
if ! /usr/local/bin/backup.sh; then
  curl -fsS -m 10 -H 'Content-Type: text/plain' -H 'Title: Backup failed' \
    --data-binary "backup.sh on $(hostname) exited with an error." "$LINK" > /dev/null
fi
```

To hear about a job that silently stops running, use a [check-in](check-ins.md) instead.

### Uptime Kuma

Settings › Notifications › Setup Notification:

- **Notification Type:** Webhook
- **Post URL:** your link
- **Request Body:** Preset - application/json

### Grafana

Alerting › Contact points › Add contact point:

- **Integration:** Webhook
- **URL:** your link
- **HTTP Method:** POST

Grafana's webhook is read the Alertmanager way above: `Firing · <summary>` and `Resolved · <summary>`.

### Prometheus Alertmanager

```yaml
receivers:
  - name: pingaling
    webhook_configs:
      - url: https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123
        send_resolved: true
```

### Home Assistant

In `configuration.yaml`:

```yaml
rest_command:
  pingaling:
    url: "https://pingaling.example.workers.dev/in/EXAMPLEexampleEXAMPLE123"
    method: POST
    content_type: "application/json"
    payload: '{"title": {{ title | tojson }}, "message": {{ message | tojson }} }'
```

Then from an automation or script:

```yaml
action: rest_command.pingaling
data:
  title: "Garage door open"
  message: "It has been open for 30 minutes."
```

### Proxmox VE

Datacenter › Notifications › Add › Webhook:

- **Method:** POST
- **URL:** your link
- **Header:** `Content-Type: application/json`
- **Body:**

  ```json
  {"title": "{{ escape title }}", "message": "{{ escape message }}", "severity": "{{ severity }}"}
  ```

Proxmox's `info` and `notice` arrive as quiet alerts; `warning` and `error` as ordinary ones.

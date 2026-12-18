# Toolkit

Feed pingaling from your own scripts, or write your own helper. Each page is complete enough to build against
without reading the watcher's code.

| Page | Direction | Use it when |
|---|---|---|
| [Incoming alerts](incoming-alerts.md) | Your tool → your phone | Something else already knows what's wrong (Uptime Kuma, Grafana, Alertmanager, Home Assistant, Proxmox, a script) and you want its alerts on your phone alongside pingaling's. |
| [Check-ins](check-ins.md) | Your job → your phone, when it goes quiet | A job runs on a schedule (a backup, a cron job, a sync) and you want to hear when it fails or stops running. |
| [Ping the crew](ping-the-crew.md) | pingaling → your people | Others should see pingaling's alerts too: Slack, Discord, Telegram, ntfy, Pushover, Gotify, Home Assistant or your own webhook. |
| [Helper report](helper-report.md) | Your server → your watcher | You want to report from a server the stock helper doesn't fit, or rewrite the helper in another language. |

## Which one?

- **An alert that has words to say:** incoming alert. **A job that should have run:** check-in. A failed run can do
  both: `/fail` on its check-in, plus an incoming alert with the reason.
- **Alerts out to other places:** Ping the crew. Incoming alerts aren't passed on, so the two never loop.
- **Your server's health and your devices' addresses:** the helper. The stock one, `helper/pingaling-helper`, covers
  headscale, plain WireGuard, and any always-on Linux machine on a Tailscale or NetBird network; write your own only
  if it can't run where you need it.

## Good to know

- **Links are secrets.** Incoming and check-in links end in a 24-character secret, and a helper's token is a password.
  Your watcher keeps only digests of them and can never show them again. Revoke a link in the app if it leaks.
- **Everything goes to your own watcher,** on your own Cloudflare account (or Fly.io, or your own Docker host). The
  examples use `https://pingaling.example.workers.dev`; put your watcher's address there.
- **A watcher in Docker on your tailnet** answers only on your tailnet: incoming and check-in links work from
  machines on it, and it takes no server helper.
- **pingaling Pro:** Incoming alerts, Check-ins and Ping the crew are part of pingaling Pro, offered in the app.
- **What happens to each alert,** and the words it uses, is in [ALERTS.md](../ALERTS.md).

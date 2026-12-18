# Watcher API v1 fixtures

One JSON answer per endpoint of the watcher's API (`/api/v1/*`), demo data only. The
watcher's harness (`watcher/test/harness.mjs`, pub-11, and pub-23 to pub-28 for watcher 1.0.7's) checks
that every live answer carries every key its fixture has. The app's Swift decoder tests can decode the same
files. Watcher 1.0.7 added `server.json` (PUT and DELETE `/api/v1/server`), `geo.json` and `geo-post.json`
(GET and POST `/api/v1/geo`; the POST's answer lists `skipped` keys), `demo-outage.json`
(`backAfter` a whole minute, 60-120 s after `startedAt`), and `server` and `title` in `network.json`.
Watcher 1.0.8 added `uptime.json` (`GET /api/v1/uptime`, the Uptime sheet: 30 days, outages, streak,
Response time per check and span) and `upkeep.items` in `state.json` (Upkeep's rows with what's new,
release notes and the Install it yourself commands); pub-37 checks both against the page's own words.
Watcher 1.0.9 added `label`, `msg` and a9's `watching` in `alerts.json`; `client`, `udp`, `hardNat` and
`place.asn` in `devices.json`; `failingSince`, `admin` and `viewer.conn` in `state.json`; `server.org` in
`network.json`; pub-38 checks them.

Helper 1.1.0 added `vitals` in `uptime.json` (the server's own health atop the Uptime sheet, null without
a server helper) and `upkeep-server.json`: `/api/v1/state`'s `upkeep` with `server`, `issue` and `reboot`, which are
there only while a helper reports the server's health; pub-43 checks both. Its headscale item shows
`byHelper`, the helper's update command and its last result (pub-45).

Watcher 1.0.12 added, per node in `devices.json`: `ping` (`{ms, via}` or null: the server's round trip, from the
server helper), `derp` and `relayName` (the relay it would use, the page's name for it), `exitVia` (the exit node it
goes out through), `reconnects` (this hour) and `mothership` (the server's own node). `network.json`'s `server` may
have `source: "self"` (the mothership's own place).

Watcher 1.3.4 added `ignored` in `upkeep-server.json` (the services ignored on this server), and `quiet` and
`ignored` in `uptime.json`'s `vitals` (the failed units it mutes); the Services row's `units` is checked in pub-104.

Watcher 1.3.7 added `weather.json` (`GET /api/v1/weather?places=…&source=…`): each asked place's reading,
keyed by the place as asked, from the NWS (`forecast`, `isDaytime`) or MET Norway (`symbol`); pub-106 checks it.

Watcher 1.3.31 (helper 1.3.15) added `tempC`, `throttled` and `underVoltage` in `uptime.json`'s `vitals`: the
server's hottest thermal zone in whole degrees C, and a Raspberry Pi's own throttled-now and under-voltage-now
(each null where the helper doesn't say: most VMs have no thermal zone, and only a Pi has `vcgencmd`); pub-137
checks them.

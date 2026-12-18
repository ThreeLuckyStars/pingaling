// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The alert table. The personal edition uses today's, word for word,
// from the classic extra. The public one is the Alerts sheet's rows on today's ids,
// with the app's alert wording: every title keyword first, then the name, joined by
// " · ", and ENDING with its emoji, never starting with one; bodies carry no
// emoji. Rows keep today's ids so settings, state and tests carry
// over.
//
// buildEvent() turns what a check found (`data`, from the call sites in
// index.js) into one alert event, which fire() hands to the
// app channel (appchan.js). The event's title and body are the app's words in the
// watcher's zone and clock; the relay side seals them again per device in
// that device's zone, from the same `type` and times.
import { on } from "./extras.js";
import { conf, nbOwnServer, plainKind, serverless } from "./config.js";
import { idList } from "./ids.js";
import { cleanLines } from "./plain.js";
import { clockText, dateText, durText, namesText, rangeText } from "./time.js";
import { addDays, localParts, weekdayOf } from "./time.js";
import { everyText } from "./checkins.js";
import { SLOW_MS, isSaysWhy, msText } from "./sites.js";
import { DISK_WARN, FILL_ALERT_DAYS, HOT_C, fahrenheit, fillLine, fillRate, troubleLines } from "./vitals.js";
import { LOOP_MIN, LOOP_N } from "./docker.js";
import { gadgetEmoji } from "./gadgets.js";
import { CPU_BUSY, CPU_GAP_H, CPU_RUN_MIN } from "./serverwatch.js";
import { CALLS_TYPES, FLAP_N, FLAP_ROW, OWN_RELAY_ROW, PATH_CHECKS, PATH_MS, PATH_ROW, RENEW_ROW, callsSamples } from "./calls.js";
import { SIGNIN_MIN } from "./hstools.js";
import { EXITS_ON, EXITS_ROW } from "./exits.js";

const DAY_S = 86400;
// a23 (1.3.2): the minutes its words and its row's name promise (3 checks in a row, index.js RELAY_CHECKS).
export const RELAY_MIN = 15;
// 1.3.4: a24's drops in an hour and the hours between its alerts for one device (index.js checkFlaky);
// a26's loss it alerts at (40%, 2 of the helper's 5 probes; a single lost probe is noise), and the
// minutes it has to last (index.js checkLoss: every box reading over that span, at least 2).
export const FLAKY_DROPS = 4;
export const FLAKY_QUIET_H = 6;
export const LOSS_PCT = 40;
export const LOSS_MIN = 15;
// A lossy reading: LOSS_PCT% or more, but not 100 (no answer at all: off or asleep, not packet loss).
export const lossy = (pl) => Number.isInteger(pl) && pl >= LOSS_PCT && pl < 100;
// 1.3.7 (a37, Exit node slow; exitslow.js checkExitSlow): an exit node's round trip from the server is slow at SLOW_X
// times its own typical and SLOW_PLUS_MS over it, both; said once it has stayed so SLOW_MIN minutes (every helper
// reading over that span, at least 2, as a26's).
export const SLOW_X = 2;
export const SLOW_PLUS_MS = 40;
export const SLOW_MIN = 10;
// 1.3.39 (one blip was said as Exit node slow and Packet loss in one tick, and a shaky link again every 30-45
// minutes): a23's, a26's and a37's repeat limits, not their timing (RELAY_MIN, LOSS_MIN, SLOW_MIN and the readings they
// count stay). A spell said ends only after CONN_GOOD good readings in a row (it was one), and one device gets at most
// one push from the three in CONN_QUIET_H hours (as a24's FLAKY_QUIET_H). The demo keeps one reading and 5 minutes, so
// a reviewer's next "Demo: network trouble" still shows it.
export const CONN_GOOD = 3;
export const CONN_QUIET_H = 6;
export const connGood = (demo) => (demo ? 1 : CONN_GOOD);
// 1.3.25 (Home alerts): the minutes every device of a place must stay off for a27's Internet
// down (index.js checkHome).
export const HOME_OFF_MIN = 5;
// The networks whose devices' public addresses the watcher sees (`ep`): headscale through its server helper, and a
// Tailscale tailnet; the demo for its rows (its made-up devices have none, so it never alerts). Not NetBird, WireGuard
// or sites only.
const HOME_KINDS = new Set(["headscale", "tailscale", "demo"]);
// 1.3.8, a41 Exit IP changed (exitip.js): whether its row starts on: on by default, for
// everyone who hasn't switched it themselves.
export const EXITIP_ON = true;
export const EXITIP_ROW = "a41";

// The Alerts sheet's rows in its order (the server's three, then the
// devices', then upkeep and the rest). `label` is the row's name on the sheet, with
// {name} the server's name and {host} its address; "name" stands for a
// device, as the sheet shows it. `sched` is the kind of schedule a row has,
// the value its default. `picks`: the row watches devices (a9), every exit
// node until a list is saved. `needs`: what a row needs to apply: a
// server of the user's (not a Tailscale tailnet), an admin page the server
// answers at (a4, the admin check), and/or a device list (headscale with a
// key, the helper, or Tailscale), a check-in link (a15), a site or server
// to watch (a16, a17), or a server helper that reports the server's health (a19).
export const PUBLIC_ALERTS = [
  // `wg`: the row's words on a plain WireGuard server (1.2.1, rowLabel and rowMsg): nothing there answers the
  // internet, so its helper's report is the check, and the words say so.
  { id: "a1", label: "Server down · {name}", emoji: "🚨", level: "time-sensitive", needs: ["server"], aria: "Server down alerts",
    msg: "When the server fails two checks in a row, about 10 minutes apart.",
    wg: { msg: "When the helper on {name} stops reporting for about 15 minutes, or says WireGuard isn't running there." } },
  { id: "a2", label: "Still down · {name}", emoji: "⏳", level: "active", sched: "interval", schedval: "30 min", needs: ["server"], aria: "Still down reminders",
    msg: "A reminder while it stays down, with how long it has been.",
    wg: { msg: "A reminder while it stays that way, with how long it has been." } },
  { id: "a3", label: "Back online · {name}", emoji: "✅", level: "passive", needs: ["server"], aria: "Back online alerts",
    msg: "Once, when it answers again, with how long it was down.",
    wg: { msg: "Once, when the helper reports again, with how long it was quiet." } },
  // The personal edition's admin down and back, for everyone: one alert, no
  // repeats, judged only while the server answers.
  { id: "a4", label: "Admin down · {name}", emoji: "🖥️", level: "active", needs: ["server", "admin"], aria: "Admin down alerts",
    msg: "When the admin page fails two checks in a row, and once when it's back. Devices keep working without it." },
  // 1.1: the server's own trouble, from its helper's
  // report (vitals.js serverTrouble): only once a helper reports health.
  // `msg` names the server ({name}, rowMsg).
  { id: "a19", label: "Server trouble · {name}", emoji: "⚠️", level: "active", needs: ["server", "helper"], aria: "Server trouble alerts",
    msg: `When {name}'s disk passes ${DISK_WARN}% or fails its own health check, a service stops, the kernel stops a program for memory, or a nightly backup fails, and once when it's fixed.`,
    // A plain helper's machine (1.3.26): no nightly backup there.
    box: { msg: `When {name}'s disk passes ${DISK_WARN}% or fails its own health check, a service stops, or the kernel stops a program for memory, and once when it's fixed.` } },
  // 1.3 (docker.js): container health from the helper, off until switched on (container names then leave the
  // server for the watcher). Only once a helper reports, and only to an app that knows it (ROW_KNOWS).
  { id: "a20", label: "Container stopped · name", emoji: "🛑", level: "active", on: false, needs: ["helper"], aria: "Container alerts",
    msg: `When a container on {name} stops on its own, fails its health check, or restarts ${LOOP_N} times in ${LOOP_MIN} min, and once when it's running again. Containers stopped on purpose don't count.` },
  // 1.3.31 (pingaling Pro, as a23 and a26), from the helper's report (helper 1.3.15), only to an app that knows app136
  // (ROW_KNOWS); off until switched on. a29: an SSH sign-in from outside the tailnet (index.js checkSsh), one from a
  // private address said as the local network's. a30: the server booted again (a new boot id) when pingaling didn't
  // ask (no reboot from Upkeep, no Stay quiet window around it; index.js checkRestart). a32: the server's temperature
  // at HOT_C or more on 2 readings in a row, or a Pi throttling, and once when it's back to normal (index.js checkHot).
  { id: "a29", label: "SSH sign-in · {name}", emoji: "🔑", level: "active", on: false, needs: ["server", "helper"], aria: "SSH sign-in alerts",
    // 1.3.39: only a user or address not seen in 30 days, at most one alert an hour (index.js checkSsh); the old words
    // (`was`) read as the default, so a saved copy shows these.
    msg: "When someone signs in to {name} over SSH from outside your {net} as a user, or from an address, it hasn't seen in 30 days: who, from where, and with a key or a password. At most one alert an hour. One from your local network counts too, and says so.",
    was: ["When someone signs in to {name} over SSH from outside your {net}: who, from what address, and with a key or a password. One from your local network counts too, and says so.", "When someone signs in to {name} over SSH: who, from what address, and with a key or a password. One from your local network or over WireGuard says so."],
    wg: { msg: "When someone signs in to {name} over SSH as a user, or from an address, it hasn't seen in 30 days: who, from where, and with a key or a password. At most one alert an hour. One from your local network or over WireGuard says so." } },
  { id: "a30", label: "Restarted on its own · {name}", emoji: "🔄", level: "active", on: false, needs: ["server", "helper"], aria: "Restarted on its own alerts",
    msg: "When {name} restarts without pingaling asking: a power cut, a crash or its host restarting it. Not a reboot from Upkeep or during Stay quiet." },
  { id: "a32", label: "Too hot · {name}", emoji: "🌡️", level: "active", on: false, needs: ["server", "helper"], aria: "Too hot alerts",
    msg: `When {name} reads ${HOT_C} °C (${fahrenheit(HOT_C)} °F) or more twice in a row, or a Raspberry Pi says it's slowing itself down, and once when it's back to normal.` },
  // 1.3.8 (calls.js checkOwnRelay): the server's own relay stops working for devices outside:
  // its STUN port gets no answer from outside, or headscale still gives devices an old address for it after a move (the
  // helper's `derp`). Once, and once when it's fixed. headscale's own relay only. On by default, only to an app
  // that knows it (ROW_KNOWS `calls138`).
  { id: OWN_RELAY_ROW, label: "Server's relay · {name}", emoji: "🛰️", level: "active", on: true, needs: ["server", "helper"], aria: "Server's relay alerts",
    msg: "When {name}'s own relay stops working for devices outside: its relay port doesn't answer from the internet, or headscale still gives devices an old address for it after a move. Once when it's fixed." },
  // 1.3.8 (pingaling Pro, as a29-a32; serverwatch.js checkCpu): the server's CPU about CPU_BUSY% busy or more
  // on every helper reading for CPU_RUN_MIN minutes (the helper's `cpu`), with the program using the most of it: a stuck
  // process, or a crypto miner nobody asked for. At most one alert every CPU_GAP_H hours, no back alert. Read-only:
  // nothing is stopped. Off until switched on, only to an app that knows it (ROW_KNOWS `cpu138`).
  { id: "a40", label: "Runaway CPU · {name}", emoji: "🔥", level: "active", on: false, needs: ["server", "helper"], aria: "Runaway CPU alerts",
    msg: `When {name}'s CPU stays ${CPU_BUSY}% busy or more for ${CPU_RUN_MIN} minutes, with the program using the most of it: a stuck process, or a crypto miner nobody asked for. At most one alert every ${CPU_GAP_H} hours.` },
  // 1.3.6 (pingaling Pro): the disk-full forecast, from one reading a day (vitals.js diskForecast): said once
  // when a steady rise leaves FILL_ALERT_DAYS or fewer, again only if it gets much worse. Only once a helper reports
  // health, and only to an app that knows it (ROW_KNOWS). On by default, as a19 is: it's about the same disk.
  { id: "a33", label: "Disk filling · {name}", emoji: "📈", level: "active", needs: ["helper"], aria: "Disk filling alerts",
    msg: `When {name}'s disk keeps filling at a steady rate and will be full in ${FILL_ALERT_DAYS} days or less. Once, and again only if it gets much worse.` },
  // 1.3.7 (pingaling Pro, as a29-a32; servertools.js checkHeadplane): Headplane, headscale's web admin panel, stopped
  // answering, with the helper's reason (helper 1.3.16's `hpl`), and once when it's back. Off until switched on, only
  // where a helper knows Headplane runs (`headplane`), only to an app that knows it (ROW_KNOWS). While it's on there,
  // a4 keeps quiet about the same outage.
  { id: "a34", label: "Headplane down · {name}", emoji: "🛩️", level: "active", on: false, needs: ["server", "helper", "headplane"], aria: "Headplane down alerts",
    msg: "When Headplane, headscale's web admin panel on {name}, stops answering: its container stopped or keeps restarting, or its page went quiet. Once when it's back. Server down covers the server itself." },
  // 1.3.7 (pingaling Pro, as a34; servertools.js checkRules): the access-rules safety net. headscale's access
  // rules on the server changed, or headscale stopped accepting them, from the helper's digest of them (helper 1.3.17's
  // `pol`; never the rules themselves). Off until switched on, only where a helper reads headscale's rules (`rules`),
  // only to an app that knows it (ROW_KNOWS). Never for pingaling's own Roll back. While it's on there, a12 leaves out
  // its "ACL policy edited." line.
  { id: "a35", label: "Access rules changed · {name}", emoji: "📜", level: "active", on: false, needs: ["server", "helper", "rules"], aria: "Access rules alerts",
    msg: "When headscale's access rules on {name} change, or headscale stops accepting them. Not when you roll them back from pingaling." },
  // 1.3.8 (pingaling Pro, as a34 and a35; hstools.js): the MagicDNS boot trap. The server looks names up
  // through its own tailnet's MagicDNS, so a reboot can leave headscale waiting on itself. Said once while it's there
  // (Upkeep's DNS at boot row has the fix to run by hand). Off until switched on, only where the helper looks (`bootdns`),
  // only to an app that knows it (ROW_KNOWS `hs138`).
  { id: "a45", label: "MagicDNS boot trap · {name}", emoji: "🪤", level: "active", on: false, needs: ["server", "helper", "bootdns"], aria: "MagicDNS boot trap alerts",
    msg: "When {name} looks names up through your tailnet's own MagicDNS, which can stop headscale starting after a reboot. Once, with the fix in Upkeep." },
  // 1.3.8 (pingaling Pro; hstools.js): Sign-in down. headscale's OpenID provider not answering for
  // SIGNIN_MIN minutes (the helper asks it every 5), and once when it's back. Only where headscale uses OpenID (`oidc`),
  // only to an app that knows it (ROW_KNOWS `hs138`).
  { id: "a46", label: "Sign-in down · {name}", emoji: "🪪", level: "active", on: false, needs: ["server", "helper", "oidc"], aria: "Sign-in down alerts",
    msg: `When the OpenID provider headscale on {name} signs people in with stops answering for ${SIGNIN_MIN} minutes: nobody can add a new device until it's back. Once when it's back.` },
  { id: "a9", label: "Exit node offline · name", emoji: "📡", level: "time-sensitive", picks: true, needs: ["devices"], aria: "Exit node offline alerts",
    msg: "When an exit node you pick has been off the {net}, or online but not carrying internet, for 10 minutes, and again when it's back.",
    wg: { label: "Peer went quiet · name", msg: "When a peer you pick has made no handshake for about 15 minutes, and again when it's back. An idle peer goes quiet too, unless it keeps its tunnel alive." } },
  // 1.3: any device you pick, off the tailnet for the row's delay (`schedule {kind:
  // "after"}`), and once when it's back. Nothing watched until a list is saved (index.js PICKED_ROWS); exit nodes
  // stay a9's. Not on WireGuard (a9 is "Peer went quiet" for any peer there) and only to an app that knows it
  // (ROW_KNOWS). `msg`'s {net}: "tailnet", or "network" on NetBird (rowMsg).
  { id: "a22", label: "Device offline · name", emoji: "🔌", level: "active", picks: true, sched: "after", schedval: "10 min",
    needs: ["devices"], aria: "Device offline alerts",
    msg: "When a device you pick has been off the {net} for a while, and once when it's back. Exit nodes have their own row." },
  // 1.3.36 (gadgets.js): a home-network gadget you watch (a printer, a camera, a smart plug on the server's own
  // network, not on the tailnet) that misses two of the helper's pings in a row (GADGET_MISSES), and once when it's back.
  // On, but it watches nothing until Watch is switched on for one in Devices › Home network. Where a helper lists the
  // server's gadgets (`gadgets`; WireGuard too, WG_ROWS), and only to an app that knows it (ROW_KNOWS). `msg`'s {name}:
  // the server's, or a plain helper's machine's (index.js BOX_NAMED).
  { id: "a39", label: "Gadget offline · name", emoji: "🛜", level: "active", needs: ["gadgets"], aria: "Gadget offline alerts",
    msg: "When a gadget you watch on {name}'s network (a printer, a camera, a smart plug) misses two pings in a row, and once when it's back. Pick them in Devices › Home network." },
  // 1.3.2: a device that has gone through a relay, not directly, for 3 checks in a row
  // (about 15 minutes), from the helper's round trips (index.js checkRelayed). Off until switched on; once per stretch.
  // Only where the helper pings the devices (the server is on its own tailnet: `pings`), and only to an app that knows
  // it (ROW_KNOWS). The row's name says the rule; the alert's own title is "On a relay · name" (TYPES device.relay).
  { id: "a23", label: `Relay only (${RELAY_MIN} min)`, emoji: "🐢", level: "active", on: false, needs: ["devices", "pings"], aria: "Relay only alerts",
    msg: `When a device can reach your server only through a relay, not directly, for about ${RELAY_MIN} minutes, so it's slower. Once each time it happens.` },
  // 1.3.4, only to an app that knows app134 (ROW_KNOWS). a24: an exit node a9 watches or a device a22
  // watches that drops off and comes back FLAKY_DROPS times in an hour, from the returns the watcher sees and the
  // helper's reconnects, even when no drop is long enough for a22 (index.js checkFlaky). At most once in 6 hours each.
  { id: "a24", label: "Flaky device · name", emoji: "📶", level: "active", needs: ["devices"], aria: "Flaky device alerts",
    msg: `When an exit node or a device you watch drops off and comes back ${FLAKY_DROPS} or more times in an hour, even if each drop is short. At most once in ${FLAKY_QUIET_H} hours for each.` },
  // a25: a shared network (an approved subnet route) that every device sharing it is off for 10 minutes, and once when
  // one is back (index.js checkNetDown). headscale's routes: not Tailscale, NetBird or WireGuard (`server`).
  { id: "a25", label: "Shared network down · name", emoji: "🔗", level: "active", needs: ["server", "devices"], aria: "Shared network down alerts",
    msg: "When every device that shares a network with your {net} (a subnet route) has been off for 10 minutes, so nothing can reach it, and once when one is back." },
  // a26: a device the helper's pings from the server lose LOSS_PCT% or more to, over LOSS_MIN minutes of readings
  // (index.js checkLoss). Off until switched on; once per stretch. Only where the helper pings the devices, as a23.
  { id: "a26", label: `Packet loss (${LOSS_MIN} min)`, emoji: "📉", level: "active", on: false, needs: ["devices", "pings"], aria: "Packet loss alerts",
    msg: `When pings from your server to a device lose ${LOSS_PCT}% or more for about ${LOSS_MIN} minutes. Once each time it happens.` },
  // 1.3.7 (pingaling Pro, as a23 and a26; exitslow.js checkExitSlow): an exit node whose round trip from the
  // server stays at SLOW_X times its own typical and SLOW_PLUS_MS over it for SLOW_MIN minutes. Off until switched on;
  // once per slow spell. Only where the helper pings the devices, as a23, and only to an app that knows it (ROW_KNOWS).
  { id: "a37", label: "Exit node slow · name", emoji: "🐌", level: "active", on: false, needs: ["devices", "pings"], aria: "Exit node slow alerts",
    msg: `When an exit node's round trip from your server is twice its usual or more (and at least ${SLOW_PLUS_MS} ms over it) for about ${SLOW_MIN} minutes. Once each time it happens.` },
  // 1.3.8 (calls.js), only to an app that knows them (ROW_KNOWS `calls138`), off
  // until switched on. a50: a device that switched its home relay FLAP_N times or more in a day (the helper's `derp.flap`),
  // once until it settles. a51: a device whose exit node is the server's own reaches it through a relay, or PATH_MS or
  // slower, for about 10 minutes (the helper's pings are that very path), once each time; held for a device a23, a26 or
  // a37 just said something about. Exits on other machines are out of the helper's sight.
  { id: FLAP_ROW, label: "Home relay flapping · name", emoji: "🔀", level: "active", on: false, needs: ["server", "helper", "devices"], aria: "Home relay flapping alerts",
    msg: `When a device switches its home relay ${FLAP_N} times or more in a day, which can drop a call for a few seconds each time. Once for each device until it settles.` },
  { id: PATH_ROW, label: "Exit path slow · name", emoji: "🛣️", level: "active", on: false, needs: ["devices", "pings"], aria: "Exit path slow alerts",
    msg: `When a device that goes out through {name} as its exit node reaches it only through a relay, or at ${PATH_MS} ms or slower, for about ${PATH_CHECKS * 5} minutes. Once each time it happens.` },
  // 1.3.25 (Home alerts), only to an app that knows app134 (ROW_KNOWS), as a24-a26. A place: one public address (an IPv4,
  // or an IPv6 /64) that 2 or more of the tailnet's devices share, the server's own node aside, seen there together for
  // an hour (index.js checkHome). a27: every device of a place that was online drops off within about a tick of the
  // others and stays off HOME_OFF_MIN minutes while the server answers, and once when one is back; its devices' a9 and
  // a22 offline alerts fold into it. a28 (off until switched on): every device of a place that was online moves to one
  // new address together, with that address. Where the watcher sees devices' addresses (`endpoints`).
  { id: "a27", label: "Internet down · place", emoji: "🏠", level: "active", needs: ["devices", "endpoints"], aria: "Internet down alerts",
    msg: `When every device at one place (2 or more on one internet connection) drops off together for ${HOME_OFF_MIN} minutes, and once when it's back.` },
  // 1.3.8 (a28 grown, index.js checkHome): an exit node on its own counts as a place, and so does the server's own node
  // (headscale's: a Tailscale tailnet has no server of its own).
  { id: "a28", label: "New address · place", emoji: "📍", level: "active", on: false, needs: ["devices", "endpoints"], aria: "New address alerts",
    msg: "When the devices at one place move to a new internet address together, with the new address. An exit node on its own counts too, and so does {name}.",
    say: (c) => (c.kind === "tailscale" ? "When the devices at one place move to a new internet address together, with the new address. An exit node on its own counts too." : "") },
  // 1.3.8 (exitip.js): where an exit node's traffic leaves
  // for the internet, read from the app's own requests through it, said once when it changes. Pingaling Pro as every
  // alert; on by default (EXITIP_ON). Where devices' addresses are seen, as a28, and only to an app that knows
  // it (ROW_KNOWS `exitip138`). Its words say the gap: it learns only while a device with pingaling goes out through it.
  { id: EXITIP_ROW, label: "Exit IP changed · name", emoji: "🔁", level: "active", on: EXITIP_ON, needs: ["devices", "endpoints"], aria: "Exit IP changed alerts",
    msg: "When an exit node starts going out to the internet from a new address, with its network before and after. pingaling only learns it while a device with pingaling goes out through that exit, so a change shows the next time one does." },
  // 1.3.8 (exits.js checkNoNet): an exit node running on the server (in a container,
  // going out through a VPN, say) that stays online in headscale while nothing gets past it to the internet, from the
  // helper's reads through it every 15 minutes (helper 1.3.25's `ex`). With who goes out through it and the best standby
  // exit; once when it's back. Pingaling Pro as every alert; on by default (EXITS_ON). Only where the
  // helper finds such an exit (`exitshere`), and only to an app that knows it (ROW_KNOWS `exits138`).
  { id: EXITS_ROW, label: "Exit has no internet · name", emoji: "🚧", level: "time-sensitive", on: EXITS_ON, needs: ["server", "helper", "exitshere"],
    aria: "Exit has no internet alerts",
    msg: "When an exit node running on {name} stays online but nothing gets past it to the internet (its VPN tunnel dropped, say), with who goes out through it and another exit to switch to. Checked every 15 minutes, and once when it's back." },
  { id: "a10", label: "New device · name", emoji: "🆕", level: "active", needs: ["devices"], aria: "New device alerts",
    msg: "When a device joins your {net} for the first time, with where it joined from.",
    wg: { msg: "When a peer shows up on your server for the first time." } },
  // 1.0.17: a device offers to be an exit node and nobody approved it; the
  // alert has an Approve button. headscale servers only.
  { id: "a14", label: "Exit node waiting · name", emoji: "🚪", level: "active", needs: ["server", "devices"], aria: "Exit node approval alerts",
    msg: "When a device offers to be an exit node and it isn't approved yet. Approve it right from the alert." },
  // `say` (1.3.7): the row's Edit line in a setup's own words, built from the
  // config (rowMsg); "" keeps `msg` (headscale's) and the other variants.
  { id: "a8", label: "Key expiring · name", emoji: "🗝️", level: "active", needs: [], aria: "Key expiring alerts",
    msg: "14 days before a device's key, or the key pingaling reads headscale with, expires.",
    // Tailscale reads no key of headscale's; NetBird's is a device's login (sources/netbird.js loginExpiry).
    say: (c) => (c.kind === "tailscale" ? "14 days before a device's key expires." : c.kind === "netbird" ? "14 days before a device's login expires." : "") },
  { id: "a5", label: "Update available · headscale", tsLabel: "Update available · name", emoji: "📦", level: "passive", needs: [], aria: "Update alerts",
    msg: "When a new release is out, once per version, with what's new, or a newer server helper is ready.",
    wg: { label: "Update available · server helper", msg: "When a newer server helper is ready." },
    // Tailscale and NetBird: the devices' own client (index.js updateAvailable); with a plain helper's machine named
    // (boxConf's `serverName`), its software (Caddy, Docker, NetBird's own server…) and its helper too.
    say: (c) => (!plainKind(c.kind) ? ""
      : `When your devices can update to a new ${c.kind === "netbird" ? "NetBird" : "Tailscale"} release${c.serverName ? ", or a new release is out for {name}'s software or helper. Once per version." : ", once per version."}`) },
  { id: "a12", label: "Keys or access changed · {name}", emoji: "🔑", level: "active", needs: ["server", "devices"], aria: "Keys and access alerts",
    msg: "A new API key, a reusable pre-auth key or one that lasts a week or more, a new user, an edited ACL policy, or a one-time key made in pingaling." },
  // Sent by the watcher from the date the app reads (POST /api/v1/cert), once
  // per certificate, as the personal edition's (it was the
  // phone's own warning).
  { id: "a7", label: "Certificate expiring · {host}", emoji: "🔐", level: "active", needs: ["server"], aria: "Certificate expiring alerts",
    msg: "14 days before the server's certificate expires. pingaling reads its date when it opens." },
  // 1.3.8 (calls.js checkRenew): Caddy on the server keeps failing to renew a certificate (the
  // helper's `acme`, from Caddy's own log), with why, about two weeks before a7's warning. Once a failing spell. Wherever
  // a helper reads Caddy's log beside headscale, or on a plain helper's machine (named for it); not a WireGuard server.
  // On by default, only to an app that knows it (ROW_KNOWS `calls138`).
  { id: RENEW_ROW, label: "Certificate renewal failing · {name}", emoji: "🔏", level: "active", on: true, needs: ["helper"], aria: "Certificate renewal alerts",
    msg: "When Caddy on {name} keeps failing to renew a certificate, with why: DNS, a rate limit, or a port it can't be reached on. About two weeks before Certificate expiring would say it." },
  // 1.3.31 (pingaling Pro), a31: the server's own name (headscale's, or a self-hosted NetBird server's; dnsHostOf),
  // looked up once a day while the row is on, pointing to an address it hasn't in 30 days (index.js checkDns). Off
  // until switched on; only to an app that knows app136 (ROW_KNOWS).
  { id: "a31", label: "DNS changed · {host}", emoji: "🌐", level: "active", on: false, needs: ["server"], aria: "DNS changed alerts",
    msg: "Once a day pingaling looks up {host}. When it points to an address it hasn't used in the last 30 days, you get the new address." },
  // Check-in links (checkins.js): only once a check-in link exists, so no app
  // shows a row it can't explain.
  { id: "a15", label: "Check-ins · name", emoji: "⏰", level: "active", needs: ["checkins"], aria: "Check-in alerts",
    msg: "When a check-in link goes quiet for longer than usual or reports a failure, and once when it checks in again." },
  // Sites & servers (sites.js): only once a site or server is added. Slow is off
  // for every new watcher (down on, slow off).
  { id: "a16", label: "Site or server down · name", emoji: "🌐", level: "active", needs: ["sites"], aria: "Site and server down alerts",
    msg: "When a site or server you watch misses two checks in a row, about 10 minutes, and once when it answers again." },
  { id: "a17", label: "Site or server slow · name", emoji: "⏱️", level: "passive", on: false, needs: ["sites"], aria: "Site and server slow alerts",
    msg: "When one takes over 3 seconds to answer for 15 minutes, and once when it's quick again." },
  // 1.3 groundwork (inbox.js): another tool's alert through an incoming link, only once a link exists.
  { id: "a21", label: "Incoming · name", emoji: "📥", level: "active", needs: ["inbox"], aria: "Incoming alerts",
    msg: "When a tool you connect posts to its incoming link: its title and message, at most 20 an hour." },
  // Certificate and domain dates for sites (pingaling Pro, sites.js expiryEvents): needs an app that knows it.
  { id: "a18", label: "Site expiring · name", emoji: "🔐", level: "active", needs: ["sites"], aria: "Site certificate and domain expiry alerts",
    msg: "When a site's certificate has 14, 7 or 1 days left, and its domain 30, 14, 7 or 1. Once at each. pingaling reads each certificate's date when it opens." },
  // 1.3.7 (pingaling Pro; sites.js dnsSeen): a site you watch for it on its own page, from the daily lookup of its
  // address. On, as each site's own switch is off until picked; shown only once one is on (`sitedns`), and only to an
  // app that knows `sites2` (ROW_KNOWS).
  { id: "a36", label: "Site DNS changed · name", emoji: "🧭", level: "active", needs: ["sitedns"], aria: "Site DNS changed alerts",
    msg: "Once a day pingaling looks up each site you pick on its page. When one points to an address it hasn't used in 30 days, you get the new address. Not for sites behind a CDN." },
  // The personal edition's morning all-clear, a normal alert (not
  // passive, which reached the phone silently, so a Send test looked like
  // nothing), with the public edition's own mark (🟢). Off for
  // every new watcher.
  { id: "a6", label: "All clear · {name}", emoji: "🟢", level: "active", on: false, sched: "time", schedval: "6:03 AM", needs: [], aria: "Daily all-clear",
    msg: "Every morning: everything is up, or the problems still open." },
  // The personal edition's recap, for everyone. A summary of the
  // user's own network, never an upsell (4.5.4); quiet, on the 1st.
  { id: "a11", label: "Monthly recap · {name}", emoji: "🗓️", level: "passive", needs: [], aria: "Monthly recap",
    msg: "On the 1st, last month in a few lines: uptime and outages, new devices, and the updates, backups and reboots the server helper saw.",
    say: (c) => recapSay(c) },
  // 1.3.36: a11's sibling, the week before on Mondays, off until switched on. Only to an
  // app that knows it (ROW_KNOWS `weekly`).
  { id: "a38", label: "Weekly recap · {name}", emoji: "🗓️", level: "passive", on: false, needs: [], aria: "Weekly recap",
    msg: "On Mondays, last week in a few lines: uptime and outages, new devices, and the updates, backups and reboots the server helper saw.",
    say: (c) => recapSay(c, true) },
].map((a) => ({ chan: "app", title: a.label, ...a }));

// What an app must name in `Pingaling-Knows` to be shown a row and
// sent its alerts: 1.0 apps know neither, so they get neither (1.1.1: the
// pushes too, appchan.js knowsRow). a19 needs "vitals": an app before 1.1
// has no server vitals in Health for its tap to open on.
export const ROW_KNOWS = { a15: "checkins", a16: "sites", a17: "sites", a18: "expiry", a19: "vitals", a20: "docker", a21: "inbox", a22: "devwatch",
  a23: "relaywatch", a24: "app134", a25: "app134", a26: "app134", a27: "app134", a28: "app134",
  // 1.3.31: read from an app's own version (appapi.js VERSION_WORDS), as its Pingaling-Knows stays at 16 words.
  a29: "app136", a30: "app136", a31: "app136", a32: "app136",
  // 1.3.6: Disk filling, for an app whose version says it (appapi.js VERSION_WORDS).
  a33: "diskcast",
  // 1.3.7: Headplane down, for an app whose version says it (appapi.js VERSION_WORDS).
  a34: "tools137",
  // 1.3.7: Access rules changed, for an app whose version says it (appapi.js VERSION_WORDS `rules137`).
  a35: "rules137",
  // 1.3.7: Site DNS changed, for an app whose version says it knows the rest of the sites revamp (VERSION_WORDS).
  a36: "sites2",
  // 1.3.7: Exit node slow, for an app whose version says it (appapi.js VERSION_WORDS `exitslow`).
  a37: "exitslow",
  // 1.3.36: Weekly recap, for an app whose version says it (appapi.js VERSION_WORDS `weekly`).
  a38: "weekly" };
// 1.3.36: Gadget offline, for an app whose version says it knows Home network (appapi.js VERSION_WORDS `gadgets`).
ROW_KNOWS.a39 = "gadgets";
// 1.3.8: Runaway CPU, for an app whose version says it (appapi.js VERSION_WORDS `cpu138`).
ROW_KNOWS.a40 = "cpu138";
// 1.3.8: Exit IP changed, for an app whose version says it (appapi.js VERSION_WORDS `exitip138`).
ROW_KNOWS[EXITIP_ROW] = "exitip138";
// 1.3.8 (calls.js): Home relay flapping, Exit path slow, Server's relay and Certificate renewal failing, for an app whose
// version says it (appapi.js VERSION_WORDS `calls138`).
for (const id of [FLAP_ROW, PATH_ROW, OWN_RELAY_ROW, RENEW_ROW]) ROW_KNOWS[id] = "calls138";
// 1.3.8 (pingaling Pro, as a29-a35; control.js checkPeerRelay): Tailscale's peer relay on the server (the
// helper's `pr`) starts carrying a pair of devices whose network blocks a direct path, or is off for 10 minutes, and
// once when it's back (a13's rules: a pair again only after 30 minutes off it). Off until switched on, only
// where a helper reads the relay (`prelay`), only to an app that knows it (ROW_KNOWS `ctl138`).
PUBLIC_ALERTS.push({ id: "a70", label: "Peer relay · {name}", emoji: "🌉", level: "active", on: false, needs: ["helper", "prelay"], aria: "Peer relay alerts",
  msg: "When two devices start going through {name}'s peer relay because the network one of them is on blocks a direct path, when the relay is off for 10 minutes, and once when it's back." });
ROW_KNOWS.a70 = "ctl138";
// 1.3.8: Exit has no internet, for an app whose version says it knows the exit checks (appapi.js VERSION_WORDS `exits138`).
ROW_KNOWS[EXITS_ROW] = "exits138";
// The server checks' Software rows (1.3.17): shown only to an app that knows `srvchecks`, so their a5
// release alerts go only to one too (appchan.js knowsRow), never to an app whose tap would find no row.
export const CHECK_PKGS = ["nginx", "traefik"];
// The packages the Security-fix flag reads (1.3.7), by the names their makers write.
const SEC_NAME = { headscale: "headscale", headplane: "Headplane", tailscale: "Tailscale" };
// a34's first line (1.3.7): why Headplane is down, in the helper's words, else the outside check's.
export function hpWhy(d, c) {
  const what = d.unit ? `Headplane's service on ${c.name}` : `Headplane's container on ${c.name}`;
  switch (d.s) {
    case "stopped": return `${what} stopped${Number.isInteger(d.x) && !d.unit ? ` with exit code ${d.x}` : ""}.`;
    case "failed": return `${what} failed.`;
    case "restarting": return `Headplane on ${c.name} keeps restarting.`;
    case "unhealthy": return `Headplane on ${c.name} fails its health check.`;
    case "paused": return `${what} is paused.`;
    case "gone": return `${what} is gone: it was removed.`;
    default: return `Headplane runs on ${c.name}, but its page at ${hostName(c.host) || c.name}${d.path || "/admin"} isn't answering.`;
  }
}

// The public watcher's one destination, This iPhone (the app channel).
export const PUBLIC_CHANNELS = { app: true };
export const PUBLIC_CHAN_IDS = ["app"];
// The personal edition's: its three, and the app once a device registers.
export const PERSONAL_CHAN_IDS = ["push", "email", "bark", "app"];
export const PUBLIC_LEVELS = ["time-sensitive", "active", "passive"];

export function alertTable(env) {
  const c = on(env, "classic");
  return c ? c.ALERT_DEFAULTS : PUBLIC_ALERTS;
}

export function channelDefaults(env) {
  const c = on(env, "classic");
  return c ? c.CHANNEL_DEFAULTS : PUBLIC_CHANNELS;
}

export const chanIds = (env) => (on(env, "classic") ? PERSONAL_CHAN_IDS : PUBLIC_CHAN_IDS);
export const isPublic = (env) => !on(env, "classic");

// By id, null-prototype: a plain object would make byId["constructor"]
// truthy, so "constructor" would pass every id guard. One per table.
const byId = new WeakMap();
export function alertById(env) {
  const table = alertTable(env);
  let m = byId.get(table);
  if (!m) {
    m = Object.assign(Object.create(null), Object.fromEntries(table.map((a) => [a.id, a])));
    byId.set(table, m);
  }
  return m;
}

// Whether a public row applies to this network: a Tailscale tailnet
// has no server of the user's, so no a1-a4, a7 or a12; a server whose /admin
// didn't answer at setup has no a4; headscale without an API key or a helper
// has no device list, so no a9, a10 or a12.
// `ctx`: {kind, devices, admin}.
// A sites-only watcher has no server, devices or updates of its
// own: these rows only.
const SITES_ONLY_ROWS = new Set(["a6", "a11", "a38", "a15", "a16", "a17", "a18", "a21", "a36"]);
// A NetBird network on the user's own management server (1.2): that server's down, still down and back online.
// (1.3.31) and its name's DNS (a31).
const NB_SERVER_ROWS = new Set(["a1", "a2", "a3", "a31"]);
// A plain WireGuard server (1.2.1): the server's three and its trouble (from the helper), its peers, the helper's
// own update, and the rows any watcher has. No admin page, certificate, keys, exit nodes or access to watch.
// (1.3.31) and its SSH sign-ins, restarts and heat, from the helper (a29, a30, a32); (1.3.6) its disk forecast (a33).
const WG_ROWS = new Set(["a1", "a2", "a3", "a19", "a20", "a29", "a30", "a32", "a33", "a9", "a10", "a5", "a6", "a11", "a38", "a15", "a16", "a17", "a18", "a21", "a36"]);
// (1.3.36) and its home network's gadgets (a39), from the helper; (1.3.8) and its CPU (a40).
WG_ROWS.add("a39");
WG_ROWS.add("a40");
// A plain helper's machine on a Tailscale or NetBird network (1.3.26): its own trouble, said with its name
// (its containers, a20, need only the helper). Its being offline is a9's and a22's, as for any device.
// (1.3.31) and its SSH sign-ins, restarts and heat (a29, a30, a32), said with its name too.
// (1.3.8) and its CPU (a40).
const BOX_ROWS = new Set(["a19", "a29", "a30", "a32", "a40"]);
// (1.3.8) and its certificates' renewals (a53, Caddy's log).
BOX_ROWS.add(RENEW_ROW);
// `pings` (a23, 1.3.2): the helper pings the devices from the server (it does only when the server is a device on its
// own tailnet, so it names its own node, `self`), which is where a relayed round trip comes from.
export function rowApplies(row, { kind = conf().kind, devices = true, admin = true, checkins = false, sites = false, helper = false, nbServer = false, inbox = false, pings = false, headplane = false, rules = false, sitedns = false, gadgets = false, bootdns = false, oidc = false, prelay = false, exitshere = false } = {}) {
  const needs = row.needs || [];
  // a45 and a46 (1.3.8): where the helper looks at the boot trap, and where headscale uses OpenID.
  if (needs.includes("bootdns") && !bootdns) return false;
  if (needs.includes("oidc") && !oidc) return false;
  // a70 (1.3.8): where a helper reads Tailscale's peer relay on its machine (its report's `pr`).
  if (needs.includes("prelay") && !prelay) return false;
  // a60 (1.3.8): where the helper finds an exit node running on the server.
  if (needs.includes("exitshere") && !exitshere) return false;
  // a39 (1.3.36): where a helper lists the server's home-network gadgets.
  if (needs.includes("gadgets") && !gadgets) return false;
  // a36 (1.3.7): once a site's Site DNS changed switch is on.
  if (needs.includes("sitedns") && !sitedns) return false;
  if (needs.includes("helper") && !helper) return false;
  // a34 (1.3.7): where a helper knows Headplane runs beside headscale.
  if (needs.includes("headplane") && !headplane) return false;
  // a35 (1.3.7): where a helper reads headscale's access rules (its report's `pol`).
  if (needs.includes("rules") && !rules) return false;
  if (needs.includes("pings") && !pings) return false;
  // a27 and a28 (1.3.25): where devices' public addresses are seen, headscale's through its helper.
  if (needs.includes("endpoints") && !(HOME_KINDS.has(kind) && (kind !== "headscale" || helper))) return false;
  if (kind === "sites" && !SITES_ONLY_ROWS.has(row.id)) return false;
  if (kind === "wireguard" && !WG_ROWS.has(row.id)) return false;
  if (needs.includes("checkins") && !checkins) return false;
  if (needs.includes("sites") && !sites) return false;
  if (needs.includes("inbox") && !inbox) return false;
  if (needs.includes("server") && (kind === "tailscale" || kind === "netbird") && !(kind === "netbird" && nbServer && NB_SERVER_ROWS.has(row.id))
    && !(helper && BOX_ROWS.has(row.id))) return false;
  if (needs.includes("admin") && !admin) return false;
  if (needs.includes("devices") && !devices) return false;
  return true;
}

// A row's name on the Alerts sheet, ending with its emoji, as the sheet shows it.
export function rowLabel(row, c = conf()) {
  const label = c.kind === "wireguard" && row.wg && row.wg.label ? row.wg.label
    : (c.kind === "tailscale" || c.kind === "netbird") && row.tsLabel ? row.tsLabel : row.label;
  return `${label.replace("{name}", c.name).replace("{host}", dnsHostOf(c) || hostName(c.host) || c.name)} ${row.emoji}`;
}

// A row's Edit line, with the server's name where it has {name} (a19). A row's `say` (1.3.7) words it for the setup
// first; "" falls through to its WireGuard words, a plain helper's machine's, then `msg`.
export const rowMsg = (row, c = conf()) => {
  const msg = (row.say && row.say(c)) || (c.kind === "wireguard" && row.wg && row.wg.msg ? row.wg.msg : plainKind(c.kind) && row.box && row.box.msg ? row.box.msg : row.msg);
  return msg ? msg.replace("{name}", c.name).replace("{net}", netWord(c)).replace("{host}", dnsHostOf(c) || c.name) : msg;
};

// What a device drops off (a22's words, 1.3): a NetBird network is a "network", headscale's and Tailscale's a "tailnet".
export const netWord = (c) => (c && c.kind === "netbird" ? "network" : "tailnet");

const hostName = (h) => {
  try { return h ? new URL(h).hostname : ""; } catch { return ""; }
};

// a31 (1.3.31): the name its daily look-up asks for: headscale's own host, or a self-hosted NetBird server's (the
// demo's for its row's words); "" for an IP address, a bare label or a *.ts.net name, which no domain's DNS answers.
export function dnsHostOf(c) {
  const h = (c && (c.kind === "headscale" || c.kind === "demo") ? hostName(c.host) : nbOwnServer(c) ? hostName(c.nbApi) : "").toLowerCase().replace(/\.$/, "");
  if (!h || h.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || !h.includes(".") || h === "ts.net" || h.endsWith(".ts.net")) return "";
  return h;
}

/* ------------------------------------------------------------ the words */

// {failing}: the failed checks as Home labels them, capitalized and joined:
// "Server", "Server and relay", "Server, relay and admin". The
// map's words since 1.0.16 (SERVER · RELAY · ADMIN), so every surface says
// the same; the personal edition keeps its own.
const CHECK_WORD = { health: "Server", derp: "relay", admin: "admin" };
export function failingText(keys) {
  const words = ["health", "derp", "admin"].filter((k) => (keys || []).includes(k)).map((k) => CHECK_WORD[k]);
  if (!words.length) words.push("Server");
  const s = words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return s[0].toUpperCase() + s.slice(1);
}

const and = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
// A place's devices in a sentence (a27, a28): four by name at most, then how many more.
const few = (names) => (names.length <= 4 ? and(names) : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`);
const daysLeft = (at, now) => Math.max(0, Math.floor((at - now) / (DAY_S * 1000)));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// The hint line (1.3.2): a best guess at where an outage is, from rules on what the watcher
// already knew when it said it (no AI), always worded "Looks like …", the body's last line, and none when no rule
// matches. `guess` (index.js outageGuess): "headscale" when headscale's /health failed while another check (the DERP
// relay, the admin page) still answered; "server" when every check failed, two or more. `isp` (index.js ispGuess):
// {org, n}, n other devices on the same provider that dropped within about 3 minutes of this one. A reboot you asked
// for has its own words (server.down's first line), so no guess rides with it.
const GUESS = { headscale: "Looks like headscale itself, not the whole server.", server: "Looks like the whole server or its host." };
const guessLine = (d) => (d && !d.reboot && GUESS[d.guess]) || "";
const ispLine = (d) => (d && d.isp && d.isp.n > 0 && d.isp.org ? `${plural(d.isp.n, "other device")} on ${d.isp.org} dropped too: looks like ${d.isp.org}.` : "");
const withHint = (lines, hint) => (hint ? [...lines, hint] : lines);
// Switch to this exit (1.3.8, exits.js standbyFor): the best standby exit, and why, as a line of its own.
const altLine = (d) => (d && d.alt && d.alt.name ? [`Switch to ${d.alt.name}${d.alt.why ? ` (${d.alt.why})` : ""}.`] : []);
// a29's count (1.3.39): the sign-ins listed and the held ones past the 20 kept (`more`).
const sshCount = (d) => d.logins.length + (Number.isInteger(d.more) && d.more > 0 ? d.more : 0);
// Connection trouble (1.3.39): two or more of a37 Exit node slow, a26 Packet loss and a23 Relay only
// crossed for one device in one tick (index.js sayConnTrouble). One push, sent as the first of a37, a26 and a23 that
// crossed (its kind, collapse and tap), its title Connection trouble ending 🐌, each problem a line with its numbers, in
// that order. `combo`: [{row: "a37", ms, typ}, {row: "a26", pl}, {row: "a23"}], the ones that crossed.
export const COMBO_EMOJI = "🐌";
const comboTitle = (d) => `Connection trouble · ${d.nodes[0].name}`;
const comboLine = (x) => (x.row === "a37" ? `Slow for about ${SLOW_MIN} min: ${msText(x.ms)}, usually ${msText(x.typ)}.`
  : x.row === "a26" ? `Losing ${x.pl}% of packets for about ${LOSS_MIN} min.`
    : `On a relay, not direct, for about ${RELAY_MIN} min.`);
const comboBody = (d) => [...d.combo.map(comboLine), "A weak Wi-Fi signal or a busy link is the usual cause."];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
// The Monday of `ms`'s week in the watcher's zone (a38's, 1.3.36; index.js weekKey).
const weekOf = (ms, c) => { const day = localParts(ms, c.tz).day; return addDays(day, -((weekdayOf(day) + 6) % 7)); };

// a11's lines, from index.js's recapEvent: only what this network
// has. The server's uptime (not a Tailscale tailnet's), its new devices (with
// a device list; a WireGuard server's peers, 1.3.7), and what the helper saw.
function recapBody(d, c) {
  const lines = [];
  if (d.server) {
    const outages = d.outages ? `${plural(d.outages, "outage")}, ${durText(d.downMs)} in all` : "no outages";
    const admin = d.admins ? ` · ${c.adminName || "admin"} down ${d.admins === 1 ? "once" : `${d.admins} times`}` : "";
    lines.push(`${d.pct >= 99.995 ? "100" : d.pct.toFixed(2)}% up · ${outages}${admin}.`);
  }
  if (Array.isArray(d.joined)) {
    const j = d.joined, them = wg(c) ? "peers" : "devices";
    lines.push(!j.length ? `No new ${them}.`
      : j.length <= 4 ? `New: ${j.join(", ")}.`
        : `${j.length} new ${them}: ${j.slice(0, 3).join(", ")} and ${j.length - 3} more.`);
  }
  const box = [];
  if (d.installs && d.installs.length) box.push(`installed ${d.installs.join(", ")}`);
  if (d.backups || d.backupFails) box.push(`${plural(d.backups, "nightly backup")}${d.backupFails ? ` (${d.backupFails} failed)` : ""}`);
  if (d.reboots) box.push(plural(d.reboots, "reboot"));
  if (box.length) lines.push(`${box.join(" · ").replace(/^./, (x) => x.toUpperCase())}.`);
  // a38's (1.3.36) is a week's.
  return lines.length ? lines : [d.type === "recap.week" ? "A quiet week: nothing new." : "A quiet month: nothing new."];
}

// a11's Edit line off headscale (1.3.7), by what recapEvent puts in this setup's recap:
// uptime only with a server of the user's (a self-hosted NetBird server, a WireGuard server), new devices (a WireGuard
// server's peers) with a device list, and what a helper saw: a WireGuard server's, or a plain helper's machine once
// it's named (boxConf: {name} is the machine, `nbServer` its NetBird server's backups). "" on headscale: `msg`.
function recapSay(c, week = false) {
  if (!c || !c.kind || c.kind === "headscale" || c.kind === "demo") return "";
  const parts = [
    ...(!serverless(c.kind) || nbOwnServer(c) || wg(c) ? ["uptime and outages"] : []),
    ...(c.kind !== "sites" ? [wg(c) ? "new peers" : "new devices"] : []),
    ...(wg(c) ? ["the updates and reboots the server helper saw"]
      : plainKind(c.kind) && c.serverName ? [`the updates${c.nbServer ? ", backups" : ""} and reboots the helper saw on {name}`] : []),
  ];
  const what = parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  return `${week ? "On Mondays, last week" : "On the 1st, last month"} in a few lines${what ? `: ${what}` : ""}.`;
}

// One alert kind each. `row`: the Alerts sheet's row it is sent as; `k`:
// the sealed kind; then the delivery details (collapse label,
// whether the badge is recounted, urgency for APNs priority 10 or 5, expiry
// in seconds) and the words. `d` is the call site's data, `c` the config,
// `now` the time of the tick.
// A plain WireGuard server (1.2.1): a1's title for each thing its helper can say (merge.js wgStatus), and the
// line after it.
const wg = (c) => !!c && c.kind === "wireguard";
const WG_TITLE = { silent: "Helper stopped reporting", down: "WireGuard down", unread: "Helper can't read WireGuard" };
const WG_NEXT = {
  silent: "The server, its internet or the helper itself may be down.",
  down: "Peers can't connect until it's up again.",
  unread: "pingaling can't see your peers until it can.",
};
const TYPES = {
  "server.down": {
    row: "a1", k: "down", emoji: "🚨", level: "time-sensitive", collapse: () => "server", live: "start", badge: true, urgency: "high", ttl: DAY_S, sheet: "uptime",
    // A WireGuard server (1.2.1): what is known, in its own words. The helper going quiet is never said as the
    // server or WireGuard being down (the quiet could be the helper itself, App Store 2.3.1); WireGuard is said
    // to be down only when the helper reports no interface up.
    title: (d, c) => (wg(c) ? `${WG_TITLE[d.wg] || WG_TITLE.silent} · ${c.name}` : `Server down · ${c.name}`),
    body: (d, c, now) => (wg(c) ? [d.triage || `The helper on ${c.name} stopped reporting.`, WG_NEXT[d.wg] || WG_NEXT.silent] : withHint([
      // A reboot asked for in Upkeep (Smart One-tap, 1.3) that hasn't come back in its 10 quiet minutes.
      d.reboot ? `${c.name} hasn't come back since the reboot you asked for at ${clockText(d.reboot, now, c)}.`
        : `Not answering since ${clockText(d.since, now, c)}. Tap to see where it broke.`,
      // With the helper reporting, its triage line takes the second line.
      // `streak` 1 only for the demo's "start an outage", said on its first
      // check.
      d.triage || `${failingText(d.failing)} failed ${d.streak === 1 ? "a check" : "two checks in a row"}.${d.lastGood ? ` Last good check ${clockText(d.lastGood, now, c)}.` : ""}`,
    ], guessLine(d))),
  },
  "server.still": {
    row: "a2", k: "still", emoji: "⏳", level: "active", collapse: () => "server", live: "update", badge: true, urgency: "high", ttl: DAY_S, sheet: "uptime",
    // A WireGuard server: in a1's own terms. A helper that reports but can't read WireGuard is not "not reporting".
    title: (d, c) => (wg(c) && d.wg !== "down" ? `${d.wg === "unread" ? "Still can't read WireGuard" : "Still not reporting"} · ${c.name}` : `Still down · ${c.name}`),
    // The same triage line as a1 while the helper reports.
    body: (d, c, now) => (wg(c)
      ? [`${d.wg === "down" ? "Down" : d.wg === "unread" ? "For" : "Quiet"} ${durText(now - d.since)}, since ${clockText(d.since, now, c)}.`, d.triage || `The helper on ${c.name} still isn't reporting.`]
      : withHint([`Down ${durText(now - d.since)}, since ${clockText(d.since, now, c)}.`, d.triage || `${failingText(d.failing)} still not answering.`], guessLine(d))),
  },
  "server.up": {
    row: "a3", k: "up", emoji: "✅", level: "passive", collapse: () => "server", live: "end", badge: true, urgency: "high", ttl: DAY_S, sheet: "uptime",
    // A WireGuard server: the helper reports again, with WireGuard up. That much is known either way.
    title: (d, c) => (wg(c) ? `Reporting again · ${c.name}` : `Back online · ${c.name}`),
    body: (d, c, now) => [`${wg(c) ? "Quiet" : "Down"} ${durText(d.until - d.since)}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  "node.offline": {
    row: "a9", k: "node-off", emoji: "📡", level: "time-sensitive", collapse: (d) => `node:${idList(d.nodes.map((n) => n.id))}`, badge: true, urgency: "high", ttl: DAY_S, sheet: "devices",
    // A WireGuard peer you watch (1.2.1): quiet, not "down". WireGuard only shakes hands while there is traffic, so
    // a peer that keeps no tunnel alive goes quiet when idle, and the words say when its last handshake was.
    title: (d, c) => `${wg(c) ? "Peer went quiet" : "Exit node offline"} · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => {
      const where = (n) => (n.city ? ` in ${n.city}` : "");
      if (wg(c)) {
        const last = (n) => (n.last ? `last handshake ${clockText(n.last, now, c)}` : "no handshake yet");
        const lines = d.nodes.length === 1 ? [`${last(d.nodes[0]).replace(/^./, (x) => x.toUpperCase())}${where(d.nodes[0])}.`] : d.nodes.map((n) => `${n.name}: ${last(n)}${where(n)}.`);
        return [...lines, `It may be off, or only idle: a peer that keeps no tunnel alive goes quiet too.`];
      }
      if (d.nodes.length === 1) {
        const [n] = d.nodes;
        // 1.3.8 (exits.js ridersOf): who goes out through it, by name; and (Switch to this exit) the best standby.
        const riders = Array.isArray(n.riders) && n.riders.length ? `${few(n.riders)} ${n.riders.length === 1 ? "goes" : "go"} out through it, so ${n.riders.length === 1 ? "it has" : "they have"} no internet.` : "Anything using it as an exit node has no internet.";
        return withHint([`Off since ${clockText(n.since, now, c)}${where(n)}.`, riders, ...altLine(d)], ispLine(d));
      }
      return withHint([...d.nodes.map((n) => `${n.name} off since ${clockText(n.since, now, c)}${where(n)}.`), "Anything using them as an exit node has no internet."], ispLine(d));
    },
  },
  "node.online": {
    // The same collapse label as the offline alert it answers when the whole
    // set is back, so it replaces it on the phone; otherwise its own.
    row: "a9", k: "node-back", emoji: "✅", level: "passive", badge: true, urgency: "high", ttl: DAY_S, sheet: "devices",
    collapse: (d) => (d.whole ? `node:${d.whole}` : `nodeback:${idList(d.nodes.map((n) => n.id))}`),
    title: (d, c) => `${wg(c) ? "Peer back" : "Exit node back"} · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => (d.nodes.length === 1
      ? [`${wg(c) ? "Quiet" : "Off"} ${durText(d.nodes[0].until - d.nodes[0].since)}, ${rangeText(d.nodes[0].since, d.nodes[0].until, now, c)}.`]
      : d.nodes.map((n) => `${n.name} ${wg(c) ? "quiet" : "off"} ${durText(n.until - n.since)}, ${rangeText(n.since, n.until, now, c)}.`)),
  },
  "node.new": {
    row: "a10", k: "new-device", emoji: "🆕", level: "active", collapse: (d) => `new:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "high", ttl: 3 * DAY_S, sheet: "devices",
    title: (d) => `${d.nodes.length === 1 ? "New device" : "New devices"} · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c) => {
      // A NetBird network is "your network"; headscale's and Tailscale's are tailnets.
      const net = c && c.kind === "netbird" ? "your network" : wg(c) ? "your WireGuard server" : "your tailnet";
      // Whose it is (1.3.8): `user` comes only when the tailnet has more than one person.
      const who = (n) => (n.user ? `${n.name} (${n.user})` : n.name);
      const line = (n) => (n.isp || n.city ? `${who(n)} joined from ${[n.isp, n.city].filter(Boolean).join(" · ")}.` : `${who(n)} joined ${net}.`);
      if (d.nodes.length === 1) {
        const [n] = d.nodes;
        return [n.isp || n.city ? `${line(n)} If that wasn't you, remove it from ${net}.` : `${line(n)} If that wasn't you, remove it.`];
      }
      return [...d.nodes.map(line), `If those weren't you, remove them from ${net}.`];
    },
  },
  "node.exitpending": {
    row: "a14", k: "exit-pending", emoji: "🚪", level: "active", collapse: (d) => `exitpend:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Exit node waiting · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d) => (d.nodes.length === 1
      ? [`${d.nodes[0].name} offers to be an exit node. Approve it to send traffic through it, or leave it and nothing changes.`]
      : [`${namesText(d.nodes.map((n) => n.name))} offer to be exit nodes. Approve each in Devices, or leave them and nothing changes.`]),
  },
  "key.expiring": {
    row: "a8", k: "key-expiring", emoji: "🗝️", level: "active", badge: false, urgency: "high", ttl: 3 * DAY_S,
    collapse: (d) => `key:${d.api ? "apikey" : d.id}:${d.expires}`,
    // The tap lands where the key is replaced: Upkeep's key row for the key
    // pingaling reads headscale with, else the device's row (1.0.9).
    sheet: (d) => (d.api ? "upkeep" : "devices"),
    pkg: (d) => (d.api ? "key" : null),
    dev: (d) => (d.api ? null : d.id),
    title: (d) => `Key expiring · ${d.api ? "headscale API key" : d.name}`,
    body: (d, c, now) => (d.api
      ? [`The key pingaling reads ${hostName(c.host) || c.name} with expires in ${plural(daysLeft(d.expires, now), "day")}, on ${dateText(d.expires, now, c)}. Device alerts pause after that. Open pingaling to replace it.`]
      // NetBird's is the device's login (1.3.7).
      : [`${d.name}'s ${c && c.kind === "netbird" ? "login" : "key"} expires in ${plural(daysLeft(d.expires, now), "day")}, on ${dateText(d.expires, now, c)}. Then it drops off ${c && c.kind === "netbird" ? "your network" : "the tailnet"} until it signs in again.`]),
  },
  "domain.expiring": {
    row: "a8", k: "key-expiring", emoji: "🌐", level: "active", badge: false, urgency: "high", ttl: 3 * DAY_S, sheet: "upkeep",
    collapse: (d) => `key:domain:${d.expires}`,
    title: (d) => `Domain expiring · ${d.domain}`,
    body: (d, c, now) => [`${d.domain}'s registration ends ${dateText(d.expires, now, c)}, in ${plural(daysLeft(d.expires, now), "day")}. Renew it with your registrar so ${hostName(c.host) || d.domain} keeps answering.`],
  },
  "release": {
    // NetBird's own server (1.3.27) collapses apart from its devices' update, which shares the package's name.
    // A release that fixes a security problem (1.3.7, the Security-fix flag, index.js securityBetween): says so first.
    row: "a5", k: "update", emoji: (d) => (d.security ? "🛡️" : "📦"), level: "passive", collapse: (d) => `update:${d.pkg}${d.pkg === "netbird" && !d.devices ? "-server" : ""}`, badge: false, urgency: "normal", ttl: 3 * DAY_S, sheet: "upkeep",
    title: (d) => (d.devices ? `Update available · ${d.devices.length === 1 ? d.devices[0].name : `${d.devices.length} devices`}`
      : d.security ? `Security fix · ${SEC_NAME[d.pkg] || d.pkg}`
      : `Update available · ${d.pkg === "helper" ? "pingaling helper" : d.pkg === "netbird" ? "NetBird" : d.pkg}`),
    body: (d, c) => {
      if (d.security && !d.devices) return [`${SEC_NAME[d.pkg] || d.pkg} ${d.new} is out and fixes a security problem. You run ${d.old}. Tap for what's new and how to update.`];
      // The server helper (1.0.13): it never installs itself, so the tap leads to its new command.
      if (d.pkg === "helper") return [`pingaling helper ${d.new} is ready. ${d.host || "Your server"} runs ${d.old}. Tap, then copy the new command in ${plainKind(c.kind) ? "Upkeep" : `Settings › ${wg(c) ? "WireGuard" : "headscale"}`} and run it there.`];
      // A self-hosted NetBird server (1.3.27): the machine it runs on.
      if (!d.devices && d.pkg === "netbird") return [`NetBird ${d.new} is out. Your NetBird server${d.host ? ` on ${d.host}` : ""} runs ${d.old}. Tap for what's new and the update.`];
      if (!d.devices) return [`${d.pkg} ${d.new} is out. You run ${d.old}. Tap for what's new and the update command.`];
      // A tailnet's devices, or a NetBird network's: the client's own name.
      const client = d.pkg === "netbird" ? "NetBird" : "Tailscale";
      if (d.devices.length === 1) return [`${client} ${d.new} is out. ${d.devices[0].name} runs ${d.devices[0].old || "an older one"}.`];
      return [`${and(d.devices.map((n) => n.name))} can update to ${client} ${d.new}.`];
    },
  },
  "daily": {
    // A tap opens the cockpit, whose page checks everything again.
    row: "a6", k: "daily", emoji: (d, c) => (d.problems && d.problems.length ? (c.classic ? "💛" : "🟡") : (c.classic ? "💕🍀" : "🟢")), level: "active", collapse: () => "daily", badge: true, urgency: "normal", ttl: DAY_S / 2, sheet: null,
    title: (d, c) => (d.problems && d.problems.length ? `Daily check · ${c.name}` : `All clear · ${c.name}`),
    // `notes` (helper 1.1.0): said on a good day too, without making it a bad
    // one ("homelab wants a reboot for a kernel update.").
    body: (d) => [...(d.problems && d.problems.length ? d.problems : ["Everything is up. Tap to re-check."]), ...(d.notes || [])],
  },
  "access": {
    row: "a12", k: "access", emoji: "🔑", level: "active", collapse: (d) => `access:${d.at}`, badge: false, urgency: "high", ttl: 3 * DAY_S, sheet: null,
    title: (d, c) => `Keys or access changed · ${c.name}`,
    body: (d) => [...d.lines, d.made ? "If nobody meant to, check headscale now." : "If that wasn't you, check headscale now."],
  },
  // a4, the admin page (the personal edition's ⚠️🖥️ and ✅🖥️): down once, no repeats,
  // and back replacing it (the same collapse label).
  "admin.down": {
    row: "a4", k: "admin-down", emoji: "🖥️", level: "active", collapse: () => "admin", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Admin down · ${c.name}`,
    body: (d, c, now) => [`The admin page at ${hostName(c.host) || c.name}${d.path || "/admin"} hasn't answered since ${clockText(d.since, now, c)}.`, "Your tailnet itself is fine."],
  },
  "admin.up": {
    row: "a4", k: "admin-up", emoji: "✅", level: "passive", collapse: () => "admin", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Admin back · ${c.name}`,
    body: (d, c, now) => [`Down ${durText(d.until - d.since)}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  // a9's other pair (the personal edition's a9x): online, but no longer offering the
  // internet, and carrying it again. Its own collapse label, which the
  // "again" of the same set shares; no badge (the badge's open problems are
  // the server and offline exit nodes).
  "node.noexit": {
    row: "a9", k: "node-noexit", emoji: "📡", level: "active", collapse: (d) => `noexit:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Exit node not carrying internet · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => {
      if (d.nodes.length === 1) {
        // NetBird's exit node is a route (1.3.7): no switch on the device, no approval.
        return [`Online, but not offering the internet since ${clockText(d.nodes[0].since, now, c)}.`,
          `Anything using it as an exit node has no internet. ${c && c.kind === "netbird" ? "Its exit-node route may be switched off or removed in NetBird's dashboard."
            : '"Run as exit node" may be switched off, or its exit route no longer approved.'}`];
      }
      return [...d.nodes.map((n) => `${n.name} not offering the internet since ${clockText(n.since, now, c)}.`), "Anything using them as an exit node has no internet."];
    },
  },
  "node.exit": {
    row: "a9", k: "node-exit", emoji: "✅", level: "passive", collapse: (d) => `noexit:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Exit node carrying internet again · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => d.nodes.map((n) => `No internet through ${d.nodes.length === 1 ? "it" : n.name} for ${durText(n.until - n.since)}, ${rangeText(n.since, n.until, now, c)}.`),
  },
  // a22 (1.3), any device you pick (index.js PICKED_ROWS): off the tailnet for the row's delay, several that crossed
  // in one tick in one alert; back once it has been online 5 minutes, replacing the alert it answers when that whole
  // set is back (the same collapse label, as a9's); a device that keeps dropping says so once and is held until it
  // has been steady for an hour. Never Time Sensitive and no badge (the badge is the server and watched exit
  // nodes). The words say what's known: off the tailnet, never "down" (it may only be asleep, App Store 2.3.1).
  "device.offline": {
    row: "a22", k: "device-off", emoji: "🔌", level: "active", collapse: (d) => `dev:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Device offline · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => {
      const where = (n) => (n.city ? `, in ${n.city}` : "");
      if (d.nodes.length === 1) return withHint([`Off the ${netWord(c)} since ${clockText(d.nodes[0].since, now, c)}${where(d.nodes[0])}.`], ispLine(d));
      return withHint(d.nodes.map((n) => `${n.name} off the ${netWord(c)} since ${clockText(n.since, now, c)}${where(n)}.`), ispLine(d));
    },
  },
  "device.online": {
    row: "a22", k: "device-back", emoji: "✅", level: "passive", badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    collapse: (d) => (d.whole ? `dev:${d.whole}` : `devback:${idList(d.nodes.map((n) => n.id))}`),
    title: (d) => `Back online · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c, now) => (d.nodes.length === 1
      ? [`Off ${durText(d.nodes[0].until - d.nodes[0].since)}, ${rangeText(d.nodes[0].since, d.nodes[0].until, now, c)}.`]
      : d.nodes.map((n) => `${n.name} off ${durText(n.until - n.since)}, ${rangeText(n.since, n.until, now, c)}.`)),
  },
  // Its 3rd drop in 2 hours (`n` drops since `first`, each `min` to `max` minutes): said once instead of another
  // Device offline; Steady again after an hour online answers it (the same collapse label). 1.3.39: an exit node's too,
  // sent as a9 instead of another Exit node offline (`exit`: it ends with a9's 📡).
  "device.flap": {
    row: "a22", k: "device-flap", emoji: (d) => (d.exit ? "📡" : "🔌"), level: "active", collapse: (d) => `devflap:${d.nodes[0].id}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Keeps dropping · ${d.nodes[0].name}`,
    body: (d, c, now) => [`Off ${d.n} times since ${clockText(d.first, now, c)}, ${d.min === d.max ? d.min : `${d.min} to ${d.max}`} min each. pingaling says once more when it's been steady for an hour.`],
  },
  "device.steady": {
    row: "a22", k: "device-steady", emoji: "✅", level: "passive", collapse: (d) => `devflap:${d.nodes[0].id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => `Steady again · ${d.nodes[0].name}`,
    body: () => ["Online for an hour without dropping."],
  },
  // a39 (1.3.36, gadgets.js checkGadgets): home-network gadgets you watch that missed two of the helper's pings in a
  // row, several that crossed in one tick in one alert; back once it has answered 5 minutes, replacing the alert it
  // answers when that whole set is back (the same collapse label, as a22's). Active, no badge, a notice; it opens
  // Devices › Home network (`pkg` "gadgets"). The emoji is the first gadget's own (🖨️ for a printer), 🛜 for a name
  // that says nothing. The words say what's known: not answering on the server's network (it may only be asleep, App
  // Store 2.3.1). `box`: a plain helper's machine's name, whose network it is.
  "gadget.offline": {
    row: "a39", k: "gadget-off", emoji: (d) => gadgetEmoji(d.gadgets && d.gadgets[0] && d.gadgets[0].name), level: "active",
    collapse: (d) => `gad:${idList(d.gadgets.map((g) => g.id))}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices", pkg: () => "gadgets",
    title: (d) => `Gadget offline · ${namesText(d.gadgets.map((g) => g.name))}`,
    body: (d, c, now) => {
      const since = Math.min(...d.gadgets.map((g) => g.since || now));
      return d.gadgets.length === 1
        ? [`${d.gadgets[0].name} has been offline on ${c.name}'s network since ${clockText(since, now, c)}.`, `It stopped answering ${c.name}'s pings (${d.gadgets[0].ip}).`]
        : [`${and(d.gadgets.map((g) => g.name))} have been offline on ${c.name}'s network since ${clockText(since, now, c)}.`, `They stopped answering ${c.name}'s pings.`];
    },
  },
  "gadget.online": {
    row: "a39", k: "gadget-back", emoji: "✅", level: "passive", badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices", pkg: () => "gadgets",
    collapse: (d) => (d.whole ? `gad:${d.whole}` : `gadback:${idList(d.gadgets.map((g) => g.id))}`),
    title: (d) => `Back online · ${namesText(d.gadgets.map((g) => g.name))}`,
    body: (d, c, now) => (d.gadgets.length === 1
      ? [`Offline ${durText(d.gadgets[0].until - d.gadgets[0].since)}, ${rangeText(d.gadgets[0].since, d.gadgets[0].until, now, c)}.`]
      : d.gadgets.map((g) => `${g.name} offline ${durText(g.until - g.since)}, ${rangeText(g.since, g.until, now, c)}.`)),
  },
  // a23 (1.3.2), Relay only: online devices whose round trip from the server went through a relay for 3 checks in a
  // row (index.js checkRelayed), several that crossed in one tick in one alert. Once per stretch: no back alert, and
  // nothing again until it has gone direct. Active (a passive alert reaches the phone silently, so a row someone
  // switched on would look broken), no badge, a notice. The words say what's known: slower, a usual cause.
  "device.relay": {
    row: "a23", k: "relay", emoji: (d) => (d.combo ? COMBO_EMOJI : "🐢"), level: "active", collapse: (d) => `relay:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => (d.combo ? comboTitle(d) : `On a relay · ${namesText(d.nodes.map((n) => n.name))}`),
    body: (d) => (d.combo ? comboBody(d) : [d.nodes.length === 1
      ? `${d.nodes[0].name} has been on a relay for about ${RELAY_MIN} min, so it's slower. A firewall or router change is the usual cause.`
      : `${and(d.nodes.map((n) => n.name))} have been on a relay for about ${RELAY_MIN} min, so they're slower. A firewall or router change is the usual cause.`]),
  },
  // a24 (1.3.4), Flaky device: each device's drops in the last hour (`n`), several that crossed in one tick in one
  // alert. No back alert: at most once in 6 hours for each (index.js checkFlaky). Active, no badge, a notice.
  "device.flaky": {
    row: "a24", k: "flaky", emoji: "📶", level: "active", collapse: (d) => `flaky:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => `Flaky device · ${namesText(d.nodes.map((n) => n.name))}`,
    body: (d) => [`${and(d.nodes.map((n, i) => `${n.name}${i ? "" : " dropped"} ${plural(n.n, "time")}`))} in the last hour.`,
      `A weak Wi-Fi signal, a loose cable or ${d.nodes.length === 1 ? "its" : "their"} power is the usual cause.`],
  },
  // a25 (1.3.4), Shared network down: the networks (`cidrs`) every device sharing them (`nodes`) has been off for 10
  // minutes, since `since`; back once one of them is online again, replacing it when it answers that whole set
  // (`whole`, as a22's). The words say what's known: nothing on the tailnet can reach it.
  "net.down": {
    row: "a25", k: "net-down", emoji: "🔗", level: "active", collapse: (d) => `net:${d.cidrs.join(",")}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Shared network down · ${namesText(d.cidrs)}`,
    body: (d, c, now) => [`${and(d.cidrs)} ${d.cidrs.length === 1 ? "is" : "are"} unreachable: ${and(d.nodes.map((n) => n.name))} ${d.nodes.length === 1 ? "is" : "are"} off.`,
      `Off since ${clockText(d.since, now, c)}. Nothing on the ${netWord(c)} can reach ${d.cidrs.length === 1 ? "it" : "them"} until ${d.nodes.length === 1 ? "it's" : "one is"} back.`],
  },
  "net.back": {
    row: "a25", k: "net-back", emoji: "✅", level: "passive", badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    collapse: (d) => (d.whole ? `net:${d.whole}` : `netback:${d.cidrs.join(",")}`),
    title: (d) => `Shared network back · ${namesText(d.cidrs)}`,
    body: (d, c, now) => [`${and(d.cidrs)} ${d.cidrs.length === 1 ? "is" : "are"} reachable again: ${and(d.nodes.map((n) => n.name))} ${d.nodes.length === 1 ? "is" : "are"} back.`,
      `Unreachable ${durText(d.until - d.since)}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  // a26 (1.3.4), Packet loss: online devices the helper's pings from the server lost LOSS_PCT% or more to (`pl`, the
  // last reading's) over LOSS_MIN minutes (index.js checkLoss), several in one alert. Once per stretch, as a23.
  "device.loss": {
    row: "a26", k: "loss", emoji: (d) => (d.combo ? COMBO_EMOJI : "📉"), level: "active", collapse: (d) => `loss:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => (d.combo ? comboTitle(d) : `Packet loss · ${namesText(d.nodes.map((n) => n.name))}`),
    body: (d, c) => (d.combo ? comboBody(d) : [`Losing ${and(d.nodes.map((n, i) => `${n.pl}%${i ? "" : " of packets"} to ${n.name}`))}.`,
      `${c.name}'s pings to ${d.nodes.length === 1 ? "it" : "them"} have lost ${LOSS_PCT}% or more for about ${LOSS_MIN} min. A weak Wi-Fi signal or a busy link is the usual cause.`]),
  },
  // a37 (1.3.7), Exit node slow: exit nodes whose round trip from the server (`ms`, the last reading's) has stayed at
  // SLOW_X times their own typical (`typ`) and SLOW_PLUS_MS over it for SLOW_MIN minutes (exitslow.js checkExitSlow),
  // several in one alert. Once per slow spell, no back alert, as a23 and a26. 1.3.39: two or more of a37, a26 and a23
  // for one device in one tick are one push (`combo`, Connection trouble), sent as the first of them that crossed.
  "node.slow": {
    row: "a37", k: "node-slow", emoji: "🐌", level: "active", collapse: (d) => `slow:${idList(d.nodes.map((n) => n.id))}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => (d.combo ? comboTitle(d) : `Exit node slow · ${namesText(d.nodes.map((n) => n.name))}`),
    body: (d) => (d.combo ? comboBody(d) : d.nodes.length === 1
      ? [`${d.nodes[0].name} has been slow for about ${SLOW_MIN} min: ${msText(d.nodes[0].ms)}, usually ${msText(d.nodes[0].typ)}.`,
        "Anyone going out through it will feel it.", ...altLine(d)]
      : [...d.nodes.map((n) => `${n.name}: ${msText(n.ms)}, usually ${msText(n.typ)}.`),
        `They've been slow for about ${SLOW_MIN} min. Anyone going out through them will feel it.`]),
  },
  // a27 (1.3.25), Internet down: a place (`place`, its name: "Metro ISP · Quillport") whose devices (`nodes`) all went off
  // the tailnet together at `since`; `server`: a server of the user's still answers (headscale; not a Tailscale
  // tailnet). Back once one of them is online again (`until`: when it came back), replacing it (the same label,
  // `home:<key>`, the address's digest). The words say what's known: off the tailnet together, and the likely cause.
  "home.down": {
    row: "a27", k: "home-down", emoji: "🏠", level: "active", collapse: (d) => `home:${d.key}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Internet down · ${d.place}`,
    body: (d, c, now) => [`${few(d.nodes.map((n) => n.name))} went off the ${netWord(c)} together at ${clockText(d.since, now, c)}.`,
      d.server ? `${c.name} still answers, so it looks like the internet or the power there.` : "Looks like the internet or the power there."],
  },
  "home.back": {
    row: "a27", k: "home-back", emoji: "✅", level: "passive", collapse: (d) => `home:${d.key}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => `Internet back · ${d.place}`,
    body: (d, c, now) => [`${few(d.nodes.map((n) => n.name))} ${d.nodes.length === 1 ? "is" : "are"} back on the ${netWord(c)}.`,
      `Out ${durText(Math.max(0, d.until - d.since))}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  // a28 (1.3.25), New address: the place's devices (`nodes`) all on one new public address together. `addr`: that
  // address as the watcher read it this tick (an IPv4, or an IPv6 network as /64), never kept; null when it couldn't
  // read it (then the words say only that it changed). The old one is never kept (no raw address in KV).
  // 1.3.8 (a28 grown): one device alone, which only an anchor can be. `srv`: the server's own node (a data center, or
  // alone at home): "Server's address changed · homelab". `exit`: an approved exit node's name, its home moved; with
  // `cloud` (its network a hosting provider's, netkind.js) only its address changed.
  "home.moved": {
    row: "a28", k: "home-addr", emoji: "📍", level: "active", collapse: (d) => `homeaddr:${d.key}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d, c) => (d.srv ? `Server's address changed · ${c.name}` : `New address · ${d.place}`),
    body: (d, c) => {
      const to = d.addr ? `: ${d.addr}` : "";
      if (d.srv) return [`${c.name} has a new internet address${to}.`, `Anything that reaches ${c.name} by its old address, like a DNS name, needs the new one.`];
      if (d.exit && d.cloud) return [`${d.exit} has a new internet address${to}.`, "Anything that reaches it by its old address needs the new one."];
      if (d.exit) return [`${d.exit}'s home moved to a new internet address${to}.`,
        "It usually changes after a router restart. Anything that reaches this place by its old address needs the new one."];
      return [`${few(d.nodes.map((n) => n.name))} moved to a new internet address together${to}.`,
        "It usually changes after a router restart. Anything that reaches this place by its old address needs the new one."];
    },
  },
  // a41 (1.3.8, exitip.js), Exit IP changed: exit node `id` (`name`) goes out to the internet from a new address. `was`
  // and `now`: the networks it went out on before and now, in words ("Fiber ISP · Quillport"), or null where Cloudflare
  // couldn't place one; never the address. Active, no badge; a tap opens that exit's device row.
  "exit.ip": {
    row: EXITIP_ROW, k: "exit-ip", emoji: "🔁", level: "active", collapse: (d) => `exitip:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => `${d.name}'s IP changed`,
    body: (d) => [d.was && d.now && d.was !== d.now ? `It was on ${d.was}, now ${d.now}.`
      : d.now && d.was === d.now ? `New address, still on ${d.now}.`
      : d.now ? `It goes out from a new address now, on ${d.now}.` : "It goes out from a new address now.",
    "Sites that remember where you sign in from may ask you to verify again."],
  },
  // a60 (1.3.8, exits.js checkNoNet), Exit has no internet: exit node `id` (`name`) online, nothing getting past it to the
  // internet since `since` (ms). `riders`: the devices going out through it, by name; `alt`: the best standby exit
  // ({id, name, why}). Back (`exit.net`): `until`, replacing it (the same label).
  "exit.nonet": {
    row: EXITS_ROW, k: "exit-no-internet", emoji: "🚧", level: "time-sensitive", collapse: (d) => `nonet:${d.id}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "devices",
    title: (d) => `Exit has no internet · ${d.name}`,
    body: (d, c, now) => [`${d.name} is online, but nothing has gotten through it to the internet since ${clockText(d.since, now, c)}. Often a VPN tunnel behind it dropped.`,
      Array.isArray(d.riders) && d.riders.length ? `${few(d.riders)} ${d.riders.length === 1 ? "goes" : "go"} out through it, so ${d.riders.length === 1 ? "it has" : "they have"} no internet.`
        : "Anything going out through it has no internet.",
      ...altLine(d)],
  },
  "exit.net": {
    row: EXITS_ROW, k: "exit-internet-back", emoji: "✅", level: "passive", collapse: (d) => `nonet:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d) => `Exit has internet again · ${d.name}`,
    body: (d, c, now) => [`${d.name} carries the internet again.`, `Out ${durText(Math.max(0, d.until - d.since))}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  // a19, the server's own trouble from its helper (index.js checkTrouble):
  // once when it starts, again for a new kind while it lasts (the body names
  // all that is open), and healthy once when it all clears, replacing it.
  "server.trouble": {
    row: "a19", k: "server-trouble", emoji: "⚠️", level: "active", collapse: () => "trouble", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Server trouble · ${c.name}`,
    body: (d, c) => troubleLines(d, c),
  },
  "server.healthy": {
    row: "a19", k: "server-healthy", emoji: "✅", level: "passive", collapse: () => "trouble", badge: false, urgency: "normal", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Server healthy · ${c.name}`,
    body: (d, c) => [`${c.name} is healthy again.`],
  },
  // a29 (1.3.31), SSH sign-in: the sign-ins from outside the tailnet the helper read since the last said (`logins`,
  // oldest first: {at, u, ip, m?, lan?}; index.js checkSsh), several in one tick in one alert. `ip` is said here and
  // never kept in the clear. `lan`: a private address, said as the local network (on a WireGuard server,
  // or WireGuard: its tunnel's addresses are private too). Active, no badge, a notice; no back alert.
  // 1.3.39: only pairs of user and address new in 30 days, at most one push an hour (serverwatch.js checkSsh); the ones
  // held inside the hour come in the next, `more` counting any past the 20 kept. One that has left the helper's list by
  // then has no `ip`: "from a new address".
  "server.ssh": {
    row: "a29", k: "ssh", emoji: "🔑", level: "active", collapse: (d) => `ssh:${d.logins[d.logins.length - 1].at}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => (sshCount(d) === 1 ? `SSH sign-in · ${c.name}` : `${sshCount(d)} SSH sign-ins · ${c.name}`),
    body: (d, c, now) => {
      const lan = wg(c) ? "your local network or WireGuard" : "your local network";
      const how = (x) => (x.m === "key" ? " with a key" : x.m === "password" ? " with a password" : "");
      const last = `If that wasn't you, check who has access to ${c.name}.`;
      const n = sshCount(d);
      if (n === 1) {
        const [x] = d.logins;
        return [`${x.u} signed in from ${x.ip ? `${x.ip}${x.lan ? ` on ${lan}` : ""}` : "a new address"}${how(x)} at ${clockText(x.at, now, c)}.`, last];
      }
      const shown = d.logins.slice(-4);
      return [...shown.map((x) => `${x.u} from ${x.ip ? `${x.ip}${x.lan ? ` (${lan})` : ""}` : "a new address"}${how(x)}, ${clockText(x.at, now, c)}.`),
        ...(n > shown.length ? [`And ${n - shown.length} more.`] : []), last];
    },
  },
  // a30 (1.3.31), Restarted on its own: the server's new boot (`boot`, when, from the helper's boot time), when no reboot
  // from Upkeep or Stay quiet window was around it (index.js checkRestart). `waited`: a reboot was waiting for updates
  // just before, so automatic updates may have done it. Active, no badge, a notice; once per boot.
  "server.restarted": {
    row: "a30", k: "restarted", emoji: "🔄", level: "active", collapse: (d) => `boot:${d.boot}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Restarted on its own · ${c.name}`,
    body: (d, c, now) => [`${c.name} restarted on its own at ${clockText(d.boot, now, c)}: a power cut, a crash or your host restarting it.`,
      ...(d.waited ? ["A reboot was waiting for updates, so automatic updates may have done it."] : [])],
  },
  // a31 (1.3.31), DNS changed: the server's own name (`host`) points to addresses (`addrs`, as that day's look-up read
  // them, never kept) it hasn't in 30 days (index.js checkDns). Active, no badge, a notice; once per new address.
  "server.dns": {
    row: "a31", k: "dns", emoji: "🌐", level: "active", collapse: (d) => `dns:${d.host}`.slice(0, 64), badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    title: (d) => `DNS changed · ${d.host}`,
    body: (d) => [`${d.host} now points to ${and(d.addrs)}, ${d.addrs.length === 1 ? "an address" : "addresses"} it hasn't used in 30 days.`,
      "If you didn't change it, check its DNS records where your domain is registered."],
  },
  // a32 (1.3.31), Too hot: the helper's reading at HOT_C or more on 2 readings in a row (`temp`), or a Pi throttling
  // now (`now`; `uv`: under-voltage too), once per stretch (index.js checkHot); back to normal once, replacing it, when
  // it's under HOT_CLEAR with nothing throttled. Both units: the watcher doesn't know the phone's Weather unit.
  "server.hot": {
    row: "a32", k: "hot", emoji: "🌡️", level: "active", collapse: () => "hot", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => (d.temp >= HOT_C ? `Too hot · ${c.name}` : `Slowing down · ${c.name}`),
    body: (d, c) => {
      const t = Number.isInteger(d.temp) ? `${d.temp} °C (${fahrenheit(d.temp)} °F)` : "";
      if (d.temp >= HOT_C) {
        return [`${c.name} is at ${t}${d.now ? " and slowing itself down to cool off" : ""}.`,
          d.uv ? "It isn't getting enough power either: check its power supply." : "Check its fan and that air can get to it."];
      }
      return d.uv ? [`${c.name} isn't getting enough power and is slowing itself down.`, "A weak power supply or cable is the usual cause."]
        : [`${c.name} is slowing itself down${t ? ` at ${t}` : ""}.`, "Heat is the usual cause: check its fan and that air can get to it."];
    },
  },
  "server.cool": {
    row: "a32", k: "cool", emoji: "✅", level: "passive", collapse: () => "hot", badge: false, urgency: "normal", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Back to normal · ${c.name}`,
    body: (d, c) => [`${c.name} is back to normal${Number.isInteger(d.temp) ? ` at ${d.temp} °C (${fahrenheit(d.temp)} °F)` : ""}, and not slowing itself down.`],
  },
  // a40 (1.3.8), Runaway CPU (serverwatch.js checkCpu): the CPU busy since `since` (ms), this minute's share `pct`, and
  // the busiest program `top` with its share `tp` of the whole CPU, when the helper could tell. A notice once a run, at
  // most once every CPU_GAP_H hours; no back alert. A tap opens Health.
  "server.cpu": {
    row: "a40", k: "cpu", emoji: "🔥", level: "active", collapse: () => "cpu", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Runaway CPU · ${c.name}`,
    body: (d, c, now) => [`${c.name}'s CPU has been ${CPU_BUSY}% busy or more for ${durText(Math.max(CPU_RUN_MIN * 60e3, now - d.since))}${Number.isInteger(d.pct) ? ` (${d.pct}% now)` : ""}.`,
      d.top ? `The busiest program is ${d.top}${Number.isInteger(d.tp) ? `, at about ${d.tp}% of the CPU` : ""}. If you don't know it, check it: a stuck process or a crypto miner can do this.`
        : "If nothing on it should be that busy, check it: a stuck process or a crypto miner can do this."],
  },
  // a70 (1.3.8, control.js checkPeerRelay), Peer relay: `pairs` new to the server's peer relay ([[{id, name}, {id, name}]],
  // the roaming device first), the relay off since `since` (its old `port`), or back after it (`until`). The server's
  // own relay is "relay · <name>" (never "DERP"). A pair opens the first device's page; off and back open Upkeep.
  "prelay.pair": {
    row: "a70", k: "peer-relay-pair", emoji: "🌉", level: "active", collapse: (d) => `prelay:${(d.pairs || []).map((p) => p.map((x) => x.id).join("-")).join(",")}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "devices",
    title: (d, c) => `${(d.pairs || []).map((p) => p.map((x) => x.name).join(" ↔\uFE0E ")).join(", ")} · relay · ${c.name}`,
    body: (d, c) => {
      const one = (d.pairs || []).length === 1;
      return [`The network one of ${one ? "them" : "each pair"} is on blocks a direct path, so Tailscale is carrying ${one ? "them" : "each pair"} over UDP through ${c.name}'s peer relay. Calls and streams should hold up.`];
    },
  },
  "prelay.off": {
    row: "a70", k: "peer-relay-off", emoji: "⚠️", level: "active", collapse: () => "prelay", badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:peerrelay",
    title: (d, c) => `Peer relay off · ${c.name}`,
    body: (d, c, now) => [`Off for ${durText(now - d.since)}. Devices whose network blocks a direct path now go through Tailscale's slower TCP relays.`,
      `On ${c.name}: sudo tailscale set --relay-server-port=${d.port || 40000}`],
  },
  "prelay.back": {
    row: "a70", k: "peer-relay-back", emoji: "✅", level: "passive", collapse: () => "prelay", badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:peerrelay",
    title: (d, c) => `Peer relay back · ${c.name}`,
    body: (d) => [`Back after ${durText(Math.max(d.until - d.since, 60e3))}, on UDP ${d.port}.`],
  },
  // a33 (1.3.6), the disk-full forecast (index.js checkDiskFill): "At this rate, homelab's disk fills in about 12 days."
  // and how fast it grows. A notice, no badge, no back alert; a tap opens Upkeep's disk row.
  "disk.fill": {
    row: "a33", k: "disk-fill", emoji: "📈", level: "active", collapse: () => "diskfill", badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:disk",
    title: (d, c) => `Disk filling · ${c.name}`,
    body: (d, c) => [fillLine(d, c.name), fillRate(d)],
  },
  // I'm on it (1.3.6, pingaling Pro, appapi.js takeOutage): someone tapped it on Server down or Still down.
  // Not a row of its own (a1's): it goes once to the other devices that get alerts, never back to the one that took
  // it. Active, no badge, its own collapse, so the outage's own alert stays.
  "server.taken": {
    row: "a1", k: "taken", emoji: "👋", level: "active", collapse: () => "taken", badge: false, urgency: "normal", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `On it · ${c.name}`,
    body: (d, c, now) => [`${d.who} is on it: ${c.name} is down since ${clockText(d.since, now, c)}.`],
  },
  // a34 (1.3.7), Headplane down (servertools.js checkHeadplane): the helper's word on its container or service (`s`:
  // stopped, restarting, unhealthy, paused, failed, gone; `x` a stopped container's exit code; `unit` its own systemd
  // service), or (`outside`) its page at the admin path not answering from outside while the helper says it runs.
  // Back once, replacing it.
  "hp.down": {
    row: "a34", k: "hp-down", emoji: "🛩️", level: "active", collapse: () => "headplane", badge: false, urgency: "high", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Headplane down · ${c.name}`,
    body: (d, c) => [hpWhy(d, c), "Your tailnet itself is fine."],
  },
  // a35 (1.3.7), Access rules changed (servertools.js checkRules): headscale's access rules on the server changed
  // (`changed`, at `at`; `none`: there are none now), or this headscale doesn't accept them (`ok: false`, its words
  // `why`). `back`: Upkeep's Roll back offers the nightly copy from before the change. A tap opens Upkeep's Access
  // rules row.
  "rules.changed": {
    row: "a35", k: "rules", emoji: "📜", level: "active", collapse: () => "rules", badge: false, urgency: "high", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:rules",
    title: (d, c) => (d.changed ? `Access rules changed · ${c.name}` : `Access rules not accepted · ${c.name}`),
    body: (d, c, now) => {
      const lines = [];
      if (d.changed) {
        lines.push(d.none ? `Your access rules on ${c.name} were removed at ${clockText(d.at, now, c)}, so every device can reach every other.`
          : `Your access rules on ${c.name} changed at ${clockText(d.at, now, c)}.`);
      }
      if (d.ok === false) {
        const why = d.why ? `: ${String(d.why).replace(/[.!?]$/, "")}` : "";
        lines.push(`headscale ${d.changed ? "doesn't accept them" : `on ${c.name} doesn't accept your access rules any more`}${why}.`);
        lines.push(`It won't start on them, so fix them${d.back ? " or roll them back in Upkeep" : ""} before it next restarts.`);
      } else lines.push(d.back ? "If that wasn't you, roll them back in Upkeep." : "If that wasn't you, check headscale now.");
      return lines;
    },
  },
  // a45 (1.3.8), MagicDNS boot trap (hstools.js checkBootDns): `rc` 100.100.100.100 in resolv.conf, `ad` Tailscale on
  // the server taking the tailnet's DNS. Once while it's there; no back alert. A tap opens Upkeep's DNS at boot row.
  "server.bootdns": {
    row: "a45", k: "bootdns", emoji: "🪤", level: "active", collapse: () => "bootdns", badge: false, urgency: "high", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:bootdns",
    title: (d, c) => `MagicDNS boot trap · ${c.name}`,
    body: (d, c) => [`${c.name} looks names up through your tailnet's own MagicDNS${d.rc ? " (100.100.100.100)" : ""}. After a reboot, headscale can wait on DNS that needs headscale, and never start.`,
      d.ad ? `The fix, on ${c.name}: sudo tailscale set --accept-dns=false. Upkeep has it to copy.` : `The fix: put plain DNS servers in /etc/resolv.conf on ${c.name}. Upkeep says how.`],
  },
  // a46 (1.3.8), Sign-in down (hstools.js checkSignIn): headscale's OpenID provider `h` not answering since `since`.
  // Back once, replacing it. A tap opens Upkeep's Sign-in row.
  "server.signin": {
    row: "a46", k: "signin", emoji: "🪪", level: "active", collapse: () => "signin", badge: false, urgency: "high", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:signin",
    title: (d, c) => `Sign-in down · ${c.name}`,
    body: (d, c, now) => [`${d.h}, the OpenID provider headscale on ${c.name} signs people in with, hasn't answered for ${durText(Math.max(SIGNIN_MIN * 60e3, now - d.since))}.`,
      "Until it does, nobody can sign a new device in. Devices already in stay connected."],
  },
  "server.signin-back": {
    row: "a46", k: "signin-back", emoji: "✅", level: "passive", collapse: () => "signin", badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    pkg: () => "srv:signin",
    title: (d, c) => `Sign-in back · ${c.name}`,
    body: (d, c, now) => [`${d.h} answers again, so new devices can sign in. Down ${durText(d.until - d.since)}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  "hp.up": {
    row: "a34", k: "hp-up", emoji: "✅", level: "passive", collapse: () => "headplane", badge: false, urgency: "normal", ttl: DAY_S, sheet: "uptime",
    title: (d, c) => `Headplane back · ${c.name}`,
    body: (d, c, now) => [`Down ${durText(d.until - d.since)}, ${rangeText(d.since, d.until, now, c)}.`],
  },
  // a20, container health from the helper (1.3, docker.js checkDocker): stopped, unhealthy and a restart loop once
  // per container per trouble, several of a kind in one tick in one alert; running again once, replacing the alert
  // it answers when that whole set is back (the same collapse label, as a9's). A tap opens the app's Containers
  // (sheet "containers"; only apps that know "docker" get a20 at all).
  "container.down": {
    row: "a20", k: "container-down", emoji: "🛑", level: "active", collapse: (d) => d.group, badge: false, urgency: "high", ttl: DAY_S, sheet: "containers",
    title: (d) => `Container stopped · ${namesText(d.containers.map((x) => x.name))}`,
    body: (d, c) => {
      const why = (x) => (x.oom ? "out of memory" : x.x ? `exit code ${x.x}` : "");
      if (d.containers.length === 1) {
        const [x] = d.containers;
        return [x.oom ? `${x.name} ran out of memory and stopped on ${c.name}.` : `${x.name} stopped on ${c.name}${x.x ? ` with exit code ${x.x}` : ""}.`, "It won't start again on its own."];
      }
      return [...d.containers.map((x) => `${x.name}${why(x) ? `: ${why(x)}` : ""}.`), `They stopped on ${c.name} and won't start again on their own.`];
    },
  },
  "container.unhealthy": {
    row: "a20", k: "container-unhealthy", emoji: "🩺", level: "active", collapse: (d) => d.group, badge: false, urgency: "high", ttl: DAY_S, sheet: "containers",
    title: (d) => `Unhealthy · ${namesText(d.containers.map((x) => x.name))}`,
    body: (d, c) => (d.containers.length === 1
      ? [`${d.containers[0].name}'s health check is failing on ${c.name}. It's still running.`]
      : [`The health checks of ${and(d.containers.map((x) => x.name))} are failing on ${c.name}. They're still running.`]),
  },
  "container.loop": {
    row: "a20", k: "container-loop", emoji: "🔁", level: "active", collapse: (d) => d.group, badge: false, urgency: "high", ttl: DAY_S, sheet: "containers",
    title: (d) => `Restart loop · ${namesText(d.containers.map((x) => x.name))}`,
    body: (d, c) => (d.containers.length === 1
      ? [`${d.containers[0].name} restarted ${d.containers[0].r || LOOP_N} times in ${LOOP_MIN} min on ${c.name}.`, "It keeps stopping soon after it starts."]
      : [...d.containers.map((x) => `${x.name}: ${x.r || LOOP_N} restarts in ${LOOP_MIN} min.`), `They keep stopping soon after they start, on ${c.name}.`]),
  },
  "container.up": {
    row: "a20", k: "container-up", emoji: "✅", level: "passive", collapse: (d) => d.group, badge: false, urgency: "normal", ttl: DAY_S, sheet: "containers",
    title: (d) => `Running again · ${namesText(d.containers.map((x) => x.name))}`,
    body: (d, c, now) => {
      const was = { stopped: "stopped", unhealthy: "unhealthy", loop: "in a restart loop" };
      const one = (x) => `${was[x.k] || "stopped"} ${durText(Math.max(0, x.until - x.since))}, ${rangeText(x.since, x.until, now, c)}.`;
      return d.containers.length === 1 ? [one(d.containers[0]).replace(/^./, (x) => x.toUpperCase())] : d.containers.map((x) => `${x.name} ${one(x)}`);
    },
  },
  // a7 from the date the app posts (POST /api/v1/cert), once per
  // certificate, 14 days out.
  "cert.expiring": {
    row: "a7", k: "cert-expiring", emoji: "🔐", level: "active", collapse: (d) => `cert:${d.expires}`, badge: false, urgency: "high", ttl: 3 * DAY_S, sheet: "upkeep",
    title: (d, c) => `Certificate expiring · ${hostName(c.host) || c.name}`,
    body: (d, c, now) => [`It expires in ${plural(daysLeft(d.expires, now), "day")}, on ${dateText(d.expires, now, c)}. It usually renews by itself, so renewal may be failing.`],
  },
  // a15, check-in links (checkins.js beatEvents): late and failed once each,
  // and back replacing either (the same collapse label).
  "checkin.late": {
    row: "a15", k: "checkin-late", emoji: "⏰", level: "active", collapse: (d) => `checkin:${d.id}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "upkeep",
    title: (d) => `Check-in late · ${d.name}`,
    body: (d, c, now) => [`${d.name} hasn't checked in since ${clockText(d.last, now, c)}.${d.every ? ` It usually checks in every ${everyText(d.every)}.` : ""}`],
  },
  "checkin.failed": {
    row: "a15", k: "checkin-failed", emoji: "⚠️", level: "active", collapse: (d) => `checkin:${d.id}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "upkeep",
    title: (d) => `Check-in failed · ${d.name}`,
    body: (d, c, now) => [`${d.name} reported a failure at ${clockText(d.at, now, c)}.`],
  },
  "checkin.back": {
    row: "a15", k: "checkin-back", emoji: "✅", level: "passive", collapse: (d) => `checkin:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "upkeep",
    title: (d) => `Check-in back · ${d.name}`,
    body: (d, c, now) => [d.late
      ? `Checked in at ${clockText(d.until, now, c)}, ${durText(Math.max(0, d.until - d.since))} late.`
      : `Ran OK at ${clockText(d.until, now, c)} after a failure.`],
  },
  // a16 and a17, sites & servers (sites.js siteTick): down once, back
  // replacing it; slow once, quick again replacing it.
  "site.down": {
    row: "a16", k: "site-down", emoji: "🌐", level: "active", collapse: (d) => `site:${d.id}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "sites",
    title: (d) => `Down · ${d.name}`,
    // Page must say (watcher 1.3.36): it answers, without its words, so it hasn't "not answered"; the same alert.
    body: (d, c, now) => [isSaysWhy(d.why)
      ? `${d.target} has been down since ${clockText(d.since, now, c)}: it ${d.why}.`
      : `${d.target} hasn't answered since ${clockText(d.since, now, c)}${d.why ? `: ${d.why}` : ""}.`],
  },
  "site.up": {
    row: "a16", k: "site-up", emoji: "✅", level: "passive", collapse: (d) => `site:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "sites",
    title: (d) => `Back · ${d.name}`,
    body: (d) => [`${d.target} is answering again after ${durText(Math.max(0, d.until - d.since))}.`],
  },
  "site.slow": {
    row: "a17", k: "site-slow", emoji: (d, c) => (c.classic ? "🐢" : "⏱️"), level: "passive", collapse: (d) => `siteslow:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "sites",
    title: (d) => `Slow · ${d.name}`,
    // 1.3.7: the site's own slow line (`slowMs`), else today's 3 s.
    body: (d, c, now) => [`${d.target} has taken over ${(d.slowMs || SLOW_MS) / 1000} s to answer since ${clockText(d.since, now, c)} (${msText(d.ms)} just now).`],
  },
  "site.fast": {
    row: "a17", k: "site-fast", emoji: "✅", level: "passive", collapse: (d) => `siteslow:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "sites",
    title: (d) => `Quick again · ${d.name}`,
    body: (d) => [`${d.target} answers in ${msText(d.ms)} again, after ${durText(Math.max(0, d.until - d.since))} slow.`],
  },
  // a18, a site's certificate or domain (sites.js expiryEvents): once at each threshold, the later replacing the earlier.
  "site.expiring": {
    row: "a18", k: "site-expiring", emoji: (d) => (d.what === "cert" ? "🔐" : "🌐"), level: "active", collapse: (d) => `siteexp:${d.id}:${d.what}`, badge: false, urgency: "normal", ttl: 3 * DAY_S, sheet: "sites",
    title: (d) => `${d.what === "cert" ? "Certificate" : "Domain"} expiring · ${d.name}`,
    body: (d, c, now) => (d.what === "cert"
      ? [`${d.target}'s certificate expires in ${plural(daysLeft(d.expires, now), "day")}, on ${dateText(d.expires, now, c)}. It usually renews by itself, so renewal may be failing.${d.read ? ` pingaling read this date ${dateText(d.read, now, c)}.` : ""}`]
      : [`${d.domain}'s registration ends ${dateText(d.expires, now, c)}, in ${plural(daysLeft(d.expires, now), "day")}. Renew it with your registrar so ${d.name} keeps answering.`]),
  },
  // a36 (1.3.7), Site DNS changed: a site's name (`host`) points to addresses (`addrs`) it hasn't in 30 days, from
  // the daily lookup (sites.js dnsSeen); `was`, the one it had before. Active, no badge, a notice; once per new address.
  "site.dns": {
    row: "a36", k: "site-dns", emoji: "🧭", level: "active", collapse: (d) => `sitedns:${d.id}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "sites",
    title: (d) => `DNS changed · ${d.name}`,
    body: (d) => [`${d.host} now points to ${and(d.addrs)}, ${d.addrs.length === 1 ? "an address" : "addresses"} it hasn't used in 30 days${d.was ? ` (it was ${d.was})` : ""}.`,
      "If you didn't change it, check its DNS records where its domain is registered."],
  },
  // a21, another tool's alert through an incoming link (inbox.js): its own title and message, the link's
  // name after them. Good news (Up, resolved, a low priority) is quiet with ✅. A tool's key (Uptime Kuma's
  // monitor) lets Up replace Down; anything else stands alone.
  "inbox.alert": {
    row: "a21", k: "inbox", emoji: "📥", level: "active", collapse: (d) => `inbox:${d.id}:${d.key || ""}`, badge: false, urgency: "high", ttl: DAY_S, sheet: "inbox",
    title: (d) => (d.t ? `${d.t} · ${d.name}` : d.name),
    body: (d) => (d.b ? [d.b] : []),
  },
  "inbox.ok": {
    row: "a21", k: "inbox-ok", emoji: "✅", level: "passive", collapse: (d) => `inbox:${d.id}:${d.key || ""}`, badge: false, urgency: "normal", ttl: DAY_S, sheet: "inbox",
    title: (d) => (d.t ? `${d.t} · ${d.name}` : d.name),
    body: (d) => (d.b ? [d.b] : []),
  },
  // a11 for everyone: last month, quietly, on the 1st.
  "recap.month": {
    row: "a11", k: "recap", emoji: "🗓️", level: "passive", collapse: (d) => `recap:${d.month}`, badge: false, urgency: "normal", ttl: 3 * DAY_S,
    sheet: (d) => (d.server ? "uptime" : null),
    title: (d, c) => `${MONTH_LONG[Number(String(d.month).slice(5)) - 1] || "Monthly"} recap · ${c.name}`,
    body: (d, c) => recapBody(d, c),
  },
  // a38 (1.3.36): last week, quietly, on Mondays. a11's kind, thread and words; a week's title. `week`: its
  // Monday ("2026-11-30").
  "recap.week": {
    row: "a38", k: "recap", emoji: "🗓️", level: "passive", collapse: (d) => `recap:${d.week}`, badge: false, urgency: "normal", ttl: 3 * DAY_S,
    sheet: (d) => (d.server ? "uptime" : null),
    title: (d, c) => `Week of ${MONTH_SHORT[Number(String(d.week).slice(5, 7)) - 1] || ""} ${Number(String(d.week).slice(8, 10)) || ""} · ${c.name}`,
    body: (d, c) => recapBody(d, c),
  },
  "first": {
    row: null, k: "first", emoji: "🔔", level: "active", collapse: () => "first", badge: false, urgency: "high", ttl: 600, sheet: null,
    // Free for everyone, so it promises nothing the free app doesn't do
    // (App Store rules): later alerts are part of Alerts. A
    // tailnet has no server to name: "your tailnet".
    title: (d, c) => `First ping · ${c.name}`,
    body: (d, c) => [`Your watcher is working. It checks ${c.kind === "tailscale" ? "your tailnet" : c.kind === "netbird" ? "your network" : c.kind === "sites" ? "your sites and servers" : c.name} every 5 minutes.`],
  },
  // Approve another device (Smart One-tap, appapi.js upkeepTrustAsk; without it a Mac learned of an ask only
  // if pingaling happened to be open there): one push the moment a device asks to be approved, to every device whose
  // app knows One-tap, the asking one too, so the words make sense on both. Not a row (an answer to what the person just
  // did, as `first` is); a tap opens Upkeep, where the ask waits. `d.device` the asking device's kind ("iPhone", "iPad",
  // "Mac"), `d.box` the machine the helper runs on (a plain helper's, 1.3.26), `d.fp` its key's fingerprint.
  "onetap.ask": {
    row: null, k: "onetap-ask", emoji: "📲", level: "active", collapse: (d) => `trustask:${d.fp}`, badge: false, urgency: "normal", ttl: 3600, sheet: "upkeep",
    // 1.3.7 (the two-admin pass): `who`, the name the asking device goes by, when the watcher knows one:
    // "Sam's iPhone wants One-tap". Else the kind alone, as before.
    title: (d, c) => `${d.who ? `${d.who}'s ${d.device}` : d.device} wants One-tap · ${c.name}`,
    body: (d, c) => [`${d.who ? `${d.who}'s` : /^[AEIOUi]/.test(d.device) ? "An" : "A"} ${d.device} wants to use One-tap on ${c.name}. Approve it in Upkeep on a device that already uses One-tap.`],
  },
};

// 1.3.8 (calls.js): a50-a53's words.
Object.assign(TYPES, CALLS_TYPES);

// The sealed kind for each type, and each type's keyword and emoji
// (the problem day's a6 ends with 🟡, its all-clear with 🟢). The personal
// edition keeps 💛, 💕🍀 and 🐢. The emoji is never
// saved: a row's name and an event's title take it from this table each time,
// so a watcher that already has All clear on gets the new one with its update.
export const TYPE_KIND = Object.fromEntries(Object.entries(TYPES).map(([t, x]) => [t, x.k]).concat([["test", "test"]]));
export const TYPE_ROW = Object.fromEntries(Object.entries(TYPES).map(([t, x]) => [t, x.row]));
export const typeEmoji = (type, data = {}, c = conf()) => {
  const t = TYPES[type];
  return t ? (typeof t.emoji === "function" ? t.emoji(data, c) : t.emoji) : "";
};

// One alert event. `data.type` picks the words; null for a type
// this table has no words for (the personal edition's relay alerts, which
// reach its owner's phone by its own channels; its recap, admin and
// not-carrying-internet alerts pass no event, so they keep to its channels too).
export function buildEvent(id, data, now = Date.now(), c0 = conf()) {
  const t = data && TYPES[data.type];
  if (!t) return null;
  // About a plain helper's machine (1.3.26, a19 and a20): its name where the words say the server's; the network's
  // own name stays the event's `name`.
  const c = data.box && typeof data.box === "string" ? { ...c0, name: data.box } : c0;
  const nodes = (data.nodes || []).map((n) => ({ id: String(n.id), name: n.name }));
  const sheet = typeof t.sheet === "function" ? t.sheet(data) : t.sheet;
  // Every alert's words, whoever's names are in them: no control character, direction override
  // or invisible mark gets through; the body keeps its own lines.
  return {
    id: id || t.row, type: data.type,
    title: cleanLines(`${t.title(data, c)} ${typeEmoji(data.type, data, c)}`).replace(/\n/g, " "),
    body: cleanLines(t.body(data, c, now).join("\n")),
    level: t.level,
    // Every exit node one alert names (1.3.47), for the phone's widgets: they count each, not the first alone.
    devs: (data.type === "node.offline" || data.type === "node.online") && nodes.length > 1 ? nodes.slice(0, 16).map((n) => n.id) : null,
    sheet, dev: data.dev || (t.dev && t.dev(data)) || (nodes[0] && sheet === "devices" ? nodes[0].id : null), pkg: data.pkg || (t.pkg && t.pkg(data)) || null,
    // Which site or check-in link it's about (app 1.1's alert peek, `open.site`, `open.ci`): the card finds it by id.
    site: data.type.startsWith("site.") && data.id ? String(data.id) : null,
    ci: data.type.startsWith("checkin.") && data.id ? String(data.id) : null,
    // Which incoming link (1.3, inbox.js): its peek and page find it by id.
    inb: data.type.startsWith("inbox.") && data.id ? String(data.id) : null,
    collapse: t.collapse(data), live: t.live || null,
    badge: t.badge, urgency: t.urgency, ttl: data.ttl || t.ttl,
    at: now, since: data.since || (data.nodes && data.nodes[0] && data.nodes[0].since) || null,
    name: c0.name, nodes,
    // a19 that's only a failing disk: appchan knowsRow sends it only to an app with the Disk health row.
    ...(data.onlySmart ? { onlySmart: true } : {}),
  };
}

// Send test on a row: the row's real title and " · test", still
// ending with its emoji, and its sample body, at its level. Built from this
// network where it can be (`nodes`: the merged node map, for a real exit
// node's or device's name, as S11a's samples are), else from the demo
// tailnet's names.
// `recap`: a11's month so far from the watcher's state (index.js recapEvent),
// which says more than a sample.
export function testEvent(id, now = Date.now(), c = conf(), nodes = {}, recap = null) {
  const row = PUBLIC_ALERTS.find((a) => a.id === id);
  if (!row) return null;
  const list = Object.entries(nodes || {}).map(([nid, n]) => ({ ...n, id: nid }));
  const exit = list.find((n) => n.exit) || (wg(c) && list[0]) || { id: "3", name: "nas-garage", net: { city: "Ashby Glen" } };
  // A WireGuard server's samples: its helper gone quiet, in the alert's own words.
  const quiet = wg(c) ? { wg: "silent", triage: `The helper on ${c.name} hasn't reported since ${clockText(now - 14 * 60e3, now, c)}.` } : {};
  const dev = list[list.length - 1] || { id: "4", name: "dns-pi", net: { org: "Metro ISP", city: "Quillport" } };
  // a22's sample: a device that isn't an exit node (the demo's dns-pi, the one its a22 watches).
  const plain = (c.kind === "demo" && list.find((n) => n.id === "4")) || list.find((n) => !n.exit) || { id: "4", name: "dns-pi", net: { org: "Fiber ISP", city: "Quillport" } };
  // a23's sample (1.3.2): a device the server reaches through a relay now, else one that isn't the server's own, else
  // the demo's nas-garage.
  const relayed = list.find((n) => n.online && n.ping && n.ping.via === "relay") || list.find((n) => n.online && n.ping) || { id: "3", name: "nas-garage" };
  // 1.3.4: a24's sample is an exit node (a9 watches every one: the demo's nas-garage); a25's a device that shares a
  // network now, else the demo's dns-pi and the network it offers; a26's a device losing pings now, else the demo's
  // office-exit, else one the server pings.
  const router = list.find((n) => Array.isArray(n.subnets) && n.subnets.length) || { id: "4", name: "dns-pi", subnets: ["192.168.1.0/24"] };
  const losing = list.find((n) => n.online && n.ping && lossy(n.ping.pl))
    || (c.kind === "demo" && list.find((n) => n.id === "5")) || list.find((n) => n.online && n.ping) || { id: "5", name: "office-exit" };
  // 1.3.7: a37's sample is an exit node the server pings, its round trip now as its usual, else the demo's office-exit
  // at 20 ms; slow at 25 ms past both of the rule's lines (85 ms for 20).
  const slowExit = list.find((n) => n.exit && n.online && n.ping && Number.isFinite(n.ping.ms)) || { id: "5", name: "office-exit" };
  const slowTyp = slowExit.ping && Number.isFinite(slowExit.ping.ms) ? Math.max(1, Math.round(slowExit.ping.ms)) : 20;
  // 1.3.25: a27's and a28's sample is a place of this network's (2 or more devices on one provider in one town), else
  // the demo's office in Quillport.
  const byPlace = {};
  for (const n of list) if (n.net && n.net.org && n.net.city) (byPlace[`${n.net.org} · ${n.net.city}`] = byPlace[`${n.net.org} · ${n.net.city}`] || []).push(n);
  const [placeName, placeNodes] = Object.entries(byPlace).find(([, ns]) => ns.length >= 2)
    || ["Metro ISP · Quillport", [{ id: "5", name: "office-exit" }, { id: "12", name: "office-mac" }]];
  const home = { key: "test", place: placeName, nodes: placeNodes.slice(0, 4).map((n) => ({ id: n.id, name: n.name })) };
  // 1.3.8: a41's sample exit node: one of this network's, else the demo's office-exit.
  const ipExit = list.find((n) => n.exit) || { id: "5", name: "office-exit" };
  const ago = (m) => now - m * 60e3;
  const sample = {
    a1: { type: "server.down", since: ago(12), failing: wg(c) ? ["health"] : ["health", "derp"], lastGood: ago(13), ...quiet },
    a2: { type: "server.still", since: ago(30), failing: ["health"], ...quiet },
    a3: { type: "server.up", since: ago(18), until: now },
    a5: c.kind === "tailscale"
      ? { type: "release", pkg: "tailscale", new: "1.90.2", devices: [{ id: dev.id, name: dev.name, old: "1.88.3" }] }
      : c.kind === "netbird"
      ? { type: "release", pkg: "netbird", new: "0.60.2", devices: [{ id: dev.id, name: dev.name, old: "0.59.12" }] }
      : wg(c) ? { type: "release", pkg: "helper", new: "1.2.1", old: "1.2.0", host: c.name }
      : { type: "release", pkg: "headscale", new: "0.29.6", old: "0.29.5" },
    a6: { type: "daily" },
    a8: { type: "key.expiring", id: dev.id, name: dev.name, expires: now + 14 * DAY_S * 1000 },
    a4: { type: "admin.down", since: ago(10), path: c.adminPath || "/admin" },
    a7: { type: "cert.expiring", expires: now + 14 * DAY_S * 1000 },
    a19: { type: "server.trouble", disk: 91, down: [], backup: false },
    a20: { type: "container.down", group: "ctr:photos", since: ago(3), containers: [{ name: "photos", s: "stopped", x: 137, oom: true }] },
    // 1.3.31: a sign-in with a key from a documentation address (RFC 5737); a restart 4 minutes ago; the server's name on
    // a new address; 84 °C and slowing down.
    a29: { type: "server.ssh", logins: [{ at: ago(2), u: "root", ip: "203.0.113.50", m: "key" }] },
    a30: { type: "server.restarted", boot: ago(4) },
    a31: { type: "server.dns", host: dnsHostOf(c) || "hs.example.net", addrs: ["203.0.113.80"] },
    a32: { type: "server.hot", temp: 84, now: true, uv: false, since: ago(10) },
    // a40 (1.3.8): 18 minutes at 97%, a miner the busiest.
    a40: { type: "server.cpu", since: ago(18), pct: 97, top: "xmrig", tp: 94 },
    // 1.3.8 (calls.js): a50-a53, from this network's devices where it can.
    ...callsSamples(list, c, now),
    // a33 (1.3.6): 12 days left at 2% a day.
    a33: { type: "disk.fill", days: 12, perDay: 2, pct: 76 },
    // a70 (1.3.8): a device through the server's peer relay to an exit node.
    a70: { type: "prelay.pair", port: 40000, pairs: [[{ id: dev.id, name: dev.name }, { id: exit.id, name: exit.name }]], nodes: [{ id: dev.id, name: dev.name }] },
    // a34 (1.3.7): its container stopped with exit code 1.
    a34: { type: "hp.down", s: "stopped", x: 1, since: ago(6) },
    // a35 (1.3.7): edited 4 minutes ago, the nightly copy from before the change there to roll back to.
    a35: { type: "rules.changed", changed: true, m: "file", at: ago(4), back: true },
    // a45 (1.3.8): 100.100.100.100 in resolv.conf, put there by Tailscale taking the tailnet's DNS.
    a45: { type: "server.bootdns", rc: true, ad: true },
    // a46 (1.3.8): a made-up provider, 14 minutes without an answer.
    a46: { type: "server.signin", h: "sso.example.net", since: ago(14) },
    a9: { type: "node.offline", nodes: [{ id: exit.id, name: exit.name, since: ago(10), city: exit.net && exit.net.city, ...(wg(c) ? { last: ago(14) } : {}) }] },
    // a22 (1.3): a device that isn't an exit node, as the row watches (demo words: dns-pi in Quillport).
    a22: { type: "device.offline", nodes: [{ id: plain.id, name: plain.name, since: ago(10), city: plain.net && plain.net.city }] },
    // a39 (1.3.36): a garage door opener off its network for 3 minutes (a name that says nothing ends with the row's 🛜).
    a39: { type: "gadget.offline", gadgets: [{ id: "test", name: "garage-door", ip: "192.168.1.20", since: ago(3) }] },
    // a23 (1.3.2): one device on a relay.
    a23: { type: "device.relay", nodes: [{ id: relayed.id, name: relayed.name }] },
    // 1.3.4: dropped 6 times; the network unreachable for 10 minutes; 40% lost (or what it loses now).
    a24: { type: "device.flaky", nodes: [{ id: exit.id, name: exit.name, n: 6 }] },
    a25: { type: "net.down", cidrs: [router.subnets[0]], since: ago(10), nodes: [{ id: router.id, name: router.name }] },
    a26: { type: "device.loss", nodes: [{ id: losing.id, name: losing.name, pl: losing.ping && lossy(losing.ping.pl) ? losing.ping.pl : 40 }] },
    // 1.3.7: one exit node slow.
    a37: { type: "node.slow", nodes: [{ id: slowExit.id, name: slowExit.name, ms: Math.max(slowTyp * SLOW_X, slowTyp + SLOW_PLUS_MS) + 25, typ: slowTyp }] },
    // 1.3.25: the place off for 6 minutes; on a new address (a documentation one, RFC 5737).
    a27: { type: "home.down", ...home, since: ago(6), server: c.kind !== "tailscale" },
    a28: { type: "home.moved", ...home, addr: "203.0.113.77" },
    // 1.3.8: an exit node of this network's, else the demo's office-exit, from the office's fiber to a line in Tidemoor.
    [EXITIP_ROW]: { type: "exit.ip", id: ipExit.id, name: ipExit.name, was: "Fiber ISP · Quillport", now: "Metro ISP · Tidemoor", nodes: [{ id: ipExit.id, name: ipExit.name }] },
    // 1.3.8: a60's sample: the same exit node, 12 minutes with nothing past it, two devices going out through it, the
    // other exit (else the demo's nas-garage) as the standby.
    [EXITS_ROW]: { type: "exit.nonet", id: ipExit.id, name: ipExit.name, since: ago(12), nodes: [{ id: ipExit.id, name: ipExit.name }], riders: ["iphone", "macbook-pro"],
      alt: (() => { const o = list.find((n) => n.exit && n.id !== ipExit.id); return { id: o ? o.id : "4", name: o ? o.name : "nas-garage", why: "same area as your current exit" }; })() },
    a10: { type: "node.new", nodes: [{ id: dev.id, name: dev.name, isp: dev.net && dev.net.org, city: dev.net && dev.net.city }] },
    a12: { type: "access", at: now, lines: ["New API key 3fe1…, good for 90 days."] },
    a14: { type: "node.exitpending", nodes: [{ id: exit.id, name: exit.name }] },
    a15: { type: "checkin.late", id: "test", name: "NAS backup", last: ago(26 * 60), every: DAY_S * 1000 },
    a16: { type: "site.down", id: "test", name: "Shop", target: "shop.example.com", since: ago(10), why: "no answer in 10 s" },
    a17: { type: "site.slow", id: "test", name: "Booking API", target: "api.example.com", since: ago(15), ms: 3800 },
    a21: { type: "inbox.alert", id: "test", name: "Uptime Kuma", t: "Down · Shop", b: "connect ECONNREFUSED 203.0.113.5:443", key: "test" },
    a18: { type: "site.expiring", what: "cert", id: "test", name: "Shop", target: "shop.example.com", expires: now + 14 * DAY_S * 1000, read: now },
    // a36 (1.3.7): the Shop's name on a new documentation address (RFC 5737).
    a36: { type: "site.dns", id: "test", name: "Shop", target: "shop.example.com", host: "shop.example.com", addrs: ["203.0.113.80"], was: "198.51.100.24" },
    // 1.3.36: a38's sample, a week from its Monday (the week so far when the watcher passes it, as a11's).
    a38: recap || { type: "recap.week", week: weekOf(now, c), server: c.kind !== "tailscale" && c.kind !== "netbird" && c.kind !== "sites", pct: 99.98, outages: 1, downMs: 9 * 60e3, admins: 0,
      joined: [dev.name], installs: [], backups: 0, backupFails: 0, reboots: 0 },
    a11: recap || { type: "recap.month", month: new Date(now).toISOString().slice(0, 7), server: c.kind !== "tailscale" && c.kind !== "netbird" && c.kind !== "sites", pct: 99.98, outages: 1, downMs: 9 * 60e3, admins: 0,
      joined: [dev.name], installs: [], backups: 0, backupFails: 0, reboots: 0 },
  }[id];
  const asTest = (evt) => ({ ...evt, id, type: "test", level: row.level, collapse: `test:${id}`, live: null, badge: false, ttl: 3600 });
  const evt = buildEvent(id, sample, now, c);
  if (!evt) return null;
  return asTest({ ...evt, title: evt.title.replace(/ (\S+)$/, " · test $1") });
}

// 1.3.8: a45 MagicDNS boot trap and a46 Sign-in down, for an app whose version says it knows the headscale
// picks (appapi.js VERSION_WORDS `hs138`).
ROW_KNOWS.a45 = "hs138";
ROW_KNOWS.a46 = "hs138";

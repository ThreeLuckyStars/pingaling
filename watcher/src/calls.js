// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// 1.3.8: what makes calls and video drop,
// from the server helper's report and its pings. Seeing is free (Upkeep's rows below); every alert is Pro, as all are.
//
//   Home relays       each device's home relay changes a day (the helper's `derp.flap`), and the relay map's lint:
//                     headscale's 3-hourly refresh of Tailscale's public list (`derp.au`), and a public relay that ties
//                     with the server's own (`derp.near`). Rows `relaymap`, `homerelay`; a50 Home relay flapping.
//   Exit updates      an exit node whose own Tailscale updates itself (its `au`, Hostinfo.AllowsUpdate), one far behind
//                     the newest on the tailnet, and the server's clock zone against the owner's (`onetap.tz`, c.tz).
//                     Rows `exitupdates`, `timezone`. No alert.
//   Own relay         the server's own relay: STUN answering from outside (`derp.stun`) and headscale telling devices
//                     the server's address now (`derp.adv`). Row `ownrelay`; a52 Server's relay, and once when fixed.
//   Exit path         a device whose exit node is the server's own reaches it through a relay, or PATH_MS or slower,
//                     on PATH_CHECKS checks in a row (the helper's pings ARE that path). a51 Exit path slow. An exit on
//                     another machine is out of the helper's sight: nothing for it.
//   Renewals          Caddy failing to renew a certificate, with why (the helper's `acme`), weeks before a7's 14 days.
//                     Row `certrenew`; a53 Certificate renewal failing, once a spell is RENEW_SPELL_H hours old.
//
// No KV write of its own: the lasting memo (`state.calls`: {flap, srv, cert}) changes only on the ticks that alert or
// clear, and a51's count and a53's renewed names ride in the state's volatile part (`state.pathRun`, `state.renewGone`,
// index.js volatileOf). The report's parts
// ride along with the box doc's next write (callsQuiet: counts and times never cause one). Only for an app whose
// version says it knows them (appapi.js VERSION_WORDS `calls138`). No import of alerts.js or vitals.js (both import this).
import { dateText, durText, localParts, namesText } from "./time.js";

export const FLAP_ROW = "a50";
export const PATH_ROW = "a51";
export const OWN_RELAY_ROW = "a52";
export const RENEW_ROW = "a53";
export const CALLS_ALERTS = [FLAP_ROW, PATH_ROW, OWN_RELAY_ROW, RENEW_ROW];
// Upkeep's rows (vitals.js checkRows), only for an app that knows `calls138` (appapi.js).
export const CALLS_ROWS = ["relaymap", "homerelay", "ownrelay", "exitupdates", "timezone", "certrenew"];
// The helper's numbers (pingaling-helper DERP_FLAP_N, DERP_NEAR_MS), said in the rows' and alerts' words.
export const FLAP_N = 6;
export const NEAR_MS = 5;
// a51: a relayed round trip, or one of PATH_MS or more, on PATH_CHECKS checks in a row (about 10 minutes of the helper's
// 5-minute pings), once a spell; a spell ends after PATH_GOOD good checks, and a new one isn't said within PATH_GAP_H.
export const PATH_MS = 150;
export const PATH_CHECKS = 2;
const PATH_GOOD = 3;
const PATH_GAP_H = 6;
// a50: a device said again only after it settled, and not within FLAP_GAP_H.
const FLAP_GAP_H = 24;
// The time zone row: flagged at TZ_APART_H hours or more apart.
export const TZ_APART_H = 3;
// An exit node this many minor versions behind the newest Tailscale on the tailnet (2 stable releases: stable minors
// are even) is "far behind".
const DRIFT_MINORS = 4;
// How fresh the helper's word must be for an alert (its report every minute; the box doc's minor changes wait 10).
const FRESH_MS = 25 * 60e3;
export const RENEW_WHY = ["dns", "rate", "port80", "port443", "caa", "other"];
// a53: a name's failing spell said only once it's this many hours old (a failure still there at the helper's next
// hourly read of Caddy's log), and off again only after this many hours without one. 2: a starting default, open to tuning.
export const RENEW_SPELL_H = 2;

const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
const epoch = (x) => int(x, 1e9, 4e9);
const region = (x) => int(x, 1, 99999);
const HOST_RE = /^(\*\.)?[a-z0-9]([a-z0-9-]{0,62})(\.[a-z0-9]([a-z0-9-]{0,62}))*$/;

// The helper's `derp` and `acme` (helper 1.3.25's calls parts), bounded into the stored health (`out`), from
// vitals.js helperHealth. Anything malformed is dropped, never refused. `derp: {}` is kept: the helper reads relays here.
export function callsHealth(v, out) {
  const d = v && v.derp;
  if (d && typeof d === "object" && !Array.isArray(d)) {
    const r = {};
    if (region(d.own) != null) r.own = d.own;
    if (int(d.au, 0, 1e6) != null) r.au = d.au;
    if (Array.isArray(d.near)) {
      const near = d.near.filter((x) => x && region(x.r) != null && x.r !== r.own && int(x.ms, 0, NEAR_MS) != null).slice(0, 4).map((x) => ({ r: x.r, ms: x.ms }));
      if (near.length && r.own) r.near = near;
    }
    if (Array.isArray(d.flap)) {
      const flap = d.flap.filter((x) => x && /^[0-9]{1,10}$/.test(String(x.id)) && int(x.n, 1, 10000) != null)
        .slice(0, 8).map((x) => ({ id: String(x.id), n: x.n, r: (Array.isArray(x.r) ? x.r : []).filter((y) => region(y) != null).slice(0, 2) }));
      if (flap.length) r.flap = flap;
    }
    if (r.own && (d.stun === "ok" || d.stun === "no")) r.stun = d.stun;
    if (r.own && d.adv && typeof d.adv === "object") {
      const adv = {};
      for (const k of ["v4", "v6"]) if (d.adv[k] === "ok" || d.adv[k] === "old") adv[k] = d.adv[k];
      if (Object.keys(adv).length) r.adv = adv;
    }
    out.derp = r;
  }
  if (Array.isArray(v && v.acme)) {
    const acme = v.acme.filter((x) => x && typeof x.h === "string" && x.h.length <= 253 && HOST_RE.test(x.h) && epoch(x.since) && epoch(x.at) && x.at >= x.since)
      .slice(0, 4).map((x) => ({ h: x.h, since: x.since, at: x.at, why: RENEW_WHY.includes(x.why) ? x.why : "other" }));
    if (acme.length) out.acme = acme;
  }
}

// The parts of them that are news for the box doc's minor write (index.js receiveReport `quiet`): which devices flip,
// not how often; which names fail since when, and why, not each retry; a near region, not its milliseconds.
export function callsQuiet(h) {
  if (!h) return {};
  const d = h.derp;
  return {
    ...(d ? { derp: { ...d, near: (d.near || []).map((x) => x.r), flap: (d.flap || []).map((x) => x.id) } } : {}),
    ...(h.acme ? { acme: h.acme.map((x) => `${x.h}|${x.since}|${x.why}`) } : {}),
  };
}

// The model's part (vitals.js vitalsModel `calls`): the exit nodes online, each with its own Tailscale's version and
// whether it updates itself, this server's node, and its clock's offset (minutes from UTC, the helper's `onetap.tz`).
export function callsModel(box) {
  const nodes = (box && box.nodes) || {};
  const exits = Object.entries(nodes).filter(([, n]) => n && n.online && n.exit)
    .map(([id, n]) => ({ id, name: n.name || `node ${id}`, ...(n.au ? { au: true } : {}), ...(n.client ? { client: n.client } : {}) }));
  const clients = Object.values(nodes).map((n) => n && n.client).filter((v) => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v));
  const tz = box && box.onetap && Number.isInteger(box.onetap.tz) ? box.onetap.tz : null;
  const self = box && box.self && nodes[box.self] ? box.self : null;
  return { exits, clients, tz, self, selfExit: !!(self && nodes[self].exit), names: Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, (n && n.name) || `node ${id}`])) };
}

const minor = (v) => Number(String(v).split(".")[1]);
const major = (v) => Number(String(v).split(".")[0]);
const isAre = (n) => (n === 1 ? "is" : "are");
// A relay by its region: the server's own, else one of Tailscale's public ones (never a city: the public app doesn't name them).
export const relayName = (r, own, host) => (own && r === own ? `${host}'s relay` : "a Tailscale relay");
const relayPair = (rs, own, host) => {
  const names = [...(rs || [])].sort((a, b) => (b === own) - (a === own)).map((r) => relayName(r, own, host));
  if (names.length === 2 && names[0] === names[1]) return "two Tailscale relays";
  return names.length === 2 ? `${names[0]} and ${names[1]}` : names[0] || "two relays";
};
// Minutes as hours where they're whole: 180 -> "3 hours", 90 -> "90 minutes".
const everyText = (min) => (min % 60 === 0 ? `${min / 60} hour${min === 60 ? "" : "s"}` : `${min} minutes`);
// An offset in minutes as "UTC", "UTC+2", "UTC-5:30".
const utcText = (m) => (m === 0 ? "UTC" : `UTC${m > 0 ? "+" : "-"}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? `:${String(Math.abs(m) % 60).padStart(2, "0")}` : ""}`);
// The owner's zone's offset now (minutes from UTC), as actions.js zoneOffset.
export function ownerOffset(tz, now = Date.now()) {
  const p = localParts(now, tz);
  const [y, m, d] = p.day.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d, p.hour, p.minute) - Math.floor(now / 60e3) * 60e3) / 60e3);
}
// "9 PM": the owner's hour when it's 3:00 AM on a clock `tz` minutes off UTC.
function threeAmHere(tz, own) {
  const min = (((3 * 60 - tz + own) % 1440) + 1440) % 1440;
  const h = Math.floor(min / 60), m = min % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
const WHY_TEXT = {
  dns: (h) => [`${h}'s name doesn't point here in DNS, or DNS didn't answer.`, `Check that ${h}'s DNS record points to this server.`],
  rate: () => ["The certificate authority is limiting it for too many tries.", "It clears by itself within a week; fix whatever failed before it first."],
  port80: () => ["The check couldn't reach this server on port 80.", "Open port 80 in its firewall, and at your router or host if they forward ports."],
  port443: () => ["The check couldn't reach this server on port 443.", "Open port 443 in its firewall, and at your router or host if they forward ports."],
  caa: (h) => [`A CAA record on ${h}'s domain doesn't allow this certificate authority.`, "Add one that does, or remove it."],
  other: () => ["Caddy's own log says why.", ""],
};
const WHY_SHORT = { dns: "its DNS", rate: "a rate limit", port80: "port 80 closed", port443: "port 443 closed", caa: "a CAA record", other: "an error" };

// The rows (vitals.js checkRows; the server checks' rules: calm when fine, `wait` with what to do when something waits
// on the person, never amber). `m`: the vitals model (its `derp`, `acme`, `calls`, `fw`); `c`: the network's config.
export function callsRows(m, now, c) {
  const rows = [];
  const host = c.name;
  const d = m.derp;
  const k = m.calls || { exits: [], clients: [], tz: null, names: {} };
  const name = (id) => (k.names && k.names[id]) || `node ${id}`;
  if (d) {
    // Home relays: the relay map. Only while headscale runs a relay of its own or refreshes the public list.
    if (d.own || d.au != null) {
      const what = [];
      if (d.au != null) {
        what.push(`headscale reloads Tailscale's list of public relays ${d.au ? `every ${everyText(d.au)}` : "every few hours"} and sends it to every device, which can move a call to another relay mid-call.`,
          "One line in headscale's config turns that refresh off (derp.auto_update_enabled: false); headscale still loads the list each time it starts.");
      }
      if (d.near) {
        const n = d.near[0];
        what.push(`One of Tailscale's public relays (relay region ${n.r}) answers ${host} in ${n.ms} ms, as fast as its own, so devices nearby can switch between the two and drop calls when they do.`,
          `Leaving relay region ${n.r} out of headscale's relay map keeps them on ${host}'s relay.`);
      }
      rows.push(what.length
        ? { id: "relaymap", tier: 2, name: "Relay map", value: d.au != null ? (d.au ? `refreshes every ${everyText(d.au)}` : "refreshes itself") : "a public relay ties",
          badge: "", warn: false, wait: true, what: what.join(" ") }
        : { id: "relaymap", tier: 2, name: "Relay map", value: "steady", badge: "", warn: false,
          what: `The relay list changes only when headscale restarts${d.own ? `, and no public relay ties with ${host}'s own` : ""}.` });
    }
    // Home relays: each device's home relay.
    if (d.flap) {
      const f = d.flap[0];
      const many = d.flap.length > 1;
      rows.push({ id: "homerelay", tier: 2, name: "Home relays", value: many ? `${d.flap.length} devices switch a lot` : `${name(f.id)}: ${f.n} switches today`,
        badge: "", warn: false, wait: true,
        what: [`${name(f.id)} switched its home relay ${f.n} times in the last day, between ${relayPair(f.r, d.own, host)}.`,
          many ? `So did ${namesText(d.flap.slice(1).map((x) => name(x.id)))}.` : "",
          "Each switch can drop a call or a video for a few seconds. Two relays about as fast as each other for that device are the usual cause."].filter(Boolean).join(" ") });
    } else {
      rows.push({ id: "homerelay", tier: 2, name: "Home relays", value: "steady", badge: "", warn: false,
        what: `Every device kept its home relay today. One that switches ${FLAP_N} times or more in a day shows here.` });
    }
    // Own relay: the server's own relay, once the helper could tell.
    if (d.own && (d.stun || d.adv)) {
      const old = ["v4", "v6"].filter((x) => d.adv && d.adv[x] === "old");
      const stunNo = d.stun === "no";
      if (old.length || stunNo) {
        const what = [];
        if (old.length) {
          what.push(`headscale still tells devices to find ${host}'s relay at an ${old.map((x) => (x === "v4" ? "IPv4" : "IPv6")).join(" and ")} address that isn't ${host}'s any more, so they can't use it.`,
            `In headscale's config, set derp.server.${old[0] === "v4" ? "ipv4" : "ipv6"} to ${host}'s address now, or remove it, then restart headscale.`);
        }
        // An old address is where devices send STUN too: its own fix first.
        if (stunNo && !old.length) {
          what.push(`Devices outside ${host}'s network get no answer from its relay's address check (UDP 3478), so none of them picks it.`,
            "Open UDP 3478 in its firewall, and at your router or host if they forward ports.");
        }
        const fw = m.fw && m.fw.by;
        rows.push({ id: "ownrelay", tier: 2, name: "Server's relay", value: old.length ? "old address" : "no answer from outside", badge: "", warn: false, wait: true,
          what: what.join(" "),
          ...(stunNo && !old.length && fw === "ufw" ? { command: "sudo ufw allow 3478/udp" }
            : stunNo && !old.length && fw === "firewalld" ? { command: "sudo firewall-cmd --permanent --add-port=3478/udp && sudo firewall-cmd --reload" } : {}) });
      } else {
        rows.push({ id: "ownrelay", tier: 2, name: "Server's relay", value: "working", badge: "", warn: false,
          what: [d.stun === "ok" ? `Devices outside get answers from ${host}'s relay` : "", d.adv ? `headscale tells devices to find it at ${host}'s address now` : ""]
            .filter(Boolean).join(", and ").replace(/^./, (x) => x.toUpperCase()) + "." });
      }
    }
  }
  // Exit updates: exit nodes that restart on their own, and ones far behind. Only with a helper of the calls parts (`derp`).
  if (d) {
    const newest = k.clients.reduce((a, v) => (!a || major(v) > major(a) || (major(v) === major(a) && minor(v) > minor(a)) ? v : a), "");
    const au = k.exits.filter((x) => x.au);
    const behind = newest ? k.exits.filter((x) => x.client && major(x.client) === major(newest) && minor(newest) - minor(x.client) >= DRIFT_MINORS) : [];
    if (au.length || behind.length) {
      const what = [];
      if (au.length) {
        const names = namesText(au.map((x) => x.name));
        what.push(`${names}'s Tailscale installs updates by itself, and restarts to do it, at any time of day. Calls and video through ${au.length === 1 ? "it" : "them"} drop for a few seconds when it does.`,
          `To pick the time yourself, on ${au.length === 1 ? names : "each"} run tailscale set --auto-update=false, then update on a quiet night.`);
      }
      for (const x of behind.slice(0, 2)) {
        what.push(`${x.name} runs Tailscale ${x.client.split(".").slice(0, 2).join(".")}; the newest on your tailnet is ${newest.split(".").slice(0, 2).join(".")}. It's due a big update, and restarts when it takes it.`);
      }
      rows.push({ id: "exitupdates", tier: 2, name: "Exit node updates", value: au.length ? (au.length === 1 ? `${au[0].name} updates itself` : `${au.length} update themselves`) : `${behind[0].name} is behind`,
        badge: "", warn: false, wait: true, what: what.join(" ") });
    }
  }
  // Exit updates: the server's clock zone against the owner's. Flagged (a violet dot) where nights there matter: the server is an
  // exit node, or installs updates by itself.
  if (k.tz !== null && c.tz) {
    const own = ownerOffset(c.tz, now);
    const apart = Math.abs(k.tz - own);
    if (apart >= TZ_APART_H * 60 && apart <= 26 * 60) {
      const matters = k.selfExit || !!(m.auto && m.auto.on);
      rows.push({ id: "timezone", tier: 2, name: "Time zone", value: `its 3 AM is your ${threeAmHere(k.tz, own)}`, badge: "", warn: false, ...(matters ? { wait: true } : {}),
        what: `${host}'s clock is on ${utcText(k.tz)}, ${apart % 60 ? `${(apart / 60).toFixed(1)}` : apart / 60} hours from yours. What it does at night, like installing updates, restarting and Tonight at 3 AM, happens at ${threeAmHere(k.tz, own)} your time.${k.selfExit ? ` As an exit node, ${host} drops calls through it when it restarts.` : ""} To line it up with yours, set its zone to ${c.tz}.`,
        ...(/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(c.tz) ? { command: `sudo timedatectl set-timezone ${c.tz}` } : {}) });
    }
  }
  // Renewals: certificate renewals failing (only then: no Caddy, or every name renewing, shows nothing).
  if (m.acme && m.acme.length) {
    const a = m.acme[0];
    const [why, fix] = (WHY_TEXT[a.why] || WHY_TEXT.other)(a.h);
    const fw = m.fw && m.fw.by;
    const port = a.why === "port80" ? 80 : a.why === "port443" ? 443 : 0;
    rows.push({ id: "certrenew", tier: 2, name: "Certificate renewal", value: m.acme.length > 1 ? `${m.acme.length} failing` : `failing since ${dateText(a.since * 1000, now, c)}`,
      badge: "", warn: false, wait: true,
      what: [`Caddy on ${host} has failed to renew ${a.h}'s certificate since ${dateText(a.since * 1000, now, c)}, last ${durText(Math.max(60e3, now - a.at * 1000))} ago: ${WHY_SHORT[a.why] || "an error"}.`,
        why, fix, "It keeps trying, and the certificate works until it expires.",
        m.acme.length > 1 ? `Also failing: ${namesText(m.acme.slice(1).map((x) => x.h))}.` : ""].filter(Boolean).join(" "),
      ...(port && fw === "ufw" ? { command: `sudo ufw allow ${port}/tcp` }
        : port && fw === "firewalld" ? { command: `sudo firewall-cmd --permanent --add-service=${port === 80 ? "http" : "https"} && sudo firewall-cmd --reload` } : {}) });
  }
  return rows;
}

// The alerts' words (alerts.js TYPES, merged there): each a notice, no badge. The server's (a52, a53) open Upkeep at
// their row (`pkg`); a50 Upkeep's Home relays row; a51 the device.
export const CALLS_TYPES = {
  // a50, Home relay flapping: `nodes` [{id, name, n, r}] that switched their home relay FLAP_N times or more in a day,
  // between regions `r`; `own` the server's own relay's region, when it has one.
  "relay.flap": {
    row: FLAP_ROW, k: "home-relay-flap", emoji: "🔀", level: "active", collapse: (d) => `relayflap:${(d.nodes[0] || {}).id}`, badge: false, urgency: "normal", ttl: 86400, sheet: "upkeep",
    pkg: () => "srv:homerelay",
    title: (d) => `Home relay flapping · ${d.nodes.length === 1 ? d.nodes[0].name : namesText(d.nodes.map((n) => n.name))}`,
    body: (d, c) => {
      const [f] = d.nodes;
      return [`${f.name} switched its home relay ${f.n} times in the last day, between ${relayPair(f.r, d.own, c.name)}.${d.nodes.length > 1 ? ` So did ${namesText(d.nodes.slice(1).map((n) => n.name))}.` : ""}`,
        "Each switch can drop a call or a video for a few seconds. Upkeep's Relay map row says if a public relay ties with yours."];
    },
  },
  // a51, Exit path slow: `nodes` [{id, name, ms?, relay}] whose exit node is the server's own, reaching it through a
  // relay (`relay`) or at `ms` or slower, for PATH_CHECKS checks.
  "exit.path": {
    row: PATH_ROW, k: "exit-path-slow", emoji: "🛣️", level: "active", collapse: (d) => `exitpath:${(d.nodes[0] || {}).id}`, badge: false, urgency: "normal", ttl: 86400, sheet: "devices",
    title: (d) => `Exit path slow · ${d.nodes[0].name}`,
    body: (d, c) => {
      const [n] = d.nodes;
      return [n.relay ? `${n.name} reaches ${c.name}, its exit node, only through a relay, for about ${PATH_CHECKS * 5} minutes now.`
        : `${n.name}'s round trip to ${c.name}, its exit node, has been ${PATH_MS} ms or more for about ${PATH_CHECKS * 5} minutes${Number.isInteger(n.ms) ? ` (${n.ms} ms now)` : ""}.`,
      "Calls and video that go out through it may stutter until it's direct again."];
    },
  },
  // a52, Server's relay: what's wrong with the server's own relay (`bad`: "stun", "v4", "v6"), once; `ok` once it's fixed.
  "derp.own": {
    row: OWN_RELAY_ROW, k: "server-derp", emoji: "🛰️", level: "active", collapse: () => "ownrelay", badge: false, urgency: "normal", ttl: 86400, sheet: "upkeep",
    pkg: () => "srv:ownrelay",
    title: (d, c) => `Server's relay · ${c.name}`,
    body: (d, c) => {
      const old = (d.bad || []).filter((x) => x === "v4" || x === "v6");
      return [old.length ? `headscale still tells devices to find ${c.name}'s relay at an old ${old.map((x) => (x === "v4" ? "IPv4" : "IPv6")).join(" and ")} address, so they can't use it.` : "",
        (d.bad || []).includes("stun") && !old.length ? `Devices outside get no answer from ${c.name}'s relay (UDP 3478), so none of them picks it.` : "",
        "Calls fall back to Tailscale's public relays until it's fixed. Upkeep says how."].filter(Boolean);
    },
  },
  "derp.ownok": {
    row: OWN_RELAY_ROW, k: "server-derp-ok", emoji: "✅", level: "passive", collapse: () => "ownrelay", badge: false, urgency: "normal", ttl: 86400, sheet: "upkeep",
    pkg: () => "srv:ownrelay",
    title: (d, c) => `Server's relay works again · ${c.name}`,
    body: (d, c) => [`Devices can reach ${c.name}'s relay again.`],
  },
  // a53, Certificate renewal failing: `certs` [{h, since, why}] Caddy keeps failing to renew, newest spell first.
  "cert.renew": {
    row: RENEW_ROW, k: "cert-renew-fail", emoji: "🔏", level: "active", collapse: (d) => `certrenew:${(d.certs[0] || {}).h}`, badge: false, urgency: "normal", ttl: 86400, sheet: "upkeep",
    pkg: () => "srv:certrenew",
    title: (d) => `Certificate renewal failing · ${d.certs[0].h}`,
    body: (d, c, now) => {
      const [x] = d.certs;
      const [why, fix] = (WHY_TEXT[x.why] || WHY_TEXT.other)(x.h);
      return [`Caddy on ${c.name} has failed to renew ${x.h}'s certificate since ${dateText(x.since, now, c)}. ${why}`, fix,
        d.certs.length > 1 ? `Also failing: ${namesText(d.certs.slice(1).map((y) => y.h))}.` : "", "It keeps trying; the certificate works until it expires."].filter(Boolean);
    },
  },
};

// The Send test samples (alerts.js testEvent), from this network where it can: `list` its devices.
export function callsSamples(list, c, now = Date.now()) {
  const dev = list.find((n) => n.online && !n.exit) || { id: "1", name: "macbook-pro" };
  const viaSrv = list.find((n) => n.online && n.x) || { id: "2", name: "iphone" };
  return {
    [FLAP_ROW]: { type: "relay.flap", own: 999, nodes: [{ id: dev.id, name: dev.name, n: 14, r: [12, 999] }] },
    [PATH_ROW]: { type: "exit.path", nodes: [{ id: viaSrv.id, name: viaSrv.name, relay: true }] },
    [OWN_RELAY_ROW]: { type: "derp.own", bad: ["v4"] },
    [RENEW_ROW]: { type: "cert.renew", certs: [{ h: (c && c.host && hostOnly(c.host)) || "hs.example.net", since: now - 6 * 86400e3, why: "port80" }] },
  };
}
const hostOnly = (h) => {
  try { return new URL(h).hostname; } catch { return ""; }
};

const fresh = (box, now) => !!box && Number.isFinite(box.helperAt) && now - box.helperAt < FRESH_MS;
const memoOf = (state) => (state.calls && typeof state.calls === "object" && !Array.isArray(state.calls) ? state.calls : {});
function setMemo(state, key, v) {
  const m = { ...memoOf(state) };
  if (v == null || (typeof v === "object" && !Object.keys(v).length)) delete m[key]; else m[key] = v;
  if (Object.keys(m).length) state.calls = m; else delete state.calls;
}
// loadState's check of the lasting memo: {flap: {id: ms}, srv: [kinds], cert: {host: since s}}, each only while it holds one.
export function callsMemo(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = {};
  const map = (x, ok) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([key, t]) => ok(key, t)).slice(0, 32)) : {});
  const flap = map(v.flap, (id, t) => /^[0-9]{1,10}$/.test(id) && Number.isFinite(t));
  if (Object.keys(flap).length) out.flap = flap;
  if (Array.isArray(v.srv) && v.srv.length && v.srv.every((x) => ["stun", "v4", "v6"].includes(x))) out.srv = v.srv;
  const cert = map(v.cert, (h, t) => HOST_RE.test(h) && epoch(t));
  if (Object.keys(cert).length) out.cert = cert;
  return Object.keys(out).length ? out : null;
}

// a50 for one tick. A device the helper lists as flapping is said once (with the others new this tick, one push); it
// stays said while it keeps flapping, and comes off FLAP_GAP_H after it was said once it settled. Off forgets.
export async function checkFlap({ state, box, now, on, quiet = false, send }) {
  if (!on) { setMemo(state, "flap", null); return; }
  const d = box && box.health && box.health.derp;
  if (!d || !fresh(box, now)) return;
  const flap = d.flap || [];
  const was = memoOf(state).flap || {};
  const next = {};
  for (const [id, t] of Object.entries(was)) if (flap.some((x) => x.id === id) || now - t < FLAP_GAP_H * 3600e3) next[id] = t;
  const nodes = (box.nodes) || {};
  const fresh2 = flap.filter((x) => !(x.id in next) && nodes[x.id]);
  if (fresh2.length && !quiet) {
    for (const x of fresh2) next[x.id] = now;
    setMemo(state, "flap", next);
    await send({ type: "relay.flap", ...(d.own ? { own: d.own } : {}), nodes: fresh2.map((x) => ({ id: x.id, name: nodes[x.id].name || `node ${x.id}`, n: x.n, r: x.r })) });
    return;
  }
  if (JSON.stringify(next) !== JSON.stringify(was)) setMemo(state, "flap", next);
}

// a52 for one tick: said once when the server's own relay goes wrong (or a new thing goes wrong with it), and once
// when it's fixed, as the helper reads it. Nothing without the helper's word on it. Off forgets; so does a server whose
// own relay was turned off since (the helper reads relays, and there's none of its own): quietly, nothing to fix.
export async function checkOwnRelay({ state, box, now, on, quiet = false, send }) {
  if (!on) { setMemo(state, "srv", null); return; }
  const d = box && box.health && box.health.derp;
  if (d && !d.own && fresh(box, now)) { if (memoOf(state).srv) setMemo(state, "srv", null); return; }
  if (!d || !d.own || !fresh(box, now) || quiet) return;
  const bad = [...(d.stun === "no" ? ["stun"] : []), ...["v4", "v6"].filter((x) => d.adv && d.adv[x] === "old")];
  const was = memoOf(state).srv || [];
  if (bad.length && bad.some((x) => !was.includes(x))) {
    setMemo(state, "srv", bad);
    await send({ type: "derp.own", bad });
  } else if (!bad.length && was.length && (d.stun === "ok" || d.adv)) {
    setMemo(state, "srv", null);
    await send({ type: "derp.ownok" });
  } else if (bad.length && bad.length < was.length) {
    setMemo(state, "srv", bad);
  }
}

// a53 for one tick: a name Caddy keeps failing to renew, said once its failing spell is RENEW_SPELL_H hours old by the
// helper's word (its `since`, the first failure since the last renewal; the helper reads Caddy's log hourly, so that's
// a failure still there at a later read), never for one failed try the next one fixes. Then held, a new spell too,
// until it has gone RENEW_SPELL_H hours without a failure (the matching all-clear; when it was first seen renewed,
// `state.renewGone` {name: ms}, rides in the state's volatile part), and only then off the memo. Off forgets.
export async function checkRenew({ state, box, now, on, quiet = false, named = {}, send }) {
  if (!on) { setMemo(state, "cert", null); delete state.renewGone; return; }
  const h = box && box.health;
  if (!h || !fresh(box, now)) return;
  const acme = h.acme || [];
  const was = memoOf(state).cert || {};
  const goneWas = renewGoneOf(state);
  const next = {}, gone = {};
  for (const [name, since] of Object.entries(was)) {
    if (acme.some((x) => x.h === name)) { next[name] = since; continue; }
    const g = Number.isFinite(goneWas[name]) ? goneWas[name] : now;
    if (now - g < RENEW_SPELL_H * 3600e3) { next[name] = since; gone[name] = g; }
  }
  if (Object.keys(gone).length) state.renewGone = gone; else delete state.renewGone;
  const due = acme.filter((x) => !(x.h in next) && now - x.since * 1000 >= RENEW_SPELL_H * 3600e3);
  if (due.length && !quiet) {
    for (const x of due) next[x.h] = x.since;
    setMemo(state, "cert", next);
    await send({ type: "cert.renew", certs: due.map((x) => ({ h: x.h, since: x.since * 1000, why: x.why })), ...named });
    return;
  }
  if (JSON.stringify(next) !== JSON.stringify(was)) setMemo(state, "cert", next);
}
// a53's names first seen renewed (`state.renewGone`), as checkRenew keeps it: {name: ms}, anything else dropped.
export function renewGoneOf(state) {
  const v = state && state.renewGone;
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([name, t]) => HOST_RE.test(name) && Number.isFinite(t)).slice(0, 32));
}

// a51's spell for a device (`state.pathRun`): said, and not over yet (PATH_GOOD good checks since). index.js
// sayConnTrouble holds a23's Relay only for it then, so one relayed way out is one push.
export function pathSaid(run, id) {
  const m = run && typeof run === "object" && !Array.isArray(run) ? run[id] : null;
  return !!m && typeof m === "object" && Number.isFinite(m.said) && !(Number.isInteger(m.g) && m.g >= PATH_GOOD);
}

// a51 for one tick (volatile: `state.pathRun`, {id: {n?, said?, g?}}). A device whose chosen exit node is the server's
// own node: the helper's ping of it is its way out. `connSaid` (index.js sayConnTrouble): a device a23, a26 or a37
// just said something about is held (one push about one stretch); so is one whose a23 Relay only spell is said and
// still open (`relayRun`, index.js checkRelayed: {id: {said?}}). Held, its spell counts as said. Off, or no server
// node: nothing kept.
export function checkExitPath({ state, box, now, on, quiet = false, connSaid = {}, relayRun = {}, out = [] }) {
  if (!on || !box || !box.self || !box.nodes || !box.nodes[box.self]) { delete state.pathRun; return; }
  const run = state.pathRun && typeof state.pathRun === "object" && !Array.isArray(state.pathRun) ? state.pathRun : {};
  const ok = fresh(box, now) && now - box.helperAt < 10 * 60e3;
  const next = {};
  for (const [id, n] of Object.entries(box.nodes)) {
    const m = run[id] && typeof run[id] === "object" ? run[id] : null;
    const said = m && Number.isFinite(m.said) ? m.said : null;
    const p = ok && n && n.online && n.x === box.self && id !== box.self && n.ping && (n.ping.via === "relay" || n.ping.via === "direct") ? n.ping : null;
    if (!p) { if (said !== null) next[id] = m; continue; }
    const bad = p.via === "relay" || (Number.isFinite(p.ms) && p.ms >= PATH_MS);
    if (bad) {
      if (said !== null) { next[id] = { said }; continue; }
      const count = Math.min(PATH_CHECKS, (m && Number.isInteger(m.n) ? m.n : 0) + 1);
      if (count >= PATH_CHECKS && !quiet) {
        next[id] = { said: now };
        const a23 = relayRun && typeof relayRun === "object" && relayRun[id] && Number.isFinite(relayRun[id].said);
        if (!a23 && (!Number.isFinite(connSaid[id]) || now - connSaid[id] > 30 * 60e3)) out.push({ id, name: n.name || `node ${id}`, relay: p.via === "relay", ...(p.via === "direct" ? { ms: p.ms } : {}) });
      } else next[id] = { n: count };
    } else if (said !== null) {
      const g = (Number.isInteger(m.g) ? m.g : 0) + 1;
      if (g < PATH_GOOD || now - said < PATH_GAP_H * 3600e3) next[id] = { said, g };
    }
  }
  if (Object.keys(next).length) state.pathRun = next; else delete state.pathRun;
  return out;
}

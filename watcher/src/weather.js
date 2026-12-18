// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// Weather for the app (1.3.7): GET /api/v1/weather?places=lat,lon;…&source=automatic|met|nws.
//
// MET Norway's terms say a mobile app must not ask api.met.no itself: it goes
// through a proxy that caches and says who it is
// (https://api.met.no/doc/TermsOfService). So the phone asks its own watcher,
// and the watcher asks MET Norway (Locationforecast 2.0 compact) or, for a US
// place, the US National Weather Service (api.weather.gov: /points, then its
// forecastHourly), each place rounded to 2 decimals (about 1 km).
//
// Caching, never KV: each source's answer per place is kept in this isolate's
// memory and in caches.default (a custom domain's edge cache; Docker's memory
// one, node/caches.mjs) and asked again only when it is an hour old and MET's
// Expires has passed, with If-Modified-Since from its Last-Modified. A kept
// answer lives 6 hours so a 304 can reuse it, and stands in (up to 3 hours
// old) when a source doesn't answer. The NWS's /points answer (which hourly
// forecast a place has, or none) is kept a day. On workers.dev the edge cache
// may keep nothing, so the memory one and the app's own hour carry it.
//
// The answer is the raw condition, not words: MET's symbol_code, or the NWS's
// shortForecast and isDaytime; the app words it (WeatherWords). °C, km/h.
import { WATCHER_VERSION } from "./version.js";

export const MAX_PLACES = 20;
export const UA = `Pingaling-watcher/${WATCHER_VERSION} https://www.threeluckystars.com/pingaling`;
export const SOURCES = ["automatic", "met", "nws"];
const FRESH_MS = 60 * 60e3;          // a place's reading is asked again after an hour (and MET's Expires)
const STALE_MS = 3 * 3600e3;         // a kept one stands in for a source that doesn't answer, this long
const KEEP_S = 6 * 3600;             // kept for If-Modified-Since
const POINT_S = 86400;               // the NWS's /points answer
const NWS_MS = 8000;                 // the NWS's budget, /points and the hourly forecast together
const MET_MS = 8000;
const ANSWER_MS = 12_000;            // the app has its answer by then; what's still asked lands in the cache
const MAX_FETCHES = 40;              // under a free Worker's 50 subrequests: upstream asks and Cache API calls alike (1.3.8)
const POOL = 6;                      // asked at once (a Worker's open connections; MET: under 20 a second)
const MEM_MAX = 300;

// ------------------------------------------------------------------ places

// "36.40,-120.40;39.50,-120.95" → [{ asked, lat, lon, key }], or an error's words.
export function parsePlaces(text) {
  const raw = String(text || "").split(";").map((s) => s.trim()).filter(Boolean);
  if (!raw.length) return { error: "Name at least one place: places=lat,lon;lat,lon." };
  if (raw.length > MAX_PLACES) return { error: `At most ${MAX_PLACES} places.` };
  const out = [];
  for (const asked of raw) {
    const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(asked);
    const lat = m ? Number(m[1]) : NaN, lon = m ? Number(m[2]) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return { error: `"${asked.slice(0, 40)}" isn't a place (lat,lon).` };
    }
    const r = (v) => (Math.round(v * 100) / 100 + 0).toFixed(2);   // + 0: never "-0.00"
    out.push({ asked, lat: r(lat), lon: r(lon), key: `${r(lat)},${r(lon)}` });
  }
  return { places: out };
}

// Rough boxes around the US states and territories the NWS forecasts for (the
// app's USArea): a place elsewhere never goes to it. A bit of Canada or Mexico
// inside one is fine: /points says 404 there, and MET Norway answers.
const US_BOXES = [
  [31.3, 49.5, -125.0, -66.9],   // the lower 48, north of the Mexican border's line
  [25.8, 31.3, -106.7, -93.5],   // south Texas
  [24.4, 31.3, -93.5, -79.9],    // the Gulf coast and Florida
  [51.0, 71.6, -180.0, -129.9],  // Alaska
  [51.0, 55.0, 172.0, 180.0],    // the far Aleutians
  [18.8, 22.4, -160.6, -154.7],  // Hawaii
  [17.6, 18.6, -67.3, -64.5],    // Puerto Rico and the US Virgin Islands
  [13.2, 20.6, 144.6, 146.1],    // Guam and the Northern Mariana Islands
];
export const inUS = (lat, lon) => US_BOXES.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d);

// ------------------------------------------------------------------- cache

const mem = new Map();
export function forgetWeather() { mem.clear(); }

const cacheKey = (k) => new Request(`https://watcher.invalid/__wx/${k}`);
function edge() {
  try { return (globalThis.caches && caches.default) || null; } catch { return null; }
}

// A free Worker counts each Cache API call as a subrequest, as it does a
// fetch (1.3.8): every one spends the request's budget, and with none left the
// edge cache is skipped (memory still answers).
class OutOfBudget extends Error {}
function spend(budget) {
  if (!budget) return true;
  if (budget.left <= 0) return false;
  budget.left--;
  return true;
}

async function kept(k, budget) {
  const now = Date.now();
  const m = mem.get(k);
  if (m && m.until > now) return m.v;
  if (m) mem.delete(k);
  const c = edge();
  if (!c || !spend(budget)) return null;
  try {
    const hit = await c.match(cacheKey(k));
    if (!hit) return null;
    const v = await hit.json();
    remember(k, v, KEEP_S);
    return v;
  } catch { return null; }
}

function remember(k, v, ttlS) {
  mem.delete(k);
  mem.set(k, { v, until: Date.now() + ttlS * 1000 });
  while (mem.size > MEM_MAX) mem.delete(mem.keys().next().value);
}

async function keep(k, v, ttlS, budget) {
  remember(k, v, ttlS);
  const c = edge();
  if (!c || !spend(budget)) return;
  try { await c.put(cacheKey(k), Response.json(v, { headers: { "cache-control": `max-age=${ttlS}` } })); } catch { /* next time */ }
}

// ----------------------------------------------------------------- fetches

// One upstream ask, inside the request's budget of subrequests.
async function ask(budget, url, headers, ms, signal) {
  if (!spend(budget)) throw new OutOfBudget("no subrequests left");
  const timeout = AbortSignal.timeout(ms);
  return fetch(url, { headers: { "user-agent": UA, ...headers }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
}

const dateMs = (s) => { const t = Date.parse(s || ""); return Number.isFinite(t) ? t : 0; };
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// MET Norway: the next day and a half of steps, as [time, °C, wind m/s, symbol].
export function metSteps(doc) {
  const series = doc && doc.properties && Array.isArray(doc.properties.timeseries) ? doc.properties.timeseries : [];
  const now = Date.now();
  const out = [];
  for (const s of series) {
    const t = dateMs(s && s.time);
    if (!t || t < now - 2 * 3600e3) continue;
    const d = (s.data && s.data.instant && s.data.instant.details) || {};
    const sum = (n) => s.data && s.data[n] && s.data[n].summary && s.data[n].summary.symbol_code;
    out.push([t, num(d.air_temperature), num(d.wind_speed), sum("next_1_hours") || sum("next_6_hours") || sum("next_12_hours") || null]);
    if (out.length >= 40) break;
  }
  return out;
}

async function metEntry(p, budget) {
  const k = `met/${p.key}`;
  const old = await kept(k, budget);
  const now = Date.now();
  if (old && now < Math.max(old.at + FRESH_MS, old.expires || 0)) return old;
  try {
    const r = await ask(budget, `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${p.lat}&lon=${p.lon}`,
      { accept: "application/json", ...(old && old.lastModified ? { "if-modified-since": old.lastModified } : {}) }, MET_MS);
    const expires = dateMs(r.headers.get("expires"));
    if (r.status === 304 && old) {
      const v = { ...old, at: now, expires };
      await keep(k, v, KEEP_S, budget);
      return v;
    }
    // 203 is MET's "this product is being retired", with good data in it.
    if (r.status < 200 || r.status >= 300) throw new Error(`MET ${r.status}`);
    const steps = metSteps(await r.json());
    if (!steps.length) throw new Error("MET: no steps");
    const v = { steps, at: now, expires, lastModified: r.headers.get("last-modified") || null };
    await keep(k, v, KEEP_S, budget);
    return v;
  } catch (err) {
    return old && now - old.at < STALE_MS ? old : null;
  }
}

export function metReading(e, now = Date.now()) {
  const steps = (e && e.steps) || [];
  let i = -1;
  for (let j = 0; j < steps.length; j++) if (steps[j][0] <= now) i = j;
  if (i < 0) i = 0;
  const s = steps[i];
  if (!s || s[1] == null || !s[3]) return null;
  const day = steps.slice(i, i + 24).map((x) => x[1]).filter((v) => v != null);
  return { source: "met", at: e.at, tempC: s[1], symbol: s[3], hiC: Math.max(...day), loC: Math.min(...day),
    windKmh: s[2] == null ? null : round1(s[2] * 3.6) };
}

const round1 = (v) => Math.round(v * 10) / 10;

// "9 mph", "5 to 10 mph", "15 km/h": the fastest, in km/h.
export function windKmh(s) {
  const n = String(s || "").split(/[^0-9.]+/).map(Number).filter((v) => Number.isFinite(v) && v > 0);
  if (!n.length) return String(s || "").match(/\b0\b/) ? 0 : null;
  const top = Math.max(...n);
  return round1(/km/i.test(s) ? top : top * 1.609344);
}

// A temperature as the NWS gives it: a number with temperatureUnit, or {unitCode, value}.
function nwsC(t, unit) {
  if (t && typeof t === "object") {
    const v = num(t.value);
    if (v == null) return null;
    return /degF$/.test(t.unitCode || "") ? (v - 32) * 5 / 9 : v;
  }
  const v = num(t);
  if (v == null) return null;
  return String(unit || "F").toUpperCase() === "C" ? v : (v - 32) * 5 / 9;
}

// The NWS's hourly periods, as [end, isDaytime, °C, wind km/h, shortForecast].
export function nwsPeriods(doc) {
  const ps = doc && doc.properties && Array.isArray(doc.properties.periods) ? doc.properties.periods : [];
  const now = Date.now();
  const out = [];
  for (const p of ps) {
    const end = dateMs(p && p.endTime);
    if (!end || end <= now - 3600e3) continue;
    const c = nwsC(p.temperature, p.temperatureUnit);
    out.push([end, p.isDaytime !== false, c == null ? null : round1(c), windKmh(p.windSpeed), String(p.shortForecast || "")]);
    if (out.length >= 30) break;
  }
  return out;
}

const HOURLY = /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Za-z0-9]+\/\d+,\d+\/forecast\/hourly$/;

async function nwsEntry(p, budget) {
  const k = `nws/${p.key}`, pk = `nwspt/${p.key}`;
  const old = await kept(k, budget);
  const now = Date.now();
  if (old && now - old.at < FRESH_MS) return old;
  const signal = AbortSignal.timeout(NWS_MS);
  const geo = { accept: "application/geo+json" };
  let point = await kept(pk, budget);
  const known = !!point;
  try {
    if (!point) {
      const r = await ask(budget, `https://api.weather.gov/points/${p.lat},${p.lon}`, geo, NWS_MS, signal);
      if (r.status === 404) {
        await keep(pk, { hourly: null }, POINT_S, budget);
        return null;
      }
      if (r.status !== 200) throw new Error(`NWS points ${r.status}`);
      const j = await r.json();
      const h = j && j.properties && j.properties.forecastHourly;
      point = { hourly: typeof h === "string" && HOURLY.test(h) ? h : null };
      await keep(pk, point, POINT_S, budget);
    }
    if (!point.hourly) return null;
    const r = await ask(budget, point.hourly, geo, NWS_MS, signal);
    if (r.status !== 200) throw new Error(`NWS hourly ${r.status}`);
    const periods = nwsPeriods(await r.json());
    if (!periods.length) throw new Error("NWS: no periods");
    const v = { periods, at: now };
    await keep(k, v, KEEP_S, budget);
    return v;
  } catch (err) {
    // Asked again next time, in case its forecast office moved the place to another grid.
    // Not when this request's budget ran out (1.3.8): the grid is fine, there was just no ask left for it.
    if (known && point.hourly && !signal.aborted && !(err instanceof OutOfBudget)) {
      mem.delete(pk);
      const c = edge();
      if (c && spend(budget)) { try { await c.delete(cacheKey(pk)); } catch { /* fine */ } }
    }
    return old && now - old.at < STALE_MS ? old : null;
  }
}

export function nwsReading(e, now = Date.now()) {
  const ps = (e && e.periods) || [];
  let i = ps.findIndex((x) => x[0] > now);
  if (i < 0) i = ps.length ? 0 : -1;
  const p = ps[i];
  if (!p || p[2] == null) return null;
  const day = ps.slice(i, i + 24).map((x) => x[2]).filter((v) => v != null);
  return { source: "nws", at: e.at, tempC: p[2], forecast: p[4], isDaytime: p[1], hiC: Math.max(...day), loC: Math.min(...day), windKmh: p[3] };
}

// One place's reading, from the source the app picked: automatic and nws ask
// the NWS for a US place, and MET Norway when it has nothing or doesn't answer.
async function readingFor(p, source, budget) {
  if (source !== "met" && inUS(Number(p.lat), Number(p.lon))) {
    const r = nwsReading(await nwsEntry(p, budget));
    if (r) return r;
  }
  return metReading(await metEntry(p, budget));
}

// ------------------------------------------------------------------ the demo

// Made-up readings that fit each spot in November (as the app's own demo ones): no fetch.
export function demoReading(lat, lon, now = Date.now()) {
  const nudge = Math.floor(Math.abs(lon * 10)) % 5;
  const [f, symbol] = lat > 50 ? [44 + nudge, "lightrain"]
    : lat > 40 ? [55 + nudge, "partlycloudy_day"]
    : lat > 20 && lon > 100 ? [57 + nudge, "cloudy"]
    : lat > 20 ? [Math.trunc(76 - lat * 0.4) - (lat > 38 ? 4 : 0) + (nudge % 3), "clearsky_day"]
    : lat > -10 ? [72 + nudge, "partlycloudy_day"]
    : [73 + nudge, "clearsky_day"];
  const c = (x) => round1((x - 32) * 5 / 9);
  return { source: "met", at: now, tempC: c(f), symbol, hiC: c(f + 6), loC: c(f - 11), windKmh: round1((6 + nudge * 2) * 1.609344), feelsC: c(f - 3) };
}

// ------------------------------------------------------------------ the route

// { status, body } for the API (appapi.js answers it). `waitUntil` keeps a
// slow source's fetch going past the answer, so the next ask finds it cached.
export async function weatherAnswer(url, { demo = false, waitUntil = null } = {}) {
  const source = (url.searchParams.get("source") || "automatic").toLowerCase();
  if (!SOURCES.includes(source)) return { status: 400, error: "source is automatic, met or nws." };
  const parsed = parsePlaces(url.searchParams.get("places"));
  if (parsed.error) return { status: 400, error: parsed.error };
  const now = Date.now();
  const readings = {};
  if (demo) {
    for (const p of parsed.places) readings[p.asked] = demoReading(Number(p.lat), Number(p.lon), now);
    return { status: 200, body: { at: now, readings } };
  }
  // Each rounded place once, at most POOL at a time.
  const unique = [...new Map(parsed.places.map((p) => [p.key, p])).values()];
  const got = new Map();
  const budget = { left: MAX_FETCHES };
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const p = unique[next++];
      try { got.set(p.key, await readingFor(p, source, budget)); } catch (err) { console.error(`weather ${p.key}: ${err.message || err}`); }
    }
  };
  const all = Promise.all(Array.from({ length: Math.min(POOL, unique.length) }, worker));
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ANSWER_MS); });
  await Promise.race([all, late]);
  clearTimeout(timer);
  if (waitUntil) { try { waitUntil(all); } catch { /* fine */ } }
  for (const p of parsed.places) {
    const r = got.get(p.key);
    if (r) readings[p.asked] = r;
  }
  return { status: 200, body: { at: now, readings } };
}

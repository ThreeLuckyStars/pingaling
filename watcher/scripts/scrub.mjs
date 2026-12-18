// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// The scrub check: the built bundle names no private host, person, device or
// outside service it shouldn't. Case-insensitive; any hit fails.
//   node watcher/scripts/scrub.mjs <file or folder> …   (default: watcher/dist/watcher.js)
// Runs on dist/watcher.js (build.mjs calls it), and can run on the Docker
// image's /app folder or any exported tree.
// Exit 0 and "scrub: clean" when nothing is found, else 1 and every hit with
// a little text around it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ATTRIBUTION, ATTRIBUTION_ASCII } from "../src/attribution.js";

// Each term is a regular expression source, matched case-insensitively.
// The public terms below name outside services the core never calls. A
// maintainer's private list (names, hosts and IDs a copy must never carry)
// can sit beside them: $PINGALING_SCRUB_TERMS, else the personal edition's
// scrub-terms.json when that folder exists. It is never published itself. Without one, the
// public terms alone are checked, and the CLI says so.
export const PUBLIC_TERMS = [
  "api\\.day\\.app", "open-meteo", "certspotter", "stun\\.l\\.google\\.com",
  "derp12e", "captive\\.apple\\.com", "fonts\\.googleapis", "fonts\\.gstatic", "rtc\\.live\\.cloudflare\\.com",
  // "WireGuard" is no longer one (1.2, plain WireGuard servers): it is named as a plain word in copy and help, with
  // its trademark notice, and never in the app's name, subtitle or keywords.
  // Any workers.dev host but the allowed ones (below).
  "[a-z0-9-]+(\\.[a-z0-9-]+)*\\.workers\\.dev",
];
const PRIVATE_LIST = process.env.PINGALING_SCRUB_TERMS
  || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "personal", "scrub-terms.json");
// The private list's terms and its extra allowed workers.dev hosts, or none.
// A list that exists but is empty or unreadable is an error, never a skip.
function privateList() {
  if (!fs.existsSync(PRIVATE_LIST)) return null;
  const j = JSON.parse(fs.readFileSync(PRIVATE_LIST, "utf8"));
  if (!Array.isArray(j.terms) || !j.terms.length) throw new Error("scrub: the private term list is empty");
  return { terms: j.terms, workersDev: Array.isArray(j.allowWorkersDev) ? j.allowWorkersDev : [] };
}
const PRIVATE = privateList();
export const PRIVATE_CHECKED = !!PRIVATE;
export function privateTerms() {
  return PRIVATE ? PRIVATE.terms : [];
}
export const TERMS = [...privateTerms(), ...PUBLIC_TERMS];

// Hits that are allowed: the support page's address, the attribution line the
// license's 7(b) term asks for (attribution.js), the app's bundle ID
// (permanent), the relay's address, and the docs' example workers.dev host
// (plus any the private list allows). The last entry is the workers.dev one.
// The helper's shoutout is allowed in its exact forms only: its top comment,
// its version line (as printed and as written in the script) and the
// installer's thanks. Like the privacy scan, the bare company site only: never
// a host under it.
const esc = (h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SITE = esc("ThreeLuckyStars.com");
const ALLOWED = [
  /threeluckystars\.com\/pingaling/i,
  // (as written, and as the bundle writes it: esbuild escapes non-ASCII as \uXXXX)
  new RegExp([ATTRIBUTION, ATTRIBUTION_ASCII].flatMap((a) => [a, a.replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))]).map(esc).join("|"), "i"),
  /com\.threeluckystars\.yobabynetworkmanager/i,
  /pingaling-relay\.threeluckystars\.com/i,
  new RegExp(`pingaling(?: \\u26a1)?(?: by)? ${SITE}|pingaling-helper (?:%s%s|\\S+ \\u00b7 )${SITE}`, "i"),
  new RegExp(`^(${["pingaling.example.workers.dev", ...(PRIVATE ? PRIVATE.workersDev : [])].map(esc).join("|")})$`, "i"),
];
const WORKERS_DEV_OK = ALLOWED[ALLOWED.length - 1];

const RE = new RegExp(TERMS.map((t) => `(?:${t})`).join("|"), "gi");

// Every hit in one text: [{at, hit, near}].
export function scrubText(text) {
  const out = [];
  for (const m of text.matchAll(RE)) {
    const hit = m[0];
    const at = m.index;
    // The allowed strings are judged on the text around the hit.
    const around = text.slice(Math.max(0, at - 40), at + hit.length + 60);
    if (/\.workers\.dev$/i.test(hit)) {
      if (WORKERS_DEV_OK.test(hit)) continue;
    } else if (ALLOWED.slice(0, -1).some((re) => {
      for (const a of around.matchAll(new RegExp(re.source, "gi"))) {
        const start = Math.max(0, at - 40) + a.index;
        if (start <= at && at + hit.length <= start + a[0].length) return true;
      }
      return false;
    })) continue;
    out.push({ at, hit, near: text.slice(Math.max(0, at - 50), at + hit.length + 30).replace(/\s+/g, " ") });
  }
  return out;
}

function* files(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p).sort()) {
      if (f === "node_modules" || f === ".git") continue;
      yield* files(path.join(p, f));
    }
  } else yield p;
}

// Binary files (fonts, images) are read as Latin-1, so a name inside one
// still shows; base64 inside the bundle is plain text and is read as it is.
// This file is the public half of the list, so it is the one file skipped.
const SELF = fileURLToPath(import.meta.url);
export function scrubPaths(paths) {
  const hits = [];
  for (const p of paths) {
    for (const f of files(p)) {
      if (path.resolve(f) === SELF) continue;
      const buf = fs.readFileSync(f);
      const text = buf.includes(0) ? buf.toString("latin1") : buf.toString("utf8");
      for (const h of scrubText(text)) hits.push({ file: f, ...h });
    }
  }
  return hits;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const args = process.argv.slice(2);
  const paths = args.length ? args : [path.join(here, "..", "dist", "watcher.js")];
  for (const p of paths) if (!fs.existsSync(p)) { console.error(`scrub: no ${p}`); process.exit(2); }
  const hits = scrubPaths(paths);
  for (const h of hits) console.log(`${path.relative(process.cwd(), h.file)}:${h.at}  ${h.hit}  …${h.near}…`);
  if (!PRIVATE_CHECKED) console.log("scrub: public terms only (no private list)");
  console.log(hits.length ? `scrub: ${hits.length} hit${hits.length === 1 ? "" : "s"}` : "scrub: clean");
  process.exit(hits.length ? 1 : 0);
}

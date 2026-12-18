// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// What kind of network a device connects from (1.0.17, a device's
// `place.type`): "cloud" (a hosting or cloud provider), "cellular" (a mobile
// carrier), "residential" (home internet) or "isp" (an office, a school, a
// business line or a backbone carrier). Since 1.3.18 an internet provider it
// doesn't know counts as home internet (a small local fiber provider showed as
// no kind at all): most small providers
// (co-ops, city and rural fiber, wireless internet) serve homes, so "isp" now
// needs a business carrier or a business word in the name. From the
// network number and name the phone's lookup already gave (ipwho.is, under
// Device locations OK), against this built-in list: no new lookup, no new
// service. A best guess, shown as one word; null when there's no lookup.
const CLOUD_ASNS = new Set([
  16509, 14618, 8987,            // Amazon
  15169, 396982, 19527,          // Google
  8075, 8068,                    // Microsoft
  14061,                         // DigitalOcean
  20473,                         // Vultr
  63949,                         // Linode (Akamai)
  24940, 213230,                 // Hetzner
  16276,                         // OVH
  31898,                         // Oracle
  13335, 209242, 14789, 395747, 394536, 22061, 202623, 203898, 139242, 132892, 133877, 400095, 402542,   // Cloudflare
  12876,                         // Scaleway
  51167,                         // Contabo
  9009,                          // M247
  60068, 212238,                 // Datacamp
  62240,                         // Clouvider
  21859,                         // Zenlayer
  45102,                         // Alibaba
  132203,                        // Tencent
  136907,                        // Huawei Cloud
  8100,                          // QuadraNet
  32244,                         // Liquid Web
  19318,                         // InterServer
  53667,                         // FranTech (BuyVM)
  36352,                         // ColoCrossing
  47583,                         // Hostinger
  26496,                         // GoDaddy
  46606,                         // Unified Layer
  3214,                          // xTom
  // 1.3.18's "any other provider is home internet" read these as home: CDNs and hosts.
  // OVH's other number, 35540, is OVH Telecom, its home and office internet, so it stays out.
  8560,                          // IONOS
  54113,                         // Fastly
  20940, 16625,                  // Akamai
  19551,                         // Incapsula (Imperva)
  60781, 28753,                  // Leaseweb
  54825,                         // Equinix Metal
  19994, 27357,                  // Rackspace
]);
const CELL_ASNS = new Set([
  21928,                         // T-Mobile US
  6167, 22394,                   // Verizon Wireless
  20057,                         // AT&T Mobility
  10507, 3651,                   // Sprint
  12576,                         // EE
  25135,                         // Vodafone UK
  3209,                          // Vodafone Germany
  12430,                         // Vodafone Spain
]);
// The big home internet providers: an address on one is a home connection.
// Some also sell business lines, so it stays a best guess.
const HOME_ASNS = new Set([
  7922, 7015, 7016, 7725, 13367, 20214, 21508, 22258, 22909, 33490, 33491, 33650, 33651, 33652, 33653, 33654,
  33655, 33656, 33657, 33659, 33660, 33661, 33662, 33664, 33665, 33666, 33667, 33668,   // Comcast (Xfinity)
  20115, 11427, 10796, 11426, 12271, 20001, 33363, 7843, 11351, 33588,             // Charter (Spectrum)
  7018,                          // AT&T
  701,                           // Verizon (Fios)
  22773,                         // Cox
  209,                           // CenturyLink (Lumen)
  5650,                          // Frontier
  6079,                          // RCN (Astound)
  11404,                         // Wave (Astound)
  6128, 19108,                   // Optimum, Suddenlink (Altice)
  30036,                         // Mediacom
  12083,                         // WOW!
  16591,                         // Google Fiber
  46375,                         // Sonic
  7029,                          // Windstream
  11492,                         // Sparklight (Cable One)
  20055,                         // Ziply Fiber
  4181,                          // TDS
  14593,                         // Starlink
  812, 6327, 577, 852, 5769,     // Rogers, Shaw, Bell, Telus, Vidéotron
  2856, 5607, 5089, 13285,       // BT, Sky, Virgin Media, TalkTalk
  3320, 3215, 12322, 15557, 5410, // Deutsche Telekom, Orange, Free, SFR, Bouygues
  33915, 1136,                   // Ziggo, KPN
  1221, 4804, 7545,              // Telstra, Optus, TPG
]);
// Backbone and business carriers: an address on one is a data line or an office, never a home.
const BUSINESS_ASNS = new Set([
  174,                           // Cogent
  3356, 3549, 3561,              // Lumen (Level 3)
  6461,                          // Zayo
  6939,                          // Hurricane Electric
  3257,                          // GTT
  2914,                          // NTT
  1299,                          // Arelion (Telia)
  6762,                          // Sparkle
  3491,                          // PCCW
  6453,                          // Tata
  4637,                          // Telstra International
  7473,                          // Singtel
]);
const HOME_WORDS = /\b(cable|broadband|dsl|fios|residential|fiber|fibre|co-?op|cooperative|telephone|telco|electric|membership|connect|internet)\b/i;
// A fixed wireless provider is home internet, before the cellular words catch "wireless".
const FIXED_WIRELESS = /\b(wireless internet|fixed wireless|wisp)\b/i;
const BUSINESS_WORDS = /\b(business|enterprise|corporate|government|university|college|school|academy|institute|hospital|bank)\b/i;
// Not "cdn" or "ionos": the CDNs and IONOS are known by number above, and "Cdn" can be part of
// a Canadian home provider's name.
const CLOUD_WORDS = /\b(hosting|cloud|data ?cent(er|re)|datacenter|vps|colo(cation)?|servers?)\b/i;
const CELL_WORDS = /\b(wireless|mobile|mobility|cellular|cellco|lte|5g)\b/i;

export function netKind(asn, org) {
  const n = Number(asn);
  if (CLOUD_ASNS.has(n)) return "cloud";
  if (CELL_ASNS.has(n)) return "cellular";
  if (HOME_ASNS.has(n)) return "residential";
  if (BUSINESS_ASNS.has(n)) return "isp";
  const name = typeof org === "string" ? org : "";
  if (!n && !name) return null;
  if (BUSINESS_WORDS.test(name)) return "isp";
  if (FIXED_WIRELESS.test(name)) return "residential";
  if (CELL_WORDS.test(name)) return "cellular";
  if (CLOUD_WORDS.test(name)) return "cloud";
  if (HOME_WORDS.test(name)) return "residential";
  // Any other provider: home internet, the likeliest (1.3.18).
  return "residential";
}

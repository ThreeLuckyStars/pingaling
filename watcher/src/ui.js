// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
import { ATTRIBUTION } from "./attribution.js";
import { conf, nbOwnServer } from "./config.js";
import { X } from "./extras.js";
import { LEAK_JS } from "./leaks.js";

// Server-rendered pages: the sign-in page and the cockpit.
//
// The cockpit's layout and theme live here: this file is the reference for
// them.

// The page's saved choices on this device (the map, the device list's fold, this device, the leak test's OK and the
// last results) moved from their first names, sp., to pl.: each copied over once, before the page
// reads any, unless the new one is set, and the old one dropped.
export const LS_MOVE = `try{for(const k of ['mapview','devfold','thisdevice','leakok','leak','quick']){const o=localStorage.getItem('sp.'+k);if(o!==null){if(localStorage.getItem('pl.'+k)===null)localStorage.setItem('pl.'+k,o);localStorage.removeItem('sp.'+k)}}}catch(e){}`;

const SKY = `<div class="sky" id="sky"><span class="shoot s1"></span><span class="shoot s2"></span><span class="shoot s3"></span></div>`;

// 70 twinkling stars, positioned client-side so the HTML stays cacheable.
// They keep their places for the session (a seed in sessionStorage), so a
// refresh crossfades into the same sky instead of every star jumping; with
// no storage, a new sky each load as before.
const SKY_JS = `const sky=document.getElementById('sky');let h='';
{let rnd=Math.random;
try{let s=+sessionStorage.getItem('pl.sky');
if(!(s>0&&s<2147483647&&s%1===0)){s=1+Math.floor(Math.random()*2147483645);sessionStorage.setItem('pl.sky',String(s))}
rnd=()=>(s=s*16807%2147483647)/2147483647}catch(e){}
for(let i=0;i<70;i++){h+=\`<i style="left:\${(rnd()*100).toFixed(2)}%;top:\${(rnd()*100).toFixed(2)}%;animation-delay:\${(rnd()*4).toFixed(2)}s"></i>\`}}
sky.insertAdjacentHTML('afterbegin',h);`;

// Safari never applies the iPhone's Text Size setting to a page on its own.
// -apple-system-body is the one CSS value that follows it (17px at the default
// size), so the page reads that and scales its rem to match, from the page's
// own 18px at the default. Then it steps back down, never below 18, only as
// far as keeps the cockpit on one screen: the panels are the point of the
// page, and a text size that pushes them off the bottom has cost more than it
// gained. iOS only, which is what the touch-callout test picks out: on a Mac
// the same font is a fixed 13px. Read again on return to the page, so a
// change made in Settings shows without a reload. In <head>, so the first
// paint is already close to the final size.
// It also measures the screen: a fixed box pinned top and bottom, carried to
// the body's min-height and the sheets' height as --apph. It did not close
// the 62px gap under the Home Screen app on an iPhone, because that box
// was short as well; the black status bar is the fix (the dashboard's <head>).
const TEXT_SIZE_JS = `(()=>{try{
if(!CSS.supports('-webkit-touch-callout','none'))return;
const h=document.documentElement;let want=18,w=0;
const read=()=>{h.style.font='-apple-system-body';
const px=parseFloat(getComputedStyle(h).fontSize);h.style.font='';
want=px>0?Math.min(Math.max(px*18/17,18),24):18;h.style.fontSize=want+'px'};
const fit=()=>{if(!document.body)return;w=innerWidth;
const p=document.createElement('div');p.style.cssText='position:fixed;top:0;bottom:0;width:0;visibility:hidden;pointer-events:none';
document.body.appendChild(p);const vh=Math.max(p.offsetHeight,innerHeight);p.remove();
h.style.setProperty('--apph',vh+'px');
let s=want;h.style.fontSize=s+'px';
while(s>18&&h.scrollHeight>vh+1){s=Math.max(18,s-.25);h.style.fontSize=s+'px'}};
read();
addEventListener('DOMContentLoaded',fit);
if(document.fonts)document.fonts.ready.then(fit);
addEventListener('resize',()=>{if(innerWidth!==w)fit()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){read();fit()}});
}catch(e){}})();`;

// The same in the app: the size comes from iOS itself,
// window.pingaling.boot.textSize and later textSize messages, in place of
// the -apple-system-body probe. root = min(max(px × 18 / 17, 18), 24), then
// the same fit-to-screen step down.
const TEXT_SIZE_APP_JS = `(()=>{try{
const h=document.documentElement;let want=18,w=0;
const b=(window.pingaling&&window.pingaling.boot)||{};
const set=(px)=>{px=Number(px)||17;want=Math.min(Math.max(px*18/17,18),24)};
set(b.textSize);h.style.fontSize=want+'px';
const fit=()=>{if(!document.body)return;w=innerWidth;
const p=document.createElement('div');p.style.cssText='position:fixed;top:0;bottom:0;width:0;visibility:hidden;pointer-events:none';
document.body.appendChild(p);const vh=Math.max(p.offsetHeight,innerHeight);p.remove();
h.style.setProperty('--apph',vh+'px');
let s=want;h.style.fontSize=s+'px';
while(s>18&&h.scrollHeight>vh+1){s=Math.max(18,s-.25);h.style.fontSize=s+'px'}};
window.__plText=(px)=>{set(px);fit()};
addEventListener('DOMContentLoaded',fit);
if(document.fonts)document.fonts.ready.then(fit);
addEventListener('resize',()=>{if(innerWidth!==w)fit()});
addEventListener('pingaling',(e)=>{const m=e.detail||{};if(m.type==='textSize'&&m.data)window.__plText(m.data.px)});
}catch(e){}})();`;

// What the public page and the in-app page add to the cockpit's styles,
// apart from DASH_CSS so the personal edition's browser page stays as it is.
// iOS 27's WebKit anchors scrolling by default: the lists the page replaces
// in place must not drag the view. Saving power (power.reduced)
// stills the sky's twinkle and the map's glow; Reduce Motion already
// stills everything. The "While you were away" line, the lock on This
// iPhone without Alerts, Apple's weather credit under Devices.
// The Network test's failure line on a public watcher. Only the watcher
// failing gets here (NT_PUB_VARS): the page came from it moments ago.
const NT_FAIL_PUB = `'<span class="ndetail"><b>Could not reach your watcher from this device.</b><br>'+
      'The connection here dropped during the test. Test again once it is back.</span>'`;

// The public Network test's targets: the round trip to the
// server's /health (a Tailscale tailnet, and the demo, have no server to
// ask: the watcher's /nettest), and the download from the watcher
// (/nettest?dl), each pull named in full so Resource Timing finds it.
// pings() takes the warm-up and the round trips. A server that refuses one,
// or takes over 5 s (srvOpt), hands them to the watcher and says so (miss):
// nothing else in the test touches the server, so the card goes on without
// it. Only the watcher failing too fails the test.
const NT_PUB_VARS = `
    const own=location.origin+'/nettest',dl=own+'?dl='+bytes;
    let rtt=host?host+'/health':own,miss=false;
    const srvOpt=()=>({mode:'no-cors',cache:'no-store',signal:rtt===own?null:AbortSignal.timeout(5000)});
    const pings=async(probe,most,least,ms)=>{
      for(;;)try{await probe('w');const rt=[],t0=performance.now();
        for(let i=0;i<most;i++){rt.push(await probe(i));if(rt.length>=least&&performance.now()-t0>ms)break}
        return rt}catch(e){if(rtt===own)throw e;rtt=own;miss=true}};
    // THIS DEVICE's own NAT, when the helper or Tailscale says it (data-h),
    // over the two-port STUN guess.
    const ownH=()=>{const r=devRows().find((x)=>x.dataset.id===thisDev());return r&&(r.dataset.h==='1'||r.dataset.h==='0')?r.dataset.h==='1':null};`;

// A public watcher's own marks: the header glyph is /logo.svg.
// And the map's orbit (MAP_JS_ORBIT): its ring thin and lavender
// like the mothership's, glowing faintly, dim with the last report;
// whenever it is drawn, the range rings' miles go (they would read as how
// far the ring's devices are).
const PUB_CSS = `
.credit{margin:1.4rem 0 .4rem;text-align:center;font-size:.7rem;letter-spacing:.04em;color:var(--faint)}
.hlogo{-webkit-mask-image:url(/logo.svg);mask-image:url(/logo.svg)}
#map .orb{fill:none;stroke:rgba(201,168,255,.38);stroke-width:1;stroke-linecap:round;filter:drop-shadow(0 0 3px rgba(201,168,255,.55))}
#map.lastk .orb{opacity:.38}
#map.orbit .tick:not(.mid){display:none}
.reach{display:grid;gap:.4rem;margin:0 0 .7rem}
.reach p{margin:0;padding:.45rem .7rem;border-radius:10px;border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.06);
font-size:.74rem;line-height:1.45;color:var(--warn)}
.vnew{grid-column:1/-1;display:grid;gap:.12rem;margin-top:.2rem;padding:.5rem .6rem;border-radius:8.5px;border:1px solid var(--line);background:rgba(5,8,16,.45);font-size:.68rem;line-height:1.45;color:var(--dim)}
.vnew b{font:600 .58rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--faint);margin-bottom:.1rem}
.vnew span::before{content:"";display:inline-block;width:4px;height:4px;margin:0 .45rem .12rem 0;border-radius:50%;background:#8fe6d8;box-shadow:0 0 6px #8fe6d8}
.vcmd{grid-column:1/-1;display:grid;gap:.35rem;margin-top:.45rem;justify-items:start}
.vcl{font:600 .58rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.vway{display:grid;gap:.3rem;justify-self:stretch}.vway[hidden]{display:none}
.vway .vnote{margin:0}
.cmd{display:flex;align-items:center;gap:.5rem;padding:.3rem .3rem .3rem .6rem;border-radius:8.5px;border:1.5px solid transparent;
background:linear-gradient(#070a14,#070a14) padding-box,linear-gradient(120deg,rgba(159,180,255,.6),rgba(201,168,255,.45) 52%,rgba(143,230,216,.6)) border-box;box-shadow:0 0 12px rgba(159,180,255,.15)}
.cmd code{flex:1;min-width:0;font:500 .66rem/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:#d6e0ff;overflow-wrap:anywhere;-webkit-user-select:all;user-select:all}
.cmd .ghost{flex:none}
button.vrel{border:0;background:none;padding:0;font:inherit;font-size:.94em;cursor:pointer}
/* The header's name (1.0.7): the network's own, or pingaling. One line,
   stepped down to fit (headFit); one still too long wraps onto two lines,
   balanced. Room above and below the line, or the gradient stopped short of
   the descenders: g and p were cut off at Extra Large text. Clipped
   sideways: before headFit runs, a long name on one line widened the page
   (579 px at Extra Large text) and the text-size script measured the
   screen that wide, pushing the tiles off the first screen. Only sideways,
   so the ⋯ button's glow below the header stays. */
header{min-width:0;overflow-x:clip}
header .mark{flex:1 1 0;min-width:0;line-height:1.35;padding:.06em 0;white-space:nowrap;
font-size:calc(clamp(.62rem,2.9vw,.8rem)*var(--mf,1))}
header .mark.two{white-space:normal;overflow-wrap:anywhere;text-wrap:balance}
/* Names wrap rather than run under what's beside them or end in "…"
   (1.0.7, "names must not be cut off"): a name with no space breaks where
   it must, on a device's row, an alert's, the tiles, the map's cards and
   a9's picks. */
.dname,#alertlist .an,.inst .is,.mckv dd,.npn,.mch>b,.mcopen>b,.mcgl button b{overflow-wrap:anywhere}
.npn,.mch>b,.mcopen>b,.mcgl button b{white-space:normal;text-overflow:clip}
/* The Connection tile's networks: their clip box reaches below the line, so
   the g, p and y of a provider's name keep their tails; the layout is
   unchanged. */
.rname{padding-bottom:.18em;margin-bottom:-.18em}
/* The leak test asks first (1.0.7): its button and one line; once it's
   OK'd, its own switch (off takes the OK back). */
.lkask{display:grid;justify-items:center;gap:.4rem;margin-top:.6rem}
.lkask[hidden]{display:none}
.lkline{margin:0;max-width:21rem;font-size:.68rem;line-height:1.45;color:var(--faint)}
.netsec.ran .lkask{grid-column:1;justify-items:start;margin-top:.35rem;text-align:left}
.lksw{display:flex;align-items:center;justify-content:center;gap:.5rem;margin-top:.6rem;font-size:.74rem;color:var(--dim)}
.lksw[hidden]{display:none}
.netsec.ran .lksw{grid-column:1/-1;justify-content:flex-start}
/* A demo watcher's line on top, and under it what the ⋯ menu's "Demo:
   start an outage" said (none until it's tapped). */
.demoline{margin:0 0 .55rem;font-size:.64rem;letter-spacing:.06em;color:var(--faint);text-align:center}
.demomsg{margin:-.3rem 0 .55rem;text-align:center}
.demomsg:empty{display:none}
/* Apple Weather's mark and Legal on every map card with weather, and the
   server's card's way to a place. */
.mccredit{display:flex;align-items:center;gap:.5rem;margin:.05rem 0 0;font-size:.56rem;color:var(--dim)}
.mccredit img{height:10px;width:auto}
.mccredit button,.mcfix button{border:0;background:none;padding:0;color:var(--dim);font:inherit;text-decoration:underline}
.mcfix{margin:0;font-size:.6rem;line-height:1.4;color:var(--faint)}
/* Tags as they are written (1.0.7): iPhone, macOS and Apple TV keep their
   own capitals (Apple's marks are never set as IPHONE), so no tag is set in
   capitals, a touch larger to read the same. */
.chip{text-transform:none;letter-spacing:.03em;font-size:.62rem}
.dtags .chip{font-size:.62rem;letter-spacing:.03em}
.mctags .chip{font-size:calc(.62rem*var(--tf,1));letter-spacing:.03em}
/* The tag picker's groups (1.0.7): a small label, then its chips. */
.dtagpick .tgrp{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:.3rem}
.dtagpick .tgl{margin-right:.15rem;font:600 .5rem/1.7 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
/* Devices' colors (1.1, as the app has them): its kind on a bar
   down the row's left edge, half strength while it's off; the two busiest
   networks' names in their own color. The same six hexes as the app. */
.dev[data-k]{position:relative;padding-left:.55rem}
.dev[data-k]::before{content:"";position:absolute;left:0;top:.5rem;bottom:.5rem;width:3px;border-radius:1.5px;background:var(--kc);box-shadow:0 0 5px var(--kc)}
.dev.offline[data-k]::before{opacity:.45;box-shadow:none}
.dev[data-k="server"]{--kc:#5ef1f5}.dev[data-k="computer"]{--kc:#22a6dd}.dev[data-k="mobile"]{--kc:#d951e0}.dev[data-k="other"]{--kc:#aaa5dc}
.dnet{font-weight:600}.dnet.n1{color:#409a8c}.dnet.n2{color:#f2f6ff}.offline .dnet{opacity:.5}
/* Health, verdict first (1.1, the app's sheet): the answer in a card lit by
   its own color, then one card per part, small labels over each. Compact,
   so it all fits a phone's screen on a calm day. */
.health .shb{padding-top:.55rem}
.hv{margin:0 0 .15rem;padding:.6rem .85rem .55rem;border-radius:16px;border:1px solid rgba(74,222,128,.38);
background:linear-gradient(180deg,rgba(74,222,128,.1),rgba(74,222,128,.02) 70%),var(--card);box-shadow:0 0 14px rgba(74,222,128,.08)}
.hv.warn{border-color:rgba(251,191,36,.38);background:linear-gradient(180deg,rgba(251,191,36,.1),rgba(251,191,36,.02) 70%),var(--card);box-shadow:0 0 14px rgba(251,191,36,.08)}
.hv.bad{border-color:rgba(255,122,138,.5);background:linear-gradient(180deg,rgba(255,122,138,.13),rgba(255,122,138,.02) 70%),var(--card);box-shadow:0 0 14px rgba(255,122,138,.08)}
.hvtop{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.3rem .6rem;width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left}
button.hvtop,.hrow,.hck{cursor:pointer}
.hvh{display:flex;align-items:center;gap:.55rem;min-width:0}
.hvh .d{width:10px;height:10px}
.hvt{font:400 1rem/1.3 Michroma,sans-serif;color:var(--ink);overflow-wrap:anywhere}
.hvp{grid-row:1/3;grid-column:2;display:flex;flex-direction:column;align-items:flex-end}
.hvp b{font:400 .9rem/1.15 Michroma,sans-serif;color:var(--ink);white-space:nowrap}
.hvp small{margin-left:1px;font-size:.56rem;color:var(--dim)}
.hvp i{margin-top:.2rem;font:600 .44rem/1.3 "Chakra Petch",sans-serif;font-style:normal;letter-spacing:.15em;text-transform:uppercase;color:var(--faint);white-space:nowrap}
.hv.bad .hvt,.hv.bad .hvp b{color:#ffa1af}.hv.warn .hvt,.hv.warn .hvp b{color:#fcd34d}
.hvs{grid-column:1;font-size:.66rem;line-height:1.45;color:var(--dim)}
.hvs b{color:var(--ink);font-weight:600}
.hvl{list-style:none;margin:.55rem 0 0;padding:0;border-top:1px solid rgba(255,122,138,.22)}
.hv.warn .hvl{border-top-color:rgba(251,191,36,.22)}
.hrow{display:flex;align-items:center;gap:.6rem;width:100%;padding:.45rem 0 0;border:0;background:none;color:inherit;font:inherit;text-align:left}
.hrt{display:flex;flex-direction:column;gap:.05rem;flex:1;min-width:0}
.hrt b{font:600 .72rem/1.3 "Chakra Petch",sans-serif;color:var(--ink);overflow-wrap:anywhere}
.hrt small{font-size:.6rem;line-height:1.4;color:var(--dim);overflow-wrap:anywhere}
.hgo{flex:none;font-style:normal;font-size:.9rem;line-height:1;color:var(--faint);transition:transform .15s}
.hlab{display:flex;justify-content:space-between;align-items:baseline;gap:.6rem;margin:.6rem .2rem .25rem;
font:600 .52rem/1.3 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--faint)}
.hlab span:last-child{font-size:.48rem;letter-spacing:.12em;text-align:right}
.hlab .soon{color:var(--warn)}
.hcard{border-radius:14px;border:1px solid var(--line);background:var(--card)}
.hck{display:grid;grid-template-columns:auto 3.3rem minmax(0,1fr) 3.4rem auto;align-items:center;gap:.5rem;width:100%;padding:.34rem .75rem;
border:0;border-top:1px solid var(--line);background:none;color:inherit;font:inherit;text-align:left}
.hck:first-child{border-top:0}
.hcn{font:600 .54rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
.spark{display:block;width:100%;height:20px;overflow:visible}
.hcms{font:600 .72rem/1 "Chakra Petch",sans-serif;color:var(--ink);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.hcms.bad{color:var(--bad)}
.hck[aria-expanded="true"] .hgo{transform:rotate(90deg);color:#9fb4ff}
.hchart{padding:.5rem .75rem .55rem;border-top:1px solid var(--line);background:rgba(159,180,255,.04)}
.hchart[hidden]{display:none}
.hchart .shead{margin:0}.hchart .trow{padding:.2rem 0 0;border-top:0}.hchart .trend{height:44px}
.hfoot{margin:0;padding:.4rem .75rem .45rem;border-top:1px solid var(--line);font-size:.6rem;line-height:1.45;color:var(--faint)}
.hfoot b{color:var(--dim);font-weight:600}.hfoot b.soon{color:var(--warn)}.hfoot b.bad{color:var(--bad)}
.hserver{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.hserver.stale{opacity:.6}
.hsc{display:flex;flex-direction:column;gap:.25rem;min-width:0;padding:.4rem .75rem .45rem;border-left:1px solid var(--line);border-top:1px solid var(--line)}
.hsc:nth-child(odd){border-left:0}.hsc:nth-child(-n+2){border-top:0}
@media(min-width:640px){.hserver{grid-template-columns:repeat(4,minmax(0,1fr))}.hsc{border-top:0}.hsc:nth-child(odd){border-left:1px solid var(--line)}.hsc:first-child{border-left:0}}
.hsl{font:600 .46rem/1 "Chakra Petch",sans-serif;letter-spacing:.15em;text-transform:uppercase;color:var(--faint)}
.hsv{font-size:.62rem;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hsv b{font:400 .86rem/1.1 Michroma,sans-serif;color:var(--ink)}
.hsc.warn .hsv,.hsc.warn .hsv b{color:var(--warn)}
.hsc>small:not(.hsl){font-size:.56rem;color:var(--faint)}
.hmeter{display:block;height:4px;border-radius:2px;background:#1a2134}
.hmeter i{display:block;height:100%;border-radius:2px;background:var(--ok);box-shadow:0 0 5px rgba(74,222,128,.55)}
.hmeter.warn i{background:var(--warn);box-shadow:0 0 5px rgba(251,191,36,.55)}
.hticks{display:flex;gap:2px;height:4px}
.hticks i{flex:1;border-radius:1.5px;background:var(--ok);box-shadow:0 0 3px rgba(74,222,128,.45)}
.hticks i.warn{background:var(--warn);box-shadow:0 0 4px rgba(251,191,36,.7)}
.hdays{padding:.5rem .75rem 0}
.hdays .strip{margin:0 0 .2rem}.hdays .strip i{height:14px}
.hdays .legend{font-size:.5rem}
.hdays .ev{margin-top:.35rem}
.hdays .ev li{padding:.35rem 0}.hdays .evd,.hdays .evt{font-size:.6rem}.hdays .evw{font-size:.66rem}
.evd.bad,.evt.bad{color:var(--bad)}
.hdays .hfoot{padding:.4rem 0 .5rem;border-top:0}
.hlinks{margin-top:.5rem}
.hlinks .hrow{padding:.42rem .75rem}
.hlinks .hrow+.hrow{border-top:1px solid var(--line)}
.d.new{background:#c9a8ff;box-shadow:0 0 10px #c9a8ff}
/* Sites & servers (1.1): a row each, its time on the right. */
.sites{list-style:none;margin:0;padding:0}
.sites li{display:flex;align-items:center;gap:.6rem;padding:.5rem .75rem;border-top:1px solid var(--line)}
.sites li:first-child{border-top:0}
.sms{font:600 .7rem/1 "Chakra Petch",sans-serif;color:var(--ink);white-space:nowrap;font-variant-numeric:tabular-nums}
.sacts{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:.5rem .6rem;margin-top:.55rem}
.sacts .emsg{order:2;flex-basis:100%;margin:0 .2rem;text-align:right}
.sacts .emsg:empty{display:none}
.sites li{flex-wrap:wrap;cursor:pointer}
.srm{display:none;order:2;margin:.15rem 0 .1rem auto}
.sites li.on::after{content:"";order:1;flex-basis:100%}
.sites li.on .srm{display:inline-flex}
.hnone{margin:.4rem .2rem;font-size:.74rem;color:var(--dim)}
/* The sites-only home (1.1, as the app's): the sites' card in the map's
   place, a row each with its 24-hour line sharing the card's free height;
   Health and Response under it. */
.scard{min-height:30rem;padding:.75rem .75rem .3rem;cursor:default}
.scard:active{transform:none}
.schd{display:flex;flex-direction:column;align-items:stretch;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.scard .il .sall{margin-left:auto;margin-right:.55rem;color:#5ef1f5;text-shadow:0 0 8px rgba(94,241,245,.45)}
.scard .iv{font-size:1.5rem}
.slgdefs{position:absolute;width:0;height:0}
.shl{list-style:none;flex:1 1 auto;display:flex;flex-direction:column;margin:.3rem 0 0;padding:0}
.shl li{flex:1 1 0;min-height:min-content;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:auto minmax(24px,1fr);align-items:center;
column-gap:.65rem;row-gap:.25rem;padding:.5rem 0;border-top:1px solid rgba(34,42,68,.6);cursor:pointer}
.shl li:first-child{border-top:0}
.shl .hrt b{font-size:.84rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shl .hrt small{font-size:.7rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shl .sms{font-size:.76rem;font-weight:500}
.sms.bad{color:var(--bad)}.sms.warn{color:var(--warn)}
.sitel{grid-column:2/4;grid-row:2;align-self:stretch;position:relative;min-height:24px;max-height:96px}
.sitel svg{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible}
.scfoot{display:flex;align-items:center;justify-content:space-between;gap:.5rem;min-height:32px;margin-top:.15rem}
.scchk{font:600 .58rem/1.2 "Chakra Petch",sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.scbtn{display:grid;place-items:center;width:36px;min-height:32px;padding:0;border:0;background:none;color:#c9d4ff;cursor:pointer}
.scbtn svg{width:19px;height:19px;display:block;filter:drop-shadow(0 0 6px rgba(159,180,255,.55))}.scbtn:disabled svg{animation:iconspin .9s linear infinite}
.snone{display:grid;gap:.4rem;margin-top:.6rem;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.snone b{font-size:.9rem;color:var(--ink)}.snone small{font-size:.74rem;line-height:1.45;color:var(--dim)}.snone span{font-weight:600;color:#9fb4ff}
.is b.bad{color:var(--bad)}
body:has(#sitescard) .igrid{grid-template-rows:auto;grid-template-columns:repeat(2,minmax(0,1fr))}
/* The map's styles (1.1, MAP_JS_STYLES). Hybrid's neon: two-tone
   land, a glowing coast, a lighter night, the lines teal to violet with a
   soft glow, a halo under the mothership in its state's color. */
#map .hb{fill:rgba(159,180,255,.48)}#map .hv{fill:rgba(201,168,255,.58)}
#map .hcoast{fill:none;stroke:rgba(159,180,255,.45);stroke-width:1;filter:url(#hgl)}
body[data-map="h"] #map .night{fill:rgba(3,5,18,.5)}
body[data-map="h"] #map .lnk:not(.relay){stroke:url(#hln);stroke-width:1.3;stroke-opacity:.7;filter:url(#hgl)}
#map .hh0{stop-color:#9fb4ff;stop-opacity:.34}#map .hh1{stop-color:#9fb4ff;stop-opacity:0}
body[data-s="admin"] #map .hh0,body[data-s="admin"] #map .hh1{stop-color:#fbbf24}
body[data-s="core"] #map .hh0,body[data-s="core"] #map .hh1{stop-color:#ff7a8a}
#map.lastk .hhalo{opacity:.35}
/* Night: black land, a faint coast, steady lights. */
#map .nsea{fill:#020409}#map .nland,#map .nland0{fill:#0b1122}
#map .nland,#map .nwater{stroke:rgba(159,180,255,.16);stroke-width:.8}#map .nwater{fill:#020409}
#map .nlg0{fill:rgba(201,184,255,.35)}#map .nlg1{fill:rgba(201,184,255,.5)}#map .nlg2{fill:rgba(201,184,255,.7)}
#map .nlp0{fill:rgba(243,236,255,.32)}#map .nlp1{fill:rgba(243,236,255,.5)}#map .nlp2{fill:rgba(243,236,255,.75)}
/* Globe: the earth with its atmosphere; a drag turns it. */
#map .ggrat{fill:none;stroke:rgba(159,180,255,.13);stroke-width:.8}
#map .grim{fill:rgba(159,180,255,.24)}#map .gfront{fill:rgba(159,180,255,.46)}
#map .gedge{fill:none;stroke:rgba(127,156,255,.38);stroke-width:1}
body[data-map="g"] .mapcard{touch-action:none}body[data-map="g"] #map{cursor:grab}
@media(max-width:639px){.scard{flex:1 1 auto;min-height:20rem}}`;

const APP_CSS = `#devlist,#vers{overflow-anchor:none}
body[data-lowpower] .sky i,body[data-lowpower] .shoot,body[data-lowpower] .hlogo,body[data-lowpower] .msweep,
body[data-lowpower] #map .flow,body[data-lowpower] #map .exitr,body[data-lowpower] #map .ping,body[data-lowpower] #map .ping2{animation:none!important}
.away{margin:0 0 .65rem;padding:.45rem .7rem .5rem;border-radius:12px;border:1px solid rgba(159,180,255,.28);
background:linear-gradient(180deg,rgba(24,30,58,.62),rgba(10,14,28,.62));box-shadow:0 0 18px rgba(159,180,255,.1)}
.awl{display:flex;align-items:center;justify-content:space-between;margin:0;font:600 .62rem/1.2 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#c9a8ff}
.awx{display:grid;place-items:center;width:44px;height:28px;margin:-.4rem -.6rem -.4rem 0;border:0;background:none;color:var(--faint)}.awx svg{width:10px;height:10px}
.away p{margin:.15rem 0 0;font-size:.82rem;line-height:1.35;color:var(--ink)}
.lockpill{display:inline-block;margin-left:.35rem;padding:0 .45rem;border:1px solid rgba(251,191,36,.55);border-radius:999px;font-size:.66rem;line-height:1.5;color:var(--warn)}
.pllock{display:flex;align-items:center;width:100%;padding:.2rem 0 .62rem;border:0;background:none;color:var(--ink);text-align:left;
font:600 .8rem/1.35 "Chakra Petch",sans-serif;letter-spacing:.02em;cursor:pointer}
.wxcredit{display:flex;align-items:center;gap:.55rem;margin:.75rem 0 0;font-size:.7rem;color:var(--dim)}
.wxcredit img{height:12px;width:auto}.wxcredit button{border:0;background:none;padding:0;color:var(--dim);font:inherit;text-decoration:underline}
header .saved{font-size:.66rem;color:var(--dim)}`;

// The fonts, from the watcher itself (/fonts in index.js, SIL Open
// Font License). The personal edition keeps its own links (classic.FONTS).
const FONT_FACES = `<style>@font-face{font-family:Michroma;font-style:normal;font-weight:400;font-display:swap;src:url(/fonts/michroma-400.woff2) format("woff2")}
@font-face{font-family:"Chakra Petch";font-style:normal;font-weight:400;font-display:swap;src:url(/fonts/chakrapetch-400.woff2) format("woff2")}
@font-face{font-family:"Chakra Petch";font-style:normal;font-weight:600;font-display:swap;src:url(/fonts/chakrapetch-600.woff2) format("woff2")}</style>`;
// The classic extra while it is on (conf().classic), else null.
const classic = () => (conf().classic && X.classic) || null;
const fontsHtml = () => { const cl = classic(); return cl && cl.FONTS ? cl.FONTS : FONT_FACES; };
// The name in the header and on the sign-in card: the personal edition's in
// capitals, as it always was; the public one as written, so pingaling stays
// all lowercase.
const markName = (c) => (classic() ? c.appName.toUpperCase() : c.appName);

const LOGIN_CSS = `/* pingaling's own sign-in theme. */
*{margin:0;padding:0;box-sizing:border-box}
[hidden]{display:none!important}
body{min-height:100vh;display:grid;place-items:center;
background:radial-gradient(ellipse at 50% 0%,#1b2340 0%,#0a0d18 55%,#05070d 100%);
color:#e8ecf8;font:16px/1.6 "Chakra Petch",ui-sans-serif,system-ui,sans-serif;
text-align:center;padding:6vh 5vw;overflow:hidden}
.sky{position:fixed;inset:0;pointer-events:none;overflow:hidden}
.sky i{position:absolute;width:2px;height:2px;background:#fff;border-radius:50%;
animation:tw 4s ease-in-out infinite}
@keyframes tw{0%,100%{opacity:.15}50%{opacity:.85}}
.shoot{position:absolute;width:3px;height:3px;background:#fff;border-radius:50%;
box-shadow:0 0 8px 2px rgba(255,255,255,.6);opacity:0}
.shoot::after{content:"";position:absolute;top:50%;right:1px;height:1px;
transform:translateY(-50%);border-radius:1px}
.s1{top:-4%;left:6%;animation:sh1 7s ease-in infinite 1s}
.s1::after{width:150px;background:linear-gradient(90deg,transparent,rgba(190,215,255,.9))}
.s2{top:8%;left:-8%;animation:sh2 11s ease-in infinite 4.5s}
.s2::after{width:200px;background:linear-gradient(90deg,transparent,rgba(255,225,190,.85))}
.s3{top:62%;left:-6%;animation:sh3 9s ease-in infinite 7.5s}
.s3::after{width:120px;background:linear-gradient(90deg,transparent,rgba(220,200,255,.8))}
@keyframes sh1{0%{transform:rotate(58deg) translateX(0);opacity:0}
6%{opacity:1}62%{opacity:1}70%,100%{transform:rotate(58deg) translateX(130vmax);opacity:0}}
@keyframes sh2{0%{transform:rotate(24deg) translateX(0);opacity:0}
5%{opacity:1}55%{opacity:1}64%,100%{transform:rotate(24deg) translateX(150vmax);opacity:0}}
@keyframes sh3{0%{transform:rotate(-14deg) translateX(0);opacity:0}
7%{opacity:1}58%{opacity:1}68%,100%{transform:rotate(-14deg) translateX(130vmax);opacity:0}}
.card{position:relative;z-index:1;width:100%;max-width:310px;
background:rgba(16,22,42,.34);border:1px solid rgba(120,140,200,.18);border-radius:16px;
padding:1.7rem 1.4rem 1.15rem;backdrop-filter:blur(14px) saturate(1.3);
-webkit-backdrop-filter:blur(14px) saturate(1.3);
box-shadow:0 20px 60px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.06)}
.logo{width:60px;height:auto;display:block;margin:0 auto .85rem;
mix-blend-mode:screen;animation:trip 8s linear infinite}
@keyframes trip{
0%{filter:invert(1) brightness(.55) sepia(1) saturate(14) hue-rotate(0deg) brightness(1.5) drop-shadow(0 0 16px rgba(255,80,220,.5))}
25%{filter:invert(1) brightness(.55) sepia(1) saturate(14) hue-rotate(90deg) brightness(1.5) drop-shadow(0 0 16px rgba(80,255,220,.5))}
50%{filter:invert(1) brightness(.55) sepia(1) saturate(14) hue-rotate(180deg) brightness(1.5) drop-shadow(0 0 16px rgba(80,160,255,.5))}
75%{filter:invert(1) brightness(.55) sepia(1) saturate(14) hue-rotate(270deg) brightness(1.5) drop-shadow(0 0 16px rgba(220,120,255,.5))}
100%{filter:invert(1) brightness(.55) sepia(1) saturate(14) hue-rotate(360deg) brightness(1.5) drop-shadow(0 0 16px rgba(255,80,220,.5))}}
/* Stand-in mark, used only if /logo.png can't be fetched. */
svg.logo{animation:trip2 8s linear infinite}
@keyframes trip2{0%{filter:hue-rotate(0deg) drop-shadow(0 0 14px rgba(255,80,220,.5))}
25%{filter:hue-rotate(90deg) drop-shadow(0 0 14px rgba(80,255,220,.5))}
50%{filter:hue-rotate(180deg) drop-shadow(0 0 14px rgba(80,160,255,.5))}
75%{filter:hue-rotate(270deg) drop-shadow(0 0 14px rgba(220,120,255,.5))}
100%{filter:hue-rotate(360deg) drop-shadow(0 0 14px rgba(255,80,220,.5))}}
h1{font-family:Michroma,ui-monospace,monospace;font-weight:400;
font-size:clamp(.88rem,4.1vw,1.16rem);letter-spacing:.1em;line-height:1.35;text-wrap:balance;
background:linear-gradient(180deg,#fff 12%,#93a9e2 92%);
-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:.3rem}
.tag{font-weight:600;color:#7f8bad;font-size:.56rem;letter-spacing:.26em;
text-transform:uppercase;margin-bottom:1.15rem}
input{width:100%;padding:.85rem 1rem;border-radius:11px;
background:rgba(5,8,16,.85);border:1px solid #2b3556;color:#e8ecf8;
font:600 max(16px,.9rem)/1 "Chakra Petch",monospace;letter-spacing:.06em;transition:.2s}
input::placeholder{color:#55618a;letter-spacing:.12em;font-weight:400}
input:focus{outline:none;border-color:#6d7fc0;background:rgba(8,12,24,.95);
box-shadow:0 0 0 3px rgba(109,127,192,.18)}
button{width:100%;margin-top:.6rem;padding:.85rem 1rem;border:none;border-radius:11px;
font:600 .74rem/1 "Chakra Petch",sans-serif;letter-spacing:.2em;text-transform:uppercase;
color:#0a0d18;cursor:pointer;transition:.2s;
background:linear-gradient(135deg,#9fb4ff,#c9a8ff 55%,#8fe6d8)}
button:hover{filter:brightness(1.12);box-shadow:0 0 28px rgba(150,160,255,.35)}
button:active{transform:translateY(1px)}
button:disabled{opacity:.6;cursor:progress}
:focus-visible{outline:2px solid #8fa4ee;outline-offset:2px}
/* Sign-in feedback. One slot, three tones — never more than one visible. */
.msg{display:none;margin-top:.75rem;padding:.55rem .7rem;border-radius:9px;
font-size:.66rem;line-height:1.45;letter-spacing:.02em;text-align:left;
border:1px solid;background:rgba(5,8,16,.6)}
.msg.on{display:block}
.msg.bad{border-color:rgba(255,122,138,.4);color:#ffb3bd}
.msg.warn{border-color:rgba(251,191,36,.35);color:#f7d488}
.msg b{font-weight:600}
/* The attribution line (NOTICE, AGPL-3.0 section 7(b)), public edition only. */
.credit{margin-top:1rem;font-size:.6rem;letter-spacing:.04em;color:#7f8bad}
.back{display:inline-block;margin-top:.7rem;font-size:.95rem;text-decoration:none;
opacity:.5;transition:.2s;line-height:1}
.back:hover{opacity:1;transform:translateY(-2px)}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important}}`;

const DASH_CSS = `/* The live dashboard, in the sign-in page's theme. */
*{margin:0;padding:0;box-sizing:border-box}
[hidden]{display:none!important}
/* --faint is the floor for text: 4.5:1 on the page (it was #5b6688, 3.3:1,
   hard to read at Extra Large text). --dim stays a clear step above it,
   so a bold name in a faint line still stands out. The map's labels keep
   their own colors. */
:root{--satop:env(safe-area-inset-top,0px);--sabot:env(safe-area-inset-bottom,0px);
--ink:#e8ecf8;--dim:#8f9bbd;--faint:#717da3;--line:rgba(120,140,200,.16);
--card:rgba(16,22,42,.34);--well:rgba(5,8,16,.55);
--ok:#4ade80;--warn:#fbbf24;--bad:#ff7a8a;--edge:#2b3556;
/* Native controls (select menus, a textarea's grip, scrollbars) draw dark,
   not as white boxes on a night sky. */
color-scheme:dark}
/* Every size below is in rem, so this one number scales the whole page. It is
   an eighth over the browser's default (the text read small). On an
   iPhone, TEXT_SIZE_JS then swaps it for one that follows
   the phone's own Text Size setting, which Safari never applies to a page by
   itself. Body text stays at .58rem or more; only the flat
   uppercase badges and labels go to .5rem. touch-action: a quick
   second tap was zooming the page on an iPhone; pinch zoom still works.
   No gray tap flash: what is pressed lights up instead (.inst:active). */
html{background:#05070d;font-size:112.5%;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
body{min-height:100vh;min-height:100dvh;min-height:var(--apph,100dvh);color:var(--ink);
font:16px/1.6 "Chakra Petch",ui-sans-serif,system-ui,sans-serif;
background:radial-gradient(ellipse at 50% 0%,#1b2340 0%,#0a0d18 55%,#05070d 100%) fixed;
padding-bottom:calc(2.2rem + var(--sabot));overscroll-behavior-y:contain}
.sky{position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:0}
.sky i{position:absolute;width:2px;height:2px;background:#fff;border-radius:50%;
animation:tw 4s ease-in-out infinite}
@keyframes tw{0%,100%{opacity:.15}50%{opacity:.85}}
.shoot{position:absolute;width:3px;height:3px;background:#fff;border-radius:50%;
box-shadow:0 0 8px 2px rgba(255,255,255,.6);opacity:0}
.shoot::after{content:"";position:absolute;top:50%;right:1px;height:1px;
transform:translateY(-50%);border-radius:1px}
.s1{top:-4%;left:6%;animation:sh1 7s ease-in infinite 1s}
.s1::after{width:150px;background:linear-gradient(90deg,transparent,rgba(190,215,255,.9))}
.s2{top:8%;left:-8%;animation:sh2 11s ease-in infinite 4.5s}
.s2::after{width:200px;background:linear-gradient(90deg,transparent,rgba(255,225,190,.85))}
.s3{top:62%;left:-6%;animation:sh3 9s ease-in infinite 7.5s}
.s3::after{width:120px;background:linear-gradient(90deg,transparent,rgba(220,200,255,.8))}
@keyframes sh1{0%{transform:rotate(58deg) translateX(0);opacity:0}
6%{opacity:1}62%{opacity:1}70%,100%{transform:rotate(58deg) translateX(130vmax);opacity:0}}
@keyframes sh2{0%{transform:rotate(24deg) translateX(0);opacity:0}
5%{opacity:1}55%{opacity:1}64%,100%{transform:rotate(24deg) translateX(150vmax);opacity:0}}
@keyframes sh3{0%{transform:rotate(-14deg) translateX(0);opacity:0}
7%{opacity:1}58%{opacity:1}68%,100%{transform:rotate(-14deg) translateX(130vmax);opacity:0}}

/* ------------------------------------------------------------------ chrome */
header{position:sticky;top:0;z-index:6;display:flex;align-items:center;gap:.55rem;
padding:.6rem clamp(.85rem,4vw,1.4rem);padding-top:calc(.6rem + var(--satop));
background:rgba(6,9,18,.78);border-bottom:1px solid var(--line);
backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3)}
.hlogo{flex:none;width:30px;height:30px;
-webkit-mask:url(/logo.png) center/contain no-repeat;mask:url(/logo.png) center/contain no-repeat;
background-color:var(--ok);filter:drop-shadow(0 0 5px rgba(74,222,128,.65));
animation:glow 3.2s ease-in-out infinite}
body[data-s="core"] .hlogo{background-color:var(--bad);filter:drop-shadow(0 0 6px rgba(255,122,138,.8))}
body[data-s="admin"] .hlogo{background-color:var(--warn);filter:drop-shadow(0 0 5px rgba(251,191,36,.7))}
@keyframes glow{0%,100%{opacity:1}50%{opacity:.62}}
.mark{font-family:Michroma,ui-monospace,monospace;font-size:clamp(.62rem,2.9vw,.8rem);
letter-spacing:.14em;line-height:1;margin-right:auto;
background:linear-gradient(180deg,#fff 12%,#93a9e2 92%);
-webkit-background-clip:text;background-clip:text;color:transparent}
.icon{display:grid;place-items:center;width:34px;height:34px;flex:none;border-radius:10px;
border:1px solid var(--edge);background:rgba(18,24,44,.6);font-size:.95rem;line-height:1;
text-decoration:none;color:var(--ink);cursor:pointer;transition:.2s}
@media(hover:hover){.icon:hover{border-color:#7d8fd4;background:#151c31;box-shadow:0 0 22px rgba(125,143,212,.28)}}

/* The cockpit: one status card and six panels, sized to fit a phone screen
   without scrolling. Everything else lives in the sheets the panels open. */
main{position:relative;z-index:1;max-width:760px;margin:0 auto;
padding:1rem clamp(.85rem,4vw,1.4rem) 0;display:grid;gap:.9rem}
section{background:var(--card);border:1px solid var(--line);border-radius:16px;
padding:1.1rem 1rem;backdrop-filter:blur(14px) saturate(1.3);
-webkit-backdrop-filter:blur(14px) saturate(1.3)}
h2{font:600 .7rem/1 "Chakra Petch",sans-serif;letter-spacing:.24em;text-transform:uppercase;
color:var(--dim)}
.shead{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-bottom:.35rem}
.shead .meta{margin-right:auto;font-size:.72rem;letter-spacing:.06em;color:var(--faint)}
.foot{margin-top:.75rem;font-size:.7rem;letter-spacing:.04em;color:var(--faint)}
.foot b{color:var(--dim);font-weight:600}
.d{display:inline-block;width:7px;height:7px;border-radius:50%;flex:none;
background:var(--ok);box-shadow:0 0 10px var(--ok)}
.d.off{background:#404a68;box-shadow:none}
.d.bad{background:var(--bad);box-shadow:0 0 10px var(--bad)}
/* An exit node the a9 alert watches, off the tailnet: a health problem, so
   amber, where a laptop that is simply closed stays gray. */
.d.warn{background:var(--warn);box-shadow:0 0 10px var(--warn)}
button{font-family:"Chakra Petch",sans-serif;cursor:pointer;transition:.2s}
.ghost{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;
padding:.6rem .85rem;border-radius:10px;border:1px solid var(--edge);
background:linear-gradient(180deg,rgba(24,32,56,.7),rgba(5,8,16,.6));color:#c2cdec;text-decoration:none;
font:600 .66rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;
white-space:nowrap;box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}
@media(hover:hover){.ghost:hover{border-color:#6d7fc0;color:#fff;background:rgba(18,24,44,.9)}}
.ghost:active{transform:scale(.97)}
.arw{width:11px;height:11px;flex:none}
/* Actions get their own row and split it evenly, so nothing ever wraps into
   a stray half-width button on a phone. */
/* Apple asks for 44pt; the inline row controls get as close as their rows allow. */
@media(pointer:coarse){
  .ghost,.primary,.erow .edit{min-height:44px}
  .test,.edit{min-height:38px;display:inline-flex;align-items:center;justify-content:center}
  .icon{width:40px;height:40px}
}
/* Neon outline, not a filled slab. Two backgrounds in one declaration: the flat
   one is clipped to the padding box and the gradient to the border box, so the
   border itself carries the gradient while the face stays dark. A real gradient
   border, with no wrapper element and nothing to knock out of alignment. */
.primary{padding:.8rem 1rem;border:1.5px solid transparent;border-radius:11px;cursor:pointer;
font:600 .8rem/1 "Chakra Petch",sans-serif;letter-spacing:.2em;text-transform:uppercase;
color:#e3e9ff;
background:linear-gradient(#0b1020,#0b1020) padding-box,
linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
text-shadow:0 0 10px rgba(159,180,255,.5);
box-shadow:0 0 14px rgba(159,180,255,.22),inset 0 0 18px rgba(159,180,255,.09);
transition:color .18s,box-shadow .18s,text-shadow .18s,transform .12s}
@media(hover:hover){.primary:hover{color:#fff;text-shadow:0 0 14px rgba(201,168,255,.85);
box-shadow:0 0 22px rgba(159,180,255,.45),0 0 46px rgba(201,168,255,.22),
inset 0 0 22px rgba(159,180,255,.15)}}
.primary:active{transform:translateY(1px) scale(.995)}
.primary:disabled{opacity:.5;cursor:progress;box-shadow:none;text-shadow:none}
:focus-visible{outline:2px solid #8fa4ee;outline-offset:2px}

/* ------------------------------------------------------------------ status */
/* The words are gradient-clipped text; the emoji (.sem) sits outside them,
   since color:transparent left 🚨 a pale silhouette of itself (stateHead). */
.state{font-family:Michroma,ui-monospace,monospace;font-weight:400;
font-size:clamp(.95rem,4.6vw,1.5rem);letter-spacing:.07em;line-height:1.35;text-wrap:balance}
.state .stx{background:linear-gradient(180deg,#fff 12%,#93a9e2 92%);
-webkit-background-clip:text;background-clip:text;color:transparent}
.state .sem{letter-spacing:0}
.state .d{width:9px;height:9px;margin-right:.55rem;vertical-align:middle;
animation:pulse 2.4s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
.substate{margin-top:.4rem;font-size:.72rem;letter-spacing:.02em;color:var(--dim)}
.substate b{color:#c2cdec;font-weight:600}
body[data-s="core"] .mapcard{border-color:rgba(255,122,138,.4);
box-shadow:0 20px 60px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.06),0 0 60px rgba(255,90,110,.09)}
body[data-s="core"] .state .stx{background:linear-gradient(180deg,#fff 12%,#ffa1af 92%);
-webkit-background-clip:text;background-clip:text}
body[data-s="admin"] .mapcard{border-color:rgba(251,191,36,.34)}
body[data-s="admin"] .state .stx{background:linear-gradient(180deg,#fff 12%,#f5cd7d 92%);
-webkit-background-clip:text;background-clip:text}
/* The three checks, one line each: name, dot, and the time or the failure. */
.mchk{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.4rem;
max-width:600px;margin:.85rem auto}
.mc{display:grid;gap:.15rem;min-width:0;padding:.42rem .5rem;border-radius:10px;
border:1px solid var(--line);background:var(--well);text-align:left}
.mc.bad{border-color:rgba(255,122,138,.34);background:rgba(40,12,20,.4)}
.mcl{font-size:.58rem;letter-spacing:.12em;text-transform:uppercase;color:var(--faint)}
.mcv{display:flex;align-items:center;gap:.35rem;min-width:0;
font:600 .86rem/1.2 ui-monospace,monospace;font-variant-numeric:tabular-nums}
.mcv i{font-style:normal;font-size:.72em;color:var(--dim);margin-left:.1em}
.mcv .code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.mc.bad .mcv{color:#ffb3bd}
.trow{padding:.6rem 0;border-top:1px solid rgba(120,140,200,.1)}
.shead+.trow{border-top:none}
.tlab{font-size:.64rem;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.trend{display:block;width:100%;height:40px;margin:.3rem 0 .2rem;overflow:visible}
.tnums{font-size:.72rem;color:var(--dim);font-variant-numeric:tabular-nums}
.tnums b{color:var(--ink);font-weight:600}
.tnums b.soon{color:var(--warn)}
.tnums+.tnums{margin-top:.15rem}
.tfar{color:var(--faint);margin-top:.35rem}
/* Response time, in the Uptime sheet, shows one span at a
   time; the sheet's data-span picks it. */
#sheet-uptime .rs{display:none}
#sheet-uptime[data-span="2"] .r2,#sheet-uptime[data-span="24"] .r24,#sheet-uptime[data-span="7"] .r7{display:block}
.rhead{margin-top:1.1rem;padding-top:.8rem;border-top:1px solid rgba(120,140,200,.12)}
.mseg{display:inline-flex;gap:1px;padding:2px;border-radius:8px;border:1px solid var(--edge);background:rgba(5,8,16,.7)}
.mseg button{min-height:32px;padding:.25rem .6rem;border:0;border-radius:6px;background:none;color:var(--faint);
font:600 .6rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase}
.mseg button[aria-pressed="true"]{color:#fff;background:#212c4c;box-shadow:0 0 10px rgba(159,180,255,.25)}
.sent{min-height:1.1em;font-size:.66rem;letter-spacing:.1em;text-transform:uppercase;
color:var(--ok);opacity:0;transition:.25s}
.sent.on{opacity:1}
/* The device and tag editors' status line: always visible, amber for what
   went wrong. They used .sent, which stays transparent until something adds
   .on, and nothing ever did: every refusal and "Saving…" was invisible. */
.emsg{min-height:1.1em;font-size:.66rem;line-height:1.4;letter-spacing:.04em;color:var(--dim)}
.emsg.err{color:var(--warn)}
.editor .emsg:empty,.cdetail .emsg:empty{display:none}

/* ----------------------------------------------------------------- devices */
/* Quiet rows, never messy or busy: small flat role badges, tags as a single
   line of colored words, and group headings. The name line carries the time
   at its far end; a
   chevron, not an Edit button, says the row opens, and a tap anywhere on the
   row does it. */
.dgrp{display:flex;width:100%;align-items:center;justify-content:space-between;padding:.85rem 0 .4rem;border:0;background:none;text-align:left;
font:600 .56rem/1 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.dgrp b{font-weight:600;color:var(--faint)}
/* A heading folds its section: the count, then a chevron that turns. */
.dgn{display:inline-flex;align-items:center;gap:.55rem}
.dgc{width:.62rem;height:.36rem;color:var(--faint);transition:transform .15s}
#devlist[data-fold~="exit"] .dsec[data-sec="exit"]>.dev,#devlist[data-fold~="rest"] .dsec[data-sec="rest"]>.dev{display:none}
#devlist[data-fold~="exit"] .dsec[data-sec="exit"] .dgc,#devlist[data-fold~="rest"] .dsec[data-sec="rest"] .dgc{transform:rotate(-90deg)}
.dev{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:.08rem .55rem;
align-items:center;padding:.55rem 0;border-top:1px solid rgba(120,140,200,.1);cursor:pointer}
.dgrp+.dev{border-top:0}
.dev .d{grid-row:1/3}
/* A badge never breaks inside, and the badges wrap under the name before
   they ever push the time off its line. */
.dname{grid-column:2;display:flex;align-items:center;gap:.35rem;flex-wrap:wrap;min-width:0;
font:600 .8rem/1.3 "Chakra Petch",sans-serif;letter-spacing:.02em}
.dseen{grid-column:3;grid-row:1;align-self:center;font-size:.62rem;color:var(--faint);white-space:nowrap;font-variant-numeric:tabular-nums}
.dedit{grid-column:4;grid-row:1/3;display:grid;place-items:center;width:1.4rem;height:1.6rem;margin-right:-.3rem;
padding:0;border:0;background:none;color:#4b5578;cursor:pointer;transition:color .16s}
.dedit svg{width:8px;height:14px}
.dev:hover .dedit,.dedit:focus-visible{color:var(--dim)}
.dmeta{grid-column:2/-1;font-size:.64rem;line-height:1.5;color:var(--faint);letter-spacing:.03em}
/* The weather near it, right after its name (wxChip). */
.dwx{display:inline-flex;align-items:baseline;gap:.1rem;font:500 .66rem/1 "Chakra Petch",sans-serif;
color:var(--dim);white-space:nowrap;letter-spacing:0}
.dwx i{font-style:normal;font-size:.7rem}
.dwx.sev{color:#fdba74}
.how a{color:inherit}
.dmeta b.soon{color:var(--warn);font-weight:600}
/* Which network the device is on. Information, not health, so it never takes
   a health color: dim, like the line under it. pre-line for THIS DEVICE's
   second line, where an exit node carries it out somewhere else. */
.dvia{grid-column:2/4;font-size:.64rem;line-height:1.5;color:var(--faint);letter-spacing:.03em;white-space:pre-line}
.dvia .viarl,.dvx .viarl{color:#8fe6d8}
/* The rest of the route, under the weather (paintDevice). */
.dvx{grid-column:2/4;font-size:.64rem;line-height:1.5;color:var(--faint);letter-spacing:.03em;white-space:pre-line}
.badge{padding:.18rem .3rem;border-radius:4px;font:600 .5rem/1 "Chakra Petch",sans-serif;
letter-spacing:.12em;text-transform:uppercase;white-space:nowrap}
/* Silver: every tag color means a category (purple is a provider) and green,
   amber and red mean health, so the one role badge that is not teal takes the
   one hue nothing else claims. */
.badge.self{color:#e3e8f7;background:rgba(227,232,247,.1)}
.badge.exit{color:#8fe6d8;background:rgba(143,230,216,.1)}
.badge.new{color:#0a0d18;background:linear-gradient(135deg,#9fb4ff,#c9a8ff)}
.dev.offline .dname{color:#8d97b8}
/* Runs under the time and chevron too, so the fullest row, four devices, stays one
   line at Extra Large text: wrapping read badly. */
.dtags{grid-column:2/-1;display:flex;flex-wrap:wrap;gap:.22rem;margin-top:.25rem}
/* In the list a tag is just its colored word, the words joined by dim dots:
   four filled chips on every row were most of the noise. The editor's picker
   keeps the outlined chip below, where on and off must read apart. */
.dtags{row-gap:.1rem;column-gap:0}
.dtags .chip{gap:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none;
font-size:.54rem;line-height:1.5;letter-spacing:.07em}
.dtags .chip+.chip::before{content:"\\00b7";margin:0 .4rem 0 .33rem;color:#3a4466}
/* The color arrives once as --c and everything else is derived from it, so a
   chip can never drift out of step with its own swatch. */
.chip{display:inline-flex;align-items:center;gap:.3rem;padding:.1rem .36rem;border-radius:999px;
font:600 .55rem/1.7 "Chakra Petch",sans-serif;letter-spacing:.04em;text-transform:uppercase;
color:var(--c);border:1px solid color-mix(in srgb,var(--c) 45%,transparent);
background:color-mix(in srgb,var(--c) 12%,transparent);
box-shadow:0 0 8px color-mix(in srgb,var(--c) 20%,transparent)}
/* Pull to refresh spins while the reload is in flight, so a slow network still
   looks like it did something (the menu's Refresh spins its own icon). Reduced
   motion kills it via the blanket animation:none, which is fine — the page
   still reloads. The arrow spins, not the disc, which stays where the pull
   left it. */
#ptr.spin svg{animation:iconspin .7s linear infinite}
#ptr svg{width:17px;height:17px;display:block}
#ptr.ready svg{filter:drop-shadow(0 0 5px rgba(201,168,255,.7))}
/* Sits above the fold and is dragged into view by the gesture itself, so the
   distance pulled and the distance shown are the same thing. */
#ptr{position:fixed;left:50%;top:0;z-index:40;display:grid;place-items:center;
width:34px;height:34px;margin-left:-17px;border-radius:50%;
background:#0b1022;border:1px solid var(--edge);color:var(--dim);
font-size:.95rem;line-height:1;opacity:0;pointer-events:none;transform:translateY(-44px)}
#ptr.ready{color:#c9a8ff;border-color:rgba(201,168,255,.6);
box-shadow:0 0 16px rgba(201,168,255,.45)}
#ptr.snap{transition:transform .22s cubic-bezier(.4,.2,.2,1),opacity .2s}
@keyframes iconspin{to{transform:rotate(360deg)}}
/* Periwinkle, not MOTHERSHIP's silver. The two never meet: the box is not a
   device anyone browses from. */
.badge.mine{color:#9fb4ff;background:rgba(159,180,255,.12)}
/* Glyph-sized, so each carries an invisible hit area past its edges, and ×
   stands off from ▶: a slightly missed ▶ used to land on delete. */
.chipx,.chipmv{position:relative;background:none;border:0;padding:0 .1rem;color:inherit;cursor:pointer;
font-size:.82rem;line-height:1;opacity:.6;transition:opacity .14s}
.chipx::after,.chipmv::after{content:"";position:absolute;inset:-8px -3px}
.chipx{margin-left:.45rem}
@media(hover:hover){.chipx:hover,.chipmv:hover{opacity:1}}
.chipmv[disabled]{opacity:.18;cursor:default}
/* Reads as a chip so it sits in the same row as the tags, but hollow and dashed
   so it is plainly an action rather than a label you can switch on. */
.chipadd{display:inline-flex;align-items:center;gap:.25rem;padding:.1rem .45rem;border-radius:999px;
font:600 .55rem/1.7 "Chakra Petch",sans-serif;letter-spacing:.04em;text-transform:uppercase;
color:var(--dim);background:none;border:1px dashed var(--edge);cursor:pointer;transition:.16s}
.chipadd:hover,.chipadd.on{color:var(--ink);border-color:rgba(159,180,255,.6);
box-shadow:0 0 10px rgba(159,180,255,.2)}
#tagedit{display:grid;gap:.5rem;padding:.55rem;border-radius:9px;
background:rgba(5,8,16,.5);border:1px solid var(--line)}
#taglist{display:flex;flex-wrap:wrap;gap:.35rem}
#deveditor{grid-column:1/-1;margin-top:.55rem;padding:.65rem;border-radius:10px;
background:var(--well);border:1px solid var(--line);display:grid;gap:.55rem}
.tmhead{font-size:.7rem;line-height:1.6;color:var(--faint)}
.dfield{display:flex;align-items:center;gap:.5rem}
.dfield span{font:600 .62rem/1.6 "Chakra Petch",sans-serif;letter-spacing:.1em;
text-transform:uppercase;color:var(--dim)}
.dfield input,.tagnew input{flex:1;min-width:0;padding:.32rem .55rem;border-radius:7px;
background:#0b1022;border:1px solid var(--edge);color:var(--ink);
font:400 max(16px,.8rem)/1.5 "Chakra Petch",sans-serif}
.dfield input:focus,.tagnew input:focus{outline:none;border-color:rgba(159,180,255,.6);
box-shadow:0 0 10px rgba(159,180,255,.25)}
.dtagpick{display:flex;flex-wrap:wrap;gap:.3rem}
.dtagpick .chip{cursor:pointer;opacity:.32;transition:opacity .16s}
.dtagpick .chip.on{opacity:1}
.dthis{display:flex;align-items:center;gap:.5rem;font-size:.74rem;color:var(--dim)}
/* Cancel then Save, at the right, as in the alert editor. */
.dacts{display:flex;align-items:center;justify-content:flex-end;gap:.5rem;flex-wrap:wrap}
.dacts .emsg{margin-right:auto}
.sm{padding:.3rem .8rem;font-size:.62rem}
.tagnew{display:flex;flex-wrap:wrap;align-items:center;gap:.45rem}
.palette{display:flex;gap:.3rem;flex-wrap:wrap}
.swatch{width:19px;height:19px;border-radius:50%;cursor:pointer;background:var(--c);
border:2px solid transparent;transition:.16s}
.swatch.on{border-color:var(--ink);box-shadow:0 0 10px var(--c)}
.swatch:focus-visible{outline:2px solid #c9a8ff;outline-offset:2px}
.nettest{margin:.55rem 0 .2rem;padding:.6rem .75rem;border-radius:11px;font-size:.76rem;
line-height:1.55;border:1px solid var(--line);background:var(--well);color:var(--dim)}
.nettest{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .9rem}
.nettest b{color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums}
.nverdict{flex:none;display:flex;flex-direction:column;align-items:center;gap:.35rem;
font-family:Michroma,ui-monospace,monospace;font-size:.82rem;line-height:1.1;letter-spacing:.04em}
.face{width:46px;height:46px;display:block;
filter:drop-shadow(0 0 4px currentColor) drop-shadow(0 0 12px currentColor)}
.vword{white-space:nowrap}
.nverdict.ok{color:var(--ok)}
.nverdict.warn{color:var(--warn)}
.nverdict.bad{color:var(--bad)}
.ndetail{flex:1 1 12rem;min-width:0;font-size:.7rem;line-height:1.6;color:var(--faint)}
/* The lead line when there is no result to lay out (Unreachable). Scales with
   the viewport so a phone gets a real headline; direct children only, so the
   figures nested in the rows below keep their own sizes. */
.ndetail>b{color:var(--ink);font-weight:600;font-size:clamp(1.25rem,6vw,1.6rem);
line-height:1.25;font-variant-numeric:tabular-nums;letter-spacing:.01em}
/* Rows, like with like: speeds and what they come to, latency, then what the
   line will carry. Speeds wear their labels above, as the status tiles do; the
   two rows under them sit label-beside-figure to keep the card short. Units
   ride small so the number reads first. */
.ndetail>span+span{margin-top:.4rem}
.ndetail>.neta{display:block;margin-top:.05rem;color:var(--dim)}
.ndetail>.nline+.nline{margin-top:.2rem}
.nrow{display:flex;flex-wrap:wrap;gap:.2rem 1.3rem}
.nstat{display:flex;flex-direction:column}
.nline{display:flex;flex-wrap:wrap;align-items:baseline;gap:.1rem .75rem}
.nline>span{white-space:nowrap}
.nstat small,.nline small{font-size:.6rem;line-height:1.35;letter-spacing:.12em;
text-transform:uppercase;color:var(--faint)}
.nline small{margin-right:.3em;letter-spacing:.06em}
.nline b{font-size:.78rem}
.nrow i,.nline i{font-style:normal;font-size:.52em;color:var(--dim);margin-left:.2em;letter-spacing:.04em}
/* Speeds get the headline size. Scales with the viewport, clamped at both
   ends: never small on a phone, never crowding the verdict face beside it. */
.nbig b{font-size:clamp(1.25rem,6vw,1.6rem);line-height:1.2;letter-spacing:.01em;white-space:nowrap}
/* Past Zoom's limit. Red, like every other "this will not carry video" on the
   card: gold here means 4K, the best a link can do, and the same color cannot
   also mean a ping that ruins a call. */
.nline b.hot{color:var(--bad)}
/* Grades, colored down a scale: gold is the best a link can do and red is
   "this will not carry video". The color arrives as --q so the glow is always
   the same hue as the word. */
.nline .q{color:var(--q);font-size:.74rem;letter-spacing:.05em;text-transform:uppercase;
text-shadow:0 0 10px color-mix(in srgb,var(--q) 55%,transparent)}
/* Which network these figures are about. Dim and last: it matters only when
   you wonder, and you wonder most when an exit node is on. */
.nvia{display:block;margin-top:.35rem;color:var(--faint)}
.nnote{display:block;margin-top:.4rem;color:var(--warn)}
/* A fault is amber. A standing fact about the network is not: on a line that
   relays, this shows on every run, and an amber warning every time is noise. */
.nnote.calm{color:var(--dim)}
.nettest.bad{border-color:rgba(255,122,138,.34);color:#ffb3bd}
.banner{margin-top:.6rem;padding:.7rem .8rem;border-radius:11px;font-size:.76rem;line-height:1.5;
border:1px solid rgba(251,191,36,.3);background:rgba(45,34,8,.35);color:#f2d79a}
.banner b{font-weight:600;color:#ffe3a6}

/* --------------------------------------------------------------- mothership */
/* The box's vitals atop the Uptime sheet (mothershipStats): small tiles like
   the Network test's, two by two on a phone, four across where there is room. */
.mship{margin:.15rem 0 1.05rem}
.mshead{display:flex;justify-content:space-between;align-items:baseline;gap:.6rem;margin-bottom:.45rem;
font:600 .64rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.mshead b.soon{color:var(--warn);font-weight:600;letter-spacing:.04em;text-transform:none}
/* The server's relay, over the Services vital: calm while it is on. */
.mshead b.msrl{color:var(--dim);font-weight:600;letter-spacing:.04em;text-transform:none}
.mstats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.35rem}
.mst{display:flex;flex-direction:column;gap:.12rem;min-width:0;padding:.38rem .45rem .42rem;border-radius:9px;
border:1px solid var(--line);background:rgba(5,8,16,.5)}
.mst small{font-size:.5rem;letter-spacing:.1em;text-transform:uppercase;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mst b{font:600 .86rem/1.15 ui-monospace,monospace;font-variant-numeric:tabular-nums;color:var(--ink);
white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mst.warn{border-color:rgba(251,191,36,.38);background:rgba(45,34,8,.3)}
.mst.warn b{color:var(--warn)}

/* ----------------------------------------------------------------- history */
.strip{display:flex;gap:2px;margin:.3rem 0 .45rem}
.strip i{flex:1;height:24px;border-radius:2px;background:linear-gradient(180deg,#86efac,#4ade80 60%,#2fbf68);
box-shadow:0 0 6px rgba(74,222,128,.3)}
.strip i.bad{background:var(--bad);box-shadow:0 0 8px rgba(255,122,138,.5)}
.strip i.warn{background:var(--warn);box-shadow:0 0 8px rgba(251,191,36,.45)}
.legend{display:flex;justify-content:space-between;gap:.5rem;font-size:.64rem;
letter-spacing:.08em;text-transform:uppercase;color:var(--faint)}
.ev{list-style:none;margin-top:.7rem}
.ev li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:.15rem .6rem;
padding:.5rem 0;border-top:1px solid rgba(120,140,200,.1);align-items:baseline}
.evd{font:600 .68rem/1.5 ui-monospace,monospace;color:var(--dim);white-space:nowrap}
.evw{font-size:.8rem;line-height:1.45;min-width:0}
.evt{font:600 .7rem/1.5 ui-monospace,monospace;color:#ffb3bd;white-space:nowrap;
font-variant-numeric:tabular-nums}
.ev li.ok .evt{color:var(--ok)}
.ev li.warnrow .evt{color:var(--warn)}

/* ---------------------------------------------------------------- versions */
.vers{list-style:none}
.vers li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.2rem .6rem;
align-items:center;padding:.55rem 0;border-top:1px solid rgba(120,140,200,.1)}
.vn{font:600 .8rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.03em}
.vv{font:400 .68rem/1.4 ui-monospace,monospace;color:var(--dim);
font-variant-numeric:tabular-nums;white-space:nowrap}
.vv em{font-style:normal;color:#8fe6d8}
.vv.warn{color:var(--warn)}
.vwhat{grid-column:1/-1;font-size:.72rem;line-height:1.55;color:var(--dim);margin-top:.1rem}
.vnote{grid-column:1/-1;font-size:.7rem;line-height:1.5;color:var(--faint)}
.vnote.warn{color:var(--warn)}
/* Flat, like the Devices badges: teal for an update, amber for a renewal. */
.vers .badge.new{color:#8fe6d8;background:rgba(143,230,216,.1)}
.vers .badge.warn{color:var(--warn);background:rgba(251,191,36,.1)}
.vwhat b{font-weight:600;color:var(--ink)}
.vwhat b.soon{color:var(--warn)}
.vrel{color:#9fb4ff;text-decoration:none;white-space:nowrap;font-size:.94em}
@media(hover:hover){.vrel:hover{color:#c9a8ff}}
/* Install, under an update the owner can put on in one tap: the neon button,
   amber once armed (a second tap sends it), then a line saying how it is going,
   with a breathing dot while the box works on it. */
.vact{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:.45rem .75rem;margin-top:.5rem}
.vact .primary{padding:.55rem .95rem;font-size:.64rem;letter-spacing:.16em}
.vact .primary.arm{color:#ffe3a6;text-shadow:0 0 10px rgba(251,191,36,.55);
background:linear-gradient(#0b1020,#0b1020) padding-box,linear-gradient(120deg,#fbbf24,#fdba74) border-box;
box-shadow:0 0 14px rgba(251,191,36,.28),inset 0 0 18px rgba(251,191,36,.08)}
.vstat{flex:1 1 10rem;min-width:0;font-size:.68rem;line-height:1.45;color:var(--dim)}
.vstat:empty{display:none}
.vstat.run::before{content:"";display:inline-block;width:7px;height:7px;margin-right:.45rem;border-radius:50%;vertical-align:.05em;
background:#8fe6d8;box-shadow:0 0 8px #8fe6d8;animation:pulse 1.4s ease-in-out infinite}
.vstat.ok{color:var(--ok)}
.vstat.err{color:var(--warn)}
.vers .vnote{margin-top:.2rem}

/* ----------------------------------------------------------- notifications */
.push{display:flex;align-items:center;gap:.6rem;padding:.55rem .6rem .55rem .75rem;
margin:.35rem 0 .2rem;border-radius:12px;background:var(--well);border:1px solid var(--line)}
.push p{font-size:.8rem;line-height:1.35;flex:1 1 0;min-width:0}
.push .ghost{flex:none}
.push .sub{font-size:.7rem;color:var(--faint);letter-spacing:.02em}
.alerts{list-style:none}
/* Rows the way Devices has them: name, a chevron, the switch,
   and one dim line under them. A tap on the row opens its editor, where Test
   now lives; the switch alone stays on the row, because on or off is the one
   thing worth seeing at a glance. Before, each row carried a bordered Edit and
   a bordered Test box beside its switch: 21 of them down the sheet. */
.alerts li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.12rem .7rem;
align-items:center;padding:.62rem 0;border-top:1px solid rgba(120,140,200,.1);cursor:pointer}
.an{font:600 .8rem/1.35 "Chakra Petch",sans-serif;letter-spacing:.02em}
.asub{grid-column:1/-1;font-size:.64rem;line-height:1.5;color:var(--faint);letter-spacing:.03em}
.achev{display:grid;place-items:center;width:1.5rem;height:2rem;margin:-.3rem -.25rem;padding:0;
border:0;background:none;color:#4b5578;cursor:pointer}
.achev svg{width:8px;height:14px;transition:transform .2s}
.achev[aria-expanded="true"]{color:var(--dim)}
.achev[aria-expanded="true"] svg{transform:rotate(90deg)}
/* What went wrong for this row, on the row, not a screen further down.
   .alost is Web push's line when alerts' pushes reach no device: the server's,
   which a switch's own note (rowNote) must not clear. */
.anote,.alost{grid-column:1/-1;font-size:.64rem;line-height:1.45;color:var(--warn)}
/* A destination's details: what it is, the email picker, its Test. */
.cdetail{grid-column:1/-1;display:grid;gap:.5rem;margin:.45rem 0 .1rem;padding:.7rem .75rem;
border-radius:12px;border:1px solid var(--line);background:var(--well);cursor:auto}
.cdetail .asub{font-size:.68rem;color:var(--dim)}
.cdetail .erow{justify-content:flex-start}
/* The Bark phones in Bark's details: a tile a phone, lit while
   on like a9's device tiles, its name and switch on top, Send test and Remove
   under them, the key's last four at the end. An added phone's name is a field
   that looks like the name, with a dashed line under it to say it can change. */
.bkphones{display:grid;gap:.4rem}
.bkrow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.4rem .5rem;
padding:.45rem .45rem .45rem .6rem;border-radius:10px;border:1px solid var(--line);background:rgba(5,8,16,.45)}
.bkrow:has(.bksw:checked){border-color:rgba(159,180,255,.28)}
.bkname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
font:600 max(16px,.74rem)/1.4 "Chakra Petch",sans-serif;letter-spacing:.02em;color:var(--ink)}
input.bkname{width:100%;padding:0 0 .05rem;border:0;border-bottom:1px dashed rgba(159,180,255,.3);
border-radius:0;background:none}
input.bkname:focus{outline:none;border-bottom:1px solid #9fb4ff}
.bkacts{grid-column:1/-1;display:flex;align-items:center;gap:.45rem;white-space:nowrap}
.bktail{margin-left:auto;font-size:.6rem;letter-spacing:.08em;color:var(--faint);font-variant-numeric:tabular-nums}
.bkrow .emsg{grid-column:1/-1}
.bkrm.arm{color:#ffe3a6;border-color:rgba(251,191,36,.5)}
.bkadd{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.4rem;align-items:center;margin-top:-.15rem}
.bkadd input{width:100%;min-width:0;padding:.42rem .55rem;border-radius:9px;background:rgba(5,8,16,.85);
border:1px solid var(--edge);color:var(--ink);font:400 max(16px,.74rem)/1.4 "Chakra Petch",sans-serif}
.bkadd input:focus{outline:none;border-color:#6d7fc0;box-shadow:0 0 0 3px rgba(109,127,192,.18)}
.asub select{margin:0 .15rem}
.asub a{color:#9fb4ff;text-decoration:none;border-bottom:1px solid rgba(159,180,255,.35)}
.asub a:hover{color:#c9a8ff;border-bottom-color:rgba(201,168,255,.6)}
select{padding:.18rem .3rem;border-radius:6px;border:1px solid var(--edge);
background:rgba(5,8,16,.85);color:#c2cdec;font:600 max(16px,.7rem)/1.4 "Chakra Petch",sans-serif;
letter-spacing:.04em}
select:focus{outline:none;border-color:#6d7fc0}
.test{padding:.36rem .6rem;border-radius:7px;border:1px solid var(--edge);
background:rgba(5,8,16,.6);color:#9fabd2;
font:600 .62rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase}
@media(hover:hover){.test:hover{border-color:#6d7fc0;color:#fff}}
.test:active,.edit:active{transform:scale(.96)}
.test.done{border-color:rgba(74,222,128,.45);color:var(--ok)}
.sw{appearance:none;-webkit-appearance:none;position:relative;flex:none;
width:46px;height:25px;border-radius:13px;background:#0b1022;border:1px solid var(--edge);
cursor:pointer;transition:background .22s,border-color .22s,box-shadow .22s;
box-shadow:inset 0 2px 5px rgba(0,0,0,.6)}
@media(hover:hover){.sw:hover{border-color:rgba(159,180,255,.45)}}
/* box-sizing is border-box, so the padding box is 46-2 = 44px. Knob inset 3px
   each end: ON is 44-17-3 = 24px, which keeps both ends visually equal. */
.sw::after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;
border-radius:50%;background:#59648c;
transition:left .22s cubic-bezier(.4,.2,.2,1),background .22s,box-shadow .22s}
/* ON is unmistakable across the room: the track lights up and throws color
   past its own edge, rather than only changing hue. An outage toggle you have
   to squint at is a toggle you will misread at 3am. */
.sw:checked{background:linear-gradient(135deg,#9fb4ff,#c9a8ff);border-color:transparent;
box-shadow:0 0 10px rgba(159,180,255,.55),0 0 22px rgba(201,168,255,.3),
inset 0 0 6px rgba(255,255,255,.3)}
.sw:checked::after{left:24px;background:#070a12;box-shadow:0 0 6px rgba(0,0,0,.55)}
.sw:focus-visible{outline:2px solid #c9a8ff;outline-offset:3px}
/* Send test pulses while the send is in flight and reads "Sent ✓" once it has
   gone. Inside an editor, beside Cancel and Save. */
.test .ti-ok{display:none}
.test.done .ti-send{display:none}
.test.done .ti-ok{display:block}
.test.busy .ti-send{animation:pulse .9s ease-in-out infinite}
.ameta{color:var(--dim)}
.edit{padding:.36rem .6rem;border-radius:7px;border:1px solid var(--edge);
background:rgba(5,8,16,.6);color:#9fabd2;
font:600 .62rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase}
@media(hover:hover){.edit:hover{border-color:#6d7fc0;color:#fff}}
.editor{grid-column:1/-1;display:grid;gap:.55rem;margin:.55rem 0 .15rem;padding:.8rem;
border-radius:12px;border:1px solid var(--line);background:var(--well)}
.editor label,.editor .field{display:grid;gap:.24rem;
font:600 .6rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;
color:var(--faint)}
.editor input[type=text],.editor textarea,.editor select{width:100%;padding:.5rem .6rem;
border-radius:9px;background:rgba(5,8,16,.85);border:1px solid var(--edge);color:var(--ink);
font:400 max(16px,.8rem)/1.5 "Chakra Petch",sans-serif;letter-spacing:.02em;resize:vertical;
text-transform:none}
.editor input[type=text]:focus,.editor textarea:focus,.editor select:focus{outline:none;
border-color:#6d7fc0;box-shadow:0 0 0 3px rgba(109,127,192,.18)}
/* a9's devices, in its Edit panel: a name and a switch per device, two to a
   line on a phone. The whole tile is the label, so a tap anywhere on it flips
   the switch. .editor .nprow, not .nprow: the editor's own label rule is a
   small-caps grid, and would otherwise win. Every alert's Send to (.chans)
   is the same tiles: Push, Email and Bark were native checkboxes, white
   squares beside these switches. */
.npicks{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(8.6rem,calc(50% - .2rem)),1fr));gap:.4rem}
.editor .nprow{display:flex;align-items:center;justify-content:space-between;gap:.3rem;min-width:0;
padding:.32rem .3rem .32rem .45rem;border-radius:10px;border:1px solid var(--line);
background:rgba(5,8,16,.45);cursor:pointer;
font:400 .74rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.02em;text-transform:none}
.npn{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
font-size:.66rem;letter-spacing:.02em;color:var(--faint);transition:color .2s}
.nprow:has(.sw:checked){border-color:rgba(159,180,255,.28)}
.nprow:has(.sw:checked) .npn{color:var(--ink)}
.abox.stale{color:var(--warn)}
.erow{display:flex;align-items:center;gap:.5rem;justify-content:flex-end;margin-top:.1rem}
.erow .test{margin-right:auto}
.erow .primary{width:auto;padding:.56rem 1rem;font-size:.68rem;letter-spacing:.16em}
.chan{margin-top:.9rem;padding-top:.2rem}
.chan h3{font:600 .64rem/1 "Chakra Petch",sans-serif;letter-spacing:.22em;
text-transform:uppercase;color:var(--faint);margin-bottom:.1rem}

/* ------------------------------------------------------------------ panels */
.igrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.55rem}
@media(min-width:640px){.igrid{grid-template-columns:repeat(3,minmax(0,1fr))}}
.inst{position:relative;display:flex;flex-direction:column;min-width:0;min-height:7.6rem;
padding:.75rem .68rem .7rem;border-radius:14px;border:1px solid var(--line);background:var(--card);
color:var(--ink);text-align:left;font:inherit;
backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3);
transition:border-color .2s,box-shadow .2s}
@media(hover:hover){.inst:hover{border-color:rgba(159,180,255,.42);box-shadow:0 0 22px rgba(159,180,255,.12)}}
.inst:active{transform:scale(.985)}
.il{display:flex;justify-content:space-between;align-items:center;
font:600 .62rem/1 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.il::after{content:"\\203A";color:var(--faint);font-size:.95rem;line-height:.6;letter-spacing:0}
.iv{margin-top:.5rem;font:400 1.22rem/1.2 Michroma,ui-monospace,monospace;letter-spacing:.02em;
font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
background:linear-gradient(180deg,#fff 12%,#93a9e2 92%);-webkit-background-clip:text;background-clip:text;color:transparent}
.iv small{font-size:.55em}
.iv.w{font-size:.88rem;line-height:1.5}
/* Each big number is lit in its tile's state color. Gradient-clipped text
   takes no text-shadow, so the glow is a drop-shadow of the whole value. */
.iv{filter:drop-shadow(0 0 6px rgba(159,180,255,.45))}
.inst.warn .iv{filter:drop-shadow(0 0 6px rgba(251,191,36,.45))}
.inst.bad .iv{filter:drop-shadow(0 0 6px rgba(255,122,138,.5))}
.inst.new .iv{filter:drop-shadow(0 0 6px rgba(201,168,255,.5))}
.is{margin-top:auto;padding-top:.35rem;font-size:.72rem;line-height:1.45;color:var(--faint)}
.is b{color:var(--dim);font-weight:600}
.is b.soon{color:var(--warn)}
.is .go{color:#9fb4ff}
.inst.warn{border-color:rgba(251,191,36,.38);background:rgba(45,34,8,.3)}
.inst.warn .iv{background:linear-gradient(180deg,#fff 12%,#f5cd7d 92%);-webkit-background-clip:text;background-clip:text}
.inst.warn .is b{color:#f2d79a}
.inst.bad{border-color:rgba(255,122,138,.4);background:rgba(40,12,20,.4)}
.inst.bad .iv{background:linear-gradient(180deg,#fff 12%,#ffa1af 92%);-webkit-background-clip:text;background-clip:text}
/* An update is news, not trouble: the gradient every "new" badge wears. */
.inst.new{border-color:rgba(201,168,255,.4);box-shadow:0 0 18px rgba(201,168,255,.12)}
.idots{display:flex;flex-wrap:wrap;gap:.38rem;margin-top:.45rem}
.idots i{width:8px;height:8px;border-radius:50%;background:var(--ok);box-shadow:0 0 8px var(--ok)}
.idots i.off{background:#404a68;box-shadow:none}
.idots i.warn{background:var(--warn);box-shadow:0 0 8px var(--warn)}
.idots i.bad{background:var(--bad);box-shadow:0 0 8px var(--bad)}
.istrip{display:flex;gap:1.5px;height:12px;margin-top:.45rem}
/* Lit bars, like the device dots beside them, not a dull green barcode. */
.istrip i{flex:1;border-radius:1px;background:linear-gradient(180deg,#86efac,#4ade80 60%,#2fbf68);
box-shadow:0 0 5px rgba(74,222,128,.32)}
.istrip i.bad{background:var(--bad);box-shadow:0 0 6px rgba(255,122,138,.55)}
.istrip i.warn{background:var(--warn);box-shadow:0 0 6px rgba(251,191,36,.5)}
/* Pressed: Check now's gradient edge on its dark face and a soft glow, as
   the menu's items do, with the slight press-in. Held while the finger is
   down, no more. */
.inst:active{border-color:transparent;
background:linear-gradient(#0b1020,#0b1020) padding-box,linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
box-shadow:0 0 16px rgba(159,180,255,.28)}

/* Alerts and Upkeep: a label and a value. Their line underneath comes back
   only when it is news (amber, or an update), because that line is where the
   tile says what is wrong. */
.inst.slim{min-height:0;justify-content:center}
.inst.slim .iv{margin-top:.3rem;font-size:.86rem;line-height:1.25}
.inst.slim .iv small{font-size:.7em}
.inst.slim .is{display:none}
.inst.slim.warn .is,.inst.slim.new .is,.inst.slim.bad .is{display:block;padding-top:.15rem}

/* --------------------------------------------------------------------- map */
/* Where the status card was: a live map of the tailnet (MAP_JS), in one of
   four styles to flip through by swiping the card or tapping its dots.
   Every style wears the same frame: headscale, DERP and admin
   with their times along the top with Check now at the end of the row, the
   dots at the foot. No "In orbit" line (overkill, and it cost the
   map room); the state shows under the checks only when something is down.
   data-map on body picks the style, set before the card is parsed, so the
   page never paints one style and then jumps to another. */
.mapcard{position:relative;overflow:hidden;min-height:12rem;height:24rem;border-radius:16px;
border:1px solid var(--line);background:rgba(9,13,26,.55);touch-action:pan-y;
backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3);
box-shadow:0 20px 60px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.06)}
#map{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:pointer;transition:opacity .2s}
#map.fade{opacity:0}
.maptop{position:absolute;z-index:3;left:.5rem;right:.5rem;top:.5rem;display:grid;gap:.35rem}
/* The three checks and Check now as one pane of glass across the top of the
   map: the map shows through it, faintly, rather than stopping under a
   row of dark boxes: some transparency, so it blends in. */
.mapbar{display:flex;align-items:stretch;border-radius:12px;border:1px solid rgba(159,180,255,.14);
background:rgba(8,12,24,.42);backdrop-filter:blur(10px) saturate(1.2);-webkit-backdrop-filter:blur(10px) saturate(1.2);
box-shadow:inset 0 1px 0 rgba(255,255,255,.05);overflow:hidden}
.mapbar .mchk{flex:1;min-width:0;margin:0;max-width:none;gap:0}
.mapbar .mc{gap:.1rem;padding:.38rem .6rem;border:0;border-radius:0;background:none;border-right:1px solid rgba(159,180,255,.1)}
.mapbar .mc.bad{background:rgba(255,90,110,.14)}
.mapbar .mcl{font-size:.5rem;line-height:1.2}
.mapbar .mcv{font-size:.74rem}
/* Connection, two columns wide:
   the device's own network on the left, where sites see it on the right, the
   exit node between, and under them the grades and leaks in a strip like the
   checks'. dense lets a narrower tile fill the gap it leaves on a wide screen. */
.igrid{grid-auto-flow:row dense}
.inst.wide{grid-column:span 2}
.route{display:grid;grid-template-columns:minmax(0,max-content) 1fr minmax(0,max-content);align-items:center;gap:.3rem;margin:.4rem 0 .45rem}
.rside{display:block;min-width:0}
.rside.r{text-align:right}
.rname{display:block;font:400 .92rem/1.15 Michroma,ui-monospace,monospace;letter-spacing:.02em;color:#e6ebff;
white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rsub{display:block;margin-top:.08rem;font-size:.68rem;line-height:1.25;color:var(--faint);
white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rsub i{font-style:normal;font-size:.54rem;letter-spacing:.1em;text-transform:uppercase;color:var(--dim)}
.rsub.soon{color:var(--warn)}
/* This device's pings from the box going through the relay (UDP not getting
   through where it is): news, so its side says RELAYED in amber where ON
   was. Direct is the normal case and says nothing on the tile. */
.rsub i.rly{color:var(--warn)}
/* The exit node is named in the title row (between the networks it was
   squeezed on a phone); between them, an arrow. */
.cexit{margin:0 .55rem 0 auto;min-width:0;color:#9fb4ff;letter-spacing:.12em;
white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cexit:empty{display:none}
/* Through the server's relay (viaRelay): teal like the map's route, the good
   path, never amber. */
.cexit .cvia{font-weight:inherit;color:#8fe6d8}
.rmid{display:block;min-width:0}
.rmid i{position:relative;display:block;height:1px;margin:0 .45rem;background:linear-gradient(90deg,rgba(159,180,255,.12),#9fb4ff)}
.rmid i::after{content:"";position:absolute;right:0;top:-3px;width:6px;height:6px;
border-top:1px solid #9fb4ff;border-right:1px solid #9fb4ff;transform:rotate(45deg)}
.cgr{margin-top:auto}
.cgr .mchk{grid-template-columns:repeat(4,minmax(0,1fr))}
.cgr .mc{padding:.26rem .55rem}
.cgr .mc:last-child{border-right:0}
.cgr .mcv{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--faint)}
/* A grade glows in its own color, as in the Network test sheet (.nline .q).
   The padding, taken back by the margin, gives the glow room inside the
   overflow that the ellipsis needs; the cell is the same size. */
.cgr .mcv.q{color:var(--q);text-shadow:0 0 10px color-mix(in srgb,var(--q) 55%,transparent);
padding:.6em .6em;margin:-.6em -.6em}
/* A cell being measured, or about to be, shows the Network test's bar in
   place of its dash: the glint keeps moving, so it
   reads as working rather than as nothing to show. */
.cgr .mcv.wait{display:flex;align-items:center;height:1.2em}
.cgr .mcv.wait .ntbar{flex:1;max-width:3.2rem;height:3px;background:rgba(159,180,255,.16)}
.cgr .mcv.wait .ntbar i{width:45%;background:linear-gradient(90deg,transparent,#9fb4ff 35%,#c9a8ff 55%,#8fe6d8 75%,transparent);
animation-name:cglint}
@keyframes cglint{from{transform:translateX(-80%)}to{transform:translateX(200%)}}
/* Check now: an icon, which spins while the check is out. */
.chk{display:grid;place-items:center;flex:none;width:44px;min-height:44px;padding:0;border-radius:10px;cursor:pointer;
border:1.5px solid transparent;color:#e3e9ff;
background:linear-gradient(#0b1020,#0b1020) padding-box,linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
box-shadow:0 0 14px rgba(159,180,255,.3);transition:box-shadow .18s,transform .12s}
.chk svg{width:19px;height:19px;display:block}
@media(hover:hover){.chk:hover{box-shadow:0 0 22px rgba(159,180,255,.5)}}
.chk:active{transform:scale(.95)}
.chk:disabled{cursor:progress}
.chk:disabled svg{animation:iconspin .9s linear infinite}
.mapbar .chk{width:46px;min-height:0;border:0;border-radius:0;background:none;box-shadow:none;color:#c9d4ff}
.mapbar .chk svg{filter:drop-shadow(0 0 6px rgba(159,180,255,.55))}
@media(hover:hover){.mapbar .chk:hover{background:rgba(159,180,255,.08);color:#fff}}
/* Only when something is down: what, and for how long. */
.mapalert{display:none;padding:.4rem .6rem;border-radius:10px;border:1px solid rgba(255,122,138,.4);background:rgba(40,12,20,.88)}
body[data-s="core"] .mapalert,body[data-s="admin"] .mapalert{display:block}
body[data-s="admin"] .mapalert{border-color:rgba(251,191,36,.4);background:rgba(45,34,8,.88)}
.mapalert .state{font-size:.74rem;line-height:1.3;text-wrap:initial}
.mapalert .state .d{width:8px;height:8px;margin-right:.45rem}
.mapalert .substate{margin-top:.1rem;font-size:.6rem}
/* No network: the service worker's copy of the page, or a refresh that keeps
   failing. Calm rather than red: it is this phone's network, not the server. */
.mapoff{display:flex;align-items:center;gap:.45rem;padding:.38rem .6rem;border-radius:10px;
border:1px solid rgba(159,180,255,.3);background:rgba(8,12,30,.88);font-size:.62rem;letter-spacing:.04em;color:var(--dim)}
.mapoff b{font-weight:600;color:var(--ink)}
/* A tapped device's card (mapCard), hung beside it, edged like the menu. */
.mapcall{position:absolute;z-index:4;width:min(15rem,calc(100% - 16px));display:grid;gap:.3rem;padding:.6rem .75rem .65rem;border-radius:14px;
border:1px solid transparent;background:linear-gradient(rgba(8,11,24,.97),rgba(8,11,24,.97)) padding-box,
linear-gradient(135deg,rgba(159,180,255,.75),rgba(201,168,255,.5) 50%,rgba(143,230,216,.7)) border-box;
box-shadow:0 14px 40px rgba(0,0,0,.6),0 0 18px rgba(159,180,255,.22)}
/* Its notch points at the device: on top, or underneath when it hangs above. */
.mapcall::before{content:"";position:absolute;left:var(--nx,50%);top:-6px;width:10px;height:10px;transform:translateX(-50%) rotate(45deg);
background:rgb(8,11,24);border:1px solid rgba(159,180,255,.7);border-right:0;border-bottom:0;border-radius:2px 0 0 0}
.mapcall.up::before{top:auto;bottom:-6px;border:1px solid rgba(159,180,255,.6);border-left:0;border-top:0;border-radius:0 0 2px 0}
.mapcall.nonotch::before{display:none}
.mch{display:flex;align-items:center;gap:.2rem;font:600 .8rem/1.25 "Chakra Petch",sans-serif}
.mch>b,.mcopen>b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mch>.d{margin-right:.25rem}
.mcopen{flex:1;min-width:0;display:flex;align-items:center;gap:.45rem;margin:-.4rem 0;padding:.4rem 0;border:0;background:none;color:var(--ink);font:inherit;text-align:left}
.mcchev{flex:none;font-style:normal;font-size:.95rem;line-height:.6;color:var(--faint)}
.mcback{flex:none;margin:-.5rem 0 -.5rem -.3rem;padding:.5rem .35rem;border:0;background:none;color:var(--dim);font:600 .95rem/.6 "Chakra Petch",sans-serif}
.mch .d.off,.mcgl .d.off{background:#404a68;box-shadow:none}
.mcms{flex:none;font:600 .74rem/1 "Chakra Petch",sans-serif;color:var(--ok);font-variant-numeric:tabular-nums}
.mcms.rl{color:#fdba74}
.mcms.n{color:var(--ink)}
.mcms i{margin-left:.15rem;font-style:normal;font-size:.56rem;color:var(--faint);letter-spacing:.06em}
.mcb{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem;margin-top:-.1rem}
.mcst{margin-right:.15rem;font-size:.62rem;color:var(--dim)}
.mcst.soon{color:var(--warn)}
/* Label and value, a line each; the labels small and gray like the tiles'. */
.mckv{display:grid;grid-template-columns:auto 1fr;gap:.2rem .65rem;margin:.1rem 0 0;padding-top:.35rem;border-top:1px solid var(--line);
font-size:.64rem;line-height:1.35}
.mckv dt{padding-top:.08rem;font:600 .5rem/1.5 "Chakra Petch",sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--faint);white-space:nowrap}
.mckv dd{margin:0;min-width:0;color:#c8d2ee;overflow-wrap:anywhere}
.mckv b{font-weight:600}
.mckv .soon,.mckv .rl{color:#fdba74}
.mckv .viarl{color:#8fe6d8}
.mcone{display:block;overflow:hidden;white-space:nowrap;font-size:calc(1em*var(--tf,1))}
/* One line, never wrapped: mapCallShow widens the
   card for them, then shrinks them by --tf if the map is still too narrow. */
.mctags{display:flex;flex-wrap:nowrap;overflow:hidden;white-space:nowrap}
.mctags .chip{flex:none;gap:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none;font-size:calc(.54rem*var(--tf,1));line-height:1.5;letter-spacing:.07em}
.mctags .chip+.chip::before{content:"\\00b7";margin:0 calc(.4rem*var(--tf,1)) 0 calc(.33rem*var(--tf,1));color:#3a4466}

/* A cluster's devices, each a line to tap. */
.mcgl{display:grid;margin-top:.15rem;border-top:1px solid var(--line)}
.mcgl button{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.5rem;min-height:2.1rem;padding:.3rem 0;
border:0;border-bottom:1px solid var(--line);background:none;color:var(--ink);text-align:left;font:600 .66rem/1.2 "Chakra Petch",sans-serif}
.mcgl button:last-child{border-bottom:0}
.mcgl button b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.mcgl .dwx{margin-left:.2rem}
.mcgl button span:last-child{font-weight:500;font-size:.6rem;color:var(--dim);font-variant-numeric:tabular-nums}
.mcgl button span.rl{color:#fdba74}
/* What a Check now found, for a few seconds, above the dots. */
.maptoast{position:absolute;z-index:3;left:50%;bottom:2.3rem;transform:translateX(-50%);max-width:calc(100% - 1.5rem);
min-height:0;padding:.35rem .75rem;border-radius:999px;border:1px solid var(--line);background:rgba(5,8,16,.9);
font-size:.58rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
.maptoast:empty{display:none}
/* In the color of what it found (the tone /check returns): a failing check
   is not news in green. */
.maptoast[data-tone="ok"]{text-shadow:0 0 10px rgba(74,222,128,.55)}
.maptoast[data-tone="core"]{color:var(--bad);text-shadow:0 0 10px rgba(255,122,138,.5)}
.maptoast[data-tone="admin"]{color:var(--warn);text-shadow:0 0 10px rgba(251,191,36,.45)}
.msweep{position:absolute;z-index:0;border-radius:50%;pointer-events:none;
background:conic-gradient(from 0deg,rgba(143,230,216,0) 0deg,rgba(143,230,216,0) 290deg,rgba(143,230,216,.26) 358deg,rgba(143,230,216,.5) 360deg);
animation:mspin 4.5s linear infinite}
body[data-map="h"] .mapcard .msweep{opacity:.55}
@keyframes mspin{to{transform:rotate(360deg)}}
/* The styles' dots, on the map's foot, so the map keeps that row too. */
.mdots{position:absolute;z-index:3;left:50%;bottom:.35rem;transform:translateX(-50%);display:flex;align-items:center;
padding:0 .55rem 0 .2rem;border-radius:999px;background:rgba(5,8,16,.7)}
.mdots button{display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;background:none;cursor:pointer}
.mdots button::before{content:"";width:7px;height:7px;border-radius:4px;background:#3a4670;transition:width .2s,background .2s}
.mdots button[aria-selected="true"]::before{width:18px;background:#c9a8ff;box-shadow:0 0 8px rgba(201,168,255,.7)}
.mdots span{min-width:4.2rem;margin-left:.3rem;font:600 .54rem/1 "Chakra Petch",sans-serif;letter-spacing:.2em;
text-transform:uppercase;color:var(--dim)}
/* Inside the map. Scoped to #map, so no name here reaches the page. */
#map .pd{fill:rgba(143,164,230,.36)}
#map .pd2{fill:rgba(143,164,230,.44)}
#map .coast{fill:none;stroke:rgba(159,180,255,.3);stroke-width:.8}
/* Night, over the land and under everything on it (nightLayer). */
#map .night{fill:rgba(3,5,18,.64);filter:url(#nblur);pointer-events:none}
#map .lnk{fill:none;stroke:rgba(159,180,255,.28);stroke-width:1.2}
#map .flow{fill:none;stroke:#8fe6d8;stroke-width:1.8;stroke-dasharray:2 10;stroke-linecap:round;animation:mflow 1.4s linear infinite}
/* Latency (latLink): a pill on each line, and a still amber dash where the
   devices go through the relay. */
#map .lnk.relay{stroke:#fdba74;stroke-width:1.4;stroke-dasharray:4 4;opacity:.85}
#map .lat rect{fill:rgba(5,8,16,.88);stroke:rgba(143,230,216,.45);stroke-width:1}
#map .lat text{font-size:9px;font-weight:600;fill:#8fe6d8;letter-spacing:.04em}
#map .lat.relay rect{stroke:rgba(253,186,116,.55)}
#map .lat.relay text{fill:#fdba74}
#map .nlr{fill:#fdba74}
/* The mothership wears the box's state: amber while the admin panel is down,
   red while the server is (body data-s, which Check now moves too). */
body[data-s="admin"] #map .ring{stroke:rgba(251,191,36,.85)}
body[data-s="admin"] #map .ping2{stroke:#fbbf24}
body[data-s="admin"] #map .ms{fill:#ffe7a8;filter:drop-shadow(0 0 6px #fbbf24) drop-shadow(0 0 16px #fbbf24)}
body[data-s="core"] #map .ring{stroke:rgba(255,122,138,.9)}
body[data-s="core"] #map .ping2{stroke:#ff7a8a}
body[data-s="core"] #map .ms{fill:#ffc2ca;filter:drop-shadow(0 0 6px #ff5a70) drop-shadow(0 0 18px #ff5a70)}
body[data-s="core"] #map .ml{fill:#ffc2ca}
#map .exitr{fill:none;stroke:#8fe6d8;stroke-width:1.5;stroke-dasharray:3 3;animation:mflow 1.4s linear infinite}
@keyframes mflow{to{stroke-dashoffset:-12}}
#map .nd{fill:#4ade80;filter:drop-shadow(0 0 4px #4ade80)}
#map .ndo{fill:#0b1022;stroke:#5b6688;stroke-width:1.3}
#map .ndw{fill:#fbbf24;filter:drop-shadow(0 0 4px #fbbf24)}
#map .me{fill:#fff;filter:drop-shadow(0 0 5px #fff)}
#map .meo{fill:#0b1022;stroke:#fff;stroke-width:1.4}
#map .ms{fill:#fff;filter:drop-shadow(0 0 6px #c9a8ff) drop-shadow(0 0 14px #9fb4ff)}
#map .ring{fill:none;stroke:rgba(201,168,255,.55);stroke-width:1}
#map .ping,#map .ping2{fill:none;stroke-width:1.2;transform-box:fill-box;transform-origin:center;animation:mping 2.4s ease-out infinite}
#map .ping{stroke:#fff}
#map .ping2{stroke:#c9a8ff;animation-duration:3s}
@keyframes mping{0%{transform:scale(.5);opacity:.95}100%{transform:scale(2.6);opacity:0}}
#map text{font-family:"Chakra Petch",sans-serif}
#map .nl{font-size:10.5px;font-weight:500;fill:#aab6d8;letter-spacing:.03em}
#map .nls{font-size:9.5px;font-weight:500;fill:#aab6d8}
#map .nlf{font-size:9.5px;font-weight:500;fill:#5b6688}
#map .nl,#map .nls,#map .nlf,#map .ml,#map .mlf,#map .cap,#map .tick{paint-order:stroke;stroke:rgba(5,8,16,.85);stroke-width:3px;stroke-linejoin:round}
#map .nly{fill:#fff}
#map .nlw{fill:#fbbf24}
#map .ml{font:8.5px Michroma,monospace;fill:#e3e8f7;letter-spacing:.14em}
#map .mlf{font:7.5px Michroma,monospace;fill:#7f8bad;letter-spacing:.14em}
#map .cap{font-size:9px;font-weight:600;fill:#7f8bad;letter-spacing:.22em}
#map .tick{font-size:9px;font-weight:600;fill:#5b6688;letter-spacing:.1em}
#map .mid{text-anchor:middle}
#map .end{text-anchor:end}
#map .lensbg{fill:rgba(5,8,16,.92);stroke:rgba(159,180,255,.5);stroke-width:1.2}
#map .conn{fill:none;stroke:rgba(159,180,255,.45);stroke-width:1;stroke-dasharray:2 3}
#map .cring{fill:none;stroke:rgba(159,180,255,.6);stroke-width:1}
#map .atag{fill:#0b1022;stroke:#4ade80;stroke-width:1.3;filter:drop-shadow(0 0 2px rgba(74,222,128,.7))}
#map .atag.w{stroke:#fbbf24;filter:drop-shadow(0 0 2px rgba(251,191,36,.7))}
#map .atag.o{stroke:#5b6688;filter:none}
#map .atagn{font:8.5px Michroma,monospace;fill:#e8ecf8;text-anchor:middle}
#map path.ndo{stroke-linejoin:round}
#map .scope{fill:none;stroke:rgba(143,230,216,.24);stroke-width:1}
#map .scoped{fill:none;stroke:rgba(143,230,216,.16);stroke-width:1;stroke-dasharray:2 4}
#map .bgs{fill:#fff}
#map .cl{fill:none;stroke:rgba(227,232,247,.22);stroke-width:1}
#map .none{font-size:11px;fill:#7f8bad}
/* headscale out of reach: the box's last report (LASTKNOWN), every device
   dim and still, and one note saying when. The mothership keeps its glow,
   red while the server is down. */
#map.lastk :is(.nd,.ndo,.ndw,.me,.meo,.cring,.atag,.atagn,.lnk,.exitr,.nl,.nls,.nlf){opacity:.38}
#map.lastk :is(.flow,.ping){display:none}
#map .lastn{font-size:9px;font-weight:600;fill:#aab6d8;letter-spacing:.2em;paint-order:stroke;stroke:rgba(5,8,16,.85);stroke-width:3px;stroke-linejoin:round}

/* On a phone the map takes whatever height the screen has left, so the
   cockpit ends at the bottom of the screen rather than over a dead band. The
   body is a grid and main its one flexible row: that gives main a definite
   height, which Safari needs before a flex child will grow into it (a flex
   column with only min-height grew in Chrome and not on the iPhone).
   The first two rows of tiles are one size; Alerts and Upkeep
   run slim beneath them. At a text size too large to fit, the page scrolls. */
@media(max-width:639px){
  body{display:grid;grid-template-rows:auto minmax(0,1fr);padding-bottom:calc(.8rem + var(--sabot))}
  main{display:flex;flex-direction:column;gap:.55rem;min-height:0;width:100%;padding:.7rem .5rem 0}
  .mapcard{flex:1 1 auto;height:auto}
  .igrid{flex:none;grid-template-rows:1fr 1fr auto}
  .inst{min-height:0;padding:.6rem .68rem .55rem}
  .inst.slim{padding:.5rem .68rem}
  .iv{margin-top:.25rem}
  .iv.w{line-height:1.3}
  .idots,.istrip{margin-top:.35rem}
  .is{padding-top:.15rem;line-height:1.3}
  header{padding:calc(.45rem + var(--satop)) .5rem .45rem}
}

/* ------------------------------------------------------------------ sheets */
body.sheeted{overflow:hidden}
.scrim{position:fixed;inset:0;z-index:30;background:rgba(2,4,10,.6);opacity:0;transition:opacity .28s}
.scrim.on{opacity:1}
.sheet{position:fixed;left:0;right:0;bottom:0;z-index:31;display:flex;flex-direction:column;
max-height:calc(90vh - var(--satop));max-height:calc(90dvh - var(--satop));
/* Up to just under the status bar, from the measured screen height (--apph):
   a finished speed test, warning and all, then shows without scrolling. */
max-height:calc(var(--apph,100dvh) - var(--satop) - 1.6rem);
border-radius:22px 22px 0 0;border:1px solid transparent;border-bottom:0;
/* The top edge is the menu's lit hairline; down the sides it fades into the
   plain border it was (#262e47 is that border over the sheet, made solid so
   the light under it stays covered). */
background:linear-gradient(#090d1a,#090d1a) padding-box,
linear-gradient(180deg,transparent 1.2rem,#262e47 4.5rem) border-box,
linear-gradient(90deg,rgba(159,180,255,.75),rgba(201,168,255,.5) 50%,rgba(143,230,216,.7)) border-box;
box-shadow:0 -20px 60px rgba(0,0,0,.6),0 -1px 16px rgba(159,180,255,.14);transform:translateY(104%);
transition:transform .34s cubic-bezier(.3,.8,.3,1)}
.sheet.on{transform:none}
@media(min-width:720px){.sheet{left:50%;right:auto;width:680px;margin-left:-340px}}
.shtop{flex:none;touch-action:none;cursor:grab}
.grab{width:38px;height:4px;margin:.55rem auto 0;border-radius:2px;
background:linear-gradient(90deg,rgba(159,180,255,.5),rgba(201,168,255,.5));box-shadow:0 0 8px rgba(159,180,255,.22)}
.shh{display:flex;align-items:center;gap:.6rem;padding:.45rem .95rem .6rem;border-bottom:1px solid var(--line)}
.shh h2{margin-right:auto}
.shh h2:has(+.shm){margin-right:0}
.shh .shm{margin-right:auto;font-size:.72rem;letter-spacing:.06em;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* A sheet's close: a soft round button with a drawn X, not the text glyph in
   a bordered box, which looked out of place. The hit area reaches past it. */
.icon.shx{position:relative;width:32px;height:32px;border:0;border-radius:50%;background:rgba(159,180,255,.1);color:var(--dim);box-shadow:none}
.icon.shx::after{content:"";position:absolute;inset:-6px}
.icon.shx svg{width:12px;height:12px;display:block}
@media(hover:hover){.icon.shx:hover{background:rgba(159,180,255,.2);color:var(--ink)}}
.shb{overflow-y:auto;overscroll-behavior:contain;padding:.65rem .95rem calc(1.6rem + var(--sabot))}
.shb>.shead:first-child{margin-top:.1rem}
.how{list-style:none;display:grid;gap:.7rem}
.how li{font-size:.8rem;line-height:1.6;color:#c2cdec}
.how li b{color:var(--ink);font-weight:600}
.how li.you{font-size:.7rem;color:var(--faint)}

/* Your connection: one big button, the thing this sheet is for. */
.netsec{text-align:center}
.nethead{font:600 .64rem/1 "Chakra Petch",sans-serif;letter-spacing:.24em;text-transform:uppercase;color:var(--faint);margin-top:.4rem}
.netbig{margin-top:.5rem;font:400 clamp(1.1rem,6vw,1.5rem)/1.2 Michroma,ui-monospace,monospace;letter-spacing:.06em;
background:linear-gradient(180deg,#fff 12%,#93a9e2 92%);-webkit-background-clip:text;background-clip:text;color:transparent}
.netsub{margin-top:.3rem;font-size:.76rem;color:var(--dim);letter-spacing:.04em;white-space:pre-line}
.netsub .viarl{color:#8fe6d8}
.connlink{color:var(--faint)}
.connlink b{color:var(--warn);font-weight:600}
.connlink:empty{display:none}
.connlink span{display:block;margin-top:.3rem}
/* No last word alone on a line, where the browser can (Safari 26). */
.connlink span,.connwhy,.lksay{text-wrap:pretty}
/* Off the tailnet, what this network lets through: one line (offCheck). */
.connwhy{margin-top:.45rem;font-size:.74rem;line-height:1.5;color:var(--dim)}
.connwhy.bad{color:var(--warn)}
.connwhy:empty{display:none}
.testring{display:grid;place-items:center;width:8.6rem;height:8.6rem;margin:1.2rem auto .9rem;padding:1rem;border-radius:50%;
border:1.5px solid transparent;color:#e3e9ff;font:600 .72rem/1.4 "Chakra Petch",sans-serif;letter-spacing:.2em;text-transform:uppercase;
background:radial-gradient(circle at 50% 38%,#151d3a,#0b1020 70%) padding-box,
conic-gradient(from 20deg,#9fb4ff,#c9a8ff,#8fe6d8,#9fb4ff) border-box;
text-shadow:0 0 10px rgba(159,180,255,.55);box-shadow:0 0 30px rgba(159,180,255,.25),inset 0 0 26px rgba(159,180,255,.12)}
@media(hover:hover){.testring:hover{box-shadow:0 0 44px rgba(159,180,255,.45),inset 0 0 30px rgba(159,180,255,.2)}}
.testring:active{transform:scale(.97)}
.testring:disabled{cursor:progress;animation:ring 1.2s ease-in-out infinite}
@keyframes ring{50%{box-shadow:0 0 56px rgba(201,168,255,.55),inset 0 0 34px rgba(159,180,255,.28)}}
/* While a test runs, a light sweeps round the ring. It is the ring's own
   ::before, masked to the rim, so it rides the gradient border and the label
   inside never turns. Reduced motion stops it; the words below still say
   what is happening. */
.testring{position:relative;isolation:isolate}
.testring::before{content:"";position:absolute;inset:-1.5px;z-index:-1;border-radius:50%;opacity:0;
background:conic-gradient(from 0deg,transparent 0 60%,rgba(159,180,255,.9) 78%,#fff 88%,rgba(143,230,216,.95) 94%,transparent);
-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3.5px),#000 calc(100% - 3px));
mask:radial-gradient(farthest-side,transparent calc(100% - 3.5px),#000 calc(100% - 3px));
filter:drop-shadow(0 0 6px rgba(159,180,255,.9));transition:opacity .3s}
.testring:disabled::before{opacity:1;animation:sweep 1.1s linear infinite}
@keyframes sweep{to{transform:rotate(360deg)}}
.netsec .nettest{text-align:left}
/* Once a test has started, the sheet makes room for its result: the network
   in a line or two on the left, the ring smaller beside it (its light still
   sweeping round while a test runs: it was missed as a pill), and no
   footnote, so every figure fits without scrolling to see the results. */
.netsec.ran{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:.8rem;align-items:center;text-align:left}
.netsec.ran .nethead{grid-column:1;margin:0}
.netsec.ran .netbig{grid-column:1;margin-top:.25rem;font-size:1.05rem}
.netsec.ran .netsub{grid-column:1;margin-top:.15rem;font-size:.66rem}
.netsec.ran .connwhy{grid-column:1;margin-top:.2rem;font-size:.66rem}
.netsec.ran .testring{grid-column:2;grid-row:1/5;width:5rem;height:5rem;margin:0;padding:.55rem;
font-size:.54rem;letter-spacing:.14em;line-height:1.35}
.netsec.ran .nettest{grid-column:1/-1;margin-top:.75rem}
.netsec.ran .foot{display:none}
/* The result card in the sheet, which has the width to spend on it. The
   verdict heads it; the speeds run large, side by side; then the call figures
   and the grades as small tiles, one row each, like the checks up top. All
   CSS over the markup the test already writes, so the order stays the one
   it has: speeds, what they come to, latency, what the line will
   carry. The tiles share a row evenly however many figures were measured. */
.netsec .nettest:not(.wait){display:grid;gap:.85rem;padding:.9rem .85rem}
.netsec .nverdict{flex-direction:row;justify-content:flex-start;gap:.7rem;font-size:1.15rem}
.netsec .face{width:44px;height:44px}
.netsec .ndetail{display:grid;gap:.7rem}
.netsec .ndetail>span+span{margin-top:0}
.netsec .nrow{display:grid;grid-template-columns:1fr 1fr;gap:.6rem}
.netsec .nbig b{font-size:clamp(1.7rem,9vw,2.3rem);line-height:1.1}
.netsec .nstat small{margin-bottom:.15rem}
.netsec .ndetail>.neta{margin-top:-.35rem;font-size:.74rem}
.netsec .nline{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:.4rem;align-items:stretch}
.netsec .ndetail>.nline+.nline{margin-top:0}
.netsec .nline>span{display:flex;flex-direction:column;gap:.2rem;min-width:0;white-space:normal;
padding:.45rem .5rem .5rem;border-radius:10px;border:1px solid var(--line);background:rgba(5,8,16,.5)}
.netsec .nline small{margin:0;letter-spacing:.12em}
.netsec .nline b{font-size:1.05rem;line-height:1.15;white-space:nowrap}
.netsec .nline .q{font-size:.8rem;line-height:1.25;white-space:normal}
.netsec .nvia,.netsec .nnote{margin-top:0;font-size:.72rem}
/* Under it, the stage by name over a bar: it fills stage by stage and a glint
   keeps moving across it, so a slow line never looks stalled. */
.nettest.wait{display:grid;gap:.5rem}
.ntbar{position:relative;display:block;height:4px;border-radius:2px;background:rgba(120,140,200,.14);overflow:hidden}
.ntbar b{position:absolute;top:0;bottom:0;left:0;width:var(--p,0%);border-radius:2px;
background:linear-gradient(90deg,#9fb4ff,#c9a8ff,#8fe6d8);box-shadow:0 0 10px rgba(159,180,255,.7);transition:width .7s ease}
.ntbar i{position:absolute;top:0;bottom:0;left:0;width:30%;
background:linear-gradient(90deg,transparent,rgba(255,255,255,.6),transparent);animation:glint 1.1s ease-in-out infinite}
@keyframes glint{from{transform:translateX(-100%)}to{transform:translateX(340%)}}

/* What sites see (LEAK_JS): one line under the network, a pill and a word,
   that opens the rows beneath it (the sheet ran a little long with them
   always out). A leak's sentence shows without the tap. */
.lksum{display:inline-flex;align-items:center;gap:.55rem;margin-top:.55rem;padding:.2rem 0;background:none;border:0;cursor:pointer;
font:600 .68rem/1 "Chakra Petch",sans-serif;letter-spacing:.06em;color:var(--dim)}
.lksum i{display:inline-block;font-style:normal;color:var(--faint);transition:transform .15s}
.lksum[aria-expanded="true"] i{transform:rotate(90deg)}
.lkv{font:600 .58rem/1 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap;
padding:.3rem .55rem;border-radius:999px;border:1px solid var(--line);color:var(--dim)}
.lkv.ok{color:var(--ok);border-color:rgba(74,222,128,.35);text-shadow:0 0 8px rgba(74,222,128,.45)}
.lkv.warn{color:var(--warn);border-color:rgba(251,191,36,.42);text-shadow:0 0 8px rgba(251,191,36,.45)}
.lksay{margin-top:.4rem;font-size:.74rem;line-height:1.5;color:var(--warn)}
.lksay:empty{display:none}
.leak{margin-top:.6rem;padding:.2rem .85rem .6rem;border-radius:11px;border:1px solid var(--line);background:rgba(5,8,16,.5);text-align:left}
.lkr{display:grid;grid-template-columns:4.1rem minmax(0,1fr);gap:.6rem;padding:.5rem 0;border-bottom:1px solid var(--line)}
.lkr dt{font:600 .58rem/1.7 "Chakra Petch",sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.lkr dd{margin:0;min-width:0}
.lkr b{display:block;font-size:.76rem;font-weight:600;line-height:1.4;color:var(--ink);font-variant-numeric:tabular-nums;
white-space:pre-line;overflow-wrap:anywhere}
.lkr span{display:block;margin-top:.1rem;font-size:.68rem;line-height:1.4;color:var(--dim);white-space:pre-line}
.lkr.bad dt,.lkr.bad b{color:var(--warn)}
.lkr.dim b{color:var(--dim);font-weight:400}
.leak .foot{margin-top:.45rem}
.leak.busy .lkrows{opacity:.45}
/* After a test, the network and this line sit left of the small ring; the
   rows and a leak's sentence take the full width under them. */
.netsec.ran .lksum{grid-column:1;margin-top:.35rem;justify-self:start}
.netsec.ran .lksay,.netsec.ran .leak{grid-column:1/-1}

/* ------------------------------------------------------------------- menu */
/* A plain dropdown hung from the ⋯ button: menuShow places it right under
   the button, its right edge on the button's, a standard menu (one off to
   the side looked detached). The app's look stays in the edge, the type
   and the neon icons; nothing on it moves. */
.menu{position:fixed;top:calc(3.55rem + var(--satop));right:clamp(.85rem,4vw,1.4rem);z-index:20;min-width:13.5rem;
padding:.35rem;border-radius:14px;border:1px solid transparent;
background:linear-gradient(rgba(8,11,24,.96),rgba(8,11,24,.96)) padding-box,
linear-gradient(135deg,rgba(159,180,255,.75),rgba(201,168,255,.5) 50%,rgba(143,230,216,.7)) border-box;
box-shadow:0 14px 40px rgba(0,0,0,.6),0 0 18px rgba(159,180,255,.22);
backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);
transform-origin:top right;animation:menuin .14s ease-out}
@keyframes menuin{from{opacity:0;transform:translateY(-4px)}}
.menu .mitem{display:flex;align-items:center;gap:.75rem;width:100%;min-height:46px;padding:.35rem .7rem .35rem .4rem;
border:1px solid transparent;border-radius:10px;background:none;color:#e3e9ff;text-decoration:none;text-align:left;
font:600 .7rem/1 "Chakra Petch",sans-serif;letter-spacing:.16em;text-transform:uppercase;
text-shadow:0 0 10px rgba(159,180,255,.5);transition:box-shadow .15s,text-shadow .15s}
.menu .mitem:active,.menu .mitem:focus-visible{color:#fff;outline:none;
background:linear-gradient(rgba(14,19,38,.92),rgba(14,19,38,.92)) padding-box,linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
text-shadow:0 0 14px rgba(201,168,255,.85);box-shadow:0 0 16px rgba(159,180,255,.28)}
@media(hover:hover){.menu .mitem:hover{color:#fff;
background:linear-gradient(rgba(14,19,38,.92),rgba(14,19,38,.92)) padding-box,linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
text-shadow:0 0 14px rgba(201,168,255,.85);box-shadow:0 0 16px rgba(159,180,255,.28)}}
.menu .mitem .arw{filter:drop-shadow(0 0 4px rgba(159,180,255,.8))}
/* The ⋯ lights up in the same gradient while its menu is open. */
#menubtn.on{color:#fff;border-color:transparent;text-shadow:0 0 10px rgba(201,168,255,.9);
background:linear-gradient(#0b1020,#0b1020) padding-box,linear-gradient(120deg,#9fb4ff,#c9a8ff 52%,#8fe6d8) border-box;
box-shadow:0 0 18px rgba(159,180,255,.45)}
/* Each item's icon is a neon sign on a dark chip ringed in the same color
   (NEON_ICONS). --c is the color. They are simply lit, with no flicker-on. */
.menu .mi{flex:none;display:grid;place-items:center;width:2.1rem;height:2.1rem;border-radius:10px;
background:radial-gradient(circle at 50% 40%,color-mix(in srgb,var(--c) 16%,#070a14),#060811 72%);
border:1.5px solid color-mix(in srgb,var(--c) 70%,transparent);
box-shadow:0 0 12px color-mix(in srgb,var(--c) 45%,transparent),inset 0 0 12px color-mix(in srgb,var(--c) 22%,transparent);
transition:box-shadow .15s ease}
.menu .mi svg{width:1.45rem;height:1.45rem;overflow:visible}
.menu .mi .ng{stroke:var(--c);stroke-width:3;opacity:.9;filter:drop-shadow(0 0 3px var(--c)) drop-shadow(0 0 9px var(--c))}
.menu .mi .nc{stroke:color-mix(in srgb,var(--c) 25%,#fff);stroke-width:1.3}
.menu .mitem:active .mi{box-shadow:0 0 20px color-mix(in srgb,var(--c) 70%,transparent),inset 0 0 14px color-mix(in srgb,var(--c) 30%,transparent)}
@media(hover:hover){.menu .mitem:hover .mi{box-shadow:0 0 20px color-mix(in srgb,var(--c) 70%,transparent),inset 0 0 14px color-mix(in srgb,var(--c) 30%,transparent)}}
/* Refresh spins its own icon while the page reloads. */
.menu .mi.spin svg{animation:iconspin .9s linear infinite}
.menu .m1{--c:#c07bff}
.menu .m2{--c:#3df0c8}
.menu .m3{--c:#ffc247}
.menu .m4{--c:#ff5f7e}
.menu hr{border:0;height:1px;margin:.3rem .6rem;background:linear-gradient(90deg,transparent,rgba(159,180,255,.7),rgba(201,168,255,.7),transparent);
box-shadow:0 0 8px rgba(159,180,255,.55)}

/* A refresh (freshPage) fades the new page in over the old in a fifth of a
   second, rather than cutting to it. Browsers never run this for a reload,
   only for a navigation, and skip it if the page takes over 4 s. */
@view-transition{navigation:auto}
::view-transition-group(root),::view-transition-old(root),::view-transition-new(root){animation-duration:.2s}

@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important}}
/* The rule above never matches the transition's own pseudo-elements. */
@media(prefers-reduced-motion:reduce){@view-transition{navigation:none}}`;

// JSON destined for inside a <script>. Everything embedded is already validated
// server side, but one stray "</script>" in any string would close the block
// early, so the single character that can do that never survives.
const jsonIn = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

const LOGO = `<img class="logo" id="logo" src="/logo.png" alt="">`;
// The Pingaling glyph, white, lit by a still glow.
const LOGO_PUB = `<img class="logo" id="logo" src="/logo.svg" alt="" style="animation:none;mix-blend-mode:normal;filter:drop-shadow(0 0 12px rgba(143,230,216,.55))">`;

// The row's chevron, as in Devices. The whole row opens; this is the hint, and
// once open, the way to close it.
const CHEV_SVG = `<svg viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const chevBtn = (name) => `<button class="achev" type="button" aria-expanded="false" aria-label="Edit ${esc(name)}">${CHEV_SVG}</button>`;
const TEST_BTN = `<button class="test" type="button"><span class="ti-send">Send test</span><span class="ti-ok">Sent ✓</span></button>`;

const ARROW = `<svg class="arw" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 8.5 3.5M4.5 3.5h4v4"/></svg>`;

/* ----------------------------------------------------------------- login */

// `link`: a public watcher's sign-in, with its pairing link.
export function loginPage({ error = "", warn = "", link = false } = {}) {
  const c = conf();
  const msg = error
    ? `<div class="msg on bad">${esc(error)}</div>`
    : warn
    ? `<div class="msg on warn">${esc(warn)}</div>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(c.appName)} · Access</title>
<link rel="icon" href="/logo.png">
${fontsHtml()}
<style>${LOGIN_CSS}</style></head><body>
${SKY}
<div class="card">
${classic() ? LOGO : LOGO_PUB}
<h1>${esc(markName(c))}</h1>
<p class="tag">Uptime · Devices · Alerts</p>
<form method="post" action="/login" autocomplete="off">
${link ? `<input type="password" name="link" placeholder="Paste your watcher link" aria-label="Your watcher link" required autofocus autocomplete="off" spellcheck="false">
<button type="submit">Sign In</button>` : `<input type="password" name="key" placeholder="KEY" required autofocus autocomplete="off" spellcheck="false">
<button type="submit">Log In</button>`}
</form>
${msg}
${c.backUrl ? `<a class="back" href="${esc(c.backUrl)}" title="back to ${esc(c.name.toLowerCase())}">🛰️</a>
` : ""}${classic() ? "" : `<p class="credit">${esc(ATTRIBUTION)}</p>
`}</div>
<script>${SKY_JS}</script></body></html>`;
}

/* ------------------------------------------------------------- dashboard */

// The shape shared by the tile sparklines and the 24-hour chart. One slot per
// sample or hour: null is no data and breaks the line; {v, fail} is a reading,
// where v is what the PASSING probes measured and fail says one did not pass.
//
// A failed probe's time is the 10 s timeout, not a response, so it is never
// plotted. A failing slot sits at what its passing probes measured or, when
// none passed, on a straight bridge between its neighbors, and is marked with
// a dot. Only the segments that touch it change color: one bad hour used to
// turn the whole day's line amber for 24 hours.
function lineParts(slots, x, y) {
  const at = slots.map((s) => (s && s.v != null ? s.v : null));
  // Unmeasured failures take their height from the nearest readings either
  // side within the same unbroken run.
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i] || at[i] != null) continue;
    let a = i - 1, b = i + 1;
    while (a >= 0 && slots[a] && at[a] == null) a--;
    while (b < slots.length && slots[b] && at[b] == null) b++;
    const va = a >= 0 && slots[a] ? at[a] : null;
    const vb = b < slots.length && slots[b] ? at[b] : null;
    at[i] = va != null && vb != null ? va + ((vb - va) * (i - a)) / (b - a) : va != null ? va : vb;
  }
  const pt = (i) => `${x(i).toFixed(1)},${(at[i] == null ? y(null) : y(at[i])).toFixed(1)}`;
  const lines = [];
  for (let i = 0; i + 1 < slots.length; i++) {
    if (!slots[i] || !slots[i + 1]) continue;
    const bad = !!(slots[i].fail || slots[i + 1].fail);
    const last = lines[lines.length - 1];
    // Runs of one color stay one polyline, so joins stay smooth.
    if (last && last.bad === bad && last.end === i) { last.pts.push(pt(i + 1)); last.end = i + 1; }
    else lines.push({ bad, end: i + 1, pts: [pt(i), pt(i + 1)] });
  }
  const dots = [];
  slots.forEach((s, i) => { if (s && s.fail) dots.push(pt(i).split(",")); });
  return { lines, dots };
}

// One line per check, 24 hourly averages of the probes that passed. Nulls are
// gaps, not zeroes: a missing hour breaks the line instead of drawing through it.
// Lit like a neon tube: a green fill fading down from the line,
// and under the line three faint strokes, each narrower and brighter, for a
// glow that falls off; the latest reading is a lit dot. Strokes, not a blur
// filter: the stretched viewBox would smear a blur sideways. gid keeps each
// chart's gradient apart in the page.
// failNow (the public Health's check lines, as the app's trend line): the lit
// end dot red while the check is failing this moment.
function trendChart(points, cls = "trend", gid = "tg", failNow = false) {
  const slots = points.map((p) => (p ? { v: p.avg, fail: p.fail > 0 } : null));
  if (slots.filter(Boolean).length < 2) return "";
  const vals = points.filter((p) => p && p.avg != null).map((p) => p.avg);
  const max = vals.length ? Math.max(...vals) : 1;
  const min = vals.length ? Math.min(...vals) : 0;
  const span = Math.max(max - min, 1);
  const { lines, dots } = lineParts(slots, (i) => (i / (points.length - 1)) * 100,
    (v) => (v == null ? 15 : 26 - ((v - min) / span) * 22));
  const col = (bad) => (bad ? "#fbbf24" : "#4ade80");
  const stroke = (c, w, more = "") => `stroke="${c}" stroke-width="${w}" vector-effect="non-scaling-stroke"${more}`;
  // The chart stretches to the panel's width, so a <circle> would draw as a
  // wide ellipse. A round-capped stub with a non-scaling stroke stays a dot.
  const dot = ([cx, cy], c, w, more = "") => `<path d="M${cx} ${cy}h.01" ${stroke(c, w, ` stroke-linecap="round"${more}`)}/>`;
  const last = lines[lines.length - 1];
  const end = last && last.pts[last.pts.length - 1].split(",");
  const lit = end && (failNow ? "#ff7a8a" : col(slots[last.end] && slots[last.end].fail));
  // The fill runs under each unbroken stretch, failures and all, in green:
  // the amber stays the line's and the dots'.
  const runs = [];
  for (const l of lines) {
    const r = runs[runs.length - 1];
    if (r && r.end === l.end - l.pts.length + 1) { r.pts.push(...l.pts.slice(1)); r.end = l.end; }
    else runs.push({ end: l.end, pts: [...l.pts] });
  }
  const xOf = (p) => p.split(",")[0];
  return `<svg class="${cls}" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="30"><stop offset="0" stop-color="#4ade80" stop-opacity=".22"/><stop offset="1" stop-color="#4ade80" stop-opacity="0"/></linearGradient></defs>
${runs.map((r) => `<polygon fill="url(#${gid})" points="${xOf(r.pts[0])},30 ${r.pts.join(" ")} ${xOf(r.pts[r.pts.length - 1])},30"/>`).join("")}
${[[9, ".05"], [6, ".08"], [3.4, ".14"]].map(([w, o]) => lines.map((l) => `<polyline fill="none" ${stroke(col(l.bad), w, ` stroke-opacity="${o}" stroke-linejoin="round" stroke-linecap="round"`)} points="${l.pts.join(" ")}"/>`).join("")).join("")}
${lines.map((l) => `<polyline fill="none" ${stroke(col(l.bad), 1.4, ` stroke-linejoin="round"`)} points="${l.pts.join(" ")}"/>`).join("")}
${dots.map((p) => dot(p, col(true), 5)).join("")}
${end ? dot(end, lit, 16, ` stroke-opacity=".08"`) + dot(end, lit, 11, ` stroke-opacity=".16"`) + dot(end, lit, 6) + dot(end, "#f2fff6", 2) : ""}
</svg>`;
}

// The typical time is the middle of the points' typical readings; failed and
// far-off probes are counted, never averaged in. A timeout is 10 s by
// construction, so it measured nothing but the timeout.
function trendStats(points) {
  const known = points.filter(Boolean);
  const read = known.filter((p) => p.avg != null).map((p) => p.avg);
  return {
    known: known.length,
    typical: read.length ? percentile(read, 0.5) : null,
    fails: known.reduce((a, p) => a + (p.fail || 0), 0),
    n: known.reduce((a, p) => a + (p.n || 0), 0),
    far: known.reduce((a, p) => a + (p.far || 0), 0),
    farSum: known.reduce((a, p) => a + (p.farSum || 0), 0),
  };
}

// One span of the Response time sheet. One chart, headscale's, because the
// three checks run together from the same place and draw the same line; the
// other two are named only when they part from it. Failures are named per
// check. Far-off checks are counted, with what they took, not drawn.
// Checks missed, counted by round: the three run together, so a round that
// lost two of them is one miss (per point, the most any one check failed).
// A miss is not an outage, which alerts wait for (two rounds in a row,
// FAIL_THRESHOLD): once headscale answered in under a millisecond and the
// answer never reached Cloudflare, and the next round passed. Said in amber,
// misses made it seem like there was a problem. So a miss or two is said in
// gray; three or more in the span are a pattern, in amber.
const MISS_WARN = 3;
function missRounds(...series) {
  const len = Math.max(0, ...series.map((s) => s.length));
  let n = 0;
  for (let i = 0; i < len; i++) n += Math.max(0, ...series.map((s) => (s[i] && s[i].fail) || 0));
  return n;
}

// DERP or admin close enough to headscale's typical time to go unnamed.
const respNear = (sh, s) => s.typical == null || sh.typical == null || Math.abs(s.typical - sh.typical) <= Math.max(25, sh.typical * 0.25);

function respBody(h, dr, ad, gid) {
  const [sh, sd, sa] = [h, dr, ad].map(trendStats);
  const chart = trendChart(h, "trend", gid);
  if (!chart) return `<p class="tnums">Nothing recorded yet.</p>`;
  const near = (s) => respNear(sh, s);
  const lines = [];
  if (sh.typical != null) {
    // The line's low and high ride on the same line, as the chart has no
    // scale of its own; never a line of their own (the sheet keeps to one
    // short line).
    const read = h.filter((p) => p && p.avg != null).map((p) => p.avg);
    const lo = Math.min(...read), hi = Math.max(...read);
    lines.push(`<b>${sh.typical} ms</b> typical${near(sd) && near(sa) ? (hi > lo ? ` · ${lo}–${hi} ms` : "")
      : ` · DERP <b>${sd.typical ?? "—"} ms</b> · admin <b>${sa.typical ?? "—"} ms</b>`}`);
  }
  const which = [["headscale", sh], ["DERP", sd], ["admin", sa]].filter(([, s]) => s.fails);
  const missed = missRounds(h, dr, ad);
  if (missed >= MISS_WARN) lines.push(`<b class="soon">${missed} missed checks: ${which.map(([k, s]) => `${k} ${s.fails}`).join(" · ")}</b>`);
  let out = chart + lines.map((l) => `<p class="tnums">${l}</p>`).join("");
  if (missed && missed < MISS_WARN) {
    out += `<p class="tnums tfar">${missed === 1 ? "1 missed check" : `${missed} missed checks`} (${which.map(([k]) => k).join(", ")})${
      missed === 1 ? " · not an outage" : ""}</p>`;
  }
  if (sh.far) {
    // Cloudflare runs some checks from far-off locations; their time is
    // distance, not the box.
    out += `<p class="tnums tfar">${sh.far} far-away checks not counted</p>`;
  }
  if (h.filter((p) => !p).length > h.length / 4) out += `<p class="tnums tfar">Still filling in</p>`;
  return out;
}

// Seven days at an hour a point is a smear on a phone, so the week is drawn
// four hours to a point: the middle of the hours' typical times, and every
// failure and far-off check.
function bucketed(points, size) {
  const out = [];
  for (let i = 0; i < points.length; i += size) {
    const g = points.slice(i, i + size).filter(Boolean);
    if (!g.length) { out.push(null); continue; }
    const s = trendStats(g);
    out.push({ avg: s.typical, max: null, fail: s.fails, n: s.n, far: s.far, farSum: s.farSum });
  }
  return out;
}

// The 25th percentile, as index.js reads an hour (hourReading).
function percentile(values, p) {
  const v = values.slice().sort((a, b) => a - b);
  return v[Math.floor((v.length - 1) * p)];
}

// The last two hours are the raw five-minute samples the tiles used to draw;
// a failed probe is null there and reads as an unmeasured failure here.
// A far-off one (over twice the typical, see hourReading) is counted and
// bridged over, not drawn.
function samplePoints(samples) {
  const ok = (samples || []).filter((v) => v != null);
  const typ = ok.length ? percentile(ok, 0.25) : null;
  return (samples || []).map((v) => (v == null ? { avg: null, max: null, fail: 1, n: 1, far: 0, farSum: 0 }
    : typ != null && v > 2 * typ ? { avg: null, max: null, fail: 0, n: 1, far: 1, farSum: v }
    : { avg: v, max: v, fail: 0, n: 1, far: 0, farSum: 0 }));
}

// The three spans' points, headscale's, DERP's and admin's: the last two
// hours' samples, the day's hours, the week four hours to a point.
function respPoints(d) {
  const r = d.recent || {}, t = d.trend || {}, w = d.trend7 || {};
  return {
    "2h": [samplePoints(r.health), samplePoints(r.derp), samplePoints(r.admin)],
    "24h": [t.health || [], t.derp || [], t.admin || []],
    "7d": [bucketed(w.health || [], 4), bucketed(w.derp || [], 4), bucketed(w.admin || [], 4)],
  };
}

// Response time opens on the day, or on the last two hours while the day has
// too few typical times to draw.
const respOpen = (t) => (((t && t.health) || []).filter((p) => p && p.avg != null).length >= 6 ? "24" : "2");

function respRow(d) {
  const p = respPoints(d);
  return `<div class="trow">
<div class="rs r2">${respBody(...p["2h"], "tg2-")}</div>
<div class="rs r24">${respBody(...p["24h"], "tg24-")}</div>
<div class="rs r7">${respBody(...p["7d"], "tg7-")}</div>
</div>`;
}

// The Response time sheet as numbers, for the app's own sheet (GET
// /api/v1/uptime), from respPoints, so the page and the app
// can't part: per check and span each point's reading (ms, or null), its
// failures (the amber dots) and far-off checks; null with neither is no
// point at all, where trendChart breaks the line (lineParts). Per span the
// numbers its words say.
const RESP_KEYS = ["health", "derp", "admin"];
const RESP_STEP_MIN = { "2h": 5, "24h": 60, "7d": 240 };
export function respSpans(d) {
  const per = () => ({ health: {}, derp: {}, admin: {} });
  const series = per(), fails = per(), farOff = per(), spans = {};
  for (const [span, three] of Object.entries(respPoints(d))) {
    three.forEach((ps, i) => {
      series[RESP_KEYS[i]][span] = ps.map((p) => (p && p.avg != null ? p.avg : null));
      fails[RESP_KEYS[i]][span] = ps.map((p) => (p && p.fail) || 0);
      farOff[RESP_KEYS[i]][span] = ps.map((p) => (p && p.far) || 0);
    });
    const h = three[0];
    const [sh, sd, sa] = three.map(trendStats);
    const read = h.filter((p) => p && p.avg != null).map((p) => p.avg);
    spans[span] = {
      stepMin: RESP_STEP_MIN[span],
      recorded: h.filter(Boolean).length >= 2,
      typicalMs: { health: sh.typical, derp: sd.typical, admin: sa.typical },
      lowMs: read.length ? Math.min(...read) : null,
      highMs: read.length ? Math.max(...read) : null,
      apart: !(respNear(sh, sd) && respNear(sh, sa)),
      missed: missRounds(...three),
      failsBy: { health: sh.fails, derp: sd.fails, admin: sa.fails },
      far: sh.far,
      filling: h.filter((p) => !p).length > h.length / 4,
    };
  }
  return { openSpan: `${respOpen(d.trend)}h`, series, fails, farOff, spans };
}

export const CHECK_SHORT = { health: "headscale", derp: "DERP", admin: "Admin" };

// One check in the status card: its name, a dot, and the time it took or
// what went wrong. The full reason rides in the title.
function miniCheck(c) {
  return `<span class="mc${c.ok ? "" : " bad"}" title="${esc(c.tileLabel)}: ${esc(c.full || c.detail)}">
<span class="mcl">${esc((conf().kind === "wireguard" && c.key === "health" ? "Helper" : CHECK_SHORT[c.key]) || c.key)}</span>
<span class="mcv"><span class="d${c.ok ? "" : " bad"}"></span>${
    c.ok && c.ms != null ? `${c.ms}<i>ms</i>` : `<span class="code">${esc(c.detail)}</span>`}</span></span>`;
}

// "Nov 26, 2026" and "Aug 2036": American order, in UTC like the expiries.
// One formatter each, kept: toLocaleDateString builds a new one on every
// call. An invalid date keeps its own words ("Invalid Date").
const usFmts = {};
function usFmt(ts, key, o) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return d.toLocaleDateString("en-US", o);
  return (usFmts[key] || (usFmts[key] = new Intl.DateTimeFormat("en-US", o))).format(d);
}
export function usDate(ts) {
  return usFmt(ts, "date", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function monthYear(ts) {
  return usFmt(ts, "month", { month: "short", year: "numeric", timeZone: "UTC" });
}

function ago(ts, now = Date.now()) {
  if (!ts) return "never";
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

function dur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, "0")} min`;
}

// The weather near a device (index.js weatherNear): the forecast's WMO code
// in a word or two, "sunny" by day and "clear" by night. Rain that freezes,
// heavy rain or snow and storms are amber, the weather that takes a home's
// internet down.
const WX_WORDS = { 0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "fog", 48: "fog",
  51: "drizzle", 53: "drizzle", 55: "drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow", 80: "showers", 81: "showers", 82: "heavy showers",
  85: "snow showers", 86: "heavy snow showers", 95: "thunderstorms", 96: "storms with hail", 99: "storms with hail" };
const WX_SEVERE = new Set([56, 57, 65, 66, 67, 75, 82, 86, 95, 96, 99]);
function wxWord(w) {
  const word = WX_WORDS[w.c] || "";
  return !w.n && w.c === 0 ? "sunny" : !w.n && w.c === 1 ? "mostly sunny" : word;
}
// The weather as an emoji, by WMO code and day or night.
function wxEmoji(w) {
  const c = w.c;
  if (c === 0 || c === 1) return w.n ? "🌙" : c === 0 ? "☀️" : "🌤️";
  if (c === 2) return w.n ? "☁️" : "⛅";
  if (c === 3) return "☁️";
  if (c === 45 || c === 48) return "🌫️";
  if (c >= 51 && c <= 55) return "🌦️";
  if ((c >= 56 && c <= 67) || (c >= 80 && c <= 82)) return "🌧️";
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return "🌨️";
  if (c >= 95) return "⛈️";
  return "🌡️";
}
// The map card's Weather line (data-wx): the word, feels-like when it
// differs, today's high and low, any wind worth a mention. One line there
// (mapCallShow fits it), each piece held together by no-break spaces.
function wxFull(w) {
  const nb = (t) => t.replace(/ /g, "\u00a0");
  return `${nb(`${w.t}° ${wxWord(w)}`)}${w.f != null && Math.abs(w.f - w.t) >= 3 ? ` · ${nb(`feels ${w.f}°`)}` : ""}${
    w.hi != null && w.lo != null ? ` · ${nb(`H ${w.hi}° L ${w.lo}°`)}` : ""}${w.w != null && w.w >= 5 ? ` · ${nb(`wind ${w.w} mph`)}` : ""}`;
}
// In the Devices list, right after the name: an emoji and the temperature,
// no words ("office-exit ☀️ 64°").
function wxChip(w) {
  return `<span class="dwx${WX_SEVERE.has(w.c) ? " sev" : ""}" data-wx="${esc(wxFull(w))}" title="${esc(wxWord(w))}"><i aria-hidden="true">${wxEmoji(w)}</i>${w.t}°</span>`;
}

// A device's kind, for the bar down its row (the app's own rule,
// word for word): the server's own node; else from a tag that names one
// (NAS, Mini server, iPhone, Mac, Apple TV…); else from its OS.
const KIND_WORDS = [
  ["server", ["nas", "server", "raspberry", " pi", "pi-", "router", "homelab", "proxmox", "unraid", "synology", "docker"]],
  ["mobile", ["iphone", "ipad", "phone", "tablet", "android", "pixel", "galaxy"]],
  ["computer", ["mac", "laptop", "desktop", "pc", "windows", "imac", "macbook"]],
  ["other", ["tv", "apple tv", "roku", "shield", "chromecast", "console", "xbox", "playstation"]],
];
export function deviceKind(n, tags) {
  if (n.isSelf) return "server";
  const words = (tags || []).map((t) => String(t).toLowerCase());
  if (words.includes("pi")) return "server";
  for (const [k, any] of KIND_WORDS) if (words.some((w) => any.some((a) => w.includes(a)))) return k;
  const o = String(n.os || "").toLowerCase();
  return /ios|ipados|android/.test(o) ? "mobile" : /macos|windows/.test(o) ? "computer" : /tvos/.test(o) ? "other" : /linux|freebsd/.test(o) ? "server" : "other";
}

const FOLD_CHEV = `<svg class="dgc" viewBox="0 0 14 8" aria-hidden="true"><path d="M1 1l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function deviceRow(n, tagsFor, colors, net, opts) {
  const online = !!n.online;
  const watched = !online && opts.watched.has(n.id);
  const badges = [];
  // isSelf means "this is the box being watched", not "the device you are on":
  // the node SELF_NODE names, which runs headscale itself. The device you are
  // actually using is marked client-side below, because nothing the server sees
  // can tell it which node your browser is.
  if (n.isSelf) badges.push(`<span class="badge self">mothership</span>`);
  if (n.exit) badges.push(`<span class="badge exit">exit</span>`);
  // Node keys expire like the API key does, and a lapsed one drops the device
  // off the tailnet silently.
  const meta = [];
  if (opts.users) meta.push(esc(n.user));
  if (n.os) meta.push(esc(n.os));
  // The client it runs: NetBird's on a NetBird network.
  if (n.client) meta.push(`${conf().kind === "netbird" ? "NetBird" : "Tailscale"} ${esc(n.client)}`);
  if (n.expiryDays != null) {
    meta.push(n.expiryDays <= 14
      ? `<b class="soon">key expires in ${n.expiryDays} day${n.expiryDays === 1 ? "" : "s"}</b>`
      : `key expires in ${n.expiryDays} days`);
  }
  const mine = tagsFor[n.id] || [];
  const chips = mine.map((t) => chip(t, colors[t])).join("");
  // Where the device itself connects from, as the box last saw it. Offline, it
  // is the network it was last on, and says so. The page swaps in this
  // browser's own route on the row marked THIS DEVICE (paintDevice).
  // And how it answers the box, for the map's lines and its tap card, and the
  // exit node it has chosen (data-x, a node id). And its own Tailscale's read
  // of its network (data-u, data-h: 1 or 0; data-d, the relay's region) and
  // this hour's reconnects (data-r), for the Connection sheet (connWhy). And
  // the devices it reaches through the server's peer relay (data-rl, node ids),
  // for the sheet's route and the map.
  const netAttrs = (net && net.label ? ` data-net="${esc(net.label)}" data-org="${esc(net.org)}" data-asn="${esc(String(net.asn || ""))}"${
    net.lat != null ? ` data-lat="${esc(String(net.lat))}" data-lon="${esc(String(net.lon))}"` : ""}` : "") +
    (net && net.ms != null ? ` data-ms="${esc(String(net.ms))}" data-via="${esc(net.via)}"` : "") +
    (net && net.x ? ` data-x="${esc(net.x)}"` : "") +
    (net && Array.isArray(net.rl) && net.rl.length ? ` data-rl="${esc(net.rl.join(","))}"` : "") +
    (net ? ["u", "h"].filter((k) => typeof net[k] === "boolean").map((k) => ` data-${k}="${net[k] ? 1 : 0}"`).join("") +
      ["d", "r"].filter((k) => Number.isInteger(net[k])).map((k) => ` data-${k}="${net[k]}"`).join("") : "");
  // Its tailnet addresses, so the app's THIS DEVICE finds it.
  const ips = opts.ips && Array.isArray(n.addresses) && n.addresses.length ? ` data-ips="${esc(n.addresses.join(","))}"` : "";
  return `<div class="dev${online ? "" : " offline"}"${n.exit ? " data-exit=\"1\"" : ""} data-k="${deviceKind(n, mine)}" data-id="${esc(n.id)}" data-name="${esc(n.name)}" data-tags="${esc(mine.join(","))}"${ips}${netAttrs}>
<span class="d${online ? "" : watched ? " warn" : " off"}"></span>
<p class="dname">${esc(n.name)} ${net && net.wx && Number.isFinite(net.wx.t) ? `${wxChip(net.wx)} ` : ""}${badges.join(" ")}</p>
<span class="dseen">${online ? "now" : esc(ago(n.lastSeen))}</span>
<button class="dedit" type="button" aria-label="Edit ${esc(n.name)}"><svg viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
${net && net.label ? `<p class="dvia">${online ? "on" : "last on"} ${esc(net.label)}</p>` : ""}
${meta.length ? `<p class="dmeta">${meta.join(" \u00b7 ")}</p>` : ""}
<p class="dtags"${chips ? "" : " hidden"}>${chips}</p>
</div>`;
}

// Every row of the Devices list, from the one renderer. The page draws it at
// load and GET /devices redraws it every 15 s, so the two can never disagree.
// `watched` is a9's picked node ids; the poll leaves it out and the page's
// paintDevice colors those rows itself. The owner's name shows only when
// the tailnet has more than one: on a one-person tailnet it was the same
// word on every row. Exit nodes come first under their own heading, the rest
// under another, each half keeping the online-first order it arrived in.
// With only one kind there is nothing to tell apart, so no headings.
export function deviceRows(nodes, devtags, nets, watched, more = {}) {
  const dt = devtags || { tags: [], nodes: {} };
  const colors = Object.fromEntries((dt.tags || []).map((t) => [t.name, t.color]));
  const opts = { watched: new Set(watched || []), users: new Set(nodes.map((n) => n.user)).size > 1, ips: !!more.ips };
  const row = (n) => deviceRow(n, dt.nodes || {}, colors, (nets || {})[n.id], opts);
  const exits = nodes.filter((n) => n.exit), rest = nodes.filter((n) => !n.exit);
  if (!exits.length || !rest.length) return nodes.map(row).join("\n");
  // Each a section whose heading folds it; which are folded lives on
  // #devlist
  // (data-fold), so the 15-second refresh keeps it.
  const head = (key, label, list) => `<div class="dsec" data-sec="${key}"><button type="button" class="dgrp" aria-expanded="true">${label}<span class="dgn"><b>${list.length}</b>${FOLD_CHEV}</span></button>\n` +
    list.map(row).join("\n") + "</div>";
  return head("exit", "Exit nodes", exits) + "\n" + head("rest", "Your devices", rest);
}

// One chip, colored from the palette. The color rides in a custom property so
// the border, glow and text all derive from the single value.
function chip(name, color) {
  return `<span class="chip" style="--c:${esc(color || "#9fb4ff")}">${esc(name)}</span>`;
}

/* --------------------------------------------------------- notifications */

function alertRow(a, n) {
  const sched = a.sched ? ` data-sched="${esc(a.sched)}" data-schedval="${esc(a.schedval)}"` : "";
  const nodes = Array.isArray(a.nodes) ? ` data-nodes="${esc(a.nodes.join(","))}"${a.auto ? ` data-auto="1"` : ""}` : "";
  return `<li data-id="${esc(a.id)}" data-title="${esc(a.title)}" data-level="${esc(a.level)}" data-chan="${esc(a.chan)}"${sched}${nodes} data-msg="${esc(a.msg)}">
<span class="an">${esc(a.title)}</span>
${chevBtn(a.title)}
<input class="sw" type="checkbox" id="${esc(a.id)}"${a.on === false ? "" : " checked"} aria-label="${esc(a.aria)}">
<span class="asub"><span class="ameta"></span>${nodes ? boxNote(n) : ""}</span></li>`;
}

// The picked-node alert depends on a script on the box. If that script dies
// the alert goes quiet with no error anywhere, so its row says so, rather than
// a separate alert being invented for it. Amber: it is a health problem.
function boxNote(n) {
  // Public: a9 runs on the source's own list; only the helper's alone can go
  // quiet like this.
  if (n && n.pub) {
    if (!n.helperOnly) return "";
    if (n.boxStale) return `<span class="abox stale"> · ${esc(n.name || "the server")}'s helper last reported ${esc(ago(n.boxAt))}</span>`;
    return "";
  }
  if (!n || !n.boxAt) return `<span class="abox"> · waiting for the box's first report</span>`;
  if (n.boxStale) return `<span class="abox stale"> · box last reported ${esc(ago(n.boxAt))}</span>`;
  return "";
}

// The Alerts sheet. Each row keeps its name, where it goes and its switch; what
// the alert says lives in its Edit panel, which already shows the message.
// The warnings above the rows (public): what the Alerts tile's amber line
// is short for, one sentence each (reachText in index.js). Server down
// switched off needs none here: its own switch is in the list below.
const joinNames = (a) => (a.length < 3 ? a.join(" and ") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
function reachWarnings(n) {
  const r = n.reach;
  if (!r) return "";
  const hasA1 = n.alerts.some((a) => a.id === "a1");
  const lines = [];
  if (r.relay) lines.push(`${r.relay}. Alerts wait on your watcher and go out in order once the relay answers.`);
  if (r.lost) {
    // The personal all-clear names the devices it dropped; so does this.
    const gone = r.dropped.length
      ? ` Dropped ${joinNames(r.dropped)}: Apple said ${r.dropped.length === 1 ? "it no longer gets" : "they no longer get"} pingaling's notifications.` : "";
    lines.push(!r.devices && !r.lostSince
      ? "No iPhone or iPad gets alerts from this watcher yet. Open pingaling on one and allow notifications."
      : r.why === "ticket_expired"
      ? `Since ${r.lostSince}, alerts have reached no device: pingaling Pro paused. Open pingaling once to keep alerts coming.${gone}`
      : `Since ${r.lostSince}, alerts have reached no device${r.why ? ` (the relay said ${r.why})` : ""}.${gone}${r.devices ? "" : " Open pingaling on your iPhone or iPad to sign it up again."}`);
  }
  if (r.noAllow) lines.push(`Notifications are off for pingaling on ${r.devices === 1 ? "your device" : "every device"}, so ${hasA1 ? "an outage" : "an alert"} would reach no one. Turn them on in Settings › Notifications › pingaling.`);
  else if (r.noTs) lines.push("Time Sensitive is off for pingaling, so its outage alerts won't come through Focus or Sleep. Turn it on in Settings › Notifications › pingaling.");
  return lines.length ? `<div class="reach" id="reach" role="status">${lines.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
` : "";
}

function notifySection(d) {
  const n = d.notify, x = d.x || {};
  // `more` takes the place of the destination's Send test: Bark's phones,
  // each with its own.
  const chan = (id, name, aria, on, summary, body, extra = "", more = "") =>
    `<li data-id="${id}"><span class="an">${name}</span>
${chevBtn(name)}<input class="sw" type="checkbox" id="${id}"${on ? " checked" : ""} aria-label="${aria}">
<span class="asub"><span class="ameta">${summary}</span></span>${extra}
<div class="cdetail" hidden><p class="asub">${body}</p>${more || `<div class="erow">${TEST_BTN}</div><p class="emsg" role="status"></p>`}</div></li>`;

  if (n.pub) {
    return `${reachWarnings(n)}<ul class="alerts" id="alertlist">
${n.alerts.map((a) => alertRow(a, n)).join("\n")}
</ul>
<p class="foot" id="notifymsg" hidden></p>`;
  }
  return `${x.webpush ? x.webpush.pushBlock(n, esc) : ""}<ul class="alerts" id="alertlist">
${n.alerts.map((a) => alertRow(a, n)).join("\n")}
</ul>
<div class="chan">
<h3>Where alerts go</h3>
<ul class="alerts chanlist" id="chanlist">
${x.webpush ? x.webpush.chanRow(n, chan, esc) : ""}
${x.email ? x.email.chanRow(n, chan, esc) : ""}
${x.bark ? x.bark.chanRow(n, chan, esc) : ""}
</ul>
</div>
<p class="foot" id="notifymsg" hidden></p>`;
}

// The panel's client half. Nothing here fakes a send or paints a sample
// scenario: everything either changes local state (the editor, until
// Save) or makes a real request. A rejected send must never render "Sent ✓".
const NOTIFY_JS_A = `
const LEVELS=['Critical','Time-sensitive','Active'];
// The editor's Send test, the same button the destinations render (TEST_BTN).
const TEST_HTML='<button class="test" type="button"><span class="ti-send">Send test</span><span class="ti-ok">Sent ✓</span></button>';
const CHANS=[['push','Push'],['email','Email'],['bark','Bark']];
// Only minutes the folded uptime cron actually ticks on can ever fire, so the
// times offered here are :03/:33.
const SCHED={interval:['15 min','30 min','1 hour','2 hours'],
             time:['6:03 AM','7:03 AM','7:33 AM','9:03 AM']};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const notifymsg=el('notifymsg');

function note(text){
  if(!text){notifymsg.hidden=true;notifymsg.textContent='';return}
  notifymsg.textContent=text;notifymsg.hidden=false;
}

// Every save is a read-modify-write of one shared document, so they are chained
// through a single promise: flipping four toggles quickly must not let an
// earlier read overwrite a later write.
let saveQueue=Promise.resolve();
function queued(fn){
  const next=saveQueue.then(fn,fn);
  saveQueue=next.catch(()=>{});
  return next;
}

async function post(path,body){
  try{
    const r=await (path==='/settings'||path==='/bark'
      ? queued(()=>fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}))
      : fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
    // The session gate 404s rather than 401s, so a 404 here means signed out.
    if(r.status===404)return{ok:false,detail:"session expired — reload and sign in again"};
    const d=await r.json().catch(()=>({}));
    if(!r.ok)return{ok:false,detail:d.detail||('HTTP '+r.status)};
    return{ok:true,data:d,detail:d.detail||''};
  }catch(e){return{ok:false,detail:String(e.message||e)}}
}

function alertPatch(li){
  // The row's own switch: a9's row also holds one switch per device.
  const p={on:li.querySelector(':scope>.sw').checked,title:li.dataset.title,
    msg:li.dataset.msg,level:li.dataset.level,chan:li.dataset.chan};
  if(li.dataset.sched)p.schedval=li.dataset.schedval;
  if(li.dataset.nodes!==undefined)p.nodes=li.dataset.nodes.split(',').filter(Boolean);
  return p;
}

// a9's watched devices. a9-prefixed: this script shares one scope with the
// dashboard's, where an unprefixed name can silently collide.
function a9Names(ids){
  const list=ids.split(',').filter(Boolean);
  if(!list.length)return 'no devices picked';
  return list.map(id=>{const n=A9NODES.find(x=>x.id===id);return n?n.name:'node '+id}).join(', ');
}
// One switch per device for the Edit panel, in the Devices panel's order. A
// picked device that has since left the tailnet keeps its switch, so it can be
// turned off rather than lingering invisibly in the saved list. Labels, not
// list items: '#alertlist li' must only ever find alert rows.
function a9Toggles(ids){
  const on=new Set(ids.split(',').filter(Boolean));
  const list=A9NODES.slice();
  on.forEach(id=>{if(!list.some(n=>n.id===id))list.push({id,name:'node '+id})});
  return list.map(n=>'<label class="nprow"><span class="npn">'+esc(n.name)+'</span>'+
    '<input class="sw npsw" type="checkbox" data-node="'+esc(n.id)+'"'+(on.has(n.id)?' checked':'')+
    ' aria-label="Alert when '+esc(n.name)+' goes offline"></label>').join('');
}


async function saveAlert(li){
  const r=await post('/settings',{alerts:{[li.dataset.id]:alertPatch(li)}});
  rowNote(li,r.ok?'':"Couldn't save — "+r.detail);
  return r;
}
// A row's own message line, amber, under it; empty text removes it.
function rowNote(li,text){
  let n=li.querySelector(':scope>.anote');
  if(!text){if(n)n.remove();return}
  if(!n){n=document.createElement('span');n.className='anote';n.setAttribute('role','status');li.appendChild(n)}
  n.textContent=text;
}

function render(li){
  li.querySelector('.an').textContent=li.dataset.title;
  const bits=[];
  if(li.dataset.nodes!==undefined)bits.push(a9Names(li.dataset.nodes));
  if(li.dataset.sched==='interval')bits.push('every '+li.dataset.schedval);
  if(li.dataset.sched==='time')bits.push(li.dataset.schedval+' Central');
  const ch=(li.dataset.chan||'').split(',').filter(Boolean)
    .map(c=>(CHANS.find(x=>x[0]===c)||[c,c])[1].toLowerCase());
  bits.push(ch.length?ch.join(' + '):'nowhere yet');
  li.querySelector('.ameta').textContent=bits.join(' · ');
}
document.querySelectorAll('#alertlist li').forEach(render);

// The Alerts panel: how many are on and where they go, kept in step with the
// switches. Amber when nothing is enabled, or a9 is on and its box has gone
// quiet, which silences that alert with no error anywhere else.
function barkLine(rows){
  const u=rows.filter(li=>li.querySelector(':scope>.sw').checked&&(li.dataset.chan||'').split(',').includes('bark'));
  // The phones, as the server last said (bkAdopt).
  const bs=el('barksum'),ph=bs?bs.dataset.phones||'':'';
  const who=u.length===1?u[0].dataset.title+' only':u.length?u.length+' alerts':'No alert uses it';
  return ph?who+' · '+ph:u.length===1?who+' · breaks through Do Not Disturb':
    u.length?who+' · break through Do Not Disturb':who;
}
function pnAlerts(){
  const bs=el('barksum');if(bs)bs.textContent=barkLine([...document.querySelectorAll('#alertlist>li')]);
  const p=el('p-alerts');if(!p)return;
  const rows=[...document.querySelectorAll('#alertlist>li')];
  const on=rows.filter(li=>li.querySelector(':scope>.sw').checked);
  const ch=[['c1','push'],['c2','email'],['c3','bark']].filter(([id])=>el(id)&&el(id).checked).map(x=>x[1]);
  const stale=p.dataset.stale&&on.some(li=>li.dataset.id==='a9')?p.dataset.stale:'';
  const a1=rows.find(li=>li.dataset.id==='a1');
  const dnd=!a1?'':!a1.querySelector(':scope>.sw').checked?'@A1OFF@':
    !(a1.dataset.chan||'').split(',').includes('bark')||!ch.includes('bark')||p.dataset.nobark?'No Do Not Disturb alert':
    p.dataset.nomain?'Original iPhone off':'';
  // Push that reached no device, while web push is on, as panels() draws it.
  const lost=ch.includes('push')?p.dataset.lost||'':'';
  const pl=el('pushlost');if(pl)pl.hidden=!lost;
  p.querySelector('.iv').innerHTML=on.length+'<small>/'+rows.length+'</small>';
  p.querySelector('.is').innerHTML=(dnd?'<b>'+esc(dnd)+'</b><br>':'')+
    (lost?'<b>'+esc(lost)+'</b>':ch.length?esc(ch.join(' · ')):'<b class="soon">nothing enabled</b>')+(stale?'<br><b>'+esc(stale)+'</b>':'');
  p.classList.toggle('warn',!ch.length||!!stale||!!dnd||!!lost);
}

/* ------------------------------------------------------------- the editor */
function closeEditor(li){
  const e=li.querySelector('.editor');if(e)e.remove();
  const b=li.querySelector(':scope>.achev');if(b)b.setAttribute('aria-expanded','false');
}

// A row opens on a tap anywhere but its switch, as Devices do; once open, only
// the chevron or Cancel closes it, so a tap to put the keyboard away cannot
// throw an edit away. Inside the editor or a destination's details, a click is
// theirs. Destinations open the same way, onto their details.
document.addEventListener('click',(e)=>{
  const li=e.target.closest('#alertlist>li,#chanlist>li');
  if(!li||e.target.closest('.sw,.editor,.cdetail,a'))return;
  const chev=li.querySelector(':scope>.achev');
  const det=li.querySelector(':scope>.cdetail');
  if(det){
    if(!det.hidden&&!e.target.closest('.achev'))return;
    det.hidden=!det.hidden;chev.setAttribute('aria-expanded',String(!det.hidden));
    if(!det.hidden)det.scrollIntoView({block:'nearest',behavior:'smooth'});
    return;
  }
  if(li.querySelector(':scope>.editor')){if(e.target.closest('.achev'))closeEditor(li);return}
  openAlertEditor(li);
});

function openAlertEditor(li){
  const btn=li.querySelector(':scope>.achev');
  document.querySelectorAll('#alertlist>li').forEach(closeEditor);
  const chan=(li.dataset.chan||'').split(',').filter(Boolean);
  const sched=li.dataset.sched||'';
  const d=document.createElement('div');
  d.className='editor';
  d.innerHTML=
    '<label>Title<input type="text" class="f-title" value="'+esc(li.dataset.title)+'"></label>'+
    '<label>Message<textarea class="f-msg" rows="2">'+esc(li.dataset.msg)+'</textarea></label>'+
    '<label>Interruption level<select class="f-level">'+LEVELS.map(l=>
      '<option'+(l===li.dataset.level?' selected':'')+'>'+l+'</option>').join('')+'</select></label>'+
    '<span class="asub">Levels apply to Bark. iPhone web push has no critical level — '+
      'Apple does not expose one to web apps, so a push alone cannot break through '+
      'silent mode or Do Not Disturb.</span>'+
    (sched?'<label>'+(sched==='interval'?'Remind every':'Send at')+
      '<select class="f-sched">'+SCHED[sched].map(o=>
      '<option'+(o===li.dataset.schedval?' selected':'')+'>'+o+'</option>').join('')+'</select></label>':'')+
    (li.dataset.nodes!==undefined?'<div class="field"><span>Devices to watch</span><div class="npicks">'+
      a9Toggles(li.dataset.nodes)+'</div></div>':'')+
    // a9's tiles and switches; still checkboxes with these values, which
    // Save reads. Not .npsw: those are a9's devices.
    '<div class="field"><span>Send to</span><div class="npicks chans">'+CHANS.map(c=>
      '<label class="nprow"><span class="npn">'+c[1]+'</span><input class="sw" type="checkbox" value="'+c[0]+'"'+
      (chan.includes(c[0])?' checked':'')+' aria-label="Send to '+c[1]+'"></label>').join('')+
      '</div></div>'+
    '<div class="erow">'+TEST_HTML+'<button type="button" class="edit cancel">Cancel</button>'+
    '<button type="button" class="primary save">Save</button></div><p class="emsg" role="status"></p>';
  li.appendChild(d);
  btn.setAttribute('aria-expanded','true');
  // The message whole, as tall as its text: two rows cut a12's and a13's
  // in their third line. It grows as it is typed.
  const ta=d.querySelector('.f-msg'),fit=()=>{ta.style.height='auto';ta.style.height=(ta.scrollHeight+ta.offsetHeight-ta.clientHeight)+'px'};
  fit();ta.addEventListener('input',fit);
  d.scrollIntoView({block:'nearest',behavior:'smooth'});
  d.querySelector('.cancel').addEventListener('click',()=>closeEditor(li));
  d.querySelector('.save').addEventListener('click',async()=>{
    const before={title:li.dataset.title,msg:li.dataset.msg,level:li.dataset.level,
      chan:li.dataset.chan,schedval:li.dataset.schedval};
    // Only rows that have one: assigning undefined to a dataset key writes the
    // string "undefined", and every row would grow a device list.
    if(li.dataset.nodes!==undefined){before.nodes=li.dataset.nodes;
      li.dataset.nodes=[...d.querySelectorAll('.npsw:checked')].map(s=>s.dataset.node).join(',')}
    li.dataset.title=d.querySelector('.f-title').value.trim()||li.dataset.title;
    li.dataset.msg=d.querySelector('.f-msg').value.trim();
    li.dataset.level=d.querySelector('.f-level').value;
    const fs=d.querySelector('.f-sched');if(fs)li.dataset.schedval=fs.value;
    li.dataset.chan=[...d.querySelectorAll('.chans input:checked')].map(i=>i.value).join(',');
    render(li);closeEditor(li);pnDevices();
    // Optimistic: the row updates, then the save is attempted. A failed save
    // puts the old values back rather than leaving the page lying.
    if(!(await saveAlert(li)).ok){Object.assign(li.dataset,before);render(li);pnDevices()}
    pnAlerts();
  });
}

/* ---------------------------------------------------------------- toggles */
// Not a9's device switches in its Edit panel: those wait for the editor's Save.
// Nor the Bark phones' (bksw), which save on their own (Bark phones, below).
document.querySelectorAll('.notify .sw:not(.npsw):not(.bksw)').forEach(sw=>sw.addEventListener('change',async()=>{
  const li=sw.closest('li');if(!li)return;
  const isChan=li.parentElement.classList.contains('chanlist');
  const key=li.dataset.id==='c1'?'push':li.dataset.id==='c2'?'email':'bark';
  const r=isChan
    ? await post('/settings',{channels:{[key]:sw.checked}})
    : await saveAlert(li);
  // Only clear the message on success: saveAlert has already written the real
  // reason, and blanking it would revert the switch with no explanation.
  if(!r.ok){sw.checked=!sw.checked;rowNote(li,"Couldn't save — "+r.detail)}
  else rowNote(li,'');
  pnAlerts();pnDevices();
}));

`;

// The same script on a public watcher: no Send to, since
// every alert that is on goes to every paired iPhone and iPad (CHANS only
// names This iPhone in the rows); the Edit panel has the schedule and Watch,
// no title, message or level; rows read as the app's ("Every 30 min until it's
// back · This iPhone · Time Sensitive"); the sheet's head counts "9 of 10
// on". Made from the script above by swapping whole pieces, each found or the
// module fails to load, so the personal page stays byte for byte what it was.
function swapBetween(src, from, to, text) {
  const a = src.indexOf(from);
  const b = a < 0 ? -1 : src.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error(`NOTIFY_JS_A changed: no "${from.slice(0, 40)}"`);
  return src.slice(0, a) + text + src.slice(b);
}
const NOTIFY_JS_PUBLIC = [
  // "Your devices" (1.3.7): every paired iPhone, iPad and Mac, not "This iPhone".
  ["const CHANS=[['push','Push'],['email','Email'],['bark','Bark']];", "\n", "const CHANS=[['app','Your devices']];"],
  ["function alertPatch(li){", "\n// a9's watched devices.", `function alertPatch(li){
  // What the public Edit has: the schedule and Watch. The
  // watcher sends a row that is on to the app by itself.
  const p={on:li.querySelector(':scope>.sw').checked};
  if(li.dataset.sched)p.schedval=li.dataset.schedval;
  // a9 watching every exit node by itself sends no list until one is saved.
  if(li.dataset.nodes!==undefined&&!li.dataset.auto)p.nodes=li.dataset.nodes.split(',').filter(Boolean);
  return p;
}
`],
  ["function render(li){", "\ndocument.querySelectorAll('#alertlist li').forEach(render);", `function render(li){
  li.querySelector('.an').textContent=li.dataset.title;
  const bits=[];
  if(li.dataset.nodes!==undefined)bits.push(a9Names(li.dataset.nodes));
  if(li.dataset.sched==='interval')bits.push('Every '+li.dataset.schedval+" until it's back");
  if(li.dataset.sched==='time')bits.push(li.dataset.schedval);
  if(li.dataset.id==='a8'||li.dataset.id==='a7')bits.push('14 days out');
  // Where it goes once on: the app, This iPhone or This iPad (plAlerts).
  bits.push(CHANS[0][1]);
  if(li.dataset.level==='time-sensitive')bits.push('Time Sensitive');
  li.querySelector('.ameta').textContent=bits.join(' · ');
}`],
  ["function pnAlerts(){", "\n\n/* ------------------------------------------------------------- the editor */", `function pnAlerts(){
  const rows=[...document.querySelectorAll('#alertlist>li')];
  const on=rows.filter(li=>li.querySelector(':scope>.sw').checked);
  const m=el('alertmeta');if(m)m.textContent=on.length+' of '+rows.length+' on';
  const p=el('p-alerts');if(!p)return;
  const stale=p.dataset.stale&&on.some(li=>li.dataset.id==='a9')?p.dataset.stale:'';
  // Every row that is on reaches the app (publicRows, applyPatch).
  const to=on.length>0;
  // Who it reaches, as panels() draws it: Server down switched off, or no
  // device that can show it; then alerts reaching nobody, or the relay.
  const a1=rows.find(li=>li.dataset.id==='a1');
  const dnd=a1&&!a1.querySelector(':scope>.sw').checked?'Server down is off':
    p.dataset.noallow?"Can't reach you":p.dataset.nots?'Time Sensitive is off':'';
  const lost=p.dataset.lost||'';
  p.querySelector('.iv').innerHTML=on.length+'<small>/'+rows.length+'</small>';
  p.querySelector('.is').innerHTML=(dnd?'<b>'+esc(dnd)+'</b><br>':'')+
    (lost?'<b>'+esc(lost)+'</b>':to?'Your devices':'<b class="soon">nothing enabled</b>')+(stale?'<br><b>'+esc(stale)+'</b>':'');
  p.classList.toggle('warn',!to||!!stale||!!dnd||!!lost);
}`],
  ["function openAlertEditor(li){", "\n/* ---------------------------------------------------------------- toggles */", `function openAlertEditor(li){
  const btn=li.querySelector(':scope>.achev');
  document.querySelectorAll('#alertlist>li').forEach(closeEditor);
  const sched=li.dataset.sched||'';
  // Save and Cancel only where there is something to save: the schedule
  // (a2, a6) or Watch (a9). Elsewhere the row's switch is all there is, and
  // the chevron closes the panel.
  const saves=!!sched||li.dataset.nodes!==undefined;
  const d=document.createElement('div');
  d.className='editor';
  d.innerHTML=
    (li.dataset.msg?'<p class="asub">'+esc(li.dataset.msg)+'</p>':'')+
    (sched?'<label>'+(sched==='interval'?'Remind every':'Send at')+
      '<select class="f-sched">'+SCHED[sched].map(o=>
      '<option'+(o===li.dataset.schedval?' selected':'')+'>'+o+'</option>').join('')+'</select></label>':'')+
    (li.dataset.nodes!==undefined?'<div class="field"><span>Watch</span><div class="npicks">'+
      a9Toggles(li.dataset.nodes)+'</div></div>':'')+
    (li.dataset.level==='time-sensitive'?'<span class="asub">Time Sensitive: shows through Focus and Sleep, still silent with the ringer off.</span>':'')+
    '<div class="erow">'+TEST_HTML+(saves?'<button type="button" class="edit cancel">Cancel</button>'+
    '<button type="button" class="primary save">Save</button>':'')+'</div><p class="emsg" role="status"></p>';
  li.appendChild(d);
  btn.setAttribute('aria-expanded','true');
  d.scrollIntoView({block:'nearest',behavior:'smooth'});
  if(!saves)return;
  d.querySelector('.cancel').addEventListener('click',()=>closeEditor(li));
  d.querySelector('.save').addEventListener('click',async()=>{
    const KEYS=['schedval','nodes','auto'];
    const before=Object.fromEntries(KEYS.filter(k=>li.dataset[k]!==undefined).map(k=>[k,li.dataset[k]]));
    // Saving picks stores the list: from then on it is the one watched.
    if(li.dataset.nodes!==undefined){
      li.dataset.nodes=[...d.querySelectorAll('.npsw:checked')].map(s=>s.dataset.node).join(',');delete li.dataset.auto}
    const fs=d.querySelector('.f-sched');if(fs)li.dataset.schedval=fs.value;
    render(li);closeEditor(li);pnDevices();
    if(!(await saveAlert(li)).ok){KEYS.forEach(k=>{if(k in before)li.dataset[k]=before[k];else delete li.dataset[k]});render(li);pnDevices()}
    pnAlerts();
  });
}
`],
].reduce((src, [from, to, text]) => (to === "\n" ? src.replace(from, text) : swapBetween(src, from, to, text)), NOTIFY_JS_A);

const NOTIFY_JS_B = `/* ----------------------------------------------------------- test buttons */
// Delegated: the alert editors are built when opened. What happened is said
// right under the button, in its editor or details, with the failure amber.
document.addEventListener('click',async(e)=>{
  const b=e.target.closest('.notify .test:not(.bktest)');if(!b||b.dataset.busy)return;
  const li=b.closest('#alertlist>li,#chanlist>li');if(!li)return;
  const kind=li.parentElement.classList.contains('chanlist')?'channel':'alert';
  const m=b.closest('.editor,.cdetail').querySelector('.emsg');
  const tell=(t,err)=>{m.textContent=t||'';m.classList.toggle('err',!!err)};
  b.dataset.busy='1';b.classList.add('busy');b.setAttribute('aria-busy','true');tell('');
  const r=await post('/test',{kind,id:li.dataset.id});
  const ok=r.ok&&!(r.data&&r.data.ok===false);
  b.classList.remove('busy');b.removeAttribute('aria-busy');
  if(ok){b.classList.add('done');tell(r.detail)}
  else tell('Test failed — '+((r.data&&r.data.detail)||r.detail),true);
  setTimeout(()=>{b.classList.remove('done');b.dataset.busy=''},2400);
});

`;

// One panel of the cockpit: a button that opens its sheet, carrying the one
// thing worth knowing at a glance. Amber where it needs you, red where the
// box is down, the update gradient when there is news.
/* -------------------------------------------------------- Health (1.1) */
// The app's Health sheet, verdict first, on a public watcher's page: one big
// answer on top, then a card
// per part: the checks, each with its 24-hour line (a tap opens the
// response-time chart under it), this server, the 30 days, then Upkeep and
// Sites & servers. A sites-only or Tailscale watcher has no server of its
// own: the verdict and the links.

// A failed check's reason in a word, as the app says it.
export function failWord(detail) {
  const d = String(detail || "").toLowerCase();
  const code = d.match(/\b[45]\d\d\b/);
  return !d ? "failed" : code ? code[0] : /timeout|timed out|no response/.test(d) ? "timeout"
    : /dns|not found|enotfound/.test(d) ? "no DNS" : /refused/.test(d) ? "refused" : /tls|certificate|ssl/.test(d) ? "TLS" : "failed";
}
const CHECK_NAME = { health: "server", derp: "relay", admin: "admin" };
const monthDay = (ts, c) => {
  try { return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: c.tz || "UTC" }); } catch { return usDate(ts).replace(/, \d+$/, ""); }
};

// Upkeep in a few words, for its tile, Health's link and the verdict.
function upkeepSum(d) {
  const ups = d.versions.filter((v) => v.update).length;
  const certSoon = d.certDays != null && d.certDays <= d.warnDays;
  const keySoon = d.keyDays != null && d.keyDays <= d.warnDays;
  const hb = d.health && !d.health.stale ? d.health : null;
  const boxIssue = hb && hb.issues.length ? hb.issues[0] : "";
  const reboot = !!(hb && hb.reboot);
  const past = (n) => d.notify.pub && n < 0;
  const certWords = certSoon ? (past(d.certDays) ? "TLS expired" : `TLS ${d.certDays} d`) : "";
  const keyWords = keySoon ? (past(d.keyDays) ? "key expired" : `key ${d.keyDays} d`) : "";
  return { ups, certSoon, keySoon, boxIssue, reboot, certWords, keyWords, warn: !!(certSoon || keySoon || boxIssue), down: (hb && hb.down) || [] };
}

// Everything wrong, worst first (red, then amber), each with where a tap
// goes: a check's chart (c:<key>), or a sheet.
export function healthProblems(d, c = conf()) {
  const out = [];
  const failing = (k) => d.checks.find((x) => x.key === k && !x.ok);
  if (d.coreDown) {
    const h = failing("health"), r = failing("derp");
    out.push(h || !r ? { tone: "bad", title: `${c.name} is down`, since: d.coreSince, detail: h ? failWord(h.full || h.detail) : "", go: "c:health" }
      : { tone: "bad", title: "Relay failing", since: d.coreSince, detail: failWord(r.full || r.detail), note: "The server itself still answers", go: "c:derp" });
  }
  if (d.adminDown) {
    const a = failing("admin");
    out.push({ tone: "warn", title: "Admin page down", since: d.adminSince, detail: a ? failWord(a.full || a.detail) : "", note: "The server and relay still answer", go: a ? "c:admin" : "" });
  }
  if (d.lastCron && Date.now() - d.lastCron > 15 * 60 * 1000) {
    out.push({ tone: "warn", title: `Last check ${ago(d.lastCron)}`, detail: "Checks run every 5 min" });
  }
  const s = d.sites && d.sites.sum, w = s && s.worst;
  if (w) {
    const long = w.since ? ` · ${dur(Date.now() - w.since)}` : "";
    out.push(w.state === "down" ? { tone: "bad", title: `${w.name} is down`, detail: `Sites & servers${long}${s.down > 1 ? ` · ${s.down - 1} more down` : ""}`, go: "sites" }
      : { tone: "warn", title: `${w.name} is slow`, detail: `Sites & servers${long}`, go: "sites" });
  }
  const u = upkeepSum(d);
  if (u.boxIssue) {
    const one = u.down.length === 1 && /service/.test(u.boxIssue);
    out.push({ tone: "warn", title: one ? `${u.down[0]} failed` : u.boxIssue[0].toUpperCase() + u.boxIssue.slice(1),
      detail: one ? `Services on ${c.name} · Upkeep` : "Upkeep", go: "upkeep" });
  }
  for (const [soon, n, what] of [[u.certSoon, d.certDays, "TLS certificate"], [u.keySoon, d.keyDays, "Key"]]) {
    if (soon) out.push({ tone: "warn", title: n < 0 ? `${what} expired` : `${what} expires in ${n} day${n === 1 ? "" : "s"}`, detail: "Upkeep", go: "upkeep" });
  }
  return out.map((p, i) => [p, i]).sort((a, b) => (a[0].tone === b[0].tone ? a[1] - b[1] : a[0].tone === "bad" ? -1 : 1)).map(([p]) => p);
}

// A tap's target: a sheet, or a check's chart in this one.
const goAttr = (go) => (!go ? "" : go.startsWith("c:") ? ` data-ck="${esc(go.slice(2))}"` : ` data-sheet="${esc(go)}"`);
const HCHEV = `<i class="hgo" aria-hidden="true">›</i>`;

// "Down 4:12", counting up while it lasts, as the app's timer (Text(since,
// style: .timer)); the page's script moves it on each second.
export const timerText = (ms) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const liveTimer = (since) => `<b class="htimer" data-since="${esc(String(since))}">${esc(timerText(Date.now() - since))}</b>`;

function healthVerdict(d, c, own) {
  const ps = healthProblems(d, c), top = ps[0];
  const tone = top ? top.tone : "ok";
  const pctRaw = own ? String(d.uptimePct || "").replace("%", "") : d.sites && d.sites.sum ? String(d.sites.sum.pct.toFixed(2)) : "";
  const pct = pctRaw ? `<span class="hvp"><b>${esc(pctRaw === "100.00" ? "100" : pctRaw)}<small>%</small></b><i>30 days up</i></span>` : "";
  const u = upkeepSum(d);
  const sub = top
    ? [top.since || top.detail ? (top.since ? `Down ${liveTimer(top.since)}${top.detail ? ` · ${esc(top.detail)}` : ""}` : esc(top.detail)) : "", top.note ? esc(top.note) : ""]
    : [u.ups ? `${u.ups} update${u.ups === 1 ? "" : "s"} waiting` : u.reboot ? "Reboot waiting" : "Nothing needs you", d.lastCron ? `checked <b>${esc(ago(d.lastCron))}</b>` : ""];
  const head = `<span class="hvh"><span class="d ${tone}"></span><span class="hvt">${esc(top ? top.title : "All good")}</span></span>${pct}
<span class="hvs">${sub.filter(Boolean).join("<br>")}</span>`;
  const more = ps.slice(1).map((p) => `<li><button type="button" class="hrow"${goAttr(p.go)}><span class="d ${p.tone}"></span><span class="hrt"><b>${esc(p.title)}</b>${
    p.detail ? `<small>${esc(p.detail)}</small>` : ""}</span>${p.go ? HCHEV : ""}</button></li>`).join("");
  return `<div class="hv ${tone}">${top && top.go ? `<button type="button" class="hvtop"${goAttr(top.go)}>${head}</button>` : `<div class="hvtop">${head}</div>`}${more ? `<ul class="hvl">${more}</ul>` : ""}</div>`;
}

function healthChecks(d) {
  if (!d.checks.length) return "";
  const t = d.trend || {};
  const stats = Object.fromEntries(d.checks.map((k) => [k.key, trendStats(t[k.key] || [])]));
  const rows = d.checks.map((k) => {
    const ms = k.ok ? (k.ms != null ? `${k.ms} ms` : "–") : failWord(k.full || k.detail);
    return `<button type="button" class="hck" data-ck="${esc(k.key)}" aria-expanded="false"><span class="d${k.ok ? "" : " bad"}"></span><span class="hcn">${esc(CHECK_NAME[k.key] || k.key)}</span>${
      trendChart(t[k.key] || [], "spark", `sp${k.key}-`, !k.ok) || `<span class="spark"></span>`}<span class="hcms${k.ok ? "" : " bad"}">${esc(ms)}</span>${HCHEV}</button>`;
  }).join("\n");
  const typ = d.checks.map((k) => (stats[k.key].typical != null ? String(stats[k.key].typical) : "—"));
  const who = d.checks.filter((k) => stats[k.key].fails > 0);
  const missed = who.length
    ? who.map((k) => `<b class="${!k.ok ? "bad" : stats[k.key].fails >= MISS_WARN ? "soon" : ""}">${esc(CHECK_NAME[k.key][0].toUpperCase() + CHECK_NAME[k.key].slice(1))}: ${stats[k.key].fails} missed today</b>`).join(" · ") +
      (d.checks.length > who.length ? ` · ${esc(joinNames(d.checks.filter((k) => !stats[k.key].fails).map((k) => CHECK_NAME[k.key])))} none missed` : "")
    : "none missed today";
  const respSpan = respOpen(d.trend);
  return `<p class="hlab"><span>Checks</span><span>last 24 h · tap for the chart</span></p>
<div class="hcard hchecks">${rows}
<div class="hchart" id="hchart" hidden><div class="shead"><span class="tlab">Response time</span>
<span class="mseg" role="group" aria-label="Time span">${[["2", "2 H"], ["24", "24 H"], ["7", "7 D"]].map(([v, x]) =>
  `<button type="button" data-span="${v}" aria-pressed="${v === respSpan}">${x}</button>`).join("")}</span></div>
${respRow(d)}</div>
<p class="hfoot">${typ.some((x) => x !== "—") ? `Typical <b>${esc(typ.join(" · "))} ms</b> · ` : ""}${missed}</p></div>`;
}

function healthServer(d, c) {
  const v = d.vitals;
  if (!v || !v.tiles || !v.tiles.length) return "";
  const m = v.model || {};
  const meter = (f, warn) => `<span class="hmeter${warn ? " warn" : ""}"><i style="width:${Math.round(Math.min(1, Math.max(0.02, f)) * 100)}%"></i></span>`;
  const cell = (t) => {
    const [, num = t.value, unit = ""] = String(t.value).match(/^([0-9]+(?:[.,][0-9]+)?)\s*(.*)$/) || [];
    let u = unit, extra = "";
    if (t.key === "up" && m.boot) extra = `<small>since ${esc(monthDay(m.boot * 1000, c))}</small>`;
    if (t.key === "disk" && m.disk != null) extra = meter(m.disk / 100, t.warn);
    if (t.key === "ram" && m.memTotal) { u += ` of ${(m.memTotal / 1024).toFixed(1).replace(/\.0$/, "")}`; extra = meter(m.memAvail / m.memTotal, t.warn); }
    if (t.key === "services") {
      const n = t.warn ? Math.max(1, (m.down || []).length) : 0, from = (16 - n) >> 1;
      extra = `<span class="hticks">${Array.from({ length: 16 }, (_, i) => `<i${i >= from && i < from + n ? ` class="warn"` : ""}></i>`).join("")}</span>`;
    }
    return `<div class="hsc${t.warn ? " warn" : ""}"><small class="hsl">${esc(t.label)}</small><span class="hsv"><b>${esc(num)}</b>${u ? ` ${esc(u)}` : ""}</span>${extra}</div>`;
  };
  return `<p class="hlab"><span>This server</span>${v.note ? `<span class="soon">${esc(v.note)}</span>` : `<span>${esc(c.name)}</span>`}</p>
<div class="hcard hserver${v.stale || m.stale ? " stale" : ""}">${v.tiles.map(cell).join("")}</div>`;
}

function healthDays(d, c) {
  const rows = [];
  if (d.coreDown) rows.push(`<li><span class="evd bad">${esc(monthDay(d.coreSince, c))}</span><span class="evw">Server down · ${esc(c.name)}</span><span class="evt bad">now</span></li>`);
  for (const h of d.history.slice(0, 3)) {
    rows.push(`<li class="${h.kind === "admin" ? "warnrow" : ""}"><span class="evd">${esc(h.date)}</span><span class="evw">${esc(h.what)}</span><span class="evt">${esc(h.lasted)}</span></li>`);
  }
  const pct = String(d.uptimePct || "").replace("%", "");
  return `<p class="hlab"><span>Last 30 days</span><span>${esc(pct === "100.00" ? "100" : pct)}% up</span></p>
<div class="hcard hdays"><div class="strip" aria-hidden="true">${d.days.map((s) => `<i class="${s.state === "core" ? "bad" : s.state === "admin" ? "warn" : ""}" title="${esc(s.date)}"></i>`).join("")}</div>
<p class="legend"><span>30 days ago</span><span>today</span></p>${rows.length ? `<ul class="ev">${rows.join("")}</ul>` : ""}
<p class="hfoot">${d.streakDays == null ? (d.coreDown ? "No outages before today" : "No outages yet") : `<b>${esc(String(d.streakDays))} day${d.streakDays === 1 ? "" : "s"}</b> without an outage${d.coreDown ? " before today" : ""}`}</p></div>`;
}

// The two links at the end, as the app's Health has them: Upkeep (not on a
// sites-only watcher) and Sites & servers.
function healthLinks(d, c) {
  const u = upkeepSum(d), out = [];
  if (c.kind !== "sites") {
    const line = u.boxIssue ? u.boxIssue[0].toUpperCase() + u.boxIssue.slice(1) : u.certSoon ? u.certWords : u.keySoon ? u.keyWords
      : u.ups ? `${u.ups} update${u.ups === 1 ? "" : "s"} waiting` : u.reboot ? "Reboot waiting" : "Up to date";
    out.push(`<button type="button" class="hrow" data-sheet="upkeep"><span class="d ${u.warn ? "warn" : u.ups || u.reboot ? "new" : "ok"}"></span><span class="hrt"><b>Upkeep</b><small>${esc(line)}</small></span>${HCHEV}</button>`);
  }
  const s = d.sites && d.sites.sum;
  const line = !s ? "Watch a website or server" : s.worst ? `${s.worst.name} is ${s.worst.state}` : `${s.up} of ${s.total} up`;
  out.push(`<button type="button" class="hrow" data-sheet="sites"><span class="d ${!s ? "off" : s.down ? "bad" : s.slow ? "warn" : "ok"}"></span><span class="hrt"><b>Sites &amp; servers</b><small>${esc(line)}</small></span>${HCHEV}</button>`);
  return `<div class="hcard hlinks">${out.join("")}</div>`;
}

export function healthSheet(d, c = conf()) {
  const own = c.kind !== "sites" && c.kind !== "tailscale" && c.kind !== "netbird";
  return healthVerdict(d, c, own) + (own ? healthChecks(d) + healthServer(d, c) + healthDays(d, c) : "") + healthLinks(d, c);
}

// Sites & servers: each one with its state, what it checks, its
// line and its last time; Check now asks them all this moment (POST
// /api/v1/sites/check-now with the page's cookie: nothing saved, nothing
// alerted). A row's Remove is the app's own call (DELETE /api/v1/sites); adding
// one is the app's alone (key only). The demo's are made up,
// so it has no Remove.
const siteReading = (s) => (s.state === "down" || s.ms == null ? "" : s.kind === "port" ? "open" : s.ms >= 1000 ? `${(s.ms / 1000).toFixed(1)} s` : `${Math.round(s.ms)} ms`);
const SITE_DOT = { down: "bad", slow: "warn", up: "ok" };
export function sitesSheet(d, c = conf()) {
  const list = (d.sites && d.sites.list) || [], edit = c.kind !== "demo";
  const rows = list.map((s) => `<li data-id="${esc(s.id)}" data-kind="${esc(s.kind)}"><span class="d ${SITE_DOT[s.state] || "off"}"></span><span class="hrt"><b>${esc(s.name)}</b><small>${esc(s.target)} · <span class="sline">${esc(s.line)}</span></small></span><span class="sms">${esc(siteReading(s))}</span>${
    edit ? `<button class="ghost sm srm" type="button" data-rm="${esc(s.id)}" data-name="${esc(s.name)}">Remove</button>` : ""}</li>`).join("\n");
  return `${list.length ? `<p class="hlab"><span>${list.length} of 20</span><span>checked every 5 min</span></p>
<ul class="hcard sites" id="sitelist">${rows}</ul>` : `<p class="hnone">None yet. Add a website, or a server and its port, in the app.</p>`}
<div class="sacts"><p class="emsg" id="sitemsg" role="status"></p>${list.length ? `<button class="ghost sm" type="button" id="sitecheck">Check now</button>` : ""}</div>
<p class="foot">Only whether each one answers and how fast, never what's on a page.${edit && list.length ? " Tap one to remove it." : ""}</p>`;
}

// A site's last 24 hours as one line, as the app draws it: an hour a
// point, green, amber where a slow check touches, a red mark where one
// missed (at the floor when nothing answered that hour), the lit end dot in
// the site's state color. A port check is a level line with its misses; a
// series that never moved sits at 0.55 of the height. Drawn in a 100 x 30
// box stretched to the row (the strokes don't scale, a dot is a stub).
export function siteLine(hours, state, port) {
  const hs = Array.isArray(hours) ? hours : [], n = hs.length;
  if (n < 2 || !hs.some(Boolean)) return "";
  const ms = hs.filter((h) => h && h.ms != null).map((h) => h.ms);
  const lo = ms.length ? Math.min(...ms) : 0, hi = ms.length ? Math.max(...ms) : 0, top = 4.5, bot = 25.5;
  const x = (i) => Math.round((2 + (96 * i) / (n - 1)) * 100) / 100;
  const y = (v) => Math.round((port ? 15 : v == null ? bot : hi > lo ? bot - ((bot - top) * (v - lo)) / (hi - lo) : 16.5) * 100) / 100;
  const runs = [[]];
  hs.forEach((h, i) => {
    if (h && (h.ms != null || (port && h.fail < h.n))) runs[runs.length - 1].push({ x: x(i), y: y(h.ms), slow: (h.slow || 0) > 0 });
    else if (runs[runs.length - 1].length) runs.push([]);
  });
  const ns = ' fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"';
  const dot = (p, c, w, o = "") => `<path d="M${p.x} ${p.y}h.01" stroke="${c}" stroke-width="${w}"${o}${ns}/>`;
  let fill = "", lines = "";
  for (const r of runs.filter((r) => r.length > 1)) {
    fill += `<polygon fill="url(#slg)" points="${r[0].x},30 ${r.map((p) => `${p.x},${p.y}`).join(" ")} ${r[r.length - 1].x},30"/>`;
    // Neighboring segments of one color as one stroke.
    let seg = [r[0]], col = null;
    const flush = () => { if (seg.length > 1) { const pts = seg.map((p) => `${p.x},${p.y}`).join(" "); lines += `<polyline points="${pts}" stroke="${col}" stroke-width="4" stroke-opacity=".14"${ns}/><polyline points="${pts}" stroke="${col}" stroke-width="1.3"${ns}/>`; } };
    for (let k = 1; k < r.length; k++) {
      const c = r[k - 1].slow || r[k].slow ? "#fbbf24" : "#4ade80";
      if (col && c !== col) { flush(); seg = [r[k - 1]]; }
      col = c; seg.push(r[k]);
    }
    flush();
  }
  const miss = hs.map((h, i) => (h && h.fail > 0 ? dot({ x: x(i), y: h.ms != null || port ? y(h.ms) : bot }, "#ff7a8a", 5) : "")).join("");
  let li = n - 1;
  while (li >= 0 && !hs[li]) li--;
  const e = { x: x(li), y: hs[li].ms != null || port ? y(hs[li].ms) : bot }, ec = state === "down" ? "#ff7a8a" : state === "slow" ? "#fbbf24" : "#4ade80";
  return `<span class="sitel"><svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">${fill}${lines}${miss}${dot(e, ec, 10, ' stroke-opacity=".16"')}${dot(e, ec, 5.2)}</svg></span>`;
}

// The sites-only home's card, in the map's place (as the app's):
// the count, then each one with its state, reading and 24-hour line, and at
// its foot when they were last checked and Check now (the same call as the
// sheet's: nothing saved). A tap anywhere else opens Sites & servers.
function sitesCard(d, c) {
  const s = d.sites && d.sites.sum, list = (d.sites && d.sites.list) || [];
  const tone = s && s.down ? " bad" : s && s.slow ? " warn" : "";
  const last = Math.max(0, ...list.map((x) => x.checked || 0));
  let at = "";
  try { at = last ? new Date(last).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: c.tz || "UTC" }) : ""; } catch { at = ""; }
  const rows = list.map((x) => `<li data-id="${esc(x.id)}" data-kind="${esc(x.kind)}" data-sheet="sites"><span class="d ${SITE_DOT[x.state] || "off"}"></span><span class="hrt"><b>${esc(x.name)}</b><small>${esc(x.target)}</small></span><span class="sms${
    x.state === "down" ? " bad" : x.state === "slow" ? " warn" : ""}">${x.state === "down" ? "down" : esc(siteReading(x) || "…")}</span>${siteLine(x.hours, x.state, x.kind === "port")}</li>`).join("\n");
  return `<section class="inst scard${tone}" id="sitescard" aria-label="Sites and servers">
<button type="button" class="schd" data-sheet="sites"><span class="il"><span>Sites &amp; servers</span>${s && s.total && !s.down && !s.slow ? `<span class="sall">All up</span>` : ""}</span>
${s && s.total ? `<span class="iv">${s.up}<small>/${s.total}</small></span>` : ""}</button>
${list.length ? `<svg class="slgdefs" aria-hidden="true"><defs><linearGradient id="slg" x1="0" y1="0" x2="0" y2="1"><stop offset=".15" stop-color="#4ade80" stop-opacity=".18"/><stop offset="1" stop-color="#4ade80" stop-opacity="0"/></linearGradient></defs></svg>
<ul class="shl">${rows}</ul>` : `<button type="button" class="snone" data-sheet="sites"><b>None yet</b><small>Add a website, or a server and its port. Your watcher checks each one every 5 minutes.</small><span>Add one ›</span></button>`}
<div class="scfoot"><span class="scchk" id="scchk" role="status">${at ? `Checked ${esc(at)}` : ""}</span>${list.length ? `<button class="scbtn" id="sccheck" type="button" aria-label="Check now" title="Check now">${ROUND_ARROW}</button>` : ""}</div>
</section>`;
}

function panel(id, label, value, viz, sub, tone, attrs = "", ivc = "") {
  return `<button class="inst${tone ? ` ${tone}` : ""}" type="button" id="p-${id}" data-sheet="${id}"${attrs}>
<span class="il">${label}</span><span class="iv${ivc}">${value}</span>${viz}<span class="is">${sub}</span></button>`;
}

// How long a device has been off, short enough for half a phone's width:
// "20h", "2d". pnDevices shortens the Devices list's own text the same way.
const offFor = (ts) => ago(ts).replace(/ ago$/, "").replace(/ days?$/, "d");

function panels(d, watched) {
  const out = [];
  const sitesOnly = d.notify.pub && conf().kind === "sites";

  // A sites-only watcher (1.1) has no devices, map or connection: its home
  // is the app's, the sites' card in the map's place
  // (sitesCard) and Health and Response under it. Alerts and Upkeep are in
  // the ⋯ menu.
  if (sitesOnly) {
    const s = d.sites && d.sites.sum, sp = s ? s.pct.toFixed(2) : "", ms = s ? s.avgMs : null;
    out.push(panel("uptime", "Health", s ? `${esc(sp === "100.00" ? "100" : sp)}<small>%</small>` : "—", "",
      !s ? "30 days<br>nothing to check yet" : s.worst ? `30 days<br><b class="${s.worst.state === "down" ? "bad" : "soon"}">${esc(s.worst.name)}</b> ${esc(s.worst.state)}${s.worst.since ? ` ${esc(dur(Date.now() - s.worst.since))}` : ""}`
        : `30 days<br><b>All good</b> · ${s.outages ? `${s.outages} outage${s.outages === 1 ? "" : "s"}` : "no outages"}`,
      s && s.down ? "bad" : s && s.slow ? "warn" : ""));
    out.push(`<button class="inst" type="button" id="p-resp" data-sheet="sites">
<span class="il">Response</span><span class="iv">${ms == null ? "–" : ms >= 1000 ? `${(ms / 1000).toFixed(1)}<small> s</small>` : `${ms}<small> ms</small>`}</span><span class="is">average, last check<br>every 5 minutes</span></button>`);
    return out.join("\n");
  }
  // Devices: how many are up, a dot each, and who is off. An exit node a9
  // watches is amber when it is off; a laptop that is simply closed is gray.
  if (d.devices.ok) {
    const nodes = d.devices.nodes;
    const off = nodes.filter((n) => !n.online);
    const keySoon = nodes.some((n) => n.expiryDays != null && n.expiryDays <= d.warnDays);
    const offText = off.length
      ? off.slice(0, 2).map((n) => `<b>${esc(n.name)}</b> off ${esc(offFor(n.lastSeen))}`).join("<br>") +
        (off.length > 2 ? `<br>+${off.length - 2} more` : "")
      : "all online";
    out.push(panel("devices", "Devices", `${nodes.length - off.length}<small>/${nodes.length}</small>`,
      `<span class="idots">${nodes.map((n) => `<i class="${n.online ? "" : watched.has(n.id) ? "warn" : "off"}"></i>`).join("")}</span>`,
      offText + (keySoon ? `<br><b class="soon">a device key expires soon</b>` : ""),
      off.some((n) => watched.has(n.id)) || keySoon ? "warn" : "", ` data-keysoon="${keySoon ? 1 : ""}"`));
  } else {
    // headscale out of reach: how many the box last saw, which the map draws.
    const last = d.lastKnown ? d.lastKnown.nodes.length : 0;
    out.push(panel("devices", "Devices", last ? `${last}<small> last seen</small>` : "—", "", `<b>${esc(d.devices.title)}</b>`, "warn"));
  }

  // Uptime, with the box's response time folded in (one tile, so the
  // Connection tile can be bigger): thirty days as the strip the Uptime
  // sheet draws, and the typical
  // response time over the day, far-off checks left out (see respBody). Until
  // a few hours of typical times exist, the last two hours. A cron that has
  // stopped ticking is amber here too, though the dead-man's switch pages
  // about it first; so are checks missed today, three or more (missRounds).
  const pct = String(d.uptimePct || "").replace("%", "");
  const stale = d.lastCron && Date.now() - d.lastCron > 15 * 60 * 1000;
  const outs = d.history.length;
  const dayPts = d.trend.health || [];
  const use24 = dayPts.filter((p) => p && p.avg != null).length >= 6;
  const resp = trendStats(use24 ? dayPts : samplePoints(d.recent.health || []));
  const missed = missRounds(d.trend.health || [], d.trend.derp || [], d.trend.admin || []);
  const outText = outs ? `${outs} outage${outs === 1 ? "" : "s"}` : "no outages";
  const sw = d.notify.pub && d.sites && d.sites.sum ? d.sites.sum.worst : null;
  // Health on a public watcher, as the app names it.
  out.push(panel("uptime", d.notify.pub ? "Health" : "Uptime", `${esc(pct === "100.00" ? "100" : pct)}<small>%</small>`,
    `<span class="istrip">${d.days.map((s) => `<i class="${s.state === "core" ? "bad" : s.state === "admin" ? "warn" : ""}"></i>`).join("")}</span>`,
    d.coreDown ? `<b>Down</b> ${esc(dur(Date.now() - d.coreSince))}`
      : d.adminDown ? `<b>Admin</b> down ${esc(dur(Date.now() - d.adminSince))}`
      : stale ? `<b>Last check ${esc(ago(d.lastCron))}</b>`
      // A site or server down (or slow) is Health's too, as the app has it.
      : sw ? `<b>${esc(sw.name)}</b> ${esc(sw.state)}${sw.since ? ` ${esc(dur(Date.now() - sw.since))}` : ""}`
      : resp.typical != null ? `${resp.typical} ms · ${missed >= MISS_WARN ? `<b class="soon">${missed} missed</b>` : outText}`
      : `30 days · ${outText}`,
    d.coreDown || (sw && sw.state === "down" && !d.adminDown && !stale) ? "bad" : d.adminDown || stale || sw ? "warn" : ""));

  // Connection, the width of the grid: where this device is, the exit node,
  // and where sites see it, then what the line will do and whether anything
  // leaks. The page fills both
  // in (pnConn): only it knows which device it is and its last results. Until
  // then, the network this browser reaches the internet through.
  const [org, ...where] = String(d.via || "").split(" · ");
  out.push(`<button class="inst wide" type="button" id="p-conn" data-sheet="conn">
<span class="il">Connection<span class="cexit" id="cexit"></span></span>
<span class="route" id="croute"><span class="rside"><span class="rname">${esc(org || "—")}</span><span class="rsub">${esc(d.place || where.join(" · "))}</span></span></span>
<span class="mapbar cgr"><span class="mchk" id="cgr">${["Leaks", "Stream", "FaceTime", "Zoom"].map((l) =>
    `<span class="mc"><span class="mcl">${l}</span><span class="mcv">—</span></span>`).join("")}</span></span></button>`);

  // Alerts: how many are on and where they go. Amber when nothing can reach
  // you, or when a9 is on and the box that feeds it has gone quiet.
  const n = d.notify;
  // Public: your devices (1.3.7: iPhone, iPad and Mac; it said This iPhone), while a row that is on sends to them.
  const where2 = n.pub
    ? (n.channels.app !== false && n.alerts.some((a) => a.on !== false && String(a.chan || "").split(",").includes("app")) ? ["Your devices"] : [])
    : ["push", "email", "bark"].filter((c) => n.channels[c]);
  const a9 = n.alerts.find((a) => a.id === "a9");
  const staleText = !n.boxStale || (n.pub && !n.helperOnly) ? "" : n.pub ? `${n.name || "the server"}'s helper last reported ${ago(n.boxAt)}` : `box last reported ${ago(n.boxAt)}`;
  const a9stale = !!staleText && a9 && a9.on !== false;
  // And amber when a1 (server down) can no longer break through Do Not
  // Disturb (see dndGap in index.js): one tap took that away, and nothing
  // else on the page would show it.
  // The first iPhone switched off under Bark, with another phone on, is
  // one more: a1 still breaks through, but not on that phone.
  // Public: the same two lines from who alerts reach (reachText in index.js):
  // Server down switched off, or no device that can show it (pingaling's
  // notifications off on every one: "Can't reach you", or Time Sensitive off
  // on every one that gets them); then alerts reaching nobody, or the relay
  // not answering, in place of This iPhone. Each first line fits one line
  // of the half-width tile at Extra Large text, as the personal edition's do.
  const r = n.pub && n.reach ? n.reach : null;
  const a1 = n.pub ? n.alerts.find((a) => a.id === "a1") : null;
  const dnd = n.pub
    ? (a1 && a1.on === false ? "Server down is off" : r && r.noAllow ? "Can't reach you" : r && r.noTs ? "Time Sensitive is off" : "")
    : !n.dndGap ? "" : /down is switched off/.test(n.dndGap) ? `${conf().name} down is off`
    : /won't reach/.test(n.dndGap) ? "Original iPhone off" : "No Do Not Disturb alert";
  // And amber when the last alerts' web push reached no device (pushLost in
  // index.js), in place of the line of destinations, so the tile is no taller
  // than for any other reason: two lines at Extra Large text, where "no device"
  // took three. Only while web push is on.
  const lostText = n.pub ? (r && (r.relay || r.lost)) || "" : n.pushLost ? `Push reached nobody since ${n.pushLost.since}` : "";
  const lost = n.pub || n.channels.push ? lostText : "";
  out.push(panel("alerts", "Alerts", `${n.alerts.filter((a) => a.on !== false).length}<small>/${n.alerts.length}</small>`, "",
    (dnd ? `<b>${esc(dnd)}</b><br>` : "") +
    (lost ? `<b>${esc(lost)}</b>` : where2.length ? esc(where2.join(" · ")) : `<b class="soon">nothing enabled</b>`) + (a9stale ? `<br><b>${esc(staleText)}</b>` : ""),
    !where2.length || a9stale || dnd || lost ? "warn slim" : "slim",
    ` data-stale="${esc(staleText)}"${n.barkReady ? "" : ` data-nobark="1"`}${n.barkMainOff ? ` data-nomain="1"` : ""}${lostText ? ` data-lost="${esc(lostText)}"` : ""}${
      r && r.noAllow ? ` data-noallow="1"` : ""}${r && r.noTs ? ` data-nots="1"` : ""}`));

  // Upkeep: releases, the box itself, the TLS certificate and the key this
  // page signs in with. Amber for what needs fixing (a full disk, a failed
  // service, a missed backup, an expiry); the update gradient for what only
  // waits on you (a release, a reboot).
  const { ups, certSoon, keySoon, boxIssue, reboot } = upkeepSum(d);
  // Public: one already past says so, where the count would go below 0.
  const past = (n) => d.notify.pub && n < 0;
  const clocks = [
    d.certDays == null ? "" : certSoon ? `<b class="soon">${past(d.certDays) ? "TLS expired" : `TLS ${d.certDays} d`}</b>` : `TLS ${d.certDays} d`,
    d.keyDays == null ? "" : keySoon ? `<b class="soon">${past(d.keyDays) ? "key expired" : `key ${d.keyDays} d`}</b>` : d.keyDays > 365 && d.keyAt ? `key ${new Date(d.keyAt).getUTCFullYear()}` : `key ${d.keyDays} d`,
  ].filter(Boolean).join(" · ");
  const upLine = boxIssue ? `<b class="soon">${esc(boxIssue[0].toUpperCase() + boxIssue.slice(1))}</b>`
    : reboot && ups ? `<b>Reboot due</b>` : clocks;
  out.push(panel("upkeep", "Upkeep", ups ? `${ups} update${ups === 1 ? "" : "s"}` : reboot ? "Reboot due" : "All current", "", upLine,
    certSoon || keySoon || boxIssue ? "warn slim" : ups || reboot ? "new slim" : "slim", "", " w"));

  return out.join("\n");
}

// One package in Upkeep. With an update the owner can install in one tap
// (index.js installable), an Install button under it and what it restarts;
// a bigger release says to read its notes; an install under way or just
// finished says how it went.
function versionRow(v, canInstall, x = {}) {
  const j = v.job;
  const busy = j && (j.state === "queued" || j.state === "running");
  const line = x.install ? x.install.jobLine(j) : { cls: "", text: "" };
  const button = v.update && v.oneTap && canInstall && !busy
    ? `<button class="primary vinst" type="button">Install ${esc(v.latest)}</button>` : "";
  const act = button || line.text
    ? `<div class="vact" data-pkg="${esc(v.pkg)}" data-ver="${esc(v.latest)}"${j ? ` data-job="${esc(j.id)}" data-state="${esc(j.state)}"` : ""}>${button}<span class="vstat ${line.cls}" role="status">${esc(line.text)}</span></div>`
    : "";
  // The release notes ride the end of the line about the package, small: a
  // release push opens this row (?open=upkeep&pkg=), not GitHub.
  const notes = v.notes ? ` <a class="vrel" href="${esc(v.notes)}" target="_blank" rel="noopener">Release notes ›</a>` : "";
  return `<li data-pkg="${esc(v.pkg)}"><span class="vn">${esc(v.key)}</span>
<span class="vv">${v.update ? `${esc(v.installed)} → <em>${esc(v.latest)}</em>` : esc(v.installed)}</span>
${v.update ? `<span class="badge new">update</span>` : ""}
${v.what || notes ? `<span class="vwhat">${esc(v.what || "")}${notes}</span>` : ""}
${v.byHelper ? helperUpdateHtml(v) : v.byHand ? updateHelp(v) : ""}${act}
${button && v.restarts ? `<span class="vnote">${esc(v.restarts)}</span>` : ""}
${v.update && !v.oneTap && !v.byHand ? `<span class="vnote">A bigger release than ${esc(v.installed)}: its notes want reading first, so it is installed by hand, not in one tap.</span>` : ""}
${v.update && !button && !busy && v.note ? `<span class="vnote">${esc(v.note)}</span>` : ""}</li>`;
}

// Upkeep's TLS row on a public watcher, in the app's words: the server's own
// certificate, as the phone (or a Docker watcher) last read it (POST
// /api/v1/cert), amber "renew" 14 days out, with the certificate alert's
// reason. No issuer or web server named: the watcher knows neither.
function pubCertRow(d, c) {
  const soon = d.certDays <= d.warnDays, gone = d.certDays < 0;
  const host = String(c.host || "").replace(/^https?:\/\//, "").replace(/[:/].*$/, "") || c.name;
  return `<li><span class="vn">TLS certificate</span>
<span class="vv${soon ? " warn" : ""}">${gone ? "expired" : `${esc(String(d.certDays))} days left`}</span>
${soon ? `<span class="badge warn">renew</span>` : ""}
<span class="vwhat">${esc(host)}${soon ? `. ${gone ? "Expired" : "Expires"} ${esc(usDate(d.certNotAfter))}. It usually renews by itself, so renewal may be failing.`
    : `, renews on its own. Expires ${esc(usDate(d.certNotAfter))}.`}</span></li>`;
}

// Upkeep's key row on a public watcher: the API key the watcher reads
// headscale with (state.src.hsKey), "until Oct 2027" or "12 days left", and
// near its end what lapsing costs and where it is replaced: in the app, one
// tap to its key screen (the app's open for the problem networkKey).
function pubKeyRow(d, soon, app) {
  const gone = d.keyDays < 0;
  return `<li data-pkg="key"><span class="vn">headscale API key</span>
<span class="vv${soon ? " warn" : ""}">${gone ? "expired" : d.keyDays > 365 && d.keyAt ? `until ${esc(monthYear(d.keyAt))}` : `${esc(String(d.keyDays))} days left`}</span>
${soon ? `<span class="badge warn">renew</span>` : ""}
<span class="vwhat">The key your watcher reads headscale with.${soon ? ` ${gone ? "Device alerts are paused until it's replaced" : "Device alerts pause once it lapses"}: make a new one and ${app
    ? `replace it here. <button class="vrel" type="button" data-problem="networkKey">Replace it ›</button>` : "replace it in pingaling's Settings › headscale."}` : ""}</span></li>`;
}

// How to update headscale by hand, for the two ways it
// runs: the package from its GitHub release, for the server's own
// architecture (dpkg says which; the personal edition's installer uses the same .deb),
// or its Docker image. [key, label, what to do first, the command].
export function updateSteps(version) {
  return [
    ["deb", "Package", "Back up /var/lib/headscale, then run on your server:",
      `wget -qO hs.deb "https://github.com/juanfont/headscale/releases/download/v${version}/headscale_${version}_linux_$(dpkg --print-architecture).deb" && sudo apt install ./hs.deb`],
    ["docker", "Docker", `Back up headscale's data folder, set its image to headscale/headscale:${version} in your compose file, then run next to it:`,
      "docker compose pull && docker compose up -d"],
  ];
}

// Under a headscale update on a public watcher: what's new in it (the
// notes a5 kept), then "Install it yourself", Package or Docker, each
// command with Copy (the app's own copy in the app).
// The helper's one command and one-tap Install come with the helper.
function updateHelp(v) {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(v.latest)) return "";
  const news = v.news && v.news.length
    ? `<span class="vnew"><b>What's new in ${esc(v.latest)}</b>${v.news.map((t) => `<span>${esc(t)}</span>`).join("")}</span>\n` : "";
  const steps = v.steps || updateSteps(v.latest);
  return `${news}<span class="vcmd"><span class="vcl">Install it yourself</span>
${steps.length > 1 ? `<span class="mseg" role="group" aria-label="How ${esc(v.key)} runs">${steps.map(([k, label], i) => `<button type="button" data-way="${k}" aria-pressed="${i === 0}">${label}</button>`).join("")}</span>` : ""}
${steps.map(([k, , first, cmd], i) => `<span class="vway" data-way="${k}"${i ? " hidden" : ""}><span class="vnote">${esc(first)}</span><span class="cmd"><code>${esc(cmd)}</code><button class="ghost sm vcopy" type="button">Copy</button></span></span>`).join("\n")}</span>
`;
}

// headscale's row with the helper's update command (helper 1.1.0;
// index.js withHelperUpdate): what's new, then the one command to copy in
// place of "Install it yourself", what it does, and how the last update or
// rollback went (amber when it failed).
function helperUpdateHtml(v) {
  const h = v.byHelper;
  const news = h.command && v.news && v.news.length
    ? `<span class="vnew"><b>What's new in ${esc(v.latest)}</b>${v.news.map((t) => `<span>${esc(t)}</span>`).join("")}</span>\n` : "";
  const cmd = h.command ? `<span class="vcmd"><span class="vcl">Update with the helper on ${esc(h.host)}</span>
<span class="cmd"><code>${esc(h.command)}</code><button class="ghost sm vcopy" type="button">Copy</button></span>
<span class="vnote">${esc(h.what)}</span></span>
` : "";
  const last = h.last ? `<span class="vnote${h.last.warn ? " warn" : ""}" data-last="update">${esc(h.last.line)}</span>\n` : "";
  return `${news}${cmd}${last}`;
}

// Package or Docker, and Copy (updateHelp), delegated: in the app Copy goes
// through the bridge's copy (IN_APP_JS puts it under navigator.clipboard).
const UPKEEP_PUB_JS = `
document.addEventListener('click',(e)=>{
  const w=e.target.closest('.vcmd .mseg button');
  if(w){
    const c=w.closest('.vcmd');
    c.querySelectorAll('.mseg button').forEach((b)=>b.setAttribute('aria-pressed',String(b===w)));
    c.querySelectorAll('.vway').forEach((x)=>{x.hidden=x.dataset.way!==w.dataset.way});
    return;
  }
  const b=e.target.closest('.vcopy');if(!b)return;
  const t=b.parentNode.querySelector('code').textContent;
  Promise.resolve().then(()=>navigator.clipboard.writeText(t))
    .then(()=>{b.textContent='Copied ✓';setTimeout(()=>{b.textContent='Copy'},2000)},()=>{});
});
`;

// Built-in tag suggestions (1.0.7), grouped by what they say about a device.
// Generic words only, no carriers or brands of service. Each group's chips
// wear one palette color (TAG_COLORS in index.js). Home is a place, so it
// sits under Place alone, not under Role too. A suggestion becomes a tag the
// first time it is saved on a device; the user's own tags are never renamed
// or removed, and one that matches a suggestion (MacOS for macOS) shows in
// its group in its own spelling and color.
export const TAG_GROUPS = [
  ["Device", "#22a6dd", ["iPhone", "iPad", "Mac", "Apple TV", "PC", "Server", "VPS", "NAS", "Router", "Mini server"]],
  ["OS", "#aaa5dc", ["iOS", "iPadOS", "macOS", "tvOS", "Linux", "Windows", "Android"]],
  ["Role", "#5ef1f5", ["Exit node", "Subnet router", "DNS", "Media", "Backup", "Work"]],
  ["Network", "#f2f6ff", ["Residential", "Cloud", "Cellular", "Dynamic IP", "Static IP"]],
  ["Place", "#409a8c", ["Home", "Office", "Travel"]],
];

// The public cockpit's own pieces (1.0.7). String.raw like MAP_JS: no
// backtick and no dollar-brace in it.
const PUB_PAGE_JS = String.raw`
/* ------------------------------------------------------- the header's name */
// The network's own name, or pingaling, on one line: a long one steps down
// to 80% of its size, and one still too long wraps onto two lines, balanced,
// at full size (smaller only where two lines don't hold it); never cut short
// or ended with "…". Again when the width, the text size or the fonts change.
function headFit(){
  const m=el('mark');if(!m)return;
  m.classList.remove('two');m.style.removeProperty('--mf');
  let f=1;
  while(m.scrollWidth>m.clientWidth+.5&&f>.8){f=Math.round((f-.05)*100)/100;m.style.setProperty('--mf',f)}
  if(m.scrollWidth<=m.clientWidth+.5)return;
  m.style.removeProperty('--mf');m.classList.add('two');f=1;
  const lines=()=>{const cs=getComputedStyle(m);return (m.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom))/parseFloat(cs.lineHeight)};
  while(lines()>2.2&&f>.6){f=Math.round((f-.05)*100)/100;m.style.setProperty('--mf',f)}
}
headFit();
{const hd=document.querySelector('header');
  if(hd&&'ResizeObserver' in window)new ResizeObserver(()=>requestAnimationFrame(headFit)).observe(hd);
  else addEventListener('resize',headFit)}
if(document.fonts)document.fonts.ready.then(headFit);
addEventListener('pingaling',(e)=>{if(e.detail&&e.detail.type==='textSize')requestAnimationFrame(headFit)});

/* ------------------------------------------------- the sites-only home */
// The card's Check now: the sheet's call (nothing saved), its rows and the
// line at its foot take the answer. A tap anywhere else opens the sheet.
// Not a .chk: those run the server's checks (checkNow).
{const b=el('sccheck');if(b)b.addEventListener('click',async(e)=>{
  e.stopPropagation();if(b.disabled)return;
  const t=el('scchk');b.disabled=true;t.textContent='Checking…';
  try{
    const r=await fetch('/api/v1/sites/check-now',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    if(r.status===401){location.reload();return}
    if(!r.ok)throw new Error('HTTP '+r.status);
    const j=await r.json();
    (j.sites||[]).forEach((s)=>{
      const li=document.querySelector('#sitescard li[data-id="'+s.id+'"]');if(!li)return;
      li.querySelector('.d').className='d '+({down:'bad',slow:'warn',up:'ok'}[s.state]||'off');
      const m=li.querySelector('.sms');m.className='sms'+(s.state==='down'?' bad':s.state==='slow'?' warn':'');
      m.textContent=s.state==='down'?'down':s.ms==null?'…':li.dataset.kind==='port'?'open':s.ms>=1000?(s.ms/1000).toFixed(1)+' s':s.ms+' ms';
    });
    t.textContent='Checked just now · '+j.up+' of '+j.total+' up'+(j.down?' · '+j.down+' down':'');
  }catch(e){t.textContent="Couldn't check: "+e.message}
  b.disabled=false;
})}

/* ---------------------------------------------------- the live timer */
// Health's "Down 4:12" counts up each second while it lasts (timerText).
setInterval(()=>{document.querySelectorAll('.htimer').forEach((b)=>{
  const t=Math.max(0,Math.floor((Date.now()-Number(b.dataset.since))/1000)),h=Math.floor(t/3600),m=Math.floor(t%3600/60),s=String(t%60).padStart(2,'0');
  b.textContent=h?h+':'+String(m).padStart(2,'0')+':'+s:m+':'+s})},1000);

/* ------------------------------------------------- Health and Sites (1.1) */
// A check's row opens the response-time chart under it, and again closes
// it; the verdict's row for a check opens that one. One chart, moved to the
// row asked for.
{const hc=el('hchart');
  const ckOpen=(k,toggle)=>{
    const row=document.querySelector('.hck[data-ck="'+k+'"]');if(!hc||!row)return;
    const on=!(toggle&&row.getAttribute('aria-expanded')==='true');
    document.querySelectorAll('.hck').forEach((r)=>r.setAttribute('aria-expanded','false'));
    if(on){row.after(hc);row.setAttribute('aria-expanded','true')}
    hc.hidden=!on;
    if(on&&!toggle)setTimeout(()=>row.scrollIntoView({block:'start',behavior:'smooth'}),60);
  };
  document.addEventListener('click',(e)=>{const t=e.target.closest('[data-ck]');if(t)ckOpen(t.dataset.ck,t.classList.contains('hck'))});
}
// Sites & servers' Check now: every one asked this moment (the app's own
// call, with this page's cookie). Nothing is saved and nothing alerts; the
// 5-minute checks stay the record.
{const b=el('sitecheck');if(b)b.addEventListener('click',async()=>{
  b.disabled=true;say('sitemsg','Checking…');
  try{
    const r=await fetch('/api/v1/sites/check-now',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    if(r.status===401){location.reload();return}
    if(!r.ok)throw new Error('HTTP '+r.status);
    const j=await r.json();
    (j.sites||[]).forEach((s)=>{
      const li=document.querySelector('#sitelist li[data-id="'+s.id+'"]');if(!li)return;
      li.querySelector('.d').className='d '+({down:'bad',slow:'warn',up:'ok'}[s.state]||'off');
      li.querySelector('.sline').textContent=s.line;
      li.querySelector('.sms').textContent=s.state==='down'?'':li.dataset.kind==='port'?'open':s.ms>=1000?(s.ms/1000).toFixed(1)+' s':s.ms+' ms';
    });
    say('sitemsg','Checked just now · '+j.up+' of '+j.total+' up'+(j.down?' · '+j.down+' down':''),!!j.down);
  }catch(e){say('sitemsg',"Couldn't check: "+e.message,true)}
  b.disabled=false;
})}
// A row's Remove: the app's own call with this page's cookie; then the list
// again, the sheet open.
{const list=el('sitelist');
  const call=async(m,u,body)=>{
    const r=await fetch(u,body?{method:m,headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{method:m});
    if(r.ok){location.replace('/?open=sites');return}
    const j=await r.json().catch(()=>null);throw new Error((j&&j.error&&j.error.message)||'HTTP '+r.status)};
  if(list)list.addEventListener('click',async(e)=>{
    const rm=e.target.closest('[data-rm]');
    if(!rm){const li=e.target.closest('li');if(li&&li.querySelector('.srm'))li.classList.toggle('on');return}
    if(!confirm('Remove '+rm.dataset.name+'? Its checks and alerts stop.'))return;
    rm.disabled=true;
    try{await call('DELETE','/api/v1/sites/'+encodeURIComponent(rm.dataset.rm))}
    catch(err){say('sitemsg',err.message,true);rm.disabled=false}
  });
}

/* --------------------------------------------------- the demo's outage */
// A demo watcher only (App Review), the ⋯ menu's item: Server down through
// the real relay, and back by itself (POST /api/v1/demo/outage). What it
// says shows under the demo line, since the menu closes.
{const b=el('demoout');if(b)b.addEventListener('click',async()=>{
  b.disabled=true;say('demomsg','');
  let why='';
  try{
    const r=await fetch('/api/v1/demo/outage',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    if(!r.ok){const j=await r.json().catch(()=>null);why=(j&&j.error&&j.error.message)||'';throw new Error(why)}
    say('demomsg','Server down is on its way. Back online in about 2 minutes.');
  }catch(_){say('demomsg',why||"Couldn't start it. Try again in a minute.",true)}
  setTimeout(()=>{b.disabled=false},5000);
})}

/* ------------------------------------------------- tags, grouped */
// The picker (devPaintPicker) in groups: the user's own tags first, then
// the built-in suggestions by type (TAG_GROUPS). A user's tag that matches a
// suggestion, letters and digits only and any case, stands in for it there.
const tagKey=(t)=>String(t).toLowerCase().replace(/[^a-z0-9]/g,'');
function tagGroups(){
  const own=new Map(TAGDATA.tags.map((t)=>[tagKey(t.name),t])),used=new Set();
  const groups=TAGSUG.map(([label,color,names])=>[label,names.map((n)=>{
    const t=own.get(tagKey(n));if(t){used.add(t.name);return {name:t.name}}
    return {name:n,color,isNew:true};
  })]);
  const mine=TAGDATA.tags.filter((t)=>!used.has(t.name)).map((t)=>({name:t.name}));
  return (mine.length?[['Yours',mine]]:[]).concat(groups);
}
// Suggestions picked for this device become tags first (savetag), in their
// group's color; then the device's tags are saved as before.
async function tagsMade(){
  for(const c of el('devtagpick').querySelectorAll('.chip.on[data-new]')){
    const r=await devPost({action:'savetag',tag:c.firstChild.nodeValue,color:c.dataset.c});
    TAGDATA.tags=r.tags;TAGDATA.nodes=r.nodes;
  }
}
`;

// Upkeep, most important first. Tier 0 is broken and wants fixing
// (amber), 1 waits on you
// (an update, an install, a reboot), 2 is fine. Within a tier, by how much
// stops if it fails: the tailnet itself, the front door and its certificate,
// the exit node, the way back after a lost box, then what only the admin
// side uses, then Ubuntu's own updates, which mostly install themselves.
const UPKEEP_ORDER = ["services", "disk", "headscale", "helper", "caddy", "cert", "tailscale", "backup", "reboot", "key", "headplane", "docker", "updates"];
function upkeepOrder(rows) {
  const rank = (id) => (UPKEEP_ORDER.includes(id) ? UPKEEP_ORDER.indexOf(id) : UPKEEP_ORDER.length);
  return rows.slice().sort((a, b) => a.tier - b.tier || rank(a.id) - rank(b.id)).map((r) => r.html).join("\n");
}

// The app icon's badge and the offline copy (SW_JS in index.js), on the page's
// side. The count is what came in since you last looked, so looking clears
// it; signing out takes the offline copy with it.
const APP_JS = `function badgeClear(){
  try{if(navigator.clearAppBadge)navigator.clearAppBadge().catch(()=>{})}catch(_){}
  try{if('caches' in window)caches.open('sp-badge').then((c)=>c.delete('/n')).catch(()=>{})}catch(_){}
}
badgeClear();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')badgeClear()});
document.querySelectorAll('form[action="/logout"]').forEach((f)=>f.addEventListener('submit',(e)=>{
  if(!('caches' in window))return;
  e.preventDefault();
  caches.delete('sp-page').catch(()=>{}).finally(()=>f.submit());
}));
// A push's tap lands on /?open=<sheet> (sheetUrl in index.js), with &dev= for a
// device or &pkg= for a package: that sheet opens, its row in view once the
// sheet has slid up. Read once and cleared, so a reload or the offline copy
// does not open it again.
{const q=new URLSearchParams(location.search),o=q.get('open')||'';
  if(location.search){try{history.replaceState(null,'',location.pathname)}catch(_){}}
  if(/^[a-z]+$/.test(o)&&el('sheet-'+o)){
    openSheet(o);
    const dev=q.get('dev'),pkg=q.get('pkg');
    const row=o==='devices'&&dev?devRows().find((r)=>r.dataset.id===dev):
      o==='upkeep'&&pkg?[...document.querySelectorAll('#vers>li')].find((r)=>r.dataset.pkg===pkg):null;
    if(row&&o==='devices')devShow(row);
    if(row)setTimeout(()=>row.scrollIntoView({block:'center',behavior:'smooth'}),360);
  }
}
`;

// Off the tailnet without the offprobes extra: no look is taken, so the
// Connection sheet's line under the route stays empty. offPaint is today's.
const OFF_STUB = String.raw`function offPaint(t,cls){
  const p=el('connwhy');if(!p)return;
  p.textContent=t||'';p.className='connwhy'+(t&&cls?' '+cls:'');
}
function offCheck(){}
`;

// Off the tailnet on a public watcher: the same look as the
// offprobes extra's, at the watcher (/nettest?o=), the user's own server
// ({host}/derp/probe, none for a Tailscale tailnet) and the relay's ping
// (RELAY, /v1/ping) in place of the outside services, with UDP from
// netProbe's Cloudflare STUN gather. SNAME is the server's name.
// String.raw like MAP_JS: no backtick and no dollar-brace in it.
const OFF_JS_PUB = String.raw`/* -------------------------------------------------------- off the tailnet */
let offRun=null;
// 1 when it answered, 0 refused at once, -1 no answer in 5 s.
function offReach(u,o){
  return new Promise((res)=>{
    const c=new AbortController(),t=setTimeout(()=>c.abort(),5000);
    fetch(u,Object.assign({cache:'no-store',signal:c.signal},o)).then(()=>res(1),()=>res(c.signal.aborted?-1:0)).finally(()=>clearTimeout(t));
  });
}
// null when the line does not apply; {say} when it is known without a look
// ('' for too unsure to say); else what offProbe needs.
function offNow(){
  const cut=!!OFFLINE_AT||netFails>=2,mine=devRows().find((r)=>r.dataset.id===thisDev());
  if(!cut&&!(typeof pnExit==='function'&&pnExit()==='Off the tailnet'))return null;
  const st={cut,x:!!(mine&&mine.dataset.x),fresh:!cut&&Date.now()-devAt<60*1000};
  if(cut)return navigator.onLine===false?{say:''}:st;
  if(!st.fresh)return {say:''};
  const ns=nodesNow(),me=ns.find((n)=>n.me),m=viaMatch(ns);
  if(m&&m!=='self'){
    if((me&&me.asn&&me.asn===m.asn)||ns.some((n)=>!n.exit&&VIAIDS.indexOf(n.id)>=0))return {say:''};
    return {say:'Traffic still goes out through '+m.name+', but this device lost its link to '+SNAME+'.',bad:true};
  }
  if(!m&&ns.some((n)=>n.exit&&n.on&&n.asn&&n.asn===String(DEVNET.asn)&&n.asn!==(me&&me.asn)))return {say:''};
  return st;
}
async function offProbe(st){
  const nc={mode:'no-cors'},host=(el('nettest')&&el('nettest').dataset.host)||'';
  const [w,s,p,u]=await Promise.all([offReach('/nettest?o='+Date.now()),host?offReach(host+'/derp/probe',nc):null,
    offReach(RELAY+'/v1/ping',nc),netProbe()]);
  return {cut:st.cut,fresh:st.fresh,x:st.x,w,s,p,udp:u?u.udp:null};
}
// The line for what the look found, '' when unsure. Cut off from the
// watcher, it speaks only when neither the watcher nor the server answers:
// the relay out too means nothing gets out (a sign-in page, an exit node
// with no way to it, or a link with nothing behind it); the relay in means
// the server is blocked here.
function offSay(r){
  if(r.cut){
    if(r.w===1||r.s===1)return '';
    if(r.p!==1)return 'Nothing gets out on this network yet. If it is Wi-Fi with a sign-in page, open Safari to sign in'+
      (r.x?', or turn off the exit node to check.':'.');
  }else if(!r.fresh)return '';
  if(r.s!=null&&r.s!==1)
    return (r.s===-1?SNAME+' does not answer on this network':'This network blocks '+SNAME)+'; the rest of the internet works.';
  return r.udp===false?(r.s===1?SNAME+' answers, but UDP is blocked':'UDP is blocked here')+': Tailscale should still connect over 443, a little slower.'
    :'Everything Tailscale needs gets through here: reopen Tailscale.';
}
function offPaint(t,cls){
  const p=el('connwhy');if(!p)return;
  p.textContent=t||'';p.className='connwhy'+(t&&cls?' '+cls:'');
}
function offCheck(){
  const st=offNow();
  if(!st||st.say!=null){offPaint(st&&st.say,st&&st.bad?'bad':'');return}
  offPaint('');
  if(offRun)return;
  offRun=offProbe(st).then((r)=>{
    const t=offNow()?offSay(r):'';
    offPaint(t,t.indexOf('Everything')===0?'':'bad');
  }).catch(()=>offPaint('')).then(()=>{offRun=null});
}
`;

// The network map (MAP_JS below the page). String.raw, so the script keeps its
// own escapes; it holds no backtick and no dollar-brace.
const MAP_JS_A = String.raw`/* --------------------------------------------------------------------- map */
// The tailnet on a map, in one of four styles: h hybrid, a map, b radar,
// c stars (MAP_VIEWS), all in the same frame. Each device the box has placed is drawn at its geo-IP
// city: the mothership bright, a line from every device on the tailnet to
// it, THIS DEVICE pulsing white, the route to the exit node it is using in
// teal, and a device off the tailnet hollow (amber when a9 watches it).
// Devices within a few miles of each other would sit on one spot, so the map
// draws them once and again in a magnifier; the radar and the stars spread
// them instead. Redrawn when the Devices list refreshes, the style changes
// or the card resizes, and only when something it draws has changed. A fault
// in here must never reach the rest of the page, whose one script this is.
const MAPWATER=[[46.75,-92.1,46.66,-91.1,46.58,-90.4,46.87,-89.4,46.95,-88.9,47.47,-87.9,47.0,-88.2,46.55,-87.4,46.45,-86.65,46.68,-85.98,46.77,-84.96,46.5,-84.4,46.95,-84.65,47.95,-84.9,48.6,-86.3,48.8,-87.6,48.45,-89.2,47.95,-89.65,47.5,-90.9,46.95,-91.8],[41.61,-87.3,41.68,-87.0,41.72,-86.85,42.1,-86.48,42.8,-86.2,43.6,-86.47,44.3,-86.3,44.8,-86.05,45.1,-85.6,45.35,-85.35,45.75,-84.85,45.9,-84.75,45.95,-85.3,46.0,-85.95,45.95,-86.3,45.7,-86.6,45.25,-86.95,44.8,-87.3,44.4,-87.5,43.8,-87.72,43.0,-87.88,42.5,-87.8,42.3,-87.83,42.1,-87.68,41.95,-87.63,41.88,-87.61,41.8,-87.58,41.72,-87.52,41.66,-87.44],[44.52,-88.02,44.9,-87.83,45.1,-87.6,45.5,-87.35,45.75,-87.05,45.7,-86.9,45.3,-87.0,44.85,-87.45,44.6,-87.8],[43.0,-82.42,43.5,-82.55,44.0,-82.95,43.85,-83.35,43.6,-83.9,43.9,-83.95,44.25,-83.5,44.75,-83.3,45.1,-83.4,45.45,-83.8,45.75,-84.3,45.85,-84.6,46.1,-84.0,46.25,-83.0,46.2,-81.8,45.6,-81.7,45.25,-81.65,44.8,-81.3,44.5,-81.4,44.0,-81.7,43.4,-81.72,43.0,-82.1],[45.25,-81.55,45.95,-81.3,46.0,-80.7,45.4,-80.05,44.8,-79.9,44.55,-80.3,44.75,-81.1],[41.72,-83.45,41.5,-82.7,41.45,-81.9,41.6,-81.3,41.9,-80.5,42.25,-79.8,42.55,-79.1,42.85,-78.9,42.88,-79.25,42.8,-80.1,42.6,-80.4,42.65,-81.1,42.4,-81.8,42.1,-82.4,41.98,-83.1],[43.25,-79.75,43.6,-79.4,43.85,-78.8,43.95,-77.9,43.9,-77.2,44.1,-76.5,44.2,-76.2,43.9,-76.15,43.5,-76.2,43.3,-76.8,43.3,-77.6,43.35,-78.4,43.25,-79.1],[24.0,-80.4,25.2,-80.35,25.8,-80.13,26.7,-80.03,27.5,-80.3,28.4,-80.6,29.2,-81.0,30.4,-81.4,31.1,-81.35,32.0,-80.85,32.75,-79.9,33.2,-79.2,33.85,-78.5,34.2,-77.8,34.55,-77.2,34.65,-76.55,35.2,-75.55,35.9,-75.6,36.55,-75.85,36.95,-76.0,37.1,-76.3,37.6,-76.35,38.3,-76.35,38.9,-76.45,39.45,-76.1,39.3,-75.95,38.6,-76.1,37.9,-75.9,37.2,-75.95,37.6,-75.6,38.0,-75.25,38.45,-75.05,38.8,-75.1,39.1,-75.3,39.5,-75.5,39.2,-75.05,38.95,-74.9,39.4,-74.4,40.1,-74.03,40.5,-74.0,40.58,-73.9,40.6,-73.5,40.75,-72.8,41.07,-71.86,41.3,-71.8,41.45,-71.4,41.5,-71.1,41.55,-70.6,41.55,-70.0,42.05,-70.2,42.0,-70.6,42.4,-70.95,42.6,-70.7,43.0,-70.75,43.6,-70.2,44.0,-69.5,44.35,-68.2,44.8,-67.0,45.1,-66.9,45.1,-60.0,24.0,-60.0],[24.0,-97.6,25.95,-97.15,26.6,-97.3,27.8,-97.1,28.4,-96.4,28.7,-95.9,28.95,-95.3,29.3,-94.8,29.7,-93.9,29.75,-93.4,29.6,-92.5,29.55,-91.5,29.2,-90.6,29.0,-89.4,30.2,-89.6,30.35,-89.3,30.4,-88.5,30.25,-88.12,30.7,-88.0,30.3,-87.8,30.3,-87.3,30.4,-86.5,30.25,-85.9,29.9,-85.4,29.65,-85.1,29.95,-84.4,30.05,-83.95,29.7,-83.45,29.1,-82.8,28.0,-82.8,27.3,-82.55,26.6,-82.2,26.1,-81.8,25.3,-81.15,25.1,-80.8,24.0,-81.0],[48.4,-124.75,47.9,-124.65,46.9,-124.15,46.25,-124.05,45.5,-123.95,44.6,-124.05,43.4,-124.3,42.0,-124.25,40.45,-124.4,39.4,-123.8,38.3,-123.05,37.8,-122.5,37.2,-122.4,36.6,-121.9,36.3,-121.9,35.6,-121.25,34.6,-120.65,34.45,-120.0,34.0,-118.8,33.75,-118.4,33.45,-117.7,32.7,-117.2,32.5,-117.12,31.0,-116.5,28.0,-114.5,24.0,-112.0,24.0,-135.0,50.0,-135.0,50.0,-125.5]];
const MAPVS=['h','a','b','c'],MAPNAMES={h:'Hybrid',a:'Map',b:'Radar',c:'Stars'};
const mapcard=el('mapcard'),mapsvg=el('map'),msweep=el('msweep'),mdots=el('mdots');
const RAD=Math.PI/180,f1=(v)=>Math.round(v*10)/10;
const mapEsc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let mapSig='';
// Where each device was last drawn, for a tap on the map (mapTap).
let mapHits=[];
// The latency pills drawn so far, and what else they keep off (the stars set
// it: dots and the mothership's name). Both reset with every draw.
// latPills: the pills latLink has placed, drawn by each map after all its
// lines, so no line drawn later runs across one.
let latPlaced=[],latAvoid=[],latPills='';
const hit=(a,b)=>a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0;

function gdist(a,b){
  const p1=a.lat*RAD,p2=b.lat*RAD,dp=p2-p1,dl=(b.lon-a.lon)*RAD;
  const h=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 7917.6*Math.asin(Math.min(1,Math.sqrt(h)));
}
function gbear(a,b){
  const p1=a.lat*RAD,p2=b.lat*RAD,dl=(b.lon-a.lon)*RAD;
  return Math.atan2(Math.sin(dl)*Math.cos(p2),Math.cos(p1)*Math.sin(p2)-Math.sin(p1)*Math.cos(p2)*Math.cos(dl));
}
const avg=(g)=>({x:g.reduce((s,p)=>s+p.x,0)/g.length,y:g.reduce((s,p)=>s+p.y,0)/g.length});
function curve(a,b,k){
  const mx=(a.x+b.x)/2,my=(a.y+b.y)/2,dx=b.x-a.x,dy=b.y-a.y;
  return 'M'+f1(a.x)+','+f1(a.y)+' Q'+f1(mx+dy*k)+','+f1(my-dx*k)+' '+f1(b.x)+','+f1(b.y);
}
const line=(a,b,cls)=>'<path d="M'+f1(a.x)+','+f1(a.y)+' L'+f1(b.x)+','+f1(b.y)+'" class="'+cls+'"/>';
const link=(d)=>'<path d="'+d+'" class="lnk"/><path d="'+d+'" class="flow"/>';
// A line to the mothership, with how its devices answer the box: the round
// trip on a pill at the line's middle (one figure, or the range for a group),
// and the line dashed and still, in amber, when every one of them goes
// through the relay rather than direct. k is the curve's bend;
// 0 draws it straight. nopill: true, no pill; 2, a pill only where it has
// a clear spot (the magnifier lists the same figures). The pill goes to
// latPills, for the map to draw over every line.
function latLink(a,b,k,members,nopill){
  const m=members.filter((n)=>n.on&&n.ms!=null),relay=m.length>0&&m.every((n)=>n.relay);
  const mx=(a.x+b.x)/2,my=(a.y+b.y)/2,dx=b.x-a.x,dy=b.y-a.y,cx=mx+dy*k,cy=my-dx*k;
  const d='M'+f1(a.x)+','+f1(a.y)+' Q'+f1(cx)+','+f1(cy)+' '+f1(b.x)+','+f1(b.y);
  let s=relay?'<path d="'+d+'" class="lnk relay"/>':link(d);
  if(m.length&&nopill!==true){
    const lo=Math.min(...m.map((n)=>n.ms)),hi=Math.max(...m.map((n)=>n.ms));
    const t=lo===hi?lo+' ms':lo+'–'+hi+' ms',w=t.length*5.6+10;
    // The middle of the line, or the nearest spot along it (then just beside
    // it) that no other pill and nothing in latAvoid covers.
    const at=(u,o)=>{const v=1-u,x=v*v*a.x+2*v*u*cx+u*u*b.x,y=v*v*a.y+2*v*u*cy+u*u*b.y,l=Math.hypot(dx,dy)||1;
      return {x:x-dy/l*o,y:y+dx/l*o}};
    let px,py,bp=1e9;
    for(const o of [0,13,-13,24,-24])for(const u of [.5,.4,.6,.3,.7,.22,.78,.15,.85]){
      const q=at(u,o),r={x0:q.x-w/2-2,x1:q.x+w/2+2,y0:q.y-9.5,y1:q.y+9.5};
      const pen=latPlaced.concat(latAvoid).filter((z)=>hit(r,z)).length*10+Math.abs(u-.5)+Math.abs(o)/13;
      if(pen<bp){bp=pen;px=q.x;py=q.y}
      if(!pen)break;
    }
    if(nopill===2&&bp>=10)return s;
    latPlaced.push({x0:px-w/2-2,x1:px+w/2+2,y0:py-9.5,y1:py+9.5});
    latPills+='<g class="lat'+(relay?' relay':'')+'"><rect x="'+f1(px-w/2)+'" y="'+f1(py-7.5)+'" width="'+f1(w)+'" height="15" rx="7.5"/>'+
      '<text x="'+f1(px)+'" y="'+f1(py+3.2)+'" class="mid">'+t+'</text></g>';
  }
  return s;
}
// Boxes along a line from a to b (bend k, as curve() and latLink draw it),
// for names and captions to keep off: every 6 px, none within 10 px of an
// end, where a name beside its own dot always meets its own line. ln names
// the line: labels() counts each line crossed once, and less than a name.
function lineBoxes(a,b,k,ln){
  const mx=(a.x+b.x)/2,my=(a.y+b.y)/2,dx=b.x-a.x,dy=b.y-a.y,cx=mx+dy*k,cy=my-dx*k,n=Math.ceil(Math.hypot(dx,dy)/6),out=[];
  for(let i=1;i<n;i++){
    const u=i/n,v=1-u,x=v*v*a.x+2*v*u*cx+u*u*b.x,y=v*v*a.y+2*v*u*cy+u*u*b.y;
    if(Math.hypot(x-a.x,y-a.y)>=10&&Math.hypot(x-b.x,y-b.y)>=10)out.push({x0:x-1.5,x1:x+1.5,y0:y-1.5,y1:y+1.5,ln});
  }
  return out;
}
// Points closer than d on screen, as groups (single linkage).
function groups(pts,d){
  const up=pts.map((p,i)=>i),find=(i)=>up[i]===i?i:(up[i]=find(up[i]));
  for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++)
    if(Math.hypot(pts[i].x-pts[j].x,pts[i].y-pts[j].y)<d)up[find(i)]=find(j);
  const m=new Map();pts.forEach((p,i)=>{const k=find(i);if(!m.has(k))m.set(k,[]);m.get(k).push(p)});
  return [...m.values()];
}
// Nudges points apart until none is closer than d; two on one spot part at an angle.
function spread(pts,d,rounds){
  for(let k=0;k<rounds;k++){
    let moved=false;
    for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++){
      const a=pts[i],b=pts[j];let dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy);
      if(l>=d)continue;
      if(l<.01){dx=Math.cos(i*2.4+j*1.3);dy=Math.sin(i*2.4+j*1.3);l=1}
      const p=(d-l)/2/l;a.x-=dx*p;a.y-=dy*p;b.x+=dx*p;b.y+=dy*p;moved=true;
    }
    if(!moved)break;
  }
}
// Equirectangular, scaled about the middle latitude and fitted to box, never
// zoomed in past minSpan degrees of latitude.
function proj(pts,box,minSpan){
  let a0=90,a1=-90,o0=180,o1=-180;
  pts.forEach((p)=>{a0=Math.min(a0,p.lat);a1=Math.max(a1,p.lat);o0=Math.min(o0,p.lon);o1=Math.max(o1,p.lon)});
  const mlat=(a0+a1)/2,mlon=(o0+o1)/2,k=Math.cos(mlat*RAD),w=box.x1-box.x0,h=box.y1-box.y0;
  const s=Math.min(w/Math.max((o1-o0)*k,1e-6),h/Math.max(a1-a0,1e-6),h/minSpan);
  const cx=(box.x0+box.x1)/2,cy=(box.y0+box.y1)/2;
  return {s,xy:(lat,lon)=>({x:cx+(lon-mlon)*k*s,y:cy-(lat-mlat)*s}),ll:(x,y)=>({lat:mlat-(y-cy)/s,lon:mlon+(x-cx)/(k*s)})};
}
// Bounds grown by a share of their span, and never less than m degrees a side.
function pad(pts,f,m){
  let a0=90,a1=-90,o0=180,o1=-180;
  pts.forEach((p)=>{a0=Math.min(a0,p.lat);a1=Math.max(a1,p.lat);o0=Math.min(o0,p.lon);o1=Math.max(o1,p.lon)});
  const da=Math.max(m,(a1-a0)*f),dl=Math.max(m,(o1-o0)*f);
  return [{lat:a0-da,lon:o0-dl},{lat:a1+da,lon:o1+dl}];
}
// Land as dots: a dot pattern with the lakes and seas cut out of it, and
// their shores traced. The outlines cover the lower 48, the Great Lakes and
// the coasts round them, so a frame that reaches much past that draws no
// land rather than wrong land.
function landLayer(P,W,H,id,step,r,cls){
  const tl=P.ll(0,0),br=P.ll(W,H);
  if(tl.lat>54||br.lat<22||tl.lon<-130||br.lon>-60)return '';
  let d='';
  MAPWATER.forEach((w)=>{
    for(let i=0;i<w.length;i+=2){const q=P.xy(w[i],w[i+1]);d+=(i?' L':'M')+f1(q.x)+','+f1(q.y)}
    d+=' Z ';
  });
  return '<defs><pattern id="'+id+'p" width="'+step+'" height="'+step+'" patternUnits="userSpaceOnUse">'+
    '<circle cx="'+step/2+'" cy="'+step/2+'" r="'+r+'" class="'+cls+'"/></pattern>'+
    '<mask id="'+id+'m"><rect width="'+W+'" height="'+H+'" fill="#fff"/><path d="'+d+'" fill="#000"/></mask></defs>'+
    '<rect width="'+W+'" height="'+H+'" fill="url(#'+id+'p)" mask="url(#'+id+'m)"/><path d="'+d+'" class="coast"/>';
}

// Day and night: the half of the earth in darkness right now, shaded over the
// two map styles. The sun's position comes from the usual low-precision
// almanac formulas (good to well under a degree, a few pixels here). Its edge
// is soft, and it creeps along once a minute in place, never by redrawing the
// map, so nothing else on the map restarts.
function sunNow(t){
  const d=t/864e5-10957.5,g=(357.529+0.98560028*d)*RAD,q=280.459+0.98564736*d;
  const L=(q+1.915*Math.sin(g)+0.02*Math.sin(2*g))*RAD,e=(23.439-0.00000036*d)*RAD;
  const dec=Math.asin(Math.sin(e)*Math.sin(L)),ra=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L))/RAD;
  const gmst=(280.46061837+360.98564736629*d)%360;
  return {dec,lon:((ra-gmst)%360+540)%360-180};
}
// For each column, the latitude where the sun is on the horizon; the side
// with the pole in darkness is night.
function nightPath(P,W,H){
  const sun=sunNow(Date.now()),td=Math.tan(Math.abs(sun.dec)<1e-4?1e-4:sun.dec),pts=[];
  for(let x=-12;x<=W+12;x+=6){
    const lon=P.ll(x,0).lon,lat=Math.atan(-Math.cos((lon-sun.lon)*RAD)/td)/RAD;
    pts.push(f1(x)+','+f1(Math.max(-24,Math.min(H+24,P.xy(lat,lon).y))));
  }
  const edge=sun.dec<0?-24:H+24;
  return 'M'+pts.join(' L')+' L'+(W+12)+','+edge+' L-12,'+edge+' Z';
}
// One for the map and one for its magnifier, each with its own projection.
let mapNight=[];
function nightLayer(P,W,H,id){
  mapNight.push({id,P,W,H});
  return '<defs><filter id="nblur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter></defs>'+
    '<path id="'+id+'" class="night" d="'+nightPath(P,W,H)+'"/>';
}
setInterval(()=>{try{mapNight.forEach((n)=>{const p=mapsvg.querySelector('#'+n.id);if(p)p.setAttribute('d',nightPath(n.P,n.W,n.H))})}catch(e){}},60000);

function nodesNow(){
  const watch=a9Watch(),me=thisDev();
  // No Devices list (headscale out of reach): the box's last report.
  if(!el('devlist'))return LASTKNOWN?LASTKNOWN.nodes.map((n)=>({id:n.id,name:n.name,on:n.on,me:n.id===me,warn:!n.on&&watch.has(n.id),
    exit:false,ship:!!n.ship,lat:n.lat,lon:n.lon,ok:Number.isFinite(n.lat)&&Number.isFinite(n.lon),hasNet:!!n.net,
    city:n.city||'',asn:'',org:n.org||'',net:n.net||'',ms:null,relay:false,rl:[]})):[];
  return devRows().map((r)=>{
    const lat=parseFloat(r.dataset.lat),lon=parseFloat(r.dataset.lon),on=!r.classList.contains('offline');
    return {id:r.dataset.id,name:r.dataset.name||'',on,me:r.dataset.id===me,warn:!on&&watch.has(r.dataset.id),
      exit:!!r.dataset.exit,ship:!!r.querySelector('.badge.self'),lat,lon,
      ok:Number.isFinite(lat)&&Number.isFinite(lon),hasNet:!!r.dataset.net,
      city:String(r.dataset.net||'').split(' · ').slice(1).join(' · '),asn:r.dataset.asn||'',org:r.dataset.org||'',
      ms:r.dataset.ms?+r.dataset.ms:null,relay:r.dataset.via==='relay',xid:r.dataset.x||'',
      rl:String(r.dataset.rl||'').split(',').filter(Boolean)};
  });
}
`;

const MAP_JS_B = String.raw`// The exit node this browser is going out through, as pnExit decides it;
// when two share this network's provider, the one nearer where the browser
// meets the internet.
// Which way this browser goes out. First the exit node THIS DEVICE has
// chosen, as its own Tailscale tells headscale (data-x, through the box's
// report), while that node is online and offering the internet: right the
// moment it is switched, and after a move, when the device's own addresses
// are still the old network's. Then by address (VIAIDS): 'self' when it is
// this device's own address, or another device's that is no exit node (a
// phone and a laptop in one place); an exit node's row when it is one of
// theirs; '' when no address matched, and the provider rule decides. A device
// and an exit node can share a provider (the same Fiber ISP on both); their
// addresses cannot. data-x comes from headscale's debug node store, not a
// stable API, so the address rule stays behind it. It is xid on the node,
// never x: the maps write their coordinates to x and y (drawGeo).
function viaMatch(ns){
  const me=ns.find((n)=>n.me),x=me&&me.on&&me.xid?ns.find((n)=>n.id===me.xid&&n.exit&&n.on):null;
  if(x)return x;
  if(!VIAIDS.length)return '';
  if(VIAIDS.indexOf(thisDev())>=0)return 'self';
  return ns.find((n)=>n.exit&&n.on&&VIAIDS.indexOf(n.id)>=0)||'self';
}
function exitTo(ns){
  const me=ns.find((n)=>n.me);
  if(!me||!me.on||!DEVVIA)return null;
  const m=viaMatch(ns);
  if(m)return m==='self'?null:m;
  if(!me.hasNet)return null;
  const same=(n)=>(DEVNET.asn!=null&&n.asn===String(DEVNET.asn))||n.org.toLowerCase()===String(DEVNET.org||'').toLowerCase();
  if(same(me))return null;
  let c=ns.filter((n)=>n!==me&&n.on&&n.exit&&same(n));
  if(c.length>1&&DEVNET.lat!=null){const b={lat:DEVNET.lat,lon:DEVNET.lon};c=c.filter((n)=>n.ok).sort((x,y)=>gdist(x,b)-gdist(y,b))}
  return c[0]||null;
}
const shortName=(s)=>String(s).replace(/-[A-Z]{2}$/,'');
// Area names as the deploy names them (AREA_AS): an exit node's
// address placed in a suburb, or a small provider's in its
// home town, wherever the line really is.
`;

const MAP_JS_C = String.raw`@@views@@function areaName(ns){
  const n={};ns.forEach((x)=>{if(x.city)n[x.city]=(n[x.city]||0)+1});
  const top=Object.keys(n).sort((a,b)=>n[b]-n[a])[0];
  return top?(AREA_AS[top]||top)+' area':shortName(ns[0].name);
}
function dotFor(n,x,y){
  mapHits.push({id:n.id,x,y});
  const c='cx="'+f1(x)+'" cy="'+f1(y)+'"',k=n.on?'nd':n.warn?'ndw':'ndo';
  if(n.me)return '<circle '+c+' r="7" class="ping"/><circle '+c+' r="3.4" class="'+(n.on?'me':'meo')+'"/>';
  // An exit node is a small triangle, the way out (as the app draws it).
  if(n.exit)return '<path d="M'+f1(x)+','+f1(y-5.3)+'L'+f1(x+4.8)+','+f1(y+3.6)+'L'+f1(x-4.8)+','+f1(y+3.6)+'Z" class="'+k+'"/>';
  return '<circle '+c+' r="3.3" class="'+k+'"/>';
}
// An area, devices in one place: a small rounded tag with how many, its edge
// the group's state (a ring round a dot read like a device).
function areaTag(x,y,n,k){
  const w=String(n).length>1?27:22;
  return '<rect x="'+f1(x-w/2)+'" y="'+f1(y-8)+'" width="'+w+'" height="16" rx="5" class="atag '+k+'"/>'+
    '<text x="'+f1(x+.4)+'" y="'+f1(y+3.4)+'" class="atagn">'+n+'</text>';
}
// Names beside their dots, each on whichever side (right, left, below,
// above) overlaps fewest dots and names already placed and stays inside ok(),
// the card or the magnifier's glass. items: {x,y,t,cls,h?,sub?,pref?}. more:
// other boxes to keep off, and the names' own boxes are added to it. A box
// with ln is a line's (lineBoxes): crossing a line beats covering a name.
// corners: the four corners too, after the sides, where lines leave no side
// clear (the Stars view, round a pair of nearby towns).
function labels(items,dots,ok,more,corners){
  const placed=[],obs=dots.map((d)=>({x0:d.x-6,x1:d.x+6,y0:d.y-6,y1:d.y+6})).concat(more||[]);
  let s='';
  items.forEach((it)=>{
    const w=@@labw0@@Math.max(it.t.length,(it.sub||'').length)*(it.small?5.2:5.8)+4@@labw1@@,h=it.h||11,up=it.y-8-(it.sub?12:0);
    const opts=[[it.x+8,it.y+3.5,''],[it.x-8,it.y+3.5,' end'],[it.x,it.y+15,' mid'],[it.x,it.y-9-(it.sub?12:0),' mid'],
      ...(corners?[[it.x+8,it.y+15,''],[it.x-8,it.y+15,' end'],[it.x+8,up,''],[it.x-8,up,' end']]:[])];
    let best=null,bp=1e9;
    opts.forEach((o,k)=>{
      const x0=o[2]===' end'?o[0]-w:o[2]===' mid'?o[0]-w/2:o[0],b={x0,x1:x0+w,y0:o[1]-9,y1:o[1]-9+h};
      let pen=k*.5+(it.pref===k?-1:0);
      if(!ok(b))pen+=100;
      const ln=new Set();
      obs.concat(placed).forEach((q)=>{if(b.x0<q.x1&&b.x1>q.x0&&b.y0<q.y1&&b.y1>q.y0){if(q.ln)ln.add(q.ln);else pen+=10}});
      pen+=ln.size*4;
      if(pen<bp){bp=pen;best={o,b}}
    });
    @@lab@@placed.push(best.b);
    // A name opens its device's card, or its cluster's, as its dot does.
    if(it.hid)mapHits.push({...it.hid,box:best.b});
    const o=best.o;
    s+='<text x="'+f1(o[0])+'" y="'+f1(o[1])+'" class="'+it.cls+o[2]+'">'+mapEsc(it.t)+'</text>';
    if(it.sub)s+='<text x="'+f1(o[0])+'" y="'+f1(o[1]+12)+'" class="nlf'+o[2]+'">'+mapEsc(it.sub)+'</text>';
  });
  if(more)more.push(...placed);
  return s;
}
const nameCls=(n,base)=>base+(n.me?' nly':n.warn?' nlw':n.on?'':' nlf');
const nameOf=(n,off)=>n.me?n.name+' · you':(!n.on&&off?n.name+' · off':n.name);
const inCard=(W,H,top)=>(b)=>b.x0>4&&b.x1<W-4&&b.y0>top&&b.y1<H-4;
// The box of the mothership's name on one side (l: left) of its mark: as
// wide as MOTHERSHIP under it (83 px; the box was 62, and a Stars caption
// ran on into it) or the town's name, 9.4 px a letter.
const shipSide=(x,y,ship,l)=>{const lw=Math.max(84,String(ship.city||ship.name).length*9.5);return {x0:l?x-15-lw:x+15,x1:l?x-15:x+15+lw,y0:y-9,y1:y+13}};
// Its name goes on the roomier side, unless that runs into the magnifier.
function shipLeft(x,y,W,ship,avoid){
  const bad=(b)=>b.x0<4||b.x1>W-4||(avoid&&hit(b,avoid));
  let left=x>W*.55;
  if(bad(shipSide(x,y,ship,left))&&!bad(shipSide(x,y,ship,!left)))left=!left;
  return left;
}
// side: true or false puts the name left or right; otherwise shipLeft chooses.
function shipMark(x,y,W,ship,big,avoid,side){
  const c='cx="'+f1(x)+'" cy="'+f1(y)+'"';
  const left=typeof side==='boolean'?side:shipLeft(x,y,W,ship,avoid);
  mapHits.push({id:ship.id,x,y},{id:ship.id,x,y,box:shipSide(x,y,ship,left)});
  let s='<circle '+c+' r="12" class="ping2"/><circle '+c+' r="9" class="ring"/><circle '+c+' r="4.6" class="ms"/>';
  const city=mapEsc(@@fit0@@(ship.city||shortName(ship.name)).toUpperCase()@@fit1@@);
  const tx=f1(left?x-15:x+15),a=left?' end':'';
  return s+'<text x="'+tx+'" y="'+f1(y-1)+'" class="ml'+a+'">'+city+'</text><text x="'+tx+'" y="'+f1(y+10)+'" class="mlf'+a+'">MOTHERSHIP</text>';
}
function mapNone(W,H,t){
  mapNight=[];
  mapsvg.innerHTML='<text x="'+f1(W/2)+'" y="'+f1(H/2)+'" class="none mid">'+mapEsc(t)+'</text>';
  msweep.hidden=true;
}
function placeSweep(x,y,r){
  msweep.hidden=false;
  msweep.style.cssText='left:'+f1(x-r)+'px;top:'+f1(y-r)+'px;width:'+f1(2*r)+'px;height:'+f1(2*r)+'px';
}

// a and h: the map. h adds range rings and the sweep round the mothership.
function drawGeo(ns,W,H,hy,T){@@geo0@@@@geoG@@
  const pos=ns.filter((n)=>n.ok@@gfront@@);
  if(!pos.length)return mapNone(W,H,@@none0@@'The map fills in once the box reports where each device is.');
  const top=T,bot=34;
  // Framed close round the devices, so the network fills the card (not
  // empty land above and below it); the card's width still
  // brings in the lakes and coasts either side.
  const P=proj(pad(pos@@gpad@@,.08,.6),{x0:30,y0:top+8,x1:W-30,y1:H-bot-10},4);
  pos.forEach((n)=>{const q=@@gxy0@@P@@gxy1@@.xy(n.lat,n.lon);n.x=q.x;n.y=q.y});
  const ship=pos.find((n)=>n.ship);
  const gs=groups(pos,16),gOf=(n)=>gs.find((g)=>g.includes(n));
  // A crowded area is its count tag, no magnifier (as the app: the
  // big ring round an area looked out of place), except when the mothership
  // is in it: here it groups with its devices, and the glass keeps it drawn.
  let lens=null;
  gs.forEach((g)=>{if(g.length>1&&g.some((n)=>n.ship)&&(!lens||g.length>lens.length))lens=g});
  const at=(n)=>{const g=gOf(n);return g.length>1?avg(g):n};
  const ex=exitTo(ns),me=pos.find((n)=>n.me);
  const L=lens?lensFor(lens,pos,ship,ex,W,H,top,bot):null;@@geo1@@
  mapNight=[];
  let s=@@gland0@@landLayer(P,W,H,'g',5,.95,'pd')+nightLayer(P,W,H,'mnight')@@gland1@@,ringMax=0;
  if(hy&&ship){
    const pxmi=P.s/69.05,far=Math.max(50,...pos.filter((n)=>n!==ship).map((n)=>gdist(ship,n)));
    const nice=[25,50,100,150,200,300,500,600,1000,1500,2000,3000,5000];
    const pick=(v)=>nice.reduce((a,b)=>Math.abs(Math.log(b/v))<Math.abs(Math.log(a/v))?b:a);
    const rs=[...new Set([pick(far/6),pick(far/2),pick(far)])];
    const oth=pos.filter((n)=>n!==ship),oc=oth.length?avg(oth):{x:ship.x,y:ship.y-1};
    const away=Math.atan2(ship.y-oc.y,ship.x-oc.x);
    rs.forEach((m,i)=>{
      const r=m*pxmi;ringMax=Math.max(ringMax,r);
      s+='<circle cx="'+f1(ship.x)+'" cy="'+f1(ship.y)+'" r="'+f1(r)+'" class="'+(i===rs.length-1?'scope':'scoped')+'"/>';
      // The label sits on the side away from the devices, on the first
      // bearing from there that is on the card and clear of the
      // mothership's name.
      const t=[0,25,-25,50,-50,75,-75,100,-100,130,-130].map((d)=>away+d*RAD).map((q)=>({x:ship.x+r*Math.cos(q),y:ship.y+r*Math.sin(q)}))
        .find((q)=>q.x>10&&q.x<W-44&&q.y>top+14&&q.y<H-bot&&!(q.x+48>ship.x-112&&q.x+3<ship.x+112&&q.y>ship.y-16&&q.y-12<ship.y+18)
          &&!(L&&q.x+48>L.box.x0&&q.x+3<L.box.x1&&q.y>L.box.y0&&q.y-12<L.box.y1));
      if(t)s+='<text x="'+f1(t.x+3)+'" y="'+f1(t.y-3)+'" class="tick">'+m+' MI</text>';
    });
  }
  // Pills keep off the dots, the clusters and their names, the mothership's
  // mark and name, the magnifier and each other.
  const sl=ship?shipLeft(ship.x,ship.y,W,ship,L&&L.box):false,keep=[];
  if(ship)keep.push(shipSide(ship.x,ship.y,ship,sl),{x0:ship.x-13,x1:ship.x+13,y0:ship.y-13,y1:ship.y+13});
  if(L)keep.push(L.box);@@geo4@@
  gs.forEach((g)=>{
    const a=avg(g);
    if(g.length<2)return;
    keep.push({x0:a.x-12,x1:a.x+12,y0:a.y-12,y1:a.y+12});
    if(g!==lens)keep.push({x0:a.x+15,x1:a.x+19+areaName(g).length*5.8,y0:a.y-6,y1:a.y+5});
  });
  // A lone device too close to the mothership for a pill has its round trip
  // under its name instead.
  const short=(n)=>!!ship&&n!==ship&&n.on&&n.ms!=null&&gOf(n).length<2&&Math.hypot(n.x-ship.x,n.y-ship.y)<72;
  // The names go before the pills, as in Stars: a pill can slide along its
  // line, a name has four spots (an exit node's "15 ms" sat under a
  // pill at an iPhone's height).
  const lab=[],named=keep.slice(),n0=named.length;
  pos.forEach((n)=>{
    if(gOf(n).length>1||n.ship)return;
    lab.push({x:n.x,y:n.y,t:nameOf(n,false),cls:nameCls(n,'nl'),hid:{id:n.id,x:n.x,y:n.y},...(short(n)?{sub:n.ms+' ms'+(n.relay?' · relay':''),h:24}:{})});
  });
  const names=labels(lab,pos,(b)=>inCard(W,H-bot,top)(b)&&!(L&&hit(b,L.box)),named);@@geo2@@
  latAvoid=keep.concat(named.slice(n0),pos.filter((n)=>n!==ship&&gOf(n).length<2).map((n)=>({x0:n.x-6,x1:n.x+6,y0:n.y-6,y1:n.y+6})));
  // Pairs going through the server's relay, bent through it. A
  // pair within one cluster, or an end beside the mothership, has nothing to
  // draw there.
  const rp=ship?relayPairs(pos,(n)=>n).filter((p)=>gOf(p[0])!==gOf(p[1])):[];
  const rend=(n)=>(gOf(n).includes(ship)?null:at(n)),rseen=new Set();
  rp.forEach((p)=>{s+=viaShip(rend(p[0]),ship,rend(p[1]),.15,rseen)});
  if(ship){
    // Shortest lines first: they have the least room for a pill.
    const done=new Set(),ls=[];
    pos.forEach((n)=>{
      const g=gOf(n);
      if(n===ship||!n.on||done.has(g)||g.includes(ship))return;
      done.add(g);ls.push({a:at(n),g,n});
    });
    ls.sort((p,q)=>Math.hypot(p.a.x-ship.x,p.a.y-ship.y)-Math.hypot(q.a.x-ship.x,q.a.y-ship.y));
    ls.forEach((l)=>{s+=latLink(l.a,ship,.15,l.g,l.g===lens?2:short(l.n))});
  }
  // The route to the exit node: straight across, unless the two go through
  // the server's relay and it is already drawn bent through the mothership.
  const bent=(a,b)=>rp.some((p)=>p.includes(a)&&p.includes(b));
  if(ex&&ex.ok&&me&&gOf(me)!==gOf(ex)&&!bent(me,ex))s+='<path d="'+curve(at(me),at(ex),-.2)+'" class="exitr"/>';
  // The pills over every line.
  s+=latPills;latPills='';
  // A cluster's one dot is amber when an exit node a9 watches is off in it,
  // like the Devices tile; hollow when all are off.
  gs.forEach((g)=>{
    if(g.length<2)return;
    const a=avg(g),cd=g.some((n)=>n.warn)?'w':g.some((n)=>n.on)?'':'o';
    s+=areaTag(a.x,a.y,g.length,cd);
    const t=areaName(g),hg={g:g.map((n)=>n.id),x:a.x,y:a.y};
    mapHits.push(hg);
    if(g!==lens){s+='<text x="'+f1(a.x+15)+'" y="'+f1(a.y+3.5)+'" class="nl">'+mapEsc(t)+'</text>';
      mapHits.push({...hg,box:{x0:a.x+15,x1:a.x+19+t.length*5.8,y0:a.y-6,y1:a.y+6}})}
  });
  pos.forEach((n)=>{
    if(gOf(n).length>1)return;
    if(n.ship){s+=shipMark(n.x,n.y,W,n,false,L&&L.box,sl);return}
    s+=dotFor(n,n.x,n.y);
  });@@geo3@@
  s+=names;
  if(L)s+=L.s;
  mapsvg.innerHTML=s;
  if(hy&&ship)placeSweep(ship.x,ship.y,Math.max(ringMax*1.2,Math.hypot(W,H)*.55));else msweep.hidden=true;
}
// The magnifier: a group too close to tell apart, zoomed, placed where it
// covers the least of everything else.
function lensFor(g,pos,ship,ex,W,H,top,bot){
  const R=Math.max(42,Math.min(60,W*.16)),a=avg(g);
  const avoid=pos.filter((n)=>!g.includes(n)).map((n)=>({x:n.x,y:n.y}));
  if(ship&&!g.includes(ship))for(let t=.1;t<1;t+=.1)avoid.push({x:a.x+(ship.x-a.x)*t,y:a.y+(ship.y-a.y)*t});
  const cand=[];
  for(let k=0;k<12;k++){const t=k*Math.PI/6;cand.push({x:a.x+Math.cos(t)*(R+34),y:a.y+Math.sin(t)*(R+34)})}
  [[R+10,H/2],[W-R-10,H/2],[R+10,H-bot-R-18],[W-R-10,H-bot-R-18],[R+10,top+R+6],[W-R-10,top+R+6]].forEach((c)=>cand.push({x:c[0],y:c[1]}));
  let c=null,best=-1e9;
  cand.forEach((p)=>{
    if(p.x<R+6||p.x>W-R-6||p.y<top+R-4||p.y>H-bot-R-18)return;
    // West of the group is favored: the land there is empty, where the
    // lakes and coasts to the east are what tell you where you are.
    const sc=Math.min(60,...avoid.map((o)=>Math.hypot(o.x-p.x,o.y-p.y)-R))-Math.hypot(p.x-a.x,p.y-a.y)*.4+(p.x<a.x?14:0);
    if(sc>best){best=sc;c=p}
  });
  if(!c)c={x:R+8,y:H/2};
  const Q=proj(g,{x0:c.x-R*.52,y0:c.y-R*.48,x1:c.x+R*.52,y1:c.y+R*.48},.04);
  const pts=g.map((n)=>{const q=Q.xy(n.lat,n.lon);return {n,x:q.x,y:q.y}});
  spread(pts,24,60);
  pts.forEach((p)=>{const dx=p.x-c.x,dy=p.y-c.y,l=Math.hypot(dx,dy),m=R-12;if(l>m){p.x=c.x+dx/l*m;p.y=c.y+dy/l*m}});
  const u={x:a.x-c.x,y:a.y-c.y},ul=Math.hypot(u.x,u.y)||1;
  let s=line({x:c.x+u.x/ul*R,y:c.y+u.y/ul*R},{x:a.x-u.x/ul*11,y:a.y-u.y/ul*11},'conn');
  s+='<circle cx="'+f1(c.x)+'" cy="'+f1(c.y)+'" r="'+f1(R)+'" class="lensbg"/>'+
    '<clipPath id="lensc"><circle cx="'+f1(c.x)+'" cy="'+f1(c.y)+'" r="'+f1(R)+'"/></clipPath><g clip-path="url(#lensc)">'+
    landLayer(Q,W,H,'l',5,1.1,'pd2')+nightLayer(Q,W,H,'lnight');
  const pm=pts.find((p)=>p.n.me),px=pts.find((p)=>p.n===ex);
  if(pm&&px)s+=line(pm,px,'exitr');
  pts.forEach((p)=>{
    if(p.n.ship){mapHits.push({id:p.n.id,x:p.x,y:p.y});s+='<circle cx="'+f1(p.x)+'" cy="'+f1(p.y)+'" r="7" class="ring"/><circle cx="'+f1(p.x)+'" cy="'+f1(p.y)+'" r="3.6" class="ms"/>'}
    else s+=dotFor(p.n,p.x,p.y);
  });
  // Names are drawn over the glass, not clipped by it: one that runs past
  // the rim is still whole, and its dark edge keeps it readable on the map.
  // Each one's round trip under its name, as the lines show a group's range.
  const rt=(n)=>n.on&&n.ms!=null?n.ms+' ms'+(n.relay?' · relay':''):'';
  s+='</g>'+labels(pts.map((p)=>({x:p.x,y:p.y,small:1,t:p.n.me?'you':p.n.ship?'mothership':shortName(p.n.name),
    cls:nameCls(p.n,'nls')+(p.n.on&&p.n.relay?' nlr':''),pref:p.x>=c.x?0:1,hid:{id:p.n.id,x:p.x,y:p.y},...(rt(p.n)?{sub:rt(p.n),h:22}:{})})),pts,inCard(W,H,top));
  s+='<text x="'+f1(c.x)+'" y="'+f1(c.y+R+14)+'" class="cap mid">'+mapEsc(areaName(g).toUpperCase())+'</text>';
  return {s,box:{x0:c.x-R,x1:c.x+R,y0:c.y-R,y1:c.y+R+18}};
}

// b: the radar. The mothership at the center, where Check now sits; each
// device at its true bearing, and at a distance on a log scale so a
// neighbor and a device across the country both show.
function drawRadar(ns,W,H,T){
  mapNight=[];
  const pos=ns.filter((n)=>n.ok@@rpos@@),ship=pos.find((n)=>n.ship);
  if(!ship)return mapNone(W,H,'The radar needs to know where the mothership is.');
  // Centered in the room between the checks at the top and the dots below.
  const cx=W/2,cy=(T+H-34)/2+4,R=Math.max(56,Math.min(W/2-30,(H-T-34)/2-14));
  const others=pos.filter((n)=>n!==ship);
  const far=Math.max(50,...others.map((n)=>gdist(ship,n)));
  const set=far<=1000?[100,300,1000]:far<=3000?[300,1000,3000]:[1000,3000,10000];
  const k=set[2]/15,rOf=(d)=>R*Math.log(1+d/k)/Math.log(1+set[2]/k);
  let s='';
  set.forEach((m,i)=>{
    const r=rOf(m);
    s+='<circle cx="'+f1(cx)+'" cy="'+f1(cy)+'" r="'+f1(r)+'" class="'+(i===2?'scope':'scoped')+'"/>'+
      '<text x="'+f1(cx+r*Math.sin(222*RAD)-3)+'" y="'+f1(cy-r*Math.cos(222*RAD)+10)+'" class="tick end">'+(i===2?m+' MI':m)+'</text>';
  });
  s+='<path d="M'+f1(cx-R)+','+f1(cy)+' L'+f1(cx+R)+','+f1(cy)+' M'+f1(cx)+','+f1(cy-R)+' L'+f1(cx)+','+f1(cy+R)+'" class="scoped"/>';
  [['N',0,-R-8],['E',R+10,3],['S',0,R+15],['W',-R-10,3]].forEach((t)=>{s+='<text x="'+f1(cx+t[1])+'" y="'+f1(cy+t[2])+'" class="tick mid">'+t[0]+'</text>'});
  const pts=others.map((n)=>{const r=Math.max(44,rOf(gdist(ship,n))),b=gbear(ship,n);return {n,x:cx+r*Math.sin(b),y:cy-r*Math.cos(b)}});
  const gs=groups(pts,14),gOf=(p)=>gs.find((g)=>g.includes(p));
  // Pairs through the server's relay, bent through the center over the spokes.
  const rp=relayPairs(pts,(p)=>p.n).filter((q)=>gOf(q[0])!==gOf(q[1]));
  const rseen=new Set();
  rp.forEach((q)=>{s+=viaShip(avg(gOf(q[0])),{x:cx,y:cy},avg(gOf(q[1])),0,rseen)});
  gs.forEach((g)=>{if(g.some((p)=>p.n.on))s+=latLink(avg(g),{x:cx,y:cy},0,g.map((p)=>p.n))});
  const ex=exitTo(ns),pm=pts.find((p)=>p.n.me),px=pts.find((p)=>p.n===ex);
  if(pm&&px&&groups([pm,px],14).length>1&&!rp.some((q)=>q.includes(pm)&&q.includes(px)))s+=line(pm,px,'exitr');
  s+=latPills;latPills='';
  const lab=[],dots=pts.concat([{x:cx,y:cy},{x:cx+22,y:cy},{x:cx+44,y:cy},{x:cx+66,y:cy}]);@@radar0@@
  gs.forEach((g)=>{
    const a=avg(g);
    if(g.length===1){s+=dotFor(g[0].n,a.x,a.y);lab.push({x:a.x,y:a.y,t:nameOf(g[0].n,false),cls:nameCls(g[0].n,'nl'),pref:a.x<cx?1:0,hid:{id:g[0].n.id,x:a.x,y:a.y}});return}
    // A cluster is one place to tap: its dots sit 4.6 px apart.
    const hg={g:g.map((p)=>p.n.id),x:a.x,y:a.y};mapHits.push(hg);
    const me=g.some((p)=>p.n.me),on=g.filter((p)=>p.n.on).length,off=g.length-on;
    s+=(me?'<circle cx="'+f1(a.x)+'" cy="'+f1(a.y)+'" r="14" class="ping"/>':'')+
      areaTag(a.x,a.y,g.length,g.some((p)=>p.n.warn)?'w':on?'':'o');
    lab.push({x:a.x+(a.x<cx?-9:9),y:a.y-4,h:24,cls:'nl',pref:a.x<cx?1:0,hid:hg,t:areaName(g.map((p)=>p.n)),
      sub:on+' on'+(me?' · you':'')+(off?' · '+off+' off':'')});
  });
  // Names stay off the mothership and its name, beside it.
  const clear=(b)=>inCard(W,H-34,T)(b)&&!(b.x1>cx-16&&b.x0<cx+86&&b.y1>cy-16&&b.y0<cy+16);
  s+=labels(lab,dots,clear@@rlab@@)+shipMark(cx,cy,@@rw@@W,ship,false,{x0:0,x1:cx-1,y0:0,y1:H}@@rside@@);@@radar@@
  mapsvg.innerHTML=s;placeSweep(cx,cy,R);
}

// c: the star chart. Roughly where each device is, with a close group drawn
// open as its own constellation, and a legend.
function drawStars(ns,W,H,T){@@stars0@@
  mapNight=[];
  const pos=ns.filter((n)=>n.ok);
  if(!pos.length)return mapNone(W,H,@@none1@@'The chart fills in once the box reports where each device is.');
  const P=proj(pos@@spad@@,{x0:48,y0:T+26,x1:W-48,y1:H-58},3);
  const pts=pos.map((n)=>{const q=P.xy(n.lat,n.lon);return {n,x:q.x,y:q.y}});
  const gs=groups(pts,40);
  gs.forEach((g)=>{
    if(g.length<2)return;
    const a=avg(g);let md=1e9;
    for(let i=0;i<g.length;i++)for(let j=i+1;j<g.length;j++)md=Math.min(md,Math.hypot(g[i].x-g[j].x,g[i].y-g[j].y));
    const ext=Math.max(1,...g.map((p)=>Math.hypot(p.x-a.x,p.y-a.y)));
    // Opened only so far that it stays on its own side of every other star
    // (a town's label, opened beside a near neighbor, landed past a far one).
    const near=Math.min(1e9,...pts.filter((p)=>!g.includes(p)).map((p)=>Math.hypot(p.x-a.x,p.y-a.y)));
    const f=Math.max(1,Math.min(40/Math.max(md,.5),72/ext,near*.45/ext));
    g.forEach((p)=>{p.x=a.x+(p.x-a.x)*f;p.y=a.y+(p.y-a.y)*f});
  });
  spread(pts,36,80);
  pts.forEach((p)=>{p.x=Math.min(W-40,Math.max(40,p.x));p.y=Math.min(H-50,Math.max(T+20,p.y))});
  let s='',seed=7;
  const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<90;i++)s+='<circle cx="'+f1(rnd()*W)+'" cy="'+f1(rnd()*H)+'" r="'+[.5,.6,.7,.9,1.1][Math.floor(rnd()*5)]+'" class="bgs" opacity="'+(.12+rnd()*.43).toFixed(2)+'"/>';
  gs.forEach((g)=>{
    if(g.length<2)return;
    const tree=[g[0]],rest=g.slice(1);
    while(rest.length){
      let bi=0,bj=0,bd=1e9;
      tree.forEach((a,i)=>rest.forEach((b,j)=>{const d=Math.hypot(a.x-b.x,a.y-b.y);if(d<bd){bd=d;bi=i;bj=j}}));
      const b=rest.splice(bj,1)[0];s+=line(tree[bi],b,'cl');tree.push(b);
    }
  });
  // The mothership's name is placed first, on the side with fewer dots in its
  // way, and the pills, names and area captions after it keep off it, its
  // mark, the dots and each other (MOTHERSHIP ran into
  // a town's pill, and two pills sat on top of each other).
  const sp=pts.find((p)=>p.n.ship),box=(p)=>({x0:p.x-6,x1:p.x+6,y0:p.y-6,y1:p.y+6});
  const dots=pts.filter((p)=>p!==sp).map(box),keep=[];
  let sl;
  if(sp){
    // A dot near that side, above it too, needs room for its own name and
    // round trip ("15 ms" under an exit node sat on a city's name).
    const cost=(l)=>{const b=shipSide(sp.x,sp.y,sp.n,l),r={x0:b.x0-8,x1:b.x1+8,y0:b.y0-26,y1:b.y1+8};
      return (b.x0<4||b.x1>W-4?100:0)+dots.filter((d)=>hit(r,d)).length*10+(l===(sp.x>W*.55)?0:1)};
    sl=cost(true)<cost(false);
    keep.push(shipSide(sp.x,sp.y,sp.n,sl),{x0:sp.x-13,x1:sp.x+13,y0:sp.y-13,y1:sp.y+13});
  }
  // A line too short to hold a pill puts its round trip under the name.
  const short=(p)=>!!sp&&p!==sp&&p.n.on&&p.n.ms!=null&&Math.hypot(p.x-sp.x,p.y-sp.y)<72;
  // Pairs through the server's relay, bent through it over their lines to it.
  const rp=sp?relayPairs(pts,(p)=>p.n):[],rseen=new Set();
  rp.forEach((q)=>{s+=viaShip(q[0],sp,q[1],.12,rseen)});
  // Each line also as boxes (lineBoxes), for the names and area captions to
  // keep off: a link ran through "iphone · you", the exit route through
  // an AREA label. The relay's bends run on the links.
  const lines=[],links=sp?pts.filter((p)=>p!==sp&&p.n.on).sort((p,q)=>Math.hypot(p.x-sp.x,p.y-sp.y)-Math.hypot(q.x-sp.x,q.y-sp.y)):[];
  links.forEach((p)=>lines.push(...lineBoxes(p,sp,.12,'l'+p.n.id)));
  const ex=exitTo(ns),pm=pts.find((p)=>p.n.me),px=pts.find((p)=>p.n===ex);
  const exr=pm&&px&&!rp.some((q)=>q.includes(pm)&&q.includes(px));
  if(exr)lines.push(...lineBoxes(pm,px,0,'x'));
  // The names go before the pills: a pill can slide along its line, a name
  // has four spots (a pill sat on "38 ms" under macbook-pro).
  @@stars2@@const taken=keep.concat(lines),n0=taken.length;
  const names=labels(pts.filter((p)=>!p.n.ship).map((p)=>{const g=gs.find((g)=>g.includes(p));
    return {x:p.x,y:p.y,t:nameOf(p.n,true),cls:nameCls(p.n,'nl'),pref:g.length>1?(p.x<avg(g).x?1:0):undefined,hid:{id:p.n.id,x:p.x,y:p.y},
      ...(short(p)?{sub:p.n.ms+' ms'+(p.n.relay?' · relay':''),h:24}:{})}}),pts,inCard(W,H-34,T),taken,true);
  latAvoid=keep.concat(dots,taken.slice(n0));
  links.forEach((p)=>{s+=latLink(p,sp,.12,[p.n],short(p))});
  if(exr)s+=line(pm,px,'exitr');
  s+=latPills;latPills='';
  taken.push(...latPlaced);
  pts.forEach((p)=>{if(!p.n.ship)s+=dotFor(p.n,p.x,p.y)});
  s+=names;
  if(sp)s+=shipMark(sp.x,sp.y,W,sp.n,false,null,sl);
  gs.forEach((g)=>{
    if(g.length<2)return;
    const a=avg(g),yb=Math.max(...g.map((p)=>p.y)),yt=Math.min(...g.map((p)=>p.y));
    const t=areaName(g.map((p)=>p.n)).toUpperCase(),w=t.length*7.4,x=Math.min(W-6-w/2,Math.max(6+w/2,a.x));
    let best=null,bp=1e9;
    [Math.min(H-40,yb+28),yt-18,Math.min(H-40,yb+44)].forEach((y,k)=>[0,-w/3,w/3,-w*2/3,w*2/3].forEach((dx,j)=>{
      const cx=Math.min(W-6-w/2,Math.max(6+w/2,x+dx)),b={x0:cx-w/2,x1:cx+w/2,y0:y-9,y1:y+3};
      // Each line across it costs 1.5, at most 5: a clear spot wins, fewer
      // lines beat more, and lines alone (at most 9 with the spot's place)
      // never drop the caption; only a name, a pill or a dot does (10), and
      // those it keeps 10 px clear of side to side, or it runs on into a
      // name as one phrase ("ASHBY GLEN AREA LARKSPIRE").
      const pb={x0:b.x0-10,x1:b.x1+10,y0:b.y0,y1:b.y1};
      const hs=taken.concat(dots).filter((q)=>hit(q.ln?b:pb,q));
      const pen=hs.filter((q)=>!q.ln).length*10+Math.min(5,new Set(hs.filter((q)=>q.ln).map((q)=>q.ln)).size*1.5)+(b.y0<T?100:0)+k+j*.5;
      if(pen<bp){bp=pen;best={x:cx,y,b}}
    }));
    // With no clear spot left, the names say enough: no caption.
    if(bp>=10)return;
    taken.push(best.b);
    s+='<text x="'+f1(best.x)+'" y="'+f1(best.y)+'" class="cap mid">'+mapEsc(t)+'</text>';
  });@@stars1@@
  mapsvg.innerHTML=s;msweep.hidden=true;
}

// When the box's last report was written, for the last-known map: the time,
// with the day too once it is not today's.
function lastAt(){
  const t=new Date(LASTKNOWN.at),hm=t.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  return t.toDateString()===new Date().toDateString()?hm:t.toLocaleDateString([],{month:'short',day:'numeric'})+', '+hm;
}
const mapLast=()=>!el('devlist')&&!!LASTKNOWN;
function mapLabel(ns){@@label0@@
  const on=ns.filter((n)=>n.on).length,ship=ns.find((n)=>n.ship);
  return (mapLast()?'Last known at '+lastAt()+'. ':'')+MAPNAMES[document.body.dataset.map||'h']+' of the tailnet: '+on+' of '+ns.length+' devices online'+
    (ship&&ship.city?', mothership in '+ship.city:'')@@label1@@+'. Tap for the device list.';
}
function mapPaint(force){
  try{
    const W=Math.round(mapcard.clientWidth),H=Math.round(mapcard.clientHeight);
    if(!W||!H)return;
    // The room starts under the checks row, and under the outage strip when
    // one shows; drawing the last report, under its note as well.
    const last=mapLast()&&nodesNow().some((n)=>n.ok)@@last@@;
    const T0=Math.round(el('maptop').getBoundingClientRect().bottom-mapcard.getBoundingClientRect().top)+8,T=T0+(last?16:0);
    const v=document.body.dataset.map||'h',ns=nodesNow(),ex=exitTo(ns);@@ns@@
    const sig=v+'|'+W+'x'+H+'|'+T+'|'+JSON.stringify(ns.map((n)=>[n.id,n.name,n.on,n.me,n.warn,n.exit,n.ship,n.lat,n.lon,n.city,n.rl]))+'|'+(ex?ex.id:'');
    if(!force&&sig===mapSig)return;
    mapSig=sig;mapHits=[];latPlaced=[];latAvoid=[];latPills='';mapCallClose();
    mapsvg.setAttribute('viewBox','0 0 '+W+' '+H);
    mapsvg.classList.toggle('lastk',last);@@paint@@
    if(v==='b')drawRadar(ns,W,H,T);else if(v==='c')drawStars(ns,W,H,T);else drawGeo(ns,W,H,v==='h',T);
    if(last)mapsvg.insertAdjacentHTML('beforeend','<text x="'+f1(W/2)+'" y="'+(T0+7)+'" class="lastn mid">'+mapEsc(('Last known · '+lastAt()).toUpperCase())+'</text>');
    mapsvg.setAttribute('aria-label',mapLabel(ns));
  }catch(e){mapSig=''}
}
function mapDots(){
  const v=document.body.dataset.map||'h';
  mdots.querySelectorAll('button').forEach((b)=>b.setAttribute('aria-selected',String(b.dataset.v===v)));
  el('mname').textContent=MAPNAMES[v];
}
function mapView(v){
  if(!MAPVS.includes(v)||v===document.body.dataset.map)return;
  document.body.dataset.map=v;
  try{localStorage.setItem('pl.mapview',v)}catch(e){}
  mapDots();
  mapsvg.classList.add('fade');
  setTimeout(()=>{mapPaint(true);mapsvg.classList.remove('fade')},170);
}
mdots.addEventListener('click',(e)=>{const b=e.target.closest('button');if(b)mapView(b.dataset.v)});
// A sideways swipe on the card steps through the styles; a tap on the map
// opens the device list. A mostly vertical drag is left to the page.
{let x0=null,y0=0;
  mapcard.addEventListener('touchstart',(e)=>{if(e.touches.length!==1){x0=null;return}x0=e.touches[0].clientX;y0=e.touches[0].clientY},{passive:true});
  mapcard.addEventListener('touchend',(e)=>{
    if(x0==null@@gswipe@@)return;
    const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;x0=null;
    if(Math.abs(dx)<44||Math.abs(dy)>Math.abs(dx)*.7)return;
    const i=MAPVS.indexOf(document.body.dataset.map||'h');
    mapView(MAPVS[(i+(dx<0?1:-1)+MAPVS.length)%MAPVS.length]);
  },{passive:true});
}
// A tap on a device opens its card beside it; a tap anywhere
// else on the map opens the device list, as before, or closes a card.
// The same on every map type, cleaner and saying more: a name opens
// its device's card as the dot
// does, the mothership in the magnifier has one, and a cluster, its ring or
// its name, opens a card listing its devices, each opening its own. A card
// says what the device's row in Devices says, as labeled lines: the round
// trip on the name's line, then how it is, where it connects from, the way to
// the mothership, its exit node or who goes out through it, its relay pair,
// the box's vitals on the mothership's, and the device and its tags.
const mapcall=el('mapcall');
function mapCallClose(){if(mapcall)mapcall.hidden=true}
function mapCallShow(s,h){
  mapcall.innerHTML=s;
  mapcall.style.width='';
  mapcall.hidden=false;
  // Tags and the weather on one line each: the
  // card grows to fit them, up to the map's width, and only past that are
  // they made smaller.
  const one=[...mapcall.querySelectorAll('.mctags,.mcone')];
  const over=Math.max(0,...one.map((e)=>e.scrollWidth-e.clientWidth));
  if(over>0)mapcall.style.width=Math.min(mapcard.clientWidth-16,mapcall.offsetWidth+over+2)+'px';
  one.forEach((e)=>{for(let f=.95;e.scrollWidth>e.clientWidth&&f>.6;f-=.05)e.style.setProperty('--tf',f.toFixed(2))});
  // Below the device when it fits, above it otherwise, never under the
  // checks; its notch points at the device, and goes when the card had to
  // be pushed over it.
  const card=mapcard.getBoundingClientRect(),cw=mapcall.offsetWidth,ch=mapcall.offsetHeight;
  const floor=el('maptop').getBoundingClientRect().bottom-card.top+6,ceil=card.height-38;
  let top=h.y+16,up=false;if(top+ch>ceil){top=h.y-ch-16;up=true}
  top=Math.max(floor,Math.min(top,ceil-ch));
  const left=Math.min(Math.max(8,h.x-cw/2),card.width-cw-8);
  mapcall.style.top=top+'px';mapcall.style.left=left+'px';
  mapcall.classList.toggle('up',up);
  mapcall.classList.toggle('nonotch',up?top+ch>h.y-8:top<h.y+8);
  mapcall.style.setProperty('--nx',Math.min(Math.max(16,h.x-left),cw-16)+'px');
}
// Labeled lines, the empty ones left out.
function mapKv(rows){
  const r=rows.filter((x)=>x&&x[1]);
  return r.length?'<dl class="mckv">'+r.map((x)=>'<dt>'+x[0]+'</dt><dd>'+x[1]+'</dd>').join('')+'</dl>':'';
}
function mapRt(n,on){return on&&n.ms!=null?'<span class="mcms'+(n.relay?' rl':'')+'">'+n.ms+'<i>ms</i></span>':''}
// The mothership's vitals, as the Uptime sheet has them.
function shipKv(){
  const v={};document.querySelectorAll('.mship .mst').forEach((t)=>{v[((t.querySelector('small')||{}).textContent||'').trim()]=t});
  const tv=(k)=>{const t=v[k];return t?((t.querySelector('b')||{}).textContent||'').trim():''};
  const w=(k,t)=>v[k]&&v[k].classList.contains('warn')?'<b class="soon">'+mapEsc(t)+'</b>':mapEsc(t);
  const up=tv('Up'),disk=tv('Disk used'),ram=tv('RAM free'),sv=tv('Services');
  const hb=document.querySelector('.mship .mshead b'),ht=hb?hb.textContent.trim():'';
  return [['Box',[up&&up!=='—'?'up '+mapEsc(up):'',disk&&disk!=='—'?w('Disk used','disk '+disk):'',ram&&ram!=='—'?mapEsc(ram+' free'):''].filter(Boolean).join(' · ')],
    ['Services',sv?w('Services',sv):''],
    [/^Relay /.test(ht)?'Relay':'Report',ht?(hb.classList.contains('soon')?'<b class="soon">'+mapEsc(ht.replace(/^Relay /,''))+'</b>':mapEsc(ht.replace(/^Relay /,''))):'']];
}
function mapCard(h){@@card0@@
  const row=devRows().find((r)=>r.dataset.id===h.id);
  const n=nodesNow().find((m)=>m.id===h.id)||{};if(!mapcall||(!row&&!n.id))return;
  const on=row?!row.classList.contains('offline'):!!n.on;
  // The badges the Devices list uses, in its colors.
  const badges=[n.ship?['self','mothership']:'',n.me?['mine','this device']:'',n.exit?['exit','exit node']:''].filter(Boolean);
  // How it is rides with the badges, under the name: one line fewer, so
  // the card fits above or below its device more often.
  // The name's line opens the device in Devices, its chevron as the tiles'
  // say so; a card opened from a cluster's leads back from before it.
  const nm='<span class="d'+(on?'':n.warn?' warn':' off')+'"></span><b>'+mapEsc(row?row.dataset.name||'':n.name)+'</b>'+mapRt(n,on);
  const head=(st)=>'<div class="mch">'+(h.back?'<button type="button" class="mcback" id="mapcallback" aria-label="Back to '+mapEsc(h.back.t)+'">‹</button>':'')+
    (row?'<button type="button" class="mcopen" id="mapcalldev" aria-label="'+mapEsc(row.dataset.name||'')+' in Devices">'+nm+'<i class="mcchev">›</i></button>':'<span class="mcopen">'+nm+'</span>')+'</div>'+
    '<p class="mcb"><span class="mcst'+(n.warn?' soon':'')+'">'+st+'</span>'+badges.map((b)=>'<span class="badge '+b[0]+'">'+b[1]+'</span>').join('')+'</p>';
  let s='';
  if(!row){
    // Drawn from the box's last report: what it said, and when. No Devices
    // button, since that list is what can't be reached.
    s=head((n.on?'Online':'Off')+' at '+mapEsc(lastAt())+' · last known')+mapKv([['Network',mapEsc(n.net||'')@@card3@@]]);
  }else{
    const net=row.dataset.net||'',seen=((row.querySelector('.dseen')||{}).textContent||'').trim();
    // Where it connects from and where it goes out, as its row has them:
    // THIS DEVICE by this browser's own route, any other by its own
    // Tailscale's exit node (data-x).
    let where=net,out='';
    if(DEVVIA&&thisDev()===row.dataset.id&&(on||!net)){if(routeSame(row))where=DEVVIA;else{where=net;const px=pnExit();out=/^Exit node · /.test(px)?px.slice(12):DEVVIA}}
    else if(on&&row.dataset.x){const ex=devRows().find((r)=>r.dataset.id===row.dataset.x);
      if(ex)out=ex.dataset.name+(ex.classList.contains('offline')?' · off the tailnet':'')}
    const users=devRows().filter((r)=>r.dataset.x===row.dataset.id&&!r.classList.contains('offline')).map((r)=>r.dataset.name);
    // The device line from the row, a key expiring soon on a line of its own.
    const meta=row.querySelector('.dmeta'),parts=meta?meta.innerHTML.split(' · '):[];
    const key=parts.find((p)=>/key expires/.test(p)&&/soon/.test(p));
    // The weather near it, the Devices chip's fuller line (wxFull), on one line.
    // Led by the Devices list's emoji, as on the node
    // cards.
    const wx=row.querySelector('.dwx'),wxi=wx&&wx.querySelector('i'),wxt=wx&&wx.dataset.wx?(wxi?wxi.textContent+' ':'')+wx.dataset.wx:'';
    const wxv=wxt?'<span class="mcone">'+(wx.classList.contains('sev')?'<b class="soon">'+mapEsc(wxt)+'</b>':mapEsc(wxt))+'</span>':'';
    s=head(on?'Online':'Off · seen '+mapEsc(seen))+mapKv([[on@@card1@@?'Network':'Last on',mapEsc(where)@@card2@@],['Weather',wxv],
      ['Path',on&&n.ms!=null&&!n.ship?(n.relay?'<b class="rl">'+mapEsc(relayName(row.dataset.d))+'</b>':'direct'):''],
      ['Exit',mapEsc(out)],
      ['Used by',mapEsc(users.join(', '))],
      ['Relay',on&&row.dataset.rl?'<span class="viarl">'+mapEsc(relayTo(row.dataset.rl))+'</span>':''],
      ...(n.ship?shipKv():[]),
      ['Device',parts.filter((p)=>!/key expires/.test(p)).join(' · ')],
      ['Key',key||'']]);
    const tg=row.querySelector('.dtags');
    if(tg&&!tg.hidden&&tg.children.length)s+='<p class="mctags">'+tg.innerHTML+'</p>';@@card4@@
  }
  mapCallShow(s,h);
  if(row)el('mapcalldev').onclick=(e)=>{e.stopPropagation();mapCallClose();devShow(row);openSheet('devices');setTimeout(()=>row.scrollIntoView({block:'center',behavior:'smooth'}),360)};
  if(h.back)el('mapcallback').onclick=(e)=>{e.stopPropagation();mapGroupCard(h.back)};
}
// A cluster's card: its devices, online first, each with its round trip or
// when it was last seen; a tap opens that device's card, which leads back.
function mapGroupCard(h){
  const ns=nodesNow(),g=h.g.map((id)=>ns.find((n)=>n.id===id)).filter(Boolean);if(!mapcall||!g.length)return;
  g.sort((a,b)=>(b.on-a.on)||(b.me-a.me));
  const on=g.filter((n)=>n.on).length,t=areaName(g);
  const seen=(n)=>{const r=devRows().find((x)=>x.dataset.id===n.id);return r?((r.querySelector('.dseen')||{}).textContent||'').trim():''};
  // Each name with its weather chip, as in the Devices list.
  const chip=(n)=>{const r=devRows().find((x)=>x.dataset.id===n.id),w=r&&r.querySelector('.dwx');return w?' '+w.outerHTML:''};
  let s='<p class="mch"><span class="d'+(on?'':' off')+'"></span><b>'+mapEsc(t)+'</b><span class="mcms n">'+on+'<i>of '+g.length+' on</i></span></p><div class="mcgl">';
  g.forEach((n)=>{s+='<button type="button" data-id="'+mapEsc(n.id)+'"><span class="d'+(n.on?'':n.warn?' warn':' off')+'"></span><b>'+mapEsc(nameOf(n,false))+chip(n)+'</b>'+
    '<span class="'+(n.on&&n.relay?'rl':'')+'">'+(n.on?(n.ms!=null?n.ms+' ms'+(n.relay?' · relay':''):'online'):'off'+(seen(n)?' · '+mapEsc(seen(n)):''))+'</span></button>'});
  mapCallShow(s+'</div>'@@grp0@@,h);
  mapcall.querySelectorAll('.mcgl button').forEach((b)=>{b.onclick=(e)=>{e.stopPropagation();mapCard({id:b.dataset.id,x:h.x,y:h.y,back:{...h,t}})}});
}
mapsvg.addEventListener('click',(e)=>{
  const r=mapsvg.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  // The nearest dot or cluster within reach, else a name under the finger.
  let hit=null,bd=24;
  mapHits.forEach((h)=>{if(h.box)return;const d=Math.hypot(h.x-x,h.y-y);if(d<bd){bd=d;hit=h}});
  if(!hit)hit=mapHits.find((h)=>h.box&&x>=h.box.x0-4&&x<=h.box.x1+4&&y>=h.box.y0-4&&y<=h.box.y1+4)||null;
  if(hit)return hit.g?mapGroupCard(hit):mapCard(hit);
  if(mapcall&&!mapcall.hidden)return mapCallClose();
  openSheet('devices');
});
// Anywhere off the map, or Escape, puts a card away.
document.addEventListener('click',(e)=>{if(mapcall&&!mapcall.hidden&&!e.target.closest('#mapcard'))mapCallClose()});
document.addEventListener('keydown',(e)=>{if(e.key==='Escape')mapCallClose()});
if('ResizeObserver' in window)new ResizeObserver(()=>mapPaint()).observe(mapcard);
else addEventListener('resize',()=>mapPaint());
if(document.fonts)document.fonts.ready.then(()=>mapPaint(true));
mapDots();
`;

// String.raw like MAP_JS: no backtick and no dollar-brace in it.
const MAP_JS_STYLES = String.raw`/* ------------------------------------------------------- the map's styles */
// Night, Globe and Hybrid's neon look (1.1), as the app draws them
// in the cockpit. Real map is
// Apple's MapKit, which needs a key, so the page has the other six. The rest
// of the world is coarse outlines a few degrees true; inside the lower 48
// box the finer MAPWATER coasts win, as on Hybrid and Map. Public page only.
const MW_POLY=[[66,-168,70,-162,71,-156,70,-148,69.5,-141,69,-135,70,-128,69,-120,68,-114,68,-108,68,-100,68,-95,64,-90,60,-94,57,-92.5,55,-82,51,-79.5,55,-77,58.5,-77,62.5,-78,62,-73,60,-69,58.5,-68,60,-65,55,-60,52,-56,50,-60,49,-64,47,-60,45,-61,44,-66,43,-70,41.5,-70,40.5,-74,39,-74.5,37,-76,35,-75.5,32,-80.5,30,-81.3,27,-80,25.2,-80.4,25.5,-81.2,27.5,-82.6,29.8,-83.6,30,-85.5,30.4,-88,29,-89.3,29.5,-92,29.7,-94,27.5,-97.3,25,-97.5,22,-97.8,19,-96,18.5,-94.5,18.5,-91.5,21,-90.3,21.5,-87,18.5,-87.8,16,-88.5,15.8,-84,14.5,-83.2,11,-83.7,9.5,-82,9,-79.5,9.5,-78,8,-77.5,7.5,-77.8,7.5,-80,8.5,-83,10,-85.7,12.5,-87.5,14,-91.5,15.8,-94,16,-97.5,18,-102.5,20,-105.5,23,-106.5,26,-109.2,29.5,-112.5,31.7,-114.7,28,-112.5,24.5,-110.5,23,-109.7,25,-112,27,-114.5,30,-116,32.5,-117.1,34,-118.5,34.5,-120.6,37,-122.3,38,-123,40.4,-124.4,43,-124.4,46.2,-124,48.4,-124.7,49,-123,50.5,-127.5,54,-130.5,56,-133,58.5,-137,60,-142,60.5,-146.5,59,-151.5,57.5,-154,56,-158.5,54.8,-163,58.5,-157.5,58.8,-162,60.5,-165,62.5,-164.8,64.5,-161,64.4,-165,65.6,-168],[60,-43,65,-40,70,-22,76,-19,81.5,-12,83.5,-35,82,-55,78,-72,76,-68,73,-56,69,-51,66,-53.5,61.5,-49],[62.5,-65,66.5,-61.5,70.5,-68,73.5,-77,73,-85,70,-87,68,-78,66,-74,64,-78,62.5,-72],[69,-115,71,-118,73,-120,76,-118,77,-100,80,-90,82.5,-70,80,-70,76,-80,74,-95,72,-96,69,-100,68,-108],[21.8,-84.9,23.1,-82.5,23.2,-80.5,22,-77.5,20,-74.2,19.9,-77.7,21.7,-79.5,21.9,-82],[19.9,-72.8,19.7,-69,18.4,-68.4,18,-71.5,18.3,-74.4],[12.4,-71.7,11,-74.5,9.5,-76,8,-77.3,7,-77.8,4,-77.3,1.5,-79,-1,-80.5,-4.5,-81.3,-6,-81,-10,-78.5,-14,-76.3,-18,-71,-23,-70.5,-30,-71.5,-37,-73.5,-42,-74,-47,-75.5,-52,-75,-54,-72,-55,-68,-54,-65.5,-52.5,-68.5,-50,-69,-47.5,-65.8,-45,-67.5,-42.5,-63.8,-40.5,-62.2,-38.5,-57.6,-36,-56.8,-34.8,-55,-33,-52.7,-30,-50.3,-25.5,-48.3,-23,-43,-22,-41,-18,-39.5,-13,-38.5,-10,-36,-7,-35,-5,-36.5,-3,-40,-2.5,-44,-1,-48.5,0,-50.5,2,-51,4.5,-51.5,5.8,-55,6.8,-58.5,8.5,-60,10.7,-61.8,10.5,-64.5,10.8,-68,11.5,-70],[37,-9,38.7,-9.5,42,-9,43.7,-8,43.4,-1.8,46,-1.2,47.5,-3,48.5,-4.7,48.7,-1.5,49.7,0,51,2,51.5,3.8,53,4.8,53.5,7,54,8.8,55.5,8.2,57.7,10.5,56.5,10.3,54.5,10.5,54.2,13.5,54.5,16,54.8,18.5,55.7,21,57.5,21.5,59.4,24,60.5,28.5,60.1,25,60,22.5,61.5,21.5,63.5,22.5,65.8,24.5,64,20.8,62.5,17.5,60.5,17.3,59.3,18.5,57.5,16.6,56,14.5,55.4,13,56.5,12.6,58.2,11.5,59,10.5,58,7,58.8,5.6,61,5,63,7,65,11,67.5,14.5,69.5,18,70.5,23,71,28,70,31,69.2,33,68,41,66.5,40,64.5,40,66,44,68.5,44,68,53,69.5,58,68.5,60.5,70.5,66,72.5,69,73.5,80,72,83,75.5,88,77.5,104,76,112,73.5,118,73,128,71.5,132,72.5,140,72,150,70.5,160,69.5,170,69.5,180,65,180,62.5,177,60,170,59.5,163,57,163,55,162,52,158,51,156.6,55,155.6,57.5,156.5,59.3,154,59.5,149,59,143,56,138,54,141,52,141.3,48.5,140.3,46,138,43,135,42.5,131,42.5,130.5,39.8,129,37.5,129.4,35.2,129.2,34.7,126.5,37,126.5,37.8,126,39.8,124.3,39,121.2,37.4,122.5,36,120.2,35,119.3,33,120.8,31.5,121.9,30,122,27.5,120.6,25,119,23.5,117,22.5,114.5,21.5,111,21.5,108,20.3,106.5,18,106.4,16,108.2,12.5,109.3,10.5,107,8.6,104.8,10.4,104.4,12.5,102.3,13.5,100.5,12.5,100,10,99.2,7.5,100.5,6.5,101.5,3,103.4,1.4,104,2.5,101.3,5.5,100.3,8,98.3,10,98.5,13,98.5,16,97.7,16.5,94.5,18.5,94.2,20.5,92.5,22,91.8,22.8,90.5,21.8,89,21.6,87,20,86.5,17.7,83.4,15.8,80.8,13,80.3,10.3,79.8,8.1,77.5,10,76.2,12.8,74.8,15.5,73.8,19,72.8,21,72.6,21,70.5,22.4,69,23.5,68.3,24.8,66.8,25.3,63,25.2,58.8,26.7,57,27.2,55,29.5,50,30.4,48.5,29.5,48,27,49.8,24.5,51.5,24.2,54,25.6,56.2,23.6,58.7,22.5,59.8,20,57.8,17,55,16,52,14,48.5,12.7,44,13.6,43.2,16,42.7,20,40.2,23,38.8,27.5,35.5,29.5,34.9,31.3,34.3,33,35.1,35,35.9,36.8,36,36.6,34.5,36.2,32.5,36.6,30.5,36.8,28,38.5,26.5,40,26.2,41.2,29.2,41.5,32,42,35,41.3,37.5,41,40,41.6,41.6,43,41,44.6,37.5,45,36.5,46.6,31,46,30.5,44,28.6,42.5,27.8,41.2,28.9,40.8,26.2,40,24,40.6,22.8,39,23.2,37.5,23.2,36.5,22.5,38,21,39.6,20,41.5,19.5,42.5,18.5,43.5,16,45,14,45.7,13.5,45.4,12.3,44,12.5,42,14.5,41,17,40,18.5,40.5,17,39.5,16.5,38,16,38.2,15.6,39.5,15.7,40.5,14.5,41.5,12.7,42.5,11,44,9.7,44.4,8.8,43.6,7,43.2,5.5,43.5,3.5,42.3,3.2,41.2,1.5,40.5,0.5,38.5,0,37.5,-1,36.7,-4.4,36,-5.6,37,-6.8],[69.5,-180,67,-174,66,-169.8,64.4,-173,65,-180],[31.2,32.3,31.5,30,31,28.5,32.5,23,32.8,21.5,30.5,19.5,31,17.5,32.5,15,33,11.5,34,10.5,35.5,11,37,11,37.3,9.8,36.8,8.5,36.9,5,36.6,2,35.8,-0.5,35.2,-2,35.8,-5.8,34,-6.9,31.5,-9.8,28.7,-11,26,-14.5,21,-17,16,-16.5,14.7,-17.5,12,-16.7,10,-14.5,8,-13,6.5,-11,4.5,-7.5,5,-4,5.5,-1,6,1.5,6.4,3.5,4.5,6,4.5,8.5,3.5,9.6,1,9.5,-1,9,-4,11.5,-6,12.3,-9,13,-12,13.7,-16,11.8,-20,13,-23,14.5,-26.5,15,-29,16.5,-32,18.2,-34.4,18.5,-34.7,20,-34,23,-33.8,26,-33,27.8,-31,30.2,-29,32.2,-26.5,32.9,-25,33.5,-23.5,35.4,-20,34.7,-18.5,36.5,-16,40,-11,40.5,-6.5,39,-4,39.7,-1.5,41.5,2,45.2,5,48,8,50,10.5,51.2,11.8,51,11.5,49,10.5,44.5,11.5,43.2,13,43,15.5,41,18,38.5,22,37,24,35.6,27.5,33.8,29.9,32.5],[-12,49.3,-15.5,50.4,-25,47.1,-25.5,45,-21.5,43.3,-16,44.5],[-10.7,142.5,-14,143.5,-16,145.4,-19,146.4,-21,149,-23.5,151,-26,153.1,-28.5,153.6,-32,152.5,-34,151.2,-37.5,150,-38.5,146.5,-38.3,144.5,-38.5,141,-37.8,140,-35.6,138.1,-34,137.5,-32.5,134,-31.6,131,-31.7,128,-33.8,123.5,-34,120,-35,117.5,-34.3,115,-31.5,115.7,-28,114.2,-25.5,113.5,-22,113.8,-20.5,117,-19.5,121,-17,122.5,-14.5,125.5,-14,127.5,-15,129.5,-12.4,130.8,-11.3,132.5,-12.3,136.5,-15,135.5,-17.5,140.5,-15.5,141.5,-12.5,141.7],[-40.8,144.7,-41,148.3,-43.3,147.9,-43.5,146,-42.3,145.2],[-34.5,172.7,-37.5,175.8,-37.6,178.5,-39.6,177,-41.6,175.2,-40,174.3,-38,174.7,-36.5,174.2],[-40.6,172.7,-41.7,174.3,-43.8,173.1,-46.6,169.2,-46.2,166.6,-43.5,170,-41.5,171.8],[50.1,-5.7,50.6,-3.5,50.8,0.3,51.3,1.4,52.5,1.7,53.5,0.2,55,-1.4,56,-2.7,57.7,-1.8,58.6,-3,58.5,-5,57,-5.8,55.5,-5.6,54.7,-5,54.5,-3.4,53.3,-3.1,52.8,-4.7,51.7,-5.2,51.4,-3.3,51.2,-4.3],[51.5,-9.8,52.2,-6.3,54,-6,55.3,-7.3,54.6,-8.6,53.4,-10.1],[63.4,-20,64.1,-22.6,65.5,-24.5,66.5,-22.5,66.2,-15,65,-13.6,64,-16],[31,130.7,33.5,129.6,34.4,131.3,35.5,133,36,136,37.5,137,37.9,139.2,40,140,41.4,140.2,43.3,140.4,45.4,141.9,44,145.3,43,145.5,42,143.2,42.6,141,41.3,141.4,39.5,142,38.2,141,36,140.7,35,139.8,34.6,138.2,33.5,135.7,33.3,133.2,32.8,132,31.3,131.4],[25.2,121.5,22,120.8,23,120.1],[9.8,80.1,8,81.8,6,81.7,6.2,80.1],[18.5,120.8,18.3,122.2,16,121.8,14,124,13,123.8,13.8,120.6,16,119.8],[9.8,125.5,7,126.6,6,125.2,7,122,8.5,123.5],[5.6,95.3,3,98,0,103.8,-3.5,106,-5.9,105.7,-4,102.5,0,99.3,3,96.3],[-6,106,-6.9,112.6,-7.9,114.4,-8.7,114.4,-7.6,108,-6.8,105.2],[7,116.8,5,119.2,1,118.9,-1.5,116.5,-4,114.5,-3,110.2,1,109,2,111.5,4.5,114,6,116],[1.4,124.9,0.4,120.2,-5.6,119.5,-4.5,123.3,-1,121.8],[-0.8,131,-2.5,134,-1.5,138,-3.2,141,-5.5,145.7,-6.8,147.8,-10.5,150.5,-8.5,143.5,-9.1,141,-8,138.5,-4.5,135.3,-4,132.5,-2.5,132.2,-1.5,130.9],[-66,-180,-66,-120,-72,-100,-73,-75,-64,-58,-70,-40,-70,0,-68,40,-66,80,-66,120,-68,160,-72,170,-66,180,-90,180,-90,-180]];
const MW_CITY=[[40.71,-74,10],[34.05,-118.24,9],[41.88,-87.63,8],[29.76,-95.37,7],[32.78,-96.8,7],[33.45,-112.07,6],[39.95,-75.17,6],[29.42,-98.49,4],[32.72,-117.16,5],[37.77,-122.42,7],[37.34,-121.89,4],[30.27,-97.74,4],[30.33,-81.66,3],[39.96,-83,4],[39.77,-86.16,4],[35.23,-80.84,4],[47.61,-122.33,6],[39.74,-104.99,5],[38.9,-77.04,7],[42.36,-71.06,6],[36.16,-86.78,4],[42.33,-83.05,6],[35.47,-97.52,3],[45.52,-122.68,4],[36.17,-115.14,5],[35.15,-90.05,3],[38.25,-85.76,3],[39.29,-76.61,4],[43.04,-87.91,3],[35.08,-106.65,2],[32.22,-110.97,3],[36.74,-119.79,2],[38.58,-121.49,4],[39.1,-94.58,4],[33.75,-84.39,7],[25.76,-80.19,7],[27.95,-82.46,5],[28.54,-81.38,4],[44.98,-93.27,5],[41.5,-81.69,4],[40.44,-79.99,4],[38.63,-90.2,4],[39.1,-84.51,4],[29.95,-90.07,3],[40.76,-111.89,4],[35.78,-78.64,3],[33.52,-86.8,3],[37.54,-77.44,3],[42.89,-78.88,3],[41.26,-95.93,2],[43.65,-79.38,7],[45.5,-73.57,6],[49.28,-123.12,5],[51.05,-114.07,3],[53.55,-113.49,3],[45.42,-75.7,3],[49.9,-97.14,2],[19.43,-99.13,9],[20.67,-103.35,5],[25.69,-100.32,5],[32.51,-117.04,3],[23.11,-82.37,3],[31.76,-106.49,3],[32.78,-79.93,2],[35.96,-83.92,2],[35.05,-85.31,2],[34.75,-92.29,2],[41.59,-93.62,2],[43.62,-116.2,2],[47.66,-117.43,2],[43.07,-89.4,2],[42.96,-85.67,2],[41.76,-72.68,3],[41.82,-71.41,3],[36.85,-76.29,3],[34.85,-82.4,2],[32.3,-90.18,2],[37.69,-97.34,2],[36.15,-95.99,2],[34.73,-86.59,2],[32.08,-81.09,2],[38.04,-84.5,2],[39.76,-84.19,2],[41.65,-83.54,2],[43.16,-77.61,2],[42.65,-73.75,2],[51.5,-0.13,9],[48.86,2.35,8],[40.42,-3.7,6],[52.52,13.4,6],[41.9,12.5,5],[45.46,9.19,6],[52.37,4.9,5],[50.85,4.35,5],[53.55,10,4],[48.14,11.58,4],[48.21,16.37,4],[52.23,21.01,4],[59.33,18.07,3],[55.76,37.62,8],[41.01,28.98,7],[30.04,31.24,7],[6.52,3.38,5],[-26.2,28.05,5],[25.2,55.27,4],[19.08,72.88,8],[28.61,77.21,8],[12.97,77.59,5],[22.57,88.36,6],[39.9,116.4,8],[31.23,121.47,9],[23.13,113.26,8],[22.32,114.17,6],[37.57,126.98,8],[35.68,139.69,10],[34.69,135.5,7],[25.03,121.57,5],[13.76,100.5,6],[1.35,103.82,5],[-6.21,106.85,7],[14.6,120.98,6],[-33.87,151.21,6],[-37.81,144.96,6],[-27.47,153.03,4],[-31.95,115.86,3],[-36.85,174.76,3],[-23.55,-46.63,9],[-22.91,-43.17,7],[-34.6,-58.38,8],[-33.45,-70.67,5],[-12.05,-77.04,5],[4.71,-74.07,5],[53.35,-6.26,3],[53.48,-2.24,4],[41.39,2.17,5],[38.72,-9.14,3],[37.98,23.73,3],[50.45,30.52,4],[35.69,51.39,6],[24.86,67,6],[23.81,90.41,6],[10.82,106.63,5],[21.03,105.85,4],[3.14,101.69,4],[24.71,46.68,4],[-1.29,36.82,3],[-33.92,18.42,3],[50.08,14.44,3],[47.5,19.04,3],[47.37,8.54,3],[55.68,12.57,3],[59.91,10.75,2],[60.17,24.94,2],[50.11,8.68,4],[50.94,6.96,5]];
function mwIn(p,lat,lon){
  let c=false;
  for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){const yi=p[i],xi=p[i+1],yj=p[j],xj=p[j+1];if((yi>lat)!==(yj>lat)&&lon<(xj-xi)*(lat-yi)/(yj-yi)+xi)c=!c}
  return c;
}
const mwBox=(ps)=>ps.map((p)=>{let a0=90,a1=-90,o0=180,o1=-180;for(let i=0;i<p.length;i+=2){a0=Math.min(a0,p[i]);a1=Math.max(a1,p[i]);o0=Math.min(o0,p[i+1]);o1=Math.max(o1,p[i+1])}return [a0,a1,o0,o1]});
let mwB=null,mwWB=null,mwGrid=null,mwLights=null,globeTurn=null,globeMid=null,globeR=0;
// Land or water at a place.
function mwLand(lat,lon){
  if(!mwB){mwB=mwBox(MW_POLY);mwWB=mwBox(MAPWATER)}
  const inB=(b)=>lat>=b[0]&&lat<=b[1]&&lon>=b[2]&&lon<=b[3];
  if(lat>=24&&lat<=50&&lon>=-135&&lon<=-60){for(let i=0;i<MAPWATER.length;i++)if(inB(mwWB[i])&&mwIn(MAPWATER[i],lat,lon))return false;return true}
  for(let i=0;i<MW_POLY.length;i++)if(inB(mwB[i])&&mwIn(MW_POLY[i],lat,lon))return true;
  return false;
}
// On a one-degree grid, worked out once (the Globe reads it many times a turn).
function mwLandAt(lat,lon){
  if(!mwGrid){mwGrid=new Uint8Array(64800);for(let r=0;r<180;r++)for(let c=0;c<360;c++)mwGrid[r*360+c]=mwLand(-89.5+r,-179.5+c)?1:0}
  return mwGrid[Math.min(179,Math.max(0,Math.floor(lat+90)))*360+((Math.floor(lon+180)%360)+360)%360]===1;
}
// The app's seeded 64-bit generator, so the lights sit where the app puts
// them and never move.
function mwRng(seed){let s=BigInt(seed);const M=(1n<<64n)-1n;return ()=>{s=(s*6364136223846793005n+1442695040888963407n)&M;return Number(s>>11n)/9007199254740992}}
function mwAllLights(){
  if(mwLights)return mwLights;
  const rnd=mwRng(11),out=[];
  const scatter=(lat,lon,n,sg,br)=>{const k=Math.max(.2,Math.cos(lat*RAD));
    for(let i=0;i<n;i++){const r=sg*Math.sqrt(-2*Math.log(Math.max(1e-6,rnd()))),t=rnd()*2*Math.PI,la=lat+r*Math.sin(t),lo=lon+r*Math.cos(t)/k;
      if(!mwLand(la,lo))continue;out.push([la,lo,Math.min(1,br*(.45+.55*rnd())*(r<sg*.6?1:.7))])}};
  MW_CITY.forEach((c)=>scatter(c[0],c[1],Math.floor(c[2]*16),.08+.05*c[2],.55+c[2]*.04));
  // Small towns across the lower 48, thicker in the east.
  for(let i=0;i<900;i++){const la=25.5+rnd()*23,lo=-123.5+rnd()*56;if(!(rnd()<(lo>-100?.9:.35)&&mwLand(la,lo)))continue;scatter(la,lo,3+Math.floor(rnd()*4),.07,.38)}
  return mwLights=out;
}
function mwPath(P,p){let d='';for(let i=0;i<p.length;i+=2){const q=P.xy(p[i],p[i+1]);d+=(i?'L':'M')+f1(q.x)+','+f1(q.y)}return d+'Z'}
const mwDot=(x,y,r)=>'M'+f1(x-r)+','+f1(y)+'a'+r+','+r+' 0 1,0 '+f1(2*r)+',0a'+r+','+r+' 0 1,0 '+f1(-2*r)+',0';

// Night: the earth after dark. Black land on a blacker sea, a faint
// coast, soft city lights that never move, and each device's own few; the
// devices, drawn after, are the brightest things on it.
function mapNightEarth(P,W,H,pos){
  const a=P.xy(50,-135),b=P.xy(24,-60),bx=f1(Math.min(a.x,b.x)),by=f1(Math.min(a.y,b.y)),bw=f1(Math.abs(b.x-a.x)),bh=f1(Math.abs(b.y-a.y));
  const box='x="'+bx+'" y="'+by+'" width="'+bw+'" height="'+bh+'"';
  let s='<defs><mask id="nwm"><rect width="'+W+'" height="'+H+'" fill="#fff"/><rect '+box+' fill="#000"/></mask><clipPath id="nwc"><rect '+box+'/></clipPath>'+
    '<filter id="nlb" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>'+
    '<rect width="'+W+'" height="'+H+'" class="nsea"/><path mask="url(#nwm)" class="nland" d="'+MW_POLY.map((p)=>mwPath(P,p)).join('')+'"/>'+
    '<g clip-path="url(#nwc)"><rect '+box+' class="nland0"/><path class="nwater" d="'+MAPWATER.map((p)=>mwPath(P,p)).join('')+'"/></g>';
  const tl=P.ll(-4,-4),br=P.ll(W+4,H+4),ps=['','',''];
  const add=(la,lo,v)=>{if(la>tl.lat||la<br.lat||lo<tl.lon||lo>br.lon)return;const q=P.xy(la,lo),k=v>.7?2:v>.5?1:0;ps[k]+=mwDot(q.x,q.y,[.65,.85,1.05][k])};
  mwAllLights().forEach((l)=>add(l[0],l[1],l[2]));
  pos.forEach((n)=>{
    let h=7n;for(const ch of String(n.id))h=(h*31n+BigInt(ch.codePointAt(0)))%2147483647n;
    const rnd=mwRng(h),k=Math.max(.2,Math.cos(n.lat*RAD));
    for(let i=0;i<16;i++){const r=.07*Math.sqrt(-2*Math.log(Math.max(1e-6,rnd()))),t=rnd()*2*Math.PI;add(n.lat+r*Math.sin(t),n.lon+r*Math.cos(t)/k,.4+.4*rnd())}
  });
  return s+'<g filter="url(#nlb)">'+ps.map((d,i)=>d?'<path d="'+d+'" class="nlg'+i+'"/>':'').join('')+'</g>'+ps.map((d,i)=>d?'<path d="'+d+'" class="nlp'+i+'"/>':'').join('');
}

// Hybrid: a deep blue middle going darker to the edges, brighter
// land in two tones (every fourth dot violet), a glowing coast, day and
// night a little lighter, a soft halo under the mothership in its state's
// color; the lines glow teal to violet (CSS).
function mapNeon(P,W,H,ship){
  let s='<defs><radialGradient id="hbg" gradientUnits="userSpaceOnUse" cx="'+f1(W*.45)+'" cy="'+f1(H*.42)+'" r="'+f1(Math.max(W,H)*.78)+'"><stop offset="0" stop-color="#0d1430"/><stop offset="1" stop-color="#05070e"/></radialGradient>'+
    '<linearGradient id="hln" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8fe6d8"/><stop offset="1" stop-color="#c9a8ff"/></linearGradient>'+
    '<filter id="hgl" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur in="SourceGraphic" stdDeviation="1.8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'+
    '<radialGradient id="hhalo"><stop offset="0" class="hh0"/><stop offset="1" class="hh1"/></radialGradient></defs>'+
    '<rect width="'+W+'" height="'+H+'" fill="url(#hbg)"/>';
  const tl=P.ll(0,0),br=P.ll(W,H);
  if(!(tl.lat>54||br.lat<22||tl.lon<-130||br.lon>-60)){
    let dots='';
    for(let j=0;j<4;j++)for(let i=0;i<4;i++)dots+='<circle cx="'+(3+6*i)+'" cy="'+(3+6*j)+'" r="1.1" class="'+((i+j)%4?'hb':'hv')+'"/>';
    const d=MAPWATER.map((w)=>mwPath(P,w)).join(' ');
    s+='<defs><pattern id="hlp" width="24" height="24" patternUnits="userSpaceOnUse">'+dots+'</pattern>'+
      '<mask id="hlm"><rect width="'+W+'" height="'+H+'" fill="#fff"/><path d="'+d+'" fill="#000"/></mask></defs>'+
      '<rect width="'+W+'" height="'+H+'" fill="url(#hlp)" mask="url(#hlm)"/><path d="'+d+'" class="hcoast"/>';
  }
  s+=nightLayer(P,W,H,'mnight');
  if(ship)s+='<circle cx="'+f1(ship.x)+'" cy="'+f1(ship.y)+'" r="48" fill="url(#hhalo)" class="hhalo"/>';
  return s;
}

// Globe: an orthographic view of the whole earth, turned to the
// middle of the devices (or where a drag left it), filling the card's
// height. Only the near side is drawn, and only the devices on it.
function globeView(pos,W,H,T,bot){
  if(!pos.length)return null;
  const c={x:W/2,y:(T+H-bot)/2+2},r=Math.max(60,Math.min(W-36,H-bot-T-26)/2);
  const mid=globeTurn||{lat:pos.reduce((a,n)=>a+n.lat,0)/pos.length,
    lon:Math.atan2(pos.reduce((a,n)=>a+Math.sin(n.lon*RAD),0),pos.reduce((a,n)=>a+Math.cos(n.lon*RAD),0))/RAD};
  globeMid=mid;globeR=r;
  const sp=Math.sin(mid.lat*RAD),cp=Math.cos(mid.lat*RAD);
  return {c,r,
    xy:(lat,lon)=>{const p=lat*RAD,l=(lon-mid.lon)*RAD,cc=sp*Math.sin(p)+cp*Math.cos(p)*Math.cos(l);
      return cc>.03?{x:c.x+r*Math.cos(p)*Math.sin(l),y:c.y-r*(cp*Math.sin(p)-sp*Math.cos(p)*Math.cos(l))}:null},
    facing:(lat,lon)=>sp*Math.sin(lat*RAD)+cp*Math.cos(lat*RAD)*Math.cos((lon-mid.lon)*RAD)};
}
function mapGlobe(G,W,H){
  let s='',seed=7;
  const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<90;i++)s+='<circle cx="'+f1(rnd()*W)+'" cy="'+f1(rnd()*H)+'" r="'+[.5,.6,.7,.9,1.1][Math.floor(rnd()*5)]+'" class="bgs" opacity="'+(.12+rnd()*.43).toFixed(2)+'"/>';
  const c=G.c,r=G.r,cc='cx="'+f1(c.x)+'" cy="'+f1(c.y)+'"';
  s+='<defs><radialGradient id="gat" gradientUnits="userSpaceOnUse" '+cc+' r="'+f1(r*1.1)+'"><stop offset=".84" stop-color="#7f9cff" stop-opacity="0"/><stop offset=".91" stop-color="#7f9cff" stop-opacity=".42"/><stop offset="1" stop-color="#7f9cff" stop-opacity="0"/></radialGradient>'+
    '<radialGradient id="gbl" gradientUnits="userSpaceOnUse" cx="'+f1(c.x-r*.3)+'" cy="'+f1(c.y-r*.35)+'" r="'+f1(r*1.6)+'"><stop offset="0" stop-color="#101a3a"/><stop offset="1" stop-color="#060914"/></radialGradient></defs>'+
    '<circle '+cc+' r="'+f1(r*1.1)+'" fill="url(#gat)"/><circle '+cc+' r="'+f1(r)+'" fill="url(#gbl)"/>';
  // Lines of latitude and longitude, every 30 degrees.
  let g='';
  const tr=(pts)=>{let open=false;pts.forEach((p)=>{const q=G.xy(p[0],p[1]);if(q){g+=(open?'L':'M')+f1(q.x)+','+f1(q.y);open=true}else open=false})};
  for(let lo=-180;lo<180;lo+=30){const a=[];for(let la=-90;la<=90;la+=3)a.push([la,lo]);tr(a)}
  for(let la=-60;la<=60;la+=30){const a=[];for(let lo=-180;lo<=180;lo+=3)a.push([la,lo]);tr(a)}
  // Dotted land, about 5 px apart however big the earth is; dimmer toward the rim.
  const d=Math.max(1,Math.min(4,Math.round(5/(r*RAD)))),dr=f1(Math.min(1.5,.9+r/600));
  let fr='',rim='';
  for(let lat=-88+d/2;lat<88;lat+=d){
    const st=d/Math.max(.12,Math.cos(lat*RAD));
    for(let lon=-180+(lat*7)%st;lon<180;lon+=st){
      if(!mwLandAt(lat,lon))continue;
      const q=G.xy(lat,lon);
      if(!q||q.x<-8||q.x>W+8||q.y<-8||q.y>H+8)continue;
      if(G.facing(lat,lon)>.45)fr+=mwDot(q.x,q.y,dr);else rim+=mwDot(q.x,q.y,dr);
    }
  }
  return s+'<path d="'+g+'" class="ggrat"/><path d="'+rim+'" class="grim"/><path d="'+fr+'" class="gfront"/><circle '+cc+' r="'+f1(r)+'" class="gedge"/>';
}
// What a style draws under everything on the map; null for Map, which keeps
// its dotted land and night shade (landLayer, nightLayer).
function mapBack(v,P,W,H,G,pos){
  if(v==='g')return G?mapGlobe(G,W,H):'';
  if(v==='n')return mapNightEarth(P,W,H,pos);
  if(v==='h')return mapNeon(P,W,H,pos.find((n)=>n.ship));
  return null;
}
// Globe turns as you drag it, with a finger or the mouse; a double tap or
// click puts it back round the devices. The click a drag ends with is no tap.
{let g0=null,moved=false,raf=0;
  const on=()=>document.body.dataset.map==='g';
  mapsvg.addEventListener('pointerdown',(e)=>{if(!on()||!globeMid||e.button>0)return;g0={x:e.clientX,y:e.clientY,lat:globeMid.lat,lon:globeMid.lon,id:e.pointerId};moved=false});
  mapsvg.addEventListener('pointermove',(e)=>{
    if(!g0||e.pointerId!==g0.id)return;
    const dx=e.clientX-g0.x,dy=e.clientY-g0.y;
    if(!moved&&Math.hypot(dx,dy)<6)return;
    if(!moved){moved=true;try{mapsvg.setPointerCapture(e.pointerId)}catch(_){}}
    const k=180/Math.PI/(globeR||150);
    globeTurn={lat:Math.max(-80,Math.min(80,g0.lat+dy*k)),lon:((g0.lon-dx*k)%360+540)%360-180};
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;mapPaint(true)});
  });
  const end=()=>{if(g0&&moved)mapsvg.dataset.dragged=String(Date.now());g0=null};
  mapsvg.addEventListener('pointerup',end);mapsvg.addEventListener('pointercancel',end);
  mapcard.addEventListener('click',(e)=>{if(Date.now()-Number(mapsvg.dataset.dragged||0)<500){e.stopPropagation();e.preventDefault()}},true);
  mapsvg.addEventListener('dblclick',()=>{if(on()&&globeTurn){globeTurn=null;mapPaint(true)}});
}
`;

// The public map's devices with no place, in two parts so the
// personal edition's page stays byte for byte as it was: the @@name@@ marks
// in MAP_JS_C, which its page drops and the public page fills from MAP_PUB,
// and MAP_JS_ORBIT after it on the public page alone.
const MAP_PUB = {
  // drawGeo: no place for the server either, the schematic; else room for
  // the ring round the server in the frame, the ring placed after the
  // magnifier, its dots off the stretch the glass covers; the placed
  // devices' names and the pills keep off its dots, and its own names come
  // after the placed devices', keeping off them and their lines.
  geo0: "if(ORB&&ORB.c)return drawOrbit(ns,W,H,T,hy?'h':'a');",
  gpad: ".concat(orbitRoom(pos,(q,b)=>proj(pad(q,.08,.6),b,4),{x0:30,y0:top+8,x1:W-30,y1:H-bot-10}))",
  geo1: "const OP=ORB&&ship?orbitPlace(ship,W,H,top,bot,pos.filter((n)=>n!==ship),.15,L&&L.box):null;",
  geo2: "const OS=OP?orbitDraw(OP,(b)=>inCard(W,H-bot,top)(b)&&!(L&&hit(b,L.box)),pos,named,false,pos.filter((n)=>n!==ship&&n.on&&!gOf(n).includes(ship)).flatMap((n)=>lineBoxes(at(n),ship,.15,'g'+gs.indexOf(gOf(n))))):null;",
  geo3: "if(OS)s+=OS.ring+OS.dots+OS.names;",
  geo4: "if(OP)OP.pts.forEach((p)=>keep.push({x0:p.x-6,x1:p.x+6,y0:p.y-6,y1:p.y+6}));",
  // The radar puts the server in the middle whether or not it has a place,
  // its ring placed before the placed devices' names, which keep off its
  // dots; the ring's names keep off those names (RNAMES), their lines, the
  // server's name, however long, and the compass letters.
  rpos: "||!!n.hub",
  rlab: ",RNAMES=[]",
  // With the ring, the server's name stops short of the E (markFit), on
  // the right as shipLeft always puts it here (its avoid box is the left
  // half), now said outright since the narrower width would move it.
  rw: "ORB?Math.min(W,cx+R+10):",
  rside: ",false",
  radar0: "const RO=ORB?orbitPlace({x:cx,y:cy},W,H,T,34,pts,0):null;if(RO)dots.push(...RO.pts);",
  radar: "if(RO){const O=orbitDraw(RO,clear,pts,RNAMES.concat([shipSide(cx,cy,ship,false)],[[0,-R-8],[R+10,3],[0,R+15],[-R-10,3]].map((t)=>({x0:cx+t[0]-6,x1:cx+t[0]+6,y0:cy+t[1]-9,y1:cy+t[1]+2}))),false,gs.filter((g)=>g.some((p)=>p.n.on)).flatMap((g,i)=>lineBoxes(avg(g),{x:cx,y:cy},0,'g'+i)));s+=O.ring+O.dots+O.names}",
  // Stars: room round the server in its frame too; its ring placed before
  // the placed devices' names, the pills and the area captions, which keep
  // off its dots.
  stars0: "if(ORB&&ORB.c)return drawOrbit(ns,W,H,T,'c');",
  spad: ".concat(orbitRoom(pos,(q,b)=>proj(q,b,3),{x0:48,y0:T+26,x1:W-48,y1:H-58}))",
  stars2: "const SO=ORB&&sp?orbitPlace(sp,W,H,T,34,pts.filter((p)=>p!==sp),.12):null;if(SO)SO.pts.forEach((p)=>keep.push({x0:p.x-6,x1:p.x+6,y0:p.y-6,y1:p.y+6}));",
  stars1: "if(SO){const O=orbitDraw(SO,inCard(W,H-34,T),pts,taken,true);s+=O.ring+O.dots+O.names}",
  // VoiceOver's line: the server is no device; how many have no place.
  label0: "const S=ns.find((n)=>n.srv);ns=ns.filter((n)=>!n.srv);",
  label1: "+(S&&S.city?', mothership in '+S.city:'')+(ORB?', location unknown for '+ORB.list.length:'')",
  // The last report drawn dim with its time, placed or not.
  last: "||!!(MAPSRV&&mapLast()&&nodesNow().length)",
  ns: "orbitNodes(ns);",
  // Whenever the ring is drawn, the range rings' miles go: they would read
  // as how far the ring's devices are (the compass letters stay).
  paint: "mapsvg.classList.toggle('orbit',!!ORB);",
  // A ring's name with no clear spot is left out (THIS DEVICE's never is):
  // labels() otherwise prints it on whatever its best spot covers.
  lab: "if(it.drop&&bp>=10)return;",
  // The server's name, cut short with an ellipsis where it would run off
  // the card on its side (a long name in the middle of the Radar).
  fit0: "markFit(",
  fit1: ",left?x-23:W-23-x)",
  // The server's own card; "Location unknown" where a device's city would be.
  card0: "if(MSRV&&h.id===MSRV.id)return srvCard(h);",
  // Apple Weather's mark and Legal at the foot of a card that shows a
  // reading (1.0.7, App Review 5.2.5), in the app (WX_JS) where weather is.
  card4: "if(wxv&&typeof mapWxFoot==='function')s+=mapWxFoot();",
  grp0: "+(s.indexOf('class=\"dwx')>=0&&typeof mapWxFoot==='function'?mapWxFoot():'')",
  card1: "||!where",
  card2: "||(n.ok?'':'Location unknown')",
  card3: "||(n.ok?'':'Location unknown')",
  // A name's box as wide as it is drawn (labW), so a long one in wide
  // letters stays on the card (1.0.7).
  labw0: "labW(it,",
  labw1: ")",
  // The empty map's line: there's no box in public (the helper isn't built).
  none0: "'The map fills in once your devices show up.'||",
  none1: "'The chart fills in once your devices show up.'||",
  // The map's styles (1.1, MAP_JS_STYLES): Night and Globe after Map, as the
  // app orders them (Real map, Apple's MapKit, needs a key: not here).
  views: "MAPVS.splice(2,0,'n','g');Object.assign(MAPNAMES,{n:'Night',g:'Globe'});\n",
  // Globe: the earth turned to the devices' middle, only the near side's
  // devices drawn, at their spots on it.
  geoG: "const MV=document.body.dataset.map||'h',GV=MV==='g'?globeView(ns.filter((n)=>n.ok),W,H,T,34):null;",
  gfront: "&&(!GV||!!GV.xy(n.lat,n.lon))",
  gxy0: "(GV||",
  gxy1: ")",
  // Each style's own ground (mapBack): Hybrid's neon, Night's earth, the
  // Globe; Map keeps its dotted land and night shade.
  gland0: "mapBack(MV,P,W,H,GV,pos)??(",
  gland1: ")",
  // A sideways drag on the Globe turns it rather than changing the style.
  gswipe: "||document.body.dataset.map==='g'",
};
const mapJs = (js, pub) => js.replace(/@@(\w+)@@/g, (_, k) => {
  if (!pub) return "";
  if (MAP_PUB[k] === undefined) throw new Error(`MAP_PUB has no ${k}`);
  return MAP_PUB[k];
});

// String.raw like MAP_JS: no backtick and no dollar-brace in it.
const MAP_JS_ORBIT = String.raw`/* ---------------------------------------------------- names' widths */
// A name's width as the map draws it (1.0.7): the letter count's guess ran
// short for wide letters, so a long name in Ws ran off the card's edge.
// Measured in the map's own fonts (.nl and .nls, .nlf under them), never
// less than the guess, so names that fit as they were still sit where they
// did; the guess alone where the page can't measure.
let labCtx=null;
function labW(it,est){
  try{
    if(!labCtx)labCtx=document.createElement('canvas').getContext('2d');
    const m=(t,px,ls)=>{labCtx.font='500 '+px+'px "Chakra Petch",sans-serif';return labCtx.measureText(String(t)).width+String(t).length*px*ls};
    return Math.max(est,Math.max(m(it.t,it.small?9.5:10.5,it.small?0:.03),it.sub?m(it.sub,9.5,0):0)+4);
  }catch(_){return est}
}
/* ------------------------------------------------------------ the orbit */
// A device its source gives no place (headscale's API names none) is drawn
// round the server, not left off the map: evenly on a ring about the
// server's dot, in screen space, in name order, in the dots the placed ones
// wear. No line or route goes to it, and its card says "Location unknown".
// Placed devices stay where they are. A server with no place either (a host
// behind a proxy, a MagicDNS name, or before its lookup) sits in the middle
// with every device round it and no map beneath, so nothing says where
// anything is. MAPSRV: the server's name, and its place when known.
// ORB: this drawing's orbit, or null (pts: its dots, at: its center, once
// placed). MSRV: the server's own dot, when no device is the server. Only
// while some device has no place: a map with every device placed (the
// helper's) draws as it always has, with no server dot, lines, pills or
// range rings of its own.
// RNAMES: the Radar's placed devices' names, for the ring's to keep off.
let ORB=null,MSRV=null,RNAMES=[];
function orbitNodes(ns){
  ORB=null;MSRV=null;
  // The ship sits where the server is: a city picked by hand wins over where
  // its own node's address looks up (MAPSRV ranks them; 1.0.12).
  const ship=ns.find((n)=>n.ship);
  if(ship&&MAPSRV&&Number.isFinite(MAPSRV.lat)&&Number.isFinite(MAPSRV.lon)){ship.lat=MAPSRV.lat;ship.lon=MAPSRV.lon;ship.ok=true}
  if(!MAPSRV||!ns.some((n)=>!n.ok))return;
  let hub=ns.find((n)=>n.ship);
  if(!hub){
    const ok=Number.isFinite(MAPSRV.lat)&&Number.isFinite(MAPSRV.lon);
    hub=MSRV={id:'@server',name:MAPSRV.name,on:true,me:false,warn:false,exit:false,ship:true,srv:true,lat:ok?MAPSRV.lat:NaN,lon:ok?MAPSRV.lon:NaN,ok,
      hasNet:false,city:ok?MAPSRV.city||'':'',asn:'',org:'',net:MAPSRV.net||'',ms:null,relay:false,xid:'',rl:[]};
    ns.push(hub);
  }
  const list=ns.filter((n)=>n!==hub&&(!hub.ok||!n.ok));
  if(!list.some((n)=>!n.ok))return;
  list.sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base',numeric:true})||(a.id<b.id?-1:a.id>b.id?1:0));
  list.forEach((n)=>{n.orb=true;n.ok=false});
  hub.hub=true;
  ORB={c:!hub.ok,srv:hub,list,pts:[]};
}
// Where each one goes, round c (the server's point). The ring keeps the
// server's mark and name clear and grows with the room round it, so a dot
// never sits on the server or on its neighbor (40 px apart while there's
// room); past what one ring holds, more rings inside it. Its breaks at 3
// and 9 o'clock, like the brand's broken rings, are where the server's name
// goes, and no dot sits in one: evenly round the ring where that's so, else
// half above and half below. The order runs clockwise from the top.
// near: the placed devices' points. A ring keeps 10 px off each one's
// distance from the server, stepping in 12 px at a time (never under 40),
// then out while there's room, so no placed device sits on it and reads as
// one of its own; its dots keep 20 degrees off their dots' bearings and,
// past the ring, off where their lines to the server (bent bk) cross it,
// where they can.
function orbitPlace(c,W,H,T,bot,near,bk,skip){
  const L=ORB.list,N=L.length,box={x0:10,x1:W-10,y0:T+10,y1:H-bot-6};
  const gap=(r)=>Math.asin(Math.min(1,16/r))/RAD+4;
  // skip: the magnifier's glass and caption, drawn over the ring. Where it
  // covers a stretch of a ring, that ring's dots go evenly along the rest
  // (free: its whole degrees clear of the glass and the breaks), and it
  // holds that many fewer.
  const sk=skip&&{x0:skip.x0-8,x1:skip.x1+8,y0:skip.y0-8,y1:skip.y1+8};
  const free=(r)=>{
    if(!sk)return null;
    const g=gap(r),o=[];let cut=false;
    for(let t=.5;t<360;t++){const x=c.x+r*Math.cos(t*RAD),y=c.y+r*Math.sin(t*RAD),u=t%180;
      if(x>sk.x0&&x<sk.x1&&y>sk.y0&&y<sk.y1)cut=true;else if(Math.min(u,180-u)>=g)o.push(t)}
    return cut&&o.length?o:null;
  };
  const len=(r)=>{const f=free(r);return r*(f?f.length:360-4*gap(r))*RAD},cap=(r)=>Math.max(1,Math.floor(len(r)/26));
  const room=Math.min(c.x-box.x0,box.x1-c.x,c.y-box.y0,box.y1-c.y)-8;
  const pl=(near||[]).map((p)=>({x:p.x,y:p.y,d:Math.hypot(p.x-c.x,p.y-c.y),a:Math.atan2(p.y-c.y,p.x-c.x)/RAD})).filter((p)=>p.d>6);
  const clr=(r)=>Math.min(1e9,...pl.map((p)=>Math.abs(p.d-r)));
  const off=(r,hi)=>{const rr=[];for(let x=r;x>=40;x-=12)rr.push(x);for(let x=r+12;x<=hi;x+=12)rr.push(x);
    return rr.find((x)=>clr(x)>=10)||rr.reduce((a,x)=>(clr(x)>clr(a)?x:a),r)};
  const r0=Math.max(40,Math.min(room,Math.max(58,room*.58,40*N/((360-4*gap(58))*RAD))));
  const rs=[off(r0,Math.max(r0,room))];
  let held=cap(rs[0]);
  while(held<N&&rs[rs.length-1]-24>=40){const r=off(rs[rs.length-1]-24,0);rs.push(r);held+=cap(r)}
  let left=N;
  const counts=rs.map((r,i)=>{const k=i===rs.length-1?left:Math.min(left,Math.round(N*cap(r)/Math.max(held,N)));left-=k;return k});
  // Where a placed device's line crosses radius r: bent bk as latLink
  // draws it, so the bearing there isn't the straight one (a ring dot sat
  // on dns-pi's bent line, 20 degrees off its straight one).
  const cross=(p,r)=>{
    if(p.d<=r||!bk)return p.a;
    const dx=c.x-p.x,dy=c.y-p.y,qx=(p.x+c.x)/2+dy*bk,qy=(p.y+c.y)/2-dx*bk;let lo=0,hi=1,x=c.x,y=c.y;
    for(let i=0;i<24;i++){const u=(lo+hi)/2,v=1-u;x=v*v*p.x+2*v*u*qx+u*u*c.x;y=v*v*p.y+2*v*u*qy+u*u*c.y;if(Math.hypot(x-c.x,y-c.y)>r)lo=u;else hi=u}
    return Math.atan2(y-c.y,x-c.x)/RAD;
  };
  const pts=[];let at=0;
  rs.forEach((r,i)=>{
    const k=counts[i],g=gap(r);if(!k)return;
    const av=pl.map((p)=>cross(p,r)),on=(t)=>av.filter((a)=>Math.abs(((t-a)%360+540)%360-180)<20).length;
    let ts,step;const f=free(r);
    if(f){
      // Part of it under the glass: evenly along the free degrees, clockwise
      // from the top, shifted to keep off the placed devices where it can.
      const fs=f.sort((a,b)=>(a-270+720)%360-(b-270+720)%360);step=fs.length/k;
      let be=0,bw=1e9;
      for(let e=0;e<step;e++){let h=0;for(let j=0;j<k;j++)h+=on(fs[Math.floor(e+j*step)]);const w=h+Math.abs(e-step/2)/step/2;if(w<bw){bw=w;be=e}}
      ts=[...Array(k)].map((_,j)=>fs[Math.floor(be+j*step)]);
    }else{
      let best=null;
      for(let d=0;d<360/k;d++){let m=90,h=0;for(let j=0;j<k;j++){const t=(270+d+j*360/k)%360,u=t%180;m=Math.min(m,u,180-u);h+=on(t)}
        if(m>=g&&(!best||h<best.h||(h===best.h&&m>best.m+1e-6)))best={t0:270+d,h,m}}
      if(best){step=360/k;ts=[...Array(k)].map((_,j)=>(best.t0+j*step)%360)}
      else{const up=Math.ceil(k/2),dn=k-up,A=180-2*g;step=A/up;
        ts=[...Array(up)].map((_,j)=>180+g+(j+.5)*A/up).concat([...Array(dn)].map((_,j)=>g+(j+.5)*A/dn))}
    }
    ts.sort((a,b)=>(a-270+720)%360-(b-270+720)%360);
    const named=r*step*RAD>=30;
    ts.forEach((t)=>{pts.push({n:L[at++],t,named,
      x:Math.min(box.x1,Math.max(box.x0,c.x+r*Math.cos(t*RAD))),y:Math.min(box.y1,Math.max(box.y0,c.y+r*Math.sin(t*RAD)))})});
  });
  ORB.pts=pts;ORB.at={x:c.x,y:c.y};
  return {x:c.x,y:c.y,rings:rs.filter((r,i)=>counts[i]).map((r)=>({r,g:gap(r)-3})),pts};
}
// Room for the ring where placed devices frame the map: points as far from
// the server as the ring needs (at the frame's own scale) join the framing,
// so the server isn't left at an edge with its ring squeezed. frame: the
// view's projection of a list of places into box. Never more than the box
// holds: past one ring's room the ring takes rings inside it, so asking for
// more only zoomed the map out until its land went (14 or more devices).
// The server alone is framed in the middle with all the room there is.
function orbitRoom(pos,frame,box){
  const ship=pos.find((n)=>n.ship);
  if(!ORB||ORB.c||!ship||pos.length<2)return [];
  const need=Math.min(Math.max(58,40*ORB.list.length/((360-4*(Math.asin(16/58)/RAD+4))*RAD))+34,Math.min(box.x1-box.x0,box.y1-box.y0)/2-4),k=Math.cos(ship.lat*RAD);
  let add=[];
  for(let i=0;i<4;i++){const d=need/frame(pos.concat(add),box).s;
    add=[{lat:ship.lat+d,lon:ship.lon},{lat:ship.lat-d,lon:ship.lon},{lat:ship.lat,lon:ship.lon+d/k},{lat:ship.lat,lon:ship.lon-d/k}]}
  return add;
}
// The ring, thin and broken; the dots; their names, each on its outer side
// where there's room (labels(): ok, dots and more as it takes them, and
// the placed devices' lines), and left out where there's none, so a
// crowded ring's names never print over each other. THIS DEVICE's is
// placed first and always shown, even where the ring is too tight for the
// others'. off: "· off" after an offline device's name, as the Stars style
// writes it.
function orbitDraw(P,ok,dots,more,off,lines){
  let ring='',ds='';const lab=[];
  // The orbit's ring is not drawn (as the app); its devices
  // still sit round the mothership where it was.
  P.pts.forEach((p)=>{
    ds+=dotFor(p.n,p.x,p.y);
    const cs=Math.cos(p.t*RAD);
    if(p.named||p.n.me)lab.push({x:p.x,y:p.y,t:nameOf(p.n,off),cls:nameCls(p.n,'nl'),drop:!p.n.me,pref:cs>.38?0:cs<-.38?1:Math.sin(p.t*RAD)>0?2:3,hid:{id:p.n.id,x:p.x,y:p.y}});
  });
  lab.sort((a,b)=>(a.drop?1:0)-(b.drop?1:0));
  // lines: the placed devices' lines as lineBoxes, which a name would
  // rather not cross (Stars has them in more already); the names placed go
  // to more, the lines don't.
  const mm=(more||[]).concat(lines||[]),n0=mm.length;
  const names=labels(lab,P.pts.concat(dots||[],[{x:P.x,y:P.y}]),ok,mm);
  if(more)more.push(...mm.slice(n0));
  return {ring,dots:ds,names};
}
// The server's name, as long as room (px) holds at shipSide's 9.5 px a
// letter, else cut short with an ellipsis.
// The mothership's caption as wide as it is drawn (1.0.7: .ml, Michroma
// 8.5 px spaced .14em, in capitals), never less than its 9.5 px a letter
// guess, which is all a page that can't measure has. 24 Ws are some 300 px,
// not 228, and ran off the card.
function markW(t){
  t=String(t);const est=t.length*9.5;
  try{
    if(!labCtx)labCtx=document.createElement('canvas').getContext('2d');
    labCtx.font='400 8.5px Michroma,monospace';
    return Math.max(est,labCtx.measureText(t).width+t.length*8.5*.14);
  }catch(_){return est}
}
function markFit(t,room){
  if(markW(t)<=room)return t;
  let k=Math.max(4,Math.floor(room/9.5));
  while(k>4&&markW(t.slice(0,k-1)+'…')>room)k--;
  return t.length>k?t.slice(0,k-1)+'…':t;
}
// The server with no place: in the middle, where the radar puts it, with
// the Stars style's sky behind it and the Hybrid's sweep round it. A name
// too long for the card's right half moves it left, as far as 60 px from
// the edge, and only past that is the name cut short (shipMark, markFit).
function drawOrbit(ns,W,H,T,v){
  mapNight=[];
  const hub=ORB.srv,lw=Math.max(84,markW(String(hub.city||shortName(hub.name)).toUpperCase()));
  const c={x:Math.max(60,Math.min(W/2,W-23-lw)),y:(T+H-34)/2+4};
  let s='';
  if(v==='c'){let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
    for(let i=0;i<90;i++)s+='<circle cx="'+f1(rnd()*W)+'" cy="'+f1(rnd()*H)+'" r="'+[.5,.6,.7,.9,1.1][Math.floor(rnd()*5)]+'" class="bgs" opacity="'+(.12+rnd()*.43).toFixed(2)+'"/>'}
  const O=orbitDraw(orbitPlace(c,W,H,T,34),inCard(W,H-34,T),[],[shipSide(c.x,c.y,hub,false),{x0:c.x-13,x1:c.x+13,y0:c.y-13,y1:c.y+13}],v==='c');
  mapsvg.innerHTML=s+O.ring+O.dots+O.names+shipMark(c.x,c.y,W,hub,false,null,false);
  if(v==='h')placeSweep(c.x,c.y,Math.hypot(W,H)*.55);else msweep.hidden=true;
}
// The server's own card: up or down as the checks say, and where it is
// (1.0.7): its network when one is known (the helper's), its place (the
// city picked in the app, or the phone's lookup), the weather there with
// Apple's credit, in the app. "Location unknown" only when nothing is
// known, with the one place to fix it: the app's Settings.
// srvH, srvShown: the server's card while it is the one open, so the
// weather's answer can draw it again (srvRedraw, from wxAsk): a card opened
// before the reading came would otherwise show none until opened again.
let srvH=null,srvShown='';
function srvRedraw(){if(srvH&&!mapcall.hidden&&mapcall.innerHTML===srvShown)srvCard(srvH)}
function srvCard(h){
  const down=document.body.dataset.s==='core',S=MAPSRV||{};
  const w=typeof wxAt==='function'?wxAt(wxSrvPlace()):null;
  const wx=w&&Number.isFinite(w.t)?'<span class="mcone">'+mapEsc(wxEmojiP(w)+' '+wxFullP(w))+'</span>':'';
  const where=S.place||(Number.isFinite(S.lat)&&Number.isFinite(S.lon)?S.lat.toFixed(2)+', '+S.lon.toFixed(2):'');
  const app=typeof srvSettings==='function';
  mapCallShow('<div class="mch"><span class="mcopen"><span class="d'+(down?' off':'')+'"></span><b>'+mapEsc(MSRV.name)+'</b></span></div>'+
    '<p class="mcb"><span class="mcst">'+(down?'Down':'Online')+'</span><span class="badge self">mothership</span></p>'+
    mapKv([['Network',mapEsc(S.org||'')],['Place',mapEsc(where)||'Location unknown'],['Weather',wx]])+
    (where?'':'<p class="mcfix">Pick its city in '+(app?'<button type="button" id="mcset">Settings</button>':"the app's Settings")+' › headscale › Server location.</p>')+
    (wx&&typeof mapWxFoot==='function'?mapWxFoot():''),h);
  srvH=h;srvShown=mapcall.innerHTML;
  const b=el('mcset');if(b)b.onclick=(e)=>{e.stopPropagation();mapCallClose();srvSettings()};
}
`;

// The menu's icons as neon signs: each path drawn twice, a wide stroke in the
// item's color that glows and a thin bright core over it, like a lit tube.
// The same four things the emoji were: rocket, spiral, lightbulb, and a power
// sign for log out, where a waving hand does not draw as a tube.
const NEON = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="ng" d="${d}"/><path class="nc" d="${d}"/></svg>`;
const NEON_ICONS = {
  rocket: NEON("M12 2.6c2.9 2.1 4.4 5.2 4.4 8.9v3.4H7.6v-3.4c0-3.7 1.5-6.8 4.4-8.9zM12 8.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 1 0 0-3.2M7.6 12.6 5.2 15.4v2.8l2.4-1.4M16.4 12.6l2.4 2.8v2.8l-2.4-1.4M10.2 17.8c0 1.7.8 2.9 1.8 3.5 1-.6 1.8-1.8 1.8-3.5"),
  spiral: NEON("M12 12.4a1.3 1.3 0 1 1 1.3-1.3M13.3 11.1a3.1 3.1 0 1 1-3.1-3.1M10.2 8a5.2 5.2 0 1 1-5.2 5.2M5 13.2a7.4 7.4 0 0 1 7.4-7.4 7.4 7.4 0 0 1 7.4 7.4"),
  bulb: NEON("M9.2 16.6h5.6M9.7 19.1h4.6M10.7 21.5h2.6M12 2.8a6 6 0 0 0-3.6 10.8c.6.5.9 1.2.9 2v1h5.4v-1c0-.8.3-1.5.9-2A6 6 0 0 0 12 2.8zM10.4 11.8l1.6-2 1.6 2"),
  power: NEON("M12 3.2v8.2M6.8 6.6a7.6 7.6 0 1 0 10.4 0"),
  gear: NEON("M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8"),
  info: NEON("M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 10.8v5.8M12 7.4v.3"),
};

// Check now as an icon: a circular arrow that spins while the check is out.
// Pull to refresh draws the same arrow.
const ROUND_ARROW = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 6.2A5.5 5.5 0 1 0 13.5 9"/><path d="M13.6 2.6v3.8H9.8"/></svg>`;
const CHECK_BTN = (id) => `<button class="chk" id="${id}" type="button" aria-label="Check now" title="Check now">${ROUND_ARROW}</button>`;

// The map's four styles, in the order the dots and a swipe step through them.
const MAP_VIEWS = [["h", "Hybrid"], ["a", "Map"], ["b", "Radar"], ["c", "Stars"]];
// A public watcher's six (1.1), as the app has them less Real map.
const MAP_VIEWS_PUB = [["h", "Hybrid"], ["a", "Map"], ["n", "Night"], ["g", "Globe"], ["b", "Radar"], ["c", "Stars"]];

// A bottom sheet. Everything in them is in the page from the start, hidden,
// so every control keeps the id and the script it had before the cockpit.
// side: a short line beside the title, such as the Devices count.
function sheet(id, title, body, cls = "", attrs = "", side = "") {
  return `<div class="sheet${cls}" id="sheet-${id}" role="dialog" aria-modal="true" aria-labelledby="sht-${id}"${attrs} hidden>
<div class="shtop"><div class="grab"></div><div class="shh"><h2 id="sht-${id}">${title}</h2>${side}<button class="icon shx" type="button" aria-label="Close"><svg viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button></div></div>
<div class="shb">${body}</div></div>`;
}

// The line under the status, shared with Check now (index.js), which used to
// answer "Checked just now · every 5 min" even mid-outage and so wiped how long
// the box had been down at the moment that mattered most.
// "alerts sent" only once the cron has called it down (state.core.down): a
// page load or Check now can find a failure before the cron has, and those
// touch no alert state. Short, so the strip stays one line at Extra Large.
export function heroSub({ coreDown, adminDown, coreSince, adminSince, coreAlerted }) {
  return coreDown
    ? `Down <b>${esc(dur(Date.now() - coreSince).replace("under a minute", "<1 min"))}</b> · checked just now · ${coreAlerted ? "alerts sent" : "no alert yet"}`
    : adminDown
    ? `Dashboard down <b>${esc(dur(Date.now() - adminSince))}</b> · tailnet unaffected`
    : `Checked <b>just now</b> · every 5 min`;
}

// The outage strip's heading, shared with Check now (index.js). The emoji
// stays out of the words' span: that is gradient-clipped text with
// color:transparent, which drew 🚨 as a pale silhouette.
export function stateHead({ coreDown, adminDown }) {
  const c = conf();
  const [em, words] = coreDown ? ["🚨", `${esc(c.name)} down`] : adminDown ? ["⚠️", `${esc(c.adminName)} down`] : ["", "In orbit"];
  return `<span class="d${coreDown || adminDown ? " bad" : ""}"></span>${em ? `<span class="sem">${em}</span> ` : ""}<span class="stx">${words}</span>${em ? "" : ` <span class="sem">${c.classic ? "💕🍀" : "🟢"}</span>`}`;
}

// The map's peer-relay routes without the relay extra: no pairs, nothing drawn.
const RELAY_MAP_STUB = String.raw`function relayPairs(ps,get){return []}
function viaShip(a,ship,b,k,seen){return ''}
`;
const RELAYTO_STUB = `function relayTo(ids){return ''}
`;

// A small object as a page-script literal, the way the page writes its own:
// bare keys where they can be, single-quoted words ({ashby:'Quillport'}).
const jsWord = (v) => "'" + String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/</g, "\\u003c") + "'";
function jsObject(o) {
  return "{" + Object.entries(o || {}).map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : jsWord(k)}:${jsWord(v)}`).join(",") + "}";
}

// relayName's tests for the deploy's own DERP regions (DERP_NAMES), each
// d==='12'?"…": before the general answer. None in public.
function relayNames(names) {
  return Object.entries(names || {}).filter(([k]) => /^\d{1,6}$/.test(k))
    .map(([k, v]) => `d==='${k}'?${JSON.stringify(String(v)).replace(/</g, "\\u003c")}:`).join("");
}

// lossCheck without the turn extra: no relay, so no loss figure, and the
// download it would have held is let go at once.
const LOSS_STUB = `async function lossCheck(go,sent){
  if(sent)sent();
  return null;
}
`;

// How this works on a public watcher: five short items for its
// source, in the words of the app's own help. No box, no email.
function publicHow(c, d) {
  const h = d.watcherRow && d.watcherRow.host;
  const where = h === "docker" ? "your own computer" : h === "fly" ? "Fly.io" : "Cloudflare";
  const name = esc(c.name);
  const ts = c.kind === "tailscale" || c.kind === "netbird";
  // A NetBird network reads as a tailnet, in NetBird's words.
  const svc = c.kind === "netbird" ? "NetBird" : "Tailscale";
  // A plain WireGuard server (1.2.1): its helper is the whole source, and what quiet means is said plainly.
  if (c.kind === "wireguard") {
    return [
      `<li>Nothing on a WireGuard server answers the internet, so your watcher can't check <b>${name}</b> from outside. The <b>helper</b> on ${name} reports to it every minute instead.</li>`,
      `<li>If the helper stops reporting for about <b>15 minutes</b>, you're told just that: the server, its internet or the helper itself may be down. WireGuard is called down only when the helper says no interface is up.</li>`,
      `<li>A peer is <b>online</b> after a handshake in the last 3 minutes. WireGuard only shakes hands while there is traffic, so an idle peer goes <b>quiet</b> without being off.</li>`,
      `<li>Where peers connect from: the helper reads it from WireGuard, and pingaling on your phone looks each one up with <b>ipwho.is</b>, once you allow it.</li>`,
      `<li>Names and tags you give devices here are <b>pingaling's own labels</b>: they never change your network.</li>`,
    ].join("\n") + "\n";
  }
  return [
    ts ? `<li>Your watcher reads <b>your ${c.kind === "netbird" ? "network" : "tailnet"}</b> every 5 minutes, from ${where}. A device counts as offline after <b>10 minutes</b> away.${nbOwnServer(c) ? " It checks <b>your NetBird server</b> too: an alert needs <b>2 failed checks</b> in a row, about 10 minutes." : ""}</li>`
      : `<li>Your watcher checks <b>${name}</b> every 5 minutes, from ${where}. An alert needs <b>2 failed checks</b> in a row, about 10 minutes.</li>`,
    ts ? `<li>Devices come from <b>${svc}</b>, read with your ${c.kind === "netbird" ? "access token" : "read-only secret"}.</li>`
      : `<li>Devices come from <b>headscale's API</b>, read with your key.</li>`,
    // 1.0.9: what is true in 1.0 (the phone looks places up only after its
    // own OK), the same words as the app's How this works; 1.0.11: with a
    // server helper reporting, headscale's devices are placed the same way.
    ts ? `<li>Where devices connect from: <b>${svc}</b> gives their addresses, and pingaling on your phone looks each one up with <b>ipwho.is</b>, once you allow it.</li>`
      : c.kind === "demo" ? `<li>Where devices connect from is <b>made up</b> on this demo watcher, like the rest of its data.</li>`
      : d.helperRow && c.kind !== "demo"
        ? `<li>Where devices connect from: the <b>helper</b> on ${name} reads it from headscale, and pingaling on your phone looks each one up with <b>ipwho.is</b>, once you allow it.</li>`
        : `<li>headscale doesn't say where devices connect from, so they circle <b>${name}</b> on the map.</li>`,
    `<li>Names and tags you give devices here are <b>pingaling's own labels</b>: they never change your network.</li>`,
    `<li>Weather beside your devices in the app comes from <b>MET Norway</b> and, in the US, the <b>National Weather Service</b>: this watcher asks them, with each place rounded to about 1 km.</li>`,
  ].join("\n") + "\n";
}

export function dashboardPage(d) {
  const x = d.x || {};
  const c = conf();
  // In the app and on a public watcher, the page takes the pieces
  // below; the personal edition's browser page has none of them.
  const app = !!d.inApp, pub = !!(d.notify && d.notify.pub);
  // A demo watcher (App Review): its made-up line on top, and an
  // outage to start in the ⋯ menu. Never on a real one.
  const demo = pub && c.kind === "demo";
  // A sites-only watcher's home (1.1): the sites' card in the map's place.
  const sitesHome = pub && c.kind === "sites";
  const downLabel = d.coreDown ? `${c.name} is down` : d.adminDown ? `${c.adminName} is down` : "All checks passing";
  const heroClass = d.coreDown ? "core" : d.adminDown ? "admin" : "ok";
  const sub = heroSub(d);

  // a9's picks, while a9 is on: an exit node it watches goes amber when off.
  const a9 = d.notify.alerts.find((a) => a.id === "a9");
  const watched = new Set(a9 && a9.on !== false && Array.isArray(a9.nodes) ? a9.nodes : []);

  const dt = d.devtags || { tags: [], nodes: {} };
  const palette = (d.tagColors || []).map((c) => `<button type="button" class="swatch" data-c="${esc(c)}" style="--c:${esc(c)}" aria-label="Color ${esc(c)}"></button>`).join("");
  const devices = d.devices.ok
    ? `<div id="devlist">${deviceRows(d.devices.nodes, dt, d.nets, watched, { ips: app || pub })}</div>
<div id="deveditor" hidden>
<label class="dfield"><span>Name</span><input id="devname" maxlength="63" autocomplete="off" spellcheck="false" enterkeyhint="done"></label>
<div class="dtagpick" id="devtagpick"></div>
<div id="tagedit" hidden>
<p class="tmhead">This dashboard's own labels — not headscale tags, so nothing here changes what your devices are allowed to reach. The arrows set the order they appear in everywhere.</p>
<div id="taglist"></div>
<div class="tagnew"><input id="tagname" maxlength="24" placeholder="new tag" autocomplete="off" spellcheck="false">
<div class="palette" id="tagpalette">${palette}</div>
<button class="ghost sm" type="button" id="tagadd">Add</button></div>
<p class="emsg" id="tagmsg" role="status"></p></div>
<label class="dthis"${app ? ` style="display:none"` : ""}><input type="checkbox" class="sw" id="devthis"><span>This is the device I'm using</span></label>
<div class="dacts"><span class="emsg" id="devmsg" role="status"></span>
<button class="ghost sm" type="button" id="devcancel">Cancel</button>
<button class="primary sm" type="button" id="devsave">Save</button></div></div>`
    : `<div class="banner"><b>${esc(d.devices.title)}</b> ${esc(d.devices.error)}<br>${esc(d.devices.hint)}</div>`;

  const strip = d.days
    .map((s) => `<i class="${s.state === "core" ? "bad" : s.state === "admin" ? "warn" : ""}" title="${esc(s.date)}"></i>`)
    .join("");

  // Listed only when there is something to list: "no outages" is already
  // what the strip and the line under it say.
  const events = d.history
    .map(
      (h) => `<li class="${h.kind === "admin" ? "warnrow" : ""}"><span class="evd">${esc(h.date)}</span>
<span class="evw">${esc(h.what)}</span><span class="evt">${esc(h.lasted)}</span></li>`,
    )
    .join("\n");

  // A package with news (an update, or an install under way or just done)
  // waits on you, so it sits with the reboot, under anything broken.
  const versionRows = d.versions.map((v) => ({ id: v.pkg, tier: v.update || v.job ? 1 : 2, html: versionRow(v, d.canInstall, x) }));
  const keySoon = d.keyDays != null && d.keyDays <= d.warnDays;
  const respSpan = respOpen(d.trend);
  // Cert Spotter is asked once a day; three days without an answer and the
  // countdown is old news, so the row says so rather than counting on.
  const certStale = d.certCheckedAt != null && Date.now() - d.certCheckedAt > 3 * 24 * 60 * 60 * 1000;

  const degraded = d.degraded && x.hslogin ? x.hslogin.DEGRADED : "";

  const [viaOrg, ...viaWhere] = String(d.via || "").split(" · ");

  const sheets = [
    // The count sits beside the title; this browser's route, shown
    // only until a row
    // is marked THIS DEVICE, keeps its line above the list.
    sheet("devices", "Devices", `${d.via ? `<div class="shead"><span class="meta"><span id="devvia" title="Where this browser's traffic reaches the internet — with an exit node on, the exit node's network">on ${esc(d.via)}</span></span></div>` : ""}
${devices}${d.wxBridge ? `\n<p class="wxcredit" id="wxcredit" hidden></p>` : ""}`, "", "", `<span class="shm" id="devmeta">${esc(d.devices.meta)}</span>`),
    sheet("conn", "Your connection", `<div class="netsec">
<p class="nethead">Online through</p>
<p class="netbig" id="connorg">${esc(viaOrg || "Unknown network")}</p>
<p class="netsub" id="conncity">${esc(d.place || viaWhere.join(" · "))}</p>
<p class="netsub connlink" id="connlink"></p>
<p class="connwhy" id="connwhy"></p>
<button class="lksum" type="button" id="lksum" aria-expanded="false" aria-controls="leak" hidden><span class="lkv" id="lkv"></span><span class="lkmore">What sites see <i>›</i></span></button>
${pub ? `<div class="lkask" id="lkask" hidden><button class="ghost sm" type="button" id="lkgo">Run leak test</button><p class="lkline" id="lkline"></p></div>
` : ""}<p class="lksay" id="lksay"></p>
<section class="leak" id="leak" hidden><dl class="lkrows" id="lkrows"></dl><p class="foot" id="lkfoot"></p></section>
${pub ? `<label class="lksw" id="lksw" hidden><input class="sw" type="checkbox" id="lkon" checked><span>Leak test</span></label>
` : ""}<button class="testring" type="button" id="nettest" data-host="${esc(d.probeUrl)}" data-bytes="${esc(String(d.probeBytes || 0))}">Run test</button>
<p class="nettest" id="nettestout" hidden></p>
<p class="foot">${x.classic ? x.classic.NT_FOOT : `Speed, ping and jitter from this device to your watcher${d.probeUrl ? `, and the ping to ${esc(c.name)}` : ""}.`}</p>
</div>`),
    // A public watcher's is the app's Health, verdict first (1.1).
    pub ? sheet("uptime", "Health", healthSheet(d, c), " health", ` data-span="${respSpan}"`) : sheet("uptime", "Uptime", `${x.box ? x.box.mothershipStats(d.health, d.relay) : d.vitals ? vitalsHtml(d.vitals, c) : ""}<p class="tlab">${esc(c.name)} · last 30 days</p>
<div class="strip" aria-hidden="true">${strip}</div>
<p class="legend"><span>30 days ago</span><span>${esc(d.uptimePct)} up</span><span>today</span></p>
${events ? `<ul class="ev">${events}</ul>` : ""}
<p class="foot">${
  d.streakDays == null ? "No outages yet" : `<b>${esc(String(d.streakDays))} days</b> without an outage`
} · checked <b>${esc(ago(d.lastCron))}</b></p>
<div class="shead rhead"><span class="tlab">Response time</span>
<span class="mseg" role="group" aria-label="Time span">${[["2", "2 H"], ["24", "24 H"], ["7", "7 D"]].map(([v, t]) =>
  `<button type="button" data-span="${v}" aria-pressed="${v === respSpan}">${t}</button>`).join("")}</span></div>
${respRow(d)}`, "", ` data-span="${respSpan}"`),
    ...(pub ? [sheet("sites", "Sites &amp; servers", sitesSheet(d, c), " health")] : []),
    sheet("alerts", "Notifications", notifySection(d), " notify", "", d.notify.pub
      ? `<span class="shm" id="alertmeta">${d.notify.alerts.filter((a) => a.on !== false).length} of ${d.notify.alerts.length} on</span>` : ""),
    sheet("upkeep", "Upkeep", `<ul class="vers" id="vers">${upkeepOrder([
      ...versionRows,
      ...(d.watcherRow ? [{ id: "watcher", tier: 2, html: watcherRow(d.watcherRow) }] : []),
      ...(d.helperRow ? [{ id: "helper", tier: d.helperRow.silent || d.helperRow.update ? 0 : 2, html: helperRow(d.helperRow) }] : []),
      ...(x.box ? x.box.boxRows(d.health) : d.vitals ? d.vitals.rows.map(serverRowHtml) : []),
      ...(d.certDays == null ? [] : [{ id: "cert", tier: d.certDays <= d.warnDays ? 0 : 2, html: pub ? pubCertRow(d, c) : `<li><span class="vn">TLS certificate</span>
<span class="vv${d.certDays <= d.warnDays ? " warn" : ""}">${esc(String(d.certDays))} days left</span>
${d.certDays <= d.warnDays ? `<span class="badge warn">renew</span>` : ""}
<span class="vwhat">Let's Encrypt, renewed automatically by Caddy. Expires ${esc(usDate(d.certNotAfter))}.${certStale ? ` <b class="soon">Not checked since ${esc(usDate(d.certCheckedAt))}: Cert Spotter has not answered, so this count may be out of date.</b>` : ""}</span></li>` }]),
      ...(d.keyDays == null ? [] : [{ id: "key", tier: keySoon ? 0 : 2, html: pub ? pubKeyRow(d, keySoon, app) : `<li><span class="vn">headscale key</span>
<span class="vv${keySoon ? " warn" : ""}">${d.keyDays > 365 && d.keyAt ? `until ${esc(monthYear(d.keyAt))}` : `${esc(String(d.keyDays))} days left`}</span>
${keySoon ? `<span class="badge warn">renew</span>` : ""}
<span class="vwhat">The key you sign in here with.${keySoon ? " Make a new one before it lapses, or you lose access to this dashboard." : ""}</span></li>` }]),
    ])}</ul>`),
    sheet("how", "How this works", `<ul class="how">
${x.classic ? x.classic.HOW : publicHow(c, d)}${x.openmeteo ? x.openmeteo.HOW : ""}<li class="you">${esc(c.pageOrigin.replace(/^https?:\/\//, ""))}${d.conn ? `${c.pageOrigin ? " · " : ""}You: ${esc(d.conn)}` : ""}</li>
</ul>`),
  ].join("\n");

  // The status bar is black, not black-translucent. iOS 26 draws a
  // black-translucent Home Screen app from the top of the screen but sizes
  // it one status bar short (WebKit bug 301108), so the app ended 62 pt above
  // the bottom of the screen. Nothing the page draws reaches that band:
  // it is outside the web view. With a black bar the app starts
  // below the status bar and runs to the bottom. iOS reads the style one
  // launch late: open the app, close it, open it again.
  return `<!doctype html><html lang="en"${app || pub ? " data-cockpit" : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(pub && c.netTitle ? c.netTitle : c.title)}</title>
<link rel="icon" href="/logo.png">
${x.webpush ? x.webpush.HEAD : ""}<meta name="theme-color" content="#05070d">
${fontsHtml()}
<style>${DASH_CSS}</style>${app || pub ? `\n<style>${APP_CSS}${pub ? PUB_CSS : ""}</style>` : ""}
<script>${app ? TEXT_SIZE_APP_JS : TEXT_SIZE_JS}</script></head><body data-s="${heroClass}" data-map="h">
<script>${LS_MOVE}try{const v=localStorage.getItem('pl.mapview');if(/^[${pub ? "abcghn" : "abch"}]$/.test(v||''))document.body.dataset.map=v}catch(e){}</script>
${SKY}
<div id="ptr" aria-hidden="true">${ROUND_ARROW}</div>
<header>
<span class="hlogo" role="img" aria-label="${esc(downLabel)}" title="${esc(downLabel)}"></span>
<p class="mark"${pub ? ` id="mark"` : ""}>${esc(pub && c.netTitle ? c.netTitle : markName(c))}</p>
<button class="icon" type="button" id="menubtn" aria-label="Menu" aria-haspopup="true" aria-expanded="false" aria-controls="menu">⋯</button>
</header>
<div class="menu" id="menu" role="menu" hidden>
${d.adminUrl && (!app || (pub && /^https:\/\//.test(d.adminUrl))) ? `<a class="mitem" role="menuitem" href="${esc(d.adminUrl)}" target="_blank" rel="noopener"${app ? ` data-safari="1"` : ""}><span class="mi m1" aria-hidden="true">${NEON_ICONS.rocket}</span>${esc(c.adminName)} ${ARROW}</a>
` : ""}<button class="mitem" role="menuitem" type="button" id="reload"><span class="mi m2" aria-hidden="true">${NEON_ICONS.spiral}</span>Refresh</button>
<button class="mitem" role="menuitem" type="button" data-sheet="how"><span class="mi m3" aria-hidden="true">${NEON_ICONS.bulb}</span>How this works</button>
${sitesHome ? `<button class="mitem" role="menuitem" type="button" data-sheet="alerts"><span class="mi m4" aria-hidden="true">${NEON_ICONS.power}</span>Alerts</button>
<button class="mitem" role="menuitem" type="button" data-sheet="upkeep"><span class="mi m1" aria-hidden="true">${NEON_ICONS.gear}</span>Upkeep</button>
` : ""}${demo ? `<button class="mitem" role="menuitem" type="button" id="demoout"><span class="mi m4" aria-hidden="true">${NEON_ICONS.power}</span>Demo: start an outage</button>
` : ""}<hr>
${app ? `<button class="mitem" role="menuitem" type="button" data-native="settings"><span class="mi m4" aria-hidden="true">${NEON_ICONS.gear}</span>Settings</button>
<button class="mitem" role="menuitem" type="button" data-native="about"><span class="mi m1" aria-hidden="true">${NEON_ICONS.info}</span>About</button>`
  : `<form method="post" action="/logout"><button class="mitem" role="menuitem" type="submit"><span class="mi m4" aria-hidden="true">${NEON_ICONS.power}</span>Log out</button></form>`}
</div>
<main>
${demo ? `<p class="demoline" role="note">Demo watcher · made-up data</p><p class="emsg demomsg" id="demomsg" role="status"></p>
` : ""}${app ? AWAY_HTML : ""}${degraded}
${sitesHome ? sitesCard(d, c) + "\n" : ""}<section class="mapcard" id="mapcard" aria-label="Status and network map"${sitesHome ? ` style="display:none"` : ""}>
<div class="msweep" id="msweep" hidden></div>
<svg id="map" role="img" aria-label="Map of the tailnet" xmlns="http://www.w3.org/2000/svg"></svg>
<div class="mapcall" id="mapcall" role="dialog" aria-label="Device" hidden></div>
<div class="maptop" id="maptop"><div class="mapbar"><div class="mchk" id="mchk">${d.checks.map(miniCheck).join("")}</div>${CHECK_BTN("checknow")}</div>
<div class="mapalert"><h2 class="state" id="state">${stateHead(d)}</h2>
<p class="substate" id="substate">${sub}</p></div>
<p class="mapoff" id="mapoff" role="status" hidden><span class="d off"></span><b>No connection</b><span id="mapofft"></span></p></div>
<span class="sent maptoast" id="checkmsg" role="status"></span>
<div class="mdots" id="mdots" role="tablist" aria-label="Map style">${
  (pub ? MAP_VIEWS_PUB : MAP_VIEWS).map(([v, name]) => `<button type="button" role="tab" data-v="${v}" aria-label="${name}" aria-selected="false"></button>`).join("")}<span id="mname"></span></div>
</section>
<div class="igrid">
${panels(d, watched)}
</div>
${pub && !app ? `<p class="credit">${esc(ATTRIBUTION)}</p>
` : ""}</main>
<div class="scrim" id="scrim" hidden></div>
${sheets}
<script>
${SKY_JS}
const el=(i)=>document.getElementById(i);
// A fresh copy of the page, as a navigation rather than a reload, so the new
// page crossfades in (@view-transition). The page is no-store, so it is
// fetched anew all the same. Without the #, or it would only scroll. A lapsed
// session (404) still reloads plainly: it lands on the sign-in page.
function freshPage(){location.replace(location.href.split('#')[0])}
// Check now, from the map's corner. What it found rides on the map for a
// few seconds, then gets out of its way.
let checkMsgT=0;
async function checkNow(){
  const bs=[...document.querySelectorAll('.chk')],m=el('checkmsg');
  if(bs.some((b)=>b.disabled))return;
  bs.forEach((b)=>{b.disabled=true});m.classList.remove('on');clearTimeout(checkMsgT);
  try{
    const r=await fetch('/check',{method:'POST'});
    if(r.status===404){location.reload();return}
    if(!r.ok)throw new Error('HTTP '+r.status);
    const data=await r.json();
    el('mchk').innerHTML=data.html;
    el('state').innerHTML=data.state;
    el('substate').innerHTML=data.sub;
    document.body.dataset.s=data.tone;
    if(typeof mapPaint==='function')mapPaint(true);
    m.textContent=data.msg;m.dataset.tone=data.tone||'ok';m.classList.add('on');
  }catch(e){m.textContent='Check failed — '+e.message;m.dataset.tone='core';m.classList.add('on')}
  bs.forEach((b)=>{b.disabled=false});
  checkMsgT=setTimeout(()=>{m.classList.remove('on');setTimeout(()=>{if(!m.classList.contains('on'))m.textContent=''},300)},5000);
}
document.querySelectorAll('.chk').forEach((b)=>b.addEventListener('click',checkNow));

/* ------------------------------------------------------- menu and sheets */
const menu=el('menu'),menubtn=el('menubtn');
function menuShow(on){
  if(on){const r=menubtn.getBoundingClientRect();menu.style.top=Math.round(r.bottom+6)+'px';menu.style.right=Math.round(innerWidth-r.right)+'px'}
  menu.hidden=!on;menubtn.setAttribute('aria-expanded',String(on));menubtn.classList.toggle('on',on);
}
menubtn.addEventListener('click',(e)=>{e.stopPropagation();menuShow(menu.hidden)});
// Closes on a tap outside it, and on any item: the admin link opens in another
// window, and coming back used to find the menu still open over the page.
document.addEventListener('click',(e)=>{if(!menu.hidden&&(!e.target.closest('#menu')||e.target.closest('.mitem')))menuShow(false)});

// One sheet at a time, over a scrim. Closing the Devices sheet also closes
// its editor, which would otherwise hold the 15-second refresh off unseen.
const scrim=el('scrim');
let sheetOpen=null,sheetFrom=null;
function openSheet(id){
  const sh=el('sheet-'+id);if(!sh)return;
  if(sheetOpen)closeSheet(true);
  menuShow(false);sheetFrom=document.activeElement;
  sheetOpen=sh;sh.hidden=false;scrim.hidden=false;document.body.classList.add('sheeted');
  void sh.offsetHeight;sh.classList.add('on');scrim.classList.add('on');
  sh.querySelector('.shb').scrollTop=0;
  sh.querySelector('.shx').focus({preventScroll:true});
  if(id==='conn'&&typeof leakCheck==='function'){leakCheck();offCheck()}
}
function closeSheet(now){
  const sh=sheetOpen;if(!sh)return;
  if(reloadWanted){freshPage();return}
  sheetOpen=null;
  if(sh.id==='sheet-devices')devCloseEditor();
  sh.classList.remove('on');sh.style.transform='';scrim.style.opacity='';scrim.classList.remove('on');
  document.body.classList.remove('sheeted');
  const done=()=>{if(sheetOpen!==sh)sh.hidden=true;if(!sheetOpen)scrim.hidden=true};
  if(now===true)done();else setTimeout(done,340);
  if(sheetFrom&&sheetFrom.focus)sheetFrom.focus({preventScroll:true});
}
document.addEventListener('click',(e)=>{
  const t=e.target.closest('[data-sheet]');
  if(t){openSheet(t.dataset.sheet);return}
  if(e.target.closest('.shx')||e.target===scrim)closeSheet();
});
document.addEventListener('keydown',(e)=>{
  if(e.key!=='Escape')return;
  if(sheetOpen)closeSheet();else if(!menu.hidden)menuShow(false);
});
// Drag a sheet down to put it away, as iOS sheets go: from anywhere in it
// while what is under the finger is scrolled to the top. It follows the
// finger and the scrim fades with it; let go past a third of the way down
// (140 px at most) or with a flick and it goes, short of that it springs
// back. The first move decides, as pull to refresh does: a drag that starts
// up or sideways, on a form control, or in content scrolled down stays the
// content's own. Once claimed, every move is canceled, or iOS rubber-bands
// the content as well.
{let g=null;
  const settle=(close)=>{
    const sh=g.sh;g=null;sh.style.transition='';scrim.style.transition='';
    if(close)closeSheet();else{sh.style.transform='';scrim.style.opacity=''}
  };
  document.querySelectorAll('.sheet').forEach((sh)=>{
    sh.addEventListener('touchstart',(e)=>{
      // A second finger mid-drag: put the sheet back, and leave it at that.
      if(g&&g.on)settle(false);
      g=null;
      if(sh!==sheetOpen||e.touches.length!==1||e.target.closest('input,select,textarea,[contenteditable]'))return;
      let side=false;
      for(let n=e.target;n&&n!==sh;n=n.parentElement){
        if(n.scrollTop>0)return;
        if(n.scrollWidth>n.clientWidth+1&&/auto|scroll/.test(getComputedStyle(n).overflowX))side=true;
      }
      const t=e.touches[0];
      g={sh,x0:t.clientX,y0:t.clientY,side,on:false,dy:0,h:sh.offsetHeight,pts:[[e.timeStamp,t.clientY]]};
    },{passive:true});
    sh.addEventListener('touchmove',(e)=>{
      if(!g)return;
      const t=e.touches[0],dx=t.clientX-g.x0,dy=t.clientY-g.y0;
      if(!g.on){
        // A sideways scroller under the finger needs a plainly vertical drag.
        if(dy<=0||Math.abs(dx)*(g.side?2:1)>dy){g=null;return}
        g.on=true;sh.style.transition='none';scrim.style.transition='none';
      }
      if(e.cancelable)e.preventDefault();
      g.dy=Math.max(0,dy);
      sh.style.transform='translateY('+g.dy+'px)';
      scrim.style.opacity=String(Math.max(0,1-g.dy/g.h));
      g.pts.push([e.timeStamp,t.clientY]);if(g.pts.length>6)g.pts.shift();
    },{passive:false});
    const end=(e)=>{
      if(!g||!g.on){g=null;return}
      // Speed over the last tenth of a second, in px/ms: a flick goes at
      // half a pixel a millisecond or more; one still moving up stays.
      const p=g.pts.filter((q)=>e.timeStamp-q[0]<100),v=p.length>1?(p[p.length-1][1]-p[0][1])/Math.max(1,p[p.length-1][0]-p[0][0]):0;
      settle(e.type==='touchend'&&(v>.5||(v>-.2&&g.dy>Math.min(140,g.h/3))));
    };
    sh.addEventListener('touchend',end,{passive:true});
    sh.addEventListener('touchcancel',end,{passive:true});
  });
}
document.querySelectorAll('#sheet-uptime .mseg button').forEach((b)=>b.addEventListener('click',()=>{
  el('sheet-uptime').dataset.span=b.dataset.span;
  b.parentElement.querySelectorAll('button').forEach((x)=>x.setAttribute('aria-pressed',String(x===b)));
}));

// Neon outline faces: stroke is currentColor, so each one picks up the color
// of the verdict it sits inside, and the glow comes from drop-shadow.
const FACE=(eyes,mouth)=>'<svg class="face" viewBox="0 0 48 48" aria-hidden="true" fill="none" '+
  'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'+
  '<circle cx="24" cy="24" r="20"/>'+eyes+'<path d="'+mouth+'"/></svg>';
const DOTS='<circle cx="18" cy="20" r="2.6" fill="currentColor" stroke="none"/>'+
  '<circle cx="30" cy="20" r="2.6" fill="currentColor" stroke="none"/>';
const XEYES='<path d="M15 17l6 6M21 17l-6 6M27 17l6 6M33 17l-6 6"/>';
const FACES={
  grin:FACE(DOTS,'M13 26 Q24 39 35 26'),
  smile:FACE(DOTS,'M15 28 Q24 35 33 28'),
  meh:FACE(DOTS,'M16 31 L32 31'),
  frown:FACE(DOTS,'M15 34 Q24 26 33 34'),
  dead:FACE(XEYES,'M15 34 Q24 27 33 34'),
};

// What a line will carry, graded the same way by the Network test and by the
// Connection tile's quick check (quickTest). A grade is [word, color, rank],
// rank 0 being the best a link can do. The thresholds are explained where the
// Network test uses them, below.
function gradeStream(down){
  return down>=25?['4K','#4ade80',0]:down>=5?['1080p','#4ade80',1]
    :down>=3?['720p','#7dd3fc',2]:down>=1.5?['480p','#fdba74',2]
    :down>=0.7?['360p','#fdba74',3]:down>=0.13?['audio only','#ff7a8a',3]
    :['too slow','#ff7a8a',4];
}
const ZOOM=[[3.8,3,'1080p','#4ade80',0],[2.6,1.8,'720p','#7dd3fc',1],
  [1,0.6,'SD','#fdba74',2],[0.08,0.08,'audio only','#ff7a8a',3]];
const FACETIME=[[1,1,'HD','#4ade80',0],[0.6,0.6,'SD','#fdba74',2],
  [0.08,0.08,'audio only','#ff7a8a',3]];
function gradeCall(tiers,up,down,jit,loss,call){
  const flaw=jit>40||loss>0.02?['choppy','#ff7a8a',3]:call>150?['laggy','#fdba74',2]:null;
  const t=tiers.find((x)=>up>=x[0]&&down>=x[1]);
  return !t?['too slow','#ff7a8a',4]:t[2]!=='audio only'&&flaw?flaw:t.slice(2);
}
// The figures a call is graded on: the relay's own over UDP when lossCheck
// had them, which is how a call travels, else the HTTPS probes' jitter and
// round trip. Loss only ever comes from the relay. [jitter, lag, loss].
function callFigs(lc,jit,call){
  return lc&&lc.rtt!=null?[lc.jit,lc.rtt,lc.loss]:[jit,call,lc?lc.loss:null];
}

// The Network test's UDP probes, shared with the quick check,
// so the tile's FaceTime and Zoom can say Blocked or Choppy by themselves.
const nap=(ms)=>new Promise((r)=>setTimeout(r,ms));
const mid=(a)=>{const s=[...a].sort((x,y)=>x-y),h=s.length>>1;return s.length%2?s[h]:(s[h-1]+s[h])/2};
// Calls ride UDP, and a network can pass every web request while dropping
// it — a line where the card would say HD and FaceTime would never
// connect. Asking a STUN server for our own address settles it: a
// server-reflexive candidate means UDP got out and came back. Cloudflare's
// public STUN answers; the server's DERP answers only requests that carry
// Tailscale's SOFTWARE and FINGERPRINT, which a browser never sends (both
// checked 2026-09-22). Anything unexpected — no WebRTC, no
// candidates at all, a gather that drags — returns null and says nothing,
// because a wrong "blocked" is worse than a missing one. Started before the
// transfers and read after them, so it costs a test no time of its own.
// The same gather answers a second question: whether this network hands
// every destination a different public port — a symmetric NAT. When it
// does, neither FaceTime nor Zoom can pair device to device, and neither
// can Tailscale: the tailnet falls back to relaying through the server's
// DERP instead of going straight to the peer, which is what makes some
// networks feel slow on the tailnet and fine on the web. Two STUN servers,
// one gather. One public address means the mapping holds; the same address
// with two different ports means it does not. Two different addresses are
// two interfaces — Wi-Fi and the tunnel — and prove nothing either way.
async function netProbe(){
  const out={udp:null,sym:null};
  if(typeof RTCPeerConnection!=='function')return out;
  let pc=null;
  try{
    pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}${x.offprobes ? `,
      ${x.offprobes.STUN_2}` : ""}]});
    const seen=[];
    let any=false;
    await new Promise((res)=>{
      const t=setTimeout(res,8000);
      pc.onicecandidate=(e)=>{
        if(e.candidate){
          any=true;
          const c=e.candidate.candidate||'';
          if(c.indexOf(' typ srflx')>0||c.indexOf(' typ relay')>0){
            out.udp=true;
            const p=c.split(' ');
            if(p.length>5)seen.push([p[4],p[5]]);
          }
          return;
        }
        // End of gathering.
        clearTimeout(t);res();
      };
      pc.createDataChannel('probe');
      pc.createOffer().then((o)=>pc.setLocalDescription(o)).catch(()=>{clearTimeout(t);res()});
    });
    // Candidates but none from the outside world: UDP did not get out.
    if(out.udp!==true)out.udp=any?false:null;
    const ports={};
    for(const s of seen)(ports[s[0]]=ports[s[0]]||{})[s[1]]=1;
    for(const ip in ports)if(Object.keys(ports[ip]).length>1)out.sym=true;
    return out;
  }catch(_){return out}
  finally{if(pc)try{pc.close()}catch(_){}}
}
${x.turn ? x.turn.LOSS_JS : LOSS_STUB}// The relay's round trip and jitter from each packet's trip, by its number
// (lossCheck): the middle trip of them all, and the average step between
// batches of ten, which leave together every 10 ms as a call's packets do
// every 20. Each batch by its middle trip, so one packet held up in this
// page is not a jump. Under a hundred back, neither.
function udpTimes(tr){
  const all=tr.filter((x)=>x>=0),bt=[];
  if(all.length<100)return {rtt:null,jit:null};
  for(let i=0;i<tr.length;i+=10){const g=tr.slice(i,i+10).filter((x)=>x>=0);if(g.length)bt.push(mid(g))}
  let j=0;
  for(let i=1;i<bt.length;i++)j+=Math.abs(bt[i]-bt[i-1]);
  return {rtt:mid(all),jit:bt.length>1?j/(bt.length-1):0};
}

// The Connection tile's own check. The first time this page sees a network
// (by the provider's number, so a phone moving between towers on one carrier
// is one network) it runs a short Network test, about a megabyte down and a
// quarter up, and the tile says what the line will do for calls and video.
// Again after six hours, never while the real test is running or its sheet
// is open, and a finished Network test leaves its own grades here. Nothing
// leaves this browser: the result lives in localStorage, per network.
const QKEY='pl.quick',QTTL=6*60*60*1000;
// Which network a grade or a leak result belongs to: where this browser
// meets the internet, as Cloudflare sees it, and, with an exit node carrying
// it, also the network the device itself is on (the THIS DEVICE row's, as
// the box last saw it) and which exit node. Through one exit node every hotel is
// the same provider, so on the first alone a move kept the last hotel's grades for six
// hours and its leak result for one. Without an exit node the
// two are one network. Unmarked, off the tailnet, or with the box's report
// stale (the row then has no network), the key is the first alone, as before,
// except off the tailnet while an exit node's address still carries this
// browser (offNow): the device's own network is not known and a check would
// time the exit node's line, so '', and nothing is measured, kept or shown
// (keptSave). So too for the poll or two while Tailscale reconnects as the
// app wakes: one check once it is back, not one each side of it.
function netKey(){
  const e=String((DEVNET&&(DEVNET.asn||DEVNET.org))||DEVVIA||'');
  try{
    const me=devRows().find((r)=>r.dataset.id===thisDev());
    if(!e||!me)return e;
    if(me.classList.contains('offline'))
      return devRows().some((r)=>r.dataset.exit&&!r.classList.contains('offline')&&VIAIDS.indexOf(r.dataset.id)>=0)?'':e;
    const own=me.dataset.asn||me.dataset.org||'',x=netExit(me);
    return own&&x?e+'/'+own+'/'+x:e;
  }catch(_){return e}
}
// The exit node this browser goes out through, for netKey: by address first
// (VIAIDS, from the same poll as DEVNET, so the two change together), then
// the device's own choice (data-x, which reaches the box a minute or so
// later). '' for none.
function netExit(me){
  if(VIAIDS.indexOf(me.dataset.id)>=0)return '';
  const x=devRows().find((r)=>r.dataset.exit&&!r.classList.contains('offline')&&VIAIDS.indexOf(r.dataset.id)>=0);
  return x?x.dataset.id:me.dataset.x||'';
}
// sp.quick and sp.leak keep the last three networks' results: the newest
// where it always was, the two before it under prev, so Wi-Fi to cellular
// and back, or an exit node off and on again, is not measured all over
// again. A result saved before this reads as it did. No network known, no
// result either way.
function keptRead(k,ok){
  try{const q=JSON.parse(localStorage.getItem(k)||'null'),key=netKey();
    return q&&key?[q].concat(Array.isArray(q.prev)?q.prev:[]).find((x)=>x&&x.key===key&&ok(x))||null:null}catch(_){return null}
}
function keptSave(k,rec){
  if(!rec.key)return;
  try{const q=JSON.parse(localStorage.getItem(k)||'null');
    const prev=(q?[q].concat(Array.isArray(q.prev)?q.prev:[]):[]).filter((x)=>x&&x.key&&x.key!==rec.key)
      .slice(0,2).map((x)=>{const y={...x};delete y.prev;return y});
    localStorage.setItem(k,JSON.stringify({...rec,prev}))}catch(_){}
}
function quickRead(){
  return keptRead(QKEY,(q)=>Date.now()-q.at<QTTL&&Array.isArray(q.call)&&Array.isArray(q.stream));
}
function quickSave(call,stream,ft){
  keptSave(QKEY,{key:netKey(),at:Date.now(),call,stream,...(ft?{ft}:{})});
  if(typeof pnConn==='function')pnConn();
}
// One cell of the Connection tile's strip: a grade [word, color, rank] in
// its color, short enough for a quarter of a phone's width, a moving bar
// while it is being measured, or a dash for nothing measured yet.
function gradeCell(label,g,wait){
  const esc2=(t)=>String(t).replace(/[&<>"]/g,'');
  if(wait)return '<span class="mc"><span class="mcl">'+label+'</span><span class="mcv wait" title="Measuring"><span class="ntbar"><i></i></span></span></span>';
  const w=!g?'—':g[0]==='audio only'?'Audio':g[0]==='too slow'?'None':g[0].charAt(0).toUpperCase()+g[0].slice(1);
  return '<span class="mc"><span class="mcl">'+label+'</span><span class="mcv'+(g?' q" style="--q:'+esc2(g[1])+'"':'"')+'>'+esc2(w)+'</span></span>';
}
// Whether the quick check is measuring now (or the Network test is), and
// whether it will on its own soon: on its first look at a network, it waits
// a few seconds after the page loads. One that could not finish, or that
// has nothing to download, says nothing more for ten minutes.
function quickBusyNow(){return quickBusy||!!(nt&&nt.disabled)}
function quickDue(){
  const key=netKey();
  if(!nt||!key||OFFLINE_AT||netFails||!(Number(nt.dataset.bytes||0)>0))return false;
  const had=quickRead();if(had&&had.ft)return false;
  return !(quickTried.key===key&&Date.now()-quickTried.at<10*60*1000);
}
let quickBusy=false,quickTried={key:'',at:0};
async function quickTest(){
  const key=netKey();
  if(!nt||!key||quickBusy||leakRun||nt.disabled||OFFLINE_AT||netFails||document.visibilityState!=='visible')return;
  // A result from before FaceTime was graded is measured again.
  const had=quickRead();
  if((sheetOpen&&sheetOpen.id==='sheet-conn')||(had&&had.ft))return;
  // A check that could not finish is tried again after ten minutes, not on
  // every refresh.
  if(quickTried.key===key&&Date.now()-quickTried.at<10*60*1000)return;
  quickBusy=true;quickTried={key,at:Date.now()};pnConn();
  try{
    const host=nt.dataset.host,bytes=Number(nt.dataset.bytes||0),n=Date.now();${pub ? NT_PUB_VARS : ""}
    const time=async(u,o)=>{const t=performance.now();await fetch(u,o||{mode:'no-cors',cache:'no-store'});return performance.now()-t};
    try{performance.clearResourceTimings();performance.setResourceTimingBufferSize(2000)}catch(_){}
    // Whether UDP gets out at all (netProbe), asked alongside the probes.
    const udpP=netProbe();${pub ? `
    const rt=await pings((k)=>time(rtt+'?q='+n+'-'+k,srvOpt()),10,5,4000);` : `
    await time(host+'/health?q='+n+'-w');
    const rt=[],t0=performance.now();
    for(let i=0;i<10;i++){rt.push(await time(host+'/health?q='+n+'-'+i));if(rt.length>=5&&performance.now()-t0>4000)break}`}
    // Jitter here is the middle step between neighbors, not the average the
    // Network test takes: ten probes from a page that may still be busy are
    // too few to let one slow sample call a steady line choppy.
    const lat=mid(rt),steps=[];
    for(let i=1;i<rt.length;i++)steps.push(Math.abs(rt[i]-rt[i-1]));
    const jit=steps.length?mid(steps):0;
    let eb=null;
    try{await time('/nettest?q='+n,{cache:'no-store'});const et=[];
      for(let i=0;i<3;i++)et.push(await time('/nettest?q='+n+'-'+i,{cache:'no-store'}));eb=mid(et)}catch(_){}
    if(!(bytes>0))return;
    // The logo, many at once, each timed to its last byte, as the test does.
    const k=Math.max(4,Math.min(32,Math.round(1e6/bytes)));
    const urls=Array.from({length:k},(_,i)=>${pub ? "dl+'&q='+n+'-'+i" : "host+'/logo.png?q='+n+'-'+i"});
    const s0=performance.now();
    await Promise.all(urls.map((u)=>fetch(u,{mode:'no-cors',cache:'no-store'})));
    const w0=performance.now();let ms=0;
    while(!ms&&performance.now()-w0<15000){
      const end=urls.map((u)=>{const e=performance.getEntriesByName(u);return e.length?e[e.length-1].responseEnd:0});
      if(end.every((x)=>x>s0))ms=Math.max(Math.max(...end)-s0,1);else await nap(20);
    }
    if(!ms)return;
    const down=(bytes*k*8/1e6)/(ms/1000);
    const blk=crypto.getRandomValues(new Uint8Array(65536)),body=new Blob([blk,blk]);
    const u0=performance.now();
    const got=await Promise.all([0,1].map(()=>fetch('/nettest',{method:'POST',body,cache:'no-store'}).then((r)=>r.ok?r.json():null)));
    if(!got.every((g)=>g&&g.bytes===131072))return;
    const up=(262144*8/1e6)/((performance.now()-u0)/1000);
    // Loss, and the call's own jitter and round trip over UDP (lossCheck),
    // once the transfers have left the line idle. FaceTime is blocked on the
    // Network test's rule only: candidates came back, none from outside. No
    // WebRTC, or no relay, and the grades are what they were without them.
    const [probe,lc]=await Promise.all([udpP,lossCheck()]);${pub ? "\n    {const h=ownH();if(h!==null)probe.sym=h}" : ""}
    const [cj,ct,loss]=callFigs(lc,jit,eb==null?lat:Math.min(lat,eb));
    const ft=probe.udp===false?['blocked','#ff7a8a',4]:gradeCall(FACETIME,up,down,cj,loss,ct);
    // Only if the network is still the one it set out to measure, and the
    // page stayed on screen: put away mid-check, iOS pauses it, and the pause
    // would be timed as the line's, a Choppy or a Blocked kept for six hours.
    if(netKey()===key&&hiddenAt<n&&document.visibilityState==='visible')
      quickSave(gradeCall(ZOOM,up,down,cj,loss,ct),gradeStream(down),ft);
  }catch(_){}
  // A check that saved nothing leaves its cells to the dash again.
  finally{quickBusy=false;pnConn()}
}

const nt=el('nettest'),nto=el('nettestout');
if(nt)nt.addEventListener('click',async()=>{
  const host=nt.dataset.host,bytes=Number(nt.dataset.bytes||0);${pub ? NT_PUB_VARS : ""}
  const time=async(u,o)=>{const s=performance.now();
    await fetch(u,o||{mode:'no-cors',cache:'no-store'});return performance.now()-s};
  // The stage in words over a bar that fills as the test goes. One bar for
  // the whole run, so its width can glide from stage to stage.
  const stage=(text,p)=>{
    if(!nto.classList.contains('wait')){nto.className='nettest wait';
      nto.innerHTML='<span class="ntbar"><b></b><i></i></span><span class="ntstage"></span>'}
    nto.querySelector('.ntbar').style.setProperty('--p',p+'%');
    nto.querySelector('.ntstage').textContent=text;
  };
  nt.disabled=true;nt.textContent='Testing…';nt.closest('.netsec').classList.add('ran');pnConn();
  nto.hidden=false;nto.className='nettest';stage('Measuring the round trip…',12);
  // The download clock reads Resource Timing, which keeps 250 entries unless
  // told otherwise — about what one full run makes by itself.
  try{performance.clearResourceTimings();performance.setResourceTimingBufferSize(2000)}catch(_){}
  // The loss check's go: true to send its packets, false when the test has
  // failed before they went.
  let goNow=null;
  try{
    // What sites see starts when this sheet opens and takes a few seconds;
    // its requests would share the line being measured.
    if(leakRun)await leakRun;
    const n=Date.now();
    const star=(k)=>time(${pub ? "rtt+'?n='+n+'-'+k,srvOpt()" : "host+'/health?n='+n+'-'+k"});
    const edge=(k)=>time('/nettest?n='+n+'-'+k,{cache:'no-store'});${pub ? "" : `
    await star('w');`}
    // The relay for the loss check comes up while the pings run; its packets
    // wait for them (go), and the download waits for its packets (sent).
    let sentNow;
    const lossGo=new Promise((r)=>{goNow=r}),lossOut=new Promise((r)=>{sentNow=r});
    const lossP=lossCheck(lossGo,sentNow);
    // Twenty in a row rather than one. The median is the round trip; the
    // average step between neighbors is jitter, computed the way Cloudflare's
    // speed test does it, over as many samples. With ten, one slow probe was
    // enough to push a steady line past Zoom's 40 ms and call it choppy.
    // A stream buffers jitter away. A call cannot.
    // Twenty probes, or six seconds' worth, whichever comes first. On a
    // plane each one took most of a second: twenty would have spent twenty
    // seconds of a test whose whole point is not to keep you waiting.
    ${pub ? "const rt=await pings(star,20,6,6000);" : `const rt=[];
    const tp=performance.now();
    for(let i=0;i<20;i++){rt.push(await star(i));if(rt.length>=6&&performance.now()-tp>6000)break}`}
    const lat=mid(rt);
    let jit=0;
    for(let i=1;i<rt.length;i++)jit+=Math.abs(rt[i]-rt[i-1]);
    jit/=rt.length-1;
    // The edge's own idle round trip, the baseline for probing it under load.
    // Optional: losing it costs one "busy" figure, not the whole test.
    let eb=null;
    // The warm-up doubles as the question "whose network is this?" — with an
    // exit node on, the answer is the exit node's, which is the difference
    // between a card about a plane and a card about the exit's town.
    let via='';
    try{const r=await fetch('/nettest?v='+n,{cache:'no-store'});via=decodeURIComponent(r.headers.get('x-net-via')||'')}catch(_){}
    try{await edge('w');const et=[];const te=performance.now();
      for(let i=0;i<5;i++){et.push(await edge(i));if(et.length>=3&&performance.now()-te>3000)break}
      eb=mid(et)}catch(_){}
    // How much the round trip grows while a transfer fills the line, which is
    // what a call gets the moment anything else on the network is busy. Each
    // probe rides a different connection from the transfer beside it — the
    // edge while downloading from the server, the server while uploading to the
    // edge. Sharing one, it timed the queue inside the server's send buffer
    // instead: 755 ms, on a line where a ping elsewhere rose by under 100.
    // A probe still in flight when the transfer ends is not counted.
    const busy=(probe,base)=>{let on=true,k=0;const got=[];
      (async()=>{await nap(250);
        while(on){try{const t=await probe('b'+(k++));if(on)got.push(t)}catch(_){}
          await nap(250)}})();
      // Three at least: on an 800 ms line two probes are a coin toss, and
      // "+0 ms" read as measured when it was only unmeasured.
      return ()=>{on=false;return got.length>=3?Math.max(0,mid(got)-base):null}};
    // Whether UDP gets out (netProbe), read after the transfers. Then the
    // loss check's packets, about a second of them, on the line the pings
    // have left idle, and only then the download. A relay still not up 2.5 s
    // on (a network that will not have it) does not hold the test up: its
    // packets then share the line with the download, as they all used to,
    // and their timing is not used.
    const udpP=netProbe();
    goNow(true);
    const idle=await Promise.race([lossOut.then(()=>true),nap(2500).then(()=>false)]);
    // Speeds are megabits, decimal million — the unit every ISP and speed test
    // quotes, so the numbers can be held against what you actually pay for.
    let down=null,bdown=null;
    if(bytes>0){
      stage('Measuring download…',45);
      // One small file is latency-dominated and reads far under the real line
      // rate. Pulling many at once overlaps the round trips and lets the
      // connection get up to speed — the same trick Speedtest uses.
      //
      // Each pull is timed to its LAST BYTE. A no-cors fetch() settles as soon
      // as a response's headers arrive, and its body cannot be read to find out
      // when the rest did. Resource Timing's responseEnd can: it is exposed
      // cross-origin even without Timing-Allow-Origin. Timing the promises read
      // 85 Mbps on a line curl measured at 30, because Caddy sends
      // every response's headers almost at once and the bodies side by side.
      const pull=async(k,tag)=>{
        const urls=Array.from({length:k},(_,i)=>${pub ? "dl+'&p='+tag+i" : "host+'/logo.png?p='+tag+i"});
        const t0=performance.now();
        await Promise.all(urls.map((u)=>fetch(u,{mode:'no-cors',cache:'no-store'})));
        const waited=performance.now();
        while(performance.now()-waited<20000){
          const end=urls.map((u)=>{const e=performance.getEntriesByName(u);return e.length?e[e.length-1].responseEnd:0});
          if(end.every((x)=>x>t0))return Math.max(Math.max(...end)-t0,1);
          await nap(20);
        }
        throw new Error('no timing');
      };
      // Two rounds, because no single fixed size suits both ends of the range.
      // The first opens the congestion window and gives a rough rate; the
      // second is SIZED from that rate to run about two and a half seconds.
      // Long enough to be a measurement rather than a sample, short enough
      // that a bad hotel network does not make you wait half a minute to be
      // told it is bad — and a bad network is the whole reason for this button.
      const stop=eb==null?()=>null:busy(edge,eb);
      try{
        const WARM=4;
        // An UNDER-estimate by design: four small files are still latency-bound,
        // so this only picks a starting size, it is never the answer.
        let rate=(bytes*WARM)/(await pull(WARM,'w'+n+'-')/1000);
        let STREAMS=0,ms=0;
        // At most two timed rounds. The first is sized from the warm-up guess and
        // on a quick line finishes far too early to mean much; the second is
        // sized from a rate that was actually MEASURED, which is what puts the
        // sample near the target length. Clamped both ways: never a smaller
        // sample than the old fixed 8, never an unbounded download.
        for(let round=0;round<2;round++){
          STREAMS=Math.max(8,Math.min(64,Math.round(rate*2.5/bytes)));
          ms=await pull(STREAMS,'m'+round+'-'+n+'-');
          rate=(bytes*STREAMS)/(ms/1000);
          // Long enough to trust, or already pulling as much as we ever will.
          if(ms>=1200||STREAMS>=64)break;
        }
        down=(bytes*STREAMS*8/1e6)/(ms/1000);
      }catch(e){if(e.message!=='no timing')throw e}
      finally{bdown=stop()}
    }
    // A call sends as much as it receives, so the uplink gets the same
    // treatment: a rough first guess, then a round sized from it to run about
    // two seconds. It goes to this Worker rather than the server, which counts
    // the bytes and drops them (/nettest in index.js), and the request only
    // settles once the Worker has read the last byte — so here the plain
    // clock is honest. Random bytes, so nothing on the way can compress them.
    stage('Measuring upload…',75);
    let up=null,bup=null,upfail='';
    const blk=crypto.getRandomValues(new Uint8Array(65536));
    const push=async(k,size)=>{
      const body=new Blob(Array.from({length:Math.ceil(size/65536)},()=>blk)).slice(0,size);
      const t0=performance.now();
      const got=await Promise.all(Array.from({length:k},()=>
        fetch('/nettest',{method:'POST',body,cache:'no-store'}).then((r)=>r.ok?r.json()
          :Promise.reject(new Error(r.status===404?'signed out':'HTTP '+r.status)))));
      const ms=Math.max(performance.now()-t0,1);
      if(got.some((g)=>g.bytes!==size))throw new Error('cut short');
      return ms;
    };
    const stopUp=busy(star,lat);
    try{
      let urate=65536/(await push(1,65536)/1000);
      let sent=0,ms=0;
      for(let round=0;round<2;round++){
        // Two seconds' worth, capped at 16 MB, spread over up to 16 requests so
        // none tops 1 MB — the Worker turns a runaway body away.
        const want=Math.max(131072,Math.min(16777216,urate*2));
        const k=Math.max(2,Math.min(16,Math.round(want/262144)));
        const size=Math.ceil(want/k);
        ms=await push(k,size);
        sent=k*size;
        urate=sent/(ms/1000);
        if(ms>=1200||want>=16777216)break;
      }
      up=sent*8/1e6/(ms/1000);
    }catch(e){upfail=String(e.message||e)}
    finally{bup=stopUp()}
    const probe=await udpP,udp=probe.udp,lc=await lossP;${pub ? "\n    {const h=ownH();if(h!==null)probe.sym=h}" : ""}
    // Calls do not go to the server's town. Zoom and FaceTime connect to whichever
    // server is nearest, so the lag one feels is the better of the two round
    // trips already measured here: the server's and the edge's. Graded on
    // the server alone, a fine line read as laggy whenever the device was far
    // from the server with no exit node on. The PING figure keeps showing
    // the server, which is the path the download and the tiles are about; its
    // amber follows this number, so a color never argues with a grade.
    // Better still is the relay's own round trip and jitter over UDP, the
    // way a call travels, when its packets went out on an idle line
    // (callFigs); the Jitter figure is then the relay's too.
    const [cj,call,loss]=callFigs(idle||!lc?lc:{loss:lc.loss,rtt:null,jit:null},jit,eb==null?lat:Math.min(lat,eb));
    // What the line will carry, graded for streaming and for calls. A grade is
    // [word, color, rank], rank 0 being the best a link can do.
    let worst=-1;
    const q=(g)=>{worst=Math.max(worst,g[2]);return '<b class="q" style="--q:'+g[1]+'">'+g[0]+'</b>'};
    // A label beside its figure, the two kept on one line together.
    const pair=(label,fig)=>'<span><small>'+label+'</small>'+fig+'</span>';
    let grades='';
    if(down!=null){
      // Roughly the published minimums, rounded UP rather than down: a link
      // that only just clears the 4K threshold will not hold 4K. 1080p starts
      // at 5; it used to split at 8 into "1080p" and "1080p SDR", a difference
      // nobody reads off a phone, and the words cost the grades their one row.
      // 360p is YouTube's own 0.7: without it the ladder stopped at 480p and
      // called a line that plays small video audio only — which it did on a
      // plane, to someone watching it while using the thing.
      grades=pair('Streams',q(gradeStream(down)));
    }
    if(up!=null&&down!=null){
      // Calls need what streaming never does: an uplink for your own camera,
      // and a round trip steady enough to talk over. The bandwidth bars are
      // Zoom's published figures for group meetings, up then down in Mbps — a
      // 1:1 needs less, but a meeting is where a marginal line gets found out.
      // FaceTime's HD bar is Apple's, 1 Mbps each way. Apple publishes nothing
      // lower, so Zoom's 1:1 video figure, 600 Kbps each way, marks where
      // FaceTime drops to FaceTime Audio. Under Zoom's 80 Kbps audio figure
      // neither will hold a call at all. The 40 ms and 150 ms
      // limits are Zoom's own recommendations; Apple publishes none, and the
      // physics is the same. Zoom reports jitter per direction and this is a
      // round trip, which carries both directions' wobble, so holding it to
      // 40 ms errs strict. Zoom's third figure is 2% packet loss, which only
      // the relay can see (lossCheck): TCP turns loss into delay and jitter.
      // A line that cannot carry video says so. One that can, but jumps
      // around or lags, is named for that ahead of its resolution: a sharp
      // picture that freezes is not a good call (gradeCall, above).
      const zoom=gradeCall(ZOOM,up,down,cj,loss,call);
      const ft=udp===false?['blocked','#ff7a8a',4]:gradeCall(FACETIME,up,down,cj,loss,call);
      grades+=pair('FaceTime',q(ft))+pair('Zoom',q(zoom));
      // The tile's grades for this network, from a real test.
      quickSave(zoom,gradeStream(down),ft);
    }
    // One verdict for the card, the worst grade on it: a line is only as good
    // as the thing it lets you down on. With nothing graded, the round trip
    // alone decides, on the scale this face always used. Unusable means
    // nothing gets through, not merely bad: 1.1 Mbps down and 0.33 up still
    // streams small video and holds an audio call, and the card called that
    // unusable while it was in use.
    const v=[['Great','ok','grin'],['Good','ok','smile'],['Fair','warn','meh'],['Poor','bad','frown'],
      ['Unusable','bad','frown']][worst>=0?worst:lat<50?0:lat<150?1:lat<400?2:3];
    // Two decimals under 1 Mbps, so a thin uplink does not read as zero.
    const num=(x)=>x==null?'—':x<1?x.toFixed(2):x<100?x.toFixed(1):String(Math.round(x));
    // Past a second, say seconds: "1669 ms" of jitter reads like a fault in
    // the card rather than a fact about the line.
    const figms=(x,hot,plus)=>fig((plus?'+':'')+(x>=1000?(x/1000).toFixed(1):String(Math.round(x))),
      x>=1000?'s':'ms',hot);
    const fig=(val,unit,hot)=>'<b'+(hot?' class="hot"':'')+'>'+val+(val==='—'?'':'<i>'+unit+'</i>')+'</b>';
    const stat=(label,val)=>'<span class="nstat"><small>'+label+'</small>'+fig(val,'Mbps')+'</span>';
    // 1 GB is 8000 megabits, so the arithmetic stays in the unit on screen.
    const eta=(mbit)=>{const s=8000/mbit;return s<60?s.toFixed(1)+' s':s<3600?Math.floor(s/60)+' min '+
      Math.round(s%60)+' s':Math.floor(s/3600)+' h '+Math.round((s%3600)/60)+' min'};
    // Amber past Zoom's limits — ping over 150 ms, jitter over 40 — so the
    // number that sank a grade is the one that stands out. Busy is the worse of
    // the two transfers, as a climb on the ping beside it, and amber only when
    // the load is what carries the ping past 150: a ping already over it is
    // the amber one.
    const bz=bdown==null&&bup==null?null:Math.max(bdown||0,bup||0);
    // FaceTime needs UDP and cannot fall back; Zoom can, over TCP 443, which
    // works but frays under any loss — a fault, so amber. Relaying is not a
    // fault: plenty of networks map every destination differently, many people
    // are on one most of the time, and the line would cry wolf on every run. It
    // says what it costs the person, in plain terms, and stays dim. Naming the NAT
    // would explain nothing to the person reading it.
    //
    // It speaks only for calls. With an exit node on, this probe travels the
    // tunnel and reports the exit node's network, not the one the device is
    // sitting on — on a plane through a far-off exit node it described
    // the exit's town, while the tailnet itself was connected straight to it. What is
    // true either way is that a call from this device pairs through a relay.
    // It also holds its tongue once the line is graded Poor or worse: at
    // 0.55 Mbps and 800 ms the card has bigger news, and "costs a little lag"
    // read as a joke next to it.
    const note=upfail?['Upload failed'+(upfail==='signed out'?' — reload and sign in again.':'.'),'']
      :udp===false?['The ports calls use are blocked here. FaceTime needs them; Zoom falls back '+
        'to TCP, and Tailscale has its own port and may still get through.','']
      :probe.sym&&worst<3?['Calls here pair through a relay rather than connecting device to device.',' calm']
      :bytes>0&&down==null?['The download could not be timed in this browser.','']:['',''];
    nto.className='nettest';
    nto.innerHTML='<span class="nverdict '+v[1]+'">'+FACES[v[2]]+'<span class="vword">'+v[0]+'</span></span>'+
      '<span class="ndetail"><span class="nrow nbig">'+stat('Download',num(down))+stat('Upload',num(up))+'</span>'+
      (down!=null?'<span class="neta">At this rate — <b>1 GB</b> in '+eta(down)+'</span>':'')+
      // Worst first: loss and jitter are what break a call up, and they are the
      // two that drive CHOPPY. A long ping only makes it awkward, which is why
      // it grades the milder LAGGY. Busy is last because it is a caveat — what
      // happens when something else is using the line — rather than a verdict.
      '<span class="nline">'+
      (loss==null?'':pair('Loss',fig(loss?(loss*100).toFixed(1):'0','%',loss>0.02)))+
      pair('Jitter',figms(cj,cj>40))+pair('Ping',figms(lat,call>150))+
      pair('Busy',bz==null?fig('—',''):figms(bz,call<=150&&call+bz>150,true))+'</span>'+
      (grades?'<span class="nline">'+grades+'</span>':'')+
      // Only when it is not the network the sheet already names at its top:
      // one that changed between loading the page and running the test.
      (via&&via!==DEVVIA?'<span class="nvia">Measured through '+pnEsc(via)+'</span>':'')+${pub ? `
      // The server that did not answer the ping, which the Ping and Jitter
      // figures then leave out (pings).
      (miss?'<span class="nnote">'+${jsonIn(esc(c.name))}+" didn't answer the ping, so Ping and Jitter are to your watcher.</span>":'')+` : ""}(note[0]?'<span class="nnote'+note[1]+'">'+note[0]+'</span>':'')+'</span>';
  }catch(e){
    if(goNow)goNow(false);
    nto.className='nettest bad';
    nto.innerHTML='<span class="nverdict bad">'+FACES.dead+'<span class="vword">Unreachable</span></span>'+
      ${x.classic ? x.classic.NT_FAIL : NT_FAIL_PUB};
  }
  nt.disabled=false;nt.textContent='Test again';pnConn();
});

/* ------------------------------------------- devices: names, tags, this one */

const TAGDATA=${jsonIn(dt)};
const MAXPER=${Number(d.maxTagsPerNode) || 6};${pub ? `\nconst TAGSUG=${jsonIn(TAG_GROUPS)};` : ""}

const devPost=async(body)=>{
  const r=await fetch('/devices',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(body)});
  // A signed-out request gets a flat 404, so treat that as the session going
  // stale rather than as a missing route, and go and sign in.
  if(r.status===404){location.reload();throw new Error('Signed out — reloading…')}
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(data.detail||('HTTP '+r.status));
  return data;
};
const tagColorOf=(n)=>{const t=TAGDATA.tags.find(x=>x.name===n);return t?t.color:'#9fb4ff'};
const tagRank=(n)=>TAGDATA.tags.findIndex(x=>x.name===n);
const mkChip=(name,extra)=>{
  const c=document.createElement('span');
  c.className='chip'+(extra||'');
  c.style.setProperty('--c',tagColorOf(name));
  c.append(name);
  return c;
};

// Which node this browser IS. The server cannot work that out: the dashboard is
// reached over the public internet, so the request carries no tailnet identity
// at all. So it is the viewer's own note, per browser, never uploaded — which
// also means two people never fight over whose device is 'this' one.
const THISKEY='pl.thisdevice';
// Where this browser's traffic leaves for the internet, as Cloudflare sees it:
// with an exit node on, the exit node's ISP and city. Refreshed by every poll.
// DEVNET is the same network's provider and number, to compare with the box's.
// VIAIDS are the devices whose own address it is (viaNodes in index.js).
let DEVVIA=${jsonIn(d.via || "")},DEVNET=${jsonIn(d.viaNet || {})},DEVPLACE=${jsonIn(d.place || "")},VIAIDS=${jsonIn(d.viaNodes || [])};
// The box's last report, only when headscale couldn't be reached: the map
// draws it dim, as last known (nodesNow).
const LASTKNOWN=${jsonIn(d.lastKnown || null)};
// The deploy this page came from. See devPoll.
const PAGEBUILD=${jsonIn(d.build || "")};
// When this page was drawn. Coming back to the app resumes it as it was, and
// only Devices and the map refresh themselves; the checks, uptime, response and
// upkeep tiles would go on showing the morning's state all afternoon.
const PAGE_AT=Date.now();
// No network. Either this is the service worker's saved copy of the page,
// which it marks with when it was saved (data-offline), or the 15-second
// refresh has failed twice in a row. The strip under the checks says so, and
// from when the page last knew anything; the next refresh that gets through
// clears it and reloads the page at the next break, since every tile is old.
const OFFLINE_AT=Number(document.documentElement.dataset.offline)||0;
let lastGood=OFFLINE_AT||PAGE_AT,netFails=OFFLINE_AT?2:0;
function offShow(on){
  const m=el('mapoff');if(!m||m.hidden===!on)return;
  m.hidden=!on;
  if(on)el('mapofft').textContent=' · as of '+new Date(lastGood).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  if(typeof mapPaint==='function')mapPaint();
}
// A reload waits for a natural break: at once with no sheet open, otherwise
// the moment it closes, never under an open sheet (a reload would shut it).
let reloadWanted=false;
function reloadAtBreak(){if(document.body.classList.contains('sheeted')){reloadWanted=true;return}freshPage()}
// Away for a minute or more from a page over ten minutes old: reload. A
// glance at another app and straight back does not count.
let hiddenAt=0;
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){hiddenAt=Date.now();return}
  if(hiddenAt&&Date.now()-hiddenAt>60*1000&&Date.now()-PAGE_AT>10*60*1000)reloadAtBreak();
});
${app ? THISDEV_APP : `const thisDev=()=>{try{return localStorage.getItem(THISKEY)||''}catch(e){return ''}};`}
const setThisDev=(id)=>{try{id?localStorage.setItem(THISKEY,id):localStorage.removeItem(THISKEY)}catch(e){}};

const devRows=()=>[...document.querySelectorAll('#devlist .dev')];
// Folded Devices sections, remembered on this device (sp.devfold); headings
// say whether they are open after every refresh (devFoldPaint).
function devFoldPaint(){
  const l=el('devlist');if(!l)return;
  const f=(l.dataset.fold||'').split(' ');
  l.querySelectorAll('.dsec').forEach((s)=>{const b=s.querySelector('.dgrp');if(b)b.setAttribute('aria-expanded',String(!f.includes(s.dataset.sec)))});
}
function devFold(key,fold){
  const l=el('devlist');if(!l)return;
  const f=new Set((l.dataset.fold||'').split(' ').filter(Boolean));
  if(fold)f.add(key);else f.delete(key);
  l.dataset.fold=[...f].join(' ');
  try{localStorage.setItem('pl.devfold',l.dataset.fold)}catch(_){}
  devFoldPaint();
}
// A row asked for from elsewhere (the map card, an alert's tap) is shown
// even when its section was folded.
function devShow(row){const s=row&&row.closest('.dsec');if(s)devFold(s.dataset.sec,false)}
{const l=el('devlist');if(l){try{l.dataset.fold=localStorage.getItem('pl.devfold')||''}catch(_){}devFoldPaint()}}

// The Devices and Connection panels, repainted from the rows whenever they
// change, so a poll moves the panel as well as the list. Own escaper: NOTIFY_JS
// declares esc with const further down, and touching it before then throws.
const pnEsc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function a9Watch(){
  const li=document.querySelector('#alertlist li[data-id="a9"]');
  return new Set(li&&li.querySelector(':scope>.sw').checked?(li.dataset.nodes||'').split(',').filter(Boolean):[]);
}
function pnDevices(){
  const p=el('p-devices');if(!p||!el('devlist'))return;
  const watch=a9Watch(),rows=devRows(),dots=[],off=[];let on=0,warn=false;
  rows.forEach((r)=>{
    const up=!r.classList.contains('offline'),w=!up&&watch.has(r.dataset.id);
    const dot=r.querySelector(':scope>.d');if(dot)dot.className='d'+(up?'':w?' warn':' off');
    if(up)on++;
    else{off.push('<b>'+pnEsc(r.dataset.name)+'</b> off '+pnEsc(((r.querySelector('.dseen')||{}).textContent||'').replace(/ ago$/,'').replace(/ days?$/,'d')));if(w)warn=true}
    dots.push('<i class="'+(up?'':w?'warn':'off')+'"></i>');
  });
  const ks=p.dataset.keysoon==='1';
  p.querySelector('.iv').innerHTML=on+'<small>/'+rows.length+'</small>';
  p.querySelector('.idots').innerHTML=dots.join('');
  p.querySelector('.is').innerHTML=(off.length?off.slice(0,2).join('<br>')+(off.length>2?'<br>+'+(off.length-2)+' more':''):'all online')+
    (ks?'<br><b class="soon">a device key expires soon</b>':'');
  p.classList.toggle('warn',warn||ks);
}
// This browser's network, and whether it is going out through an exit node.
// Only the device marked THIS DEVICE can tell. First by address (viaMatch):
// whose public address this page reaches the internet from. When none
// matched, its own network, as the box sees it, against the one this page
// reaches the internet through (the same test its row uses for "out
// through"); two exit nodes on one provider are told apart by city, and when
// that fails too, it says "an exit node" rather than guess. Unmarked, the
// line is left out.
// "on Cable ISP · Ashby Glen" / "out through Fiber ISP · Quillport": the THIS
// DEVICE row's network, live, and the Connection sheet's line under the
// network, set up as Devices is. One rule, so the two never disagree;
// the tile draws the same
// as a route (pnConn).
function routeSame(row){
  const net=row.dataset.net||'',m=viaMatch(nodesNow());
  return m?m==='self':!net||(DEVNET.asn!=null&&row.dataset.asn===String(DEVNET.asn))||
    (row.dataset.org||'').toLowerCase()===String(DEVNET.org||'').toLowerCase();
}
function routeLines(row){
  return routeSame(row)?'on '+DEVVIA:(row.dataset.net?'on '+row.dataset.net+'\\n':'')+'out through '+DEVVIA;
}
function pnExit(){
  const mine=devRows().find((r)=>r.dataset.id===thisDev());
  if(!mine||!DEVVIA)return '';
  if(mine.classList.contains('offline'))return 'Off the tailnet';
  const m=viaMatch(nodesNow());
  if(m)return m==='self'?'No exit node':'Exit node · '+m.name;
  if(!mine.dataset.net)return '';
  const same=(r)=>(DEVNET.asn!=null&&r.dataset.asn===String(DEVNET.asn))||
    (r.dataset.org||'').toLowerCase()===String(DEVNET.org||'').toLowerCase();
  if(same(mine))return 'No exit node';
  // The map's own choice (exitTo): the nearest exit node on this network's
  // provider. The tile used to want an exact town, and a suburb is not its big city,
  // so it said "Through an exit node" while the map drew the route to that city.
  const ex=exitTo(nodesNow());
  return ex?'Exit node · '+ex.name:'Through an exit node';
}
// The relay a relayed device is reached through: its home DERP region, as its
// own Tailscale reports it (data-d). Each region is one of Tailscale's relays, where the
// devices home; 999 is the server's own.
function relayName(d){
  return ${relayNames(pub && c.kind === "headscale" ? { 999: `${c.name}'s relay`, ...(c.derpNames || {}) } : c.derpNames)}+d>0?'a Tailscale relay':'the relay';
}
${x.relay ? x.relay.RELAYTO_JS : RELAYTO_STUB}// Whether the title row's exit node is drawn whole and clear of
// "Connection". Measured to the sub-pixel: scrollWidth and clientWidth round,
// and a via over by under half a pixel was kept and cut to "VIA A…"; and
// with no room left the auto margin goes to nothing, and the two ran
// together as one word. So at least .5rem between them.
function cexitFits(cx){
  const r=document.createRange();r.selectNodeContents(cx);
  const t=document.createRange();t.selectNodeContents(cx.parentNode.firstChild);
  const b=cx.getBoundingClientRect(),rem=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;
  return r.getBoundingClientRect().width-b.width<.1&&b.left-t.getBoundingClientRect().right>=rem*.5;
}
// THIS DEVICE and the exit node it chose (data-x) carried through the server's
// own peer relay, as the box last saw (data-rl, a13's pairs), while this page
// goes out through that exit node: the good path where a direct one is
// blocked, so the sheet's route says so in teal, and the tile's title row
// adds the relay's name ("via Larkspire") where it fits.
function viaRelay(mine){
  const x=mine&&!mine.classList.contains('offline')&&mine.dataset.x;
  if(!x||(mine.dataset.rl||'').split(',').indexOf(x)<0)return false;
  const m=viaMatch(nodesNow());
  return !!m&&m!=='self'&&m.id===x;
}
// Why, in a line under the route, from this device's own Tailscale (data-u,
// data-h, data-r through the box), which reads the network it sits on even
// with an exit node on; the browser's own probes only see the exit node's
// (netProbe). Only while this page is live, the device online and the box's
// report under an hour old (boxNets), and only when there is something to
// say: a wrong warning is worse than none. Off the tailnet these say nothing
// and offCheck's own line (#connwhy) takes over.
function connWhy(mine,relay){
  const out=[];
  if(OFFLINE_AT||netFails>=2||mine.classList.contains('offline'))return out;
  // UDP comes from STUN on 3478. On an airline's Wi-Fi only that port was shut
  // and Tailscale's own went direct, so it speaks only when the
  // box's pings came through the relay too.
  if(relay&&mine.dataset.u==='0')out.push('This network blocks UDP, so Tailscale sends everything through a relay on 443. Calls may lag.');
  // A network that hands every destination its own port can still reach a
  // peer that keeps its port: a Mac's read so on the road
  // and it went straight to the exit node. Both ends so, with nothing to open a
  // port on either, and Tailscale has to relay. So only when the exit node
  // this device uses reads so too.
  else if(mine.dataset.h==='1'&&mine.dataset.x){
    const x=devRows().find((r)=>r.dataset.id===mine.dataset.x&&!r.classList.contains('offline')&&r.dataset.h==='1');
    if(x)out.push('This network and '+pnEsc(x.dataset.name)+"'s both change ports for every destination, so the trip through "+
      pnEsc(x.dataset.name)+' likely goes through a relay.');
  }
  // Each time its connection to headscale dropped and came straight back,
  // while it stayed online (the box's node report). Four in an hour is past
  // what a Mac waking or a phone switching to cellular gives: in three weeks
  // of one headscale's log a Mac reached it on one day, a travel day, and an
  // iPhone on four.
  const r=+mine.dataset.r||0;
  if(r>=4)out.push('<b>Reconnected '+r+' times</b> in the last hour — this network keeps dropping you.');
  return out;
}
function pnConn(){
  const parts=String(DEVVIA||'').split(' · '),org=parts.shift()||'',town=parts.join(' · ');
  const place=DEVPLACE||town,exit=pnExit();
  const mine=devRows().find((r)=>r.dataset.id===thisDev()),off=exit==='Off the tailnet';
  const rly=!!mine&&!!DEVVIA&&!off&&viaRelay(mine);
  if(el('connorg'))el('connorg').textContent=org||'Unknown network';
  // The sheet says it the Devices row's way. Unmarked,
  // only where this browser meets the internet is known. The way to the exit
  // node through the server's relay goes under it, in teal, naming that leg:
  // the box's own ping, the line after, can still be direct.
  const cc=el('conncity');
  if(cc){
    cc.textContent=!mine||!DEVVIA?place:off?'on '+DEVVIA+'\\nOff the tailnet':routeLines(mine);
    if(rly){const t=document.createElement('span');t.className='viarl';t.textContent='\\n'+relayTo(mine.dataset.x);cc.append(t)}
  }
  // What this network lets through goes once the device is back (offCheck).
  if(!off&&!OFFLINE_AT&&netFails<2)offPaint('');
  // How this device answers the box's pings, every five minutes: direct, or
  // through the relay, which every packet then rides (the map's tap card says
  // it the same way). The sheet always; the tile only when relayed. The sheet
  // names the relay, and under it says why, when it can (connWhy).
  const ms=mine&&!off&&mine.dataset.ms?+mine.dataset.ms:null,relay=ms!=null&&mine.dataset.via==='relay';
  if(el('connlink'))el('connlink').innerHTML=(ms==null?'':ms+' ms to the mothership, '+(relay?'<b>through '+relayName(mine.dataset.d)+'</b>':'direct'))+
    (mine?connWhy(mine,relay).map((t)=>'<span>'+t+'</span>').join(''):'');
  const p=el('p-conn');if(!p)return;
  // The tile draws the same as a route: ON the device's own network on the
  // left, OUT THROUGH where sites see it on the right, an arrow between, and
  // the exit node named in the title row.
  // With no exit node, or no device marked, the one network. Relayed, its
  // side says so where ON was.
  const on=relay?'relayed':'on';
  const side=(name,lab,where,r)=>'<span class="rside'+(r?' r':'')+'"><span class="rname">'+pnEsc(name)+'</span><span class="rsub">'+
    (lab?'<i'+(lab==='relayed'?' class="rly"':'')+'>'+lab+'</i>'+(where?' · ':''):'')+pnEsc(where)+'</span></span>';
  const end=(t,cls)=>'<span class="rmid"></span><span class="rside r"><span class="rsub'+(cls?' '+cls:'')+'">'+t+'</span></span>';
  let h,xn='';
  if(!mine||!DEVVIA)h=side(org||'—','',place);
  else if(off)h=side(org,'on',town)+end('Off the tailnet','soon');
  else if(routeSame(mine))h=${pub
    // Public: "no exit node" only when it is known. Without the device's own
    // network (no helper, or none for this device) or this page's address
    // matched, routeSame can't tell, so the tile shows only the network
    // this page goes out through.
    ? `mine.dataset.net||viaMatch(nodesNow())?side(org,on,town)+end('no exit node'):side(org||'—','',place)`
    : `side(org,on,town)+end('no exit node')`};
  else{
    const net=mine.dataset.net||'',ex=exit.indexOf('Exit node · ')===0?exit.slice(12):'';
    h=side(mine.dataset.org||net.split(' · ')[0],on,net.split(' · ').slice(1).join(' · '))+
      '<span class="rmid"><i></i></span>'+side(org,'out through',town,true);
    xn=ex?'exit · '+ex:'exit node';
  }
  el('croute').innerHTML=h;
  const cx=el('cexit');cx.textContent=xn;
${pub ? `  // An exit node's name too long for the title row: the row says exit node,
  // whole, never the name cut short (1.0.7); the sheet names it.
  if(xn!=='exit node'&&!cexitFits(cx))cx.textContent='exit node';
` : ""}${x.relay ? x.relay.VIA_JS : ""}  // What the line will carry, from the quick check or the last Network test,
  // and What sites see: a leak turns the tile amber and names it. Off the
  // tailnet nothing goes round the server, so no leak is judged.
  const qk=quickRead(),lq=lkRead(),lk=leakIssues(lq);
  p.classList.toggle('warn',lk.length>0);
  // A cell being measured, or due to be with nothing to show yet, gets the
  // moving bar in place of its dash.
  let qb=false,qd=false,lb=false;
  try{qb=quickBusyNow();qd=quickDue();lb=!off&&(!!leakRun||(!lq&&leakDue()))}catch(_){}
  const qw=(g)=>qb||(qd&&!g);
  // Leaks first, then Stream, FaceTime, Zoom.
  el('cgr').innerHTML=gradeCell('Leaks',!lq||off?null:!lk.length?['None','#4ade80',0]:[lk.length>1?lk.length+' leaks':lk[0][0],'#fbbf24',2],lb)+
    gradeCell('Stream',qk&&qk.stream,qw(qk&&qk.stream))+gradeCell('FaceTime',qk&&qk.ft,qw(qk&&qk.ft))+gradeCell('Zoom',qk&&qk.call,qw(qk&&qk.call));
}

function paintDevice(row){
  // Sorted here rather than trusted from the attribute: a reorder changes the
  // order every row should draw in, without touching which tags they carry.
  const names=(row.dataset.tags||'').split(',').filter(Boolean)
    .filter(n=>tagRank(n)>=0).sort((a,b)=>tagRank(a)-tagRank(b));
  const box=row.querySelector('.dtags');
  box.textContent='';
  names.forEach(n=>box.appendChild(mkChip(n)));
  box.hidden=!names.length;
  const nameEl=row.querySelector('.dname');
  let b=nameEl.querySelector('.badge.mine');
  if(thisDev()===row.dataset.id){
    // Ahead of exit: which one you are on is the first thing to read.
    if(!b){b=document.createElement('span');b.className='badge mine';b.append('this device');
      const exit=nameEl.querySelector('.badge.exit');
      if(exit){nameEl.insertBefore(b,exit);b.after(' ');}
      else{nameEl.append(' ');nameEl.appendChild(b);}}
  }else if(b)b.remove();
  // Every row says where that device connects from, as the box last saw it.
  // The row you are on knows better while it is on the tailnet: this
  // browser's own route, live. The two differ while an exit node carries it,
  // and then that row says both. Same provider or network number counts as the
  // same network: a phone's IPv4 and IPv6 can come from two numbers of one
  // carrier. Offline, it says "last on" like every other row (a Mac
  // roams, so "on" named wherever the browser happened to
  // be). Until a row is marked, this browser's route rides in the header
  // instead; never both, never neither.
  let via=row.querySelector('.dvia');
  const net=row.dataset.net||'',on=!row.classList.contains('offline');
  let text=net?(on?'on ':'last on ')+net:'';
  if(DEVVIA&&thisDev()===row.dataset.id&&(on||!net))text=routeLines(row);
  // Any other device on an exit node says where it goes out, as its own
  // Tailscale has it (data-x), in the THIS DEVICE row's words: the exit
  // node's network, or its name when that is off the tailnet: every connected
  // device and its way out.
  else if(on&&row.dataset.x){
    const ex=devRows().find((r)=>r.dataset.id===row.dataset.x);
    if(ex)text=(text?text+'\\n':'')+'out through '+(ex.classList.contains('offline')?ex.dataset.name+' · off the tailnet':ex.dataset.net||ex.dataset.name);
  }
  // An exit node's row says who goes out through it, as each device's own
  // Tailscale has it (data-x), under its network as THIS DEVICE's "out
  // through" is. Run on after the network, "macbook-pro" broke at its hyphen.
  const users=devRows().filter((r)=>r.dataset.x===row.dataset.id&&!r.classList.contains('offline')).map((r)=>r.dataset.name);
  if(users.length)text=(text?text+'\\n':'')+'used by '+users.join(', ');
  // And who it reaches through the server's peer relay (data-rl, a13's pairs),
  // in teal as on the Connection sheet: a13's tap opens this row, which said
  // nothing of the relay. Only while a pair is there.
  const rl=on&&row.dataset.rl?relayTo(row.dataset.rl):'';
  // Its own network on the first line, then where it goes out, who goes out
  // through it and its relay (.dvx). (Its weather rides after its name.)
  const nl=text.indexOf('\\n'),first=nl<0?text:text.slice(0,nl),rest=nl<0?'':text.slice(nl+1);
  if(first){
    if(!via){via=document.createElement('p');via.className='dvia';row.querySelector('.dname').after(via)}
    // The two networks with the most devices name theirs in its own color
    // (as the app does): most first, then by name.
    const org=row.dataset.org||'',cnt={};
    devRows().forEach((r)=>{const o=r.dataset.org;if(o)cnt[o]=(cnt[o]||0)+1});
    const nk=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a]||(a<b?-1:a>b?1:0)).slice(0,2).indexOf(org),at=org?first.indexOf(org):-1;
    if(nk>=0&&at>=0)via.innerHTML=pnEsc(first.slice(0,at))+'<span class="dnet n'+(nk+1)+'">'+pnEsc(org)+'</span>'+pnEsc(first.slice(at+org.length));
    else via.textContent=first;
  }else if(via)via.remove();
  let vx=row.querySelector('.dvx');
  if(rest||rl){
    if(!vx){vx=document.createElement('p');vx.className='dvx'}
    (row.querySelector('.dvia')||row.querySelector('.dname')).after(vx);
    vx.textContent=rest;
    if(rl){const t=document.createElement('span');t.className='viarl';t.textContent=(rest?'\\n':'')+rl;vx.append(t)}
  }else if(vx)vx.remove();
  const hv=el('devvia');
  if(hv)hv.closest('.shead').hidden=devRows().some(r=>r.dataset.id===thisDev());
}

// Everything below is dev-prefixed on purpose. NOTIFY_JS is injected into this
// same <script> AFTER this block and declares its own closeEditor(li); function
// declarations hoist, the last one wins, so an unprefixed name here silently
// binds to the alert panel's version and this editor's Cancel calls it with a
// MouseEvent. That cost a real debugging round. Keep the prefix.
const devEd=el('deveditor');
let devEditing=null;
// The editors' status line; err colors it amber.
function say(id,text,err){const m=el(id);if(!m)return;m.textContent=text||'';m.classList.toggle('err',!!err)}
function devCloseEditor(){if(!devEd)return;devEd.hidden=true;say('devmsg','');
  el('tagedit').hidden=true;devEditing=null}
function devOpenEditor(row){
  devEditing=row;
  el('devname').value=row.dataset.name;
  el('devthis').checked=thisDev()===row.dataset.id;
  devPaintPicker(row);
  // No focus on the name: on an iPhone it pops the keyboard and scrolls the
  // sheet before you have chosen to rename anything.
  // But it is brought into view: on the lower rows it used to open below the
  // sheet's edge, and the tap looked like it had done nothing.
  row.appendChild(devEd);devEd.hidden=false;
  const box=row.closest('.shb');
  if(box&&devEd.getBoundingClientRect().bottom>box.getBoundingClientRect().bottom)
    row.scrollIntoView({block:'start',behavior:'smooth'});
}
// The picker doubles as the tag list, so there is one place tags are seen and
// one place they are made. A separate Tags button meant leaving the device you
// were editing to make the label you wanted to put on it.
${pub ? `function devPaintPicker(row){
  const pick=el('devtagpick');pick.textContent='';
  const mine=new Set((row.dataset.tags||'').split(',').filter(Boolean));
  // Public (1.0.7): in groups (tagGroups), each chip a switch.
  tagGroups().forEach(([label,list])=>{
    const g=document.createElement('div');g.className='tgrp';g.setAttribute('role','group');g.setAttribute('aria-label',label);
    const l=document.createElement('span');l.className='tgl';l.setAttribute('aria-hidden','true');l.append(label);g.appendChild(l);
    list.forEach((t)=>{
      const c=mkChip(t.name,mine.has(t.name)?' on':'');
      if(t.isNew){c.dataset.new='1';c.dataset.c=t.color;c.style.setProperty('--c',t.color)}
      c.setAttribute('role','button');c.tabIndex=0;c.setAttribute('aria-pressed',String(mine.has(t.name)));
      const flip=()=>{
        const on=c.classList.toggle('on');
        if(on&&pick.querySelectorAll('.chip.on').length>MAXPER){
          c.classList.remove('on');
          say('devmsg','At most '+MAXPER+' tags on one device.',true);
        }else say('devmsg','');
        c.setAttribute('aria-pressed',String(c.classList.contains('on')));
      };
      c.addEventListener('click',flip);
      c.addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();flip()}});
      g.appendChild(c);
    });
    pick.appendChild(g);
  });
  const add=document.createElement('button');` : `function devPaintPicker(row){
  const pick=el('devtagpick');pick.textContent='';
  const mine=new Set((row.dataset.tags||'').split(',').filter(Boolean));
  TAGDATA.tags.forEach(t=>{
    const c=mkChip(t.name,mine.has(t.name)?' on':'');
    c.addEventListener('click',()=>{
      const on=c.classList.toggle('on');
      if(on&&pick.querySelectorAll('.chip.on').length>MAXPER){
        c.classList.remove('on');
        say('devmsg','At most '+MAXPER+' tags on one device.',true);
      }else say('devmsg','');
    });
    pick.appendChild(c);
  });
  const add=document.createElement('button');`}
  add.type='button';add.className='chipadd';add.append('+ New');
  add.addEventListener('click',()=>{
    const te=el('tagedit');te.hidden=!te.hidden;
    add.classList.toggle('on',!te.hidden);
    if(!te.hidden)paintTagList();
  });
  pick.appendChild(add);
}
// The whole row opens it, chevron or not. Once open, only the chevron (or
// Cancel) closes it: tapping the row to put the keyboard away used to close
// the editor and throw the typed name away. Inside the editor, a click is the
// editor's own.
document.addEventListener('click',(e)=>{
  const g=e.target.closest('#devlist .dgrp');
  if(g){
    const s=g.closest('.dsec'),open=g.getAttribute('aria-expanded')==='true';
    if(open&&devEditing&&s.contains(devEditing))devCloseEditor();
    devFold(s.dataset.sec,open);return;
  }
  const row=e.target.closest('#devlist .dev');
  if(!row||e.target.closest('#deveditor'))return;
  if(devEditing!==row){devOpenEditor(row);return}
  if(e.target.closest('.dedit'))devCloseEditor();
});
if(el('devname'))el('devname').addEventListener('keydown',(e)=>{
  if(e.key==='Enter'){e.preventDefault();el('devsave').click()}
});
if(el('devcancel'))el('devcancel').addEventListener('click',devCloseEditor);
if(el('devsave'))el('devsave').addEventListener('click',async()=>{
  if(!devEditing)return;
  const row=devEditing,btn=el('devsave'),id=row.dataset.id;
  const wanted=el('devname').value.trim();
  const picked=[...el('devtagpick').querySelectorAll('.chip.on')].map(c=>c.firstChild.nodeValue);
  btn.disabled=true;say('devmsg','Saving…');
  // Local note first, and outside the try: it never touches the network, so a
  // headscale refusal must not silently discard it too.
  setThisDev(el('devthis').checked?id:(thisDev()===id?'':thisDev()));
  devRows().forEach(paintDevice);
  try{
    // Rename first: it is the one that can be refused, and there is no point
    // writing tags for a change the user is about to have to redo.
    if(wanted&&wanted!==row.dataset.name){
      const r=await devPost({action:'rename',id,name:wanted});
      row.dataset.name=r.name;
      row.querySelector('.dname').childNodes[0].nodeValue=r.name+' ';
    }
    const cur=(row.dataset.tags||'').split(',').filter(Boolean);
    ${pub ? "await tagsMade();\n    " : ""}if(cur.slice().sort().join(',')!==picked.slice().sort().join(',')){
      const r=await devPost({action:'settags',id,tags:picked});
      TAGDATA.tags=r.tags;TAGDATA.nodes=r.nodes;
      row.dataset.tags=(r.nodes[id]||[]).join(',');
    }
    devRows().forEach(paintDevice);pnDevices();pnConn();mapPaint();
    say('devmsg','Saved ✓');
    setTimeout(devCloseEditor,700);
  }catch(err){say('devmsg',err.message,true)}
  btn.disabled=false;
});

function adopt(r){
  TAGDATA.tags=r.tags;TAGDATA.nodes=r.nodes;
  devRows().forEach(row=>{
    row.dataset.tags=(r.nodes[row.dataset.id]||[]).join(',');
    paintDevice(row);
  });
  paintTagList();
  if(devEditing)devPaintPicker(devEditing);
}

function paintTagList(){
  const list=el('taglist');if(!list)return;
  list.textContent='';
  if(!TAGDATA.tags.length){
    const p=document.createElement('span');p.className='ameta';p.append('No tags yet.');
    list.appendChild(p);return;
  }
  TAGDATA.tags.forEach((t,i)=>{
    const c=mkChip(t.name);
    const mv=(label,atEnd,off)=>{
      const b=document.createElement('button');
      b.type='button';b.className='chipmv';b.append(label);
      b.setAttribute('aria-label','Move '+t.name+(off<0?' earlier':' later'));
      if(atEnd)b.disabled=true;else b.addEventListener('click',()=>moveTag(i,off));
      return b;
    };
    c.appendChild(mv('◀',i===0,-1));
    c.appendChild(mv('▶',i===TAGDATA.tags.length-1,1));
    const x=document.createElement('button');
    x.type='button';x.className='chipx';x.append('×');x.setAttribute('aria-label','Delete tag '+t.name);
    // Deleting takes the tag off every device that carries it, so it asks.
    x.addEventListener('click',async()=>{
      const n=Object.values(TAGDATA.nodes||{}).filter((a)=>a.includes(t.name)).length;
      if(!confirm('Delete the tag '+t.name+'?'+(n?' It comes off '+n+' device'+(n===1?'':'s')+'.':'')))return;
      try{adopt(await devPost({action:'deletetag',tag:t.name}));say('tagmsg','')}
      catch(err){say('tagmsg',err.message,true)}
    });
    c.appendChild(x);
    list.appendChild(c);
  });
}

// Moves locally and repaints at once so the arrows feel like arrows, then
// persists. If the write is refused the previous order is put back, because a
// list that looks reordered but was not is worse than one that never moved.
async function moveTag(i,off){
  const j=i+off;
  if(j<0||j>=TAGDATA.tags.length)return;
  const before=TAGDATA.tags.slice();
  const next=TAGDATA.tags.slice();
  next.splice(j,0,next.splice(i,1)[0]);
  TAGDATA.tags=next;
  devRows().forEach(paintDevice);paintTagList();
  if(devEditing)devPaintPicker(devEditing);
  try{
    adopt(await devPost({action:'ordertags',order:next.map(t=>t.name)}));
    say('tagmsg','');
  }catch(err){
    TAGDATA.tags=before;
    devRows().forEach(paintDevice);paintTagList();
    if(devEditing)devPaintPicker(devEditing);
    say('tagmsg',err.message,true);
  }
}

let newColor='';
const pal=el('tagpalette');
if(pal){
  const sws=[...pal.querySelectorAll('.swatch')];
  if(sws.length){sws[0].classList.add('on');newColor=sws[0].dataset.c}
  sws.forEach(sw=>sw.addEventListener('click',()=>{
    sws.forEach(o=>o.classList.remove('on'));
    sw.classList.add('on');newColor=sw.dataset.c;
  }));
}
async function addTag(){
  const inp=el('tagname');
  const tag=inp.value.trim();
  if(!tag){say('tagmsg','Give it a name first.',true);return}
  try{
    adopt(await devPost({action:'savetag',tag,color:newColor}));
    inp.value='';say('tagmsg','');
  }catch(err){say('tagmsg',err.message,true)}
}
if(el('tagadd'))el('tagadd').addEventListener('click',addTag);
if(el('tagname'))el('tagname').addEventListener('keydown',(e)=>{
  if(e.key==='Enter'){e.preventDefault();addTag()}
});
const rl=el('reload');
if(rl)rl.addEventListener('click',()=>{const i=rl.querySelector('.mi');if(i)i.classList.add('spin');freshPage()});

// Pull to refresh. Mostly for the Home Screen app, which has no browser chrome
// and therefore no native gesture to fall back on — the button above covers the
// desktop. Arms only at the very top and only for a single finger, so it can
// never fight an ordinary scroll or a pinch.
const ptr=el('ptr');
if(ptr&&'ontouchstart' in window){
  const TRIGGER=72,MAX=110;
  let y0=0,armed=false,dist=0;
  const place=(d)=>{dist=d;ptr.style.transform='translateY('+(d-44)+'px)';
    ptr.style.opacity=Math.min(1,d/TRIGGER);ptr.classList.toggle('ready',d>=TRIGGER)};
  const reset=()=>{ptr.classList.add('snap');ptr.style.transform='';ptr.style.opacity='';
    ptr.classList.remove('ready');setTimeout(()=>ptr.classList.remove('snap'),260);
    armed=false;dist=0};
  addEventListener('touchstart',(e)=>{
    // Never under a sheet or the menu: a drag there belongs to them.
    armed=window.scrollY<=0&&e.touches.length===1&&!sheetOpen&&menu.hidden;
    if(armed){y0=e.touches[0].clientY;ptr.classList.remove('snap')}
  },{passive:true});
  addEventListener('touchmove',(e)=>{
    if(!armed)return;
    const dy=e.touches[0].clientY-y0;
    // Pulling up, or the page scrolled under us, means this was a scroll after
    // all — hand it back rather than swallowing it.
    if(dy<=0||window.scrollY>0){if(dist)reset();armed=false;return}
    e.preventDefault();
    // Halved, so it feels like pulling against something instead of dragging a
    // free object, and so a flick cannot trigger it by accident.
    place(Math.min(MAX,dy*0.5));
  },{passive:false});
  addEventListener('touchend',()=>{
    if(!armed)return;
    if(dist>=TRIGGER){ptr.classList.add('spin');freshPage()}else reset();
  },{passive:true});
}

const ORGF=new RegExp(${jsonIn(d.orgFiller || "$^")},'i');
${x.leakcheck ? x.leakcheck.LEAK_JS : LEAK_JS}${x.offprobes ? x.offprobes.OFF_JS : pub ? `const SNAME=${jsonIn(c.name)},RELAY=${jsonIn(d.relayOrigin || "")};\n${OFF_JS_PUB}` : OFF_STUB}
${MAP_JS_A}${x.relay ? x.relay.MAP_JS : RELAY_MAP_STUB}${MAP_JS_B}const AREA_AS=${jsObject(c.areaAs)};
${pub ? MAP_JS_STYLES : ""}${mapJs(MAP_JS_C, pub)}${pub ? `const MAPSRV=${jsonIn(d.mapServer || null)};\n${MAP_JS_ORBIT}` : ""}
devRows().forEach(paintDevice);pnDevices();pnConn();mapPaint();
// The tile's "via Larkspire" is kept only where it fits, measured in the font the
// title row is drawn in: once more when the web fonts are in.
if(document.fonts)document.fonts.ready.then(()=>{try{pnConn()}catch(_){}});

// The list keeps itself current, so an exit node switched on or a phone that
// drops off shows up without a reload. GET /devices is one headscale call and
// one KV read, rendered by the same deviceRow() as the page. Never the whole
// page: that probes all three checks against the box on every load.
// Only while this tab is on screen, at once on coming back to it, and never
// under an open editor or a rename in flight, which the swap would destroy.
// A failed poll keeps the last good list and says nothing: a lapsed key is
// already reported, and a blip is not news.
const devList=el('devlist');
let devPolling=false,devHtml='';
async function devPoll(){
  if(!devList||devPolling||devEditing||document.visibilityState!=='visible')return;
  devPolling=true;
  try{
    let r;
    try{r=await fetch('/devices',{cache:'no-store'})}
    catch(e){if(++netFails>=2)offShow(true);return}
    if(netFails>=2){netFails=0;offShow(false);reloadAtBreak();return}
    netFails=0;lastGood=Date.now();
    // 404: the session lapsed. 401: headscale refused the key, which has
    // expired or been revoked. Either way the reload lands on the sign-in
    // page, rather than a page that quietly stops updating.
    if(r.status===404||r.status===401){location.reload();return}
    if(!r.ok)return;
    const d=await r.json();
    // Checked again on arrival: the editor may have opened while this was out.
    if(!d.ok||devEditing)return;
    // A deploy since this page loaded: the new rows would land in styles that
    // predate them, half old and half new.
    // Reload instead, at the next break (reloadAtBreak), keeping the rows
    // already drawn meanwhile. At most once a minute, in case two versions
    // answer side by side while a deploy rolls out.
    if(d.build&&PAGEBUILD&&d.build!==PAGEBUILD){
      try{const k='pl.reloaded',t=+sessionStorage.getItem(k)||0;
        if(Date.now()-t>60000){sessionStorage.setItem(k,String(Date.now()));reloadAtBreak();return}}catch(_){}
    }
    // The editor lives inside whichever row last opened it; park it back
    // beside the list first, or replacing the rows takes it with them.
    if(devEd)devList.after(devEd);
    if(devHtml!==d.html){devList.innerHTML=d.html;devHtml=d.html;devFoldPaint()}
    TAGDATA.tags=d.tags;TAGDATA.nodes=d.nodes;
    el('devmeta').textContent=d.meta;
    if(d.via&&d.via!==DEVVIA){DEVVIA=d.via;const hv=el('devvia');if(hv)hv.textContent='on '+d.via}
    if(d.viaNet)DEVNET=d.viaNet;
    if(Array.isArray(d.viaNodes))VIAIDS=d.viaNodes;
    if(d.place)DEVPLACE=d.place;
    // headscale answered the Worker just now, with these rows (exitAstray, offNow).
    devAt=Date.now();
    devRows().forEach(paintDevice);pnDevices();pnConn();mapPaint();
    setTimeout(leakAuto,1500);setTimeout(quickTest,6000);
  }catch(_){}
  finally{devPolling=false}
}
// Names for the a9 alert's devices (NOTIFY_JS, below). The same list and
// order as Devices, or the box's last report if headscale was unreachable.
const A9NODES=${jsonIn(d.notify.nodeChoices || [])};

if(devList){
  setInterval(devPoll,15000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')devPoll()});
  addEventListener('online',()=>devPoll());
}
if(OFFLINE_AT)offShow(true);
else{setTimeout(leakAuto,5000);setTimeout(quickTest,12000)}

${d.notify.pub ? NOTIFY_JS_PUBLIC : NOTIFY_JS_A.replace("@A1OFF@", `${c.name.replace(/['\\<]/g, "")} down is off`)}${x.email ? x.email.NOTIFY_JS : ""}${NOTIFY_JS_B}${x.bark ? x.bark.NOTIFY_JS : ""}${x.webpush ? x.webpush.NOTIFY_JS : ""}
${x.install ? x.install.UPKEEP_JS : ""}

${x.webpush ? x.webpush.APP_JS : ""}${APP_JS}${pub ? UPKEEP_PUB_JS + PUB_PAGE_JS : ""}${d.tzUnset ? TZ_ONCE_JS : ""}${app ? IN_APP_JS + (pub ? IN_APP_PUB_JS : "") + (d.wxBridge ? WX_JS : "") : ""}
</script></body></html>`;
}

// The page's half of the bridge, in the app only:
// window.pingaling.send(type, data) out, the 'pingaling' event in. String.raw
// like MAP_JS: no backtick, no dollar-brace.
const IN_APP_JS = String.raw`
/* -------------------------------------------------------- inside the app */
// Settings and About are the app's own screens. What the page does that the
// app wants to know (a Check now's result, a pull that refreshes) is read off
// the page as it happens, so the rest of the script stays as it is.
const PL=window.pingaling||null,PLB=(PL&&PL.boot)||{};
function plSend(t,data){
  try{return PL?Promise.resolve(PL.send(t,data===undefined?null:data)).catch(()=>null):Promise.resolve(null)}catch(_){return Promise.resolve(null)}
}
document.querySelectorAll('[data-native]').forEach((b)=>b.addEventListener('click',()=>{plSend('open',{screen:b.dataset.native})}));
function plPower(p){
  if(p&&p.reduced)document.body.dataset.lowpower='1';else delete document.body.dataset.lowpower;
}
// This iPhone without Alerts: one "This iPhone · Alerts" line
// with its lock at the top of the Notifications sheet, and a tap on it asks
// the app for the unlock. Public only (CHANS has the app); the rows keep
// naming This iPhone or This iPad.
let plAlertsState='unlocked',plLabel='Your devices';
function plAlerts(st){
  plAlertsState=st==='locked'||st==='pending'?st:'unlocked';
  document.body.dataset.alerts=plAlertsState;
  const c=typeof CHANS!=='undefined'?CHANS.find((x)=>x[0]==='app'):null;
  if(c)c[1]=plLabel;
  document.querySelectorAll('#alertlist>li').forEach((li)=>{try{render(li)}catch(_){}});
  const l=el('alertlist');let k=el('pllock');
  if(c&&l&&plAlertsState!=='unlocked'){
    if(!k){k=document.createElement('button');k.type='button';k.id='pllock';k.className='pllock';
      k.addEventListener('click',()=>plSend('open',{screen:'unlock',source:'h8'}));l.before(k)}
    k.textContent=plLabel+' · pingaling Pro';
    const p=document.createElement('span');p.className='lockpill';p.textContent='🔒';k.appendChild(p);
  }else if(k)k.remove();
  try{pnAlerts()}catch(_){}
}
// A Send test is a real alert, so without Alerts it asks for the unlock too,
// before the page's own handler (NOTIFY_JS_B) would send it and fail.
document.addEventListener('click',(e)=>{
  if(plAlertsState==='unlocked')return;
  const b=e.target.closest('#alertlist .test');
  if(!b||typeof CHANS==='undefined'||!CHANS.some((x)=>x[0]==='app'))return;
  e.preventDefault();e.stopImmediatePropagation();
  plSend('open',{screen:'unlock',source:'h8'});
},true);
function plSelf(s){
  SELF_ADDRS=s&&Array.isArray(s.addrs)?s.addrs:[];
  devRows().forEach(paintDevice);pnDevices();pnConn();mapPaint();
}
function plSheet(o){
  if(!o||!/^[a-z]+$/.test(o.id||'')||!el('sheet-'+o.id))return;
  openSheet(o.id);
  const row=o.id==='devices'&&o.dev?devRows().find((r)=>r.dataset.id===String(o.dev)):
    o.id==='upkeep'&&o.pkg?[...document.querySelectorAll('#vers>li')].find((r)=>r.dataset.pkg===String(o.pkg)):null;
  if(row&&o.id==='devices')devShow(row);
  if(row)setTimeout(()=>row.scrollIntoView({block:'center',behavior:'smooth'}),360);
}
// Upkeep's watcher row: its version, and what the app knows of updates.
function plWatcher(w){
  const li=el('wrow');if(!li||!w)return;
  const self=w.state==='self'||li.dataset.install==='self';
  const v=w.version||el('wver').textContent.split(' ')[0];
  el('wver').textContent=v+(self?'':w.state==='updating'?' · updating…':w.state==='failed'?' · update failed':w.latest&&w.latest!==v?' · '+w.latest+' ready':' · up to date');
  const what=el('wwhat');
  what.textContent=self?'You deploy this watcher yourself.':li.dataset.host==='docker'?'Runs on your own computer. The app updates it when a fix ships.':li.dataset.host==='fly'?'Runs in your Fly.io account. The app updates it when a fix ships.':'Runs in your Cloudflare account. The app updates it when a fix ships.';
  what.hidden=false;
}
// "While you were away": the app's one line, put away with its ×.
let plAwayUntil=0;
function plAway(a){
  const box=el('away');if(!box||!a||!a.line)return;
  el('awayline').textContent=String(a.line);plAwayUntil=a.until||Date.now();box.hidden=false;
}
{const x=el('awayx');if(x)x.addEventListener('click',()=>{el('away').hidden=true;plSend('away.dismiss',{until:plAwayUntil})})}
{
  const m=el('checkmsg'),p=el('ptr');
  if(window.MutationObserver){
    let on=false,armed=false;
    if(m)new MutationObserver(()=>{
      const now=m.classList.contains('on');
      if(now&&!on){
        const t=m.dataset.tone==='ok'?'ok':m.dataset.tone==='core'?'bad':'warn';
        plSend('haptic',{kind:t==='ok'?'success':'warning'});
        plSend('check.done',{tone:t,msg:m.textContent,at:Date.now()});
      }
      on=now;
    }).observe(m,{attributes:true,attributeFilter:['class']});
    if(p)new MutationObserver(()=>{const r=p.classList.contains('ready');if(r&&!armed)plSend('haptic',{kind:'light'});armed=r}).observe(p,{attributes:true,attributeFilter:['class']});
  }
}
try{if(navigator.clipboard)Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:(t)=>plSend('copy',{text:String(t)})})}catch(_){}
{
  const at=OFFLINE_AT||Number(PLB.offline)||0,mk=document.querySelector('header .mark');
  if(at&&mk){const s=document.createElement('span');s.className='saved';s.textContent='Saved '+new Date(at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});mk.after(s)}
}
addEventListener('pingaling',(e)=>{
  const m=e.detail||{},d=m.data||{};
  try{
    if(m.type==='self')plSelf(d);
    else if(m.type==='net'){if(d.changed){quickTried={key:'',at:0};setTimeout(quickTest,1500)}}
    else if(m.type==='sheet.open')plSheet(d);
    else if(m.type==='check.run')checkNow();
    else if(m.type==='refresh')devPoll();
    else if(m.type==='alerts')plAlerts(d.state);
    else if(m.type==='notify'){if(d.label){plLabel=String(d.label);plAlerts(plAlertsState)}}
    else if(m.type==='power')plPower(d);
    else if(m.type==='watcher')plWatcher(d);
    else if(m.type==='away')plAway(d);
  }catch(_){}
});
plPower(PLB.power);
if(PLB.notify&&PLB.notify.label)plLabel=String(PLB.notify.label);
plAlerts(PLB.alerts||'unlocked');
if(PLB.watcher)plWatcher(PLB.watcher);
plSend('ready',{build:PAGEBUILD});
`;

// Weather from the app, on a watcher that fetches none:
// when Devices or a map card opens the page asks for its devices' places and
// the server's (a tenth of a degree each, at most 20), the readings arrive in
// the phone's units, and the chips paint here exactly as the server painted
// them (wxChip above). Apple's mark and its Legal link go wherever weather
// shows (1.0.7, App Review 5.2.5): under Devices, and on every map card with
// a reading. An answer with no attribution to show (no Legal link, or
// neither the mark nor a name) shows no weather at all, and keeps none.
const WX_JS = String.raw`
/* ---------------------------------------------- weather, from the app */
const WX={};let wxAttr=null,wxAsked=0,wxBusy=false;
function wxWordP(w){
  const W={0:'clear',1:'mostly clear',2:'partly cloudy',3:'cloudy',45:'fog',48:'fog',51:'drizzle',53:'drizzle',55:'drizzle',56:'freezing drizzle',57:'freezing drizzle',
    61:'light rain',63:'rain',65:'heavy rain',66:'freezing rain',67:'freezing rain',71:'light snow',73:'snow',75:'heavy snow',77:'snow',80:'showers',81:'showers',82:'heavy showers',
    85:'snow showers',86:'heavy snow showers',95:'thunderstorms',96:'storms with hail',99:'storms with hail'};
  return !w.n&&w.c===0?'sunny':!w.n&&w.c===1?'mostly sunny':W[w.c]||'';
}
function wxEmojiP(w){
  const c=w.c;
  if(c===0||c===1)return w.n?'🌙':c===0?'☀️':'🌤️';
  if(c===2)return w.n?'☁️':'⛅';
  if(c===3)return '☁️';
  if(c===45||c===48)return '🌫️';
  if(c>=51&&c<=55)return '🌦️';
  if((c>=56&&c<=67)||(c>=80&&c<=82))return '🌧️';
  if((c>=71&&c<=77)||c===85||c===86)return '🌨️';
  if(c>=95)return '⛈️';
  return '🌡️';
}
function wxFullP(w){
  const nb=(t)=>t.replace(/ /g,' ');
  return nb(w.t+'° '+wxWordP(w))+(w.f!=null&&Math.abs(w.f-w.t)>=3?' · '+nb('feels '+w.f+'°'):'')+
    (w.hi!=null&&w.lo!=null?' · '+nb('H '+w.hi+'° L '+w.lo+'°'):'')+(w.w!=null&&w.w>=5?' · '+nb('wind '+w.w+' '+(w.wu||'mph')):'');
}
function wxChipP(w){
  const e=(s)=>String(s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const sev=[56,57,65,66,67,75,82,86,95,96,99].indexOf(w.c)>=0;
  return '<span class="dwx'+(sev?' sev':'')+'" data-wx="'+e(wxFullP(w))+'" title="'+e(wxWordP(w))+'"><i aria-hidden="true">'+wxEmojiP(w)+'</i>'+e(w.t)+'°</span>';
}
function wxCredit(a){
  const e=(s)=>String(s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  if(!a||!(a.mark||a.name)||!/^https:\/\//.test(a.legal||''))return '';
  const mark=/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(a.mark||'')?'<img src="'+e(a.mark)+'" alt="'+e(a.name||'Weather')+'">':'<span>'+e(a.name||'Weather')+'</span>';
  return mark+(/^https:\/\//.test(a.legal||'')?'<button type="button" data-legal="'+e(a.legal)+'">Legal</button>':'');
}
function wxPlaceOf(r){
  const a=parseFloat(r.dataset.lat),o=parseFloat(r.dataset.lon);
  return Number.isFinite(a)&&Number.isFinite(o)?(Math.round(a*10)/10).toFixed(1)+','+(Math.round(o*10)/10).toFixed(1):'';
}
// The server's own place, from MAPSRV, for its card (srvCard).
function wxSrvPlace(){
  const m=typeof MAPSRV!=='undefined'?MAPSRV:null;
  return m&&Number.isFinite(m.lat)&&Number.isFinite(m.lon)?wxPlaceOf({dataset:{lat:String(m.lat),lon:String(m.lon)}}):'';
}
// The reading at a place, only while there is a credit to show with it.
function wxAt(p){return p&&wxCredit(wxAttr)?WX[p]||null:null}
// The credit at the foot of a map card that shows weather.
function mapWxFoot(){const h=wxCredit(wxAttr);return h?'<p class="mccredit">'+h+'</p>':''}
function wxPaint(){
  devRows().forEach((r)=>{
    const w=wxAt(wxPlaceOf(r)),n=r.querySelector('.dname');if(!n)return;
    const had=n.querySelector('.dwx');
    if(!w||!Number.isFinite(w.t)){if(had)had.remove();return}
    const t=document.createElement('template');t.innerHTML=wxChipP(w);const chip=t.content.firstChild;
    if(had){had.replaceWith(chip);return}
    const f=n.firstChild;
    if(f&&f.nextSibling)n.insertBefore(chip,f.nextSibling);else n.appendChild(chip);
    n.insertBefore(document.createTextNode(' '),chip.nextSibling);
  });
  const cr=el('wxcredit');
  if(cr){const h=wxCredit(wxAttr);if(cr.dataset.h!==h){cr.innerHTML=h;cr.dataset.h=h}cr.hidden=!h}
}
async function wxAsk(){
  if(!PL||wxBusy)return;
  const places=[...new Set(devRows().map(wxPlaceOf).concat(wxSrvPlace()).filter(Boolean))].slice(0,20);
  if(!places.length)return;
  if(Date.now()-wxAsked<30*60*1000&&places.every((p)=>WX[p])){wxPaint();return}
  wxBusy=true;
  try{
    const r=await plSend('weather.get',{places});
    if(r&&r.readings&&typeof r.readings==='object'){
      // No credit to show with them: no weather, and none kept.
      if(!wxCredit(r.attribution)){for(const p in WX)delete WX[p];wxAttr=null}
      else{for(const p of places)if(r.readings[p])WX[p]=r.readings[p];wxAttr=r.attribution;wxAsked=Date.now()}
    }
  }finally{wxBusy=false}
  wxPaint();
  // The server's card, if it's open, with the reading it was waiting for.
  if(typeof srvRedraw==='function')srvRedraw();
}
{
  const sh=el('sheet-devices'),mc=el('mapcall'),dl=el('devlist');
  if(window.MutationObserver){
    for(const n of [sh,mc])if(n)new MutationObserver(()=>{if(!n.hidden)wxAsk()}).observe(n,{attributes:true,attributeFilter:['hidden']});
    if(dl)new MutationObserver(()=>{if(Object.keys(WX).length)wxPaint()}).observe(dl,{childList:true});
  }
  // Legal, wherever the credit is: under Devices or on a map card.
  document.addEventListener('click',(e)=>{const b=e.target.closest('[data-legal]');if(b)plSend('open',{screen:'url',url:b.dataset.legal})});
}
`;

// The public cockpit's own part of the bridge: the ⋯ menu's admin link
// (adminName, Headplane at /admin when setup found one) in a Safari sheet,
// not the web view, and Upkeep's Replace it on the API
// key's row, the app's key screen. Both through the app's open.
const IN_APP_PUB_JS = String.raw`
// The menu closes by itself on any item (menuShow's click handler).
document.querySelectorAll('a[data-safari]').forEach((a)=>a.addEventListener('click',(e)=>{e.preventDefault();plSend('open',{screen:'url',url:a.href})}));
document.addEventListener('click',(e)=>{const b=e.target.closest('[data-problem]');if(b)plSend('open',{screen:'problem',problem:b.dataset.problem})});
// The server card's Settings (srvCard): where its city is picked.
function srvSettings(){plSend('open',{screen:'settings'})}
`;

// Upkeep's watcher row. Outside the app, the version alone;
// in the app, what the app knows of updates (boot.watcher, the watcher
// message) and where it runs (IN_APP_JS fills them).
// The server helper (1.0.11): its version, and where it runs or
// since when it has been silent.
function helperRow(h) {
  return `<li data-pkg="helper"><span class="vn">pingaling helper</span>
<span class="vv${h.silent ? " warn" : ""}">${h.update ? `${esc(h.version)} → <em>${esc(h.latest)}</em>` : esc(h.version)}</span>
${h.update ? `<span class="badge new">update</span>` : ""}
<span class="vwhat">${esc(h.what)}</span></li>`;
}

// The server's vitals atop the Uptime sheet, from its helper (vitals.js
// vitalTiles; helper 1.1.0): the personal Mothership's four tiles under the
// server's name, and since when it has been silent.
function vitalsHtml(v, c) {
  const tile = (t) => `<span class="mst${t.warn ? " warn" : ""}"><small>${esc(t.label)}</small><b>${esc(t.value)}</b></span>`;
  return `<div class="mship">
<p class="mshead"><span>${esc(c.name)}</span>${v.note ? `<b class="soon">${esc(v.note)}</b>` : ""}</p>
<div class="mstats">
${v.tiles.map(tile).join("\n")}
</div></div>`;
}

// One of the server's own Upkeep rows (vitals.js serverRows): a disk filling
// up, services down, a reboot waiting, OS updates waiting.
function serverRowHtml(r) {
  return { id: r.id, tier: r.tier, html: `<li data-row="${esc(r.id)}"><span class="vn">${esc(r.name)}</span>
<span class="vv${r.warn ? " warn" : ""}">${esc(r.value)}</span>
${r.badge ? `<span class="badge ${r.warn ? "warn" : "new"}">${esc(r.badge)}</span>` : ""}
<span class="vwhat">${esc(r.what)}</span></li>` };
}

function watcherRow(w) {
  return `<li data-pkg="watcher" id="wrow" data-host="${esc(w.host)}" data-install="${esc(w.install)}"><span class="vn">pingaling watcher</span>
<span class="vv" id="wver">${esc(w.version)}</span>
<span class="vwhat" id="wwhat" hidden></span></li>`;
}

// "While you were away": drawn from the app's away message,
// never outside the app.
const AWAY_HTML = `<div class="away" id="away" role="note" hidden><h2 class="awl">While you were away<button class="awx" type="button" id="awayx" aria-label="Dismiss"><svg viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button></h2><p id="awayline"></p></div>
`;

// THIS DEVICE in the app: the row whose tailnet addresses are this device's
// own (the app's self.addrs), else the saved pick.
const THISDEV_APP = `let SELF_ADDRS=((window.pingaling&&window.pingaling.boot&&window.pingaling.boot.self)||{}).addrs||[];
const thisDev=()=>{
  const m=SELF_ADDRS.length?[...document.querySelectorAll('#devlist .dev')].find((r)=>(r.dataset.ips||'').split(',').some((a)=>a&&SELF_ADDRS.indexOf(a)>=0)):null;
  if(m)return m.dataset.id;
  try{return localStorage.getItem(THISKEY)||''}catch(e){return ''}
};`;

// A public watcher still on UTC asks the page's zone once, with
// the page's own cookie; the phone's prefs win once it says.
const TZ_ONCE_JS = `
try{const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
  if(tz)fetch('/api/v1/prefs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tz})}).catch(()=>{})}catch(_){}
`;

export { miniCheck, ago, dur, wxChip };

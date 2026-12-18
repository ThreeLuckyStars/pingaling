// SPDX-License-Identifier: AGPL-3.0-only
// Additional terms (AGPL-3.0 section 7(b)): see NOTICE.
// pingaling ⚡ by ThreeLuckyStars.com
// What sites see, the leak test: the cockpit's own, in both editions
// and in the app. The personal edition's own leakcheck extra takes its
// place with its own words; this is that test made general for any tailnet
// (ipleak.net, free for everyone, with its credit). Two changes:
// - DNS is judged only while this device goes out through an exit node, and
//   a resolver on the exit's provider or a public resolver's (DNS_ASN) is no
//   leak. The extra's rule (anything off Cloudflare) fits only a tailnet that
//   hands out 1.1.1.1.
// - WebRTC asks only Cloudflare's STUN, on the two ports netProbe uses.

// The hosts its test asks, for the page's policy (pagePolicy in index.js):
// ipleak.net, and under *.ipleak.net its ipv4. and ipv6. halves and the DNS
// test's made-up names.
export const LEAK_HOSTS = ["https://ipleak.net", "https://*.ipleak.net"];

// String.raw like MAP_JS: no backtick and no dollar-brace in it.
export const LEAK_JS = String.raw`/* ------------------------------------------------------------ what sites see */
// What any website can learn about where this device is, found the way
// ipleak.net finds it, and whether any of it gets round the exit node:
// - IPv4 and IPv6: the addresses sites see, each with its provider and city.
//   ipv4. and ipv6.ipleak.net each answer over their own family only, so a
//   device whose IPv6 skips the exit node shows a second provider.
// - DNS: who looks names up for this device. Ten made-up names under
//   ipleak.net, each looked up once, and ipleak's name servers note which
//   resolvers asked. Judged only through an exit node: a resolver that is
//   neither on the provider sites see nor a public one (DNS_ASN) means lookups
//   are going round it: Tailscale's DNS is off on the device, or something
//   else, a browser's own secure DNS, is answering. With no exit node there is
//   nothing to go round, so the row lists them and says no more.
// - WebRTC: the public address Cloudflare's STUN server reports back, which
//   any page can ask for without a prompt.
// - The clock's time zone against the address's, which sites use to spot a
//   VPN. Shown only when they differ, and never called a leak.
// Judged by provider (AS number), never by town: geo-IP puts one carrier's
// IPv4 and IPv6, or two cellular NAT addresses, in different towns. ipleak.net
// (run by AirVPN, no key) answers CORS, so the page asks it directly, and the
// sheet says so. Nothing goes through the watcher and nothing is kept but this
// browser's last results, per network (netKey, keptSave), like the quick
// grade. Asked first (1.0.7, App Review guideline 5.1.2(i)): nothing reaches ipleak.net
// until the person taps Run leak test, under one line saying who sees what.
// Then it runs when the sheet opens, and in the background once an hour per
// network so the tile can turn amber; the sheet's Leak test switch, shown
// once it's OK'd, takes the OK back.
const LKEY='pl.leak',LTTL=60*60*1000,LCREDIT='Leak test by ipleak.net (AirVPN)';
// The OK is this device's own (sp.leakok). Where storage refuses it (a private
// window), the tap still counts until the page goes away. Results from before
// the OK existed (1.0.6 ran on its own) go, unseen.
const LOK='pl.leakok';let lkOkNow=null,lkGen=0;
function lkOk(){
  if(lkOkNow!=null)return lkOkNow;
  try{return localStorage.getItem(LOK)==='1'}catch(_){return false}
}
function lkAllow(on){
  lkOkNow=on;lkGen++;
  try{if(on)localStorage.setItem(LOK,'1');else{localStorage.removeItem(LOK);localStorage.removeItem(LKEY)}}catch(_){}
}
if(!lkOk())try{localStorage.removeItem(LKEY)}catch(_){}
// Whose address ipleak.net sees, in the app's word for this device
// (boot.platform). Never "this iPhone's": Apple's names take no possessive.
function lkWho(){
  const b=window.pingaling&&window.pingaling.boot;
  return b?(b.platform==='iPad'?'this iPad':'this iPhone'):'this device';
}
// Hosting networks, whose addresses streaming services and some banks list as
// VPNs (2026-10-10). By hand, each checked against its registry's whois that
// day: Vultr (The Constant Company) 20473, DigitalOcean 14061, Linode (Akamai
// Connected Cloud) 63949, AWS 16509 and 14618, Google Cloud 396982, Microsoft
// Azure 8075, Hetzner 24940, OVH 16276. Not Cloudflare, Akamai's CDN or
// Fastly: iCloud Private Relay goes out through those.
const DC_ASN=new Set([20473,14061,63949,16509,14618,396982,8075,24940,16276]);
// Public resolvers, which answer anyone from near wherever they ask, so a
// lookup through one tells a site nothing about where this device is. Few on
// purpose, each checked against its registry 2026-10-24: Cloudflare 13335,
// Google 15169, Quad9 19281 (and Packet Clearing House 42, whose network
// some Quad9 nodes answer from), Cisco OpenDNS 36692, NextDNS 34939, AdGuard
// 212772 (its only one; 198949 is Radware's).
const DNS_ASN=new Set([13335,15169,19281,42,36692,34939,212772]);
// shortOrg in index.js, the same rule (ORGF is its ORG_FILLER).
function orgShort(raw){
  let s=String(raw||'').split(' - ').pop().replace(/^.*\bDBA\s+/i,'').split(',')[0].trim();
  for(let prev='';s!==prev&&/\s/.test(s);){prev=s;s=s.replace(ORGF,'').trim()}
  return s.slice(0,24);
}
const lkWhere=(j)=>j&&j.ip?{ip:String(j.ip),org:orgShort(j.isp_name)||'Unknown provider',asn:Number(j.as_number)||null,
  place:[j.city_name,j.country_code==='US'?j.region_code:j.country_code].filter(Boolean).join(', '),tz:String(j.time_zone||''),
  cc:String(j.country_code||'')}:null;
const lkLabel=(w)=>w.org+(w.place?' · '+w.place:'');
function lkRead(){return lkOk()?keptRead(LKEY,(q)=>q.v===1):null}
// The first four groups of an IPv6 address: one device's addresses share
// them, so WebRTC handing back a different one of its own is no leak.
function v6net(ip){
  if(String(ip).indexOf(':')<0)return '';
  const [a,b]=String(ip).split('::'),h=a?a.split(':'):[],t=b==null?null:b?b.split(':'):[];
  const all=t?h.concat(Array(Math.max(0,8-h.length-t.length)).fill('0'),t):h;
  return all.slice(0,4).map((x)=>parseInt(x,16)).join(':');
}
// The exit node this device goes out through, as the tile names it (pnExit):
// its name, 'the exit node' when the page cannot tell which, '' for none.
function lkExit(){
  const e=typeof pnExit==='function'?pnExit():'';
  return e.indexOf('Exit node · ')===0?e.slice(12):e==='Through an exit node'?'the exit node':'';
}
// [kind, sentence] for each way this device shows more than the network it
// goes out through. Off the tailnet nothing goes through the server, so
// there is nothing to leak round and nothing is flagged. The chosen exit
// node is weighed on every call, a result or not, so its three minutes
// (exitAstray) count from the polls themselves.
function leakIssues(q){
  const out=[],main=q&&(q.v4||q.v6),ex=exitAstray(q,nodesNow());
  if(!main||(typeof pnExit==='function'&&pnExit()==='Off the tailnet'))return out;
  if(q.v4&&q.v6&&q.v4.asn&&q.v6.asn&&q.v4.asn!==q.v6.asn)
    out.push(['IPv6','IPv6 goes out through '+q.v6.org+', not '+q.v4.org+'.']);
  const xn=lkExit(),d=xn?(q.dns||[]).filter((x)=>x.asn&&x.asn!==main.asn&&!DNS_ASN.has(x.asn)):[];
  if(d.length)out.push(['DNS','Lookups go to '+d[0].org+', not through '+xn+'.']);
  const r=(q.rtc||[]).filter((x)=>x.asn&&x.asn!==main.asn);
  if(r.length)out.push(['WebRTC','WebRTC shows any site your '+r[0].org+' address.']);
  if(ex)out.push(['Exit',ex]);
  const px=lkProxy(q);if(px)out.push(['Proxy',px]);
  return out;
}
// What reached the watcher with this page's request (GET /api/v1/seen): a proxy's traces, in one
// sentence, or none. As the app words it.
function lkProxy(q){
  const p=q&&q.seen&&q.seen.proxy;if(!p)return '';
  if(p.forwardedFor&&p.forwardedFor.length)return 'A proxy on the way adds your address ('+p.forwardedFor[0]+') to every request.';
  if(p.via||p.forwarded)return 'Something between this device and the internet reads its traffic ('+(p.via?'Via: '+p.via:'Forwarded: '+p.forwarded)+').';
  if(p.headers&&p.headers.length)return 'Your network adds '+p.headers.map((h)=>h.toUpperCase()).join(', ')+' to every request.';
  return '';
}
// A region code's English name ("DE" -> "Germany").
function lkRegion(c){try{return new Intl.DisplayNames(['en'],{type:'region'}).of(c.toUpperCase())||c}catch(_){return c}}
// The exit node THIS DEVICE has chosen (data-x), when this page does not go
// out through it: with all of it going out through the hotel,
// the tile would name the exit node and What sites see say "No leaks", since
// it all agrees. viaMatch puts the choice first, so this asks the addresses
// alone: not the exit node's (a device behind its router shares its
// address), but this device's own, or another's that is no exit node and not
// on the exit node's provider. With no address matched, ipleak's IPv4 and
// Cloudflare both on the device's own provider and not the exit node's. Only
// on data the watcher has just sent: never in the offline copy, never with the
// device unmarked or off, and a report over an hour old has no data-x.
// Said once it has held three minutes of polls (devAt): a switched exit node
// reaches this page up to a minute behind the server and another behind KV,
// while the address moves at once. Polls this page saw, not the clock: a
// gap of more than two missed polls (put away, an editor open) starts the
// three minutes again, or coming back would say it on the first poll.
let exitOdd=null,devAt=PAGE_AT;
function exitAstray(q,ns){
  const me=ns.find((n)=>n.me),x=me&&me.on&&me.xid&&!OFFLINE_AT&&netFails<2?ns.find((n)=>n.id===me.xid&&n.exit&&n.on):null;
  let via='';
  if(x&&DEVVIA&&VIAIDS.indexOf(x.id)<0){
    const other=ns.some((n)=>!n.me&&!n.exit&&VIAIDS.indexOf(n.id)>=0);
    if(VIAIDS.indexOf(me.id)>=0||(other&&x.asn&&DEVNET.asn!=null&&String(DEVNET.asn)!==x.asn))via=DEVVIA;
    else if(!VIAIDS.length&&q&&q.v4&&me.asn&&x.asn&&me.asn!==x.asn&&String(q.v4.asn)===me.asn&&String(DEVNET.asn)===me.asn)via=DEVVIA;
  }
  if(!via){exitOdd=null;return ''}
  if(!exitOdd||exitOdd.id!==x.id||devAt-exitOdd.seen>45*1000)exitOdd={id:x.id,at:devAt};
  exitOdd.seen=devAt;
  return devAt-exitOdd.at>=3*60*1000?x.name+' is chosen, but this page goes out through '+via+'.':'';
}
// The public addresses Cloudflare's STUN server sees, as any page can ask for
// them, on its documented port alone (3478). null when this browser has no
// WebRTC or nothing came back; seen.any says whether any candidate came at all.
async function lkRtc(seen){
  if(typeof RTCPeerConnection!=='function')return null;
  let pc=null;const ips=new Set();
  try{
    pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]});
    await new Promise((res)=>{
      const t=setTimeout(res,5000);
      pc.onicecandidate=(e)=>{
        if(!e.candidate){clearTimeout(t);res();return}
        if(seen)seen.any=true;
        const p=String(e.candidate.candidate||'').split(' ');
        if(p[7]==='srflx'&&p[4])ips.add(p[4]);
      };
      pc.createDataChannel('lk');
      pc.createOffer().then((o)=>pc.setLocalDescription(o)).catch(()=>{clearTimeout(t);res()});
    });
  }catch(_){return null}
  finally{if(pc)try{pc.close()}catch(_){}}
  return ips.size?[...ips]:null;
}
function lkPaint(q,busy){
  const box=el('leak'),sum=el('lksum');if(!box||!sum)return;
  const v=el('lkv'),say=el('lksay'),rows=el('lkrows'),ft=el('lkfoot'),ask=el('lkask'),sw=el('lksw');
  // The Leak test switch shows, on, once it's OK'd.
  if(sw){sw.hidden=!lkOk();el('lkon').checked=lkOk()}
  // Before the OK: the button and its line, nothing of the test.
  if(ask){
    ask.hidden=lkOk();
    if(!ask.hidden){
      el('lkline').textContent='Asks ipleak.net (run by AirVPN), which sees the address, DNS servers and WebRTC addresses '+lkWho()+' uses.';
      sum.hidden=true;box.hidden=true;sum.setAttribute('aria-expanded','false');rows.innerHTML='';say.textContent='';
      return;
    }
  }
  box.classList.toggle('busy',!!busy);
  sum.hidden=!q&&!busy;
  if(!q){
    rows.innerHTML='';v.className='lkv';v.textContent=busy?'Checking…':'';say.textContent='';ft.textContent=LCREDIT;
    if(!busy){sum.hidden=false;v.textContent='Not checked';ft.textContent='ipleak.net did not answer.'}
    return;
  }
  const iss=leakIssues(q),bad=new Set(iss.map((x)=>x[0])),main=q.v4||q.v6;
  // An IPv6 address breaks at its colons, not mid-group.
  const row=(k,val,sub,cls)=>'<div class="lkr'+(cls?' '+cls:'')+'"><dt>'+k+'</dt><dd><b>'+pnEsc(val).replace(/:/g,':<wbr>')+'</b>'+
    (sub?'<span>'+pnEsc(sub).replace(/:/g,':<wbr>')+'</span>':'')+'</dd></div>';
  // IPv4 and IPv6 each under its own label. A hosting
  // network's address says so under it (DC_ASN), never on the tile.
  const listed=!!(q.seen&&q.seen.listed);
  const dc=!listed&&q.v4&&DC_ASN.has(q.v4.asn)?'\nA datacenter address: Netflix and some banks may treat it as a VPN.':'';
  let h=row('IPv4',q.v4?q.v4.ip:'none',q.v4?lkLabel(q.v4)+dc:'',q.v4?'':'dim')+
    row('IPv6',q.v6?q.v6.ip:'none',q.v6?lkLabel(q.v6):'',bad.has('IPv6')?'bad':q.v6?'':'dim');
  // DNS by provider and town, then every server's address.
  const g=[];(q.dns||[]).forEach((x)=>{const k=lkLabel(x);if(g.indexOf(k)<0)g.push(k)});
  const n=(q.dns||[]).length;
  h+=row('DNS',g.join('\n')||'none seen',(q.dns||[]).map((x)=>x.ip).join('\n'),bad.has('DNS')?'bad':n?'':'dim');
  // q.rtc holds only the addresses that are not already the ones above.
  const odd=q.rtc||[];
  h+=row('WebRTC',q.rtc==null?'not available':odd.length?odd.map((x)=>x.ip).join('\n'):'same address',
    odd.length?odd.map(lkLabel).join('\n'):'',bad.has('WebRTC')?'bad':q.rtc==null?'dim':'');
  // Sites compare the clock with the address to spot a VPN.
  let tz='';try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(_){}
  const zn=(z)=>z.split('/').pop().replace(/_/g,' ')+' time';
  if(tz&&main&&main.tz&&main.tz!==tz)h+=row('Clock',zn(tz),'the address says '+zn(main.tz));
  // The watcher's findings and the region, as the app shows them: only when they apply.
  const px=lkProxy(q),pp=q.seen&&q.seen.proxy;
  if(px)h+=row('Proxy',(pp.forwardedFor&&pp.forwardedFor[0])||pp.via||pp.forwarded||pp.headers.map((x)=>x.toUpperCase()).join(', '),px,'bad');
  if(listed)h+=row('VPN','On public VPN lists',(main?main.ip+' is':'This address is')+' listed as a VPN network. Streaming services and banks that check these lists may block it or ask more.','bad');
  const reg=((navigator.language||'').split('-')[1]||'').toUpperCase();
  if(reg.length===2&&main&&main.cc&&main.cc.toUpperCase()!==reg)
    h+=row('Region','This browser: '+lkRegion(reg),'Sites see an address in '+lkRegion(main.cc)+'. Streaming services notice when the two differ.');
  rows.innerHTML=h;
  // Off the tailnet nothing is judged (leakIssues), so no verdict either:
  // the tile's dash, not a green No leaks it never checked.
  const off=typeof pnExit==='function'&&pnExit()==='Off the tailnet';
  v.className='lkv'+(off?'':iss.length?' warn':' ok');
  v.textContent=busy?'Checking…':off?'—':iss.length?(iss.length===1?iss[0][0]+' leak':iss.length+' leaks'):'No leaks';
  say.textContent=iss.map((x)=>x[1]).join(' ');
  ft.textContent=LCREDIT+' · '+new Date(q.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
}
{const sum=el('lksum');if(sum)sum.addEventListener('click',()=>{
  const open=sum.getAttribute('aria-expanded')!=='true';
  sum.setAttribute('aria-expanded',String(open));el('leak').hidden=!open;
})}
// The tap that is the OK, and the first run.
{const go=el('lkgo');if(go)go.addEventListener('click',()=>{lkAllow(true);leakCheck();pnConn()})}
// The switch off: the OK and the kept results go, nothing more is asked,
// and the button asks again.
{const on=el('lkon');if(on)on.addEventListener('change',()=>{if(on.checked)return;lkAllow(false);leakRun=null;lkPaint(null,false);pnConn()})}
let leakRun=null,lkTried={key:'',at:0};
function leakCheck(){
  if(!lkOk()){lkPaint(null,false);return Promise.resolve(null)}
  if(leakRun)return leakRun;
  const key=netKey(),gen=lkGen;
  if(OFFLINE_AT||netFails){lkPaint(lkRead(),false);return Promise.resolve(null)}
  lkPaint(lkRead(),true);
  leakRun=(async()=>{
    // Once it's turned off, nothing more is asked.
    const get=(u)=>gen!==lkGen?Promise.resolve(null):fetch(u,{cache:'no-store',signal:AbortSignal.timeout?AbortSignal.timeout(8000):undefined})
      .then((r)=>r.ok?r.json():null).catch(()=>null);
    const rtcP=lkRtc();
    const abc='abcdefghijklmnopqrstuvwxyz0123456789';
    const sid=Array.from(crypto.getRandomValues(new Uint8Array(40)),(b)=>abc[b%36]).join('');
    const hits={};
    const dnsRound=(from)=>Promise.all([0,1,2,3,4].map((i)=>get('https://'+sid+'-'+(from+i)+'.ipleak.net/dnsdetection/')
      .then((g)=>{if(g&&g.ip)for(const ip in g.ip)hits[ip]=Math.max(hits[ip]||0,Number(g.ip[ip])||1)})));
    const [j4,j6]=await Promise.all([get('https://ipv4.ipleak.net/json/'),get('https://ipv6.ipleak.net/json/'),dnsRound(1)]);
    await dnsRound(6);
    const v4=lkWhere(j4),v6=lkWhere(j6),known=new Map();
    [v4,v6].forEach((w)=>{if(w)known.set(w.ip,w)});
    const look=async(ip)=>known.get(ip)||lkWhere(await get('https://ipleak.net/json/'+encodeURIComponent(ip)));
    const dnsIps=Object.keys(hits).sort((a,b)=>hits[b]-hits[a]).slice(0,6);
    const dns=(await Promise.all(dnsIps.map(look))).filter(Boolean);
    const rtcIps=await rtcP;
    const other=(rtcIps||[]).filter((ip)=>!known.has(ip)&&!(v6&&v6net(ip)&&v6net(ip)===v6net(v6.ip))).slice(0,4);
    const rtc=rtcIps?(await Promise.all(other.map(look))).map((w,i)=>w||{ip:other[i],org:'Unknown provider',asn:null,place:'',tz:''}):null;
    if(!v4&&!v6)return null;
    // The watcher's side: VPN list and proxy headers; nothing on Docker (reached over the tailnet).
    const sn=await fetch('/api/v1/seen',{cache:'no-store',credentials:'same-origin'}).then((r)=>r.ok?r.json():null).catch(()=>null);
    const q={v:1,key,at:Date.now(),v4,v6,dns,rtc,seen:sn&&sn.available?{listed:!!sn.listed,proxy:sn.proxy||null}:null};
    // Only if the network is still the one it set out to look at, and
    // it wasn't turned off while it ran.
    if(gen!==lkGen)return null;
    if(netKey()===key)keptSave(LKEY,q);
    return q;
  })();
  const mine=leakRun=leakRun.catch(()=>null).then((q)=>{
    if(leakRun===mine)leakRun=null;
    if(gen!==lkGen)return null;
    lkPaint(q||lkRead(),false);
    pnConn();
    // Then the speed and call grades, so the tile's strip fills left to
    // right; quickTest decides whether one is due.
    setTimeout(quickTest,300);
    return q;
  });
  pnConn();
  return leakRun;
}
// Whether leakAuto will look on its own soon: no result for this network
// yet, or one over an hour old, and nothing failed in the last ten minutes.
function leakDue(){
  if(!lkOk())return false;
  const key=netKey();
  if(!key||OFFLINE_AT||netFails)return false;
  const q=lkRead();if(q&&Date.now()-q.at<LTTL)return false;
  return !(lkTried.key===key&&Date.now()-lkTried.at<10*60*1000);
}
// In the background, so the tile can warn: once an hour per network, ahead
// of the quick grade, never while the page is hidden or offline. One that could
// not finish waits ten minutes.
function leakAuto(){
  if(!lkOk())return;
  const key=netKey();
  if(!key||leakRun||quickBusy||OFFLINE_AT||netFails||document.visibilityState!=='visible')return;
  const q=lkRead();if(q&&Date.now()-q.at<LTTL)return;
  if(lkTried.key===key&&Date.now()-lkTried.at<10*60*1000)return;
  lkTried={key,at:Date.now()};leakCheck();
}

`;

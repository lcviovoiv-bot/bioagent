import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const ENDPOINT="http://127.0.0.1:9222"; const OUT="D:/Bioserver/_ui_capture/pages"; const ORIGIN="https://biomni.phylo.bio";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
class CDP {
  constructor(url){ this.ws=new WebSocket(url); this.id=0; this.pending=new Map();
    this.ready=new Promise((res,rej)=>{this.ws.addEventListener("open",res); this.ws.addEventListener("error",rej);});
    this.ws.addEventListener("message",ev=>{let m; try{m=JSON.parse(ev.data);}catch{return;}
      if(m.id&&this.pending.has(m.id)){const {resolve,reject}=this.pending.get(m.id); this.pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}
    });
  }
  send(method,params={}){const id=++this.id; return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject}); this.ws.send(JSON.stringify({id,method,params}));});}
  close(){try{this.ws.close();}catch{}}
}
async function ev(cdp, expression){
  try {
    const res=await cdp.send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if(res.exceptionDetails) return null;
    const v=res.result?.value; try{return JSON.parse(v);}catch{return v;}
  } catch { return null; }
}

const list0=await (await fetch(ENDPOINT+"/json/list")).json();
let page=list0.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio"));
let cdp=new CDP(page.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(3000);
await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({ok:!!el});})()`);
await sleep(1500);

// listen for frame navigated before click
let navigatedTo=null;
// just click
await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button')].find(e=>(e.innerText||'').trim()==='Update billing details'); el&&el.click(); return JSON.stringify({ok:!!el});})()`);

let stripe=null;
for(let i=0;i<25;i++){
  await sleep(800);
  const list=await (await fetch(ENDPOINT+"/json/list")).json();
  stripe=list.find(t=>t.type==="page" && /stripe\\.com/.test(t.url||""));
  if(stripe){ console.log("found stripe at", i, stripe.url.slice(0,80)); break; }
}
if(!stripe){ console.log("fail no stripe"); process.exit(2); }

try{cdp.close();}catch{}
await sleep(2000);
cdp=new CDP(stripe.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await cdp.send("DOM.enable");
await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});

// long settle
await sleep(10000);
// try reload once if still tiny
let info=await ev(cdp,`(()=>JSON.stringify({href:location.href,title:document.title,nodes:document.querySelectorAll('*').length,body:(document.body&&document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,400)}))`);
console.log("after10s", info);
if(!info || (info.nodes||0)<100){
  await cdp.send("Page.reload",{ignoreCache:false});
  await sleep(12000);
  info=await ev(cdp,`(()=>JSON.stringify({href:location.href,title:document.title,nodes:document.querySelectorAll('*').length,body:(document.body&&document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,400)}))`);
  console.log("after reload", info);
}

const data=await ev(cdp,`(()=>{
  const s=getComputedStyle(document.documentElement);
  const pick=["background","foreground","primary","sidebar","radius","font-sans","link"];
  const rootVars={}; for(const k of pick) rootVars[k]=s.getPropertyValue('--'+k).trim();
  const body=document.body?(document.body.innerText||'').replace(/\\s+/g,' ').trim():'';
  return JSON.stringify({
    title:document.title, realPath:location.pathname+location.search+location.hash, href:location.href,
    html:document.documentElement.outerHTML,
    stylesheets:[...document.querySelectorAll('link[rel=stylesheet]')].map(l=>l.getAttribute('href')).filter(Boolean),
    rootVars, nodeCount:document.querySelectorAll('*').length, classCount:document.querySelectorAll('[class]').length,
    bodyText:body.slice(0,4000),
  });
})()`);
console.log("capture", data&&data.nodeCount, data&&data.title, data&&(data.bodyText||'').slice(0,250));

let html=(data&&data.html)||"";
html=html.replace(/secret=live_[A-Za-z0-9]+/g,"secret=REDACTED");
writeFileSync(join(OUT,"ui__billing_details_portal.html"), html, "utf8");
const shot=await cdp.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true});
writeFileSync(join(OUT,"ui__billing_details_portal.png"), Buffer.from(shot.data,"base64"));
console.log("pngBytes", Buffer.from(shot.data,"base64").length);

const hrefSafe=((data&&data.href)||"").replace(/secret=[^&]+/g,"secret=REDACTED");
const indexPath=join(OUT,"index.json");
let idx={pages:[]}; try{idx=JSON.parse(readFileSync(indexPath,"utf8"));}catch{}
const bySlug=new Map((idx.pages||[]).map(x=>[x.slug,x]));
bySlug.set("ui__billing_details_portal",{
  path:"/settings#billing/ui__billing_details_portal", realPath:data&&data.realPath, href:hrefSafe,
  slug:"ui__billing_details_portal", title:data&&data.title, nodeCount:data&&data.nodeCount, classCount:data&&data.classCount,
  stylesheets:data&&data.stylesheets, rootVars:data&&data.rootVars, kind:"billing-external",
  markers:["Stripe","Billing"], bodySample:((data&&data.bodyText)||"").slice(0,500),
  note:"Stripe customer portal via Update billing details; no edits; secret redacted; DOM may be sparse under automation",
  empty:!data || (data.nodeCount||0)<50, capturedAt:new Date().toISOString(),
});
const disk=readdirSync(OUT).filter(f=>f.endsWith(".html")).map(f=>f.replace(/\\.html$/,""));
writeFileSync(indexPath, JSON.stringify({capturedAt:new Date().toISOString(), origin:ORIGIN, totalOnDisk:disk.length, pages:[...bySlug.values()], diskSlugs:disk.sort(), note:"billing portal final"}, null, 2));

await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(3000);
try{cdp.close();}catch{}
const list2=await (await fetch(ENDPOINT+"/json/list")).json();
page=list2.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio"));
cdp=new CDP(page.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({href:location.href});})()`);
await sleep(1200);
console.log("back", await ev(cdp,`(()=>JSON.stringify({href:location.href,nodes:document.querySelectorAll('*').length}))`));
cdp.close();

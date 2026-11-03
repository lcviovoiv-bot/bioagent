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
let page=list0.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio")) || list0.find(t=>t.type==="page");
console.log("start", page.url);
let cdp=new CDP(page.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
if(!(page.url||"").includes("/settings")){
  await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(3000);
}
await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({ok:!!el});})()`);
await sleep(2000);
const click=await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button')].find(e=>(e.innerText||'').trim()==='Update billing details'); if(!el) return JSON.stringify({ok:false}); el.click(); return JSON.stringify({ok:true});})()`);
console.log("click", click);

let stripe=null;
for(let i=0;i<30;i++){
  await sleep(1000);
  const list=await (await fetch(ENDPOINT+"/json/list")).json();
  const urls=list.filter(t=>t.type==="page").map(t=>t.url);
  console.log(i, urls.join(" | "));
  stripe=list.find(t=>t.type==="page" && String(t.url||"").includes("stripe.com"));
  if(stripe) break;
}
if(!stripe){ console.log("NO_STRIPE"); process.exit(2); }

try{cdp.close();}catch{}
await sleep(1500);
cdp=new CDP(stripe.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
await sleep(12000);

let data=await ev(cdp,`(()=>{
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
console.log("nodes", data&&data.nodeCount, data&&data.title, data&&(data.bodyText||'').slice(0,300));
if(!data || (data.nodeCount||0)<80){
  await cdp.send("Page.reload",{ignoreCache:true});
  await sleep(15000);
  data=await ev(cdp,`(()=>{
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
  console.log("reload nodes", data&&data.nodeCount, data&&data.title, data&&(data.bodyText||'').slice(0,300));
}

let html=(data&&data.html)||"";
html=html.replace(/secret=live_[A-Za-z0-9]+/g,"secret=REDACTED");
writeFileSync(join(OUT,"ui__billing_details_portal.html"), html, "utf8");
const shot=await cdp.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true});
const png=Buffer.from(shot.data,"base64");
writeFileSync(join(OUT,"ui__billing_details_portal.png"), png);
console.log("png", png.length);

const hrefSafe=((data&&data.href)||"").replace(/secret=[^&]+/g,"secret=REDACTED");
const indexPath=join(OUT,"index.json");
let idx={pages:[]}; try{idx=JSON.parse(readFileSync(indexPath,"utf8"));}catch{}
const bySlug=new Map((idx.pages||[]).map(x=>[x.slug,x]));
bySlug.set("ui__billing_details_portal",{
  path:"/settings#billing/ui__billing_details_portal", realPath:data&&data.realPath, href:hrefSafe,
  slug:"ui__billing_details_portal", title:data&&data.title, nodeCount:data&&data.nodeCount, classCount:data&&data.classCount,
  stylesheets:data&&data.stylesheets, rootVars:data&&data.rootVars, kind:"billing-external",
  markers:["Stripe","Billing"], bodySample:((data&&data.bodyText)||"").slice(0,500),
  note:"Stripe customer portal; no edits; secret redacted",
  empty:!data || (data.nodeCount||0)<50, capturedAt:new Date().toISOString(),
});
const disk=readdirSync(OUT).filter(f=>f.endsWith(".html")).map(f=>f.replace(/\\.html$/,""));
writeFileSync(indexPath, JSON.stringify({capturedAt:new Date().toISOString(), origin:ORIGIN, totalOnDisk:disk.length, pages:[...bySlug.values()], diskSlugs:disk.sort(), note:"billing portal"}, null, 2));

await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(3000);
try{cdp.close();}catch{}
const list2=await (await fetch(ENDPOINT+"/json/list")).json();
page=list2.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio"));
cdp=new CDP(page.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await ev(cdp,`(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({ok:true});})()`);
await sleep(1000);
console.log("done back", await ev(cdp,`(()=>JSON.stringify({href:location.href,nodes:document.querySelectorAll('*').length}))`));
cdp.close();

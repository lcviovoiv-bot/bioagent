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

async function connectPhylo(){
  const list=await (await fetch(ENDPOINT+"/json/list")).json();
  const page=list.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio"))||list.find(t=>t.type==="page");
  const cdp=new CDP(page.webSocketDebuggerUrl); await cdp.ready;
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
  return {cdp, page};
}

async function ev(cdp, expression){
  const res=await cdp.send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
  if(res.exceptionDetails) return null;
  const v=res.result?.value; try{return JSON.parse(v);}catch{return v;}
}

let {cdp}=await connectPhylo();
await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(2800);
await ev(cdp, `(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({ok:true});})()`);
await sleep(1500);
const clicked=await ev(cdp, `(()=>{const el=[...document.querySelectorAll('button')].find(e=>(e.innerText||'').trim()==='Update billing details'); if(!el) return JSON.stringify({ok:false}); el.click(); return JSON.stringify({ok:true});})()`);
console.log("clicked", clicked);

// poll json list for stripe URL (navigation may kill old websocket)
let stripeTarget=null;
for(let i=0;i<20;i++){
  await sleep(1000);
  const list=await (await fetch(ENDPOINT+"/json/list")).json();
  const pages=list.filter(t=>t.type==="page");
  stripeTarget=pages.find(t=>(t.url||"").includes("billing.stripe.com") || (t.url||"").includes("stripe.com"));
  console.log(i, pages.map(p=>p.url).join(" || "));
  if(stripeTarget) break;
}

if(!stripeTarget){
  console.log("NO_STRIPE");
  process.exit(2);
}

try{cdp.close();}catch{}
cdp=new CDP(stripeTarget.webSocketDebuggerUrl); await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
await sleep(5000);

let data=null;
for(let i=0;i<6;i++){
  data=await ev(cdp, `(()=>{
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
  console.log("dump try", i, "nodes="+data?.nodeCount, "title="+data?.title, (data?.bodyText||"").slice(0,180));
  if(data && data.nodeCount>=50 && data.href && data.href.includes("stripe")) break;
  await sleep(2000);
}

const slug="ui__billing_details_portal";
let html=(data?.html)||"";
html=html.replace(/secret=live_[A-Za-z0-9]+/g,"secret=REDACTED");
writeFileSync(join(OUT,slug+".html"), html, "utf8");
const shot=await cdp.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
writeFileSync(join(OUT,slug+".png"), Buffer.from(shot.data,"base64"));
const hrefSafe=(data?.href||"").replace(/secret=[^&]+/g,"secret=REDACTED");
const indexPath=join(OUT,"index.json");
let idx={pages:[]}; try{idx=JSON.parse(readFileSync(indexPath,"utf8"));}catch{}
const bySlug=new Map((idx.pages||[]).map(x=>[x.slug,x]));
bySlug.set(slug,{
  path:"/settings#billing/"+slug, realPath:data?.realPath, href:hrefSafe, slug,
  title:data?.title, nodeCount:data?.nodeCount, classCount:data?.classCount,
  stylesheets:data?.stylesheets, rootVars:data?.rootVars, kind:"billing-external",
  markers:["Stripe","Billing","Phylo"], bodySample:(data?.bodyText||"").slice(0,500),
  note:"Stripe customer portal; no edits; secret redacted",
  empty:(data?.nodeCount||0)<50, capturedAt:new Date().toISOString(),
});
const disk=readdirSync(OUT).filter(f=>f.endsWith(".html")).map(f=>f.replace(/\\.html$/,""));
writeFileSync(indexPath, JSON.stringify({capturedAt:new Date().toISOString(), origin:ORIGIN, totalOnDisk:disk.length, pages:[...bySlug.values()], diskSlugs:disk.sort(), note:"billing portal fixed"}, null, 2));
console.log("WROTE", slug, "nodes="+data?.nodeCount, "png="+(shot.data.length));

// return
await cdp.send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(3000);
try{cdp.close();}catch{}
// reconnect and open billing tab
({cdp}=await connectPhylo());
await ev(cdp, `(()=>{const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({href:location.href});})()`);
await sleep(1000);
console.log("final", await ev(cdp, `(()=>JSON.stringify({href:location.href,title:document.title,nodes:document.querySelectorAll('*').length}))`));
cdp.close();

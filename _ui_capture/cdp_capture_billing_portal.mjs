import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const ENDPOINT="http://127.0.0.1:9222"; const OUT="D:/Bioserver/_ui_capture/pages"; const ORIGIN="https://biomni.phylo.bio";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("biomni.phylo.bio"))||list.find(t=>t.type==="page");
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:1680,height:1050,deviceScaleFactor:1,mobile:false});
const ev=async (expression)=>{const res=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true}); if(res.exceptionDetails) return null; const v=res.result?.value; try{return JSON.parse(v);}catch{return v;}};

// ensure billing tab
await send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(2800);
await ev(`(() => { const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click(); return JSON.stringify({ok:true});} return JSON.stringify({ok:false}); })()`);
await sleep(1500);

// click Update billing details
await ev(`(() => { const el=[...document.querySelectorAll('button')].find(e=>(e.innerText||'').trim()==='Update billing details'); if(el){el.click(); return JSON.stringify({ok:true});} return JSON.stringify({ok:false}); })()`);

// wait for stripe up to ~20s
let href="";
for (let i=0;i<14;i++){
  await sleep(1500);
  const loc=await ev(`(() => JSON.stringify({href:location.href, title:document.title, nodes:document.querySelectorAll('*').length, body:(document.body&&document.body.innerText||'').replace(/\\s+/g,' ').trim().slice(0,600)}))`);
  console.log("wait", i, loc?.href, "nodes="+loc?.nodes, loc?.title);
  href=loc?.href||"";
  if (href.includes("stripe.com") && (loc?.nodes||0) > 80 && !(loc?.body||"").includes("JavaScript is currently disabled You need")) {
    // good enough if more content beyond noscript
  }
  if (href.includes("stripe.com") && i>=4) break;
}

await sleep(4000);
const data=await ev(`(() => {
  const s=getComputedStyle(document.documentElement);
  const pick=["background","foreground","primary","sidebar","radius","font-sans","link"];
  const rootVars={}; for (const k of pick) rootVars[k]=s.getPropertyValue('--'+k).trim();
  const body=document.body?(document.body.innerText||'').replace(/\\s+/g,' ').trim():'';
  return JSON.stringify({
    title:document.title, realPath:location.pathname+location.search+location.hash, href:location.href,
    html:document.documentElement.outerHTML,
    stylesheets:[...document.querySelectorAll('link[rel=stylesheet]')].map(l=>l.getAttribute('href')).filter(Boolean),
    rootVars, nodeCount:document.querySelectorAll('*').length, classCount:document.querySelectorAll('[class]').length,
    bodyText:body.slice(0,4000),
    markers:["Stripe","Billing","portal"].filter(k=>body.includes(k)||document.title.includes(k)||location.href.includes(k.toLowerCase())),
  });
})()`);
console.log("final", data?.href, "nodes="+data?.nodeCount, (data?.bodyText||"").slice(0,300));

const slug="ui__billing_details_portal";
let html=(data?.html)||"";
html=html.replace(/secret=live_[A-Za-z0-9]+/g,"secret=REDACTED");
writeFileSync(join(OUT,slug+".html"), html, "utf8");
const shot=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
writeFileSync(join(OUT,slug+".png"), Buffer.from(shot.data,"base64"));
let hrefSafe=(data?.href||"").replace(/secret=[^&]+/g,"secret=REDACTED");
const indexPath=join(OUT,"index.json");
let idx={pages:[]}; try{idx=JSON.parse(readFileSync(indexPath,"utf8"));}catch{}
const bySlug=new Map((idx.pages||[]).map(x=>[x.slug,x]));
bySlug.set(slug,{
  path:"/settings#billing/"+slug, realPath:data?.realPath, href:hrefSafe, slug,
  title:data?.title, nodeCount:data?.nodeCount, classCount:data?.classCount,
  stylesheets:data?.stylesheets, rootVars:data?.rootVars, kind:"billing-external",
  markers:data?.markers, bodySample:(data?.bodyText||"").slice(0,500),
  note:"Stripe customer portal retry; no edits; secret redacted",
  empty:(data?.nodeCount||0)<80, capturedAt:new Date().toISOString(),
});
const disk=readdirSync(OUT).filter(f=>f.endsWith(".html")).map(f=>f.replace(/\\.html$/,""));
writeFileSync(indexPath, JSON.stringify({capturedAt:new Date().toISOString(), origin:ORIGIN, totalOnDisk:disk.length, pages:[...bySlug.values()], diskSlugs:disk.sort(), note:"billing portal retry"}, null, 2));

// return to settings
await send("Page.navigate",{url:ORIGIN+"/settings"}); await sleep(2800);
await ev(`(() => { const el=[...document.querySelectorAll('button,li')].find(e=>(e.innerText||'').trim()==='用量与账单'); if(el){(el.closest('button')||el).click();} return JSON.stringify({ok:true,href:location.href}); })()`);
await sleep(1000);
console.log("back", await ev(`(()=>JSON.stringify({href:location.href,nodes:document.querySelectorAll('*').length}))`));
ws.close();

import { writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const ENDPOINT="http://127.0.0.1:9222"; const ORIGIN="https://biomni.phylo.bio"; const OUT="D:/Bioserver/_ui_capture/pages";
const VIEW={width:1680,height:1050}; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function slugOf(path){const s=String(path).replace(/[^a-zA-Z0-9/_-]+/g,"_").replace(/^\/|\/$/g,"").replace(/\//g,"__"); return s||"root";}
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("phylo.bio"))||list.find(t=>t.type==="page");
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:VIEW.width,height:VIEW.height,deviceScaleFactor:1,mobile:false});
const seen=new Set(readdirSync(OUT).filter(f=>f.endsWith(".html")).map(f=>f.replace(/\.html$/,"")));
const plan=JSON.parse(await (await import("node:fs")).promises.readFile(join(OUT,"_routes_plan.json"),"utf8"));
const need=55 - [...seen].filter(s=>!/page-[a-f0-9]|biomni_logo|favicon/.test(s)).length;
console.log("need", need, "seen", seen.size);
const todo=plan.filter(p=>p.startsWith("/skills/") && !seen.has(slugOf(p))).slice(0, Math.max(need,0)+2);
for(const path of todo){
  if([...seen].filter(s=>!/page-[a-f0-9]|biomni_logo|favicon/.test(s)).length>=55) break;
  console.log("capture", path);
  await send("Page.navigate",{url:ORIGIN+path}); await sleep(3200);
  const slug=slugOf(path); if(seen.has(slug)) continue;
  const res=await send("Runtime.evaluate",{expression:`(()=>{const s=getComputedStyle(document.documentElement); const pick=['background','foreground','primary','sidebar','radius','font-sans','link']; const rootVars={}; for(const k of pick) rootVars[k]=s.getPropertyValue('--'+k).trim(); return JSON.stringify({title:document.title,realPath:location.pathname,html:document.documentElement.outerHTML,stylesheets:[...document.querySelectorAll('link[rel=stylesheet]')].map(l=>l.href),rootVars,nodeCount:document.querySelectorAll('*').length,classCount:document.querySelectorAll('[class]').length});})()`,returnByValue:true});
  const data=JSON.parse(res.result.value);
  writeFileSync(join(OUT,slug+".html"), data.html);
  const shot=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
  writeFileSync(join(OUT,slug+".png"), Buffer.from(shot.data,"base64"));
  seen.add(slug);
  console.log("ok", slug, "nodes="+data.nodeCount);
}
const good=[...seen].filter(s=>!/page-[a-f0-9]|biomni_logo|favicon/.test(s));
console.log("good_total", good.length);
ws.close();

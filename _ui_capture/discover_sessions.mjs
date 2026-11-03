const ENDPOINT="http://127.0.0.1:9222"; const ORIGIN="https://biomni.phylo.bio"; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("phylo.bio"))||list.find(t=>t.type==="page");
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
const urls=new Set();
// listen responses briefly via polling evaluate after navigation
async function goto(p){ await send("Page.navigate",{url:ORIGIN+p}); await sleep(4000); }
await goto("/new");
const scan=await send("Runtime.evaluate",{expression:`(() => {
  const html=document.documentElement.outerHTML;
  return JSON.stringify({
    sess:[...new Set([...html.matchAll(/sess_[a-zA-Z0-9]+/g)].map(m=>m[0]))],
    proj:[...new Set([...html.matchAll(/proj_[a-zA-Z0-9]+/g)].map(m=>m[0]))],
    skill:[...new Set([...html.matchAll(/skill_[a-zA-Z0-9]+/g)].map(m=>m[0]))],
    pathish:[...new Set([...html.matchAll(/\\/(?:projects|skills|pipelines|sessions|tasks)[\\w\\/-]*/g)].map(m=>m[0]))].slice(0,80),
    // next router
    next: !!window.next,
    // try read history/state
    hist: (window.history && history.state) ? JSON.stringify(history.state).slice(0,500) : null
  });
})()`,returnByValue:true});
console.log("NEW", scan.result.value);
await goto("/projects/proj_8c9b116ac5");
const proj=await send("Runtime.evaluate",{expression:`(() => {
  const html=document.documentElement.outerHTML;
  // clickable row texts
  const rows=Array.from(document.querySelectorAll('a,button,tr,li,div[role="button"],div[role="link"]'))
    .map(el=>({t:(el.innerText||'').trim().replace(/\\s+/g,' ').slice(0,100), href:el.getAttribute('href')||'', cls:(el.className||'').toString().slice(0,40)}))
    .filter(x=>x.t && /sess_|task|session|ago|Analyze|job/i.test(x.t+x.href))
    .slice(0,40);
  return JSON.stringify({
    sess:[...new Set([...html.matchAll(/sess_[a-zA-Z0-9]+/g)].map(m=>m[0]))],
    taskUrls:[...new Set([...html.matchAll(/\\/projects\\/proj_[\\w]+\\/tasks\\/sess_[\\w]+/g)].map(m=>m[0]))],
    rows
  });
})()`,returnByValue:true});
console.log("PROJ", proj.result.value);

// Network: fetch likely list APIs used by app
for (const api of [
  "/api/trpc/project.list?batch=1",
  "/api/trpc/session.list?batch=1",
  "/api/projects/proj_8c9b116ac5",
  "/api/projects/proj_8c9b116ac5/sessions",
  "/api/projects/proj_8c9b116ac5/tasks",
]) {
  const r=await send("Runtime.evaluate",{expression:`fetch(${JSON.stringify(api)},{credentials:'include'}).then(async r=>({status:r.status,t:(await r.text()).slice(0,1500)})).catch(e=>({err:String(e)}))`,returnByValue:true,awaitPromise:true});
  console.log("API", api, JSON.stringify(r.result.value).slice(0,400));
}

// Try performance.getEntries for XHR
const perf=await send("Runtime.evaluate",{expression:`JSON.stringify(performance.getEntriesByType('resource').map(e=>e.name).filter(n=>/api|trpc|session|task|project|skill/i.test(n)).slice(-40))`,returnByValue:true});
console.log("PERF", perf.result.value);

// Click first recent chat more carefully: look for list items in left panel
await goto("/new"); await sleep(1500);
const clickChat=await send("Runtime.evaluate",{expression:`(() => {
  // left history list often has specific structure
  const cands=Array.from(document.querySelectorAll('button,a,div')).filter(el=>{
    const t=(el.innerText||'').trim();
    return t && /Analyze gene expression|Explore a GEO|REA private|Data Analysis|What can Biomni/i.test(t);
  });
  if(!cands.length) return JSON.stringify({ok:false, n:0});
  const el=cands[0];
  el.click();
  return JSON.stringify({ok:true, text:(el.innerText||'').trim().slice(0,80), tag:el.tagName});
})()`,returnByValue:true});
console.log("CLICKCHAT", clickChat.result.value);
await sleep(4000);
const after=await send("Runtime.evaluate",{expression:`JSON.stringify({url:location.href, path:location.pathname, nodes:document.querySelectorAll('*').length, sess:[...new Set([...document.documentElement.outerHTML.matchAll(/sess_[a-zA-Z0-9]+/g)].map(m=>m[0]))].slice(0,20)})`,returnByValue:true});
console.log("AFTER", after.result.value);
ws.close();

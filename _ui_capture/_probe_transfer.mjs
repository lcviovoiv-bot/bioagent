const ENDPOINT="http://127.0.0.1:9222"; const ORIGIN="https://biomni.phylo.bio";
const TASK="/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("phylo.bio"));
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Page.navigate",{url:ORIGIN+TASK}); await sleep(3500);
const info=await send("Runtime.evaluate",{returnByValue:true, expression:`(() => {
  const out=[];
  for (const el of document.querySelectorAll('*')) {
    const own = Array.from(el.childNodes).filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(' ').trim();
    const t=(el.innerText||'').trim().replace(/\\s+/g,' ');
    const al=(el.getAttribute('aria-label')||'');
    const title=(el.getAttribute('title')||'');
    if (own==='Transfer' || t==='Transfer' || al==='Transfer' || title==='Transfer' || (t.includes('Transfer') && t.length<40)) {
      const r=el.getBoundingClientRect();
      out.push({tag:el.tagName, cls:String(el.className||'').slice(0,80), role:el.getAttribute('role'), own, t:t.slice(0,60), al, title, x:r.x,y:r.y,w:r.width,h:r.height, ariaExpanded:el.getAttribute('aria-expanded'), dataState:el.getAttribute('data-state'), disabled:el.disabled, pointer:getComputedStyle(el).pointerEvents});
    }
  }
  return JSON.stringify({path:location.pathname, count:out.length, out:out.slice(0,20)});
})()`});
console.log(info.result.value);
ws.close();
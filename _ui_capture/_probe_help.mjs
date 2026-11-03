const ENDPOINT="http://127.0.0.1:9222"; const ORIGIN="https://biomni.phylo.bio"; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("phylo.bio"))||list.find(t=>t.type==="page");
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Page.navigate",{url:ORIGIN+"/new"}); await sleep(3500);
const labels=await send("Runtime.evaluate",{expression:`JSON.stringify({
  labels: Array.from(document.querySelectorAll('button,a,[role="button"],[role="menuitem"],nav *,aside *'))
    .map(el=>(el.innerText||el.getAttribute('aria-label')||'').trim().replace(/\\s+/g,' '))
    .filter(t=>t && t.length<30)
    .filter((v,i,a)=>a.indexOf(v)===i).slice(0,100),
  helpHits: Array.from(document.querySelectorAll('*')).filter(el=>/帮助|Help|Docs|文档/.test((el.innerText||el.getAttribute('aria-label')||'').trim()) && ((el.innerText||'').trim().length<20)).map(el=>({tag:el.tagName,text:(el.innerText||el.getAttribute('aria-label')||'').trim().slice(0,40),cls:(el.className||'').toString().slice(0,60)})).slice(0,20)
})`,returnByValue:true});
console.log(labels.result.value);
ws.close();

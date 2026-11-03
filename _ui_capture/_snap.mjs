const list = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const page = list.find(t => t.type==="page" && (t.url||"").includes("phylo.bio")) || list.find(t=>t.type==="page");
if (!page) { console.log("NO_PAGE"); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",(ev)=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Runtime.enable");
const r=await send("Runtime.evaluate",{expression:`JSON.stringify({url:location.href,title:document.title,nodes:document.querySelectorAll('*').length,text:(document.body.innerText||'').slice(0,300)})`,returnByValue:true});
console.log(r.result.value);
ws.close();

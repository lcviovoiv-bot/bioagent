const ENDPOINT="http://127.0.0.1:9222"; const ORIGIN="https://biomni.phylo.bio";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const list=await (await fetch(ENDPOINT+"/json/list")).json();
const page=list.find(t=>t.type==="page"&&(t.url||"").includes("phylo.bio"));
const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
await new Promise((res,rej)=>{ws.addEventListener("open",res);ws.addEventListener("error",rej);});
ws.addEventListener("message",ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}});
const send=(method,params={})=>new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject}); ws.send(JSON.stringify({id:i,method,params}));});
await send("Page.enable"); await send("Runtime.enable");
await send("Page.navigate",{url:ORIGIN+"/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1"}); await sleep(3000);

async function evalJSON(expression){
  const res=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
  const v=res.result?.value; if(typeof v==="string"){ try{return JSON.parse(v);}catch{return v;} } return v;
}

const tasks = await evalJSON(`(() => {
  const els = Array.from(document.querySelectorAll('button,a,div')).filter(el => {
    const t=(el.innerText||'').trim().replace(/\\s+/g,' ');
    return /ago|\\d+d |\\d+h |分钟|小时|天前/.test(t) && t.length < 90 && t.length > 8;
  });
  return JSON.stringify(els.slice(0,8).map(el => {
    const r=el.getBoundingClientRect();
    return { text:(el.innerText||'').trim().replace(/\\s+/g,' ').slice(0,60), tag:el.tagName, x:r.x+r.width/2, y:r.y+r.height/2, href: el.getAttribute('href') };
  }));
})()`);
console.log("tasks", JSON.stringify(tasks,null,2));

async function clickAt(x,y){
  await send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y});
  await send("Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",clickCount:1});
  await send("Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",clickCount:1});
}

for (const t of (tasks||[]).slice(0,5)) {
  console.log("click task", t.text);
  await clickAt(t.x, t.y);
  await sleep(2500);
  const st = await evalJSON(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText||'').trim()==='Transfer' || (b.getAttribute('aria-label')||'')==='Hand off chat access');
    return JSON.stringify({ path: location.pathname, disabled: btn?btn.disabled:null, exists:!!btn });
  })()`);
  console.log("transfer", st);
  if (st && st.disabled === false) {
    await clickAt((await evalJSON(`(() => { const b=Array.from(document.querySelectorAll('button')).find(b=>(b.innerText||'').trim()==='Transfer'); const r=b.getBoundingClientRect(); return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2}); })()`)).x,
                  (await evalJSON(`(() => { const b=Array.from(document.querySelectorAll('button')).find(b=>(b.innerText||'').trim()==='Transfer'); const r=b.getBoundingClientRect(); return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2}); })()`)).y);
    await sleep(2000);
    const probe = await evalJSON(`(() => {
      const cands=Array.from(document.querySelectorAll('[role="dialog"],[role="menu"],[data-state="open"],[data-radix-popper-content-wrapper]'));
      const visible=cands.filter(el=>{const st=getComputedStyle(el); const r=el.getBoundingClientRect(); return st.display!=='none'&&r.width>20&&r.height>20;})
        .map(el=>({text:(el.innerText||'').replace(/\\s+/g,' ').trim().slice(0,300), w:Math.round(el.getBoundingClientRect().width), h:Math.round(el.getBoundingClientRect().height)}));
      return JSON.stringify({visibleCount:visible.length, visible});
    })()`);
    console.log("OPENED", JSON.stringify(probe));
    break;
  }
}
ws.close();
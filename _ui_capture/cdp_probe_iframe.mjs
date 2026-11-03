import { writeFileSync } from "node:fs";
const ENDPOINT = "http://127.0.0.1:9222";
const HOME = "https://biomni.phylo.bio/projects/proj_8c9b116ac5";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  return list.find((t) => t.type === "page" && (t.url||"").includes("biomni.phylo.bio"));
}
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id=0; this.pending=new Map();
    this.ready = new Promise((res,rej)=>{ this.ws.addEventListener("open",()=>res()); this.ws.addEventListener("error",e=>rej(e)); });
    this.ws.addEventListener("message",(ev)=>{ let msg; try{msg=JSON.parse(ev.data);}catch{return;} if(msg.id&&this.pending.has(msg.id)){const{resolve,reject}=this.pending.get(msg.id); this.pending.delete(msg.id); msg.error?reject(new Error(JSON.stringify(msg.error))):resolve(msg.result);} });
  }
  send(method, params={}){ const id=++this.id; return new Promise((resolve,reject)=>{ this.pending.set(id,{resolve,reject}); this.ws.send(JSON.stringify({id,method,params})); }); }
  close(){ try{this.ws.close();}catch{} }
}
const target = await pickTarget();
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Page.navigate", { url: HOME + "/tasks/sess_ccfd07a87353" });
await sleep(5000);

async function ev(expr) {
  const res = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) return { err: res.exceptionDetails };
  const v = res.result?.value;
  try { return typeof v === "string" ? JSON.parse(v) : v; } catch { return v; }
}

const ifr = await ev(`(() => {
  const list = Array.from(document.querySelectorAll('iframe')).map(f => {
    const r = f.getBoundingClientRect();
    let access = null, nodes = null, body = null, title = null, err = null;
    try {
      const doc = f.contentDocument;
      access = !!doc;
      if (doc) {
        nodes = doc.querySelectorAll('*').length;
        body = (doc.body && doc.body.innerText || '').replace(/\\s+/g,' ').trim().slice(0,500);
        title = doc.title;
      }
    } catch (e) { err = String(e); }
    return { src: (f.src||'').slice(0,100), id: f.id, cls: (f.className||'').slice(0,80), w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y), access, nodes, title, body, err };
  });
  return JSON.stringify({ href: location.href, iframes: list, bodyHasLoading: (document.body.innerText||'').includes('Loading app') });
})()`);
console.log(JSON.stringify(ifr, null, 2));

const tree = await cdp.send("Page.getFrameTree");
function walk(f, acc=[]) { acc.push({id:f.frame.id, url:(f.frame.url||'').slice(0,100), name:f.frame.name}); for (const c of f.childFrames||[]) walk(c,acc); return acc; }
console.log("frames", JSON.stringify(walk(tree.frameTree), null, 2));

// Target.getTargets via browser websocket?
const list = await (await fetch(ENDPOINT + "/json/list")).json();
console.log("targets", list.filter(t=>t.type==='page'||t.type==='iframe'||t.url?.includes('blob')).map(t=>({type:t.type,url:(t.url||'').slice(0,100),title:t.title})));

writeFileSync("D:/Bioserver/_ui_capture/pages/_iframe_probe.json", JSON.stringify({ifr, frames: walk(tree.frameTree)}, null, 2));
cdp.close();
process.exit(0);

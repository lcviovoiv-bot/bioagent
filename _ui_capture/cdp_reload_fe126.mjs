const ENDPOINT = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(ENDPOINT + "/json/list")).json();
const pages = list.filter(t => t.type === "page");
console.log(pages.map(p => ({title:p.title, url:p.url})));

const target = pages.find(t => (t.url||"").includes("biomni.phylo.bio")) || pages.find(t => (t.url||"").includes("phylo"));
if (!target) throw new Error("no tab");
console.log("attach", target.url);

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(e));
    });
    this.ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

async function ev(expr) {
  const res = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}

let st = await ev(`({url:location.href,title:document.title,nodes:document.querySelectorAll("*").length,body:(document.body.innerText||"").slice(0,300)})`);
console.log("before reload", st);

// Reload the page
await cdp.send("Page.reload", { ignoreCache: false });
await sleep(5000);
for (let i = 0; i < 15; i++) {
  await sleep(2000);
  st = await ev(`({url:location.href,title:document.title,nodes:document.querySelectorAll("*").length,hasCompute:(document.body.innerText||"").includes("\u8ba1\u7b97"),bodyLen:(document.body.innerText||"").trim().length,body:(document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,200)})`);
  console.log("poll", i, st);
  if (st.hasCompute || (st.nodes > 400 && st.bodyLen > 50)) break;
  if ((st.url||"").includes("chrome-error")) {
    console.log("still error, try navigate again");
    await cdp.send("Page.navigate", { url: "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e" });
    await sleep(4000);
  }
}
cdp.close();
process.exit(0);

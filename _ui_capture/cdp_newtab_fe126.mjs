const ENDPOINT = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ver = await (await fetch(ENDPOINT + "/json/version")).json();
console.log("browser", ver.webSocketDebuggerUrl);

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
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
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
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
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  once(method, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      const fn = (p) => { if (done) return; done = true; resolve(p); };
      this.on(method, fn);
      if (timeoutMs) setTimeout(() => fn(null), timeoutMs);
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

const browser = new CDP(ver.webSocketDebuggerUrl);
await browser.ready;

const created = await browser.send("Target.createTarget", { url: "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e" });
console.log("created", created);
await sleep(5000);

const list = await (await fetch(ENDPOINT + "/json/list")).json();
const page = list.find(t => t.id === created.targetId) || list.find(t => (t.url||"").includes("sess_fe126"));
console.log("page", page && { id: page.id, url: page.url, title: page.title, ws: !!page.webSocketDebuggerUrl });

if (!page) { browser.close(); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

async function ev(expr) {
  const res = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  return res.result?.value;
}

for (let i = 0; i < 20; i++) {
  await sleep(2000);
  const st = JSON.parse(await ev(`JSON.stringify({
    url: location.href,
    title: document.title,
    nodes: document.querySelectorAll("*").length,
    bodyLen: (document.body.innerText||"").trim().length,
    hasCompute: (document.body.innerText||"").includes("\u8ba1\u7b97"),
    hasResults: (document.body.innerText||"").includes("\u7ed3\u679c"),
    body: (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,250)
  })`));
  console.log("poll", i, st);
  if (st.hasCompute || (st.nodes > 400 && st.bodyLen > 80)) {
    console.log("READY");
    break;
  }
  if ((st.url||"").includes("signin") || (st.url||"").includes("workos") || (st.url||"").includes("authorize")) {
    console.log("NEED_LOGIN");
    break;
  }
  if ((st.url||"").includes("chrome-error")) {
    console.log("NET_ERROR");
    // one retry navigate
    await cdp.send("Page.navigate", { url: "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e" });
    await sleep(3000);
  }
}

cdp.close();
browser.close();
process.exit(0);

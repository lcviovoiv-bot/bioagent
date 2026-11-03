import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  writeFileSync(join(OUT, "_tabs_now.json"), JSON.stringify(list.map(t => ({type:t.type,url:t.url,title:t.title})), null, 2));
  const pages = list.filter((t) => t.type === "page");
  // Prefer already-loaded task page
  let p = pages.find((t) => (t.url || "").includes("sess_fe126540427e") && !(t.url || "").includes("signin") && !(t.url || "").includes("authorize"));
  if (!p) p = pages.find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin") && !(t.url || "").includes("authorize"));
  if (!p) p = pages.find((t) => (t.url || "").includes("phylo.bio"));
  if (!p) throw new Error("no phylo tab");
  return p;
}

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

const target = await pickTarget();
console.log("target", target.url, target.title);
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

// If not on the right URL, navigate once and wait long
const cur = await evalJSON(`JSON.stringify({url: location.href, nodes: document.querySelectorAll("*").length, body: (document.body.innerText||"").slice(0,200)})`);
console.log("cur", cur);

if (!(cur.url || "").includes("sess_fe126540427e") || (cur.nodes||0) < 200) {
  console.log("navigating / waiting for hydrate...");
  if (!(cur.url || "").includes("sess_fe126540427e")) {
    const loaded = cdp.once("Page.loadEventFired", 45000);
    await cdp.send("Page.navigate", { url: ORIGIN + TASK });
    await loaded;
  }
  for (let i = 0; i < 20; i++) {
    await sleep(1500);
    const st = await evalJSON(`JSON.stringify({
      url: location.href,
      nodes: document.querySelectorAll("*").length,
      hasCompute: (document.body.innerText||"").includes("\u8ba1\u7b97"),
      hasResults: (document.body.innerText||"").includes("\u7ed3\u679c"),
      bodyLen: (document.body.innerText||"").trim().length,
      title: document.title
    })`);
    console.log("poll", i, st);
    if (st.hasCompute || st.nodes > 400) break;
    // if stuck on authorize/signin, stop
    if ((st.url||"").includes("signin") || (st.url||"").includes("authorize")) {
      console.log("AUTH_REQUIRED");
      writeFileSync(join(OUT, "_compute_help_mute_report.json"), JSON.stringify({ ok:false, reason:"auth_required", st }, null, 2));
      cdp.close();
      process.exit(2);
    }
  }
}

const final = await evalJSON(`JSON.stringify({
  url: location.href,
  nodes: document.querySelectorAll("*").length,
  hasCompute: (document.body.innerText||"").includes("\u8ba1\u7b97"),
  hasResults: (document.body.innerText||"").includes("\u7ed3\u679c"),
  bodySlice: (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,600)
})`);
console.log("final", final);
writeFileSync(join(OUT, "_sess_fe126_wait.json"), JSON.stringify(final, null, 2));
cdp.close();
process.exit(0);

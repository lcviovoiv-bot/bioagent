const ENDPOINT = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = await (await fetch(ENDPOINT + "/json/list")).json();
const page = list.find((t) => t.type === "page" && (t.url || "").includes("127.0.0.1"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable");
const r = await send("Runtime.evaluate", {
  expression: `(async()=>{
    const keys = Object.keys(localStorage);
    let proj = null;
    try { const res = await fetch('/api/projects', { headers: {} }); proj = res.status + ' ' + (await res.text()).slice(0,300); } catch(e){ proj = 'err '+e.message; }
    return JSON.stringify({ keys, nps: localStorage.getItem('bioagent.nps.recommend'), proj,
      hasFu: document.body.innerText.includes('后续问题'),
      hasNpsText: document.body.innerText.includes('推荐'),
      composerText: (document.querySelector('textarea')?.closest('div[class*="rounded-lg"]')?.innerText||'').slice(0,300) });
  })()`,
  awaitPromise: true,
  returnByValue: true,
});
console.log(r.result.value);
ws.close();

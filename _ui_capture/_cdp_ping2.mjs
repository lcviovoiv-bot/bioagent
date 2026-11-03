console.log("START");
const list = await (await fetch("http://127.0.0.1:9222/json/list")).json();
for (const t of list) console.log("T", t.type, (t.url||"").slice(0,90), t.id.slice(0,8));
const page = list.find((t) => t.type === "page" && (t.url||"").includes("biomni.phylo.bio"));
const streamlit = list.find((t) => t.type === "page" && (t.url||"").includes("streamlit"));
async function tryTarget(label, t) {
  if (!t) { console.log(label, "MISSING"); return; }
  console.log("TRY", label, t.id.slice(0,8));
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error("open timeout")), 8000);
    ws.addEventListener("open", () => { clearTimeout(to); res(); });
    ws.addEventListener("error", (e) => { clearTimeout(to); rej(e); });
  });
  console.log(label, "OPEN");
  let n = 0;
  ws.addEventListener("message", (ev) => {
    n++;
    const msg = JSON.parse(ev.data);
    console.log(label, "MSG", n, "id="+msg.id, "method="+msg.method, "keys="+Object.keys(msg).join(","));
  });
  ws.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
  console.log(label, "sent Runtime.enable");
  await new Promise((r) => setTimeout(r, 3000));
  ws.send(JSON.stringify({ id: 2, method: "Page.enable" }));
  console.log(label, "sent Page.enable");
  await new Promise((r) => setTimeout(r, 3000));
  ws.send(JSON.stringify({ id: 3, method: "Runtime.evaluate", params: { expression: "1+1", returnByValue: true } }));
  console.log(label, "sent evaluate");
  await new Promise((r) => setTimeout(r, 3000));
  console.log(label, "msgs total", n);
  ws.close();
}
await tryTarget("STREAMLIT", streamlit);
await tryTarget("BIOMNI", page);
console.log("DONE");
process.exit(0);
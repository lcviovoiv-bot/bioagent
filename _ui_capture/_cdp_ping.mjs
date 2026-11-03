console.log("START");
const ENDPOINT = "http://127.0.0.1:9222";
const list = await (await fetch(ENDPOINT + "/json/list")).json();
console.log("tabs", list.length);
const page = list.find((t) => t.type === "page" && (t.url || "").includes("biomni.phylo.bio"));
console.log("page", page && page.url, page && page.id);
if (!page) { process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); setTimeout(() => rej(new Error("ws timeout")), 10000); });
console.log("WS_OPEN");
let id = 0;
function send(method, params = {}) {
  const mid = ++id;
  return new Promise((resolve, reject) => {
    const onmsg = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === mid) { ws.removeEventListener("message", onmsg); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); }
    };
    ws.addEventListener("message", onmsg);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
await send("Runtime.enable");
const url = await send("Runtime.evaluate", { expression: "location.href", returnByValue: true });
console.log("href", url.result && url.result.value);
ws.close();
console.log("DONE");
process.exit(0);
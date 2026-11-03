/**
 * 探针：确认副本 profile 里 biomni 是否仍是登录态
 * node probe_login.mjs
 */

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
const page = list.find((t) => t.type === "page");
if (!page) {
  console.log("NO_PAGE_TARGET");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const handlers = new Map();

await new Promise((res, rej) => {
  ws.addEventListener("open", () => res());
  ws.addEventListener("error", rej);
});

ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve } = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg.result);
  } else if (msg.method && handlers.has(msg.method)) {
    handlers.get(msg.method).forEach((f) => f(msg.params));
  }
});

function send(method, params = {}) {
  const i = ++id;
  return new Promise((resolve) => {
    pending.set(i, { resolve });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}

await send("Page.enable");
await send("Runtime.enable");

for (const route of ["/workbench", "/projects"]) {
  await send("Page.navigate", { url: ORIGIN + route });
  await sleep(5000);
  const r = await send("Runtime.evaluate", {
    expression: `JSON.stringify({
      url: location.href,
      title: document.title,
      text: (document.body.innerText || '').slice(0, 400),
      cookies: document.cookie.length,
      nodes: document.querySelectorAll('*').length
    })`,
    returnByValue: true,
  });
  console.log(route, "→", r.result.value);
}

ws.close();
process.exit(0);

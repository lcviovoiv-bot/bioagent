// 用本机 Chrome 的 CDP 给本地复刻页面截图（验证：NPS 评价条 + 结果栏分栏浏览）
import { writeFileSync, mkdirSync } from "node:fs";

const ENDPOINT = "http://127.0.0.1:9222";
const URL_ = process.argv[2];
const OUT = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(ENDPOINT + "/json/list")).json();
const page = list.find((t) => t.type === "page" && (t.url || "").includes("127.0.0.1"));
if (!page) {
  console.error("no local page target");
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
await new Promise((res, rej) => {
  ws.addEventListener("open", res);
  ws.addEventListener("error", rej);
});
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
await send("Page.navigate", { url: URL_ });
await sleep(7000);

const probe = await send("Runtime.evaluate", {
  expression: `JSON.stringify({
    url: location.href,
    hasNps: /您有多大可能向 BioAgent 推荐/.test(document.body.innerText),
    hasScore10: !!document.querySelector('[aria-label="评分 10"]'),
    folders: Array.from(document.querySelectorAll('[aria-pressed]')).map(e=>e.innerText.trim().replace(/\\s+/g,' ')).slice(0,8),
    bodyHead: document.body.innerText.slice(0,200)
  })`,
  returnByValue: true,
});
console.log(probe.result.value);

const shot = await send("Page.captureScreenshot", { format: "png" });
mkdirSync(OUT.split("/").slice(0, -1).join("/"), { recursive: true });
writeFileSync(OUT, Buffer.from(shot.data, "base64"));
console.log("saved", OUT);
ws.close();

// 设置 cookie 语言并截图，验证双语切换
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const TOKEN = process.argv[2];
const LANG = process.argv[3] || "en";
const URL_ = process.argv[4];
const OUT = process.argv[5];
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
const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.value;

await send("Page.enable");
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Network.setCookie", { name: "zs_session", value: TOKEN, domain: "127.0.0.1", path: "/", httpOnly: true });
await send("Network.setCookie", { name: "bioagent.locale", value: LANG, domain: "127.0.0.1", path: "/" });
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: URL_ });
await sleep(9000);
mkdirSync(dirname(OUT), { recursive: true });
const s = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(OUT, Buffer.from(s.data, "base64"));
const bodyText = await evalJs(`document.body.innerText.slice(0, 600)`);
console.log("TEXT_HEAD:", JSON.stringify(bodyText));
ws.close();

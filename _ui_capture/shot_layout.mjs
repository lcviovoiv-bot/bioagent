// 登录态下截图「布局配置」菜单，确认只剩 4 项
import { writeFileSync, mkdirSync } from "node:fs";

const ENDPOINT = "http://127.0.0.1:9222";
const TOKEN = process.argv[2];
const URL_ = process.argv[3];
const OUTDIR = process.argv[4];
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
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: URL_ });
await sleep(9000);
mkdirSync(OUTDIR, { recursive: true });

const opened = await evalJs(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='布局'); b&&b.click(); return !!b;})()`);
console.log("openedLayout:", opened);
await sleep(800);
const menu = await evalJs(`JSON.stringify([...document.querySelectorAll('[role="menuitemcheckbox"]')].map(e=>e.innerText.trim()))`);
console.log("menu:", menu);
const s = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${OUTDIR}/e_layout_menu.png`, Buffer.from(s.data, "base64"));
ws.close();

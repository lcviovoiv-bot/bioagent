// 登录态下截图本地复刻：结果分栏 + 计算标题旁 ?/通知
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
const shot = async (name) => {
  const s = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${OUTDIR}/${name}.png`, Buffer.from(s.data, "base64"));
};

// 打开 布局 → 勾选 计算
await evalJs(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='布局'); b&&b.click(); return !!b;})()`);
await sleep(800);
const menu = await evalJs(`JSON.stringify([...document.querySelectorAll('[role="menuitemcheckbox"]')].map(e=>e.innerText.trim()))`);
console.log("menu:", menu);
const picked = await evalJs(`(()=>{const it=[...document.querySelectorAll('[role="menuitemcheckbox"]')].find(e=>e.innerText.trim()==='计算'); if(!it) return false; it.click(); return true;})()`);
console.log("pickedCompute:", picked);
await sleep(1000);
await evalJs(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='布局'); b&&b.click(); return true;})()`);
await sleep(700);
const hasCompute = await evalJs(`!!document.querySelector('[aria-label="计算资源说明"]')`);
console.log("computeHeaderBtn:", hasCompute);

// 点开第一个文件夹
const folder = await evalJs(`(()=>{const b=document.querySelector('[aria-pressed]'); if(b){b.click(); return b.innerText.trim().replace(/\\s+/g,' ');} return null;})()`);
console.log("folder:", folder);
await sleep(800);
await shot("b_results_folder");

// 悬停「?」
await evalJs(`(()=>{const b=document.querySelector('[aria-label="计算资源说明"]'); if(!b) return false; const r=b.getBoundingClientRect(); for(const t of ['pointerover','mouseover','mousemove']) b.dispatchEvent(new MouseEvent(t,{bubbles:true,clientX:r.x+7,clientY:r.y+7})); return true;})()`);
await sleep(700);
const helpShown = await evalJs(`!!document.getElementById('compute-help')`);
console.log("helpPopover:", helpShown);
const helpText = await evalJs(`(document.getElementById('compute-help')||{}).innerText || ''`);
console.log("helpTextHead:", helpText.slice(0, 60));
await shot("c_compute_help");

// 点静音
const bellBefore = await evalJs(`(()=>{const b=document.querySelector('[aria-label="启用作业完成的浏览器通知"]')||document.querySelector('[aria-label="关闭作业完成的浏览器通知"]'); return b?b.getAttribute('aria-label'):null;})()`);
await evalJs(`(()=>{const b=document.querySelector('[aria-label="启用作业完成的浏览器通知"]')||document.querySelector('[aria-label="关闭作业完成的浏览器通知"]'); b&&b.click(); return true;})()`);
await sleep(500);
const bellAfter = await evalJs(`(()=>{const b=document.querySelector('[aria-label="启用作业完成的浏览器通知"]')||document.querySelector('[aria-label="关闭作业完成的浏览器通知"]'); return b?b.getAttribute('aria-label'):null;})()`);
console.log("bell:", bellBefore, "->", bellAfter);

const state = await evalJs(`JSON.stringify({
  nps: document.body.innerText.includes('完全不可能'),
  dockWidth: (document.querySelector('[aria-label="隐藏结果"]')?.closest('div.flex-1,div[class*="flex-col"]')||{}).clientWidth || null,
  folders: [...document.querySelectorAll('[aria-pressed]')].map(e=>e.innerText.trim().replace(/\\s+/g,' ')).slice(0,6),
  fileActions: document.querySelectorAll('[aria-label^="下载 "]').length
})`);
console.log("state:", state);
ws.close();

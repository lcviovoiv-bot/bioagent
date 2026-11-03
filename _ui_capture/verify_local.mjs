// 登录态下截图本地复刻：NPS 条、结果分栏、计算标题旁 ?/通知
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
const evalJs = async (expression, awaitPromise = false) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
  return r.result?.value;
};

await send("Page.enable");
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Network.setCookie", { name: "zs_session", value: TOKEN, domain: "127.0.0.1", path: "/", httpOnly: true });
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: URL_ });
await sleep(9000);

mkdirSync(OUTDIR, { recursive: true });
const shot = async (name) => {
  const s = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${OUTDIR}/${name}.png`, Buffer.from(s.data, "base64"));
};

// 1. 打开「布局」→ 勾上「计算」
await evalJs(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='布局'); b&&b.click(); return !!b;})()`);
await sleep(700);
const layoutItems = await evalJs(`JSON.stringify([...document.querySelectorAll('[role="menuitemcheckbox"],[role="menuitem"],label')].map(e=>e.innerText.trim()).slice(0,12))`);
console.log("layoutMenu:", layoutItems);
await evalJs(`(()=>{const it=[...document.querySelectorAll('*')].find(e=>e.children.length===0&&e.innerText.trim()==='计算'); if(it){it.click(); return true;} return false;})()`);
await sleep(1200);
await evalJs(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='布局'); b&&b.click(); return true;})()`);
await sleep(600);
await shot("a_task");

// 2. 结果区：点第一个文件夹，展示分栏内的文件
const folderClicked = await evalJs(`(()=>{const b=[...document.querySelectorAll('[aria-pressed]')][0]; if(b){b.click(); return b.innerText.trim().replace(/\\s+/g,' ');} return null;})()`);
console.log("folder:", folderClicked);
await sleep(900);
await shot("b_results_folder");

// 3. 悬停「?」看资源说明浮层
await evalJs(`(()=>{const b=document.querySelector('[aria-label="计算资源说明"]'); if(!b) return false; const r=b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,clientX:r.x+7,clientY:r.y+7})); return true;})()`);
await sleep(800);
const helpShown = await evalJs(`!!document.getElementById('compute-help')`);
console.log("helpPopover:", helpShown);
await shot("c_compute_help");

const state = await evalJs(`JSON.stringify({
  nps: document.body.innerText.includes('完全不可能'),
  scoreBtns: document.querySelectorAll('[aria-label^="评分 "]').length,
  bell: !!document.querySelector('[aria-label="启用作业完成的浏览器通知"]') || !!document.querySelector('[aria-label="关闭作业完成的浏览器通知"]'),
  folders: [...document.querySelectorAll('[aria-pressed]')].map(e=>e.innerText.trim().replace(/\\s+/g,' ')).slice(0,6),
  fileRows: [...document.querySelectorAll('[aria-label^="下载 "]')].length
})`);
console.log("state:", state);
ws.close();

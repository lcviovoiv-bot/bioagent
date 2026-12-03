// r5-mailto-verify: 验证"在本地化层整句覆盖上游 beta 提示邮箱"在真实浏览器里成立。
//
// 目的（bundle 不动的前提下）：
//   1. zh：整句译成中文；链接 href 与可见文本一起换成 bioagent@mail.grokbot.com；
//      链接后的英文句点转中文句号。
//   2. en：句子保持英文，邮箱同样换掉（品牌元素，不是语言差异）。
//   3. 异步渲染（late=1，首屏 900ms 后才插入）也要被观察器兜住。
//   4. 页面不冻结：Runtime.evaluate 往返 + 截图都远低于 2s，心跳持续增长。
//
// 用法：node scripts/r5-mailto-verify.mjs

import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { extname, join, resolve } from "node:path";

const ROOT = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const FIXTURE_DIR = join(ROOT, "fixtures", process.env.FIXTURE_DIR || "r5-mailto");
const BUNDLE = process.env.BUNDLE || join(ROOT, "evidence", "r5-bundle-mailto.js");
const OUT_JSON = join(ROOT, "evidence", "r5-mailto-verify.json");
const SHOT_DIR = join(ROOT, "evidence");
const HTTP_PORT = Number(process.env.HTTP_PORT || 8793);
const CDP_PORT = Number(process.env.CDP_PORT || 9345);
const PROFILE_DIR = "E:/tmp/r5-mailto-chrome";

const CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const ZH_SENTENCE = "错误可能仍存在。如发现问题，请反馈至";
const EN_SENTENCE = "Errors may remain. Help us improve by reporting issues to";
const BRAND_MAILTO = "mailto:bioagent@mail.grokbot.com";
const BRAND_ADDRESS = "bioagent@mail.grokbot.com";

const ALL_CASES = [
  { locale: "zh", late: false },
  { locale: "zh", late: true },
  { locale: "en", late: false },
  { locale: "en", late: true },
];
const CASES = process.env.ONLY_CASE
  ? ALL_CASES.filter((c) => `${c.locale}/${c.late ? "late" : "sync"}` === process.env.ONLY_CASE)
  : ALL_CASES;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readIfExists(path) {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function startServer() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let body = null;
    if (url.pathname === "/bundle.js") body = await readIfExists(BUNDLE);
    else {
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[\w.-]+$/.test(name)) return res.writeHead(400).end("bad path");
      body = await readIfExists(join(FIXTURE_DIR, name));
    }
    if (!body) return res.writeHead(404).end("not found");
    res.writeHead(200, {
      "content-type": MIME[extname(url.pathname)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  });
  await new Promise((ok, bad) => {
    server.once("error", bad);
    server.listen(HTTP_PORT, "127.0.0.1", ok);
  });
  return server;
}

class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
  }

  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
    });
    return this;
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

function launchChrome() {
  return spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--no-proxy-server",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--window-size=1280,1000",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

async function waitForCdp() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
      if (info.webSocketDebuggerUrl) return info;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error("Chrome CDP 未就绪");
}

function check(locale, late, probe, evalMs, shotBytes, shotMs) {
  const wantSentence = locale === "zh" ? ZH_SENTENCE : EN_SENTENCE;
  const wantTail = locale === "zh" ? "。" : ".";
  const failures = [];
  if (!probe.hasLine) failures.push("beta 提示节点不存在");
  if (probe.sentence !== wantSentence) failures.push(`句子=${JSON.stringify(probe.sentence)} 期望=${JSON.stringify(wantSentence)}`);
  if (probe.linkHref !== BRAND_MAILTO) failures.push(`href=${JSON.stringify(probe.linkHref)}`);
  if (probe.linkText !== BRAND_ADDRESS) failures.push(`链接文本=${JSON.stringify(probe.linkText)}`);
  if (probe.tail !== wantTail) failures.push(`句点=${JSON.stringify(probe.tail)}`);
  if (probe.upstreamLeft !== 0) failures.push(`DOM 内仍残留 upstream 邮箱 ${probe.upstreamLeft} 处`);
  if (locale === "zh" && probe.themeInjected !== true) failures.push("zh 未注入主题样式");
  if (locale === "en" && probe.themeInjected !== false) failures.push("en 不应注入主题样式");
  if (evalMs > 2000) failures.push(`evaluate 往返 ${evalMs}ms 超 2s`);
  if (shotMs > 2000 || shotBytes === 0) failures.push(`截图 ${shotMs}ms / ${shotBytes}B`);
  return { ok: failures.length === 0, failures, late: late };
}

const server = await startServer();
const chrome = launchChrome();
const errors = [];
chrome.stderr.on("data", (buf) => errors.push(String(buf)));

/** 用 /json/new 开一个独立页面：绕开 flatten session 与 navigate 的环境问题。 */
async function openPage(url) {
  console.log("openPage:", url);
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(url)}`, {
    method: "PUT",
    signal: AbortSignal.timeout(5000),
  });
  console.log("openPage status:", res.status);
  const target = await res.json();
  console.log("ws:", target.webSocketDebuggerUrl);
  const cdp = await new CDP(target.webSocketDebuggerUrl.replace("localhost", "127.0.0.1")).open();
  console.log("ws open");
  await cdp.send("Page.enable");
  console.log("page enabled");
  await cdp.send("Runtime.enable");
  console.log("runtime enabled");
  return { cdp, targetId: target.id };
}

async function closePage(targetId) {
  try {
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${targetId}`);
  } catch {
    /* ignore */
  }
}

const withTimeout = (promise, ms, label) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`TIMEOUT ${label} ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

async function probePage(cdp, sessionId) {
  const t0 = Date.now();
  try {
    const r = await withTimeout(
      cdp.send("Runtime.evaluate", { expression: "JSON.stringify(window.__probe())", returnByValue: true }, sessionId),
      6000,
      "Runtime.evaluate",
    );
    return {
      ok: !r.exceptionDetails,
      ms: Date.now() - t0,
      value: r.result?.value ?? null,
      err: r.exceptionDetails?.text ?? null,
    };
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, value: null, err: err.message };
  }
}

async function shoot(cdp, sessionId, file) {
  const t0 = Date.now();
  try {
    const r = await withTimeout(cdp.send("Page.captureScreenshot", { format: "png" }, sessionId), 6000, "captureScreenshot");
    const buffer = Buffer.from(r.data, "base64");
    await writeFile(file, buffer);
    return { ok: true, ms: Date.now() - t0, bytes: buffer.length };
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, bytes: 0, err: err.message };
  }
}

let exitCode = 0;
try {
  const info = await waitForCdp();
  const selfCheck = await fetch(`http://127.0.0.1:${HTTP_PORT}/index.html`).then((r) => r.status);
  console.log(`静态服务自检: HTTP ${selfCheck}`);
  const cdp = await new CDP(info.webSocketDebuggerUrl).open();

  const results = [];
  let index = 0;
  for (const c of CASES) {
    index += 1;
    const url = `http://127.0.0.1:${HTTP_PORT}/index.html?locale=${c.locale}${c.late ? "&late=1" : ""}`;

    const created = await cdp.send("Target.createTarget", { url: "about:blank" });
    const targetId = created.targetId;
    const attached = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = attached.sessionId;
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Page.navigate", { url }, sessionId);

    // late=1 在 900ms 后才插入提示，留足两轮 observer 的时间
    await sleep(2800);

    const evaluated = await probePage(cdp, sessionId);
    const probe = evaluated.ok && evaluated.value ? JSON.parse(evaluated.value) : null;
    const shot = await shoot(cdp, sessionId, join(SHOT_DIR, `r5-mailto-${c.locale}-${c.late ? "late" : "sync"}.png`));

    const frozen = !evaluated.ok;
    const verdict = frozen
      ? { ok: false, failures: [`evaluate 失败/超时: ${evaluated.err ?? "unknown"}`] }
      : check(c.locale, c.late, probe, evaluated.ms, shot.bytes, shot.ms);
    if (!verdict.ok) exitCode = 1;

    results.push({
      case: `${c.locale}/${c.late ? "late" : "sync"}`,
      url,
      frozen,
      evalMs: evaluated.ms,
      shotMs: shot.ms,
      shotBytes: shot.bytes,
      probe,
      ...verdict,
    });
    console.log(
      `[${index}/${CASES.length}] ${c.locale}/${c.late ? "late" : "sync"} ${verdict.ok ? "PASS" : "FAIL"} ` +
        `eval=${evaluated.ms}ms shot=${shot.ms}ms/${shot.bytes}B` +
        (frozen
          ? " 【冻结】"
          : ` sentence=${JSON.stringify(probe?.sentence)} href=${probe?.linkHref} tail=${JSON.stringify(probe?.tail)} ticks=${probe?.report?.ticks}`) +
        (verdict.ok ? "" : ` 失败项: ${verdict.failures.join("; ")}`),
    );

    await cdp.send("Target.closeTarget", { targetId });
  }

  await writeFile(OUT_JSON, JSON.stringify({ at: new Date().toISOString(), results }, null, 2), "utf8");
  console.log(`\n结果写入 ${OUT_JSON}`);
  cdp.close();
} catch (err) {
  exitCode = 1;
  console.error("验证失败:", err);
  if (errors.length) console.error(errors.join("").slice(-1200));
} finally {
  chrome.kill();
  server.close();
}

process.exit(exitCode);

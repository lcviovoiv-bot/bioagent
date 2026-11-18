// r4a-freeze-harness: 本地复现 / 验证 Atlas 中文本地化把主线程冻死。
//
// 结构：本脚本起一个静态服务（fixtures/r4a + 新旧两份 bundle），自己拉起
// headless Chrome，用 CDP 逐个 case 打开页面并采集：
//   - CASE_START / CALL_DONE 控制台时间戳（判断 applyFrameLocalization 是否返回）
//   - Runtime.evaluate 的往返耗时（2 s 上限）
//   - Page.captureScreenshot 的耗时与字节数（2 s 上限）
//   - Target.getTargetInfo 的 title（浏览器进程读取，冻结时仍可读）
//   - 250 ms setInterval 的 tick 数、iframe 内 mutation 总数
//
// 用法：
//   node scripts/r4a-freeze-harness.mjs \
//     --out  evidence/r4a-harness.json \
//     --shots evidence \
//     --old  evidence/r4a-bundle-old.js \
//     --new  evidence/r4a-bundle-new.js
//
// 只用 Node 内置模块与全局 fetch/WebSocket（Node >= 22）。

import { createServer } from "node:http";
import { readFile, writeFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { extname, join, resolve } from "node:path";

const ROOT = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const FIXTURE_DIR = join(ROOT, "fixtures", "r4a");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const OUT_JSON = resolve(arg("out", join(ROOT, "evidence", "r4a-harness.json")));
const SHOT_DIR = resolve(arg("shots", join(ROOT, "evidence")));
const OLD_BUNDLE = resolve(arg("old", join(ROOT, "evidence", "r4a-bundle-old.js")));
const NEW_BUNDLE = resolve(arg("new", join(ROOT, "evidence", "r4a-bundle-new.js")));
const HTTP_PORT = Number(arg("http-port", 8791));
const CDP_PORT = Number(arg("cdp-port", 9333));
const PROFILE_DIR = arg("profile", "E:/tmp/r4a-chrome");
const EVAL_LIMIT_MS = Number(arg("eval-limit", 2000));
const APPLY_LIMIT_MS = Number(arg("apply-limit", 15000));

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
};

// ---------------------------------------------------------------------------
// 静态服务
// ---------------------------------------------------------------------------
async function readIfExists(path) {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let body = null;
      if (url.pathname === "/r4a-bundle-old.js") body = await readIfExists(OLD_BUNDLE);
      else if (url.pathname === "/r4a-bundle-new.js") body = await readIfExists(NEW_BUNDLE);
      else {
        const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
        if (!/^[\w.-]+$/.test(name)) {
          res.writeHead(400).end("bad path");
          return;
        }
        body = await readIfExists(join(FIXTURE_DIR, name));
      }
      if (!body) {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": MIME[extname(url.pathname)] ?? "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(HTTP_PORT, "127.0.0.1", () => resolvePromise(server));
  });
}

// ---------------------------------------------------------------------------
// CDP 客户端（flat session）
// ---------------------------------------------------------------------------
class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
  }

  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
        return;
      }
      if (message.method) for (const listener of this.listeners) listener(message);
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

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`TIMEOUT ${label} ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(predicate, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(50);
  }
  return predicate();
}

// ---------------------------------------------------------------------------
// Chrome 生命周期
// ---------------------------------------------------------------------------
function launchChrome() {
  const candidates = CHROME_CANDIDATES.filter(Boolean);
  const child = spawn(
    candidates[0],
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--window-size=1280,900",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const stderr = [];
  child.stderr.on("data", (chunk) => stderr.push(chunk.toString()));
  return { child, stderr, exe: candidates[0] };
}

async function waitForChrome() {
  const deadline = Date.now() + 20000;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (res.ok) return await res.json();
    } catch (err) {
      lastError = err;
    }
    await sleep(250);
  }
  throw new Error(`Chrome 未就绪: ${lastError?.message ?? "timeout"}`);
}

// ---------------------------------------------------------------------------
// case 执行
// ---------------------------------------------------------------------------
const round = (n) => Math.round(n * 100) / 100;

async function evaluate(cdp, sessionId, expression, timeoutMs = EVAL_LIMIT_MS) {
  const started = performance.now();
  try {
    const result = await withTimeout(
      cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: false }, sessionId),
      timeoutMs,
      "Runtime.evaluate",
    );
    return {
      ok: !result.exceptionDetails,
      ms: round(performance.now() - started),
      value: result.result?.value ?? null,
      exception: result.exceptionDetails?.text ?? null,
    };
  } catch (err) {
    return { ok: false, ms: round(performance.now() - started), value: null, error: err.message };
  }
}

async function capture(cdp, sessionId, file, timeoutMs = EVAL_LIMIT_MS) {
  const started = performance.now();
  try {
    const result = await withTimeout(
      cdp.send("Page.captureScreenshot", { format: "png" }, sessionId),
      timeoutMs,
      "Page.captureScreenshot",
    );
    const buffer = Buffer.from(result.data, "base64");
    await writeFile(file, buffer);
    return { ok: true, ms: round(performance.now() - started), bytes: buffer.length, file };
  } catch (err) {
    return { ok: false, ms: round(performance.now() - started), bytes: 0, error: err.message };
  }
}

async function runCase(cdp, { name, locale, bundle, kick = true }) {
  const url = `http://127.0.0.1:${HTTP_PORT}/index.html?locale=${locale}&bundle=${bundle}${kick ? "" : "&kick=0"}`;
  const record = {
    name,
    locale,
    bundle,
    kick,
    url,
    console: [],
    apply: { done: false, callMs: null },
    probes: {},
    screenshot: null,
    title: null,
    verdict: {},
  };

  const created = await cdp.send("Target.createTarget", { url: "about:blank" });
  const targetId = created.targetId;
  const attached = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const sessionId = attached.sessionId;

  const off = cdp.on((message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === "Runtime.consoleAPICalled") {
      const text = (message.params.args ?? [])
        .map((a) => a.value ?? a.description ?? "")
        .join(" ");
      record.console.push({ t: Date.now(), type: message.params.type, text });
    } else if (message.method === "Runtime.exceptionThrown") {
      record.console.push({
        t: Date.now(),
        type: "exception",
        text: JSON.stringify(message.params.exceptionDetails).slice(0, 400),
      });
    }
  });

  try {
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Page.navigate", { url }, sessionId);

    const applyStart = Date.now();
    const applied = await waitFor(
      () =>
        record.console.some(
          (line) => line.text.startsWith("CALL_DONE") || line.text.startsWith("APPLY_ERROR"),
        ),
      APPLY_LIMIT_MS,
    );
    record.apply.done = applied;
    record.apply.waitMs = Date.now() - applyStart;
    const doneLine = record.console.find((line) => line.text.startsWith("CALL_DONE"));
    if (doneLine) {
      const parsed = JSON.parse(doneLine.text.slice("CALL_DONE".length));
      record.apply.callMs = parsed.callMs;
    }

    // 冻结时下面的 evaluate 会超时；这就是判据本身。
    await sleep(300);
    record.probes.at300 = await evaluate(cdp, sessionId, "JSON.stringify(window.__probe())");
    await sleep(2200);
    record.probes.at2500 = await evaluate(cdp, sessionId, "JSON.stringify(window.__probe())");

    record.screenshot = await capture(cdp, sessionId, join(SHOT_DIR, `r4a-${name}.png`));

    const info = await withTimeout(cdp.send("Target.getTargetInfo", { targetId }), 2000, "Target.getTargetInfo");
    record.title = info.targetInfo.title;

    const p1 = record.probes.at300?.value ? JSON.parse(record.probes.at300.value) : null;
    const p2 = record.probes.at2500?.value ? JSON.parse(record.probes.at2500.value) : null;
    record.verdict = {
      applyReturned: record.apply.done,
      callMs: record.apply.callMs,
      evaluateAt300: record.probes.at300.ok,
      evaluateAt2500: record.probes.at2500.ok,
      evaluateMsAt2500: record.probes.at2500.ms,
      screenshotOk: record.screenshot.ok,
      screenshotMs: record.screenshot.ms,
      screenshotBytes: record.screenshot.bytes,
      title: record.title,
      ticks: p2?.report?.ticks ?? null,
      mutationsAt300: p1?.frame?.mutations ?? null,
      mutationsAt2500: p2?.frame?.mutations ?? null,
      converged: p1 && p2 ? p1.frame.mutations === p2.frame.mutations : null,
      cjkNodes: p2?.frame?.cjkNodes ?? null,
      rows: p2?.frame?.rows ?? null,
      brandOccurrences: p2?.frame?.brandOccurrences ?? null,
      themeInjected: p2?.frame?.themeInjected ?? null,
      frameElements: p2?.frame?.elements ?? null,
      frozen:
        !record.apply.done ||
        !record.probes.at300.ok ||
        !record.probes.at2500.ok ||
        !record.screenshot.ok,
    };
  } finally {
    off();
    try {
      await withTimeout(cdp.send("Target.closeTarget", { targetId }), 5000, "Target.closeTarget");
    } catch {
      /* 渲染进程已僵死时 close 可能超时，忽略 */
    }
  }

  return record;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const summary = { startedAt: new Date().toISOString(), chrome: null, httpPort: HTTP_PORT, cdpPort: CDP_PORT, cases: {}, comparisons: {} };
  for (const [label, path] of [["old", OLD_BUNDLE], ["new", NEW_BUNDLE]]) {
    const info = await stat(path).catch(() => null);
    if (!info) throw new Error(`缺少 bundle: ${path}`);
    summary[`bundle_${label}`] = { path, bytes: info.size };
  }

  const server = await startStaticServer();
  const { child, stderr, exe } = launchChrome();
  summary.chrome = { exe, profile: PROFILE_DIR };

  try {
    const version = await waitForChrome();
    summary.chrome.browser = version.Browser;
    const cdp = await new CDP(version.webSocketDebuggerUrl).open();

    const cases = [
      { name: "old-zh", locale: "zh", bundle: "old" },
      { name: "old-zh-nokick", locale: "zh", bundle: "old", kick: false },
      { name: "old-en", locale: "en", bundle: "old" },
      { name: "new-zh", locale: "zh", bundle: "new" },
      { name: "new-en", locale: "en", bundle: "new" },
    ];
    for (const spec of cases) {
      process.stdout.write(`case ${spec.name} ... `);
      const record = await runCase(cdp, spec);
      summary.cases[spec.name] = record;
      console.log(
        `applyDone=${record.verdict.applyReturned} callMs=${record.verdict.callMs} ` +
          `eval=${record.verdict.evaluateAt2500} shot=${record.verdict.screenshotBytes}B frozen=${record.verdict.frozen}`,
      );
    }

    cdp.close();
  } finally {
    child.kill();
    await new Promise((r) => server.close(r));
    if (stderr.length) summary.chrome.stderrTail = stderr.join("").slice(-2000);
  }

  const { "old-zh": oldZh, "old-zh-nokick": oldZhNoKick, "old-en": oldEn, "new-zh": newZh, "new-en": newEn } =
    summary.cases;
  summary.comparisons = {
    freezeReproduced: oldZh.verdict.frozen === true,
    // 对照：同样旧代码、同样 locale，只是不注入"应用挂载后继续渲染"的 mutation，
    // 则不会冻结 —— 说明死循环由 observer 自触发，而不是首轮翻译本身。
    freezeNeedsObservedMutation: oldZhNoKick.verdict.frozen === false,
    oldEnHealthy: oldEn.verdict.frozen === false,
    newZhHealthy: newZh.verdict.frozen === false,
    newEnHealthy: newEn.verdict.frozen === false,
    newZhConverged: newZh.verdict.converged === true,
    newZhCallMs: newZh.verdict.callMs,
    newEnCallMs: newEn.verdict.callMs,
    newZhEvaluateMs: newZh.verdict.evaluateMsAt2500,
    newEnEvaluateMs: newEn.verdict.evaluateMsAt2500,
    evalRatioZhVsEn:
      newZh.verdict.evaluateMsAt2500 && newEn.verdict.evaluateMsAt2500
        ? round(newZh.verdict.evaluateMsAt2500 / Math.max(newEn.verdict.evaluateMsAt2500, 0.01))
        : null,
    newZhScreenshotMs: newZh.verdict.screenshotMs,
    newEnScreenshotMs: newEn.verdict.screenshotMs,
    newZhMutations: newZh.verdict.mutationsAt2500,
    newEnMutations: newEn.verdict.mutationsAt2500,
    rowsEqual: newZh.verdict.rows === newEn.verdict.rows,
    brandEqual: newZh.verdict.brandOccurrences === newEn.verdict.brandOccurrences,
    pass:
      oldZh.verdict.frozen === true &&
      oldZhNoKick.verdict.frozen === false &&
      oldEn.verdict.frozen === false &&
      newZh.verdict.frozen === false &&
      newEn.verdict.frozen === false &&
      newZh.verdict.converged === true &&
      newZh.verdict.evaluateMsAt2500 < EVAL_LIMIT_MS &&
      newEn.verdict.evaluateMsAt2500 < EVAL_LIMIT_MS &&
      newZh.verdict.screenshotMs < EVAL_LIMIT_MS &&
      newEn.verdict.screenshotMs < EVAL_LIMIT_MS &&
      newZh.verdict.rows === newEn.verdict.rows,
  };

  summary.finishedAt = new Date().toISOString();
  await writeFile(OUT_JSON, JSON.stringify(summary, null, 2));
  console.log(`\nwrote ${OUT_JSON}`);
  console.log(`PASS=${summary.comparisons.pass}`);
}

await main();

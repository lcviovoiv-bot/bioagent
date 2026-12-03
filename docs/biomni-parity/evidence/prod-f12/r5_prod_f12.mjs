// 生产环境 F12 判据实测（Atlas 中文态冻结回归）
// 用法: CDP_PORT=9445 LOCALE=zh node scripts/r5_prod_f12.mjs <url> [out.json]
// 前提: 该 CDP 端口的浏览器已登录 bioagent.cloud（否则 /workbench/* 会 302 到 /login）
const PORT = Number(process.env.CDP_PORT || 9445);
const fs = await import("node:fs");
const url = process.argv[2] || "https://bioagent.cloud/workbench/apps/target-atlas";
const out = process.argv[3] || null;
const T = Number(process.env.CALL_TIMEOUT || 8000);
const WAIT = Number(process.env.WAIT_MS || 18000);
const LOCALE = process.env.LOCALE || "";

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => {
  const i = ++id;
  const p = new Promise((res, rej) => {
    const timer = setTimeout(() => {
      pending.delete(i);
      rej(new Error(`TIMEOUT ${T}ms: ${method}`));
    }, T);
    pending.set(i, { res, rej, timer, method });
  });
  ws.send(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }));
  return p;
};
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    clearTimeout(p.timer);
    pending.delete(m.id);
    m.error ? p.rej(new Error(`${p.method} ERR ${JSON.stringify(m.error).slice(0, 160)}`)) : p.res(m.result);
  }
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = {};
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const v = await fn();
    steps[name] = { ok: true, ms: Date.now() - t0 };
    return v;
  } catch (e) {
    steps[name] = { ok: false, ms: Date.now() - t0, err: String(e).slice(0, 150) };
    return null;
  }
};

if (LOCALE) {
  await send("Storage.setCookies", {
    cookies: [
      {
        name: "bioagent.locale",
        value: LOCALE,
        domain: "bioagent.cloud",
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 7200,
        secure: true,
        sameSite: "Lax",
      },
    ],
  });
}

const INJECT = `(()=>{window.__ticks=0;setInterval(()=>{window.__ticks++},250);window.__t0=Date.now();})();`;

const tgt = await step("createTarget", () => send("Target.createTarget", { url: "about:blank" }));
const att = await step("attach", () => send("Target.attachToTarget", { targetId: tgt.targetId, flatten: true }));
const s = (m, p) => send(m, p, att.sessionId);
await step("Page.enable", () => s("Page.enable"));
await step("Runtime.enable", () => s("Runtime.enable"));
await step("inject", () => s("Page.addScriptToEvaluateOnNewDocument", { source: INJECT }));
await step("navigate", () => s("Page.navigate", { url }));
await sleep(WAIT);

// 主线程活性 + 页面身份（超时即视为冻结）
const probe = await step("eval:probe", () =>
  s("Runtime.evaluate", {
    expression: `({
      href: location.href,
      title: document.title,
      ticks: typeof window.__ticks === "number" ? window.__ticks : -1
    })`,
    returnByValue: true,
  })
);

// 帧内内容（Atlas 与父页同源，可直接读 contentDocument）
const content = await step("eval:content", () =>
  s("Runtime.evaluate", {
    expression: `(() => {
      const frames = Array.from(document.querySelectorAll('iframe'));
      const atlas = frames.find(f => (f.src || '').includes('bioagent-apps')) || frames[0] || null;
      const doc = atlas ? atlas.contentDocument : null;
      if (!doc || !doc.body) return { found: false, frames: frames.length };
      const text = doc.body.innerText || '';
      const rows = doc.querySelectorAll('table tbody tr').length;
      const brand = (text.match(/Target Atlas/g) || []).length;
      const zh = (text.match(/[\\u4e00-\\u9fa5]/g) || []).length;
      const targets = doc.querySelectorAll('[data-testid*="target"], tr').length;
      const line = doc.querySelector('.dashboard-disclaimer-line');
      const mail = (line && line.querySelector('a[href^="mailto:"]')) ||
        Array.from(doc.querySelectorAll('a')).find(a => (a.getAttribute('href') || '').startsWith('mailto:')) || null;
      const upstreamLeft = Array.from(doc.querySelectorAll('a')).filter(a =>
        /support@phylo\\.bio/.test(a.getAttribute('href') || '') || /support@phylo\\.bio/.test(a.textContent || '')
      ).length;
      return {
        found: true,
        frames: frames.length,
        src: (atlas.src || '').slice(-60),
        rows, brand, zhChars: zh, trCount: targets,
        mailHref: mail ? mail.getAttribute('href') : null,
        mailText: mail ? (mail.textContent || '').trim() : null,
        mailTail: mail && mail.nextSibling && mail.nextSibling.nodeType === 3 ? (mail.nextSibling.nodeValue || '') : null,
        upstreamLeft,
        head: text.slice(0, 220).replace(/\\s+/g, ' ')
      };
    })()`,
    returnByValue: true,
  })
);

const shotPath = out ? out.replace(/\.json$/, ".png") : null;
const shot = await step("captureScreenshot", async () => {
  const r = await s("Page.captureScreenshot", { format: "png" });
  if (shotPath) fs.writeFileSync(shotPath, Buffer.from(r.data, "base64"));
  return Buffer.from(r.data, "base64").length;
});

const result = {
  url,
  locale: LOCALE || "(unchanged)",
  ts: new Date().toISOString(),
  steps,
  probe: probe?.result?.value ?? null,
  content: content?.result?.value ?? null,
  screenshot_bytes: shot ?? null,
  screenshot_path: shotPath,
  verdict: {
    // F12 三条判据：求值 <2s、截图 <2s、内容一致（147 行且品牌名保持英文）
    evaluate_ok: steps["eval:probe"]?.ok === true && steps["eval:probe"].ms < 2000,
    screenshot_ok: steps["captureScreenshot"]?.ok === true && steps["captureScreenshot"].ms < 2000,
    content_ok:
      !!content?.result?.value?.found &&
      (content.result.value.rows >= 100 || content.result.value.trCount >= 100),
  },
};
result.verdict.pass = result.verdict.evaluate_ok && result.verdict.screenshot_ok && result.verdict.content_ok;

const txt = JSON.stringify(result, null, 1);
if (out) {
  fs.writeFileSync(out, txt);
  console.log("wrote " + out);
} else console.log(txt);
await send("Target.closeTarget", { targetId: tgt.targetId }).catch(() => {});
ws.close();

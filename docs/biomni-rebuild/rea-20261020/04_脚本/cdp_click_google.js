// CDP 助手：在 signin.phylo.bio 页面上自动点击「使用 Google 继续」
// 用法: node cdp_click_google.js [endpoint]
const WebSocket = require("ws");
const EP = process.argv[2] || "http://127.0.0.1:9333";

(async () => {
  // 1) 找 signin 页 target
  const list = await fetch(`${EP}/json/list`).then(r => r.json());
  const page = list.find(t => t.type === "page" && t.url.includes("signin.phylo.bio"));
  if (!page) {
    // 也可能已经在 biomni（会话有效）
    const biomni = list.find(t => t.type === "page" && t.url.includes("biomni.phylo.bio") && !t.url.includes("signin"));
    if (biomni) { console.log("ALREADY_AUTHED: " + biomni.url); process.exit(0); }
    console.log("NO_SIGNIN_PAGE");
    list.filter(t => t.type === "page").forEach(t => console.log("  page: " + t.url.slice(0, 100)));
    process.exit(1);
  }
  console.log("signin target: " + page.id);

  // 2) 连 WS 执行点击
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  let msgId = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.on("message", raw => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  });
  await new Promise(res => ws.once("open", res));

  await send("Runtime.enable");
  // 找 Google 登录链接并直接导航
  const r = await send("Runtime.evaluate", {
    expression: `(() => {
      const links = [...document.querySelectorAll('a[href*="GoogleOAuth"], a[href*="google"], button');
      for (const el of links) {
        const txt = (el.textContent || "") + (el.getAttribute("aria-label") || "");
        if (/google/i.test(txt) && el.href) return el.href;
      }
      const g = [...document.querySelectorAll('a')].find(a => /google/i.test(a.textContent || ""));
      return g ? g.href : null;
    })()`,
    returnByValue: true,
  });
  const href = r && r.result && r.result.value;
  if (!href) { console.log("NO_GOOGLE_LINK_FOUND"); ws.close(); process.exit(1); }
  console.log("google login url: " + href.slice(0, 120));
  await send("Page.navigate", { url: href }).catch(() => {});
  setTimeout(() => { ws.close(); process.exit(0); }, 1500);
})().catch(e => { console.error("ERR: " + e.message); process.exit(1); });

/**
 * Biomni 页面快照脚本（在已登录的生物页面控制台里跑，每个页面跑一次）
 *
 * 用法：
 *  1. 在 Chrome 里打开 biomni 的目标页面，等界面完全渲染好
 *  2. F12 → Console → 把本文件全部内容粘贴进去 → 回车
 *  3. 会自动下载一个 <路由名>.json，把它放进 D:\Bioserver\_ui_capture\pages\
 *
 * 导出内容：渲染后的完整 DOM、所有可读样式表、:root 设计变量、字体清单。
 * 只读，不改动站点任何数据。
 */
(async () => {
  const cssProps = [
    "font", "font-family", "font-size", "font-weight", "line-height", "letter-spacing",
    "color", "background-color", "border", "border-radius", "box-shadow",
    "padding", "margin", "display", "flex-direction", "align-items", "justify-content",
    "gap", "width", "height", "max-width", "min-height", "overflow", "position",
  ];

  const snapshotStyles = (el) => {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of cssProps) out[p] = cs.getPropertyValue(p);
    return out;
  };

  const nodeInfo = (el) => el ? {
    tag: el.tagName,
    id: el.id || undefined,
    cls: typeof el.className === "string" ? el.className : undefined,
    rect: el.getBoundingClientRect().toJSON(),
    text: (el.innerText || "").trim().slice(0, 160),
    styles: snapshotStyles(el),
  } : null;

  // 关键区域采样：侧栏 / 顶栏 / 主区 / 输入框 / 列表项 / 按钮
  const probes = {};
  const probeSelectors = {
    aside: "aside, [class*=sidebar]",
    header: "header, [class*=topbar], [class*=header]",
    main: "main, [class*=main]",
    textarea: "textarea, [contenteditable=true]",
    buttons: "button",
    navItems: "nav a, nav button, [class*=nav] a",
    listItems: "li, [class*=item]",
  };
  for (const [k, sel] of Object.entries(probeSelectors)) {
    probes[k] = [...document.querySelectorAll(sel)].slice(0, 8).map(nodeInfo);
  }

  const sheetText = [...document.styleSheets].map((s) => {
    try { return [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { return ""; }
  }).join("\n");

  const rootVars = {};
  const cs = getComputedStyle(document.documentElement);
  for (const name of cs) if (name.startsWith("--")) rootVars[name] = cs.getPropertyValue(name);

  const data = {
    capturedAt: new Date().toISOString(),
    url: location.href,
    title: document.title,
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    rootVars,
    fonts: [...document.fonts].map((f) => ({ family: f.family, weight: f.weight, style: f.style, status: f.status })),
    probes,
    styleSheets: sheetText,
    html: "<!doctype html>\n" + document.documentElement.outerHTML,
  };

  const name = (location.pathname.replace(/[^\w]+/g, "_") || "root").replace(/^_|_$/g, "");
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.json`;
  a.click();
  console.log("[snapshot] 已导出", name + ".json", "DOM", data.html.length, "样式", sheetText.length);
})();

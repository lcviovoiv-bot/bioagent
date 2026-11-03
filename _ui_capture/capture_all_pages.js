/* ==========================================================================
 * Biomni 全站页面采集器 —— 一次性抓完所有页面（渲染后的 DOM）
 *
 * 用法：
 *   1. 用已登录 biomni.phylo.bio 的 Chrome 打开任意 biomni 页面
 *   2. F12 → Console → 粘贴本文件全文 → 回车
 *   3. 等控制台打印「已完成」，会自动下载一个 biomni_pages_<时间>.json
 *   4. 把那个 json 丢进 D:\Bioserver\_ui_capture\pages\ 即可
 *
 * 原理：同源 iframe 里加载每个路由（浏览器自己渲染 + 带登录 cookie），
 *       再读 iframe.contentDocument 拿渲染后的完整 DOM。
 *       比逐页 Ctrl+S 快，且一个文件装完。
 *
 * 想中途停：控制台执行 window.__capStop = true
 * ========================================================================== */
(function () {
  "use strict";

  var ORIGIN = location.origin;
  var MAX_PAGES = 120;         // 安全上限（你说 55 页，留足余量）
  var WAIT_MS = 2600;          // 每页等待渲染
  var VIEW_W = 1680;           // iframe 视口宽，贴近真实桌面
  var VIEW_H = 1050;

  // 起点：你当前所在的页面 + 已知核心路由；脚本会自动顺着页面里的 <a href> 继续扩展
  var SEEDS = [location.pathname, "/", "/projects", "/workbench"];

  var seen = new Set();
  var queue = [];
  var pages = [];
  var failures = [];

  window.__capStop = false;

  function norm(href) {
    try {
      var u = new URL(href, ORIGIN);
      if (u.origin !== ORIGIN) return null;
      var p = u.pathname.replace(/\/+$/, "") || "/";
      // 跳过静态资源 / 接口 / 已带查询的（避免无限展开）
      if (/^\/(_next|api|static|assets|favicon)/.test(p)) return null;
      if (/\.(js|css|png|jpg|jpeg|svg|webp|ico|woff2?|map|json|txt|pdf)$/i.test(p)) return null;
      return p;
    } catch (e) {
      return null;
    }
  }

  function enqueue(path) {
    if (!path || seen.has(path) || queue.length + pages.length >= MAX_PAGES) return;
    seen.add(path);
    queue.push(path);
  }

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  // 在 iframe 里加载一个路由，返回渲染后的 document
  function loadRoute(path) {
    return new Promise(function (resolve, reject) {
      var f = document.createElement("iframe");
      f.style.cssText =
        "position:fixed;left:-10000px;top:0;width:" +
        VIEW_W +
        "px;height:" +
        VIEW_H +
        "px;border:0;opacity:0;pointer-events:none;z-index:-1";
      var done = false;

      function finish(ok, payload) {
        if (done) return;
        done = true;
        try {
          resolve(payload);
        } catch (e) {
          /* noop */
        }
        setTimeout(function () {
          try {
            f.remove();
          } catch (e) {}
        }, 150);
      }

      f.onload = function () {
        // 给 React 一点时间把 RSC 跑完、图表/组件挂载
        setTimeout(function () {
          try {
            var doc = f.contentDocument;
            if (!doc) return finish(false, { error: "no-content-document" });
            finish(true, { doc: doc, realPath: f.contentWindow.location.pathname });
          } catch (e) {
            finish(false, { error: String(e && e.message ? e.message : e) });
          }
        }, WAIT_MS);
      };

      f.onerror = function () {
        finish(false, { error: "iframe-error" });
      };

      setTimeout(function () {
        if (!done) finish(false, { error: "timeout" });
      }, WAIT_MS + 12000);

      f.src = ORIGIN + path;
      document.body.appendChild(f);
    });
  }

  function collect(doc, path, realPath) {
    // 顺着页面内的链接扩展队列
    var links = doc.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      var p = norm(links[i].getAttribute("href"));
      if (p) enqueue(p);
    }

    var rootStyles = getComputedStyle(doc.documentElement);
    var vars = {};
    ["background", "foreground", "primary", "sidebar", "radius", "font-sans"].forEach(function (k) {
      vars[k] = rootStyles.getPropertyValue("--" + k).trim();
    });

    return {
      path: path,
      realPath: realPath || path,
      url: ORIGIN + (realPath || path),
      title: doc.title || "",
      h1: (doc.querySelector("h1") || {}).textContent || "",
      // 渲染后的完整 DOM —— 这才是复刻要的东西
      html: doc.documentElement.outerHTML,
      // 页面实际用到的样式表（存档时一起带上）
      stylesheets: Array.prototype.map
        .call(doc.querySelectorAll('link[rel="stylesheet"]'), function (l) {
          return l.getAttribute("href");
        })
        .filter(Boolean),
      rootVars: vars,
      nodeCount: doc.querySelectorAll("*").length,
      classCount: doc.querySelectorAll("[class]").length,
    };
  }

  function download(name, text) {
    var blob = new Blob([text], { type: "application/json;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 4000);
  }

  async function main() {
    console.log("%c[Biomni 采集] 开始", "color:#6b8e23;font-weight:bold");

    // 先把「当前这个已登录页面」的链接吃进来 —— 最可靠的导航来源
    var here = document.querySelectorAll("a[href]");
    for (var i = 0; i < here.length; i++) {
      enqueue(norm(here[i].getAttribute("href")));
    }
    console.log("[起始页] " + location.pathname + " 发现链接 " + here.length + " 条");

    SEEDS.forEach(function (s) {
      enqueue(norm(s));
    });

    var idx = 0;
    while (queue.length && pages.length < MAX_PAGES && !window.__capStop) {
      var path = queue.shift();
      idx++;
      console.log(
        "%c[" + idx + "] " + path + " …（已收 " + pages.length + "，队列 " + queue.length + "）",
        "color:#888"
      );
      try {
        var r = await loadRoute(path);
        if (!r.doc) {
          failures.push({ path: path, error: r.error });
          console.warn("[跳过] " + path + " → " + r.error + "（若是 no-content-document，说明站点禁了 iframe，改用 CDP 方案）");
        } else {
          var rec = collect(r.doc, path, r.realPath);
          pages.push(rec);
          console.log(
            "   ✓ " + (rec.title || "(无标题)") + "  nodes=" + rec.nodeCount + " class=" + rec.classCount
          );
        }
      } catch (e) {
        failures.push({ path: path, error: String(e) });
      }
      await sleep(280);
    }

    var out = {
      capturedAt: new Date().toISOString(),
      origin: ORIGIN,
      viewport: { width: VIEW_W, height: VIEW_H },
      total: pages.length,
      pages: pages,
      failures: failures,
    };

    var json = JSON.stringify(out);
    window.__capResult = out; // 万一下载被拦，可在控制台 copy(JSON.stringify(window.__capResult)) 兜底
    var mb = (json.length / 1048576).toFixed(1);
    console.log(
      "%c[Biomni 采集] 完成：" + pages.length + " 页，" + mb + " MB，失败 " + failures.length,
      "color:#2e7d32;font-weight:bold"
    );
    if (failures.length) console.table(failures);

    if (pages.length === 0) {
      console.error("一页都没抓到 —— 站点很可能设置了 X-Frame-Options/CSP，请改用 CDP 方案（start_debug_chrome.bat）");
      return;
    }

    var stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    download("biomni_pages_" + stamp + ".json", json);
    console.log("已触发下载：biomni_pages_" + stamp + ".json（若浏览器拦截多文件下载请点允许）");
  }

  main();
})();

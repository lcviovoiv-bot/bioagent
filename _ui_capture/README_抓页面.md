# 把全部页面一次性交给我

实测结论：`biomni.phylo.bio` **没有** `X-Frame-Options` / `CSP` 限制，同源 iframe 可以完整渲染，
所以用下面**方式 B** 一次粘贴就能把整站抓完，不用重启浏览器、不用重新登录。

---

## 方式 B —— 一次粘贴（推荐，约 3 分钟）

1. 用你**已登录**的 Chrome，打开 biomni 里任意一个页面（工作台最好）
2. `F12` → `Console`
   - 如果提示「不允许粘贴」，先在输入框敲 `allow pasting` 回车，再粘
3. 粘贴 `D:\Bioserver\_ui_capture\capture_all_pages.js` 的**全文**，回车
4. 控制台会逐页打印进度（`[3] /projects … ✓ 标题 nodes=… class=…`）
5. 跑完自动下载 `biomni_pages_<日期>.json` —— 把这一个文件丢进
   `D:\Bioserver\_ui_capture\pages\` 即可

**它会自动做的事**

- 从你**当前所在页面**开始，顺着页面里所有 `<a href>` 递归发现路由（我不需要你提供清单）
- 每页在同源 iframe 里真实渲染 2.6 秒后再读 `contentDocument`，
  拿到的是**渲染后的完整 DOM**（不是空壳）
- 每页同时记录：标题、`h1`、样式表清单、`:root` 设计令牌、节点数/带 class 节点数
- 一个文件装完所有页；万一下载被浏览器拦，控制台执行
  `copy(JSON.stringify(window.__capResult))` 再手动存

**中途想停**：控制台执行 `window.__capStop = true`

**注意**：不要切走标签页（后台标签的定时器会被节流，变慢但不会失败）。

---

## 方式 A —— 挂调试端口，我全程接管（拿得到截图）

只有在方式 B 报 `no-content-document`（被拦）时才需要。

1. 双击 `start_debug_chrome.bat` → 等它复制配置并启动新 Chrome
2. **在新窗口里登录一次 biomni**（副本里的旧登录态已过期，必须重新登）
3. 回来说「好了」，我跑 `node cdp_capture.mjs` 自动遍历
4. 产出 `pages/<slug>.html` + `pages/<slug>.png`（**带截图**）+ `index.json`

---

## 抓不到的页面 → 把 URL 给我

链接里没有的页面（必须点某条数据才出现的，比如某个 job 详情、某个 session 详情），
脚本发现不了。把那几页 URL 发我，我加进 `SEEDS` 重跑。

---

## 文件清单

| 文件 | 用途 |
|---|---|
| `capture_all_pages.js` | **方式 B**：粘进 Console 的一体化采集脚本 |
| `start_debug_chrome.bat` | 方式 A：起带 9222 调试端口的独立 Chrome |
| `cdp_capture.mjs` | 方式 A：CDP 采集器，带截图（`node cdp_capture.mjs`） |
| `probe_login.mjs` | 调试用：探测副本 profile 的登录态 |
| `dump_page.js` | 旧版单页导出（已被取代） |
| `dom_tree.txt` | 从 `Biomni Lab.html` 抽出的 DOM 树（工作台复刻依据） |

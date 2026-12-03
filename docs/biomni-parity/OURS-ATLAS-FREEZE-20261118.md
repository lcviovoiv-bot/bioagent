# 我方 Target Atlas 中文态冻结：根因定位到一行自映射词条（2026-11-18）

> 上一轮并行线结论：我方 `/workbench/apps/target-atlas` 「渲染进程死锁，3 次复现，截图拿不到」。
> 本轮把它拆开验证，得到三个结论：**是真 P0，但只在中文 locale；英文 locale 完全正常（有截图，147 靶点全部渲染）；根因是本地化词表里一条 `"Target Atlas": "Target Atlas"` 自映射 + 无条件赋值 + `characterData` 观察器。**

---

## 1. 结论（五条）

| # | 结论 | 证据 |
|---|---|---|
| 1 | 中文 locale 下，`/workbench/apps/target-atlas` 主线程**真的不可用**：连 250 ms 的 `setInterval` 都跑不了，`document.title` 13 秒内停在初始值「应用」 | `ours-atlas-mutation-zh2-20261118.json` |
| 2 | 英文 locale 下**完全正常**：`Runtime.evaluate` 1 ms 返回、`Page.captureScreenshot` 403 ms 成功（190,364 B），界面渲染出 **147 个靶点**的完整表格（APP 0.87 / PSEN1 0.85 / PSEN2 0.81 / APOE 0.76…），与上游 AD 的 147 行一致 | `ours-atlas-verdict-20261118.png`、`ours-atlas-verdict-20261118.json` |
| 3 | 中文 + MJFF **正常**（2 ms 求值、221 个中文字符、40 控件），所以不是"中文一律炸"，是 Atlas 特有 | `ours-mjff-locale-zh-20261118.json` |
| 4 | 冻结点稳定落在 `applyFrameLocalization` 内部的 `d()`（两次独立打断都在 line 7 / col 369，函数名 `d`） | `ours-atlas-freeze-probe2/4-20261118.json`、`frozen-script-i18n-20261118.js` |
| 5 | 根因是**自触发死循环**：词表 135 条里有且只有 1 条自映射 `"Target Atlas": "Target Atlas"`；`d()` 对该键做 `nodeValue = 同值赋值`，DOM 规范下同值赋值**仍产生 `characterData` mutation record**，观察器回调再跑 `d()`，再次赋值 → 无限循环 | §4 |

一句话：**给品牌名留的"不翻译"占位词条，被实现成了"赋值成同值"，正好把 MutationObserver 变成了永动机。**

---

## 2. 四组对照实验

同一台浏览器、同一份已登录 profile、同一页面路径，只改 `bioagent.locale` cookie。

| # | locale | 应用 | `Runtime.evaluate` | 截图 | 主线程 | 判定 |
|---|---|---|---:|---|---|---|
| A | `en` | target-atlas | 1 ms ✅ | 190,364 B ✅ | 活跃（250 ms 定时器 13 s 内 52 次） | **正常** |
| B | `zh` | target-atlas | 8–12 s 超时 ❌ | 超时 ❌ | **死锁**（定时器 0 次，title 停在「应用」） | **P0** |
| C | `zh` | mjff | 1 ms ✅ | 187,696 B ✅ | 活跃（定时器 51 次） | **正常**（界面已中文化） |
| D | `en` | mjff | 未测 | — | — | — |

A 组截图（`ours-atlas-verdict-20261118.png`）实际画面：左侧 BioAgent 会话面板 + 右侧 Target Atlas iframe，标题行 `Target Atlas — Alzheimer's Disease 147 targets`，控件 `Column Weights`、`2×2 View`、`Disease: Alzheimer's Disease`、`Protein Class: All`、`1-100 of 147 targets`、`Prev / Page 1/2`，表格 100 行可见（APP 0.87、PSEN1 0.85、PSEN2 0.81、APOE 0.76、SORL1 0.73、ABCA7 0.71…）。

> 这条同时把我方 Atlas 的**数据面**判清了：147 行、列结构（Target Properties / Genetics / Expression）、权重列、分页都在，与上游 AD 一致。**不是数据缺失，也不是壳没搭起来。**

---

## 3. 定位过程：从"死锁"到具体一行

### 3.1 先用 CDP 打断，拿到调用栈

`Debugger.pause` 在死循环里能强行中断。两次独立复现都停在同一处：

```
帧 0: d        line 7, col 369
帧 1: (anonymous) line 7, col 976
```

脚本 `Debugger.getScriptSource` 导出整段 chunk（26,588 字符），`grep applyFrameLocalization` 命中 1 处。

### 3.2 混淆后的原样代码（关键部分）

```js
let s = { "Column Weights":"列权重", "Target profile":"靶点档案", …,
          "Target Atlas":"Target Atlas",            // ← 词表里唯一一条自映射
          "Alzheimer's Disease Therapeutic Target Prioritization":"…" };

function d(e){                                     // e = iframe 的 document
  let t = new Map(Object.entries(s).filter(([k]) => k.length > 1)),
      r = e.createTreeWalker(e.body ?? e.documentElement, NodeFilter.SHOW_TEXT),
      n = [];
  for (; r.nextNode();) n.push(r.currentNode);
  for (let e of n) {                               // ① 文本节点
    let r = e.nodeValue ?? "", n = r.trim();
    if (!n) continue;
    let a = t.get(n);
    a && (e.nodeValue = r.replace(n, a))            // ← 同值也赋值
  }
  let a = ["placeholder","title","aria-label","alt"];
  for (let r of Array.from(e.querySelectorAll("*")))      // ② 6,026 元素 × 4 属性
    for (let k of a) { let n = r.getAttribute(k); if (!n) continue;
      let v = t.get(n.trim()); v && r.setAttribute(k, v) }
  for (let r of Array.from(e.querySelectorAll("option")))  // ③ 34 个 option
    { let k = (r.textContent ?? "").trim(), v = t.get(k); v && (r.textContent = v) }
}

function applyFrameLocalization(e, t){             // e = iframe, t = 'zh' | 'en'
  let r = e?.contentDocument, n = e?.contentWindow;
  if (!r) return;
  if (t === "en") { /* 移除样式 + disconnect observer */ return }
  if (!r.getElementById("bioagent-atlas-theme")) { /* 注入 hue-rotate 样式 */ }
  if (d(r), n && !n.__bioagentAtlasObserver && r.body) {
    let o = new MutationObserver(() => d(r));       // ← 回调里无条件再跑 d
    o.observe(r.body, { childList:true, subtree:true, characterData:true });
    n.__bioagentAtlasObserver = o;
  }
}
```

### 3.3 死循环的三个必要条件（全部满足）

| 条件 | 实际 |
|---|---|
| ① 存在"赋值后值不变"的键 | `"Target Atlas":"Target Atlas"`（135 条里唯一一条自映射） |
| ② 赋值动作即使同值也触发 mutation | DOM 规范：`nodeValue = sameValue` 仍入队 `characterData` record |
| ③ 观察器观察 `characterData` 且回调里再次执行同一函数 | `observe(body,{childList,subtree,characterData})` → `() => d(r)` |

三者叠加 → 每次 `d()` 命中 "Target Atlas" 就产生 mutation → 回调 → 再命中 → 再无穷。**这是微任务级自触发，会饿死宏任务**，所以 250 ms 的 `setInterval` 一次都排不上，`document.title` 停在初始值，`Page.captureScreenshot` 也超时（截图必须等渲染主线程）。

### 3.4 为什么只有 Atlas、只有 zh

| 现象 | 解释 |
|---|---|
| 只在 `zh` | `applyFrameLocalization` 开头 `if (t === "en") return`，英文不执行 `d()` |
| 只有 Atlas 炸 | 词表是为 Atlas 写的（`Column Weights`、`2×2 View`、`Target profile`…），`"Target Atlas"` 只出现在 Atlas 页（tab、面包屑、标题），MJFF 页没有这个字符串 → 不触发 |
| MJFF 也有 observer，为什么不炸 | MJFF 同样装了 observer、同样被中文化（截图里「快速任务 / 云盘 / 靶点 / 列权重 / 帕金森病治疗靶点优先级排序」都成了中文），但词表里没有能命中它的自映射键 → 首轮改完即收敛 |
| 更强的反证 | MJFF 中文截图里 `Target Selection`、`Genetic Variant`、`Pathway`、`Drug Class`、`Discovery Group`、`Disease Modifying`、`Symptom` **仍是英文**（词表没覆盖这些 key）—— 未命中的键不改 DOM、不触发 mutation，页面照样正常。所以问题不是"本地化本身"，是"命中了自映射" |

---

## 4. 最小修复（按代价排序）

| 方案 | 改动 | 评价 |
|---|---|---|
| **A（推荐，1 行）** | 删掉词表里 `"Target Atlas":"Target Atlas"`（品牌名本来就不该进词表） | 零风险；同时修掉"品牌名被赋值"这一无意义动作 |
| **B（1 行）** | `d()` 里加幂等判断：`a && a !== n && e.nodeValue !== a && (e.nodeValue = …)`；属性同理 `v !== r.getAttribute(k) && r.setAttribute(k, v)` | 通用防御，能挡住未来任何自映射 |
| **C（3 行）** | observer 回调里先 `o.disconnect()`，`d(r)` 之后重新 `observe`；或观察选项去掉 `characterData` | 治本（去掉自触发通道），但改动面比 A/B 大 |
| D（产品层） | 不再本地化 iframe 内部，只本地化宿主 chrome | Atlas/MJFF 是上游原包（逐字节相同），把内部文案硬翻本身有维护成本 |

A + B 一起做最稳；C 作为加固。

---

## 5. 对上一轮结论的修订

| 上一轮 | 本轮 |
|---|---|
| 「`/workbench/apps/target-atlas` 渲染进程死锁，3 次复现，页面不可用」 | **只在中文 locale 不可用**（P0 确认）；英文 locale 完全可用，截图与 147 行数据俱全 |
| 「截图拿不到（主线程冻结，系统截屏被 Add-Type 策略拦）」 | 冻结属实（zh），但截图可用 CDP `Page.captureScreenshot` 在 **en** 下取得（190 KB）；在 zh 下会因主线程死锁超时 |
| 「`/workbench/apps/atlas` 直接访问 404 + 未找到此应用」 | 未变：我方 `AppId` 只有 `target-atlas` 与 `mjff`，`atlas` 不是合法 slug（`src/components/workbench/biomni/atlas/app-meta.ts`），属预期 404，不是缺陷 |

---

## 6. 边界

| 边界 | 说明 | 解除条件 |
|---|---|---|
| 未定位到"同一份词表在别的中文页面上是否也会炸" | 只测了 atlas / mjff 两个 app；宿主页（会话页、设置页）跑的是另一套 i18n（`src/lib/i18n`） | 逐页 `locale_test.mjs` 即可，成本 1 页/次 |
| 未验证修复后效果 | 本轮只做定位，不改仓库源码 | 打补丁后重跑 `atlas_verdict.mjs`，期望 zh 下 `eval` 与截图都 <1 s |
| 未做 CPU profile | 冻结时 `Profiler.stop` 需要主线程，不可行；改用"调用栈打断 + 定时器存活"两条旁证 | 可用 `Debugger.pause` 多次采样统计落点分布 |
| 只测了 AD 一个疾病 | Atlas 的 `?ind=` 未逐个切 | 换参数重跑 |
| ~~未测 `zh` + MJFF 的截图~~ | 已补：187,696 B，中文界面完整 | — |

---

## 7. 证据清单

| 文件 | 大小 | 内容 |
|---|---:|---|
| `evidence/ours-atlas-verdict-20261118.json` | 4.0 KB | en 组：eval 1 ms、截图 190,364 B、context 列表、导航事件 |
| `evidence/ours-atlas-verdict-20261118.png` | 190,364 B | **en 组实拍**：Target Atlas 完整界面 + 147 targets 表格 |
| `evidence/ours-atlas-verdict-zh-20261118.json` | 2.6 KB | zh 组：eval / 截图 / 二次导航后求值全部超时 |
| `evidence/ours-atlas-mutation-zh2-20261118.json` | 1.3 KB | zh 组：13 次采样 `document.title` 恒为「应用」，定时器 0 次 |
| `evidence/ours-mjff-locale-zh-20261118.json` | 2.2 KB | zh + MJFF：2 ms 求值、221 中文字符 |
| `evidence/ours-mjff-verdict-zh-20261118.json` | 3.9 KB | zh + MJFF：求值 1 ms、截图 187,696 B |
| `evidence/ours-mjff-verdict-zh-20261118.png` | 187,696 B | **zh + MJFF 实拍**：中文界面完整可用（TMEM175 0.76 / ATP13A2 0.78 / MAPT 0.75…） |
| `evidence/frame-size-atlas-en-20261118.json` | 0.6 KB | Atlas iframe：6,026 元素 / 594 文本节点 / 122 个属性目标 |
| `evidence/frame-size-mjff-20261118.json` | 0.6 KB | MJFF iframe：6,508 元素 / 683 文本节点 / 27 个属性目标 |
| `evidence/frozen-script-i18n-20261118.js` | 28,749 B | 含 `applyFrameLocalization` 的 chunk（未压缩混淆，可复核词表 135 条 + 自映射 1 条） |
| `evidence/ours-atlas-freeze-probe2-20261118.json` | 3.7 KB | 第一次打断：`d` @ line 7 col 369 + 源码片段 |
| `evidence/ours-atlas-freeze-probe4-20261118.json` | 3.7 KB | 第二次打断：同一位置稳定复现 |
| `scripts/freeze_probe.mjs` | — | `Debugger.pause` 抓栈 + 导出脚本源码 |
| `scripts/mutation_probe.mjs` | — | 把 DOM 变更计数写进 `document.title`，冻结期用 `Target.getTargetInfo`（browser 进程）读取 |
| `scripts/atlas_verdict.mjs` | — | 四路判定：默认 context 求值 / 指定 contextId 求值 / 截图 / 二次导航后求值 |
| `scripts/locale_test.mjs` | — | 语言对照，自动复位 cookie |
| `scripts/frame_size.mjs` | — | iframe DOM 规模量测（同源读 `contentDocument`） |

复跑：

```bash
export NO_PROXY=127.0.0.1,localhost CDP_PORT=9444
node scripts/atlas_verdict.mjs https://bioagent.cloud/workbench/apps/target-atlas out/en.json   # en
LOCALE=zh node scripts/atlas_verdict.mjs https://bioagent.cloud/workbench/apps/target-atlas out/zh.json
node scripts/freeze_probe.mjs https://bioagent.cloud/workbench/apps/target-atlas out/pause.json
```

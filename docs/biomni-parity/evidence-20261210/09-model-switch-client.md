# 09 · 登录态下的客户端取证：modelSwitch 提示条与「域」的真实位置

取证时间：2026-12-11（登录态，`CL` 账号）
取证方式：Chrome CDP（`--remote-debugging-port=9222`）驱动真实浏览器，读
`performance.getEntriesByType('resource')` 拿到**当前路由实际加载的** chunk 清单，
再逐文件下载、静态检索。全过程未执行任何页面脚本注入到站点，只读 DOM 与资源。

## 0. 为什么必须登录后再取一次

上一轮（匿名）只拿到 `/new` 的 39 个 chunk，`modelSwitch` 在这 39 个文件里出现
**0 次**，于是当时的结论是"组件在需登录的 chunk 里，只能照抄契约、不能照抄代码"。
登录后进入一个真实任务页，同一个键立刻命中——这条结论被推翻了，本文是修正。

## 1. 路由与 chunk 指纹

| 项 | 值 |
| --- | --- |
| 任务页 URL | `/projects/proj_8c9b116ac5/tasks/sess_6f401188a814` |
| 组件所在 chunk | `_next/static/chunks/app/(app)/projects/[projectId]/tasks/[taskId]/page-4112ce41ed89d7ef.js` |
| chunk 字节数 | 313,165 |
| chunk sha256 | `08bfe22211cae97cb21ed9720962fbca09c75bdd463576e6b170db301e224895` |
| 该路由 chunk 总数 | 83（`/new` 为 64） |
| 本轮累计下载 chunk | 82 个 `.js`（去重后） |

`modelSwitch` 在这 83 个文件里只命中**一个**文件，即上表那一行；其余 82 个 0 次。

## 2. 组件源码（反混淆后逐字）

模块 `63527`，组件 `r3`；图标模块 `11866`，关闭图标模块 `59332`。

```js
var r2 = s(11866);                       // ArrowLeftRight
let r4 = {
  capacity: "capacity",
  context: "context",
  safety: "safety",
  unusable_response: "unusableResponse",
  other: "other",
};
function r3(e) {
  let { modelSwitch: t, onDismiss: s } = e,
      a = (0, eg.c)("modelSwitch");
  return (0, n.jsxs)("div", {
    role: "status",
    "data-testid": "model-switch-notice",
    className:
      "mb-2 flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3.5 py-2 text-sm",
    children: [
      (0, n.jsx)(r2.A, {
        className: "h-3.5 w-3.5 shrink-0 text-muted-foreground",
        "aria-hidden": "true",
      }),
      (0, n.jsx)("p", {
        className: "min-w-0 flex-1",
        children: a(r4[t.reason], { from: t.fromModelName, to: t.toModelName, scope: t.scope }),
      }),
      (0, n.jsx)("button", {
        type: "button",
        className:
          "-mr-1 shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring",
        onClick: s,
        "aria-label": a("dismiss"),
        children: (0, n.jsx)(D.A, { className: "h-3.5 w-3.5", "aria-hidden": "true" }),
      }),
    ],
  });
}
```

模块 id 反查（都在这份 chunk 里，可原地复核）：

```js
11866:(e,t,s)=>{ "use strict"; s.d(t,{A:()=>n}); let n=(0,s(83822).A)("ArrowLeftRight",[
  ["path",{d:"M8 3 4 7l4 4",key:"9rb6wj"}],
  ["path",{d:"M4 7h16",key:"6tx8e3"}],
  ["path",{d:"m16 21 4-4-4-4",key:"siv7j2"}],
  ["path",{d:"M20 17H4",key:"h6l3hr"}]])}

// D = s(59332)
59332:(e,t,r)=>{ "use strict"; r.d(t,{A:()=>n}); let n=(0,r(83822).A)("X",[
  ["path",{d:"M18 6 6 18",key:"1bl5f8"}],
  ["path",{d:"m6 6 12 12",key:"d8bk6v"}]])}
```

## 3. 关闭行为：纯客户端状态机，无任何持久化

```js
let sO = { latest: null, dismissed: null, currentRun: null };

T = function () {
  let [t, s] = useState(sO), n = useRef(sO);
  const r = useCallback((e) => {
    n.current = (function (e, t) {
      switch (t.type) {
        case "received":        return { ...e, latest: t.modelSwitch, currentRun: t.modelSwitch };
        case "runStarted":      return { ...e, latest: e.latest?.scope === "session" ? e.latest : null };
        case "noticeDismissed": return { ...e, dismissed: e.latest };
        case "cleared":         return { ...e, latest: null, currentRun: null };
        case "reset":           return sO;
        case "rereadFinished": {
          let { startedWith: s, savedFallbackName: a } = t;
          let r = e.latest === s.latest && e.latest?.scope === "session" && !a;
          return { ...e, latest: r ? null : e.latest, currentRun: e.currentRun === s.currentRun ? null : e.currentRun };
        }
      }
    })(n.current, e), s(n.current);
  }, []);
  // ...
  return {
    modelSwitch: t.latest,
    currentRunModelSwitch: t.currentRun,
    modelSwitchNotice: (e = t.latest) !== t.dismissed ? e : null,
    receiveModelSwitch: i, startNewRun: l, dismissModelSwitchNotice: o,
    clearModelSwitch: c, resetModelSwitch: d,
    beginSessionReread: u, finishSessionReread: m,
  };
}();
```

要点：

- **没有 localStorage / sessionStorage / cookie / 后端 ack。** 关闭只是把 `dismissed`
  指向当前 `latest` 对象，提示靠 `latest !== dismissed` 消失。刷新后重新出现是设计内行为。
- 判等用的是**对象引用**，所以"同一条被重复投递"不会重新弹，"新的一条即使文案一样"会重新弹。
- `runStarted` 只清 `turn` 档，`session` 档跨轮保留。
- 用户自己换模型时调 `clearModelSwitch`：`onModelProfileSwitched: tO.clearModelSwitch`。

## 4. 放置位置：composer 上方单槽横幅，不是消息行内

任务页把这条提示交给 composer 栈里的横幅组件 `iT`，容器 `data-testid="composer-stack-region"`：

```js
(0, n.jsx)(iT, {
  sessionId: s.session_id,
  pendingInjectionCount: a5.length,
  replacementActive: lp,
  activeHpcJobCount: a7,
  activeHpcPipelineCount: a9,
  modelSwitch: o$ && sq.has(o$) ? null : tO.modelSwitchNotice,
  onDismissModelSwitch: tO.dismissModelSwitchNotice,
  lowBalanceWarning: ix.warning,
  onDismissLowBalanceWarning: ix.dismiss,
  /* … */
})
```

单槽优先级（`iT` 内部算出的 `B`）：

```js
B = replacementActive ? "none"
  : pendingInjectionCount > 0 ? "pending-injections"
  : modelSwitchActive ? "model-switch"
  : activeBackgroundWorkCount > 0 ? "background-status"
  : lowBalanceActive ? "low-balance"
  : productNpsSurveyId ? "product-nps"
  : "rotating-tip";
```

即 `model-switch` 压过 `background-status` / `low-balance` / `product-nps`。
另外 `modelSwitch` 在选择器打开时被置空：`o$ && sq.has(o$)`，其中
`sq = new Set(["standard","fast","premium","adaptive"])` 是四个模型档位 id。

## 5. 载荷契约

SSE 事件 `model_switched` 的 `metadata`，经严格收窄后进状态机：

```js
let sF = ["capacity","context","safety","unusable_response","other"];

function (e) {
  let t = e?.from_model_name, s = e?.to_model_name, n = e?.reason, a = e?.scope;
  return typeof t === "string" && t && typeof s === "string" && s && (a === "turn" || a === "session")
    ? { fromModelName: t, toModelName: s, reason: sF.includes(n) ? n : "other", scope: a }
    : null;
}(e.metadata);
```

- `scope` 是**严格白名单**：不是 `turn` / `session` 就整条丢弃（不猜默认值）。
- `reason` 不在白名单就降级成 `other`。
- 事件名是 `model_switched`（另有 `model_fallback` / `model_recovery` 两个同族事件）。

## 6. 「域」的真相：字典里有，界面上没有

`i18n` 字典里确实有 `domains` 命名空间，8 个键与上一轮搬的一致：

```json
{ "omics":"Omics", "molecularDesign":"Molecular Design", "genomeEngineering":"Genome Engineering",
  "humanGenetics":"Human Genetics", "smallMolecule":"Small Molecule", "literature":"Literature",
  "explore":"Explore", "bmsDemo":"BMS Demo" }
```

但：

| 检查项 | 结果 |
| --- | --- |
| 82 个已下载 chunk 中 `molecularDesign` / `genomeEngineering` / `bmsDemo` | **0 次** |
| 82 个 chunk 中 `domainId` / `selectedDomain` / `domainPicker` | **0 次** |
| `/new`、`/skills`、任务页 三处 `document.body.innerText` 里的 8 个标签 | **0 个** |
| 唯一出现位置 | RSC 载荷里**整份序列化**的字典字符串 |

站点上真正的"按域浏览"是 composer 下方那张 `Browse all capabilities` 弹层
（`capability-browser-search` + 80 余张 `capability-card-*`），它的分类是
`All / Genomics & Genetics / Transcriptomics / Epigenomics / Proteomics & Metabolomics /
Multi-omics / Functional enrichment / Drug Discovery / Molecular Design /
Experimental Design / Literature / General` —— 与上面 8 个键**不是同一套**。

结论：`domains` 是站点字典里的历史遗留命名空间，**没有对应 UI**。
因此不自造域选择器；词条保留（字典对齐），目录映射代码删除。

## 7. 复核方法

```bash
# 1) 打开调试端口上的 Chrome，登录 biomni.phylo.bio
# 2) 在任一任务页取当前路由的 chunk 清单
node cdp/eval.mjs biomni.phylo.bio cdp/e6.js > chunks.json
# 3) 下载后静态检索（不要执行站点脚本）
grep -l "modelSwitch" chunks/*.js
grep -o "lucide-arrow-left-right" chunks/*.js
```

# D2 — Atlas 靶点「是否已采集快照」可见化

日期：2026-11-23 · 分支 `main` · 起点 HEAD `97c15a82`

## 1. 缺陷现状（修复前，用户实际看到什么）

Atlas 的 147 个靶点里，产线只采集了 2 个档案快照（`APP`、`PSEN1`，见
`public/bioagent-apps/atlas/app-query-index.json`）。表格行对**所有** 147 个靶点都渲染成
可点的 `<a class="gene-link">`（bundle 只按 `target_page_genes` 判断是否给链接，该列表有
2163 个基因），所以另外 145 个点下去是一条死路。

产线实测（CDP，`https://bioagent.cloud/workbench/apps/target-atlas`）：

- `iframe[src="/bioagent-apps/atlas/index.html"]` 同源可读；`#heatmapTable` 下
  `tbody a.gene-link` 共 **147 行**，前 10 个符号：APP / PSEN1 / PSEN2 / APOE / SORL1 /
  ABCA7 / ADAM10 / TREM2 / CLU / ACE。
- 点 **TREM2**（未采集）后 800ms，整个 frame 变成错误页，正文仅 129 字符：
  `This page could not be loaded | The data could not be loaded. Try again. |
  query snapshot not captured | Retry | Back to the dashboard`；
  2500ms、6000ms 仍是同一状态（不是抖动，是真死），**147 行表格被整页顶掉**，
  用户必须点 "Back to the dashboard" 才能回来。
- APP / PSEN1 可作正例：点进去正常渲染 profile。

代码侧对应：bundle 客户端路由到 `/targets/<gene>.html` → 档案页 `app.query` 未命中 →
`useSuspenseQuery + throwOnError` 把错误抛给错误边界 `M2`，渲染上面那三行。
（`public/bioagent-apps/atlas/p/APOE.html` 本身是 404，但 SPA pushState 不请求它，
所以这条只是「直接访问才受影响」，不是本次的根因。）

## 2. 数据流核对（与最初任务描述不一致之处，以代码为准）

- 生产链路有**两个** iframe 宿主，都渲染 `/bioagent-apps/atlas/index.html`：
  1. `src/app/workbench/apps/[appId]/page.tsx` → `AtlasView` → `AtlasAppPage`（`AtlasView.tsx`
     内联自己写的一份 iframe，**不经过 `AppFrame`**）；
  2. `TaskDock.tsx` 的 `TaskAppPanel` → `AppFrame`。
  本文件早期版本把两条都写成 `AppFrame`，是错的：只接 `AppFrame` 时
  `/workbench/apps/target-atlas`（产线主入口）上的标注完全不生效，已在 §6.1 的真机验收里发现，
  随后在 `AtlasView.tsx` 补齐同样的接线。
- `src/components/workbench/biomni/atlas/AtlasSurface.tsx` 在整个 `src/` 内**零 import 点**，
  是未被挂载的 React 复刻版；`tests/atlas-app-pages.test.tsx` 还显式断言生产页
  「the app surface is the bundle, not a duplicated React dashboard」。
  因此本次**没有**改 `AtlasSurface`：在死代码里加标注对用户是 0 效果，还会制造第二套永不
  执行的 UI 逻辑。标注改在 iframe 注入层（`AppFrame.tsx` + 新增 `capture-labels.ts`）。
- bundle 的档案查询模板常量 `NC` 在 `index-ClxJF_0i.js` 里是 14608 字节的模板字面量，
  `sy()` 做 `replaceAll(":'slug'", "'GENE'")`（单引号转义为两个）后交给 `app.query`。
- 行的结构化属性（不用解析文本）：`<tr data-gene-symbol="TREM2" data-gene="trem2"
  data-synonyms data-indications data-targetclass data-surface>`，
  子节点是 `td[data-row-idx] > div.target-cell-inner > a.gene-link`；
  非链接行渲染 `.gene-label`。

## 3. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/components/workbench/biomni/atlas/atlas-profile-sql.ts`（新增） | 逐字节复制 bundle 的 `NC` 模板（`:'slug'` 占位），`atlasProfileSql(symbol)` 做与 bundle `sy()` 相同的替换，`isAtlasTargetCaptured(index, symbol)` 直接复用父桥的 `isTargetCaptured`。 |
| `src/components/workbench/biomni/atlas/capture-labels.ts`（新增） | iframe 注入层：给未采集行写 `data-bio-capture` / `data-bio-capture-label` 两个属性（徽标由 CSS `::after { content: attr(...) }` 渲染，**零子节点**）+ 弱化样式；点击与 Enter/空格在 document 捕获阶段拦下未采集行并在视口底部状态条说明原因；详情页错误边界里的 `query snapshot not captured` 换成人能读的空状态说明；MutationObserver（childList + characterData）兜住分页/搜索/行重建/切语言；一份 document 一个观察器 + 一组守卫，可 dispose。 |
| `src/components/workbench/biomni/atlas/AppFrame.tsx` | `onLoad` 与语言切换时调用 `installAtlasCaptureLabels`，面板卸载时 `disposeAtlasCapture`。 |
| `src/components/workbench/biomni/AtlasView.tsx` | 同上。`/workbench/apps/[appId]` 走的是这里的 `AtlasAppPage`，不是 `AppFrame`——漏了这一处，主入口就没有标注（真机验收时发现）。 |
| `src/components/workbench/biomni/atlas/atlas-zh.ts` | 新增两条词条：`Not captured` → `未采集`、空状态说明。 |
| `tests/atlas-target-availability.test.ts` | 追加「模板与产线索引同源」：用真实 `app-query-index.json` 的 `len/hash` 复算 APP/PSEN1，并与快照内 `sql` 归一化后**逐字相等**；APOE 判未采集。 |
| `tests/atlas-capture-labels.test.ts`（新增） | 26 条断言：行标注（含无链接行）、零子节点、幂等、切语言、状态翻转、索引未知不抛错、点击/键盘拦截与放行、点徽标本身、观察器补标（新增行 + 行整体替换）、原因提示清理、dispose、详情页空状态、`AppFrame` 接线。 |
| `docs/biomni-parity/D2-ATLAS-CAPTURE.md`（新增） | 本报告。 |

### 注入方式的选择：属性 + 伪元素，不插节点

行节点是 React 管理的（排序/筛选/翻页会复用或重建），往 React 管理的子树里 append 子元素
迟早会被 reconcile 抹掉，极端情况下可能让 React 的 `removeChild` 撞上不认识的节点。
所以采用「零子节点」方案：只给 `.target-cell-inner` 写两个 data 属性，徽标与弱化样式全部由
一段只注入一次的 CSS 提供（`content: attr(data-bio-capture-label)`）。这样：

- 幂等天然成立（属性同值不写，CSS 按 id 只注入一次）；
- 行被整体替换后，新节点本来没有属性，MutationObserver 再扫一遍即可补回；
- 不与 `applyFrameLocalization` 抢 DOM（它改文本/属性，这里只加两个自定义属性）。

## 4. 标注口径与点击口径是否同源

是，同源到「同一段 SQL 文本 + 同一个哈希函数」：

- 点击时：bundle `sy(NC, symbol)` → `app.query` → 父桥 `fnv1a32(normalizeAppSql(sql))`
  比对索引 `entry.hash`（`app-bridge.ts:250`）。
- 标注时：`atlasProfileSql(symbol)` 就是对 `NC` 做同一个 `replaceAll(":'slug'", ...)`，
  再交给同一个 `isTargetCaptured(index, sql)`（`app-bridge.ts:172`）。

没有采用「从索引路径 `p/APP-xxxx.json` 里取符号」的做法：路径只是文件名，不参与匹配。
一旦 bundle 的 SQL 改版（加字段、改注释）而命名没变，符号匹配会说「已采集」、哈希匹配会说
「未采集」，行上的标注就会和点击结果打架。复制模板让两者绑死，并用真实索引做反向校验：
模板漂移 → len/hash 对不上 → 测试红。

实测复算（同一份索引）：

```
APP    len 13351  hash fe35911c   （索引 p/APP-4cd6c7d3.json 记录相同）
PSEN1  len 13355  hash a3766e60   （索引 p/PSEN1-04f4bf47.json 记录相同）
APOE / TREM2 未命中
```

替换后的 SQL 归一化结果与快照文件内 `sql` 字段归一化后**逐字相等**——不只是哈希相等。

## 5. 行为定义

### 三态，不误判

`CaptureLookup` 返回 `true`（已采集）/ `false`（未采集）/ `undefined`（未知：索引还没到、
索引 404）。只有 `false` 才标注、才拦截；`undefined` 完全保持修复前行为，避免「索引还在下载 →
147 行全标未采集」。

### 已采集（APP / PSEN1）

行保持原样、可点，点击/键盘完全走 bundle 原路径：不 `preventDefault`、不 `stopPropagation`、
不写任何提示（单测直接断言这三个计数为 0）。

### 未采集

- 基因名降级为灰色 + `cursor:not-allowed`，单元格后出现「未采集」胶囊（en: "Not captured"）。
- 点击（含点徽标本身）与 Enter/空格：在 document 捕获阶段 `preventDefault` + `stopPropagation`，
  早于 bundle 的 React 路由监听，页面不跳转；视口底部弹出原因
  「该靶点尚未采集档案快照，暂无表达与遗传证据。」点别处即撤掉。
- 键盘可达性：锚点仍在 tab 序里（不改 `tabindex`、不移除 href），Enter 在 `<a>` 上会合成
  click，本身就会被同一守卫处理；`handleCaptureKey` 再显式兜一层 Enter/空格，防止 bundle 将来
  换成 `div[role=button]` 后键盘绕过。

### 兜底（没走表格：2×2 散点、直接开 `/targets/<gene>.html`）

错误边界那行内部字符串 `query snapshot not captured` 被换成同一句空状态说明，
避免「点 Try again 就能好」的误导。其它错误（超时、网络）原样保留。
`**点击兜底（协议层）未做**`：没有在 `attachAppBridge` 增加 `onUncapturedTarget` hook，
`{ ok:false, error }` 语义保持不变。理由见 §7-4。

## 6. 验收（本地实跑）

```
$ npx tsc --noEmit
（无输出，exit 0）

$ npx tsx --import ./scripts/test-env.ts --test \
    tests/atlas-capture-labels.test.ts tests/atlas-target-availability.test.ts
# tests 40  # pass 40  # fail 0
  （capture-labels 26 + target-availability 14）

$ # 整个 Atlas 面（8 个测试文件）
# tests 75  # pass 71  # fail 4
```

4 条失败均为**既有**问题，与本次改动无关：

- `tests/atlas-app-pages.test.tsx` ×3、`tests/atlas-view.test.tsx` ×1，错误为
  `invariant expected app router to be mounted`；
- 堆栈是 `useRouter (next/src/client/components/navigation) ← AppChatColumn`，
  **不含** `capture-labels` / `atlas-profile-sql` / `AppFrame` 任何一帧；
- `atlas-view.test.tsx` 这条在**写代码之前**的基线运行里就已经失败（同一文件同一报错）；
- 另有 1 条 app-pages 用例断言 `src/app/workbench/apps/[appId]/page.tsx` 含
  `projectName="Quick Tasks"`，该串在当前文件里已不存在（本次未改动该文件）。

```
$ npx tsx scripts/parity-gate.ts
# tests 301  # pass 301  # fail 0
exit=0
```

（门禁清单已含 `tests/atlas-target-availability.test.ts`，模板同源复算因此也进了门禁。
新增的 `tests/atlas-capture-labels.test.ts` 未加入清单——`scripts/` 不在本次允许修改的路径内。）

`localize-frame.ts` 未改动，`tests/atlas-frame-localize.test.ts` 全绿（11 条）。

### 6.1 真机验收（生产构建 + 真实 Chrome + 已登录会话）

主理人在 `npx next build`（BUILD_ID `R9ZpLO0GL-trH_kMsj-oS`）产物上，用临时 SQLite 起了
`next start`，注入一条本地 session cookie，再用 CDP 驱动真实 Chrome 打开
`/workbench/apps/target-atlas`：

```
rows: 147            markedRows: 145        （恰好 = 147 − APP − PSEN1）
APP  / PSEN1        data-bio-capture=null    color rgb(2,121,238)  cursor pointer
APOE / TREM2        data-bio-capture="1"     color rgb(138,147,160) cursor not-allowed
::after content     "未采集"  (10px, rgb(107,119,135))
首列宽度            100px → 132px
点 APOE             url 不变（仍在 index.html）、表格仍在、底部显示
                    「该靶点尚未采集档案快照，暂无表达与遗传证据。」、
                    不再出现 "This page could not be loaded"
点 APP              正常进入档案页（APP / amyloid beta precursor protein / GeneCards …）
console errors      0
```

第一轮真机验收是**失败**的：`markedRows: 0`、点 APOE 仍然整页报错。原因是接线漏了
`AtlasView.tsx` 那个宿主（详见 §2）。补上后即为上表结果。

## 7. 剩余风险

1. **注入是 DOM 补丁**：bundle 升级若改了行结构（`.target-cell-inner` / `a.gene-link` /
   `data-gene-symbol`）或首列 CSS，标记/拦截会静默失效（退化为修复前行为，不报错）。
   单测钉住的是注入层自己的契约，钉不住 bundle 的 DOM。
2. **模板漂移**：`atlas-profile-sql.ts` 与 bundle 是复制关系。产线索引测试会在 SQL 变更时红，
   换 bundle 时必须同步这一处。这是刻意的：宁可测试红，也不要标注与点击打架。
3. **首列 100px → 132px**（唯一视觉改动）：bundle 的首列固定 100px（border-box，内容区
   80px）且 `overflow:hidden`，不放宽会把「未采集」胶囊裁掉。只影响这一列，表格本身横向滚动，
   其余列顺序/尺度未动。
4. **没有做协议层兜底**：当用户从 2×2 散点进入未采集靶点时，整页仍会被 bundle 的错误边界
   替换（现在至少文案是准确的空状态说明），仍需要点 "Back to the dashboard" 才能回到表格。
   要彻底消灭这条路径，需要在 `app-bridge.ts` 增加 `onUncapturedTarget` hook（从 SQL 判定
   未采集并通知宿主），会动到消息协议与 `AppFrame` 的接管逻辑，风险高于收益，故本轮未做，
   留给下一轮决定。
5. **~~未做真实浏览器眼检~~（已完成）**：见 §6.1，生产构建 + 真实 Chrome 下 145 行打标、
   ::after 渲染出「未采集」、点 APOE 被拦下并就地说明、点 APP 正常进档案页、console 零报错。
   仍未覆盖的是「bundle 升级后 DOM 结构变化」这种失效（见本文第 1 条），那需要每次换 bundle
   时按同一脚本复跑一次。
6. **`AtlasSurface.tsx` 仍是死代码**：若以后启用原生界面，需要把 `isAtlasTargetCaptured`
   接进它的行渲染（判定函数现成）。

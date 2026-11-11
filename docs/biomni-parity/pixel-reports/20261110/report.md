# 像素 + DOM 对比报告

- 生成时间：2026-11-09T23:57:39.973Z
- 基线目录：`E:\ResDomain\_parity\_scratch\b1\baseline`
- 当前目录：`E:\ResDomain\_parity\_scratch\b1\current`
- 判定阈值：像素差 ≤ 2%；单像素阈值 30（sum）
- 判定：**FAIL**（0/3 个 state 通过）

| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |
|---|---|---:|---|---|---|---|
| desktop-1680x1050 | pipelines.tab-modules | 10.7629 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pipelines.tab-pipelines | 11.7325 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pricing.default | 51.5268 | 不可用 | 不可用 | 一致 | FAIL |

## 捕获环境

- 当前侧浏览器：Chrome/131.0.6778.33
- 基线侧浏览器：未记录（归档 PNG）
- 当前侧 capture-summary 浏览器：Chrome/131.0.6778.33

## 运行说明

- 基线：REFERENCE-INDEX.json 中 confidence=captured 的归档 PNG（1680x1050，Windows 本机 Chrome 抓取，2026-10-27/11-07），不在 pixel-env 镜像内（README §10.1）；索引没有运行时 DOM metrics。
- 当前：镜像 biogenius-pixel-env:2026-11-10（Chromium 131.0.6778.33 / Node 24.19.0 / Noto Sans CJK / TZ=Asia/Shanghai / LANG=zh_CN.UTF-8，1680x1050，DPR=1），容器内 capture.mjs，base-url http://host.docker.internal:43127。
- 应用：本机 next dev --webpack --port 43127；npm run db:reset + 13800138000 登录态（auth.json 在仓库外，不提交）。
- 本轮只抓了 76 个可生成 state 中的 3 个；其余弹窗/菜单/结果态需要先补 action（索引未记录交互动作）。
- pipelines.tab-modules：当前应用不读 ?tab=，两次抓图 controls=51/nodes=327 完全相同，该状态实际是默认 tab，差异不代表 modules 页签的真实差距。
- pricing.default：51.53% 属于手册 D4 允许的差异（人民币积分 vs 美元订阅），本任务只对齐布局，不对齐价格与币种。

## 基线 DOM 指标不可用

- 3/3 个 state 的基线只有归档 PNG（`REFERENCE-INDEX.json`），没有运行时 DOM metrics。
- 这些 state 的 DOM 文本/控件判定不可用，按「两项必须同时满足」一律计为 FAIL；像素差仍然有效。
- 补 DOM 基线的方法见 `docs/biomni-parity/pixel-env/README.md` §7/§10，不要在报告里伪造数字。

## 差异分布（区域归因，只报告不判定）

每块给出「该区域内差异像素占比」和「占全页差异像素的份额」，用来区分布局/颜色/字体/数据缺口。

### desktop-1680x1050/pipelines.tab-modules（全页 10.7629%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 11.49 | 3.81% |
| sidebar | 60,0,320,1050 | 10.09 | 17.85% |
| main-header | 380,0,1300,150 | 5.4 | 5.54% |
| main-tabs | 380,150,1300,80 | 5.39 | 2.95% |
| main-cards | 380,230,1300,215 | 14.37 | 21.15% |
| main-list | 380,445,300,605 | 14.96 | 14.3% |
| main-detail | 680,445,1000,605 | 10.79 | 34.39% |

### desktop-1680x1050/pipelines.tab-pipelines（全页 11.7325%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 11.49 | 3.5% |
| sidebar | 60,0,320,1050 | 10.09 | 16.38% |
| main-header | 380,0,1300,150 | 5.4 | 5.09% |
| main-tabs | 380,150,1300,80 | 10.94 | 5.5% |
| main-cards | 380,230,1300,215 | 11.4 | 15.39% |
| main-list | 380,445,300,605 | 15.9 | 13.95% |
| main-detail | 680,445,1000,605 | 13.75 | 40.2% |

### desktop-1680x1050/pricing.default（全页 51.5268%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 1.43 | 0.1% |
| sidebar | 60,0,320,1050 | 50.44 | 18.65% |
| main-header | 380,0,1300,150 | 7.35 | 1.58% |
| main-tabs | 380,150,1300,80 | 6.17 | 0.71% |
| main-cards | 380,230,1300,215 | 72.49 | 22.29% |
| main-list | 380,445,300,605 | 72.99 | 14.58% |
| main-detail | 680,445,1000,605 | 63.26 | 42.1% |

## 未通过明细

### desktop-1680x1050/pipelines.tab-modules
- 像素差 10.7629% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pipelines.tab-pipelines
- 像素差 11.7325% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pricing.default
- 像素差 51.5268% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

## 阈值来源

- 像素差 ≤ 2%，同时 DOM 文本与控件数量完全一致：`docs/biomni-1to1-agent-handoff-20261109.md` §4.3。
- 单像素阈值 30（sum RGB）：沿用 `docs/biomni-parity/PIXEL-DIFF-20261106.md` 的既有做法。

> 只满足像素差或 DOM 任一项不算通过；两项必须同时满足。


---

## 归因分析（人工，2026-11-10，wp5-ui / B1-1）

本节的数字都不是判定依据；判定只看上面 `compare.mjs` 的退出码。本节回答「差在哪、
为什么差」，证据是同一轮的基线/当前截图、参照归档 DOM 和像素扫描线。

### 1. 结论

- `/pipelines` 两个 tab 状态是 **10.76% / 11.73%**，`/pricing` 是 **51.53%**。
- `/pipelines` 的差异**不是某一个组件错**，而是**整页水平位移**：所有区域都有 5–16% 差异，
  越靠内容区越大。根因是外壳几何与参照不一致（rail 100px vs 60px、侧栏 470px vs 320px）。
- 第二层差异是**数据/文案缺失**：参照侧栏有 5 条会话 + 2 个云盘文件 + 「等待输入 2」计数，
  当前侧栏是空态；参照的 11 张流水线卡片都有说明文案，当前只有名称。
- `/pricing` 51.53% 是 11-06 已记录、手册 D4 允许的差异（人民币积分 vs 美元订阅），
  本任务只对齐布局，不对齐价格与币种。

### 2. 根因一：外壳几何（rail / sidebar 宽度）

证据一：参照 PNG 的扫描线（`y=600`，见本仓库 `_evidence` 里的一次性扫描脚本输出）：

| 侧 | rail | sidebar | 内容起点 | 页面底色 |
|---|---|---|---|---|
| 参照 `/pipelines`（`pipelines__tab_pipelines.png`） | x 0–58（60px） | x 60–378（320px） | x 380 | `#F7F6F2` |
| 参照任务页（`ui__app_target_atlas.png`） | x 0–58（60px） | x 60–378（320px） | x 380 | `#F7F6F2` |
| 当前应用（本轮抓图） | x 0–98（100px） | x 100–568（468px） | x 570 | `#FFFFFF` |

证据二：参照归档 DOM 与我们的实现直接矛盾：

- 归档 HTML（`_ui_capture/pages/pipelines.html`）里 rail 是
  `<div class="w-[60px] h-screen bg-sidebar border-r ...">`，侧栏是
  `<div ... style="width: 320px">`；
- 我们的 `src/components/workbench/biomni/shell.tsx` 里 `Rail` 渲染的是
  `w-[100px]`（同文件注释还写着「复刻自存档 DOM：`.w-[60px]`」），
  `BiomniShell.tsx` 的 `initialSidebarWidth` 默认是 `470`。

结论：内容整体右移 190px，导致 header/tabs/cards/list/detail 全部错位；这解释了
为什么区域归因里每个区域都有 5–16% 的差异，而不是集中在某一块。

> 顺带纠正文档：`docs/biomni-1to1-agent-handoff-20261109.md` §1.2 的
> 「rail 100px、侧栏 280/470px」与归档 DOM/PNG 不符，以本节证据为准（60/320）。
> 该修正单独走 `[shell]` PR（同批脚本/报告 PR 只记录证据）。

### 3. 根因二：侧栏数据缺失（会话 / 云盘）

参照侧栏（从归档 HTML 提取的参照文案）包含：

- 任务区：`等待输入 2`、`Analyze gene expression data`、`Explore a GEO dataset`、
  `REA private pkg dump`、`Data Analysis Complete Pipeline`、`What can Biomni help me with?`
  （每条带相对时间 `2d ago`/`1d ago`）；
- 云盘区：`User uploads` / `Published results` 页签、`airway_metadata.csv`、
  `airway_rawcounts.csv`（各带相对时间）、`上传` 按钮；
- 当前侧栏只有空态文案 `还没有任务，开始一次分析就会出现在这里。` 和 `暂无文件…`。

原因：`npm run db:reset`（`prisma/seed.ts`）只建用户/项目/钱包，不建会话与云盘文件；
参照账号有历史数据。**这不是 CSS 问题，也不是 PipelinesView 的问题**，是像素环境的
数据快照问题。只做像素抓取时可用 `src/lib/biomni/captured-sessions/` 的归档 fixture
灌确定性数据（不改生产 seed），否则侧栏会一直空态。

### 4. 根因三：流水线卡片缺说明文案

参照的 11 张卡片每条都是「名称 + 两行说明」，例如：

- `fetchngs` — `Pipeline to fetch metadata and raw FastQ files from public databases`
- `rnaseq` — `RNA sequencing analysis pipeline for gene/isoform quantification and extensive quality control.`
- `sarek` — `An open-source analysis pipeline to detect germline or somatic variants from whole genome or targeted sequencing`
- `scrnaseq` / `chipseq` / `atacseq` / `methylseq` / `nanoseq` / `raredisease` / `oncoanalyser` 同理。

当前卡片只渲染名称，没有说明行（`src/lib/biomni/pipeline-hub.ts` 的
`PIPELINE_REFERENCES` 只有 `zh/en` 单句，且列表里没有渲染说明）。这是**文案缺口**，
属于 `/pipelines` 路由 PR 的修复范围。

### 5. 根因四：tab 状态不可用 URL 复现

- 参照索引里两个状态是 `/pipelines?tab=pipelines` 与 `/pipelines?tab=modules`；
- 当前 `PipelinesView.tsx` 用 `useState` 管 tab，**不读 `?tab=`**，所以直接访问
  `?tab=modules` 仍是「流水线」页签（本轮两次抓图的控件数/节点数完全相同：
  controls=51、nodes=327，可直接证明两次抓到的是同一状态）；
- 因此本报告的 `pipelines.tab-modules` 差异实际是「默认 tab 对 参照 modules tab」，
  不能当作 modules 页签的真实差距。修复后需重抓（见 `/pipelines` 路由 PR）。

另外，本轮试过用 `click` action 切 tab（`action-overrides.json`），在 dev server 上
点击发生在 React hydration 之前，没有生效；这属于抓取时序问题，已在
`docs/biomni-parity/pixel-env/README.md` §14.5 记录。

### 6. 参照侧 DOM 的可得性（为什么不给 DOM 通过/不通过）

| 项 | 参照侧 | 当前侧 |
|---|---|---|
| 截图 | 索引 PNG（Windows Chrome，1680×1050，2026-10-27/11-07） | 像素环境 Chromium 131（Linux/Noto CJK） |
| 运行时 DOM metrics（textHash/控件分类） | **没有**（索引只存 PNG） | 有（本轮 capture 产出） |
| 归一化可见文本 | 只能从归档 HTML 静态近似（2120 字符） | 810 字符（`textLength`，本轮 capture） |
| 交互元素 | 静态计数近似 51（42 button + 7 link + 2 input） | 51（41 button + 7 link + 1 select + 2 role=tab） |

- 参照侧静态文本/控件用 `scripts/pixel-diff/reference-dom-extract.mjs` 从归档 HTML
  提取，**不含 CSS 可见性过滤**，只用于回答「参照页面上有什么」；它不能替代
  `compare.mjs` 需要的运行时 metrics，所以本报告把这些 state 的 DOM 判定标为
  「不可用」并按「两项必须同时满足」判 FAIL，不伪造一致。
- 两边「交互元素总数 51」是巧合同值：参照的 tab 是普通 button，当前是 `role=tab`；
  参照有 2 个 input（搜索/其它），当前是 0 textbox + 1 select。**数量接近、构成不同**，
  说明缺口主要在几何与文案，而不是「少了半屏控件」。

### 7. 本轮没有覆盖的部分（明确声明）

- 76 个可生成 state 中本轮只抓了 3 个（`/pipelines` 2 + `/pricing` 1）。其余 73 个
  多为弹窗/菜单/结果面板状态，索引没有记录打开动作，需要逐状态补 action 后重抓。
- 11 个 `blob:` iframe 状态与 1 个 `/p/session?secret=REDACTED` 状态不在 plan 里
  （分别归 B7 与需要真实分享链接），排除原因见 `plan.meta.json`。
- §7 检查清单的「自稳定性」「区分度」两项本轮未单独跑（时间用于首次对齐）；重复抓
  同一 state 未做像素自比较，因此本报告不含稳定性结论。
- `/skills/<参照 skill id>` 在当前应用返回 404（3 个 captured overview 状态），属路由/
  ID 映射缺口，另行记录，不在本报告范围。

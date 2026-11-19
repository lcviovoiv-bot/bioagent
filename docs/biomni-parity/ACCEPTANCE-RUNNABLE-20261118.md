# 可重跑验收框架（2026-11-18）

**目的**：把"充分复刻"从一句形容词变成一组可重跑、可核对、可退出的记录。
**适用**：BioAgent 对 Biomni 上游的每条核心流程。
**原则**：一条流程一份记录，记录里只有"输入 / 预期 / 实际 / 证据 / 判定"五件事，没有形容词。

---

## 1. 为什么现在要这个

本轮之前，仓库里能回答"实现了什么"（1616 行 manifest），但回答不了"用户能不能完成一件事"。
两套数字长期打架且都不指向体验：

| 指标 | 现状 | 为什么不能当验收 |
|---|---|---|
| manifest 行数 | 1616 行，121 full / 851 partial / 513 missing / 131 fail-closed | 行是"代码单元"，不是"用户流程"；一个 full 的 tool 行不等于一次成功的分析 |
| 控件实测率 | 998 条中 28 条有运行时证据（2.8%） | 控件出现 ≠ 流程可用 |
| 页面覆盖 | 110 个 ui.page 行 | 页面存在 ≠ 数据正确 |
| 查询快照 | 2,413 个候选状态中 5 个已录制 | 样例 ≠ 覆盖 |

所以本框架不引入新的总分，只产出三个**分开报**的数：

```text
流程通过率  = pass / (pass + fail + partial)
未验证率    = unverified / 全部流程
明确缺口    = 按层列出的 fail 清单（不是比例）
```

`blocked`（缺账号、缺版本、缺授权）和 `accepted_diff`（已决定保留的产品差异）都不进通过率分母，单列。
这条规则的作用是：**任何一次汇报都不能靠"未测"把分母做小来抬分。**

---

## 2. 记录格式（机读，一流程一文件）

路径：`docs/biomni-parity/acceptance/<flow_id>.json`

```json
{
  "flow_id": "F1.upload_group_summary_download",
  "title": "上传 CSV → 分组汇总表 + 图 → 下载",
  "layer": ["ui", "exec", "storage"],
  "upstream": {
    "evidence_date": "2026-11-18",
    "build": "changelog_latest=clog_569401e22653@2026-10-28 / sitemap_lastmod=2026-11-17T00:30:33Z",
    "input": "parity_input_20261118.csv (24 rows, sha256=<填>)",
    "expected": "8 行均值表 + 1 张柱状图 + 2 个可下载结果文件",
    "observed": "completed 21s；2 个结果文件 group_means.csv(169B)/group_means.png(34239B)；5/8 行均值与独立计算一致",
    "verdict": "partial",
    "reason": "CSV 原文未下载，8 行未逐值核对"
  },
  "bioagent": {
    "deploy": "bioagent.cloud @ commit <sha> / health snapshot <file>",
    "input": "同一份 CSV",
    "expected": "同上",
    "observed": "not run: 无授权测试账号",
    "verdict": "blocked",
    "reason": "需要一次自建站登录态"
  },
  "compare": {
    "table_values": "unverified",
    "chart_fields": "unverified",
    "downloadable_files": "partial",
    "session_ownership": "unverified",
    "billing_count": "verified（0.19 credit）"
  },
  "evidence": ["evidence/...json", "evidence/....png"],
  "rerun": "见 §4 命令行",
  "updated_at": "2026-11-18T06:40:00Z"
}
```

**强制字段**：`flow_id / layer / upstream.verdict / bioagent.verdict / compare / evidence / rerun`。
缺 `evidence` 或 `rerun` 的记录视为无效，不算通过也不算未通过，直接不计入。

---

## 3. 判定词表（只允许这 6 个值）

| 值 | 含义 | 判据 |
|---|---|---|
| `pass` | 两端同一输入，结果可核对一致 | 表格数值逐值相等、文件可打开、字段名一致 |
| `partial` | 主结果一致，但有一项没核到 | 例如数值对但图表轴标签未核 |
| `fail` | 结果不一致或缺失 | 数值不符 / 文件缺失 / 报错 |
| `unverified` | 没测 | 没有捕获到，不许写成 pass |
| `blocked` | 缺前置条件 | 缺账号 / 缺版本 / 缺授权数据 |
| `accepted_diff` | 已决定保留的差异 | 必须引用决策出处（AGENTS.md 或 issue） |

**禁止**：把 200 响应当作成功；把"SHELL 渲染出来了"当作数据正确；把 `unverified` 折成 `pass`。

---

## 4. 首批 12 条流程与重跑方式

> 每条都写清"比什么"。比不了的字段标 `unverified`，不要猜。

### F1 上传 → 分组汇总 → 下载（最高价值）

- 输入：`parity_input_20261118.csv`（4 基因 × 2 组 × 3 重复，均值是整数，便于逐值核对）
- 步骤：新建任务 → 附 CSV → 发送"按 gene+group 求均值，出表 + 柱状图，存 csv/png" → 等 completed → 下载两个文件 → 刷新页面
- 比：8 行均值逐值、图表 gene 顺序与组名、两个文件的存在性/可打开性、会话归属项目、账单增量
- 上游证据（本轮，两次）：`completed`，20.9 s；`group_means.csv` 169 B / 8 行、`group_means.png` 34,239 B / PNG 1200×800；
  **8/8 行数值与独立复算逐值一致**（输入原文与输出文件均从会话下载后比对），图表 4 基因 × 2 组与表同源
- 我方：`blocked`（无账号）
- 重跑：

```bash
# 上游（需登录态）
node scripts/parity-e2e-task.mjs --site biomni --csv data/parity_input_20261118.csv
# 我方
node scripts/parity-e2e-task.mjs --site bioagent --base https://bioagent.cloud --cookie-jar ~/bioagent-session.json
```

> 注：`parity-e2e-task.mjs` 尚未入库，属于本框架要求交付的第一个脚本（见 §7 T1）。
> 本轮的手工等价路径已跑通，可作为脚本的参照实现：
> 上传 → 发送 → `GET /v2/agent/{sid}` 轮询 `session_status` → `GET /v2/files/sessions/{sid}/results/tree`
> → `GET /v2/files/results/{result_id}/download`（返回预签名 URL）→ 本机下载 → 复算比对。

### F2 中断与续跑（**不是"取消"**）

上游没有 stop/kill，只有 pause/resume。任何按"取消→重跑"设计的验收项一开始就测错了对象：

```text
running --pause--> paused      UI: "Interrupted" + ▶ 恢复键；API: session_status="paused"；tool: NotebookRun paused
paused  --resume-> running     "Interrupted" 消失；随后 completed，同一 cell 一次 run
```

- 必须抓到的中间态：`paused`、transcript 的 `Interrupted` 标记、tool 消息的 `paused` 字样
- 续跑判定**不能靠耗时**（脚本幂等会骗人），必须靠 tool 消息：`ran 1 code cell(s)` 且没有第二个 cell
- 我方若实现为"取消/终止"，记 `mismatch`，而不是 `accepted_diff`

### F3 重试（failed → 新 run，且不重复计费）

- 状态迁移必须抓到两端各自的中间态；只抓到终态记 `unverified`
- 比：重试是否复用同一 session、账单是否重复
- 注意：上游"继续"（F2）与"重试"是两件事，不要混为一谈

### F4 刷新恢复

- 任务完成后刷新页面：消息、结果文件、执行轨迹三项都要在
- 只有结果在、轨迹不在 → `partial`（这是最容易漏的一项）
- 上游证据（本轮）：reload 后消息 11 条（含 1 条 `System notice: worker-0 hibernated…`，属系统通知不是重复提交）、
  2 个结果文件、`execution_trace/` 均在，图表正常渲染 → `pass`
- 判读提醒：**消息条数会随系统通知增长**，比对时要比"角色分布 + 用户消息集合"，不要比 total

### F5 会话归属（private / shared）

- 上游事实：`visibility: "private"`，且私有任务对项目成员与 Admin 都不可见
- 比：新建任务的默认可见性、切换后的列表可见性、Admin 视角

### F6 账单计数

- 上游：`/billing/balance` → `daily_credit_usage`；本轮一条小任务 = 0.19 / 40
- 比：同一输入下两端计费单位与增量（我方是积分/次数，属 `accepted_diff`，但增量必须可读）

### F7 技能入口 → 输入 → 产物

- 比：技能详情 → 运行 → 产物落盘位置；这是"技能 101 项 / 工具回执 41 份"与真实任务之间缺的那一环

### F8 / F9 / F10 Atlas / MJFF 三态

- **前置：应用不是独立路由，是 `/new?app=<slug>` 建会话**；应用在跨源 OOPIF（`blob:` iframe）里，
  必须连 `type=iframe` 的独立 target 才能读 DOM。不按这条做，会把"读不到"误判成"没实现"。
- F8 已录制详情（Atlas `ad` / `APP`；MJFF `TMEM175`）：字段、排序、返回导航
- F9 未录制疾病/详情（Atlas `ALS` / `FTD`）：**上游是查真库、能出数**（ALS 195 targets、FTD 84 targets，列头随疾病变化）；
  我方若落到 `query snapshot not captured`，记 `gap`，不能记 `accepted_diff`
- F10 空结果（FTD 下搜不存在靶点）：上游表体清空、表头保留、总数不变（仍显示 `84 targets`）、**没有"无结果"文案**
- 关键事实：两个 App 的前端包与我方归档**逐字节相同**（Atlas 841,544 B / MJFF 566,624 B），
  差异只在数据层——`app.query` 发的是真 SQL（MJFF `FROM targets`；Atlas 每疾病一条 1.3 万字符计算型 CTE）。
  因此 F9 的通过条件不是"多录快照"，而是"`app.query` 能被执行并返回真实行"。
- 现状：4 个模板 5 条快照，2,413 个候选状态中 2,408 未录制（`APP-QUERY-UNCAPTURED-20261110.md`）

### F11 控件三问（替代"控件覆盖率"）

对每条控件只问三件事，答不出就记 `unverified`：

```text
是否出现（DOM 里有可访问名）
点击后发生什么（状态/请求/导航）
刷新后是否保留（持久化）
```

- 已有计划：`scripts/parity-runtime/plan.authed.json`，12 页 / 175 控件，一条命令可跑
- 剩余 781 条按缺的前置条件分 5 组：`archived-app` 577、`task-session` 103、`reference-skill-id` 80、`reference-project-id` 7、`overlay` 14
- 闭合校验：13 partial + 15 missing + 14 n/a + 175 queued + 781 excluded = 998

### F12 locale 一致性（新增，本轮实测长出来的）

同一条流程必须在 **zh 与 en 两套 locale 下都成立**。只看中文或只看英文都会漏掉整类缺陷。

```text
判据：同一 URL，分别以 bioagent.locale=zh / en 打开，
     Runtime.evaluate 与 Page.captureScreenshot 都要在 2 s 内返回，
     且渲染出的关键内容（行数/标题/表格）两态一致。
```

本轮实证（我方 `/workbench/apps/target-atlas`）：

| locale | 求值 | 截图 | 结论 |
|---|---|---|---|
| `en` | 1 ms | 190,364 B，`147 targets` 表格完整 | pass |
| `zh` | 8–12 s 超时 | 超时 | **fail（P0）** |

根因：中文框架本地化词表里一条 `"Target Atlas":"Target Atlas"` 自映射 + 无条件赋值 + `characterData` 观察器 → 自触发死循环。
同类风险面：任何"对 iframe 做全量 DOM 改写 + MutationObserver"的实现，都要用 F12 回归。
重跑：`LOCALE=zh node scripts/atlas_verdict.mjs <url> out.json`（见 `OURS-ATLAS-FREEZE-20261118.md`）。

**F12 首次实际回归（2026-11-18 第三轮，PR #678）**：补丁落地后在本地 fixture 上跑五组对照，判据三条全部满足——

| case | `Runtime.evaluate` | `Page.captureScreenshot` | 内容一致 |
|---|---:|---|---|
| `old-zh`（修复前） | **超时 2,001.68 ms** | 超时 0 B | — |
| `new-zh` | **1.23 ms** | 46.50 ms / 88,731 B | 147 行、9 处 `Target Atlas` |
| `new-en` | **1.10 ms** | 44.28 ms / 77,970 B | 147 行、9 处 `Target Atlas` |

zh/en 耗时比 **1.12×**，远低于 3× 门槛；`new-zh` 与 `old-zh-nokick`（同旧代码、不注入后续 mutation）截图 md5 相同，说明修复未改变最终渲染。
**已在生产复验通过（2026-11-19，`84a558ac`）**：生产 `bioagent.cloud` 真实登录态下 zh `evaluate` 2 ms / 截图 120 ms，en 2 ms / 75 ms，帧内 147 行表格完整、无冻结。详见 `RELEASE-F12-20261118.md` §⑦ 与 `ATLAS-BETA-MAILTO-20261118.md`。

---

## 5. 版本绑定（每条记录必须能回答"对的是哪个版本"）

| 端 | 锚点 | 取值方式 |
|---|---|---|
| 上游 | changelog 最新条 + 静态资源 Last-Modified + sitemap lastmod | `GET /v2/changelogs/latest`；`curl -sI` 任一 chunk |
| 我方 | commit sha + `/api/health` 快照 | `git rev-parse HEAD`；`curl -s https://bioagent.cloud/api/health` |

本轮实测锚点（可直接复用）：

```text
上游: changelog_latest = clog_569401e22653 (2026-10-28)
      静态资源 Last-Modified = 2026-11-17T00:29:55Z
      私有 API 面 116 条路径；capabilities 84；flags 27
我方: health.capabilities = {apps,cloudStorage,hpcPipelines,drawMolecule,autoMode,cronJobs}=true,
      subagentTrace=false, sessionDetailSource="a1"
```

**一处必须记账的矛盾**：我方 `subagentTrace=false`，而审查文称"子代理追踪已有渲染实现（trace-timeline.tsx, 35KB）"。
代码在、开关关，这两件事要分别记：能力 `exists`，对用户 `not enabled`。

---

## 6. 已约定的产品差异（记 `accepted_diff`，不追平）

| 差异 | 决策出处 | 处理 |
|---|---|---|
| 蓝色主题 | 仓库产品约定（AGENTS.md） | 不追求像素一致 |
| 币种 / 计费策略 | 同上 | 只比"增量可读"，不比"数值相等" |
| 公开品牌 BioAgent ≠ Biomni | 退役品牌约定 | 文案层面不追平 |

---

## 7. 落地顺序（每步都有退出条件）

| # | 动作 | 退出条件 |
|---|---|---|
| T1 | 写 `scripts/parity-e2e-task.mjs`（CDP 驱动，两端同一脚本，输出 F1 格式 JSON） | 上游跑出 `partial` 以上，且记录里 `evidence` 可复算 |
| T2 | 跑 F1 我方半程 | 拿到 `pass` 或明确的 `fail` 列表 |
| T3 | 跑 F2/F3/F4 | 三个状态迁移各有截图或响应 |
| T4 | 跑 `plan.authed.json` 的 12 页 175 控件 | 175 条从 `queued` 变成有判定的值 |
| T5 | Atlas/MJFF 三态各一条 | 至少证明"未录制 → 错误态、不编造" |
| T6 | 用本框架出一次汇总 | 三个数分开报，且每个 fail 都能指到 evidence |

---

## 8. 本轮已知阻塞（写进记录，不隐藏）

```text
上游登录态: 14:36 CST 曾失效 → 15:00 持有人重新 SSO，已恢复（本轮 F1/F4/F2 均在恢复后完成）
我方账号:   仍无授权测试账号（无法在 bioagent.cloud 建任务）
测试任务:   4 个测试会话已全部 DELETE 并验证 404
            sess_69a049fafd79 / sess_9ba21fd45b22 / sess_0c0fb865ed6a / sess_17b7d6dd1711
应用数据层: app.query 是真实 SQL，需 Postgres 四张表（diseases/targets/dashboard_metrics/
            target_disease_profiles）才能回答未录制疾病；这是 F9 的真正阻塞，不是截图产量
```

`blocked` 是结果，不是失败。但 blocked 必须带"解除条件"，否则下一轮还会停在同一处。

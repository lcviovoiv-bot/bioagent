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

## 4. 首批 11 条流程与重跑方式

> 每条都写清"比什么"。比不了的字段标 `unverified`，不要猜。

### F1 上传 → 分组汇总 → 下载（最高价值）

- 输入：`parity_input_20261118.csv`（4 基因 × 2 组 × 3 重复，均值是整数，便于逐值核对）
- 步骤：新建任务 → 附 CSV → 发送"按 gene+group 求均值，出表 + 柱状图，存 csv/png" → 等 completed → 下载两个文件 → 刷新页面
- 比：8 行均值逐值、图表 gene 顺序与组名、两个文件的存在性/可打开性、会话归属项目、账单增量
- 上游证据（本轮）：`completed`，21s，`group_means.csv` 169 B、`group_means.png` 34,239 B，5/8 行数值与独立计算一致
- 我方：`blocked`（无账号）
- 重跑：

```bash
# 上游（需登录态）
node scripts/parity-e2e-task.mjs --site biomni --csv data/parity_input_20261118.csv
# 我方
node scripts/parity-e2e-task.mjs --site bioagent --base https://bioagent.cloud --cookie-jar ~/bioagent-session.json
```

> 注：`parity-e2e-task.mjs` 尚未入库，属于本框架要求交付的第一个脚本（见 §7 T1）。

### F2 取消（running → cancelled）
### F3 重试（failed/cancelled → 新 run，且不重复计费）

- 状态迁移必须抓到两端各自的中间态；只抓到终态记 `unverified`
- 比：取消后资源是否释放、重试是否复用同一 session、账单是否重复

### F4 刷新恢复

- 任务完成后刷新页面：消息、结果文件、执行轨迹三项都要在
- 只有结果在、轨迹不在 → `partial`（这是最容易漏的一项）

### F5 会话归属（private / shared）

- 上游事实：`visibility: "private"`，且私有任务对项目成员与 Admin 都不可见
- 比：新建任务的默认可见性、切换后的列表可见性、Admin 视角

### F6 账单计数

- 上游：`/billing/balance` → `daily_credit_usage`；本轮一条小任务 = 0.19 / 40
- 比：同一输入下两端计费单位与增量（我方是积分/次数，属 `accepted_diff`，但增量必须可读）

### F7 技能入口 → 输入 → 产物

- 比：技能详情 → 运行 → 产物落盘位置；这是"技能 101 项 / 工具回执 41 份"与真实任务之间缺的那一环

### F8 / F9 / F10 Atlas / MJFF 三态

- F8 已录制详情（Atlas `ad` / `APP`；MJFF `TMEM175`）：字段、排序、返回导航
- F9 未录制详情（如 Atlas `SNCA`、MJFF `OGA`）：必须落到 `query snapshot not captured` 错误态，**不允许编造数据**
- F10 空结果：语义应为"查得到但为空"，不是"加载失败"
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
上游登录态: 2026-11-18 14:36 CST 失效（WorkOS 重定向到 signin.phylo.bio）
我方账号:   无授权测试账号（无法在 bioagent.cloud 建任务）
测试任务:   sess_69a049fafd79 仍留在参考账号中，需重新登录后删除
```

`blocked` 是结果，不是失败。但 blocked 必须带"解除条件"，否则下一轮还会停在同一处。

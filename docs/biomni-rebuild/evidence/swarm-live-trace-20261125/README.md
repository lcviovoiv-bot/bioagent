# Biomni Swarm 活体取证（2026-11-25）

> 对象：`https://biomni.phylo.bio`（前端）+ `https://api.phylo.bio`（后端）
> 授权边界：**只读、匿名、不登录**。未使用任何账号 cookie、未发起写请求、未消耗任何付费额度。
> 取材：三个官方公开回放（share_e0967… / share_643d… / share_2c623…）+ 当前线上前端 chunk + `snap-stanford/Biomni@77488682`。
> 取证时刻：2026-11-25 13:55–15:45 CST。

---

## 0. 结论先行

**最重要的一条：公开回放不是几张截图，而是一套匿名可读的只读 API。** 它把「计划 → 成员 → 时间 → 消息 → 产物」五层都暴露了，只有成员自己的工具轨迹不暴露。所以「一次运行到底发生了什么」这次是**可以按字段复算**的，不需要靠截图猜。

| 层 | 端点 | 是否匿名可读 | 关键载荷 |
|---|---|---|---|
| 计划 | `/swarm/tree` → `swarm_plan` | ✅ | 110 / 17 / 13 条 task，含 `kind/under/count/builds_on/next` |
| 成员 | `/swarm/tree` → `nodes` | ✅（**500 条封顶**） | `session_id/parent/task_name/role/todos` |
| 消息 | `/swarm/channel` | ✅（分页 `?before=`） | `from/to_task_name` + `kind` + `created_at` |
| 根轨迹 | `/`（根载荷 `messages`） | ✅ | 152 / 247 / 324 条，含 `tool_calls` |
| 成员轨迹 | `/messages?session_id=` | ❌ **参数被忽略** | 500 个 session_id 返回同一份载荷 |
| 工作区 | `/swarm/workspace?path=` | ✅ 元数据 / ❌ 字节 | **1448 / 744 / 18** 个文件的路径 + 大小 + `last_modified`（见 `05-workspace-tree.md`） |
| 工作区字节 | `/swarm/workspace/url?key=&inline=` | ✅ **可下载** | 签发 1 小时 S3 预签名；无 `key` → 422，错 `key` → 仍 200（见 `06-r3-tournament-artifacts.md`） |
| 产物 | `/results` + `/files/{id}/download` | ✅ 元数据 + ✅ 字节 | 含 `message_id` 溯源 |

四个原定指标现在都有取值口径，且**不再需要付费运行**：

| 指标 | r1 罕见病图谱 | r2 CYP 模型 | r3 假设锦标赛 |
|---|---|---|---|
| 计划成员数 | 110（10 系统 + 100 疾病；aspect 层不在计划内） | 50（5 轮 × `count:10`） | 7（5 提案 + 2 评审） |
| 实际成员数 | **500（截断，真值 ≥500）** | 50 | **9**（多出 Reviewer C/D） |
| 并发峰值 | 频道事件推 366，**不可当并发用**（见 §3.3） | 10（与官方"10 at a time"一致） | 5 |
| 产出数 | 104 个结果条目（100 张 KG + 1 图谱 + 3 轨迹） | 51 行排行榜（1 基线 + 50 实验）+ 13 个公开产物 | 7 个公开产物（含 1 份 PDF） |

**三个反直觉的发现**（都是硬证据，不是推断）：

1. **计划里承诺的成员可以从未被创建，工作被父节点吸收。** r1 计划里 110 条任务，只有 102 条落成了 session；缺席的 8 个心血管疾病（Loeys-Dietz、Brugada、CPVT、Romano-Ward、ACM、Williams-Beuren、HLHS、LVNC）**一张知识图谱都不少**，是系统任务自己写的。**2026-11-26 补测后这条要加严**：真正的缺口在 aspect 层——92 个疾病按「每病 9 个 aspect agent」应得 828 个，实际只有 398 个，且只有 14 个疾病凑齐，详见 `05-workspace-tree.md`。
2. **计划会写两层，但执行只有一层半。** r2 的 plan 有 12 个 `step`（Setup/Research/Merge/Report），树里一个都没有；`step`/`decision` 从不获得 session（r3 的 5 step + 1 decision 同样如此）。节点数永远等于 `kind=task` 的 `count` 之和。
3. **成员之间零条点对点消息。** 三份回放共 **2 549** 条频道消息，按树结构逐条判定祖先关系后：下行（父→子）1 121、上行（子→父）1 428、**兄弟 0、跨枝 0**。所谓"共享发现"是子任务上报父任务、父任务再转发给另一个子任务——r1 有一条完整的四跳实例（运动系统 → 根 → 神经系统 → 疾病成员，40 秒），见 `07-r1-chapter-authorship.md §4`。
4. **跨疾病/跨轮的"汇总"不在计划里，是成员的交付物。** r1 的十章正文由 10 个系统级成员各写一章（合同第 5 条 + todo + 产物形态三重一致），根会话只写合同与中转；r2 的五份 round brief 由根会话写成，成员读文件而非读人（`builds_on` 指向 `kind=step` 幻影节点）。见 `07`、`08`。

---

## 1. 官方规格（已逐字摘录）

来源：[Biomni Swarm 发布说明](https://phylo.bio/blog/biomni-agent-swarm)，2026-11-24。

| 规格 | 原文 | 可核性 |
|---|---|---|
| 规模上限 | "Biomni sizes each swarm to the task, **up to 1000 agents, with 10 running at a time**" | r2 实测每轮 10 并发 ✅；r1 受 500 树上限约束 ⚠️ |
| 套餐 | "in beta for **Pro and Team** users" | 未验证（需登录） |
| 计划审批 | "**approve the plan** Biomni proposes, **including how many agents to run**" | ✅ 见 §2 |
| 中途干预 | "Watch the agents work in the **Agents** panel, and **message the swarm at any point** to steer it" | ✅ r3 idx91 实测 |
| 产物检查 | "Get one report back in **Results**, with **every agent's steps open to check**" | ⚠️ 公开回放只能看成员**消息与 todo**，看不到工具步骤 |
| 覆盖图 | "This **depicts coverage, rather than the execution tree**" | ✅ 与我们找到的执行树确实不同源 |
| r2 数字 | 五轮 × 十次；0.784 → 0.7037；**−10.2%**；最优单模 KPGT 0.730；冻结验证集，测试集未评 | ✅ **全部可由产物 CSV 复算**（§3.2） |
| r3 数字 | 25 + 8 = 33 条；**180 次两两比较**；336 篇文献；102 页；约 75 分钟 | 180 ✅（120+60 字面量）；102 页/336 篇未核 |
| r1 数字 | **500 个 agent**；100 疾病；4,539 triples；1,794 个开放试验；11 个跨系统共享基因 | 1,794 ✅；4,539 ❌ **在产物里查不到**（见 §3.1 陷阱） |

---

## 2. 计划审批契约（BioAgent 聊天入口的直接依据）

三个回放走的是同一条状态机，字段级可核：

```text
EnterPlanMode(reason, description)          → {"enter_plan_mode": true}
ExitPlanMode(title, description)            → 生成 plan_review 卡
plan_review = {status:"pending", review_type:"plan_mode_exit",
               title, plan_markdown}        ← 给人看的计划（24.7k~26.9k 字符）
[可选] 用户 plan_feedback 自由文本          ← r1 idx14 唯一一次
[可选] ExitPlanMode 第二次                  ← 计划改写后重新提交
用户 plan_approval: "Approved. Please start from this plan."
```

五个容易被抄错的点：

1. **计划有两份表示，不是一份。** `plan_markdown` 给人读（含 9 个 aspect 的说明、分工、产物路径约定）；`swarm_plan`（110 条 JSON）给图和调度读。两者条目数不同——markdown 讲"每个疾病 9 个 aspect"，JSON 里根本没有 aspect 层。**必须做一致性校验，否则会出现"批的计划"和"跑的图"不是一回事**（r1 就是这样翻车的）。
2. **批准不是一个状态位，是一条消息。** 三份回放的 `plan_review.status` 全都停在 `"pending"`，即使后面已经有 `message_kind="plan_approval"` 的用户消息。要判"是否已批准"，得看有没有 `plan_approval` 消息，不能看 review 状态。
3. **"用多少 agent"是审批的一部分。** r2 的澄清问题第 4 条直接问预算：`"~5 rounds × (1 research task + 10 model children) = ~55 child tasks, all billed to you. Proceed?"`。
4. **用户可以放弃选择权，系统会代选。** r1 的 `AskUserQuestion` 返回 `{"blocking": false, "status": "delegated", "instruction": "The user delegated these choices to you. Choose whichever option you think is best, record material assumptions, and continue without waiting for a response."}`（idx49）。这条必须建模，否则 50 个 agent 的等待态会卡死。
5. **批准之后仍可能推翻计划。** r1 批准的是"每病 9 个 aspect agent（~1010 任务）"，运行时撞上 500 上限，负责人**在批准后重新发起阻塞式澄清**，用户回"用合理默认值"，负责人自选"每病 3 个 agent"，然后 **Edit 改写 `CONVENTIONS.md`** 落地新约定。

---

## 3. 三个回放的实测（每条可复算）

复算脚本：`tools/r1-analysis.mjs`、`tools/r2-analysis.mjs`、`tools/r3-analysis.mjs`、`tools/concurrency.mjs`、`tools/peer.mjs`。

### 3.1 r1 罕见病图谱：计划 110，实际 102，产物 100

| 事实 | 位置 | 说明 |
|---|---|---|
| plan = 110 条，全 `kind=task`，无 aspect 层 | `data/r1_swarm_tree.json` → `swarm_plan.tasks` | 10 条 `stage="Organ systems"` + 100 条疾病（`under`=系统名） |
| 计划自述压缩原因 | `swarm_plan.tasks[0].note` | "Each disease task starts **3 parallel aspect agents** (9 section files) due to the **500-task tree cap**" |
| 树 = 500，`truncated=true` | `swarm/tree` | 深度分布 `{0:10, 1:92, 2:398}` |
| 8 个疾病无 session，但有 KG | 集合差 | 缺席 = Loeys-Dietz / Brugada / CPVT / Romano-Ward / ACM / Williams-Beuren / HLHS / LVNC |
| 树里没有的 8 个，`results` 里一个不少 | `data/r1_results.json` | `onlyInTree=[]`、`onlyInResults=8`（正是这 8 个） |
| 产物共 104 | `results.total=104` | `knowledge-graphs/` 100 + 根 1 + `execution_trace/` 3 |
| 产物不带成员归属 | `results[*].session_id=""`（104/104） | `message_id` 全部指向**根会话**消息（100 张 KG 指向 idx150/152 的 Bash） |
| 计划落盘形态 = 一个文件 | `execution_trace/SWARM.json` | 内容 `{tasks:[...110]}`，与 API 的 `swarm_plan` 同构 → **计划不是数据库表，是一个 JSON 文件** |
| 频道 2380 条 | `data/r1_channel_full.json` | `started 500 / finished 1037 / note 801 / result 32 / question 10` |
| 成员关系全是父子 | `tools/peer.mjs` | 子→父 1321，父→子 1059，**peer=0** |

**两个必须记住的陷阱：**

- **"500 个智能体"是截断值。** 回放页自己写着"显示前 500 个智能体"，树 `truncated=true`，计划里那个 note 又说需要 ~1010。所以 500 是**下界**，官方博客的"500 agents took part"与"截断阈值 500"在数值上重合，二者无法区分。
- **4,539 triples 在产物里查不到。** 我在 3.87 MB 的 `report_rare-disease-atlas.html` 里 grep `4,539`/`4539`，6 处命中**全部落在 DOI 里**（`10.1177/08830738251374539`）。这类"数字在文档里出现"的假阳性，只能用上下文窗口排除。`1,794` 是作为独立数字出现在页面里的，可信。

### 3.2 r2 CYP：跨轮交接是真的，而且写死在指令里

| 事实 | 位置 | 说明 |
|---|---|---|
| 50 节点 = 5 轮 × 10 | `r2_swarm_tree.json` | 命名 `R1 Idea: <slug>`…`R5 Idea: <slug>`，每轮 10 个 |
| 12 个 step 一个都没落成节点 | 同上 | plan 17 条 = 12 step + 5 task(`count:10`)；节点数 50 = Σ`count` |
| 跨轮交接有原文 | `r2.json` idx96 | "**ROUND 2, building on the round-1 winner: Chemprop D-MPNN multitask, macro-RMSE 0.7425**"，并给出 `{ROOT}/round1/05-public-data-mixing/chembl_public_curated.csv` |
| 每轮都带上一轮冠军 | idx158/195/223 | 0.7243 → 0.7214 → 0.7060 |
| 排行榜可复算 | `data/r2-leaderboard.csv` | 51 行 = 1 基线 + 50 实验 |
| 轮内最优 | 复算 | 0.7838 → 0.7425 → 0.7243 → 0.7214 → 0.7060 → **0.7037**，相对基线 **−10.2%** ✅ 与官方一致 |
| 交接的"消费"层不可见 | 断点 | 成员轨迹不公开；根会话 `Read` 只调用 2 次（README、PLAN.md），读产物全靠 `Bash`+python |
| 墙钟被污染 | `r2_channel_full.json` | 151.3 h，**14 次 worker 休眠/恢复**，用户两次介入（"seems like it is all completed?" / "continue"）→ 不能用它推并发 |

### 3.3 r3 假设锦标赛：180 场是真的，但"批评→修改"缺一环

| 事实 | 位置 | 说明 |
|---|---|---|
| plan 13 条，节点 9 个 | `r3_swarm_tree.json` | 7 task 落成节点 + **Reviewer C/D 运行时新增**（C 评演化 E01–E04，D 评 E05–E08，且 `builds_on=["Reviewer C"]`） |
| 5 step + 1 decision 无节点 | 同上 | `Setup/Merge/Tournament/Evolve/More rounds?/Report` 全部只存在于 plan |
| 180 场比较 | `r3.json` idx140 / idx234 | 第 1 轮 120 场（9–10 场/假设），第 2 轮结束累计 180 场、33 条 |
| 120 场里只有 114 对唯一 | `r3-trace.md` | H14–H19 各打了 4 次，重复只出现在第 6–10 轮 → 对应 `next_round()` 的 `next(...,0)` 回退 |
| 编排器可部分还原 | 载荷 `messages[0].attached_skills[0].snapshot.content` | **完整 SKILL.md 34,692 字符**内嵌在请求体里；`models.py` 抓到 ~95%，`orchestrator.py` 只抓到 280–420 行 |
| 中途改方向有实测 | idx91 → idx94 | 用户："Give me 1 integrated PDF report in Phylo style with all hypotheses."；183 → idx286 产出 `report_metastasis_discordance_coscientist.pdf`（此前 idx69 是 `report_swarm_status.html`）→ **交付物格式确实变了** |
| 频道只有 18 条 | `r3_channel_full.json` | 只有 `started 9 / finished 9`，**没有一条 note** → 说明"共享发现"在 r3 走的是文件，不是频道 |

**并发这条要分开说。** 用频道 `started/finished` 配对算重叠：r1 峰值 366、r2 峰值 10、r3 峰值 5。r2 的 10 恰好等于官方"10 running at a time"，但 r1 的 366 说明**频道事件是任务生命周期，不是算力并发**——几百个 session 可以同时"已启动、在排队"。所以：**并发峰值不能用频道事件算**，这条留到真实任务里用 Agents 面板的实时状态核。

---

## 4. 前端当前构建（2026-11-25）

指纹：`webpack-aa0907bef9cc231b.js`，Sentry debug id `49b758e5-acec-460b-a0fd-549f95f464d2`，`buildId` 未暴露；首屏 64 个 chunk，全量 128 个 / 11.59 MB。**所有 `.js.map` 均 404** → 只有压缩后的 chunk，没有原始 TS。

三条关键定位（详见 `03-frontend-index.md`）：

- **同一组件、两套数据源。** chunk `7597` 里 `swarm/{tree|channel|workspace}` 对回放映射成 `/v2/public/replays/{share}/swarm/{tree|channel|...}`，对在线会话映射成 `/v2/agent/{sid}/{child-tree|task-channel|...}`。所以 11 月 3 日看到的 `child-tree` 并没有退场，它是**在线侧的同一接口**，回放侧是它的只读孪生。
- **`swarm_plan` 仍由前端 zod 解析**（chunk `3852`：`plan: safeParseSwarmPlan(u.swarm_plan)`），并新增了 `rootStatus / rootBackgroundWork / rootAwaitingInput` 三个根状态入参。
- **产物下载走专门的公开路径** `/v2/public/replays/{share}/files/{result_id}/download`（`?inline=true` 用于预览）。这条以前没测过，是本次能拿到 `SWARM.json`、`leaderboard.csv`、`PLAN.md`、3.87 MB 图谱的原因。

---

## 5. 上游公开仓库（`snap-stanford/Biomni@77488682`，2026-11-16）

- 唯一入口 `A1.go()`（`biomni/agent/a1.py:1759`），主循环是 LangGraph `StateGraph`（`configure()` = `a1.py:1289`），`generate → execute → generate`，`recursion_limit=500`。
- 工具是**静态字典** 224 个（`utils.py:845` 读 22 个 `tool_description` 模块），执行方式是**让模型写代码再 exec**（`run_python_repl` → `exec(..., _persistent_namespace)`），没有 function-calling 路由。
- 观察结果以 `AIMessage("<observation>…")` 回填，不是 `ToolMessage`（`a1.py:1550`）。
- **公开仓库不含任何 Swarm 调度器、子智能体、计划审批、成员产物交接**；README:405 自认"executes LLM-generated code with **full system privileges**"。
- 所以：`A1` 是"单智能体内核"，可以对齐；Swarm 的**计划/调度/租约/计费**只能从线上行为反推（本次已给出契约，实现仍未知）。

---

## 6. 没做完的部分（明确标注，不要当成已验证）

1. **真实小任务未执行。** 没有登录账号、未消耗额度，因此以下四项仍是空白，必须在自己的账号里补：① 并发是否真的被限到 10；② 刷新后计划/成员/产物能否按原样恢复；③ 运行中改方向时"由谁确认、哪些未完成成员能看到"；④ 成员是否只看到父任务转达的内容。
2. **成员轨迹不可得。** 公开回放只给根会话一条流，成员的工具步骤、读写了哪些文件，都看不到。`results[*].session_id` 是空串，产物连"谁生成的"都不记。
3. **4,539 triples / 336 篇文献 / 102 页** 未核（前两项在产物里查不到或未取到 PDF）。
4. **~~`/swarm/workspace` 未探测~~ → 已于 2026-11-26 补测**：元数据全公开（r1 1448 / r2 744 / r3 18 个文件，含 `last_modified`）。补测同时推翻了「树无时间戳」这一条，并暴露出 aspect 层只有 398/828、r2 轮次非串行、r3 比较账本只存在于工作区。详见 `05-workspace-tree.md`。
5. **~~工作区文件字节不可得~~ → 2026-11-26 再次推翻**：前端 chunk `7597` 里 `workspace/url?key=&inline=` 会签发 S3 预签名地址，r3 的 18 个文件（含 180 场比较账本、四份评审、33 条假设正文）全部可读。同一端点对 r1、r2 同样有效：r1 的 `CONVENTIONS.md` + 10 章正文、r2 的 5 份 round brief + 51 份 `result.json` 已落到 `data/ws-r1/`、`data/ws-r2/`。详见 `06`、`07`、`08`。
6. **~~r3 的 Elo 不可复现~~ → 2026-11-26 第三次推翻**：K 不需要 `apply_match_result` 也能反推。规则是**初始 1200 / div 400 / 前 5 场 K=32 / 之后 K=16**，用它复现 notebook 里 11 个快照的 **250/250 个评分单元格零误差**。第二阶段的 17/33 偏差不是 K 取值问题（扫遍 K 与初始分都无解），是阶段切换时的隐藏状态。详见 `09-r3-elo-k.md`。
7. **成员工具轨迹**仍不可得（`/messages?session_id=` 参数被忽略），r3 的成员级 Elo 轨迹是靠编排者自己每 12 场打印一次才留下的——**属运气可复现，不属机制可观测**。

---

## 7. 文件清单

```text
swarm-live-trace-20261125/
├── README.md                        ← 本文件（总报告）
├── 01-user-flow.md                  ← 交付物1：用户流程图 + 证据编号
├── 02-execution-timeline.md         ← 交付物2：一条完整执行时间线
├── 03-frontend-index.md             ← 交付物3：前端代码索引（11-03 vs 当前）
├── 04-bioagent-gap-acceptance.md    ← 交付物4：BioAgent 差距与验收清单
├── 05-workspace-tree.md             ← 第6层：工作区文件树（1448/744/18 文件 + 时序，2026-11-26 补测）
├── 06-r3-tournament-artifacts.md    ← 第7层：r3 的 18 个文件可读化 + Elo 第一轮精确复现（2026-11-26）
├── 07-r1-chapter-authorship.md      ← 第8层：跨疾病汇总的署名（二级成员）、500 上限的三种行为、跨系统四跳中转（2026-11-26）
├── 08-r2-round-handoff.md           ← 第9层：跨轮交接的实体是 brief 文件不是子树；27/27 摘要保真；`completed` 但无产物 3 例（2026-11-26）
├── 09-r3-elo-k.md                   ← 第10层：K 值反推（1200/400/32→16@5），250/250 复现，两处平台自身账不平（2026-11-26）
├── r1-trace.md / r2-trace.md / r3-trace.md   ← 三轮逐条证据（含 E01..E30 等编号）
├── repo-biomni.md                   ← 上游仓库 path:line 索引
├── frontend-manifest.json           ← 128 个 chunk 的 url/字节数/sha256
├── images/                          ← 回放页截图（聊天室 = 成员消息≠成员步骤的证据）
├── data/                            ← 原始只读载荷（15 个 JSON + workspace/ 三份树 + ws-r3/ 18 个文件 + notebook + SWARM.json + CSV + PLAN.md）
└── tools/                           ← 可复算脚本（harvest/digest/peer/concurrency/workspace-*/aspect-*/r3-tournament-analysis/...）
```

**自检**：`node tools/verify-claims.mjs` 会把本文件与 `05`、`06` 里所有头条数字从 `data/` 重算一遍并断言。
2026-11-26 实测：**121 passed, 0 failed**（含 `07`/`08`/`09` 新增 30 条断言）。分开跑：`node tools/r2-digest-fidelity.mjs`（30 项）、`node tools/r3-elo-verify.mjs`（11 个快照）、`node tools/r3-elo-impliedk.mjs`（逐场 K）。

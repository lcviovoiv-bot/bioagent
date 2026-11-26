# 交付物 4 · BioAgent 差距与验收清单

对照基准：本次三份回放实测 + 官方规格 + 当前构建前端。BioAgent 侧以现有 `src/lib/agent/swarm/{plan,schedule}.ts` 为锚点（`plan.ts` 376 行 / `schedule.ts` 225 行，2026-11-25 读取）。

## 4.0 现状对齐速览

| 能力 | Biomni 实测行为 | BioAgent 现状 | 判定 |
|---|---|---|---|
| 计划 schema（`kind/under/count/builds_on/next`） | `swarm_plan` 对象，`count` 1..1000 | `plan.ts` 有 `PlanTask`/`SwarmPlanSchema`/`buildSwarmEdges`/`effectiveCounts` | ✅ 已对齐 |
| `step`/`decision` 不落成员 | r2 12 step、r3 5 step+1 decision **零 session** | `roundInstances` 明确 `if (task.kind !== "task") continue` | ✅ 已对齐（**这一条抄对了**） |
| 并发上限 10 | 官方 "10 running at a time"；r2 每轮恰好 10 | `MAX_CONCURRENT_AGENTS = 10`，`dispatch` 带 `clampedFrom` | ✅ 已对齐 |
| 规模上限 1000 | 官方 "up to 1000 agents" | `MAX_AGENTS_PER_SWARM = 1000`、`MAX_NODE_COUNT = 1000` | ⚠️ 只对了一半，见 G1 |
| **树级 500 子任务硬上限** | r1 撞上并被迫重规划（~1010 → 410） | **无此约束** | ❌ G1 |
| 成员命名约定 | `<plan name>: <suffix>`（`R1 Idea: 01-chemprop-multitask`） | `suffix = String(ordinal)`（纯序号） | ❌ G2 |
| 计划版本化（批准后再改） | r1 两版计划 + 批准后二次澄清 + 改 `CONVENTIONS.md` | 未见（`validatePlanForWrite` 只做写入校验） | ❌ G3 |
| 批准语义 | `plan_approval` 是**独立消息**，`plan_review.status` 仍 `pending` | 需核对；历史上有 `plans/[revision]/approve` 路由 | ❌ G4 |
| 用户放手（delegated） | `{blocking:false, status:"delegated", instruction:"…choose…"}` | 未见 | ❌ G5 |
| 成员通信 | **只有父子**，`peer=0/2550` | 未见频道模型 | ❌ G6 |
| 产物归属 | `results[*].session_id=""`（上游自己也不记） | — | ➖ 上游也没有；BioAgent 若记反而是增强 |
| 成员轨迹可见性 | `features.showSubagentTrace` 开关；公开回放看不到 | 待核 | ⚠️ G7 |

## 4.1 验收清单（可直接写成测试）

| # | Biomni 可观察行为 | 证据 | BioAgent 对应模块 | 验收动作 | 预期结果 |
|---|---|---|---|---|---|
| **G1** | 一棵任务树最多 500 个子任务，且**计入所有曾创建的任务**（不是存活数）。撞限后：先重试一次，仍失败则该分支由父任务自己完成（in-task fallback） | r1 idx44「a task tree can hold at most 500 child tasks」；idx97「the 500-task cap counts all tasks ever created, not live ones」；idx77 授权 in-task fallback | `swarm/plan.ts`（`MAX_NODE_COUNT`）+ `swarm/schedule.ts`（`dispatch`/`clampedFrom`） | 构造 plan：10 系统 × 10 病 × 9 方面 = 910 个 `count:1` 成员，`maxAgents=1000`；跑调度器 | ① 在 **500** 处拒绝/收敛，而不是放到 910；② 拒绝时必须产出结构化错误（含 `cap:500`、`requested:910`、`remaining`），不能静默截断；③ 被截断的节点状态为 `skipped` 且带 `absorbedBy=<父节点>`，不能是 `done` |
| **G2** | 成员名 = `<计划任务名>: <后缀>`，后缀来自实际派发（`R1 Idea: 01-chemprop-multitask`），下游按**后缀配对**连线 | r2 50 节点命名；11-03 的 `suffix match` + 轮转兜底 | `schedule.ts` `roundInstances`（现为 `suffix: String(ordinal)`）+ 图的配对逻辑 | 给定 plan `R1 Idea count:10`，派发 10 个成员并记录 `task_name` | ① 成员 `task_name` 形如 `R1 Idea: 01-xxx`（有序号前缀或 slug）；② 相邻两节点按后缀一一配对，**不是 6×6 全连**；③ 后缀配不上时有轮转兜底，不产生孤立簇 |
| **G3** | 计划可多版本；批准后仍可因平台约束重规划，重规划要重写计划文件并留痕 | r1 idx13/21 两版（24,725 → 24,896 字符）、idx60「plan re-recorded with 110 nodes」 | 需新建：plan revision（历史上曾有 `plans/[revision]`） | 批准 → 触发上限 → 重规划 | ① 产生 revision 2 并保留 revision 1；② 当前生效版本可查；③ 图上"计划 vs 实际"能显示差异（哪些节点被吸收） |
| **G4** | 批准是**一条用户消息**（`message_kind=plan_approval`），不是 `plan_review.status` 的翻转；UI 另有 `{pending, approved, request_changes, rejected}` 四态 + `Auto-approved` | r1/r2/r3 `plan_review.status` 全为 `pending`，但都有 `plan_approval` 消息；`9033` 四态映射 | 聊天消息模型 + 审批路由 | 发一次批准，检查两处 | ① 落一条 `plan_approval` 消息；② 若同时改 review 状态，需与上游一致**或**明确标注为增强；③ "Auto-approved" 仅在 `is_auto_resolved` 时出现 |
| **G5** | 用户可放弃选择权：`{blocking:false, status:"delegated"}` → 系统自选并**记录假设**继续 | r1 idx47/49/50 | 澄清/审批流 | 用户点"你决定" | ① 不阻塞等待；② 记录 `assumptions[]`；③ 决策写回计划或 `CONVENTIONS` 类文档 |
| **G6** | 成员只与父通信，**零点对点**；`kind ∈ {started, finished, note, result, question}` | 2550 条频道消息 `peer=0`；r1 note 801 条（510 条含文件路径） | 需新建：swarm channel | 跑一个 3 层 plan | ① 所有消息的 `from/to` 必须构成父子边（断言无 peer 边）；② `note` 能携带文件路径；③ 频道可分页（`?before=`）且 `has_older` 正确 |
| **G7** | 成员级轨迹受开关控制（`features.showSubagentTrace`），关时前端不渲染 | `page-*`：`if (!getConfig().features.showSubagentTrace) return eM` | 前端配置 + 会话消息过滤 | 关/开开关各看一次 | ① 关闭时成员消息不进主列表；② 开启时不重复渲染（去重）；③ 权限上不能越界暴露他人 run |
| **G8** | 产物可从结论回溯到文件，但**不能**回溯到生成者（上游缺 `session_id`） | `results[*].session_id=""`（104/104）；`message_id` 指向根会话 | 产物账本（`result_files`/结果面板） | 写一份报告引用中间产物 | ① 报告里能点到产物；② 刷新后引用仍可打开；③ **若 BioAgent 记录 `producerSessionId`，需在字段名上与上游区分**（上游没有这个字段，别宣称"对齐"） |
| **G9** | "completed" ≠ 产物齐备：父任务会发 `question` 追讨缺失文件 | r2 3 条：「Your task shows completed but round2/01-…/result.json is missing. Resume…」 | `schedule.ts` `nodeDone()` + 收尾校验 | 让一个成员写空目录但报 done | ① `nodeDone` 需校验**声明的产物存在**，不能只看状态；② 缺失时产出 `question` 类事件；③ 重试一次后仍缺则降级并记录 |
| **G10** | 父任务可能在子任务结束前就报 `completed` | r1 Huntington 18:04:55 报完成，但 4 个子任务 18:05:03–18:05:28 才结束 | `nodeDone` / `hasActiveChildren`（11-03 的"降级回 running"） | 构造慢子任务 | ① 有存活子任务时父不得置 `done`（或置 `done` 但 UI 显示 `running` 徽标，与 11-03 的 `hasActiveChildren` 一致）；② 断言父子状态不矛盾 |

| **G11** | 成员交接走**按 swarm 隔离的共享工作区**，靠约定文件名对接：生成成员写 `/mnt/swarm-workspace/hypotheses/<axis>.json`，根合并成 `hypotheses_all_labeled.json`，评审再读同一路径 | `BRIEF_generation.md` 的 "Write ONE JSON file: `/mnt/swarm-workspace/hypotheses/<axis_slug>.json`"；`BRIEF_review.md` 的 "Read them from `/mnt/swarm-workspace/hypotheses_all_labeled.json`, keyed H01-H25"；`06 §4` | 需新建：swarm 工作区挂载 + 产物约定 | 跑一个 2 成员 plan，A 写 `out/a.json`，B 读它 | ① 两成员看到同一路径同一内容；② 路径按 `swarmId` 隔离，跨 swarm 不可见；③ 成员完成后产物出现在工作区清单且带 `size/last_modified`；④ 交接**不需要**成员消息总线 |
| **G12** | 比较账本在内存里有 **13 个字段**（含 `elo_a_before/elo_b_before/elo_a_after/elo_b_after/created_at/mode/similarity`），但导出的 `tournament_matches.json` **只剩 4 个**（`a,b,winner,rationale`）→ 事后无法反推每场 K | notebook `cell 12` 输出 `dict_keys([...13...])` vs `tournament_matches.json` 的 4 键；`06 §6.1`。**正例参照**：`09` 用编排者自己打印的 11 个快照把 K 反推成功（1200/400/32→16@5，前 120 场 250/250），说明「少导出」不是不可救，但只能靠运气留下的快照 | S5 锦标赛（`comparisons` 账本） | 跑 20 场比较后导出账本 | ① 每场存 `eloBefore/eloAfter`（双方）、`createdAt`、`mode`、`judgeId`；② 用账本 + 参数能复算出与展示表**完全一致**的 Elo；③ 有单测：给定账本与 K 规则，复算值误差 = 0 |
| **G13** | 运行时容忍"未计划成员"并在图上标 `unplanned`，同时给出两条出路：按 `<plan name>: <item>` 命名，或调 `update_swarm_plan` 追加计划 | `children_review.json` 中 Reviewer C/D 的 note 原文（"matches no task of the swarm structure … shows this child as unplanned … repeated tasks as \"<name>: <item>\" … or call update_swarm_plan first"） | `SwarmMember` 模型 + 图组件 | 计划 2 个成员，实际派发 3 个 | ① 第 3 个落库 `planned=false` + `planTaskName=null`；② 图里单独着色并附 note 文案；③ `update_swarm_plan` 能把它转成 planned 并留 revision |
| **G14** | 计划必须覆盖"进化后评审"，否则每轮进化都会长出未计划节点 | `r3-PLAN.md` 的 swarm 块只有 7 个成员任务（5 生成 + A/B），evolution 后直接 `More rounds? → Report`；E01–E08 生成于 17:14/17:18，C/D 评审写于 17:19/17:22 | `swarm/plan.ts`（需支持循环体） | 用 plan 表达"2 轮进化" | ① 计划里能写出 `Evolve → Review evolved → Tournament` 的循环；② 按 plan 跑完不产生任何 unplanned 成员；③ 单测断言 `unplannedCount === 0` |

| **G15** | 团队约定是**共享工作区里的一个可写文件**，运行中可被负责人改写；改写史就是事故史（r1 的 `CONVENTIONS.md` 同一文件里并存 v1「900 aspect agents」/ v2「cap note: 3 per disease, not 9」/ v3「CAP STATUS (final) … write any missing section files yourself」） | `data/ws-r1/CONVENTIONS.md`（8 856 B，三段并存）；`07 §2` | 需新建：swarm 约定文件（等价于每 run 的 `CONVENTIONS`） | 跑一个会在中途触顶的 plan | ① 约定文件在回放里可读且**保留追加节**（不是覆盖）；② 回放能看出哪一节是运行中追加的（时间或 revision）；③ 若把约定写进系统提示词，须显式标注"该内容在回放中不可见" |
| **G16** | 触顶后**执行形态会分叉**：同一个「每病 9 个 aspect」计划，实际出现三种形态——按 9 个起、按 3 个组起、干脆 0 个自己写；且 v2 明文要求的分组命名**一次都没被遵守**（398 个 aspect 成员全是单面向命名，组式 0 个） | 树 depth 直方图 10/92/398；`task_name` 全为 `<病> <aspect>`；`07 §3` | `swarm/schedule.ts` + 产物完整性账本 | 跑 r1 型 plan 到触顶 | ① 每个计划节点有`requestedCount/actualCount/absorbedBy`三字段；② 分组命名不一致时**不合规**要报出（不能静默接受成员的 v1 行为）；③ 每个病能回答"9 个 section 是谁写的"，不能只有一句"自述" |
| **G17** | `builds_on` 可以指向 `kind=step`（**不是会话**）；此时依赖的实体是工作区里的一个文件，由 `label` 命名（r2：`{"name":"Research R2","label":"idea brief + harness"}`），树上**没有这条边** | `r2-SWARM.json` 12 个 step vs 树 50 个平级成员；`08 §2` | 计划→图渲染 + 依赖判定 | 渲染一个含 step 依赖的 plan | ① step 端点虚线与产物标签，不画成父子会话边；② 调度器把这类依赖当成"文件就绪"检查，而不是"等会话结束"；③ 断言：树里 step 类节点数 = 0（与上游一致） |
| **G18** | 交接摘要里的分数必须可回查字段：r2 五份 brief 的 27 个分数全部对到 `result.json` 的 `macro_rmse`（4 位小数），**但有一个数（1.273）只活在 `methods` 的自然语言里**，结构化字段给的是 0.9171 | `tools/r2-digest-fidelity.mjs`（30/30）；`08 §3–§4` | 报告合成（S4） | 让合成器写一份含分数的摘要 | ① 每个分数输出 `{value, source:{file, field}}`；② 字段里取不到的分数必须标 `narrative:true`；③ 单测：摘要里每个数字都能解析回字段，否则 fail |

## 4.2 六个"必须照抄"的细节

1. **`count` 是派发倍数，不是数量上限。** `R1 Idea count:10` → 10 个成员；嵌套时相乘（`effectiveCounts`），已对齐。
2. **计划要落成文件**（`execution_trace/SWARM.json` = `{tasks:[…]}`），不要只存库。理由：可随任务打包、可被用户看到、升级不用迁移。
3. **`step`/`decision` 只存在于计划，不生成成员。** 三份回放零例外。
4. **"谁汇总"永远是父会话用脚本做**，不要引入"汇总成员"角色。
5. **频道 `note` 是交接的主要载体**（r1 801 条，510 条带文件路径）。交接必须能携带路径，不能只有自然语言。
6. **上限被撞时的三段式**：重试一次 → in-task fallback → 记录假设。不要直接失败，也不要静默跳过。

## 4.3 五个"别照抄"

1. **别把 `truncated=true` 的节点数当成员数展示。** 回放页写"500 个智能体"、树恰好在 500 截断，官方博客也说 500——三者数值重合，无法区分"恰好 500"与"≥500"。若 BioAgent 直接显示 `nodes.length`，会把下界当精确值。
2. **别用频道事件算并发。** r1 由 `started/finished` 推出的峰值是 366，官方口径是 10。事件是任务生命周期，不是算力占用。并发只能看运行时真实状态。
3. **别把"成员消息"当"成员步骤"。** 公开回放的消息流是**父子通信**，不是工具轨迹。UI 上把两者混在一个面板会误导用户对"可核查性"的判断。
4. **别照抄"只导出 4 个字段"的比较账本。** r3 的内存结构有 13 个字段，导出的 `tournament_matches.json` 只剩 `a/b/winner/rationale`，结果第二轮 60 场至今复算不出来（第一轮 120 场能复现到 0.5）。账本字段是复盘能力的边界。
5. **别把"金标准"写成单一评审。** r3 的 33 条假设各被**一位**评审打分一次（A 12 / B 13 / C 4 / D 4），分数全部挤在 0.45–0.69，而均分与锦标赛结果 81% 同向——说明这两环高度冗余。要么双评审 + 分歧标记，要么承认其中一环只是装饰。

## 4.4 真实小任务验证协议（本次未做，需自己的账号）

目的不是压测上限，而是补三个公开回放给不出的答案。数据准备：4 行 CSV（`group,sample,passed`：A 组 2/3，B 组 1/1；合并 3/4=75%，等权平均 5/6≈83.33%）。

| 时点 | 动作 | 要记录的事实 | 对应未验证项 |
|---|---|---|---|
| 开 Swarm 前后 | 同一新任务，关/开各截一次 Run options | 开关位置、可见选项变化、是否显示套餐条件 | 套餐门槛 |
| 收到计划未批准 | 展开计划 | 角色/人数/依赖/费用；团队大小由谁定 | 是否显示"多少钱" |
| 批准后 | 打开 Agents，给每个成员起别名 M1..Mn | 首个成员何时出现、有无等待态、计划节点何时获得轨迹 | 成员数 vs 批准数 |
| 第一份中间产物出现后 | 发送："最终摘要以两组等权平均为主，保留合并样本作比较" | 谁确认、哪些未完成成员能看到、报告是否 83.33% 为主、75% 为对照 | **中途干预的可见范围** |
| 汇总阶段 | 打开负责人轨迹 | 是否明确读取 M1 的具体文件（文件名 + 读取步骤） | **交接的消费层** |
| 完成后 | 刷新页面、从项目列表重进 | 计划/成员/轨迹/中间文件/报告分别能否恢复 | **刷新恢复** |
| 全程 | Chrome DevTools → Network，勾 Preserve log，每个动作只做一次 | 请求方法+脱敏路径、状态、关键字段、时间 | 在线侧接口与公开侧差异 |

**判定口径**：只有看到"负责人读取了 M1 的具体文件"才算产物交接；只看到"答案对"不算。若报告把 83.33% 放主结论、75% 放对照，才能证明中途指令生效。

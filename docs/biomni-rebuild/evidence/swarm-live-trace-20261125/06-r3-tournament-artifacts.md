# 06 · r3 假设锦标赛：18 个工作区文件的可读化与 Elo 复现

> 取证时间 2026-11-26 06:1x UTC / 14:1x UTC+8。仍然**匿名只读**：未登录、未消耗任何额度。
> 数据：`data/ws-r3/`（18 个文件，1.04 MB）+ `data/ws-r3-notebook/worker-0.ipynb`（303 KB）。
> 复算：`node tools/r3-tournament-analysis.mjs`。

## 0 一句话结论

上一版写「工作区文件只能看名字不能读字节」，**已被推翻**：前端 chunk 里的 `workspace/url` 端点会签发 S3 预签名地址，18 个文件全部可下载。拿到字节后，r3 的比较账本、四份评审、25+8 条假设正文全部可核；**第一轮 120 场的 Elo 能按「1200 起、每人前 5 场 K=32 后 K=16」精确复现（14 个公开值里 11 个误差 ≤0.5，最大 6.6）**，第二轮 60 场当时不能。

> **2026-11-26 四补（`09-r3-elo-k.md`）推翻本条的后半句**：不必看 `apply_match_result`，用 notebook 自己每 12 场打印的快照就能把 K 反推到逐场——**11 个快照、250 个评分单元格零误差**（t=12…120），终局 15/33。第二阶段的偏差不是 K 取值问题（扫遍 K 与初始分都无解），是阶段切换时的隐藏状态。本文 §6.3 的「唯一硬缺口」判定作废。

## 1 端点：workspace 的第三条腿

前端 `7597-735d142a3433f799.js` 里三个函数，一个负责列表、一个负责签 URL：

```js
K(t,e)   // 回放：`/v2/public/replays/${share}/swarm/${e}`
         // 在线：`/v2/agent/${sid}/${ {tree:"child-tree",channel:"task-channel",
         //        workspace:"swarm-workspace","workspace/url":"swarm-workspace/url"}[e] }`
Q(t,e)   // 列表：`${workspace}?path=${e}`
A(t,e,a) // 取文件：`${workspace/url}?key=${e}&inline=${a}` → `{url}`
```

| 请求 | 结果 |
|---|---|
| `GET .../swarm/workspace?path=<dir>` | 200，`{root_session_id,path,folders,files[{name,key,size,last_modified}]}` |
| `GET .../swarm/workspace/url?key=<key>&inline=false` | 200，`{url}` → `files-prod-0.s3.us-west-2.amazonaws.com/shared-workspace/swarm_sess_<root>/<key>?...X-Amz-Expires=3600` |
| 同上但**省略 key** | **422**（参数校验先于鉴权，与 `/v2/*` 的 401 不同） |
| 同上 `key=nope.json` | **200 且仍签发 URL**（S3 取时才 404）→ 不能用状态码判断文件存在 |
| `inline=true` | 同一 S3 对象，仅 `response-content-disposition` 从 `attachment` 变 `inline` |

同一端点对 r1、r2 同样可用，只是桶内前缀换成各自的 `swarm_sess_<root_session_id>`。**预签名 URL 不落盘**，只取字节。

## 2 十八个文件（观测）

| # | 大小 | mtime (UTC) | 文件 | 是什么 |
|---|---|---|---|---|
| 1 | 4 224 | 16:43:16 | `BRIEF_generation.md` | 给 5 个生成成员的共享指令 |
| 2 | 832 | 16:43:48 | `children_generation.json` | 成员名 → `sess_*` 映射（5 条） |
| 3 | 55 131 | 16:48:30 | `hypotheses/timing_measurement.json` | 5 条假设 |
| 4 | 60 938 | 16:48:49 | `hypotheses/organ_niche.json` | 5 条 |
| 5 | 64 330 | 16:49:36 | `hypotheses/treatment_history.json` | 5 条 |
| 6 | 64 795 | 16:49:57 | `hypotheses/immune_genetics.json` | 5 条 |
| 7 | 58 979 | 16:50:05 | `hypotheses/tumor_genetics.json` | 5 条 |
| 8 | 3 132 | 16:51:09 | `BRIEF_review.md` | 给评审成员的共享指令 |
| 9 | 78 852 | 17:00:02 | `reviews/reviewer_b.json` | 13 条评审 |
| 10 | 74 619 | 17:06:48 | `reviews/reviewer_a.json` | 12 条评审 |
| 11 | 24 723 | 17:14:28 | `hypotheses/evolved_round1.json` | 4 个进化变体 E01–E04 |
| 12 | 26 214 | 17:18:30 | `hypotheses/evolved_round2.json` | 4 个变体 E05–E08 |
| 13 | 365 624 | 17:18:42 | `hypotheses_all_labeled.json` | 33 条打标后合并（评审的输入） |
| 14 | 101 587 | 17:18:42 | `hypotheses_extras.json` | 同 33 条的子集字段 + 稳定 `hyp_*` id |
| 15 | 1 324 | 17:18:45 | `children_review.json` | 评审成员名 → `sess_*`（4 条，含 2 条 note） |
| 16 | 38 108 | 17:19:51 | `reviews/reviewer_c.json` | E01–E04 评审 |
| 17 | 33 541 | 17:22:42 | `reviews/reviewer_d.json` | E05–E08 评审 |
| 18 | 37 304 | 17:33:16 | `tournament_matches.json` | 180 场比较账本 |

**55 分钟跑完整条链**（16:43:16 → 17:33:16），5 个生成成员在 16:48:30–16:50:05 的 **95 秒内**全部交付，与 05 的判断一致。

## 3 计划 → 成员：note 里的官方命名口径

`children_review.json` 里 Reviewer C/D 各带一条 note，是**运行时自己写下的告警**：

> "task_name 'Reviewer C' matches no task of the swarm structure (Organ niche, Tumor genetics, Immune genetics, Treatment history, Timing measurement, Reviewer A, Reviewer B), so the graph shows this child as unplanned. Name children after their plan task (repeated tasks as \"<name>: <item>\"), or call update_swarm_plan first."

三点直接可用：

1. 运行时**已知**存在"未计划成员"，并选择容忍（照常创建、在图上标 unplanned），不是报错回滚。
2. 命名约定是 `<plan task name>`，重复任务用 `"<name>: <item>"` —— 与 05 推断的 `<plan name>: <slug>` 一致，现在有原话。
3. 第三条出路是 `update_swarm_plan`：**计划可在运行中追加**，而不是只能事前批准。

**C/D 为什么未计划**：`r3-PLAN.md` 的 swarm 块只有 7 个成员任务（5 生成 + Reviewer A/B），没有"评审进化变体"这一步。而 E01–E08 生成于 17:14:28 / 17:18:30，C/D 的评审文件写于 17:19:51 / 17:22:42 —— 顺序正好接上。所以这不是负载均摊，是**计划缺口**：计划里 evolution 之后只写了 `More rounds? → Report`，没有评审环节。

## 4 交接机制：共享文件，不是消息

两份 brief 把"成员怎么拿到别人的成果"写死了：

- 生成成员：`Write ONE JSON file: /mnt/swarm-workspace/hypotheses/<axis_slug>.json`，完成条件就是"文件存在且能 `json.load`"。
- 评审成员：`Read them from /mnt/swarm-workspace/hypotheses_all_labeled.json, keyed H01-H25`。
- 进化/锦标赛：根会话自己做（PLAN 原文 "I'll do the dedup, tournament, evolution, meta-review, and reporting myself"）。

也就是说：**成员之间没有任何直接通道，交接全部经过根会话写出的共享文件**。这与 02 时间线里"频道 2550 条消息 peer=0"完全吻合，并且解释了为什么"共享发现"看起来像成员协作——实际是 `文件系统` 在当中介。对 BioAgent 的直接含义：`/mnt/swarm-workspace` 这类**按 swarm 隔离的共享挂载**是必建件，成员消息总线不是。

## 5 评审：覆盖、分工、校准

| 评审 | 覆盖 | 条数 | 包装 | 均分 | 区间 | verdict 分布 |
|---|---|---|---|---|---|---|
| reviewer_a | H01–H12 | 12 | `{reviewer,assigned,reviews}` | 0.605 | 0.54–0.69 | neutral 5 / missing_piece 4 / other_more_likely 2 / already_explained 1 |
| reviewer_b | H13–H25 | 13 | **裸数组** | 0.577 | 0.45–0.65 | neutral 6 / missing_piece 5 / other_more_likely 2 |
| reviewer_c | E01–E04 | 4 | `{reviewer,assigned,reviews}` | 0.572 | 0.53–0.60 | missing_piece 2 / other_more_likely 2 |
| reviewer_d | E05–E08 | 4 | **裸数组** | 0.609 | 0.56–0.65 | other_more_likely 2 / missing_piece 2 |

- **33 条假设各被评一次，无重复、无遗漏**（`covered=33, missing=none, twice=none`）。
- 分工是**按编号切半**（H01–12 / H13–25），而 PLAN 写的是 "Each reviewer covers the axes it did not generate"——评审成员本来就不生成任何假设，这句话在运行时无解，只能退化成按编号切。后果是 timing 轴被劈开：H11/H12 归 A，H13/H14/H15 归 B。
- **两位评审不守输出契约**：b、d 写的是裸数组，缺 `reviewer`/`assigned` 外壳。2/4 违反 schema → 根会话必须能容错归一。
- 分数**没有用满量程**：brief 要求 "A score of 0.8 or higher should be rare"，实际 33 条全部落在 0.45–0.69，均值 0.591。区分度被压扁，这直接削弱了下面 6.2 的"评审 vs 锦标赛"对比。

### 5.1 批评是否真的产出东西

光有 33 条评审不等于有 33 条批评。把四份文件里的结构化字段拆开数：

| 指标 | 值 | 说明 |
|---|---|---|
| `citation_issues` 非空 | **28/33** | brief 要求"抽查 2-3 条引文是否说了它声称的话"，85% 的假设被查出问题 |
| `discriminator_assessment` 判为"区分力不足" | **25/33** | 四分之三的"判别性预测"被认为分不开竞争解释 |
| 给出 `sharper_discriminator` | **33/33** | 每条都提了更锐的版本 —— 这一栏比分数有用得多 |
| 评审引用证据条数 | **168** | supports 104 / **contradicts 37** / qualifies 27 |
| 评审引用的唯一 DOI | **125** | 与生成方 DOI 重合 **69/125 = 55.2%**，即 44.8% 是新检索到的 |
| 假设审计条数 | **119** | uncertain 78 / plausible 29 / implausible 12 |

两点解读：

- **反向证据只占 22%（37/168）**。brief 要求"主动找反驳证据"，实际产出以支持性引用为主——评审更接近"补充文献"而非"证伪"。
- **55.2% 的 DOI 重合**说明评审与生成方看的是同一批文献，独立性有限但不为零。这个数字可以直接拿来当 BioAgent 的"评审独立性"指标。

### 5.2 进化没有叠加

8 个变体共引用 22 次父假设、去重 11 个父，**其中 0 个父是 E**（E01 有 4 个父、E03 有 5 个，全是 H）。两轮"进化"产出的全是**原始假设的一阶重组**，没有出现"变体的变体"。结合 6.4 的 81% 同向率，进化的实际作用更接近"给头部假设换几种说法"，而不是累积改进。

## 6 账本与 Elo

### 6.1 账本构成

| 项 | 值 |
|---|---|
| 总场次 | **180** = H×H **120** + H×E **56** + E×E **4** |
| 唯一无序对 | **174**（重复 6 条：`H14|H19`×4、`H08|H10`×2、`H19|H25`×2、`H10|H25`×2） |
| 重复理由 | rationale 自述 `Rematch (pool exhausted)`，是配对池耗尽后的补赛，不是重复计分 |
| 导出字段 | **只有 `a,b,winner,rationale`** |
| 内存字段 | 内存里 `state.matches` 有 **13 个**：`id, session_id, created_at, hyp_a, hyp_b, mode, winner, elo_a_before, elo_b_before, elo_a_after, elo_b_after, rationale, similarity` |
| rationale 长度 | 中位 131 字符，19–342 |

**这条对比是本节最重要的工程结论**：出口把 `elo_*_before/after / created_at / mode / similarity` 全丢了，只留 4 个键。复盘之所以做不完整，一半原因在这里——不是算不出来，是**落库时没存**。

### 6.2 第一轮 120 场：可精确复现

报告正文（`report_*.pdf` 第 2 表）自述规则：

> "Elo starts at 1200 and uses K=32 for the first five matches and K=16 afterwards; the Bradley-Terry (BT) rank refits all 180 outcomes jointly with a weak shrinkage prior…"

按「起 1200、**每个假设自己的**前 5 场 K=32、之后 K=16、期望分 `1/(1+10^((rb-ra)/400))`、按账本顺序逐场更新」复算：

| 120 场的 14 个公开值 | 结果 |
|---|---|
| 误差 ≤0.5 | **11 个**（H21 1313/1312.9、H11 1277/1277.1、H16 1262/1262.4、H12 1249/1248.8、H15 1240/1239.5、H05 1225/1224.8、H23、H01、H13、H02 …） |
| 0.5–1 | 2 个（H03、H09，各 0.56，属显示取整） |
| 唯一真离群 | **H24：公开 1216 / 复算 1209.4，差 6.62** |

也就是说第一轮的评分过程**几乎完全可重建**，只差一条离群。

### 6.3 第二轮 60 场：仍不可复现，但缺口已定位

同一规则跑到 180 场，头部系统性偏低：H21 −26.6、H11 −27.7、H12 −20.4、H15 −8.6；中段（H16、E06、E01、H04、H03、H01、E05、H13）基本对齐（≤2）。把后 60 场当单一常数 K 拟合，最优 K=23.5 仍有 **MAE 6.74**；再对 (k1,k2,div) 做网格搜索，最好只能到 MAE 4.4 且参数无意义（38/19/480 ≡ 31.7/15.8/400）。结论：

> 第二轮的更新顺序或 K 规则与账本顺序不一致，而 `apply_match_result`（`orchestrator.py` 1–279 行）没有公开。
>
> **2026-11-26 更新**：K 与 div 已由快照反推确定并复现前 120 场（见 `09`），此处剩余缺口改为「阶段切换的状态迁移规则」，比原来的「算法本体缺失」窄得多。

### 6.4 谁在判、判得准不准

- **判官就是编排者自己**，PLAN 原文承认："I will judge every tournament match and run evolution, so the rankings are **not independent expert judgments**. Elo reflects how well each hypothesis was argued, not whether it is true."
- H×H 的 120 场里 `a` 胜 **70.0%**。`a` 是 Swiss 配对里排序在前的**高分方**（`pool.sort(key=lambda h:(-h.elo, random.random()))` 后相邻配对），所以 70% 是"热门胜率"，**不能当文案位置偏置的证据**。这一点上一版没有分清，此处更正。
- 用四份评审的均分去预测胜者：**136/168 = 81.0%**。评审是独立任务、只看文本不看比分，却有 81% 与锦标赛同向 —— 说明大量场次的结果由"文档质量"而非"对抗过程"决定。

### 6.5 规模核对

| 官方/报告说法 | 产物核对 |
|---|---|
| 25 条生成假设 | ✅ 5×5，每轴 5 条，无重名 |
| 2 轮进化 8 个变体 | ✅ `evolved_round1` 4 + `evolved_round2` 4，`parents` 齐全 |
| 四名评审审完 33 条 | ✅ 33 条各一次 |
| 180 场 Elo | ✅ 账本 180 条 |
| — | 338 条引用，278 条带 DOI，唯一 DOI **232** |

## 7 断点

1. ~~`apply_match_result`（Elo 本体）未公开 → 第二轮不可复现（第一轮可）~~ → 已由 `09` 推进：K/div 反推成功，前 120 场 250/250 复现；仅阶段切换规则仍缺。
2. 账本丢了 `elo_before/after`、`created_at`、`mode`、`similarity` → 无法从账本反推每场 K，也无法算并发/时长。
3. **成员级轨迹仍不可得**（`/messages?session_id=` 依旧忽略参数）：18 个文件给了产物，没给过程。谁在第几步读了什么、reviewer 是否真的检索了 3 次，仍无法证实。
4. H24 的 6.62 偏差未解释（可能是该假设有独立补赛未进账本）。
5. `hypotheses_all_labeled.json` 的 mtime（17:18:42）晚于 reviewer_a/b 完成（17:06:48），只能说明"被重写过"，无法判断评审当时读到的是哪一版。

## 8 对 BioAgent 的直接含义

1. **共享工作区是交接主通道**：按 swarm 隔离的可读写挂载（`/mnt/swarm-workspace/<swarm>`）+ 约定文件名（`hypotheses/<axis>.json`、`hypotheses_all_labeled.json`、`reviews/<reviewer>.json`）。成员消息总线不是必需件。
2. **账本必须存全量 13 字段**，尤其 `elo_before/after`、`created_at`、`mode`、`similarity`。上游只导 4 字段，代价是复盘断链——这正是我们要写进验收的反例。
3. **成员可以「未计划」**：运行时容忍并打标 unplanned，同时给出两条出路（按 `<plan name>: <item>` 命名 / 调 `update_swarm_plan` 追加计划）。BioAgent 的 `SwarmMember` 需要一个 `planned: boolean` + `planTaskName`，图组件要把 unplanned 单独着色。
4. **计划要覆盖"进化后评审"**：r3 的计划在 evolution 之后直接跳到 report，导致 2 个未计划成员。计划语言应支持循环体（`Evolve → Review evolved → Tournament`），否则每次进化都会长出未计划节点。
5. **评审是单点覆盖**：33 条各评一次、按编号切半、无交叉复核，且分数挤在 0.45–0.69。BioAgent 若要"批评回流"，至少要有 **双评审 + 分歧标记**，否则 81% 的"评审≈锦标赛"说明其中一环是冗余的。
6. **出口契约要能容错**：2/4 评审写了裸数组。入库层必须先 normalize 再校验，不能假设成员遵守外壳。

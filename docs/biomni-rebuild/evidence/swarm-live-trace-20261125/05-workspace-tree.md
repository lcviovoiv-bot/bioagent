# 05 · 工作区文件树：第 6 层证据（2026-11-26 补测）

> 补测对象：`GET /v2/public/replays/{share}/swarm/workspace[?path=]`
> 授权边界：仍然**只读、匿名、未登录**。本文所有数字可由 `tools/workspace-*.mjs` 重算。

---

## 0. 一句话结论

README 里标注「未探测」的第 6 层是**工作区文件树**：它把 1448 / 744 / 18 个文件的**路径、字节数、`last_modified` 时间戳**全部公开（字节内容不公开）。这一层直接补上了三个此前的断点——**执行时序、500 上限的真实作用机制、以及成员产物的落盘形态**。

---

## 1. 端点语义（实测）

| 请求 | 结果 | 说明 |
|---|---|---|
| `GET /swarm/workspace` | 200 `{root_session_id, path, folders[], files[]}` | 根目录清单，`files[]` 含 `name/key/size/last_modified` |
| `GET /swarm/workspace?path=diseases` | 200 | **列子目录**；`path` 指向文件时返回空 `files[]` |
| `GET /swarm/workspace?path=nope` | 200 空清单 | 不存在的路径**不报 404**，返回空 → 不能用状态码判断存在性 |
| `?file=` / `?download=` | 200 但被忽略 | 返回根目录清单（965b），参数无效 |
| `/swarm/workspace/hypotheses`、`/swarm/workspace/raw`、`/swarm/file` | 404 | 子路径式访问不存在 |
| `?path=<文件>` 内容 | **不可得** | 只给元数据，不给字节 |

`root_session_id` 形如 `replay-share_<id>`——是**回放侧的伪会话 id**，不是真实 session。

---

## 2. 三份回放的规模

| 回放 | 文件数 | 目录数 | 请求数 | 时间跨度 | 跨度 |
|---|---|---|---|---|---|
| r1 罕见病图谱 | **1448** | 203 | 214 | 18:02:21 → 18:31:01 | 28 分 40 秒 |
| r2 CYP | **744** | 144 | 165 | 11-05 20:20:32 → 11-12 03:17:14 | 6 天 7 小时 |
| r3 锦标赛 | **18** | 3 | 3 | 16:43:16 → 17:33:16 | 50 分 |

对照 README 里「产出数 104 / 51 行 / 7 项」——那是 `/results` 的**公开产物**数；工作区实际落盘文件是它的 **14 倍 / 14 倍 / 2.6 倍**。

---

## 3. 核心发现一：500 上限不是「拒绝」，是「按到达顺序削减扇出」

计划承诺「每个疾病 3 个 aspect agent（9 个 section 文件）」并自述因 500 上限做了压缩。实测把它量化了：

| 事实 | 证据 |
|---|---|
| depth2（aspect 层）实际节点 **398** 个 | `r1_swarm_tree.json` 按 parent 聚合（W01） |
| depth1（疾病层）**92** 个节点 | 同上（W02） |
| 若按观测到的「每病 9 个 aspect agent」粒度，92 病应为 **828** → **实际少 430（52%）** | 828 − 398（W03） |
| 每个疾病的 aspect 数分布 `{0:14, 1:5, 2:10, 3:7, 4:17, 5:5, 6:9, 7:9, 8:2, 9:14}` | 按 parent 聚合（W04） |
| **凑齐 9 个 aspect 的只有 14 个疾病** | 同上（W05） |
| 这 14 个的 section 首次写入**全部落在 18:04:01–18:04:46（45 秒）** | 工作区时间戳（W06） |
| 其余 78 个疾病 section 首次写入 18:04:07–18:11:43，平均只有 **3.49** 个 aspect | 同上（W07） |
| 工作区 **100** 个疾病目录共 **900** 份 section：99 个目录各 9 份，SMA 多一份 `wtest`（自检残留） | `diseases/*/*/sections/` 计数（W08） |
| 全量对比：section 多于 agent 的 **78 个**，少于 agent 的 **0 个** | 逐病对比（W09） |

**计划与实现还有一个粒度错位**：`swarm_plan.tasks[0].note` 写的是「3 parallel aspect agents (9 section files)」——每病 3 个 agent、各写 3 份；而树里 depth2 的命名是 `<疾病> genetics` / `<疾病> epidemiology` 这样的**单个 aspect**，即实际按 **9 agent/病** 创建。计划说 3，跑出来 9，这本身就是「批的计划」和「跑的图」不一致的第二处证据（第一处是 markdown 里有 aspect 层、JSON 里没有）。

**机制**：上限不是拒绝新成员，而是**按创建顺序分配**——45 秒内抢先 fan-out 的 14 个疾病拿到满额 9 个 agent，之后创建的疾病扇出被压到 3–8 个，最后 14 个疾病连一个 aspect agent 都没拿到。**但 900 份 section 内容一份不少**，差额全部由父任务补写。

这比 README §3.1「8 个心血管疾病从未创建成员」精确一个量级：真正的缺口不在疾病层（92/100 有 session），在 **aspect 层（398 / 828）**。

---

## 4. 核心发现二：8 个零 session 疾病是「串行补做、统一收尾」

10 个心血管疾病的工作区时间线（W10）：

| 疾病 | 文件数 | 首次写入 | 最后写入 |
|---|---|---|---|
| pulmonary-arterial-hypertension | 15 | 18:07:13 | 18:30:41 |
| vascular-ehlers-danlos-syndrome | 13 | 18:11:43 | 18:29:43 |
| loeys-dietz-syndrome | 13 | 18:16:58 | 18:29:11 |
| brugada-syndrome | 13 | 18:18:24 | 18:29:12 |
| catecholaminergic-polymorphic-ventricular-tachycardia | 13 | 18:19:42 | 18:29:13 |
| romano-ward-syndrome | 13 | 18:21:08 | 18:29:13 |
| arrhythmogenic-cardiomyopathy | 13 | 18:24:20 | 18:29:14 |
| williams-beuren-syndrome | 13 | 18:26:06 | 18:29:15 |
| hypoplastic-left-heart-syndrome | 13 | 18:27:13 | 18:29:16 |
| left-ventricular-noncompaction | 13 | 18:28:29 | 18:29:17 |

前两个有 session（18:07 / 18:11 启动，正常 fan-out 时间），**后 8 个正是 README 列的那 8 个零 session 疾病**：它们从 18:16:58 起**每 1–2 分钟启动一个**，全部在 18:29:11–18:29:17 的 **6 秒内集体收尾**。

串行 + 统一收尾 = 同一个执行体在循环补写，不是并行成员。这与「父任务 in-task fallback」一致，但现在有秒级时间戳支撑。

此后 `chapters/cardiovascular.md` 在 **18:31:01** 才写——全 10 个章节里最晚的一个，因为它的 8 个疾病 18:29 才补完（W11）。

---

## 5. 核心发现三：轮次不是严格串行（r2）

| 轮 | 文件数 | 首文件 | 末文件 |
|---|---|---|---|
| round0_baseline | 2 | 11-05 20:21:54 | 11-05 20:21:54 |
| round1 | 80 | `round1/IDEAS.md` 20:23:07 | `round1/09-heteroscedastic-noise-aware/result.json` **23:53:38** |
| round2 | 115 | `round2/IDEAS.md` **22:43:45** | `round2/06-top3-oof-fusion/code/oof_gbm.py` 02:29:36 |
| round3 | 172 | `round3/IDEAS.md` 11-06 22:59:22 | 11-07 12:45:23 |
| round4 | 118 | `round4/IDEAS.md` 11-11 19:00:52 | 21:36:24 |
| round5 | 133 | `round5/IDEAS.md` 11-11 21:37:25 | 11-12 03:17:14 |

**round2 的 `IDEAS.md` 比 round1 的最后一个产物早 1 小时 10 分钟**（W12）。即：root 在 round1 尚未全部收尾时就开始写下一轮规划。round4→round5 又是紧邻（21:36:24 → 21:37:25，61 秒），而 round3→round4 断开 4 天（11-07 12:45 → 11-11 19:00），对应已知的 worker 休眠。

对调度的含义：**「上一轮全绿 → 下一轮启动」是错的假设**；真实行为是**规划文件提前落地，训练任务滚动并发**。

---

## 6. 核心发现四：r3 的关键账本只在工作区，不在公开产物里

r3 工作区 18 个文件的完整时序（W13）：

| 时刻 | 字节 | 文件 |
|---|---|---|
| 16:43:16 | 4,224 | `BRIEF_generation.md` |
| 16:43:48 | 832 | `children_generation.json` |
| 16:48:30 | 55,131 | `hypotheses/timing_measurement.json` |
| 16:48:49 | 60,938 | `hypotheses/organ_niche.json` |
| 16:49:36 | 64,330 | `hypotheses/treatment_history.json` |
| 16:49:57 | 64,795 | `hypotheses/immune_genetics.json` |
| 16:50:05 | 58,979 | `hypotheses/tumor_genetics.json` |
| 16:51:09 | 3,132 | `BRIEF_review.md` |
| 17:00:02 | 78,852 | `reviews/reviewer_b.json` |
| 17:06:48 | 74,619 | `reviews/reviewer_a.json` |
| 17:14:28 | 24,723 | `hypotheses/evolved_round1.json` |
| 17:18:30 | 26,214 | `hypotheses/evolved_round2.json` |
| 17:18:42 | 365,624 | `hypotheses_all_labeled.json` |
| 17:18:42 | 101,587 | `hypotheses_extras.json` |
| 17:18:45 | 1,324 | `children_review.json` |
| 17:19:51 | 38,108 | `reviews/reviewer_c.json` |
| 17:22:42 | 33,541 | `reviews/reviewer_d.json` |
| **17:33:16** | **37,304** | **`tournament_matches.json`** |

三点：

1. **5 个提案成员在 95 秒内全部产出**（16:48:30–16:50:05，各 55–65 KB）——这是「5 个 agent 真并行」的直接证据，此前只能说「计划写了 5 个」。
2. **`tournament_matches.json` 37 KB 确实存在**，写于最后 17:33:16。r3-trace 说它「不在 8 件可下载产物里」是对的——**它只存在于工作区，字节不可下载**。
3. **这 18 个文件没有一个出现在 `/results` 里**。公开的 8 件是 report PDF / swarm_status.html / sources CSV / `execution_trace/{worker-0.ipynb,SWARM.json,PLAN.md}`。也就是说：**假设全文、四份评审、比较账本、演化稿，全部在证据链最核心的位置上，而它们全都不可读**（W14）。

---

## 7. 修正与不变

| README 原结论 | 现在 |
|---|---|
| §6.2「树无时间戳，不能推并发」 | **部分修正**：工作区 `last_modified` 能给出**事件时序**（谁先谁后、窗口多长），但仍**不能给算力并发**（文件写入 ≠ agent 在跑） |
| §3.1「8 个心血管疾病从未创建成员」 | **加严**：不止 8 个。aspect 层缺 430/828，只有 14 个疾病拿满 9 个 agent |
| §3.1「100 张 KG 一个不少，父任务代写」 | **确认并细化**：8 个疾病是 18:16–18:28 串行补做、18:29:11–18:29:17 六秒内集体收尾 |
| §3.3「r3 的 tournament_matches.json 不在可下载产物里」 | **确认**：存在（37 KB），仅工作区可见，字节不可下载 |
| §3.2「跨轮交接写死在派发文本」 | **不变**，但补充：round2 规划早于 round1 收尾 1 小时 10 分钟 |
| §3.3「180 场比较可复算」 | **已推进**（2026-11-26 三补）：账本本体与 notebook 的 11 个 Elo 快照都已落盘，K 规则反推成功（1200 / div 400 / 前 5 场 32 / 后 16），前 120 场 **250/250 零误差**。见 `09-r3-elo-k.md` |

---

## 8. 对 BioAgent 的直接含义

1. **树级上限要按「到达顺序」实现，不是「总额度池」。** 上游行为是：先建的拿满额扇出，后建的递减，超限的退化成父任务内联执行——而不是排队等空位。
2. **需要「被削减」这个状态。** `aspect=0` 的疾病仍然有完整产物，说明系统允许「零子成员 + 父任务补全」，UI 上不能把 0 子节点的计划节点显示成失败。
3. **轮次调度不能假设串行。** 下一轮的规划文件可以早于上一轮收尾落地，`repeat_if` 的判定时点要允许「规划早期、执行滚动」。
4. **产物归属必须记在文件上，不能靠 session 反查。** 工作区里 `hypotheses/<axis>.json` 是按成员命名的，而 `/results` 的 `session_id` 恒空——两套命名都要能用。
5. **工作区树是独立的可观测面。** 它比 `/results` 完整 14 倍，且带时间戳；Agents 面板应直接读它，而不是只读 results 清单。

---

## 9. 仍未解决

- **工作区文件字节不可得**（`?path=<file>` 只返元数据）。因此 `tournament_matches.json`、25 条假设全文、4 份评审正文仍然读不到 → Elo 不可复算。
- 该端点是否只对「回放」开放、在线会话是否走同一路径，未测（需登录）。
- 文件写入时间**不等于** agent 运行时间：无法从时间戳反推单个 aspect agent 的起止，只能得到批次窗口。
- `wtest` / `.writetest2`（0 字节，18:22）是工具自检残留，不影响结论。

---

## 10. 复算入口

```bash
node tools/workspace-tree.mjs       # 递归抓三份树 → workspace/*.json（523 次请求）
node tools/workspace-analysis.mjs   # 顶层分布 / 疾病目录 / chapters 时序 / r2 轮次 / r3 全清单
node tools/workspace-crosscheck.mjs # 产物覆盖差集 / 心血管 10 病时间线 / sections 跨度
node tools/aspect-check.mjs         # depth2 抽样与 aspect 命名核对
node tools/aspect-vs-sections.mjs   # 828 vs 398 / full9 名单 / r2 重叠
node tools/verify-claims.mjs        # 追加 W01–W14 断言
```

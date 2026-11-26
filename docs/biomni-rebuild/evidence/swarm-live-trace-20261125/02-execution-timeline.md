# 交付物 2 · 一条完整执行时间线

选取 **r1 罕见病图谱 / Neurological system / Huntington disease** 这一支，因为它五层齐全：计划节点 → 真实成员 → 中间产物 → 下游读取 → 最终报告。
时间取载荷 `created_at` 原值（会话本地时区，UTC+8），不做换算。

## 2.1 主时间线（根会话视角）

| 时刻 | 角色 | 动作 | 产物 / 结果 | 证据 |
|---|---|---|---|---|
| 17:55:56 | 用户 | 提交目标（100 病 × 9 方面，10 器官系统） | — | `r1.json` idx2 |
| 17:58:05 | 根会话 | `Write` 计划文件 | `/mnt/results/execution_trace/PLAN.md`，**24,726 字符** | idx10 |
| 17:58:08 | 根会话 | `ExitPlanMode` → 计划卡 #1 | `plan_review.status=pending` | idx13 |
| 18:00:07 | 用户 | `plan_feedback`："each aspect should be one agent as well to quickly parallelize them" | — | idx14 |
| 18:00:16 | 根会话 | `ExitPlanMode` → 计划卡 #2（改写后） | 24,896 字符；差异只 2 处但语义关键 | idx21 |
| 18:01:16 | 用户 | `plan_approval`："Approved. Please start from this plan." | — | idx23 |
| 18:02:21 | 根会话 | `start_child_task` ×10（循环） | 10 个系统 session | idx31 |
| **18:02:56** | Neurological system | 启动 `Huntington disease` | 疾病 session | 频道 |
| **18:03:35–18:04:47** | Huntington disease | **逐个**启动 9 个 aspect 子任务（间隔 3–10 s） | 9 个 aspect session | 频道 started×9 |
| 18:04:22–18:05:28 | 9 个 aspect | 各自 `finished` 上报父任务 | 9 条 finished | 频道 |
| **18:04:55** | Huntington disease | **上报"已完成"给父系统** | — | 频道 finished |
| **18:05:28** | Huntington disease | 向 **8 个 aspect** 各发一条 `note`：`SHARED GENETICS REFERENCE … HTT (MIM 613004), 4p16` | 8 条 note | 频道 |
| 18:06:23 | 根会话 | 上报 500 上限阻塞："approved design needs ~1,010" | — | idx44 |
| 18:06:29 | 平台 | `AskUserQuestion` 返回 **delegated** | 用户放弃选择权 | idx49 |
| 18:06:40 | 根会话 | 自选"每病 3 个 aspect agent（410 任务）" | — | idx50 |
| 18:07:17 | 根会话 | 重记 plan：`{"nodes": 110}` | `SWARM.json` 重写 | idx60 |
| 18:08:51 | 根会话 | 授权**in-task fallback**（重试一次，仍失败则由疾病任务自己写） | — | idx77 |
| 18:14:30–18:14:56 | 根会话 | 判定"500 上限计入**所有曾创建**的任务"；8 个心血管疾病改由系统任务代写 | 8 个疾病名清单 | idx97/104 |
| 18:15:03–18:15:10 | 根会话 | `ls chapters/` → 读到成员写的 3 个章节（cardiovascular 2,824 B / lysosomal 5,905 B / neurological 5,499 B） | 章节文件 | idx110 |
| 18:31:24 | 根会话 | `grep` 成员的 `vEDS/article.md` → 命中 3 条 Related diseases（含 COL1A1 共享基因） | 跨疾病关联 | idx136 |
| **18:33:14** | 根会话 | 读成员产物 `diseases/neurological/huntington-disease/kg.json` → `['disease','system','nodes','triples']` | 下游读取 | idx143/144 |
| 18:34:08 | 根会话 | `Write build_atlas.py`（20,628 B）：遍历 `diseases/*/*/kg.json` + `facts.json` + `chapters/*.md` | 装配脚本 | idx145 |
| 18:34:42 | 根会话 | 首次装配：3.40 MB / 100 病 / 50 approved / 1,794 trials / 11 跨系统基因 | atlas | idx148 |
| 18:35:21 | 根会话 | 批量拷 100 个 `kg.html` 进 `/mnt/results/knowledge-graphs/` | 100 个产物 | idx150 |
| 18:35:44 | 根会话 | 校验：100 blobs，**0 个坏 kg.json**，最终 3.86 MB / **4,539 triples** / 0 空图 | 交付 | idx152 |
| 18:57:11 | 平台 | worker 休眠（`/workspace` 下次自动恢复） | — | idx180 |

## 2.2 这条链上能证到什么、证不到什么

**能证（每条都有字段或消息原文）**

1. **计划的扇出是运行时决定的，不是计划枚举的。** 计划只有 110 条（系统 + 疾病），9 个 aspect 是 Huntington 这个疾病 session 在 18:03:35–18:04:47 自己起的。
2. **产物交接可观察到文件名级。** Huntington 的 aspect 子任务在 `note` 里直接写路径，例如 "My approved-therapies section is now written to `/mnt/swarm-workspace/diseases/neurological/dravet-syndrome/sections/approved-therapies.md`"（同类 note 在 r1 共 **510/801** 条带路径）。根会话随后在 18:33:14 读同一个 `kg.json`。
3. **跨疾病共享基因写在成员的报告里**，不是根会话事后编的：18:31:24 的 `grep` 命中的是成员写的 `article.md`。
4. **汇总永远是父会话用脚本做。** `build_atlas.py` 从 `facts.json` 现场算 comparison table 与跨系统基因索引；不存在"汇总成员"这个角色。

**证不到（必须标断点，别补故事）**

1. **成员自己的工具轨迹不可得。** `/messages?session_id=` 忽略参数（500 个 id 返回同一份载荷，签名唯一），所以"aspect agent 到底读了哪些文献、怎么写的"没有证据。只能看到它**声明**写了哪个文件。
2. **产物不记录创建者。** `results[*].session_id` 全为空串，`message_id` 只指回**根会话**的消息。也就是说：从产物无法反查"哪个成员生成的"，只能靠频道 note 里的自述。
3. **4 个 aspect 在父任务报完成后才结束**（18:05:03 / 18:05:05 / 18:05:28 / 18:05:28 对 18:04:55），说明"完成"状态与子任务真实收尾不同步。UI 上"500 个已完成"是按节点状态统计的，**不能当作"工作全部结束"的证据**。
4. **genetics 转达晚于大多数 section 完成。** 计划 v2 承诺"genetics 一返回就转达给其余 8 个"，实际转达发生在 18:05:28，此时 6/9 个 section 已经 finished。这一条直接推翻"共享引用保证了一致性"的隐含假设——一致性是靠**事后复核**（"Confirmed — diagnosis.md is consistent with your reference"）补的，不是靠时序。

## 2.3 r2 的跨轮交接（同一套机制，不同形态）

```text
R1 十次实验 → 根会话 merge（glob round1/*/result.json → leaderboard.csv）
           → R2 派发 prompt 里写死： "ROUND 2, building on the round-1 winner:
              Chemprop D-MPNN multitask, macro-RMSE 0.7425"，并附 round1 产物路径
           → R2 十次实验 → merge → R3 …（0.7243 → 0.7214 → 0.7060 → 0.7037）
```

- 交接是**显式写在委派文本里**的，不是靠成员自己去翻目录。
- 断点：能证到"指令携带上一轮结论"，证不到"成员真的读了那个文件"——成员工具轨迹不公开，根会话自己的 `Read` 只调用 2 次（README、PLAN.md），读产物全靠 `Bash`+python。
- 另有一条运行时追讨证据：`question` 类型 3 条，内容是 "Your task shows completed but round2/01-dmpnn-deep-ensemble/result.json is **missing**. Resume your background training if it died, finish…"。说明**"completed" 不等于"产物齐备"**，需要父会话主动校验。

## 2.4 r3 的中途改向（用户干预的唯一实测样本）

| 时刻 | 事件 | 证据 |
|---|---|---|
| 16:41:02 | 批准计划 | idx23 |
| 17:04:38 | 用户："Give me 1 integrated PDF report in Phylo style with all hypotheses." | idx91 |
| 17:04:5x | 负责人回执："…all 25 originals plus the evolved ones, not just a top 10… experiment matrix will go in an appendix" | idx94 |
| 17:04:5x | 此后产出从 `report_swarm_status.html`（idx69，早期状态报告）变为 `report_metastasis_discordance_coscientist.pdf`（idx286） | `result_files` |

- 能证：**交付物格式与范围确实随中途指令改变了**（HTML → 整合 PDF；top-10 → 全 33 条）。
- 证不到：这条指令是否被"未完成成员"看到。频道里 r3 只有 18 条 `started/finished`，**没有任何 note**，因此没有"转发给哪个成员"的痕迹。按 r1 的机制推断应经父会话转达，但 r3 无证据 → **保留为未验证**。

# 回放2 · CYP 跨轮交接

对象：`share_643d7f678f054848b66a3df33c839ab7`（session「Agent Swarm Iterative Model Innovation」，status=completed，247 条根会话消息 / 50 个 swarm 节点 / swarm_plan 17 条 / results 13 项）
证据源：`api/r2.json`、`api/r2_swarm_tree.json`、`api/r2_results.json`（本地只读副本）。复算脚本：`tools/r2-analysis.mjs`，输出 `reports/r2-analysis.out.txt`。

## 0 一句话结论

跨轮交接**是存在的，而且不是"隐含惯例"，是显式写死在每一轮派生子任务的 prompt 里**：R2–R5 的 `COMMON` 提示词逐轮携带"上一轮冠军模型名 + 其 macro-RMSE + 上一轮产物目录的绝对路径"，子任务被要求直接读 `round{N-1}/...` 的文件做初始化/融合；但**交接只发生在"根会话 → 子任务"这一层，节点树本身不带任何跨轮边**（50 个节点的 `builds_on` 全是各自的 `Research Rn`，depth 全 0），且**成员级轨迹不公开**，所以"子任务真的读了上一轮文件"只能间接由 prompt + 根会话 merge 时的 `json.load(round*/…/result.json)` 证明，无法由成员自己的工具调用证明。

## 1 观测

| 证据号 | 位置 | 事实 |
|---|---|---|
| E1 | `r2_swarm_tree.json` 全 50 节点 | `parent_session_id` 只有 1 个值（`replay-share_…`），全部 depth0；`builds_on` 取值只有 `["Research R1"]`…`["Research R5"]` 五种，每种 10 个；**没有任何节点指向另一轮的节点** |
| E2 | 节点名 | 轮次编码在 `task_name` 前缀：`R1 Idea: …` — `R5 Idea: …`，各 10 个，命名互不重复（R1 有 `01-chemprop-multitask`…`10-3d-conformer-features`，R2 `01-dmpnn-deep-ensemble`…，R3 `01-expanded-fusion-pool`…，R4 `01-union-fusion-5member`…，R5 `01-kpgt-seed-ensemble`…） |
| E3 | `swarm_plan.tasks` | 17 条 = 12 个 `kind=step` + 5 个 `kind=task`；5 个 task 的 `count` 全是 10，`count` 合计 62 = 50（idea 子任务）+ 12（step 本身） |
| E4 | plan 的 `builds_on` 链 | step 链是 `Setup → Research R1 → [R1 Idea] → Merge R1 → Research R2 → [R2 Idea] → Merge R2 → … → Merge R5 → Report`；**跨轮依赖只出现在这条 step 链上**（`Research R2.builds_on = [Merge R1]` 等） |
| E5 | `<计数>`：50 个 `Idea` 节点 vs plan 5×10 | 一一对上：节点只对应 plan 的 `task` 条目，12 个 `step` 从未落成树节点（树里没有叫 `Setup`/`Merge Rn` 的节点）→ **plan 的 `count` 就是"这一步派 N 个子任务"**，对 task 是 10，对 step 是 1（即根会话自己干 1 次） |
| E6 | `msg_1ed2d64e1336ba1a`（idx 96，R2 派生子任务的 NotebookEdit，exec 2048ms） | 提示词原文：`This is ROUND 2, building on the round-1 winner: Chemprop D-MPNN multitask, macro-RMSE 0.7425 on the frozen validation split (seed baseline was 0.7838)`；并给出可复用产物绝对路径 `{ROOT}/round1/05-public-data-mixing/chembl_public_curated.csv`、`Reference point: single D-MPNN = 0.7425` |
| E7 | `msg_589c8954c322d3ff`（idx 94，R2 的 `round2/IDEAS.md`，Write） | 全文含 `## Round-1 outcome (frozen scaffold val, macro-RMSE)` + `**Winner: 01-chemprop-multitask (D-MPNN, 4-task) = 0.7425**` + `## Reusable R1 artifacts:` 列了 `{ROOT}/round1/05-public-data-mixing/chembl_public_curated.csv`、`{ROOT}/round1/01-chemprop-multitask/`、`{ROOT}/round1/08-fingerprint-stack-ensemble/`、`{ROOT}/round1/10-3d-conformer-features/` |
| E8 | `msg_1176383e43449804`（idx 158，R3 启动，exec 12195ms） | `This is ROUND 3, building on the round-2 winner: top-3 OOF fusion (non-negative ridge per enzyme over D-MPNN + fingerprint-stack + 2D/3D-GBM OOF predictions), macro-RMSE 0.7243`；idea 里写 `Extract penultimate-layer D-MPNN embeddings … from the round-1 winner checkpoint ({ROOT}/round1/01-chemprop-multitask/)`、`Fuse as 4th member into R2 top-3 pool` |
| E9 | `msg_8edc0dfccd351f82`（idx 195，R4 启动，exec 14519ms） | `This is ROUND 4, building on the round-3 winner: 4-member OOF fusion (top-3 base models + fine-tuned ChemBERTa…), macro-RMSE 0.7214`；`Fuse the union of the two best R3 pools`、`fused into the R3-winning 4-member pool` |
| E10 | `msg_3aec75bab2c2f871`（idx 223，R5 启动，exec 13160ms） | `This is ROUND 5 (FINAL), building on the round-4 winner: KPGT … fine-tuned standalone 0.7300 and fused into the union pool at macro-RMSE 0.7060` |
| E11 | 轮次目录引用计数（脚本统计每轮启动消息内的 `roundN/` 字样数） | R2 启动引 `round1/` 5 次；R3 引 `round1/` 4 次、`round2/` 6 次；R4 引 `round1/` 3 次、`round3/` 5 次；R5 引 `round3/` 2 次、`round4/` 10 次 → **每轮都在指向前轮目录，且最近一轮引用最重** |
| E12 | `msg_67f67db2e18839ea`(idx 74) / `msg_1b71308dbac00eeb`(idx 86) / `msg_b008e506cf458a60`(idx 89) / `msg_2980f9d296a6b0eb`(idx 152) / `msg_ee11085932e6cb3a`(idx 191)，均为根会话 Bash | merge 动作是 `python - <<EOF` 里 `for rnd in [1,2]: for rj in sorted(glob(f"…/round{rnd}/*/result.json")): r=json.load(open(rj))`，再 `to_csv("/mnt/results/cyp_swarm_leaderboard.csv")` → **前轮指标确实被根会话读入并参与排序**，且是跨轮累积（R1 时 `for rnd in [1]`，R2 结束 `[1,2]`，R3 结束 `[1,2,3]`） |
| E13 | 根会话 Read 工具调用（全量 2 次） | 只读了 `/mnt/project-files/cyp-challenge-train-test/README.md` 和 `/mnt/results/execution_trace/PLAN.md`；**没有任何一次 `Read` 打向 `round{N}/…`** → 交接的"读"是通过 Bash+python 完成的，不是 Read 工具 |
| E14 | `api/r2_results.json` 13 项 | 只暴露最终产物：`cyp_swarm_final_model/{train_kpgt_cyp_r5.py, shim_light.py, methods.md, meta_learner_5member.json, fuse5_seedens.py, featurize.py, result.json, predictions_val.csv}` + `report_cyp_swarm_model.html` + `cyp_swarm_leaderboard.csv` + `execution_trace/{worker-0.ipynb, SWARM.json, PLAN.md}`；**只有 1 个文件名带轮次**（`_r5`），其余不带 → 公开产物层无法按轮切片 |
| E15 | `messages` 全量 grep `\brmse\b` / `\br2\b` / `spearman` / `\bmae\b` | RMSE 78 条、R² 43 条、Spearman 30 条、MAE 5 条命中；最早出现在 `msg_0f22f9d7a8d4d1a0`(idx 20, PLAN.md) |
| E16 | `msg_0f22f9d7a8d4d1a0`(idx 20) PLAN.md 原文 | `scaffold split (Bemis–Murcko scaffolds, RDKit) 80% train / 20% validation, frozen to a file so every child evaluates identically. Compounds sharing a scaffold never straddle the split.` + `RMSE, MAE, R2, Spearman; **macro-averaged RMSE across the 4 enzymes is the ranking metric** (missing-label masking per enzyme).` |
| E17 | `msg_971f8e10c1ae094c`(idx 40) notebook 输出 | `split train 3924 val 981`、`val fraction: 0.2`、`scaffold overlap: 0` → split 数值化落地 |
| E18 | 全量 grep `random split` / `minus scaffold` | 0 命中（`random_split` 不可见、`scaffold-minus/min-scaffold` 也不可见）→ 只用了单一 Bemis–Murcko scaffold split |
| E19 | 失败实验：`msg_589c8954c322d3ff`(idx 94) 与 idx 180/203/214/231/240 的 assistant 叙述 | 负面结果以文字形式可见：`descriptors concatenated to D-MPNN add nothing (0.7853)`、`public ChEMBL mixing with LightGBM was a wash (0.7888)`、`MoLFormer fine-tune 0.832`、`from-scratch SSL GNN failed (0.921)`、`heteroscedastic NLL diverged (1.273)`、`pseudo-labeling (0.7535)`、`bootstrap-bagging (0.7537)`、`noise pruning 0.7852`、`rank blending 0.7710` |
| E20 | 工具错误层：idx 32/73/88/97/99/115/123/257 | 9 条根会话报错可见（缺 lightgbm 的 `ModuleNotFoundError`、`NotebookRun failed`、`PermissionError`、`old_string not found` 等），但**这些是根会话编排错误，不是成员实验失败** |
| E21 | 树节点字段全集（脚本检查） | 无任何 `created_at/started_at/duration` 字段；`todos_done/todos_total` 是唯一进度信号，且 `09-heteroscedastic` 等存在 `in_progress` 残留却 `session_status=completed` |
| E22 | 消息 `created_at` 时间线 | 根会话首条 `2026-11-05T20:18:44`，末条 `2026-11-12T03:38:58`，跨度 9080 min ≈ 6.3 天；R3→R4 间隔 6961 min ≈ 4.8 天（`worker-0 hibernated` 系统通知 idx 65/81/… 反复出现）→ 墙钟时间被休眠污染，不能当计算时长 |
| E23 | 派生子任务批次的工具返回：idx 60/101/159/196/224 各含 `-> sess_` 映射 10 条 | 每轮**一次工具调用**内创建 10 个子会话并拿到 10 个 `sess_*`/`agent_*` id（例如 idx 60 `01-chemprop-multitask -> sess_7c50e5b3d5e7 …`），说明派发是批量的 |
| E24 | 全量 grep `subagent_name/subagent_id/is_system_delegated`：21 条命中，`subagent_name` 全为 null | 这 21 条全部是 `System notice: worker-0 hibernated/restored`，**根会话流里没有任何成员消息** → 成员级轨迹确认不公开 |
| E26 | 节点 `todos[].title`（成员自己的计划；脚本统计 7/50 命中，其中 6 个跨轮、1 个是自身输出目录） | `R3-05-pseudo-label-consensus: Inspect data, harness, and round-2 artifacts`；`R3-09-meta-feature-stacking: Inspect data, harness, and round-2 artifacts`；`R4-04-kpgt-graph-pretrain: Inspect data, R3 artifacts, environment` + `Fuse with R3-winning pool via OOF ridge`；`R5-03-kpgt-large-checkpoint: Adapt R4 KPGT code (deeper head, 80 epochs)`；`R5-04-kpgt-embedding-gbm: Extract embeddings from R4 checkpoint`；`R5-07-distill-fusion-to-dmpnn: Inspect data, harness, and R4 artifacts`。**这是成员侧的交接声明，而非根会话的指令** |
| E25 | `msg_0fd1636b27daadf4`(idx 264, 收尾) | `RMSE 0.7037 on the frozen scaffold validation split — a 10.2% error reduction over the seed baseline (0.7838)`、`validation-only selection, official test set untouched`、`51-entry leaderboard`、自陈 `the final number carries mild selection optimism (~0.001–0.002)` |

轮次边界与规模（E2/E3/E5 汇总）：

| 轮 | idea 节点 | 冠军（按根会话叙述） | macro-RMSE |
|---|---|---|---|
| R0 baseline | — | RDKit descriptors + LightGBM | 0.7838 |
| R1 | 10 | 01-chemprop-multitask (D-MPNN 4-task) | 0.7425 |
| R2 | 10 | top-3 OOF fusion | 0.7243 |
| R3 | 10 | 4-member fusion (+ChemBERTa) | 0.7214 |
| R4 | 10 | 6-member fusion (+KPGT) | 0.7060 |
| R5 | 10 | KPGT 3-seed ensemble fused | 0.7037 |

## 2 推断

1. **（推断）跨轮交接的载体是"文件系统 + 提示词字符串"，不是结构化的任务图。** 依据 E1（树无边）+ E4/E6–E11（prompt 里有路径和上一轮指标）。反证条件：若某轮节点的 `builds_on` 出现 `R{n-1} Idea`，或树里出现 depth≥1 的子节点，则成立"结构化交接"；实测均无。
2. **（推断）子任务确实按指示读取了前轮产物。** 依据分两层：**成员侧**有 6 个节点的 todo 明文写 `Inspect … round-2 artifacts` / `R3 artifacts` / `R4 artifacts` / `Extract embeddings from R4 checkpoint` / `Adapt R4 KPGT code` / `Fuse with R3-winning pool`（E26），说明子任务把"读前轮产物"当成第一个 todo；**编排侧**有 R2 的 `02-dmpnn-chembl-pretrain` 必须用 `round1/05-public-data-mixing/chembl_public_curated.csv`（E6/E7），且根会话 merge 时确实 `json.load` 了 `round{1..N}/*/result.json`（E12）。反证条件：若某子任务只凭提示词里的数字（0.7425）而不读文件也能复现，则交接仅为"信息传递"而非"产物传递"——公开数据无法区分二者（todo 只证明"计划读"，不证明"读成功"），这是本报告最主要的**不可证伪点**。
3. **（推断）瓶颈/失效模式是"轮内全并行、轮间严格串行"。** 依据 E23（每轮一次批量创建 10 个）+ E12（merge 必须在所有 result.json 齐了之后才能跑 glob）。反证条件：若某轮 merge Bash 在部分子任务完成前就执行过（例如 idx 70 在 8/10 时就跑了），则串行门槛被放宽——**实测 idx 70 确实在 8/10 时跑了一次 merge**，所以是"宽松串行"（提前 merge + 补齐后重建 leaderboard）。
4. **（推断）R5 已进入收益饱和。** 依据 idx 240 自述"7/10 报数，0.7047/0.7052/0.7053/0.7057 全在 0.7060 的 ±0.001 内"，最终 0.7037 相对 R4 仅 −0.3%。反证条件：若后补的 3 个子任务（seed ensemble/embedding GBM/distillation）出现 >1% 跃升，则该推断不成立——最终结果只提升到 0.7037，反证未发生。

## 3 四个数字

| 指标 | 值 | 口径 |
|---|---|---|
| 计划人数 | **50 个 idea 子任务**（+12 个 step 由根会话执行，不出节点） | `swarm_plan` 中 5 个 `kind=task` × `count=10`；step 的 `count=1` 不计为成员。用户在 idx 16 的选项里批准的是 "Approve ~50 children" |
| 实际成员数 | **50**（50 个唯一 `agent_*` session_id，每轮 10） | `r2_swarm_tree.nodes.length`；按 `R<n>` 前缀分组各 10 |
| 并发峰值 | **可观测上界 = 10 / 轮；真实峰值无法计算** | 可证的只有"一次工具调用返回 10 条 `-> sess_*` 映射"（E23），即派发批次=10。缺字段：节点无 `created_at/started_at/finished_at`（E21），因此无法算 10 个是否真同时运行；根会话墙钟被 hibernation 污染（E22）也不能用 |
| 产出数 | **公开 13 项**；根会话自述 leaderboard 51 行 | `results.total=13`（E14）。"51-entry leaderboard" 是 idx 264 的自述文本，CSV 本体不公开，无法逐行核验 |

## 4 断点

1. **成员级工具轨迹全断**：`/messages?session_id=` 被忽略，根会话流 247 条里 0 条成员消息（E24）；能看到的成员侧信息只有 `swarm_tree` 里的 `todos[].title` 与 `todos_done/total`（E26），**没有成员的 Read/Bash 调用**。因此"子任务内部是否真的 `Read` 了 `round1/…`、真的用了上一轮 checkpoint"**无法直接证实**，只能由根会话 prompt 文本 + 成员 todo 标题间接支撑。
2. **树结构不含跨轮边、不含时间**：depth 全 0、`builds_on` 只有 5 种平铺值（E1），且无时间字段（E21）→ 交接拓扑与并发度都只能从根会话文本反推。
3. **产物按轮不可切**：`results` 只有 13 项，仅 `train_kpgt_cyp_r5.py` 带轮次；50 个子任务各自的 `result.json`/`predictions_val.csv` 均不在公开产物内（E14）。所以"每轮子任务产出数"只能给名义值 10，不能给实际文件数。
4. **leaderboard 内容不可见**：只有文件名与 4262 字节大小，无法独立复算 51 行；所有分数只能引根会话自述（E12/E25）。
5. **失败实验只有根会话摘要**：成员级失败（哪一步 NaN、哪个 idea 为何崩）不可见；可见的是根会话选择性叙述的负面结果（E19）与根会话自身的编排报错（E20）。二者不可混为一谈。

## 5 对 BioAgent 的直接含义（≤5 条）

1. **跨轮交接必须显式写进派发 payload，而不是指望"上下文继承"。** 本案 R2–R5 每轮都重述"上一轮冠军 + 分数 + 绝对路径"（E6–E10），且引用计数逐轮指向最近一轮（E11）。BioAgent 的 worker 派发契约应强制含 `prev_round_best{model_name, macro_rmse, artifact_dir}` 三个字段，而不是让子 agent 自己去找。
2. **产物目录按轮分桶是交接能成立的前提。** `round{n}/<idea-slug>/result.json + predictions_val.csv + methods.md` 这套约定让根会话用一句 glob 就能跨轮汇总（E12）。BioAgent 应把"每任务固定三件套 + 轮次目录"做成 schema，而不是靠提示词里的散文约定。
3. **汇总者只能是编排层，不能是成员。** 本案 50 个成员的 todo 全是"训练/评估/写产物"，没有一个含"排名"；排名全部由根会话 Bash 完成（E12）。BioAgent 应把 merge/rank 定为编排器独占能力，避免成员互相读对方私有产物导致污染。
4. **收益饱和需要可观测的停止信号。** R5 四个变体落在 ±0.001 内才被判定收敛（推断 4）。BioAgent 的迭代循环应内置"连续 K 个 idea 的 Δ 指标 < ε → 提前停轮"，而不是固定跑满 5 轮（本案 50 个 idea 里有 ~15 个是明确负收益）。
5. **公开回放的证据天花板要提前声明。** 本案能证明"交接的指令存在"，不能证明"交接的数据被消费"（断点 1）。BioAgent 若要做可审计的跨轮交接，必须在每个 worker 的 run record 里落 `read_files[]` 与 `input_artifact_hashes[]`，否则外部审计永远只能停在 prompt 层。

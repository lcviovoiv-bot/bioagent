# 回放3 · 假设锦标赛

对象：`GET /v2/public/replays/share_2c62339c302d43039099d0707d2d91dd`（本地 `api/r3.json`，324 条消息 / 162 次工具调用）。
分析脚本：`tools/r3-analysis.mjs`（离线，产物在 `trace/summary.json`、`trace/matches.json|csv`）。

## 0 一句话结论

整条链路在**根会话里是完整的、可数的**：25 条提案（5 轴 × 5）→ 25 份独立评审 → 120 场 Elo 比较 → 8 个演化变体 → 再评 8 份 + 再打 60 场 → 33 条排名；但**"成员级"只有 9 个任务壳 + 各自的 todo 列表**，提案者/批评者是否为不同执行体无法证实，逐场比较的原始记录也不在可下载产物里，只能从根会话 notebook 的 Python 字面量复算——本次共复算出 **180 场，与官方声称的 180 一致，其中 174 对不重复、6 对重复**。

## 1 观测

| 证据号 | 位置 | 事实 |
|---|---|---|
| E01 | `messages[0].attached_skills[0].snapshot.content` | 回放载荷里**内嵌了完整 SKILL.md（34,692 字符）**，含 6 个阶段、4 个可调维度、每阶段 Python 调用样例、输出路径约定。不是轨迹，是规范原文。 |
| E02 | 同上 `.snapshot.supporting_files` | 8 个 py 只有元数据：`__init__ 1235 / dedup 8165 / evidence 10281 / models 14842 / orchestrator 11711 / prompts 16152 / report 10746 / report_pdf 50121`（字节）+ `s3_key` + `version_id`，**无正文**。 |
| E03 | msg #10（`ls /mnt/skills/user/co-scientist`）；#37 | 沙箱内确实有该目录；#36 把它整目录 `cp` 到 `/workspace/pkgs/co_scientist` 当可导入包用。 |
| E04 | msg #26 → #27 | `sed -n 1,400p models.py \| head -250` **吐出 models.py 第 1–250 行原文**，随后 `grep -n "def "` 给出 orchestrator/report_pdf/report/dedup/prompts **全部函数签名与行号**。 |
| E05 | msg #28 → #29 | 一次调用吐出三段原文：`prompts.py 20–125`、`models.py 250–470`、**`orchestrator.py 280–420`**。后者正是终止逻辑与初始化（见 §2）。 |
| E06 | msg #54 → #55 | `dedup.py 30–50` 与 `225–250`（`_make_backend` 的 ST→TF-IDF 回退）。 |
| E07 | msg #97 → #98 | `report_pdf.py 983–1300`：`generate_pdf_report(state, narrative, output_path, figure_paths, top_k=10)` 全文。 |
| E08 | msg #15 → #16 → #18（Read 回来） | 根会话写 `execution_trace/PLAN.md`（8,598 字符）并读回。内含 13 节点 swarm 计划、"**100-150 Elo matches**"、"7 child tasks: 5 generators and 2 reviewers"。 |
| E09 | msg #58（NotebookEdit 源码） | 用 `manage_biomnis('start_child_task', …)` 在循环里起 5 个生成任务，指令含 "**Produce exactly 5 hypotheses; at least 2 must be cross-axis interactions**"，输出路径写死 `/mnt/swarm-workspace/hypotheses/{slug}.json`。 |
| E10 | msg #79→#80 | 25 条标题清单：`immune 5 / organ 5 / timing 5 / treatm 5 / tumor 5`；策略 `lit 15 / deb 10`（每轴 3 文献 + 2 辩论，与 SKILL.md "slots 1,3,5 lit / 2,4,6 debate" 一致）。 |
| E11 | msg #81（源码） | 根会话自己合并：读回 5 个 JSON → 算 TF-IDF 相似度 → 逐条塞进 `Hypothesis(...)`，**把 `discriminating_prediction`/`competing_explanations`/`proposed_experiment`/`counter_evidence` 拼进 `anticipated_outcomes` 文本**，把 `interacting_causes` 拼成 `interaction:*` 实体。 |
| E12 | msg #83（源码） | 评审包里写死一句：**"The generation agents wrote the hypotheses; you did not."** 评审只读 `hypotheses_all_labeled.json`（H01–H25 全量），但只评自己被分的标签，产出 `/mnt/swarm-workspace/reviews/<slug>.json`。 |
| E13 | msg #107→#108 | `reviewer_a.json` 结构 `{reviewer:"reviewer_a", assigned:[H01..H12], reviews:[…]}`——**分工落成了文件与字段**。 |
| E14 | #110 / #181 / #215 | 评审总数 25（A 12 + B 13），演化后再 4（C）+ 4（D）= **33 份**。 |
| E15 | msg #115（源码） | 锦标赛机件：`StabilityTracker(k=8, n=3, eps=25.0)`、`random.seed(7)`、`next_round()` 瑞士轮（按 Elo 排序、相邻配对、已交手跳过）、`play()` 逐场 `apply_match_result` 并把 `match_log` 写 `/mnt/swarm-workspace/tournament_matches.json`。 |
| E16 | msg #117/119/121/123/125/127/129/131/133/135 | 10 个 "Tournament round N judgments" 代码格，**每格 12 条 `('A','B','winner','rationale')` 字面量** = 120 场。rationale 是成句理由，不是占位符。 |
| E17 | msg #140 | 根会话自述："120 matches, 9-10 per hypothesis, and the top 8 are Elo-stable"。 |
| E18 | #149 / #165（Write） | `evolved_round1.json` = E01 combine(H21+H15+H11+H12)、E02 simplify(H21)、E03 out_of_box(H21+H11+H16+H12+H15)、E04 feasibility(H21)；`evolved_round2.json` = E05 combine(H06+H16)、E06 feasibility(H18+H15+H21+H08)、E07 combine(H21+H23)、E08 out_of_box(H16+H13+H01)。四种策略各两轮都用到。 |
| E19 | #155 / #167 / #229 | 起 Reviewer C（E01–E04）、Reviewer D（E05–E08）；`60 pairs; duplicates: 0 already played []`。 |
| E20 | #228 / #231 / #233 / #235 | 60 场字面量 → Elo 更新 → 血缘与分数表 → 自述"**180 Elo matches**"，并明说"**stopping at 2 evolution rounds instead of 3**"。 |
| E21 | msg #324（源码） | 根会话自己生成 `report_swarm_status.html`，列 9 个子任务 + 各自 `sess_…` id + 范围：A=H01–H12、B=H13–H25、C=E01–E04、D=E05–E08。 |
| E22 | `api/r3_swarm_tree.json` | 9 个节点，**只有 4 个带真实 todo**：Organ niche 5/5（"Literature search: liver mets… / brain/BBB + bone / TLS, peritoneum… / WebSearch / Write and validate organ_niche.json"）、Immune genetics 6/6、Timing measurement 6/6、Reviewer A 5/5（"**Read H01-H12 hypotheses in detail**"→分三段查反证→写 reviewer_a.json）。其余 5 个节点 0/0。 |
| E23 | `api/r3_sessions_index.json` | 9 条记录，`msgs` 全部 = 324、`chars` 全部 = 382659、时间戳完全相同；`toolNames` 恰好是根会话真实计数的**2 倍**（Bash 86 vs 43、NotebookEdit 136 vs 68、Read 30 vs 15、LiteratureSearch 18 vs 9）。→ 成员级内容不是独立轨迹。 |
| E24 | `api/r3_results.json` | 可下载仅 8 件：PDF、swarm html、3 个 CT.gov 文件、`execution_trace/worker-0.ipynb`、`SWARM.json`、`PLAN.md`。**无 `tournament_matches.json`、无 `co_scientist_*.json` 检查点、无 25 个假设 JSON、无 4 份评审 JSON**。 |
| E25 | #91（user）→ #94 | 用户在中途只插了一句"给我 1 份集成 PDF"；根会话据此写"**I'm reading your message as 'no pins or rejections'**"。Checkpoint 1（pin/reject/steer）被折叠掉，未真正征询。 |
| E26 | #112 / #114 | 评审正文含 verdict、四维分、`strongest_counter_evidence`、`sharper_discriminator`、`citation_issues`；例如 H07 被判 `neutral` 并指出"human DKK1 evidence is thin…source model favored intrinsic sensitivity"。 | 
| E27 | #223 | 终局分数表：`Elo \| label \| verdict \| N \| C \| T \| F \| matches \| title`，H21 1313/10 场居首，H08 判 `already_explained` 垫底。 |
| E28 | #190 / #284 | 引文审计：生成侧 338 条引用、232 个唯一 DOI、60 条无 DOI；与评审证据并集 281 个 DOI；自述"**17 of 281 agent-supplied DOIs wrong or unresolvable**"，并有 #194–#211 的 Crossref 逐条纠正循环。 |
| E29 | #11 / #18 | 用户配置为 Comprehensive(20+) / Deep(8-12) / Exhaustive(80-200) / Iterative(2-3 轮) / Light DB（仅 ClinicalTrials.gov）。 |
| E30 | `trace/matches.json`（本脚本复算） | 120 场里只有 **114 对不重复**：`H14–H19` 打了 **4 次**、`H19–H25`/`H10–H25`/`H08–H10` 各 2 次；重复场胜负**全部一致**，无矛盾判罚。重复只出现在第 6–10 轮（前 5 轮 0 重复）。 |
| E31 | msg #116→#117 对照 | `next_round()` 第一次打印的 12 对与 r1 的 12 条判词**逐对相同（12/12）**，顺序一致 → 配对确实是脚本算的，判词是模型写的。 |

## 2 编排器还原

### 2.1 阶段与门控

| 项 | 内容 | 来源 |
|---|---|---|
| 阶段 | Phase 0 解析/初始化 → 1 生成 → 2 反思评审 → Checkpoint 1 → 3 锦标赛 → 4 演化 → 5 元评审 → Checkpoint 2 → 6 报告 | E01（SKILL.md 原文）；E08（本次 PLAN 映射为 Setup/Generation/Merge/Reflection/Ranking/Evolution/Report） |
| 阶段常量 | **不存在**。没有 `PHASES`/`STAGES` 常量；阶段只活在 SKILL.md 文本与 `Scale` 属性里 | E04/#27 grep 出的 def 表 + E05 中 `Scale` 定义 |
| 规模→数量 | `Scale.n_initial = {small:4, medium:10, large:20}`；`matches_per_hypothesis = {small:2, medium:3, large:4}`；`do_evolution/do_metareview = small 为 False，medium/large 为 True` | E04（models.py 66–85 行） |
| 本次实参 | `scale="large"`（PLAN 写明），但实际生成 25 条 → 走的是 PLAN 覆盖，而非 `n_initial=20` | E08、E10 |

### 2.2 锦标赛参数（可证部分）

| 参数 | 值 | 来源 |
|---|---|---|
| 初始 Elo | `1200.0` | E04（`Hypothesis.elo: float = 1200.0`） |
| K 因子 | K=32（<5 场）/ K=16（已立足） | **仅 E01 文档**，代码 `update_elo`（orchestrator.py:43）正文未暴露 |
| 配对 | "3-bucket" 选择 + `select_pair(state, embeddings)`，支持 `focus_id` 补打 | 仅 E01 文档 + E04 的签名行（orchestrator.py:135） |
| 稳定性 | `StabilityTracker(k=5, n=3, eps=25.0)` 默认；本次实例化改成 **k=8** | E05（orchestrator.py 307–333）。本次：E15 |
| 终止 | `should_stop(state, tracker, start_time, wall_clock_limit=7200.0, max_hypotheses=60)`；`StopReason = wall_clock / elo_stable / idle / max_hypotheses / user_abort` | E05（orchestrator.py 336–365） |
| 并发 | **Python 侧无线程/进程池**；并发只来自 `manage_biomnis('start_child_task')` 被 for 循环连开 5 次 | E09 |
| 检查点 | `save_checkpoint()` → `/mnt/shared-workspace/co_scientist_{session_id}.json`；`match_log` → `/mnt/swarm-workspace/tournament_matches.json` | E05（models.py 287–303）；E15 |

### 2.3 数据结构字段

- `Hypothesis`（dataclass 全文可见）：`id, session_id, created_at, created_by(generation|evolution), strategy(literature|debate|combine|simplify|out_of_box|feasibility), parent_ids, title, statement, mechanism, entities, anticipated_outcomes, novelty_argument, citations, target_gene, disease, drug_candidates, state, elo, matches_played, dedup_cluster, review_verdict, review_scores`。→ **E04（models.py 127–159）**
- `Review`：`id, hypothesis_id, session_id, created_at, kind(full|verification|observation), verdict, novelty, correctness, testability, feasibility, assumptions[{assumption,plausibility,rationale}], evidence[{claim,url,excerpt}], notes`。→ E04/E05
- `TournamentMatch`：`id, session_id, created_at, hyp_a, hyp_b, mode(pairwise|debate), winner(a|b|None), elo_a_before/b_before/after, rationale, similarity`。→ E05（models.py 330–357）
- `SessionState`：`hypotheses/reviews/matches/feedback` 全为 **dict/list-of-dict 快照**，计数器 `generation_count/reflection_count/match_count/evolution_count`。→ E05
- 枚举：`HypothesisState(draft/reviewed/in_tournament/evolved/pinned/rejected)`、`ReviewVerdict(already_explained/other_more_likely/missing_piece/neutral/disproved)`、`EvidenceSourceType(literature/database/web/computational)`。→ E04
- **实际提案 JSON 的 16 个字段**（`hypotheses_all_labeled.json`）：`axis, strategy, title, statement, mechanism, entities, interacting_causes, anticipated_outcomes, discriminating_prediction, competing_explanations, proposed_experiment, datasets_or_cohorts, novelty_argument, counter_evidence, cancer_types, citations`——比 dataclass 多 6 个，`from_dict` 会静默丢弃，所以 #81 只能手工拼进 `anticipated_outcomes`。→ E11、E30；反证见 `models.py:165` 的字段过滤。

### 2.4 可读到的原文范围

| 文件 | 已见行 | 覆盖率（按字节估） |
|---|---|---|
| `SKILL.md` | 全文 703 行 / 34,692 B | 100%（E01） |
| `models.py` | 1–250 与 250–470 | ~95%（E04、E05） |
| `orchestrator.py` | 280–420 + 全部 def 行号 | ~35% 正文（E05、E04） |
| `prompts.py` | 20–125（generation_literature / generation_debate / reflection_review 开头） | ~25%（E05） |
| `dedup.py` | 30–50、225–250 + 全部方法签名 | ~15%（E06） |
| `report_pdf.py` | 983–1300（主函数） | ~20%（E07） |
| `report.py` / `evidence.py` / `__init__.py` | 仅签名（evidence 连签名都没打印） | ≈0% |

### 2.5 未暴露（明确列出）

1. `orchestrator.py` **1–279 行**：`update_elo`（K 的实际算法）、`apply_match_result`、`select_pair` 的三桶策略、`_sample_close_elo`、`most_distant_pair`——**只能引用 SKILL.md 的文字描述，不能引用代码**。
2. `prompts.py` 中 `ranking_pairwise`、四个 `evolution_*`、`metareview_*` 的正文（只有行号与函数名）。因此"评审/对局提示词是否真的按四维打分"只能看产出（E26），不能看模板。
3. `evidence.py` 全文（含 `is_drug_discovery_goal` 的两级关键词实现）、`__init__.py`。
4. 任何**成员会话的消息流**：`/messages?session_id=` 被忽略（已由 team-lead 确认），`r3_sessions_index.json` 又是根会话的 2 倍复制（E23）。→ 成员级"谁读了谁的文件"无直接证据。
5. `tournament_matches.json` 与 `co_scientist_*.json` 检查点**不可下载**（E24），也从未被 `cat` 出来；180 场只能从 notebook 字面量复原。

## 3 推断

- **推断 1**：配对由脚本算（`next_round()`），**胜负与理由是模型逐场手写后喂回 `play()`**——是"脚本配桌 + 模型当裁判"的半自动锦标赛，不是全自动循环。
  - 依据：r1 的 12 对与 `next_round()` 输出完全一致（E31）；判词以字面量出现（E16），且每条 rationale 引用具体文献/分数（E26）；重复对局只从第 6 轮起出现、前 5 轮零重复（E30），正合 `next_round()` 里 `next((...), 0)` 的回退分支。
  - 反证条件：若 `worker-0.ipynb` 中能找到 `select_pair`/`next_round` 被用于**选人**并直接消费模型返回的 `WINNER:` 文本（即裁判也是脚本解析的），则"手写裁判"不成立。
- **推断 2**：评审的"独立性"是**任务级隔离 + 同一底层模型**，不是"不同评审者"。
  - 依据：A/B/C/D 是 4 个 `sess_` 子任务（E21、E22），brief 明确"you did not write them"（E12）；但 `r3_sessions_index.json` 无独立内容（E23），且根会话能逐条复述判词与分数（E26）。
  - 反证条件：若能取到任一 reviewer 会话的真实消息流且其工具调用序列与根会话不同，则独立性成立（当前不可得）。
- **推断 3**：分工是"按编号切一半"，**不是** PLAN 承诺的"按轴交叉（评自己没生成的轴）"。
  - 依据：PLAN 写"Each reviewer covers the axes it did not generate"（E08），但实际 A=H01–H12 覆盖 immune+organ+半个 timing，B=H13–H25 覆盖另半个 timing+treatment+tumor（E13、E30 的标签→轴映射）。任何切法都无法让"12/13 连续编号"等于"按轴互斥"。
  - 反证条件：若 H01–H12 恰好等于某 2.5 个轴的并集且与生成者集合互斥——已排除，标签连续切必然撕裂 timing 轴（H11–H15）。
- **推断 4**：`More rounds?` 决策**触发了一次**，第二轮跑完即被用户"只要一份 PDF"截断，不是自然收敛。
  - 依据：E18–E20（第二轮演化 + 60 场 + 自述"stopping at 2 rounds instead of 3"）；E25（用户插话）。
  - 反证条件：若存在第三轮生成的 JSON 或第三份 meta-review，则推断不成立（无）。

## 4 四个数字 + 口径

| 口径 | 数值 | 出处 / 说明 |
|---|---|---|
| **计划人数** | 7 个子任务（5 生成 + 2 评审） | E08（PLAN "Compute" 段）。计划图另有 13 个节点（5 step + 7 task + 1 decision），节点≠人。 |
| **实际成员数** | 9 个子任务（5 生成 + 4 评审 A/B/C/D），全部 `completed`；+1 根会话 | E21、E22。较计划多出 C/D 两个（因为多跑了一轮演化）。 |
| **并发数** | 峰值 **5**（5 个生成任务同批启动）；评审阶段 **2**（A、B 并行，A 慢一步）；演化阶段 **1→1**（C 先、D 后） | E09、E21、E19；#93 状态显示 5 个生成任务已 completed 而 A 仍 running。 |
| **产出数** | 提案 25（5/轴，15 文献策略 + 10 辩论策略）→ 评审 25 → 演化 8 → 评审 8 → **排名 33** | E10、E14、E18、E27。每家 5 条是由指令写死的（"exactly 5"），不是自然产出量。 |
| **比较场次（可见）** | **180**（120 + 60）；其中 174 对不重复、6 对重复（H14–H19 ×4）；首轮 25 人各 9–10 场，终局 7–18 场 | E16、E20、E30；`trace/matches.json`。 |
| **比较场次（声称）** | PLAN note：**100-150**；根会话自述：**180**；官方博客：**180** | E08、E20、E17。可见值 = 官方值（180），**超出计划值 20%**——计划的"100-150"是 note 文案，未随后续两轮演化更新。 |

一致性校验：H21 17 胜 / 18 场、Elo 1368（起始 1200）——与 K=32→16 的衰减量级吻合（约 +168），说明 `apply_match_result` 确实被调用，而非事后硬写分数。

## 5 断点

1. **`orchestrator.py` 前 279 行缺失**：Elo 的 K 衰减、三桶配对、`most_distant_pair` 全部只能引用文档。任何"复现其排名算法"的尝试都停在"文档说 K=32/16"。
2. **成员轨迹不可得**：`sessions_index` 的 2 倍复制（E23）说明"成员级"只是 UI 层的任务壳；A/B/C/D 是否独立、是否真读了对方文件，只有 todo 标题（E22）与 brief 文本（E12）作证。
3. **逐场记录不可下载**：`tournament_matches.json` 不在 8 件产物里（E24）；180 条 `(a,b,winner,rationale)` 只能从 `worker-0.ipynb` 的代码格复原，且**没有 `elo_before/after`、没有时间戳**——无法做"每场前后分差"的审计。
4. **"批评→修改"缺一环**：H01–H25 没有任何修订稿，评审提出的 `sharper_discriminator` 也未见回写（E26 有建议，无对应 H 的 v2）。所谓"修改"只有 8 个**演化变体**（E18），它们是新假设（有 `parent_ids`），不是被批者的改写。
5. **Checkpoint 1 被吞**：用户一句"只要 PDF"就被解释为"no pins or rejections"（E25）；因此"人在环上"的证据只到"agent 自述已征询"。
6. **有效对局数低于宣称**：同一对局重复至 4 次（E30），"120 场"的有效独立对局实为 114 对；对外按 120/180 表述，但与"每人 9–10 场"同时成立时，重复对局等于稀释了对手多样性。`next_round()` 的 `j=0` 回退是直接原因（非人为造假）。

## 6 对 BioAgent 的直接含义

1. **可把该 skill 当"编排契约"直接复用**：载荷里就带 34 KB SKILL.md 全文（E01），阶段/参数/输出路径/失败回退一应俱全——比逆向轨迹更省事，且是官方原文，不存在推断风险。
2. **止损参数可直接照抄但要显式落库**：`StabilityTracker(k,n,eps=25)` + `should_stop(wall=7200s, max_hypotheses=60)` + `Scale.matches_per_hypothesis`（E05、E04）。本次把 k 从 5 改成 8、把场次从"large=4/人"抬到 9–10/人，说明**默认参数一定会被覆盖**，因此覆盖值必须写进 session state 并在报告里回显。
3. **"批一半"要落成 assignment 文件，且按轴交叉**：本次 A/B 是连续编号切分（E13），与 PLAN 承诺的"评自己没生成的轴"不符（推断 3）。BioAgent 若要做同类评审，应在派单前生成 `assignment.json{reviewer, labels, excluded_axes}` 并在验收时校验互斥性。
4. **扩展字段必须进 schema**：`discriminating_prediction` 等 6 个字段只能拼进 `anticipated_outcomes` 文本（E11），一旦需要按字段检索/统计（例如"哪些假设的判别预测可干预"）就失效。BioAgent 的假设对象应把"判别预测/竞争解释/实验"作为一等字段。
5. **产物清单要含可复核件**：至少 `tournament_matches.json`、`co_scientist_<sid>.json`、`reviews/*.json`、`hypotheses/*.json`（E24 缺失）。本次对外只有 PDF + 3 个 CT.gov 文件，排名正确性无法被第三方复核——这对"可审计"要求是硬伤。

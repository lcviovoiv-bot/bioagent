# 回放1 · 罕见病图谱链路

对象：`https://api.phylo.bio/v2/public/replays/share_e0967dcbdf52481e8ce09892bf190be8`
（session: Rare Disease Atlas Agent Swarm，2026-11-13 17:55:55 创建，18:57:11 最后一条消息，2026-11-18 公开分享）
数据：本地只读副本 `api/r1.json`（152 条根消息）、`api/r1_results.json`、`api/r1_swarm_tree.json`。无登录、无写请求。
复算脚本：`tools/r1-analysis.mjs`（`node tools/r1-analysis.mjs` / `--json`）。下表的树/plan/结果数字均可由该脚本原样重算。

## 0 一句话结论

这次回放的**产出是完整的（100 个疾病、100 张知识图谱、1 份 3.86 MB 图谱）**，但**执行树只留下 500 个节点且被截断**：计划只声明到「系统→疾病」两层（110 个 task），9 个 aspect 那一层是疾病任务在运行时自己拉的（398 个方面节点，不是计划里写的 3 组 agent），500 上限导致 8 个心血管疾病**从来没有自己的 session**、9 个线粒体疾病**一个 aspect 子任务都没有**，最终由系统任务「代写」补齐；跨疾病汇总则是**成员写章节散文、根会话用脚本重算表格与共享基因**的混合产物。

## 1 观测（只写字段/消息 index 直接支持的事实）

| 证据号 | 位置（消息 index / 字段路径 / 文件名） | 观测到的事实 |
|---|---|---|
| E01 | `r1_swarm_tree.json` → `swarm_plan.tasks.length` = 110，`kind` 全为 `task` | plan 只有 110 条：10 条 `stage="Organ systems"`（`under=null`）+ 100 条各系统疾病（`stage`=系统名，`under`=系统名）。 |
| E02 | `swarm_plan.tasks[*].name` 全集（脚本 `plan.namesInPlan`） | plan 里**没有任何 aspect 层名字**（无 genetics/epidemiology/… 条目），也没有「组装图谱」任务；110 条 `output` 全为 `null`，`builds_on` 全为空。 |
| E03 | `swarm_plan.tasks[*].note`（仅 10 条系统任务有 note，唯一值） | `"Each disease task starts 3 parallel aspect agents (9 section files) due to the 500-task tree cap"`。 |
| E04 | msg idx 36 / `msg_a3ad5973bb836731` | 根会话自述：「each disease task will start its 9 aspect agents in parallel at runtime, **900 agents total**」；「110 nodes in the swarm plan」。 |
| E05 | msg idx 31 / `msg_b5a6b3e567aad6ed`（NotebookEdit 返回值） | 根会话用 `manage_biomnis("start_child_task", …)` 在一个循环里启动 10 个系统任务，输出 `started Neurological system: sess_e14f2a87a042 …`（共 10 行，`sess_*`）。同一条输出：`structure: 10 system tasks, 100 disease tasks`；`swarm plan recorded: {'updated': True, 'nodes': 110}`。 |
| E06 | 树节点 `Fabry disease` / `Sickle cell disease` → `todos[*].title` | 疾病任务自己的 todo 写着 **"Start 9 aspect agents in parallel"**（Fabry 10/10、Sickle 10/10 全完成）；另有 "Relay genetics to other 8 agents"、"Cross-check therapies vs trials"。 |
| E07 | 树 `depth=2` 节点 `role`（398 个） | 398 个方面节点全是**单一方面**角色（如 `genetics aspect for Huntington disease`、`Fabry disease genetics section`）；脚本统计 `d2RoleSingleAspect=390`、`d2ExactlyOneAspectName=387`，其余 11 条 role 直接抄了方面 brief 原文；**没有任何一条 role 提到 3 个 section**。 |
| E08 | 树 depth 分布 | `{0:10, 1:92, 2:398}`，合计 500；`truncated=true`；`session_status` 全 `completed`；叶子 412 个。 |
| E09 | 按 `parent_session_id` 聚合（脚本 `tree.perSystem`） | 见 §1.1 每系统表：心血管系统只有 **2** 个疾病子节点（PAH、vEDS），线粒体系统 10 个疾病但**总共只有 2 个 aspect 节点**（MERRF genetics/epidemiology）。 |
| E10 | 每个疾病的子节点数分布（脚本 `fanout.distribution`） | `{0:14, 1:5, 2:10, 3:7, 4:17, 5:5, 6:9, 7:9, 8:2, 9:14}`；56 个疾病有 ≥4 个子节点，14 个疾病有 9 个。 |
| E11 | 方面节点名称顺序（Huntington = genetics→…→organisations；Tyrosinemia = genetics, epidemiology, clinical-features） | 子节点集合总是 9 个方面的**前缀**，被截断时停在中途（如 Tyrosinemia 3 个、Narcolepsy 4 个），说明是按方面顺序逐个启动、被上限切断。 |
| E12 | msg idx 44,45 / `msg_d2db22c8b252886b`,`msg_7bc1ac8261d6859f` | 「a task tree can hold at most 500 child tasks … approved design needs ~1,010」；「The cardiovascular task paused its remaining **8 disease-task starts** and is monitoring its **2 running ones**」。 |
| E13 | msg idx 48 选项 + idx 50 决定 / `msg_dab4a3771557af1e`,`msg_94a892631ac8d9e7` | 方案 A「3 aspect agents/disease … 410 tasks total」被采纳；「grouping therapies with trials…」。 |
| E14 | msg idx 60 / `msg_016b9ed43d3ef282` | 「swarm plan re-recorded with 110 nodes」「the 410-task design」。即 plan 的 110 条是**重构后重写**的版本。 |
| E15 | msg idx 97,104 / `msg_ef2a3ecb75c69f7f`,`msg_6311fab94741b7b1` | 探测后判定「the 500-task cap counts **all tasks ever created**, not live ones」；列出 8 个心血管疾病名：Loeys-Dietz, Brugada, CPVT, Romano-Ward, arrhythmogenic cardiomyopathy, Williams-Beuren, HLHS, LVNC，并声明由系统任务 **in-task** 逐个写全 9 sections/article/facts/kg。 |
| E16 | `r1_results.json` → `total=104, limit=10000, skip=0, results.length=104` | 结果端点一次返回全部 104 个文件，无分页。前缀：`knowledge-graphs/` 100、根目录 1（`report_rare-disease-atlas.html`）、`execution_trace/` 3（`worker-0.ipynb`/`SWARM.json`/`PLAN.md`）。 |
| E17 | `results[*].name` 命名规律 | `knowledge-graphs/<kebab-disease-slug>.html`，与树里疾病名 slug 一一对应；MIME：101×`text/html`、1×`application/json`、1×`text/markdown`、1×`application/octet-stream`；size 11.8 KB–3.88 MB。 |
| E18 | 集合差（脚本 `results.onlyInResults/onlyInTree`） | `onlyInTree = []`；`onlyInResults` 恰好 8 个，全是心血管：williams-beuren、romano-ward、loeys-dietz、left-ventricular-noncompaction、hypoplastic-left-heart、catecholaminergic-polymorphic-ventricular-tachycardia、brugada、arrhythmogenic-cardiomyopathy。**即树里没有的 8 个疾病，产物一个不少。** |
| E19 | `results[*].session_id` = `""`（104/104）；`results[*].message_id` 全部能在根会话 152 条里找到（104/104） | 结果文件不带成员归属；`message_id` 指回的是**根会话**消息（100 张 KG 指向 idx 150/152 的 Bash 结果，即根会话批量拷贝/扫描的那一步）。 |
| E20 | msg idx 150 / `msg_cbe7520b343180ba` | `kg data blobs: 100`、`disease cards: 100`、`system sections: 10`、`copied 100 kg.html files`。根会话确实把成员的 100 个 `kg.html` 拷进 `/mnt/results/knowledge-graphs/`。（同条输出还有 `comparison tables: 0`，但那是用 `table cmp` 匹配 CSS 选择器的假阴性，不可作为「没有对比表」的证据。） |
| E21 | msg idx 145 / `msg_debea19986095f43`（Write） | 根会话自写 `/workspace/build_atlas.py`（20,628 B）；脚本读 `os.path.join(WS,'diseases',sysname)`、`facts.json`、`article.md`、`kg.json`、`os.path.join(WS,'chapters',f'{sysname}.md')`；`table.cmp` 表格由脚本从 `facts.json` 现场生成，`cross_system` 共享基因从 facts 的 gene 列表现算。 |
| E22 | msg idx 143 / `msg_9e39ca9d12f18af7`（Bash 原文） | `python3 -c "…json.load(open('/mnt/swarm-workspace/diseases/neurological/huntington-disease/kg.json'))…"`，返回 idx 144：`['disease','system','nodes','triples']` + Huntington 节点内容。**根会话读到了成员写的具体文件。** |
| E23 | msg idx 169,170 / `msg_56bb2c27f2e5085e`,`msg_23d8fa99ec5e5721` | 根会话读 `diseases/renal/congenital-nephrotic-syndrome-finnish-type/kg.json`，返回 `nodes: 0, triples: 0`（空图谱）；随后 idx 171 改 `build_atlas.py`。跨成员缺陷 → 根会话修复的完整链路。 |
| E24 | msg idx 107,110 / `msg_b9dd3595ad054192` | `ls -la /mnt/swarm-workspace/chapters/` 输出 3 个文件：`cardiovascular.md` 2824B、`lysosomal.md` 5905B、`neurological.md` 5499B（18:13–18:14）；`head` 出 neurological 章节正文，含 10 个 ORPHA ID。**章节是成员写的、根会话只是读。** |
| E25 | msg idx 136 / `msg_38adc97803588fe6` | 对**成员**的 vEDS `article.md` 做 `grep`，命中 3 条 Related diseases：Diamond-Blackfan（pathway-level, no shared causal gene）、Osteogenesis imperfecta（shared gene COL1A1）、PAH（TGF-beta pathway）。跨疾病共享基因**写在成员文章里**。 |
| E26 | msg idx 119,125,127 / `msg_b8ba1ece6b009a46` 等 | 根会话向系统任务**转达**跨系统基因链接（MG↔ARO TNFRSF11A、MMN↔Narcolepsy HLA、OI↔VED COL1A1），成员回执后改文章/图谱。 |
| E27 | msg idx 141 / `msg_9defd749e2ef76d9` | 「100/100 disease folders with complete deliverable sets (9 sections, article, facts, kg.json, kg.html), zero problems, and all 10 chapters on disk」。 |
| E28 | msg idx 148,166,174 / `msg_1cd525b8106401c3`,`msg_6328724e668d63ce`,`msg_e9e279685900a158` | 图谱生成输出：`3.40 MB, 100 diseases, 50 approved, 1794 trials, 11 cross-system shared genes` → 修正后 `3.86 MB … total triples 4539, empty graphs 0`；`cmp tables: 10, cards: 102`。 |
| E29 | msg idx 9,26 / `msg_c569471fa5ce9ea5`,`msg_8c2f2d30610414f3` | 根会话自写 `execution_trace/PLAN.md`(24,726 B) 与 `swarm-workspace/CONVENTIONS.md`(7,633 B)；CONVENTIONS 首版写的是「900 aspect agents (9 per disease, one agent per aspect)」，输出路径固定为 `diseases/<system>/<slug>/{sections/*.md,article.md,facts.json,kg.json,kg.html}` + `chapters/<system>.md`。 |
| E30 | 树 `nodes[*].todos` 覆盖率（脚本 `tree.todos`） | 500 个节点里只有 53 个带 todos，合计 459/469 完成；`Huntington disease`/`Dravet syndrome` 等疾病节点 `0/0`，线粒体系统 `0/0`。 |

### 1.1 每个器官系统下的实际子节点数（E09 全表）

| 器官系统 | 疾病子节点 | aspect 子节点 | 有 9 个方面的疾病 | 0 个方面的疾病 | 系统 todos |
|---|---:|---:|---:|---:|---|
| Neurological | 10 | 77 | 5 | 0 | 6/6 |
| Neuromuscular | 10 | 62 | 3 | 0 | 8/8 |
| Metabolic | 10 | 40 | 1 | 0 | 6/6 |
| Lysosomal | 10 | 70 | 4 | 0 | 6/6 |
| Mitochondrial | 10 | **2** | 0 | **9** | **0/0** |
| Haematological | 10 | 14 | 0 | 3 | 6/6 |
| Immunological | 10 | 29 | 0 | 0 | 6/6 |
| Skeletal | 10 | 58 | 0 | 0 | 6/6 |
| Renal | 10 | 46 | 1 | 0 | 6/6 |
| Cardiovascular | **2** | **0** | 0 | 2 | 8/8 |
| 合计 | **92** | **398** | 14 | 14 | — |

（10 系统 + 92 疾病 + 398 方面 = 500，且 `truncated=true`。）

## 2 推断（标注「推断」，并写反证条件）

**I1（推断）aspect 层是疾病任务运行时自己拉的，不是计划产物。**
依据：E01/E02（plan 无 aspect、无 output）、E04（根会话明说 900 agents 在运行时启动）、E06（疾病任务 todos 第一条就是 "Start 9 aspect agents in parallel"）、E07/E10（树里 398 个单一方面子节点）。
若此推断错：plan 或 `CONVENTIONS` 里应能查到 aspect 级任务定义、且树的 aspect 节点应是 3 组聚合节点（≤3 个/疾病）——实际 56 个疾病有 ≥4 个子节点。

**I2（推断）「3 aspect agents/disease」的重构只写进了 note/广播，没有落到任务树。**
依据：E03（note 说 3 个并行 agent）、E13（决定 3 agents/410 tasks）vs E06/E07（树与 todos 都是 9 个单一方面）、E10（9 个方面节点的疾病有 14 个）。
若此推断错：应看到每疾病 ≤3 个 depth2 节点、role 提及 3 个 section、或出现 depth3 层级——三者都没有。

**I3（推断）`truncated=true` 的含义是「这棵树被 500 上限截断」，而不是「恰好 500 个都完成了」。**
依据：E08/E09/E10/E11（心血管缺 8 个疾病、线粒体缺 9 组方面、方面集合总是 9 个方面的前缀）+ E12/E15（根会话说 500 是总创建数上限）。
若此推断错：树里应能看到全部 100 个疾病节点、且 `session_name` 与 `results` 的 100 个 slug 一致——实际 `onlyInTree=[]`、`onlyInResults=8`。

**I4（推断）8 个心血管疾病的质量与其余 92 个不同源：它们没有独立 session，是心血管系统任务串行写的。**
依据：E15（明确宣布 in-task 代写）、E18（树缺 8 个、产物却在）、E09（心血管只有 2 个疾病子节点、0 个方面节点）。
若此推断错：树里应存在这 8 个疾病的 session（哪怕是 pending）——一个都没有。

**I5（推断）最终图谱的对比表与「共享基因」是根会话用脚本重算的，成员章节只贡献章节导语。**
依据：E21（`build_atlas.py` 第 29-31 行逐个疾病读 `facts.json`/`article.md`/`kg.json`，第 36-42 行只把 `chapters/<sys>.md` 的第一段当 `chapter_intro` 渲染，第 146-147 行的 `<table class="cmp">` 由 `facts.json` 现场生成，`cross_system` 在第 50-60 行从 facts 的 gene 列表现算）、E28（10 张 cmp 表、11 个跨系统共享基因都出现在脚本运行输出里）。
若此推断错：对比表应能追溯到某个成员的 chapter 文件；但脚本读 chapter 只取 intro，表格数据来自 `facts.json`，两者路径不同。

**I6（推断）成员之间的协作是靠根会话中继（hub-and-spoke），不是成员直连。**
依据：E26（根会话 `chat_send` 11 次，逐个转达基因链接）、E25（链接最终由成员写进文章）。树的 `builds_on` 全为空（E02/脚本 `buildsOnNodes=0`）。
若此推断错：应能在树的 `builds_on` 里看到成员间依赖，或轨迹里看到成员直发消息——都没有（成员消息本来也不公开，见 §4）。

## 3 四个数字（每个都写取值口径）

| 数字 | 值 | 口径 |
|---|---:|---|
| **计划人数（任务数）** | **110**（设计意图 **1,010**） | 110 = `swarm_plan.tasks.length`，仅 10 系统 + 100 疾病，脚本可直接复算；1,010 = 10+100+900，来自根会话自述（E04/E12），属设计意图、非字段可复算。 |
| **实际成员数（session 数）** | **500** | `/swarm/tree` 返回节点数，`truncated=true`；10 系统 + 92 疾病 + 398 方面。另有 **8 个心血管疾病没有 session**（由系统任务代写），所以「实际承担工作的主体」= 500 个 session + 8 个 in-task 疾病（后者不可作为 session 计数）。 |
| **并发峰值** | **无法计算** | 树节点无 `created_at`/`started_at`/`finished_at` 字段，只有 `session_status=completed`；根会话消息时间只覆盖根自己（17:55:56→18:57:11）。可观察的上界仅两条：根一次性启动 10 个系统任务（E05）；单个疾病最多 9 个方面子节点（E10）。 |
| **工作产出数** | **104 个可下载 / 约 1,313 个内部文件** | 104 = `/results` 的 `total`（100 kg.html + 1 atlas + 3 trace），字段可复算。~1,313 = 100 疾病 × 13 文件（9 sections + article.md + facts.json + kg.json + kg.html）+ 10 章节 + 3 根会话产物；该口径来自 E27 自述与 E21 组装脚本的读取路径，**内部文件不可下载，属推算**。 |

补充可复算聚合：50 个疾病有获批疗法、1,794 个开放试验、11 个跨系统共享基因、4,539 条三元组（E28）。

## 4 断点（哪一步没有证据）

1. **成员级轨迹不存在。** 对任意子 `session_id` 调 `/messages` 都返回根会话那 152 条（已用 500 个 id 验证过），所以「某个成员内部怎么想、怎么分工、失败了几次」全部无证据；树只有名字/角色/todos/状态。
2. **文件作者归属断点。** `results[*].session_id` 全空（E19），`message_id` 全部指回根会话消息；因此「这张 kg.html 是哪个成员写的」**无法从字段证明**，只能靠路径 + 根会话自述推断。
3. **中间产物不可下载。** `sections/*.md`、`article.md`、`facts.json`、`kg.json`、`chapters/*.md`、`genes/*.json` 都不在 `/results` 里（只有 kg.html、最终 atlas、3 个 trace）。它们的真实内容只能通过根会话的 5 次显式读取（E22/E23/E24/E25）和组装脚本读到，**不能独立复核全文**。
4. **没有时间戳 → 并发/时长/关键路径都算不出来。** 树的 todos 也只有 53/500 个节点有（E30），线粒体系统甚至 `0/0`，工作量口径不可全量复算。
5. **`truncated=true` 的确切语义不可判定。** 节点数恰好 500 = 上限，无法区分「刚好 500 条」与「还有更多被裁掉」；`/swarm/tree` 没有 `total` 字段。
6. **跨成员读取只看到「根→成员文件」方向。** 根会话读成员文件有 5 处 + 1 个批量脚本；但「成员 A 读成员 B 的文件」没有任何证据（成员消息不公开），所以成员间协作的落地细节是断点。
7. **8 个心血管疾病的 9 个 section 无独立证据。** 它们没有 session，也没有 section 文件可下载；只能从最终 atlas 里间接看到文章正文（若 atlas 内嵌了 article.md）。

## 5 对 BioAgent 的直接含义（≤5 条）

1. **计划只到「系统→疾病」两层是有意的，aspect 层交给运行时**：这意味着「计划可审计」的深度天然只到第 2 层，想审计到方面级必须让成员把 aspect 启动也写进 plan，否则永远只能看到 110 条。
2. **500 上限会把「并行扇出」变成「串行代写」，但交付物不变**：心血管 8 个疾病、线粒体 9 组方面都是这么补上的；对 BioAgent 的含义是**产物完整性不能当作并行度的证据**。
3. **产物交接靠固定路径约定（CONVENTIONS.md），不靠 plan 的 `output` 字段**：110 条 plan 的 `output` 全为 `null`，真正起作用的是一份 7.6 KB 的路径规约 + 根会话的组装脚本。
4. **跨疾病汇总必须由「上层重算」兜底**：成员的章节只提供散文导语，表格/共享基因/试验计数都是根会话从 `facts.json` 重算的（E21/E28）；BioAgent 若依赖成员自报汇总，会缺表。
5. **根会话是唯一的质量门**：它读成员 kg.json 发现空图谱（CNSF）、发现 IBM 缺交付物后让系统任务补写，说明**中央校验 + 路径约定**是这套 500 节点 swarm 能收口的关键，而不是分布式自组织。

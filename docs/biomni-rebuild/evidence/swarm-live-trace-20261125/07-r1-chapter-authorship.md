# 07 · r1 罕见病图谱：跨疾病汇总到底是谁写的

> 取证时间 2026-11-26 16:2x CST。仍然**匿名只读**：`share_e0967dcbdf52481e8ce09892bf190be8`。
> 新增字节：`data/ws-r1/CONVENTIONS.md` + `data/ws-r1/chapters/*.md`（11 个文件，73.2 KiB），经 `workspace/url` 端点取回。
> 复算：`node tools/fetch-keys.mjs <share> data/ws-r1 --from <list>`；树级数字见 `tools/verify-claims.mjs`。

## 0 一句话结论

跨疾病汇总是**十个二级成员各写自己那一章**，根会话只写了一份合同（`CONVENTIONS.md`）并在跨系统线索上做**四跳中转**。根会话从头到尾没有写过任何一章正文；它写的是规则，成员写的是内容。

## 1 章节署名的三重证据

**（一）合同把这件事写成了二级成员的交付物。** `CONVENTIONS.md` §System-task instructions 第 5 条：

> Write `chapters/<system>.md`: a short intro, a one-line summary per disease, and the comparison table with columns: Disease | Causal gene(s) | Inheritance | Approved therapy (yes/no) | Open trials (n).

**（二）树里十个系统节点都有一条同名 todo，且全部 completed。**

| 系统 | role（截断） | todo 里是否有 `Write chapters/<x>.md` |
|---|---|---|
| Neurological | Run neurological chapter: verify diseases, start 10 disease tasks, write comparison chapter | ✅ completed |
| Neuromuscular | 同上（neuromuscular） | ✅ completed |
| Metabolic / Lysosomal / Mitochondrial / Haematological / Immunological / Skeletal / Renal / Cardiovascular | 同上 | ✅（9/10 显式列出；mitochondrial 只在 role 里写） |

**（三）产物形态与合同逐字对应。** 十章全部是「导语 + 每病一行摘要 + 五列对比表」，列名与第 5 条完全一致。以 `chapters/cardiovascular.md` 为例，表头就是 `Disease | Causal gene(s) | Inheritance | Approved therapy (yes/no) | Open trials (n)`，10 行数据齐。

所以「谁写的」不是推断：合同指定、todo 记账、产物形态三方一致，署名是**二级系统成员**。

## 2 根会话写的是合同，而且这份合同在运行中被改过

`CONVENTIONS.md`（8 856 B）里有两处互相矛盾的面向方面（aspect）指令，说明它是**边跑边改的**，不是一次性写死的：

| 位置 | 原文 | 说明 |
|---|---|---|
| 开篇 | “900 aspect agents (9 per disease, one agent per aspect, started in parallel)” | v1 口径：每病 9 个面向成员 |
| §The 9 aspects 首段 | “**Platform cap note:** a task tree holds at most 500 child tasks, so each disease task starts **3 aspect agents in parallel**, not 9.” | 撞上限后的 v2 口径：每病 3 个组式成员 |
| 首段末 | “**CAP STATUS (final):** … completed tasks do not free slots, and no new starts will succeed. Do NOT attempt any further child-task starts. **Fallback (authorized):** research and write any missing section files yourself” | v3 口径：放弃再起成员，父级自己补写 |

这三段并存于同一份文件，且 v3 的措辞（“final”“authorized”）是典型的运行中追加。**平台把「合同」做成了共享工作区里的一个可写文件，于是合同的修订史就等于运行的事故史**——这是 r1 最有价值的一条机制观察。

## 3 500 上限的代价：三个口径全部落空

计划是 10 系统 × 10 疾病 × 9 面向 = 1 + 10 + 100 + 900。实际树（`data/r1_swarm_tree.json`，`truncated: true`）：

| 层 | 计划 | 实际成员 | 缺口 |
|---|---|---|---|
| 根 | 1 | 1 | — |
| 系统 | 10 | **10** | 0 |
| 疾病 | 100 | **92** | 8 |
| 面向 | 900（v1）/ 300（v2） | **398** | −502 / +98 |

- **8 个疾病从头到尾没有成为成员**，全在心血管：该章自己写着「2 via child tasks: PAH, vEDS; **8 in-task** after the swarm-wide 500-child-task cap」，与树里 CV 只有 2 个子节点完全吻合。那 8 个病的 9 个 section 是系统成员自己写的。
- **面向层的命名证明 v2 从未被遵守**：398 个面向成员的 `task_name` 全是「<病名> <单面向>」（`Gaucher genetics`、`Fabry epidemiology`…），**组式的 `genetics-epidemiology / clinical-diagnosis / therapies-resources` 一个都没有**（0/398）。也就是说合同 v2 明文要求的分组写法，成员一次都没照做，仍然是「一面向一成员」的 v1 行为。
- 分布是双峰的，不是均匀收缩：14 个病拿到满 9 个面向成员，14 个病**一个都没有**。

| 面向成员数 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|---|
| 病数 | 14 | 5 | 10 | 7 | 17 | 5 | 9 | 9 | 2 | 14 |

0 成员的 14 个病里，9 个属线粒体系统（MELAS、LHON、Leigh、Kearns-Sayre、NARP、MNGIE、Alpers、TK2、Barth）+ 2 个心血管（PAH、vEDS，它们自己是成员、但没再起面向）+ DBA、PK 缺乏、CAMT。这些病的 9 个 section 全由父级代写。

**结论：上限不是「少做一点」，而是把执行形态换了。** 同一个计划下出现了三种行为——按 v1 起 9 个成员、按 v2 起 3 个组、干脆 0 个自己写——而且**同一棵树上三种并存**。

## 4 跨系统共享基因：四跳、40 秒、根会话是中转站

运动系统发现了跨系统共享基因，自己没有通道直接告诉神经系统的成员，于是出现了这样一条链（`data/r1_channel_full.json`，原文）：

```
18:21:11.711  Neuromuscular system → Rare Disease Atlas Agent Swarm（根）
              "…Cross-system shared-gene links … please have the skeletal system task relay …
               please have the neurological system task relay to its narcolepsy task."
18:21:22.330  Rare Disease Atlas Agent Swarm（根） → Neurological system
              "Cross-system link to relay to your narcolepsy type 1 disease task, reported by
               the neuromuscular system task …"
18:21:29.013  Neurological system → Narcolepsy type 1
              "CROSS-SYSTEM LINK to add to your article.md Related diseases section（relayed from
               the neurological system task, reported by the neuromuscular system task）…"
18:21:51.540  Narcolepsy type 1 → Neurological system
              "Related diseases section added … Citations verified independently on my side …
               No chat to the neuromuscular task needed"
```

40 秒、四跳、三次人工改写，才把一条 `HLA-DRB1*15:01-DQB1*06:02` 共享从运动系统送到神经系统的疾病成员手上。

频道层面的方向统计（按树结构判定祖先关系，不是按名字猜）：

| 方向 | 条数 |
|---|---|
| 父 → 子（下行） | 1 059 |
| 子 → 父（上行） | 1 321 |
| 兄弟 → 兄弟 | **0** |
| 跨枝（不同系统分支之间） | **0** |
| 合计 | 2 380 |

根会话自身：发出 48 条、收到 136 条。它不产出内容，只**路由**与**裁决**（40 秒那条链的第 2 跳就是它把「谁报告的」原样转述，并指定「找运动系统要引用」）。

`chapters/cardiovascular.md` 里也留了同一机制的旁证：“**Cross-system link (relayed by the main task)** — Vascular Ehlers-Danlos syndrome ↔ Osteogenesis imperfecta (skeletal): shared gene COL1A1”。成员自己知道这条不是它发现的，是根转来的。

## 5 对 BioAgent 的三条验收含义

1. **「共享工作区」必须能承载合同，并且能证明合同被改过。** r1 的 `CONVENTIONS.md` 一文件三口径是事故现场；BioAgent 若把约定写进系统提示词，就永久丢失这段修订史。验收：同一 run 内对同一约定文件保留版本或追加节，回放可见。
2. **上限触顶必须显式记在计划层，而不是让成员在正文里自述。** 「8 in-task after the swarm-wide cap」现在只活在一章 markdown 的第一行。验收：触顶事件应作为 run 事件（含触顶时刻、被放弃的节点名）可从 API 读出。
3. **跨枝通信必须有直达通道或明确记为不可达。** 现状是 0 条兄弟/跨枝消息、全靠根中转、单条 40 秒。验收：要么支持成员跨枝直连，要么前端把「经根中转」画成两跳并标出中转者——不能画成一条边。

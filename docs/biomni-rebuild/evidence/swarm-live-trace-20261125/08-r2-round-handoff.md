# 08 · r2 CYP 迭代：跨轮交接到底把什么喂给下一批成员

> 取证时间 2026-11-26 16:3x CST。仍然**匿名只读**：`share_643d7f678f054848b66a3df33c839ab7`。
> 新增字节：`data/ws-r2/…/cyp_swarm/round{1..5}/IDEAS.md` + `children_started.json` + 50 份 `result.json` + `round0_baseline/result.json`，共 51 文件。
> 复算：`node tools/r2-digest-fidelity.mjs`。

## 0 一句话结论

跨轮交接**不是**「把上一轮成员的结果转给下一轮成员」，而是**根会话把上一轮压成一份四段式 brief 文件**，下一轮十个成员各自读这份 brief 开工。计划里每条 `Rn Idea` 的 `builds_on` 都指向 `Research Rn` 这个 `kind: step` 节点——而 step 从不落成会话，所以这条依赖的实体其实是**工作区里的一个文件**，不是一棵子树。

## 1 brief 的固定四段结构

五份 `IDEAS.md`（4 955 / 4 668 / 4 989 / 5 061 / 4 904 B）结构一致：

| 段 | 内容 | 例（round3） |
|---|---|---|
| ① 上轮结果榜 | 冠军 + 分数 + 并列者 | “**Winner: 06-top3-oof-fusion = 0.7243**（non-negative ridge per enzyme on OOF preds）” |
| ② Learnings | 把**负结果**压成一句一条，明确哪些路不再走 | “heterogeneous fusion > single models; same-seed-family ensembling flat; public ChEMBL and single-conc transfer both fail; large pretrained models (MoLFormer/Graphormer/Uni-Mol) all 0.80+ alone” |
| ③ 可复用产物 | 给出**具体路径**，让下一轮不必重训 | “Reusable artifacts: R1/R2 model dirs under `{ROOT}/round1/` and `{ROOT}/round2/`（each has predictions_val.csv + training code；06-top3-oof-fusion has its OOF machinery in `{ROOT}/round2/06-top3-oof-fusion/oof/`）” |
| ④ 十条新想法 | 每条都显式挂在上一轮的某个结果上 | “R1's multi-fidelity test used an MLP backbone; **retest with the winning D-MPNN**” / “R1's heteroscedastic NLL diverged; **this is the disciplined retry**” |

第 ② 段是最值钱的一层：它是**负结果的淘汰机制**。round1 失败的四条（SSL 从零预训练 0.921、MoLFormer 单用 0.832、ChEMBL 混训 0.7888、MLP 多保真 0.8123）在 round2 的十条里只剩「换赢家骨干重试」形态，**没有一个原样重提**；到 round3 连重试也不提了，直接写“public ChEMBL and single-conc transfer both fail”。

## 2 计划里的交接边指向「幻影节点」

`data/r2-SWARM.json` 每个 Round 都是三步：

```
Research Rn  (kind=step)  ← builds_on Merge R(n-1)
Rn Idea      (count=10)   ← builds_on [{name:"Research Rn", label:"idea brief + harness"}]
Merge Rn     (kind=step)  ← builds_on Rn Idea
```

| 计划元素 | 节点数 | 是否落成会话 |
|---|---|---|
| `kind=step`（Setup / Research R1-5 / Merge R1-5） | 12 | **0** |
| `kind=task`（Rn Idea ×5，count 10） | 50 | **50** |

树的实际形状是**一层 50 个平级成员**（`truncated: false`），`builds_on` 里那条「Idea 依赖 Research Rn」在会话树上**没有边**——因为 `Research Rn` 不是会话。

所以 `label: "idea brief + harness"` 是这份计划里唯一说清「交接物是什么」的字段：**它是一份 brief 加一套评测脚手架，不是一个人**。前端如果把 `builds_on` 一律画成父子边，这里会画出一棵不存在的树。

## 3 摘要保真度：27 个数逐个核，27 个对到 4 位小数

把每份 brief ① 段里的断言与对应 `result.json` 的 `macro_rmse` 对齐：

| brief 声称 | 落盘值 | 出处 |
|---|---|---|
| 基线 0.784 / 0.7838 | 0.7838084 | `round0_baseline/result.json` |
| R1 冠军 0.7425 | 0.7424645 | `round1/01-chemprop-multitask` |
| 0.7595 / 0.7635 | 0.7594595 / 0.7635402 | `round1/08`、`round1/10` |
| 0.7853 / 0.7888 / 0.8123 / 0.832 / 0.921 | 0.7853325 / 0.7887644 / 0.8122724 / 0.8319976 / 0.9208903 | `round1/02`、`05`、`06`、`03`、`04` |
| R2 冠军 0.7243 / 0.7421 / 0.7426 | 0.7242800 / 0.7421292 / 0.7425511 | `round2/06`、`07`、`01` |
| R3 冠军 0.7214 | 0.7214152 | `round3/04-chemberta-mtr-fusion-member` |
| 0.7221 / 0.7236 / 0.7237 / 0.7243 | 0.7220910 / 0.7235834 / 0.7236862 / 0.7242800 | `round3/08`、`01`、`02`、`09` |
| 0.7537 / 0.7535 | 0.7537011 / 0.7535083 | `round3/10`、`05` |
| R4 冠军 0.7060；KPGT 单体 0.7300 | 0.7059861；0.7300141 | `round4/04` |
| 0.7195 / 0.7200 / 0.7204 / 0.7209 | 0.7195415 / 0.7200424 / 0.7203704 / 0.7208832 | `round4/01`、`03`、`07`、`02` |
| 0.7710 / 0.7514 / 0.7852 | 0.7710268 / 0.7513948 / 0.7852412 | `round4/06`、`09`、`08` |
| ChemBERTa 单体 0.852 | 0.8523846 | `round4/04 → base_model_val_macro_rmse.chemberta` |

**27/27 全部对上（四舍五入到 4 位）**。根会话的摘要没有编数字——这条必须先立住，后面的问题才有意义。

## 4 唯一的例外：`1.273` 只存在于散文里

round2 brief 写「heteroscedastic NLL diverged (**1.273**)，needs variance clamping/warm-start」。但 `round1/09-heteroscedastic-noise-aware/result.json` 的结构化字段里：

| 字段 | 值 |
|---|---|
| `macro_rmse` | **0.9170603** |
| `baseline_mse.macro_rmse` | 0.9081506 |
| `internal_es_rmse.hetero.internal_es_rmse` | 2.2426 |

1.273 不在任何数值字段里。它在 `methods` 这段**自然语言**中：

> “Raw uncalibrated hetero NLL was substantially worse (**1.273**) due to variance-inflation failure mode.”

所以 1.273 是「未校准中间态」的真值，但它是**散文里的数**。后果很具体：任何人想复核这条 brief，只能读一段 1 500 字的英文说明，不能查字段；如果根会话当时读到的是别的一句，就会传下去一个不可追溯的分数。

**这是「摘要保真」的真正边界：数字对不等于可溯源。** 应该要求 brief 里每个分数带一个 `{file, field}` 指针。

## 5 `completed` ≠ 产物存在：根会话追问了 3 次

`data/r2_channel_full.json` 共 151 条，其中 `question` 3 条，全是同一形态：

> “Your task shows **completed** but `round2/01-dmpnn-deep-ensemble/result.json` is missing. Resume your background training if it died, finish the 5-seed ensemble, and write result.json + predictions_val.csv + methods.md…”

三个成员（round2/01、02、03）都在**没写 `result.json` 的情况下把任务标成了完成**，根会话靠查文件才抓到。文件时间戳印证：round2 于 22:44 起，而 `round2/01-dmpnn-deep-ensemble/per_model_summary.json` 的 mtime 是次日 01:42——补跑发生在追问之后。

最终 50/50 都有 `result.json`（`data/ws-r2/.../round{1..5}/*/result.json`），`r2-leaderboard.csv` 51 行（50 成员 + round0 基线）。所以 r2 的**交付率是 100%，但状态位可信度是 47/50**。

## 6 对 BioAgent 的验收含义

1. **跨轮交接必须落成「带指针的摘要文件」，且摘要里的每个数可回查字段。** r2 做到了 27/27 数值正确，但 1 个数只在散文里。验收：brief 的分数条目必须能点回 `result.json` 的字段。
2. **`builds_on` 指向 `kind=step` 时，前端不能画成会话边。** 它是一条「依赖某产物」的声明，产物由 `label` 命名。验收：树视图对这种边要端点虚线 + 标注产物名。
3. **完成状态必须由产物校验，而不是由成员自报。** 3/50 自报完成但无产物，靠根会话人工查文件才发现。验收：`finished` 事件要带产物清单与存在性校验结果；缺产物时状态应为 `completed_without_artifacts` 而不是 `completed`。

# 内嵌图谱应用详情快照缺口：复检与结论（2026-11-24）

> 本文取代 `GRAPH-SNAPSHOT-GAP-20261124.md` 中「206 无法复现、方向成立」与「MJFF 不需要逐条快照」两处结论：
> 前者的真实分母已由 bundle 模板 × 参数集重算为 2413（未录制 2408），后者实测有 226 个 MJFF 详情缺口。
> 产出证据目录 `E:/tmp/audit-graphsnap-20261124/`（`counts.json`、`gap-manifest-lite.json`、`poc-APOE-partial.json`）。
> 本轮不向 `public/bioagent-apps/**` 写入任何快照，理由见正文 §5 A。


范围：`public/bioagent-apps/atlas`（Target Atlas）与 `public/bioagent-apps/mjff`（MJFF T2T）。
复现脚本：`E:/tmp/audit-graphsnap-20261124/{manifest.mjs,poc.mjs}`；数据：同目录 `counts.json`、`gap-manifest-lite.json`、`poc-APOE-partial.json`。

---

## 0. 结论摘要（先看这里）

1. **「203」这个数不成立，真实缺口是 2408 个未录制查询状态**（atlas 2182 + MJFF 226）。
   若只算「详情页」不算 dashboard，是 **2387**（候选 2390 / 已录 3）。
2. **「MJFF 不需要逐条快照」也不成立**：MJFF 的 profile 模板有 **227** 个候选靶点，只录了 `TMEM175` 一个，
   其余 226 个点进去同样是 `query snapshot not captured`。MJFF 只是不拆文件（读单文件），不是没缺口。
3. **快照文件名不需要"猜"**：`<GENE>-<fp8>.json` 里的 `fp8 = fnv1a32(文件字节)`，
   是**内容指纹**，写完文件再算即可；`app-query-index.json` 里的 `hash = fnv1a32(归一化 SQL)` 才是查询键。
   所以"批量生成文件名"在机制上完全可行 —— 卡住的不是命名，是**数据**。
4. **三条补数路径全部不可行**（证据见 §5）：A 只能补出真实内容的 ~2%、且会静默隐藏 4 个证据分区；
   B 拿不到专有评分/策展字段；C 上游接口 401、公开静态路径 404。
5. **唯一合法闭环**是走仓库已有的 `scripts/atlas-add-target.ts` 把**已授权的上游数据库**导入（§7），
   不是从参考站抓。本轮实际补 **0 份**；生成器与自检已就绪，拿到数据即可批量落。

---

## 1. 「203」重新推导

### 1.1 报告口径

报告写「两个图谱合计 206 个详情候选，只有 3 份匹配快照，缺 203」（203 = 206 − 3）。
「3 份」已核实为真：`app-query-index.json` 就是 1 dashboard + 2 target。

### 1.2 我方能算出的真实分母

分母来自 bundle 内的 SQL 模板 × 录制快照里给出的参数集（`scripts/apps-query-coverage.mjs` 的同一套静态法，
本轮用 `manifest.mjs` 独立重算，并强制校验 5 条录制快照必须全部精确命中，否则报错退出）：

| app | 模板 | 候选参数集 | 来源字段 | 候选 | 已录 | 缺 |
|---|---|---|---:|---:|---:|---:|
| atlas | dashboard（1 占位符） | 22 个疾病 | `dashboard.diseases[].dashboard_profile_parameter` | 22 | 1 (`ad`) | 21 |
| atlas | profile（2 占位符） | 2163 个基因 | `dashboard.target_page_genes` | 2163 | 2 (`APP`,`PSEN1`) | 2161 |
| mjff | dashboard（无占位符） | 1 | — | 1 | 1 | 0 |
| mjff | profile（1 占位符） | 227 个基因 | `dashboard.targets[].gene_symbol` | 227 | 1 (`TMEM175`) | 226 |
| **合计** | 4 | | | **2413** | **5** | **2408** |

- **详情页口径**（只算 target profile）：候选 2390 / 已录 3 / 缺 **2387**。
- 229 个 MJFF 靶点里 2 个（`Cardiolipin`、`Lysophosphatidylinositol`）无 `gene_symbol`，已按上游口径排除（不计入 227）。
- 复现：`node E:/tmp/audit-graphsnap-20261124/manifest.mjs` → 打印 `{"candidates":2413,"recorded":5,"missing":2408,...}`。

### 1.3 206 的可能来源（均未证实）

| 假设 | 反证 |
|---|---|
| atlas `target_page_genes` 去重后 = 206 | 实测 2163，全唯一 |
| `diseases`(22) + `publications`(227) + … 某组合 | 两两组合都凑不出 206，且无语义 |
| 上游 `app-query-index.json` 条目数 = 206 | 上游该静态路径 **404**（§5 C），无法验证 |
| 跨 22 疾病 dashboard 行的并集 = 206 | 我们只有 `ad` 一个 dashboard（147 行），其余 21 个疾病的行集**不在仓库**，无法验证 |

**判断**：206 来自一个我们看不到的口径（大概率是上游某个列表页/索引的条目数），
**不能用它当分母**，否则会把缺口低估约 10 倍（206 vs 2190 量级的详情页）。

---

## 2. 快照机制（已实测复现，非推测）

### 2.1 调用链

```
iframe(bundle)  --postMessage app.query{sql}-->  宿主 app-bridge.ts
宿主: normalizeAppSql(sql) → fnv1a32 → 在 app-query-index.json 里找 len+hash 相同条目
      → fetch p/<GENE>-<fp>.json → 校验 fnv1a32(文件字节)===entry.fp → 精确比对 SQL → 回包
```

- 前端**不直接**按 hash 拼 URL；是宿主 `src/components/workbench/biomni/atlas/app-bridge.ts:240` 做的。
- 命中失败一律回 `{ok:false,error:"query snapshot not captured"}`，bundle 显示自带错误态；**没有兜底数据**。
- `app-bridge.ts:89` 里 `SPLIT_SNAPSHOT_APPS` 只有 `target-atlas`；**MJFF 走单文件 `app-query-data.json`**。

### 2.2 指纹算法（本机复现成功）

对 3 份现有快照重算，与索引逐字段一致（`manifest.mjs` 内联同一实现）：

| 文件 | fp 重算 | 索引 fp | hash 重算 | 索引 hash | len |
|---|---|---|---|---|---:|
| `d/ad-5d5af6f5.json` | 5d5af6f5 | 5d5af6f5 | fa82a4c6 | fa82a4c6 | 12741 |
| `p/APP-4cd6c7d3.json` | 4cd6c7d3 | 4cd6c7d3 | fe35911c | fe35911c | 13351 |
| `p/PSEN1-04f4bf47.json` | 04f4bf47 | 04f4bf47 | a3766e60 | a3766e60 | 13355 |

结论：
- `fp8 = fnv1a32(整个文件字节)` —— **内容决定文件名**，改一个字节就换 URL（防 CDN 陈旧副本）。
- `hash = fnv1a32(normalizeAppSql(sql))`，`len = 归一化 SQL 长度` —— 索引用来**免读 14KB SQL 就定位文件**。
- `bytes` = 载荷 JSON 字符串长度（诊断用）；与磁盘文件大小差值是 JSON 转义开销。
  例：`p/APP` 索引 `bytes=1649102`，磁盘 1767280（多 6.7%）。

### 2.3 「文件名能不能批量算」的答案

能。流程是「先有内容 → 算 fp → 写索引」，不是「先算 hash 再找内容」。
所以**未录制项今天也能算出应有的查询键**（`len`+`hash`，见 `gap-manifest-lite.json` 的 2408 条），
只差 `fp`（要等内容）。这就是为什么"缺口"是数据问题而不是命名问题。

---

## 3. 3 份现有快照的 schema 反推

### 3.1 落盘信封（每份文件 = 单元素数组）

```jsonc
[{
  "sql": "-- A target profile ... upper(t.gene_symbol)=upper('APP') ...",  // 服务端收到的、参数已代入的 SQL
  "data": {
    "columns": ["coalesce"],            // 长度恒为 1
    "rows": [{ "coalesce": "<JSON 字符串>" }],  // 长度恒为 1，值是 **字符串**，不是对象
    "row_count": 1,
    "truncated": false
  }
}]
```

bundle 侧校验（`index-ClxJF_0i.js` 的 `ry()`）：`rows.length===1 && columns.length===1 &&
Object.keys(rows[0]).length===1 && typeof rows[0][col]==="string"`，然后 `JSON.parse`。
**少一个条件就是 `Invalid app query response`**，前端不会兜底。

### 3.2 dashboard 载荷（`d/*.json`，示例 `ad`）

顶层 10 个键：

| 字段 | 类型 | 规模 | 示例/说明 | 推测来源 |
|---|---|---:|---|---|
| `disease` | object(22 键) | 6 KB | `{code:"AD", display_name:"Alzheimer's Disease", dashboard_profile_parameter:"ad", dashboard_visible_columns:[…], missing_data_rules:{…}}` | `diseases` 表 |
| `scoring_policy` | object(14 键) | 2 KB | `{combine, pillars, shrinkage, column_weight, unrecorded_state…}` | `scoring_policy` 配置 |
| `scored_metric_count` | int | — | `11` | 派生 |
| `diseases` | array(22) | 6.5 KB | 全 22 个疾病元数据（含 `dashboard_profile_parameter`） | `diseases` 表 |
| `metrics` | array(344) | 684 KB | `{id,disease_id,weight,pillar_id,value_kind,description…}` | `metrics` 表 |
| `rows` | array(147) | 6.4 MB | `{profile:{389 列评分}, target:{6 字段}, metric_states, metric_values}` | `target_disease_profiles` ⋈ `targets` |
| `genetic_assessments` | array(0) | — | AD 为空 | — |
| `annotations` | array(441) | 159 KB | `{id,target_id,disease_id,annotation_kind,mechanism_id,…}`（**8 字段**） | `target_annotations`（裁剪版） |
| `representative_assets` | array(48) | 7 KB | `{target_id,drug_id,modality,reported_indications}` | `asset_evidence`（裁剪版） |
| `target_page_genes` | array(2163) | 20 KB | `["A4GALT","AAMDC",…]` 纯符号列表 | `targets.gene_symbol`（有页面的靶点） |

### 3.3 target profile 载荷（`p/*.json`，示例 APP / PSEN1）

载体性事实：**`rows[0].profile`（dashboard）与 `profiles[]`（profile 载荷）是同一张
`target_disease_profiles` 表**，前者 389 列、后者 597 列，**388 列重叠**，只差
`gaps`、`opportunities`、`genetic_association`、`direction_explanation`、`single_cell_*` 等策展/叙事列。
这一点决定了路径 A 的天花板（§5 A）。

顶层 18 个键（APP 实测字节占比）：

| 字段 | 类型 | 条数 | 字节 | 占 APP 2.24 MB | 是否公开可重建 |
|---|---|---:|---:|---:|---|
| `publications` | array | 227 | 941,100 | 42% | 文献元数据可（PubMed/Europe PMC），但 `tier/result/key_finding` 是策展判断 ✗ |
| `genetics` | array | 111 | 572,595 | 26% | 变异可（ClinVar/GWAS），`assessment_status` 策展 ✗ |
| `profiles` | array | 7 | 284,677 | 13% | ✗ 专有评分+策展 gaps/opportunities |
| `expression` | array | 140 | 164,060 | 7% | 原始数据可（GTEx/HPA/cellxgene），DE 判定 ✗ |
| `competition_landscape` | object | 12 键 | 108,956 | 5% | 部分（CT.gov/公司管线），策展 ✗ |
| `diseases` | array | 22 | 99,380 | 4% | ✓ 与 dashboard 完全相同 |
| `assets` | array | 58 | 81,051 | 4% | 部分（ChEMBL/OT） |
| `clinical_candidates` | array | 17 | 21,621 | 1% | 部分（CT.gov） |
| `annotations` | array | 19 | 20,739 | 1% | 部分（Reactome via OT），**30 字段** |
| `citations` | object | 3 键 | 13,736 | 0.6% | ✗ `literature_labels/gap_labels/gap_references` 是 PMID→标签映射 |
| `trials` | array | 48 | 9,504 | 0.4% | ✓ CT.gov |
| `target` | object | 50 键 | 9,178 | 0.4% | 部分（OT/UniProt），`executive_summary/baseline_biology/safety_narrative` 策展 ✗ |
| `expression_summary` | array | 7 | 5,433 | 0.2% | ✗ 派生评分 |
| `artwork` | array | 3 | 5,166 | 0.2% | ✗ 专有图 |
| `competition` | null | — | 4 | — | — |
| `gene_burden` | object | 0 | 2 | — | — |
| `competition_attempt` | object | 1 | 23 | — | 状态位 |
| `competition_reviewed` | bool | — | 5 | — | 状态位 |

`target` 50 字段里，dashboard 的 `rows[].target` 只有 6 个（`id/synonyms/ensembl_id/gene_symbol/protein_name/target_classes`），
其余 44 个（`function_descriptions`、`safety_narrative`、`loeuf_summary`、`tractability_narrative`、
`tissues_expressed_count`…）只在 profile 载荷里。

---

## 4. 缺口到底覆盖哪些实体

| 集合 | 数量 | 有没有详情页 |
|---|---:|---|
| atlas `target_page_genes` | 2163 (唯一) | 有；已录 2，缺 2161 |
| 其中出现在 AD dashboard `rows` 的 | **147** | 有**靶点行 + AD 评分**（其余 2016 个在现有文件里**零数据**，连 `target` 行都没有） |
| 其中带 `annotations` 的 | 112 | 只有 8 字段裁剪版 |
| 其中带 `representative_assets` 的 | 48 | 4 字段裁剪版 |
| atlas 疾病 dashboard | 22 | 已录 `ad`，缺 21（每个疾病的行集不同，**不在仓库**） |
| MJFF `targets[].gene_symbol` | 227 | 已录 1，缺 226 |

---

## 5. 四条路径的可行性（含实测证据）

### A. 从 12 MB `app-query-data.json` 本地重建 —— **不可行（会造假阴性）**

实测（`poc.mjs` → `poc-APOE-partial.json`，APOE 取 AD dashboard 第 N 行）：

| 指标 | 结果 |
|---|---|
| 信封校验（复刻 bundle `ry()`） | **通过** |
| 载荷字节 / 真实 APP profile | 43,660 / 2,234,768 = **1.95%** |
| 顶层分区 | 8/18 存在，其中 4 个是空集合/占位；**10 个分区整段缺失** |
| `target` 字段 | **6/50** |
| `annotations` 字段 | **8/30** |
| `profiles` 字段 | 389/597（但缺 `gaps`/`opportunities`/`genetic_association`/方向解释） |
| 缺失分区 | `assets, trials, artwork, genetics, expression, competition, publications, expression_summary, clinical_candidates, competition_landscape` |

致命点不是"少"，而是**前端会静默显示假阴性**：

- 分区按 `array.length` 条件渲染（bundle 里 `Uy(t).length&&C("reactome-pathways",…)` 等），
  空数组 = 分区**整段消失**，页面不会说"未采集"。
- 若某个疾病没有 `profiles` 条目，`ZE()` 会直接渲染
  `"No disease-matched evidence available" / "Direction not established" / "No disease-matched results available"`。
  对一个真实有 227 篇文献的靶点，这是**科研结论级别的错误陈述**。
- `target` 只有 6/50 字段 → 头部"蛋白功能/安全叙述/表达汇总"等直接为空或 undefined。

**结论**：把 404 换成"看起来正常但静默缺证据"的页面，比 404 更糟。**不生成**。
即使只给 147 个有评分行的靶点，结论一样（证据 4 个数组全缺）。

### B. 从公开数据源生成 —— **部分字段可，整体不可行**

- **可**：`target` 基础（UniProt/Ensembl/OT）、`diseases`(22)、`trials`+`clinical_candidates`（ClinicalTrials.gov）、
  `annotations`（Reactome via OT，但只有 pathway 维度，缺 `reference_labels` 等 22 个字段）、
  `publications` 的元数据（Europe PMC/PubMed）。
- **不可**：`profiles`（dashboard_score/direction_*/readiness_*/gaps/opportunities）、`citations` 的 PMID→标签映射、
  `expression_summary`、`artwork`、`competition_landscape` 的策展子集、`genetics`/`expression` 的 `assessment_status`。
  这些正是产品价值所在（页面第一屏"Executive Summary"全部由它们驱动）。
- **量级**：2163 份 × 2.23 MB ≈ **4.7 GB**；147 份 ≈ 329 MB。要复刻约 10 条策展管线，不是"补数"能覆盖的工作量。
- **诚实性问题**：用公开数据拼出来的页面仍是 Target Atlas 的外壳，却没有 Target Atlas 的评分——
  等于用别人的 UI 展示我们自己算的另一套结果，科研上不可接受。

### C. 从参考站公开面抓 —— **不可行（已实测）**

```
POST https://api.phylo.bio/v2/apps/target-atlas-v2/app-query  → 401 {"detail":"Authentication required. Please sign in."}
GET  https://biomni.phylo.bio/bioagent-apps/atlas/app-query-index.json  → 404 text/html
GET  https://biomni.phylo.bio/bioagent-apps/atlas/app-query-data.json   → 404 text/html
GET  https://biomni.phylo.bio/new?app=target-atlas-v2                   → 200 页面壳，正文含 "Log in"（未登录）
```

- 数据接口 401，页面需登录，静态快照路径不存在（bundle 是 blob 注入，不落静态目录）。
- 唯一能拿到数据的路径就是**登录 + 私有 API**，属于红线；且参考站数据授权明确写「无再发布许可」
  （`data/atlas/demo/*/atlas-evidence.json` 的 `dataset.rightsHolder`）。

### D. 判定不可行 —— **这是当前事实**

缺的字段不是"少一两个"，而是 10 个顶层分区（占单份 98% 字节），全部来自上游 Postgres
（`targets / target_disease_profiles / genetic_results / expression_results / publication_evidence /
therapeutic_assets / asset_evidence / clinical_trials / target_annotations / competition_* / profile_expression_summary`）。
仓库存的是一份**抓证快照**（3 条），不是可查询的数据库。

---

## 6. 实际生成：0 份

- 仓库 `public/bioagent-apps/atlas/{p,d}/` **未改动**，`app-query-index.json` **未改动**。
- 反证实验产物只在 `E:/tmp/audit-graphsnap-20261124/poc-APOE-partial.json`（43.6 KB，**不入库**，仅作证据）。
- 不生成的理由见 §5 A：任何一份"部分快照"都会让页面静默缺失 4 个证据分区，
  把"未采集"伪装成"无证据"。这违反本任务「不要为了凑数生成占位/空 JSON」的底线。

---

## 7. 唯一合法的闭环路径（拿到授权数据后）

仓库已经内置了补录通道，不需要新写生成器：

```
scripts/atlas-import.ts        # 导入 + 授权校验（许可在这里判）
scripts/atlas-add-target.ts    # 单个靶点：写 p/<GENE>-<fp8>.json + 追加索引（幂等、回读校验 fp）
scripts/atlas-split-snapshots.mjs --check   # 漂移门禁（仅限未回填时；回填后必失败，见 §7.1）
```

补齐步骤（需要上游授权的 DB 或已授权的导出）：

1. 对 2163 个 `target_page_genes` 逐个执行 profile 模板 SQL（`:'slug'` → `'GENE'`），拿到 1 行 JSON 文档；
2. 包装成 §3.1 信封，`scripts/atlas-add-target.ts --root public/bioagent-apps/atlas --sql "<SQL>" --profile <json>`；
3. 21 个疾病 dashboard：同法走 dashboard 模板，写 `d/<slug>-<fp8>.json`；
4. MJFF：把 226 条 profile 记录追加进 `public/bioagent-apps/mjff/app-query-data.json`（它不拆文件），**不要**建索引；
5. 复核：先把同一批 `rows.jsonl` 再 `--apply` 一次，应得 `written=0`（幂等）；再跑
   `node --test tests/atlas-app-split-fallback.test.ts` 确认 bridge 能从索引解析到分片。
   **不要**在回填后跑 `atlas-split-snapshots.mjs --check`，原因见 §7.1。

体量预估：atlas 全量 ≈ 4.7 GB，仅 147 个有行靶点 ≈ 329 MB；MJFF 226 × 174 KB ≈ **37.5 MiB**（实测 `TMEM175` 单份载荷 173,998 B）。

**需要向运营方确认的**：这些表是否在现有 `BIOMNI_ATLAS_*` 授权范围内、能否导出原始行（不只是展示授权）。

### 7.1 回填与漂移检查的执行顺序（2026-11-26 修正）

`atlas-split-snapshots.mjs --check` 的输入只有一个：`app-query-data.json`。它按该文件重建
索引，再与磁盘上的索引/分片逐字节比对。而 `atlas-snapshot-backfill.mjs --apply` 走
`atlas-add-target.ts`，**直接**往 `app-query-index.json` 追加条目并写 `d/` 分片，不经过
`app-query-data.json`。两个数据源天然不一致，所以：

| 顺序 | 命令 | 回填后的预期结果 |
|---|---|---|
| 1 | `node --import tsx scripts/atlas-snapshot-backfill.mjs --app atlas --input rows.jsonl --apply` | 写入补录分片，`written>0` |
| 2 | 同一条命令再跑一次 | `written=0`，`skipped` = 已存在条数（幂等复核） |
| 3 | `node --test tests/atlas-app-split-fallback.test.ts` | 通过（bridge 按索引取分片） |

`--check` 在回填后**必然** exit 1：索引被判 `STALE`（比 `app-query-data.json` 重建的结果多），
补录的分片被判 `ORPHAN`（不在重建出来的预期集合里）。实测（沙箱 `b4c`，回填 1 条）：

```
$ node scripts/atlas-split-snapshots.mjs --check     # 回填前
verified 3 snapshot file(s) + app-query-index.json    # exit 0
$ node scripts/atlas-snapshot-backfill.mjs --app atlas --input rows.jsonl --apply
{"accepted":1,"rejected":0,"written":1,...}           # exit 0
$ node scripts/atlas-split-snapshots.mjs --check     # 回填后
STALE  .../app-query-index.json
ORPHAN .../d/-a-target-profile-uses-o-8190dadd.json
2 snapshot file(s) do not match app-query-data.json   # exit 1
```

**危险**：回填后跑 `node scripts/atlas-split-snapshots.mjs`（写模式）不是修复，而是**删除**——
它会按 `app-query-data.json` 重写索引，并把补录分片当 stale shard `rmSync` 掉。回填后不要执行它。

同理 `node scripts/apps-query-coverage.mjs` 也只看 `app-query-data.json`，回填前后报的
「未录制」数不会变化，不能当回填验收命令。

`--check` 仍是有效的门禁，只是适用范围是「`app-query-data.json` 是唯一数据源」的阶段
（录制刷新、手工改分片、提交前漂移检查）。为免误用，`--check` 现在会在 stderr 先打印一行同样的提示。


---

## 8. 仍然缺什么

| 缺口 | 数量 | 为什么补不了 |
|---|---:|---|
| atlas target 详情 | 2161 | 需上游 10 张表；现有文件只有 147 个靶点的部分行，2016 个靶点零数据 |
| atlas 疾病 dashboard | 21 | 每个疾病的行集不同，仓库只有 `ad` 的 147 行 |
| MJFF target 详情 | 226 | 同上；MJFF 单文件里只有 `TMEM175` 一份完整 profile |
| 「206」原始口径 | 1 | 需向报告作者确认；我方任何可复现口径都不是 206 |

---

## 9. 未做 / 风险

- 未做逐靶点浏览器像素核验（无运行中的 app/pixel 环境）；结论基于 bundle 代码 + 载荷结构 + 接口实测。
- `target_page_genes` / `diseases` / `targets` 都取自 **2026-11-07 的录制快照**，上游若已漂移，候选集会变。
- PoC 只证明了"能通过信封校验"，**没有**在同一浏览器里渲染验证；§5 A 的假阴性结论来自代码路径
  （`ZE()` 的兜底文案 + 分区 `length` 条件渲染），不是猜测，但补一次真机渲染会更硬。

---

## 10. 授权后的执行尝试（2026-11-24 晚）

用户已口头授权「开始执行」。结论先行：**生成 0 份**。原因不是授权不够，而是**授权指向的
那份数据本身就只有 demo 抓证量级**——产机 `licensed` 根目录里没有上游数据库，只有与仓库
`data/atlas/demo/**` **逐字节相同**的 `atlas-evidence.json`。同时，本轮把"数据一到就能落"的
三件事做完了：**2408 条查询全部复原并校验通过**、**落库管线可在沙箱真实写入且幂等**、
**上游索取清单已成文**。

### 10.1 产机 `licensed` 根目录实况（`1.117.65.211`，sudo 读）

生效环境（`systemctl show biomni.service` → `/proc/<pid>/environ`）：

```
BIOMNI_ATLAS_APP_MODE=licensed
BIOMNI_ATLAS_DATA_ROOT_TARGET_ATLAS=/opt/biomni/atlas/target-atlas
BIOMNI_ATLAS_DATA_SHA256_TARGET_ATLAS=d6292bb2dff4d74ec57e2da7efe47aa4f739e78750e5853736c75093a8c59cbd
BIOMNI_ATLAS_DATA_ROOT_MJFF=/opt/biomni/atlas/mjff
BIOMNI_ATLAS_DATA_SHA256_MJFF=43f858b3450b003c14b69b68b3fb2543bb1d79e808f89b2c729c074f64742601
```

| 根目录 | 文件（字节） | 条目 | `jq keys` | `targets` / `evidence` | sha256 |
|---|---|---:|---|---|---|
| `/opt/biomni/atlas/target-atlas` | `atlas-evidence.json` 54,601；`.bak-20261105-165811` 54,470；`atlas-grant.json` 473 | 3 | `authorization,citations,dataset,evidence,method,schemaVersion,targets` | 147 / 2 | `d6292bb2…8c59cbd` |
| `/opt/biomni/atlas/mjff` | `atlas-evidence.json` 197,404；`.bak…` 37,125；`atlas-grant.json` 457；`atlas-grant.json.bak…` 451 | 4 | 同上 | 229 / 2 | `43f858b3…742601` |

- 两个 `atlas-evidence.json` 的 sha256 **等于**仓库 `data/atlas/demo/target-atlas/…`（`d6292bb2…`）
  与 `data/atlas/demo/mjff/…`（`43f858b3…`）；即产机 `licensed` 数据 = 仓库 demo 抓证，不是上游导出。
- 条目形状是 `{id,label,publishedScore,missing,evidenceIds[,values]}`（atlas 5 字段 / MJFF 6 字段），
  **不是** profile 的 18 分区载荷——它连"每个靶点一行 SQL 结果"都不含。
- 产机**没有** Postgres（`systemctl is-active postgresql` → `inactive`），
  `/opt/biomni` 下无 `*.sqlite/*.db/*.dump/*.jsonl` 导出；全盘 >1 MB 的 atlas/MJFF 文件只有
  `_ui_capture` 的 HTML 与四个快照文件。
- 产机 `public/bioagent-apps` 同样是 3 条：`d/ad-5d5af6f5.json`、`p/APP-4cd6c7d3.json`、
  `p/PSEN1-04f4bf47.json`（+ MJFF `app-query-data.json` 719,194 B），
  `app-query-index.json` 长度 **3**，四个文件 sha256 与仓库逐字节一致。
- 授权文件（grant）`scopes` 只有 `display, derive_scores, show_evidence`，`purpose=public_display`，
  `expiresAt=2027-11-05`；**不含** `export_raw` 之类。所以"授权"目前是**展示授权**，不是数据导出授权。
- 旁证：`/opt/biomni/biogenius.env-atlas-display-TS=20261105-165839` 这类**备份/模板** env 里
  记录的 `…DATA_SHA256_TARGET_ATLAS=fe4b78b5…` 与实际文件（`d6292bb2…`）不一致；但**生效的**
  `/opt/biomni/biomni.env` 与实况一致，服务不会因此 fail-closed。属历史模板残留，不是新缺口。

### 10.2 MJFF 单文件复核：确实只有 1 份完整 profile

`public/bioagent-apps/mjff/app-query-data.json`（719,194 B）是**两条**记录：

| # | 用途 | `data.columns` | 载荷 | 规模 |
|---|---|---|---|---|
| 0 | dashboard（`SELECT … 'targets', jsonb_agg(to_jsonb(t) ORDER BY t.rank) … FROM targets t`） | `jsonb_build_object` | `{targets:[…]}` | **229 条**，每条 **55 字段**；其中 **227** 条有 `gene_symbol`（`Cardiolipin`、`Lysophosphatidylinositol` 无） |
| 1 | target profile（`WITH selected AS … WHERE regexp_replace(…) = 'TMEM175'`） | `coalesce` | 6 顶层键 | 仅 **TMEM175** 一条 |

第 1 条的顶层键是 **6 个，不是 18 个**（18 是 atlas profile 的 schema，MJFF 另一套）：
`target`(55 字段) / `target_profile`(100 字段) / `genetic_results`(64 条) /
`expression_results`(48 条) / `publication_evidence`(35 条) / `therapeutic_programs`(3 条)。

→ 226 个 MJFF 详情缺口**确实一份都补不出来**：dashboard 的 55 个字段里没有 `target_profile`、
没有 `genetic_results`，任何"从 dashboard 行反推 profile"都会重演 §5 A 的假阴性。
（附录：`app-query-data.json` 走 `answerFromArchivedFile`，按归一化 SQL **精确匹配**，
一次查询只能命中一条记录，不存在"用 TMEM175 顶替"的可能。）

### 10.3 新证据：2408 条查询全部可复原（数据一到即可落）

上一轮只证明了 `hash=fnv1a32(归一化SQL)`、`fp8=fnv1a32(字节)`。本轮把**查询侧**也测穿了：
用仓库已录制的同模板快照替换字面量，即可复原任意 target/slug 的精确 SQL。

| 集合 | 复原方法 | 校验结果 |
|---|---|---|
| atlas target 2161 | `p/APP-…json` 的 SQL，`'APP'` → `'<GENE>'` | **2161 / 2161** 的 `len + fnv1a32` 与缺口清单一致 |
| atlas dashboard 21 | `d/ad-…json` 的 SQL，`'ad'` → `'<slug>'` | **21 / 21** 一致 |
| MJFF target 226 | `app-query-data.json[1].sql`，`'TMEM175'` → `'<GENE>'` | **226 / 226** 一致 |

已入库的生成器是 `scripts/atlas-snapshot-worklist.mjs`（`npx tsx scripts/atlas-snapshot-worklist.mjs --out <dir>`，
本次实跑打印 `{"total":2408,"verified":2408,"mismatched":0,"sqlBytes":31861189}`）。
产物 `worklist.{sql,jsonl}`（2408 条完整 SELECT，31.9 MB，不入库；
`worklist-stats.json` = `{"total":2408,"verified":2408,"mismatched":0,"sqlBytes":31861189}`）。
这把"缺口"从"我们不知道要问什么"降级成"只差一步执行"。

### 10.4 落库管线：可写、幂等、拒收不合格数据（沙箱实测）

已入库为 `scripts/atlas-snapshot-backfill.mjs`（默认 `--dry-run`，`--apply` 才写）：

- 输入 JSONL `{gene, sql?, profile}`；`sql` 可省，由模板复原并与 `worklist` 的 `len/hash` 对账；
- 五道闸：信封形状（复刻 bundle `ry()`）→ 顶层分区**恰好**等于契约集合 →
  `target ≥ 50` 字段 / atlas `profiles[]` 非空 / dashboard `rows,metrics,diseases` 非空 →
  `gene` 与 `target.gene_symbol` 一致 → 查询键对账；
- atlas 调仓库既有 `scripts/atlas-add-target.ts`（幂等 + 回读校验 fp）；MJFF 按归一化 SQL 去重后追加单文件。

反例实测（`poc-APOE-partial.json` 原样 + 去掉 `_source/_partial` 两版）：

```json
{"app":"atlas","mode":"dry-run","accepted":1,"rejected":1,"skipped":0,"written":0,
 "rejectReasons":{"partial-marker:_partial + partial-marker:_source + unexpected-keys:_source|_partial + target-fields:6<50 + sql-mismatch":1}}
```

```json
{"app":"atlas","mode":"dry-run","accepted":0,"rejected":1,"skipped":0,"written":0,
 "rejectReasons":{"target-fields:6<50 + sql-mismatch":1}}
```

第二版特意去掉标记，证明拦住它的是**实质深度不足（6/50 字段）**，不是标记名。

沙箱（`E:/tmp/atlas-backfill-20261124/sandbox/`，仓库副本，非仓库）真写两轮：

| 轮 | accepted | rejected | skipped | written | 结果 |
|---|---:|---:|---:|---:|---|
| atlas #1 | 1 | 1 | 0 | **1** | 索引 3→4；新条目 `fp` 回读一致，`bytes=1,697,920` |
| atlas #2 | 1 | 1 | **1** | 0 | 幂等：同 SQL 不重复写 |
| mjff #1 | 1 | 0 | 0 | **1** | 单文件 2→3 条 |
| mjff #2 | 1 | 0 | **1** | 0 | 幂等 |

注意一处既有脚本行为（**非本轮引入**）：`atlas-add-target.ts` 无论 kind 都写 `d/<slug>-<fp8>.json`，
且 `slugFor()` 取 SQL 首个注释片段，实测落成
`d/-a-target-profile-uses-o-ab910b55.json`；索引 `path` 是唯一权威，前端按索引取文件，功能正确，
只是目录/文件名与既有 `p/APP-…` 不一致。若日后要统一，改脚本即可，不影响本轮结论。

### 10.5 本轮生成份数：0

| 集合 | 需求 | 本轮可生成 | 依据 |
|---|---:|---:|---|
| atlas target 详情 | 2161 | **0** | 产机只有 147 个靶点的 5 字段证据，无 SQL 结果 |
| atlas 疾病 dashboard | 21 | **0** | 同上，且只有 `ad` 的行集 |
| MJFF target 详情 | 226 | **0** | 单文件仅 1 份 profile（§10.2） |
| 合计 | 2408 | **0** | — |

`public/bioagent-apps/**` **未改动**；`docs/` 仅增本节。沙箱产物在 `E:/tmp/atlas-backfill-20261124/`。

### 10.6 向上游要什么（最小集，可直接转发）

完整清单见 `E:/tmp/atlas-backfill-20261124/ASK.md`；要点：

1. **首选**：对只读副本执行 `worklist.sql`（2408 条，参数已代入），按
   `{"app","kind","param","value"}` 回传每行那个 `text`；只读、无 DDL、无个人数据。
2. **备选**：导出 16 张关系整行 —— `targets, target_profiles, target_disease_profiles, diseases,
   dashboard_metrics, genetic_results, expression_results, publication_evidence, publications,
   publication_experiments, therapeutic_assets, asset_evidence, clinical_trials, target_annotations,
   profile_expression_summary, therapeutic_programs`。查询里用 `to_jsonb(row)`，只挑列拼不出页面。
3. **必须保留的过滤**：`asset_evidence.evidence_origin NOT IN
   ('published_clinical_candidate_target','published_clinical_candidate_indication')`。
4. **授权口径**：现有 grant 仅 `display/derive_scores/show_evidence`，不含原始行导出；请确认
   "结果落成本地静态快照"是否在 `display` 范围内，或需新增 scope。
5. **体量**：atlas target ≈4.3 GB 载荷（2161×≈2.0 MB）、dashboard ≈153 MB（21×7.3 MB）、
   MJFF ≈39 MB（226×174 KB）；先给 147+21+226 即可覆盖绝大多数点击，余下 2016 later。
6. **验收**：回来即过 §10.4 五道闸；`worklist-stats.json` 已登记 2408 条 `len/hash`，错一条退一条。

一句话：**授权已到位，数据未到位；查询侧已 100% 就绪，只等上游回传结果。**

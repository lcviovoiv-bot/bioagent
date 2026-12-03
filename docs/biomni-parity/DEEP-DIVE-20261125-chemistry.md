# 化学能力增量核查（2026-11-25）

问题：「Chemistry Capabilities / From target to molecule …」这条增量抓取了吗？

**答案：营销内容没抓；实现证据早在语料里、但没解析；它不是今天的增量（发布于 11-15），今天代码维度是 0 增量。**
顺手发现一个更大的增量：**11-24 的 Biomni Swarm**（多智能体 beta），我们零实现。

本机仓库 `E:/tmp/biomni-release` HEAD=`f1a8f3a1`（读文档前先对齐）。
抓取产物：`E:/work/ref-chem-20261125/`；代码语料沿用 `E:/work/ref-deep-20261125/`。

---

## 一、为什么说「没抓」

前两轮（11-24 / 11-25）的抓取面只有 `biomni.phylo.bio`（app，19 路由 / 95 首屏 / 74 懒加载 chunk）与 `api.phylo.bio`（私有 API）。
营销站 `phylo.bio` 与 blog **一次都没进去过**：`docs/`、`html/`、`chunks/` 里搜不到 `phylo.bio/blog`，也搜不到 `cheminformatician`、`From target to molecule`。

这条文案出自博文：`https://phylo.bio/blog/biomni-for-chemistry`
作者 Matteo Aldeghi，页面标注 `Nov 15, 2026 · 6 min read`；Sanity 侧 `_createdAt=2026-11-15T22:17:02Z`、`_updatedAt=2026-11-16T05:31:07Z`。

**今天（11-25）站点代码无增量**的结论不变：74 个懒加载 chunk 里 70 个逐字节一致，4 个只差 Sentry UUID 与变量名。
所以「有增量吗」的正确回答是：代码没有；内容是 11-15 的旧闻，只是我们之前没覆盖到内容面。

---

## 二、但实现证据早在 11-25 语料里（未解析）

`biomni.phylo.bio` 的前端把化学能力做在三处，chunk 全在我们盘上：

| 层 | 证据 | 指纹 |
|---|---|---|
| 结构编辑器 | `static_chunks_c3eda008…js` 含 `Ketcher-polymer-editor-root`、`ketcher-standalone`、`indigo-ketcher`、`ketcher-macromolecules-mode`，版本串 `3.18.0` | sha256:096c7d36f0827fbe，385,566 B |
| Indigo WASM | `static_chunks_0354d8bd…js`、`static_chunks_1801…js`（`Indigo Toolkit`） | 2f02416b22e0d0ba / 2cf1e675c10c22d4 |
| 表格分子渲染 | `__next_static_chunks_9114…js`（`2D table` / `2D grid` / `3D structure`、`Structures`、`Structure columns`、`Edit molecule`） | c09ddf50b3524877，178,605 B |
| R-group/Markush 文件格式 | `static_chunks_15f97868…js` 的 KET schema：`type` 常量 `"rgroup"` + `rlogic.number` 必填 | — |

### 2.1 表格不是「画个图」，是分子感知表格

`9114` 里的视图枚举：

```js
ec=[{view:"table",label:"2D table"},{view:"grid",label:"2D grid"}]
ed=[...ec,{view:"3d",label:"3D structure"}]      // 有 3D 视图，缺数据时给 unavailable3dReason
```

- **结构列是显式配置**：顶部 `Structures` 标签 + 单选下拉 `Structure columns`（`structureField`）＋多选（`structureColumns`）。
- **渲染走 Indigo，不在服务端**：

```js
const o = (await i()).get_mol(e, r);
o.is_valid(); o.get_num_atoms(); o.set_new_coords();
o.get_smiles(); o.get_molblock();
o.get_svg_with_highlights(JSON.stringify({width:t,height:n,...}))
```

  结果按 `${w}x${h}:${smiles}` 做 LRU 缓存 —— 大表滚动不重算。
- **SDF 直接读成表**：解析 `Name` + props 成列，列数上限 100（`omittedColumnCount` 提示被省略的列），行截断提示 `Showing first N rows. Download file to see all data.`
- **单元格里就能改分子**（这正是博文说的「edit one the agent returned」）：

```
title:  "Edit molecule {row+1} in '{column}'"
desc:   "Change the structure, then save it in place or add it as a new molecule"
actions:"Save changes" | "Add as new molecule"
side:   "Keep values" — 未勾选的值不写入，因为可能不再描述新结构
initialMolfile: s.molblock        // 交给 Ketcher
```

截图 `evidence-20261125/03-rgroup-table.png` 是这条链路的成品：列头 `id | smiles | activity_raw | activity | activity_relation | activity_censor | query_core | scaffold_id | scaffold | R1 | R2 | R3 | R4`，smiles / scaffold / R1–R4 每格都是结构图。

#### 2.1.1 v2 补充：降级规则与分页的精确口径

四条**必须照抄**的实现细节，v1 都没写：

**① 含 `*` 的结构不渲染。** 单元格是否出图由这个判据决定：

```js
function canRender(value, template) {          // 原文 J(e,t)
  return value !== null && value !== "" && (template === null || !value.includes("*"));
}
```

`*` 是 SMILES 的通配原子（Markush / R-group 连接点）。含义：**带连接点的结构不做图，直接给文本** ——
因为画出来是一个悬空键，会误导。这是我方最容易漏的一条降级规则。

**② 表格视图截断、grid 视图分页，两者不同：**

| 视图 | 行处理 | 文案 |
|---|---|---|
| `2D table` | 截断 | `Showing first N rows. Download file to see all data.` / `${n} molecules` |
| `2D grid` | **每页 100，可翻页** | `Molecules 1–100 of 12,345 · Page 1 of 124` + First/Prev/Next/Last |

**③ 被省略的列单独提示**（与行截断是两条独立文案）：

```text
{omittedColumnCount} more data fields not shown. Download the file to see them.
```

**④ 3D 视图不是常驻选项。** `ec`（table/grid）恒在，`ed`（+3d）只在有 3D 数据时传入；
无数据时该按钮靠 `unavailable3dReason` 做 tooltip 并禁用。→ 我方不要先摆一个禁用按钮，按有无数据决定是否挂载。

**⑤ SDF 解析器（可直接复刻的算法）：**

```js
recordSep = "$$$$";  molEnd = "M END";
parseFieldName(line) = /^>.*<(.+)>/ → 捕获组；否则 null
parseRecord(lines) = {
  name: lines[0].trim(),
  structure: lines.slice(0, idx("M END") + 1).join("\n"),   // 含 "M END" 行
  props: Map<字段名, 后续到空行/下一个字段名之前的行合并>
}
parseSdf(text) = 按 "$$$$" 切记录 → 每条 parseRecord →
  { columns: ["Name", ...props(上限 100)], structureColumns: [], tileColumn: null,
    hasHeader: true, rows: [{structure, cells:[name, ...props]}],
    truncated: false, omittedColumnCount: props.length - 100 }
```

注意 `structureColumns: []` 与 `hasHeader: true` 是**解析器的固定初值** ——
SDF 载入时并不猜哪列是结构（结构在第一遍就单独存在 `row.structure` 里），
「哪一列当结构列」是表格层的配置/探测，两者是分开的两件事。这一点决定了 S1 的实现切分。

### 2.2 工具层：66 个 HPC 工具，Drug Discovery 分类 10 个

工具目录 chunk `2132` 里 `hpcToolId` 共 **67 条目 / 66 个唯一 id**，`toolType:"hpc"`、部分带 `availability:"dev_and_prod"`。
全表见 `evidence-20261125/hpc-tool-catalog.json`。按 `category` 分布：

| category | 数量 |
|---|---|
| Structure Prediction | 18 |
| Assembly | 11 |
| Drug Discovery | **10** |
| Variant Calling | 7 |
| Annotation | 5 |
| Alignment | 4 |
| Transcriptomics | 3 |
| Single Cell | 3 |
| Image Analysis | 2 |
| Search | 2 |
| Other | 1 |

`category:"Drug Discovery"` 逐条（10 个，含各自 description 的真实口径）：

| id | 名称 | 干什么 |
|---|---|---|
| `reinvent4` | REINVENT4 | 生成式小分子设计：de novo 采样、scaffold decoration、linker、Mol2Mol |
| `chemprop` | Chemprop | 训练 MPNN 做分子性质预测 |
| `openfe-plan` | OpenFE Plan | 从已对接配体规划相对结合自由能网络，收集中间结果 |
| `openfe-run` | OpenFE Run | 在 GPU 上跑相对结合自由能变换腿（OpenMM） |
| `gromacs-gpu` / `gromacs-cpu` | GROMACS | 蛋白/蛋白-配体 MD；CPU 版含体系搭建、能量最小化、配体参数（OpenFF） |
| `openmm-gpu` / `openmm-cpu` | OpenMM | GPU 上跑 MD（Amber + OpenFF 力场）；CPU 版含参数化与平衡 |
| `retrochimera` | Syntheseus + RetroChimera | 小分子前体提议 + 有界多步 Retro* 路线搜索 |
| `psi4` | Psi4 | 量子化学：能量、几何优化、频率、非共价相互作用 |

> 口径更正：v1 写的「化学 12 个」是把 Structure Prediction 里的 `openfold3` / `opendde` 一并计入。
> 严格按分类是 **10 个 Drug Discovery**；跨分类把化学相关（共折叠、全原子结构）算进来才是 12。两个数都对，但必须标口径。

另有 `category:"Chemistry"` 的 7 个 python 库（`rdkit`、`pyscreener`、`DeepPurpose`、`descriptastorus`、`pubchempy` …）——
**这类是库不是 HPC 作业**，走沙箱内 import，与上面的 GPU 作业是两条路径。
博文只说四个（OpenFold3 / OpenFreeEnergy / REINVENT4 / Chemprop），代码里这一层比文案宽。

### 2.3 技能层：博文点名的两个闭环

- **R-group decomposition**：130 化合物 EGFR 系列，core 是 4-苯胺基喹唑啉 + 乙酰胺弹头；R1=O-烷基侧链（79 个不同取代基）、R2=苯胺/6-苯胺（22）、R3/R4=酰胺 N-/β-取代基。产出 scaffold + `rgroup_report.html` + SAR explorer 热图（截图 02）。
- **Lead optimization**：matched-pair / activity cliff / 物化性质-生物利用度相关 / REINVENT 按约束生成 + 结构警报过滤 + 选择性模型 held-out 验证后才用于排序。

我方技能库这层**基本齐**：`skills-index.ts` 里 22 条化学相关且都有正文抓取，含 `r-group-decomposition`、`matched-molecular-pairs`、`chembl-hit-series-sar-docking`、`generative-molecule-design`、`molecular-property-admet`、`scaffold-and-ring-systems-analysis` 等。

---

## 三、我方差距（按层）

| 层 | 上游 | 我方 | 差距性质 |
|---|---|---|---|
| 表格分子渲染 | Indigo SVG + 结构列控 + 3D 视图 | 无（先查 `smiles` 列？不存在的概念） | 纯前端，可独立做 |
| 结构编辑器 | Ketcher 3.18 + Indigo standalone，编辑后写回单元格 | `src/lib/runtime/molecule-input.ts` 37 行：只校验 SMILES 字符集并插入提示块 | 纯前端，懒加载 ~4.0 MB（1.52+2.13+0.39） |
| HPC 工具 | 66 个 `hpcToolId`，agent 自动跑 | `data/biomni-tools/tool-matrix.json` 228 条全是 python 函数；`openfold3/chemprop/reinvent4/openfe/rdkit` 命中全为 false；仓库无 `hpcToolId` 概念 | **契约冲突**：`a1-capabilities.ts` 写明「明确不复刻 GPU / data-lake / external lists」 |
| 技能 | 化学技能带执行载体 | 22 条有正文、无执行载体 | 说得对、跑不了 |

一句话：**UI 层全缺、工具层被契约挡在门外、技能层已就位但悬空。**

---

## 四、建议（按可交付性）

- **S1 表格结构渲染**（纯前端，不碰 A1）：识别 `smiles|molblock|sdf` 列 → Indigo 渲 SVG，加 `Structures` 列控。工作量集中在一个表格组件，可按需懒加载。
- **S2 rdkit 进沙箱**（唯一能让化学技能「跑起来」的低成本项）：`rdkit` 是 pip wheel，不依赖网络与 GPU；进沙箱后 `r-group-decomposition`、`matched-molecular-pairs`、`med-chem-filters` 立刻从文本变可执行。
- **S3 Ketcher 编辑器**：跟随 S1 做，`initialMolfile` → 编辑 → 回写单元格，上游交互已给全（`Keep values` 语义要照抄）。
- **不做**：66 个 `hpcToolId` 现在接会把 fail-closed 契约打成空话；要接先改契约并给出 GPU 账单口径。

---

## 五、顺手发现的更大增量：Biomni Swarm（11-24，beta）

Sanity 清单 28 篇，最新的不是化学，是 `biomni-agent-swarm`：

- 创建于 `2026-11-24T04:43:13Z`，标题「Biomni Swarm: a team of agents for your most ambitious research questions」。
- 形态：一个 lead agent 拆活给最多 1000 个 agent（10 并发），`Run options` 里打开 `Swarm`，先答范围问题、**批准 plan（含 agent 数）**，在 `Agents` 面板看执行、随时插话，最后 `Results` 收一份报告。
- 三个 demo：CYP 抑制模型 5 轮 ×10 并行（macro-RMSE 0.784→0.7037）；100 罕见病图谱（500 agent、4,539 triples）；假设锦标赛（33 假设 / 180 对比 / 102 页 336 引用）。
- 代码侧已在我们 11-25 语料里：`agentSwarm` 是 `create_session` 的布尔参；`data-testid="swarm-flow"` 的流程图 + PNG 导出（`taskGraphExportFailed`）；`new_page` / `taskId_page` / `replay` 都有 `Swarm`。

这条同时冲击我们 2026-11-22 的裁决：「不再中途停下确认」在上游 Swarm 里**恰恰有一个 plan 批准**（范围 + agent 数）。单 agent 仍是直接执行，Swarm 才批准 —— 我们的「无计划层」结论需要按「单 agent / swarm 两态」重述，而不是全局否定。
我方 `src/` 搜 `swarm` 只命中 4 个无关文件，零实现。

---

## 六、证据清单

- `evidence-20261125/chemistry-swarm.json`：本报告所有硬事实（URL、时间、chunk 指纹、代码片段、技能对照）。
- `evidence-20261125/blog-inventory.json`：28 篇博文清单（slug / 标题 / `_createdAt` / `_updatedAt`）。
- `evidence-20261125/01-library.png`：化合物库网格（结构 + 名称 + ID）。
- `evidence-20261125/02-rgroup-run.png`：R-group 技能运行现场（技能 chip、`rgroup_report.html`、Scaffold、SAR explorer）。
- `evidence-20261125/03-rgroup-table.png`：结构列 + R1–R4 分子表格。
- `evidence-20261125/04-markush.png`：Markush core + 50 分子目录。
- 原文：`E:/work/ref-chem-20261125/blog-chemistry.txt`、`blog-swarm.txt`、`blog-chemistry.html`。

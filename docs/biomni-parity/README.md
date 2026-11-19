# Biomni 复刻台账（BioAgent 侧）

配套文件：`PARITY-MATRIX.md`（逐工具矩阵）、`matrix.csv`（机器可读）。

## 方法

1. **Biomni 侧**：以 `upstream/biomni/biomni/tool_description/<domain>.py` 为准，逐函数提取用途（22 个学科域）。
2. **BioAgent 侧**：以 `control/internal/catalog/skus.json`（68 个 SKU）、`src/lib/pipelines/real/registry.ts` 与 `runners/*.ts` 为对照，定位到文件。
3. **证据侧**：以 `docs/biomni-rebuild/rea-20261103/` 的 8 份深挖报告为准，把实测结论映射到代码。
4. 每条打 `full / partial / fail-closed / missing`（本矩阵的口径；清单侧是六态，`unverified` 的语义见 `CANONICAL.md` §二），并注明依赖，**不把「目录里有」当成「能跑」**。

## 结论

共 **264** 条映射（224 个工具 + 40 条审计）：工具行 full **30** / partial **69** / fail-closed **125** / missing **0**；审计行 full 13 / partial 11 / fail-closed 6 / missing 10。2026-11-06 批次 7 在 strict `e9e257a1` 上关闭了最后 88 条 missing 工具行（54 条精确 fail-closed + 16 条 offline 镜像，其中 13 条 subset 保持 partial）。

**不存在 100% 复刻路径。** Biomni 的深层能力依赖 GPU 权重（UCE / State / Transcriptformer / ESM / TxGNN / ChatNT / ADMET / nnU-Net / DiffDock）、数据湖（IMA、Synapse、ARCHS4、DDInter、CellTypist 权重）或外部服务（Addgene、Ensembl BioMart、pLannotate）；天河计算节点无外网，生产机 1.9 GB 内存。

**可复刻的部分集中在纯算法与规则层**：引物/PCR/酶切片段、Golden Gate 组装、序列比对、质粒注释规则、FBA/ODE 小模型、图像解码与配准、统计类（TGI / 稳定性 / 剂量学 / densitometry）。

## 优先复刻清单（纯算法，无外部依赖）

| 优先级 | 缺口 | 建议落点 |
|---|---|---|
| P0 | 引物设计 / 验证引物铺设 / Golden Gate 寡核苷酸 | `molbio-clone-v1` 新增设计子命令 |
| P0 | PCR 模拟、酶切片段与黏性末端、序列比对 | 复用 `src/lib/pipelines/real/runners/sequence.ts` 的 Tm/酶表 |
| P1 | 实验方案生成（退火 / Golden Gate / 转化） | `protocols-lookup-v1` 从 3 张卡扩为参数化模板 |
| P1 | 二聚化平衡 / 信号网络 / RAS ODE / 代谢扰动 | 新 `systems-biology-v1`（等价 Python 积分器） |
| P2 | Western blot densitometry / ROI / 细胞形态 | 图像解码 + skimage 等价算子 |
| P2 | 圆二色谱 / ITC / RNA 二级结构特征 | 纯数值拟合，新增 assay runner |

## 明确不复刻（写进能力边界）

- 具名外部程序：MACS2、HOMER、Cell Ranger、Bismark、Juicer、CNVkit、ASCAT、LUMPY、SnpEff（需授权库）。
- GPU / 权重类：UCE、State、Transcriptformer、ESM、scGPT、ChatNT、TxGNN、nnU-Net、DiffDock / Vina。
- 外部服务 / 数据湖：IMA 图谱、Synapse、Addgene、ARCHS4、Ensembl BioMart、DDInter、CellTypist 权重。

> 这些项保持 **fail-closed**：请求即失败，不返回占位结果。这是产品契约，不是缺陷。

## 验收清单（L1-L5 的唯一来源）

`MANIFEST-20261110.json` 是 L1-L5 验收的行级清单（#496 §4.2；A4 修正见
`docs/biomni-1to1-next-phase-20261109.md` §3）：每个抓取页、每个可见控件、
每个 API 路由/SSE 帧、每个 matrix 行、每个 A1 内核行为各一行，字段为
`id / domain / reference / bioagentFile / status / test / notes`；声明被撤回的行另带
`evidence_conflict`（`field` / `withdrawn` / `conflicts_with`，见 `CANONICAL.md` §3.1）；2026-11-09 新增域
`trace / followups / science-review / apps.query / api.public / flags.* / billing.trigger`
的行另带 `confidence`（`captured / inferred / source-insufficient`），开关行带
`flag / group / bioagentImpl / evidence / decision`。字段口径与 11-09→11-10 的
状态/域行数、新增与消失 id 对比见 `MANIFEST-20261110-COMPARISON.md`；35 个构建开关的
逐行映射（实现文件 + 测试）见 `FLAGS-35-MAP.md`（恰好 35 行，decision 按 #496 §WP1）。
`MANIFEST-20261105.json` / `MANIFEST-20261109.json` 保留为只读基线，脚本不会重写它们。

- 重新生成：`npm run parity:manifest`（脚本 `scripts/biomni-parity-manifest.mjs`，确定性输出，
  一次写 `MANIFEST-20261110.json` + `MANIFEST-20261110-COMPARISON.md` + `FLAGS-35-MAP.md`）。
- A4 判定：`api.public` 从 `src/app/api/v1/**/route.ts` 的导出方法（两种 export 写法）与
  openapi.json 的 24 个操作比对（`[x]` 与 `{x}` 都归一为 `{}`）；`flags.*` 用
  `docs/biomni-1to1-next-phase-20261109.md` §4 B6 的“开关 → 实现文件”表，文件+测试都存在
  才是 `partial`；`billing.trigger` 检测 `src/lib/agent/runtime/biomni-cost-guard.ts` 及其测试。
  2026-11-10 结果（#576 重生成）：`api.public` 24 partial / 0 missing；`flags.*` 20 partial / 9 missing / 6 n/a；
  `billing.trigger` 4 partial。
- 校验（仍是 11-05 文件）：`npx tsx --test tests/biomni-parity-manifest.test.ts`，断言每个抓取 slug（110）与每个
  matrix 行（264 = 224 工具 + 40 条 rea 审计）恰好出现一次，且引用文件真实存在。
  11-09/11-10 文件目前只有生成脚本内的自检（引用文件存在、id 唯一、35 个 flag、新增域不得 `full`），
  尚无测试文件覆盖（见对比文档 §7）。
- status 为 `full / partial / unverified / missing / fail-closed / n/a`（六态，见 `CANONICAL.md` §二：
  `unverified` 表示未测量，不得计入通过率分子，也不得降级为 `missing`）；`partial` 表示入口存在但未做 1:1 DOM 复验
  （`api.public` 的 24 行已有 `tests/public-api-openapi-contract.test.ts` 契约测试），`missing` 表示本仓库没有对应实现，不得用"类似/近似"充数；`n/a` 只用于
  D3/D4 明确不复刻的项。新增域一行都没有标 `full`（脚本对新增域的 `full` 直接抛错）。
- 9 个 `missing_dependency` 工具带 `gate` 字段；52 个 offline 工具 + 114 个精确 fail-closed 条目、R bridge、默认单列 /
  计划卡状态都在清单内。
- 执行排序：`BACKLOG-20261105.md`（7 个 wave，前 50 条可执行项，含 why/test）。

# Biomni 复刻台账（BioAgent 侧）

配套文件：`PARITY-MATRIX.md`（逐工具矩阵）、`matrix.csv`（机器可读）。

## 方法

1. **Biomni 侧**：以 `upstream/biomni/biomni/tool_description/<domain>.py` 为准，逐函数提取用途（22 个学科域）。
2. **BioAgent 侧**：以 `control/internal/catalog/skus.json`（68 个 SKU）、`src/lib/pipelines/real/registry.ts` 与 `runners/*.ts` 为对照，定位到文件。
3. **证据侧**：以 `docs/biomni-rebuild/rea-20261103/` 的 8 份深挖报告为准，把实测结论映射到代码。
4. 每条打 `full / partial / fail-closed / missing`（本矩阵的口径；清单侧是六态，`unverified` 的语义见 `CANONICAL.md` §二），并注明依赖，**不把「目录里有」当成「能跑」**。

## 结论

共 **264** 条映射（224 个工具 + 40 条审计）。**2026-12-05 真值重算**（上游 biomni 已能在参考运行时真跑，见 `UPSTREAM-REVIVAL-20261205.md`；逐行实测见 `data/biomni-tools/upstream-coverage-20261205.json`）：

| 四态 | 工具行（before → after） | 审计行（不变） |
|---|---|---|
| full | 30 → **0** | 13 |
| partial | 69 → **211** | 11 |
| fail-closed | 125 → **13** | 6 |
| missing | 0 → **0** | 10 |

两条驱动这个变化的实测结论，都不是口径放水：

1. **30 条 full 全部降为 partial**：`data/biomni-tools/tool-oracle-receipts.json` 的 146 条记录录于 2026-12-01（offline_tools.py sha `369b0694…`、上游 commit `400c1f36`）。当前树 offline_tools.py 已改写（HEAD `3f4f2fe2…`），且 `database / genomics / literature / microbiology / molecular_biology / pharmacology` 6 个上游模块随 #772 回填变更，**fresh receipt 归零**。按「只有 fresh receipt 才能 full」的口径，full 只能是 0；入口本身没有退化，重录 receipt 即可回升（30 条中 12 条的上游模块 sha 仍匹配，只差 offline_tools.py 重录）。
2. **112 条 fail-closed 升为 partial**：上游函数在参考运行时实测可绑定，且 `offline_tools.install_upstream_first("auto")`（默认）已把 122 条 fail-closed 名字里的 81 条换成「上游优先」包装——请求不再立即失败，而是执行 biomni 原码；39 条 runner 行也因上游可绑定而记为 partial。剩下 **13 条**仍是 fail-closed：10 条在 `imaging-path`（`nnunet`，需 GPU + 预训练权重，非 pip 可解），另外 3 条不是模块级缺口而是**入口本身必须拒绝**——`query_scholar`（无本地入口，产品裁决拒绝 Scholar 抓取）、`get_protocol_details`（protocols.io token + 外网）、`generate_gene_embeddings_with_ESM_models`（缺 esm 权重）。这 3 条上游虽然能 import，但调用仍会失败，所以不计 partial。`get_pylabrobot_documentation_material` 已在 2026-12-06 归位为 partial：它离线返回空串（上游离线同样返回空串），**不抛异常**，所以从来不是 fail-closed 条目。

**上游可绑定 ≠ 台账 full**，但它是台账此前最大的盲区：旧台账把 125 条标成 fail-closed 时，依据是 2026-11 的**静态推断**（`raise ModuleNotFoundError("No module named 'xxx'")`），不是实测。2026-12-05 用 `services/biomni-worker/upstream_bridge.py` 的 `probe()` 在参考运行时实测，**21/22 个域模块可导入、224 条工具行中 214 条的上游函数可直接绑定**，只有 `bioimaging` 被 `nnunet` 挡住（矩阵里 10 行）。

### 按域的实测可绑定表（224 条工具行）

| 域 | 工具行 | 参考运行时（3.11 + 科学栈）可绑定 | 裸 python 3.13（仅标准库）可绑定 |
|---|---:|---:|---:|
| db-lit-protocol | 52 | 52 | 0 |
| chem-pharma | 34 | 34 | 9 |
| micro-imm-phys | 33 | 33 | 33 |
| cell-molecular | 23 | 23 | 5 |
| lab-synth-glyco | 21 | 21 | 21 |
| genomics | 19 | 19 | 0 |
| imaging-path | 17 | 7 | 7 |
| genetics-cancer | 15 | 15 | 6 |
| omics-support | 10 | 10 | 10 |
| **合计** | **224** | **214** | **91** |

（`probe()` 覆盖 227 个上游函数，其中 224 个在矩阵里；3 个是 ext/registry 侧函数，不进分母。参考运行时 217/227 可绑定，落到矩阵行是 214/224——差的 3 个不是矩阵行。）

### 阻塞包表（实测 `bridge.status(name).error`）

| 阻塞包 | 域 | 被挡工具行 | 结论 |
|---|---|---:|---|
| `nnunet` | imaging-path（`biomni.tool.bioimaging`） | 9 | **需 GPU + 权重**（nnU-Net 预训练任务目录），非 pip 可解；这是参考运行时唯一的模块级阻塞 |
| `requests` | db-lit-protocol（database 41 / protocols 4） | 44 | 可 pip 装（裸运行时） |
| `numpy` | chem-pharma、genetics-cancer（genetics / pharmacology） | 34 | 可 pip 装 |
| `gget` | genomics | 19 | 可 pip 装；**调用需外网** |
| `pandas` | cell-molecular（molecular_biology） | 18 | 可 pip 装 |
| `matplotlib` | imaging-path（bioimaging） | 9 | 可 pip 装 |
| `PyPDF2` | db-lit-protocol（literature） | 8 | 可 pip 装；但 literature 的 import 链是 **PyPDF2 → bs4 → googlesearch**，只装 PyPDF2 仍会被 `googlesearch` 挡住（旧台账只写 PyPDF2，是错的） |

裸运行时那一列的阻塞包全部可 pip 装；参考运行时列只剩 `nnunet`，即「装齐就能跑」已经基本兑现。外网 / 数据湖类工具（`query_*`、Synapse、DDInter、TxGNN）不是模块级阻塞，而是**函数级精确拒绝**（实测 `ConnectionError: … no HTTP request was made`），仍然 fail-closed。

**旧的「缺包」拒绝理由已不再作为默认行为的失败原因。** 2026-12-04 之前有 26 条入口声明缺 `cv2` / `nibabel` / `torch` / `PyPDF2` 等，而参考运行时里这些包其实能 import。现在 `offline_tools.py` 的 auto 模式对 fail-closed 名字一律先走上游；只有上游确实不可用时才回落本地桩，且回落时会用 `bridge.status()` 的实测结果核对——若桩声称的包能 import，就改抛实测出来的真缺包（例如 `bioimaging` 抛 `nnunet` 而不是 `nibabel`）。守卫见 `test_upstream_bootstrap_guard.py` 的 `no-fabricated-missing-modules`。

**不存在 100% 复刻路径。** Biomni 的深层能力依赖 GPU 权重（UCE / State / Transcriptformer / ESM / TxGNN / ChatNT / ADMET / nnU-Net / DiffDock）、数据湖（IMA、Synapse、ARCHS4、DDInter、CellTypist 权重）或外部服务（Addgene、Ensembl BioMart、pLannotate）；天河计算节点无外网，生产机 1.9 GB 内存。

**可复刻的部分集中在纯算法与规则层**：引物/PCR/酶切片段、Golden Gate 组装、序列比对、质粒注释规则、FBA/ODE 小模型、图像解码与配准、统计类（TGI / 稳定性 / 剂量学 / densitometry）。这批现在已在 `offline_tools.py` 里落地：224 条工具行里 49 条指向纯 stdlib 真实现（`entryKind=real`）、81 条走「上游优先」包装（`entryKind=upstream_first`）、91 条是 routed runner 入口（`entryKind=runner`），另有 3 条仍拒绝（`entryKind=fail_closed` 2 + `none` 1）——49+81+91+3 = 224，四种 `entryKind` 恰好分完整个分母（2026-12-06 重算，旧文写 48+81+91=220 漏掉了这 4 条）。

## 优先复刻清单（纯算法，无外部依赖）

> 2026-12-05 状态：下表 P0/P1 的纯算法项已作为 `services/biomni-worker/offline_tools.py` 的真实入口落地（引物设计、PCR、Golden Gate、序列比对、协议生成、圆二色谱 / ITC / RNA 二级结构）。它们现在是 partial 而不是 full，唯一原因是 oracle receipt 过期，不是实现缺失。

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

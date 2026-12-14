# Biomni 整合台账（BioAgent 侧）

配套文件：`PARITY-MATRIX.md`（逐工具矩阵）、`matrix.csv`（机器可读）。

> **产品决策（2026-12-14 变更）**
>
> 从「按能力边界选择性复刻」改为 **「Biomni 全量整合」**。
>
> 1. **全部整合**：Biomni 的 224 条工具行、22 个学科域，全部以 **上游原码** 接入 BioAgent。不做等价重写、不做 stdlib 替代、不做「上游优先」包装。
> 2. **不允许改写**：不重写、不改造、不简化上游实现。工具行为以 `upstream/biomni` 的源码为唯一真值。
> 3. **先整合软件与功能，硬件缺陷后期解决**：GPU 权重、数据湖、外部服务、专用硬件这些运行期依赖，**不再作为「不复刻」的理由**。先把代码与入口完整接进来，运行期缺什么由部署环境补齐（装包、挂载数据湖、申请 GPU、开放外网），而不是在代码层提前拒绝。
> 4. **fail-closed 不再是产品契约**：它是当前环境的临时状态，不是能力边界。台账里不再有「明确不复刻」清单。

---

## 方法

1. **Biomni 侧**：以 `upstream/biomni/biomni/tool_description/<domain>.py` 为准，逐函数提取用途（22 个学科域）。
2. **BioAgent 侧**：工具入口统一走 `services/biomni-worker/offline_tools.py` 的**纯转发层**——只做名字映射，函数体是上游原码，不复制算法。
3. **证据侧**：以 `docs/biomni-rebuild/rea-20261103/` 的 8 份深挖报告为准，把实测结论映射到代码。
4. 台账状态口径为 `full / partial / unverified / missing`，**取消 `fail-closed` 与 `n/a` 两个状态**：整合是否完成只看「代码是否接进来」，运行期能否执行由部署环境决定，不计入整合台账。

---

## 结论

共 **264** 条映射（224 个工具 + 40 条审计）。

**2026-12-14 口径变更后的整合目标：224 条工具行全部为「上游原码接入」。**

| 项 | 变更前（选择性复刻） | 变更后（全量整合） |
|---|---|---|
| 工具层实现来源 | 37 条 stdlib 重写 + 16 条数值镜像 + 10 条桩 + 81 条上游优先包装 | **已完成**：120 条全部直通上游原码，0 条本地实现 |
| 代码层拒绝 | 13 条 fail-closed | **已完成**：`FAIL_CLOSED_TOOLS` 为空元组 |
| 不复刻清单 | 具名外部程序 / GPU 权重 / 外部服务 | **已删除** |
| 管线层（TS runner 83 条 + NATIVE_IMPL 16 条） | TS 自建算法 | **待执行**：阻塞于 Python 执行通道（见 §整合实施要点 3） |

> 「已完成」= 代码已改并推送（`9f9fdd4`）；「待执行」= 有明确硬依赖尚未满足，不是能力取舍。

### 上游可绑定实测（参考运行时 3.11 + 科学栈）

2026-12-05 用 `services/biomni-worker/upstream_bridge.py` 的 `probe()` 实测：**21/22 个域模块可导入、224 条工具行中 214 条的上游函数可直接绑定**。整合后这 224 条全部指向上游函数，剩余 10 条（`bioimaging` 的 `nnunet` 系）在装齐 GPU 权重与 `nnunet` 后同样走上游原码。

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

（`probe()` 覆盖 227 个上游函数，其中 224 个在矩阵里；3 个是 ext/registry 侧函数，不进分母。）

### 运行期依赖清单（部署环境补齐，不作为代码层拒绝理由）

下表是整合后**部署时必须满足**的依赖。缺任何一项，对应工具在运行期会抛真实的 `ModuleNotFoundError` / `ImportError` / 网络错误——这是环境问题，不是代码问题。

| 依赖 | 域 | 受影响工具行 | 补齐方式 |
|---|---|---:|---|
| `nnunet` + 预训练权重 | imaging-path（`biomni.tool.bioimaging`） | 9 | 挂载 nnU-Net 任务目录 + GPU |
| `requests` | db-lit-protocol（database 41 / protocols 4） | 44 | `pip install requests` |
| `numpy` | chem-pharma、genetics-cancer | 34 | `pip install numpy` |
| `gget` | genomics | 19 | `pip install gget` + 开放外网 |
| `pandas` | cell-molecular（molecular_biology） | 18 | `pip install pandas` |
| `matplotlib` | imaging-path（bioimaging） | 9 | `pip install matplotlib` |
| `PyPDF2` → `bs4` → `googlesearch` | db-lit-protocol（literature） | 8 | 三者都要装（import 链是三段） |
| GPU 权重：UCE / State / Transcriptformer / ESM / scGPT / ChatNT / TxGNN / DiffDock / Vina | 多域 | 见矩阵 | 下载权重 + GPU 节点 |
| 数据湖：IMA、Synapse、ARCHS4、DDInter、CellTypist | 多域 | 见矩阵 | 挂载数据湖 / 开放外网 |
| 外部服务：Addgene、Ensembl BioMart、pLannotate、protocols.io | 多域 | 见矩阵 | 开放外网 + 申请 token |
| 具名外部程序：MACS2、HOMER、Cell Ranger、Bismark、Juicer、CNVkit、ASCAT、LUMPY、SnpEff | 多域 | 见矩阵 | 安装到计算节点（部分需授权库） |

> 天河计算节点当前无外网、生产机 1.9 GB 内存——这些是**部署约束**，通过「开放外网 / 换大内存机型 / 提交到 GPU 分区」解决，不在代码里预判拒绝。

---

## 整合实施要点

### 1. 工具层：纯转发，不复制算法

`services/biomni-worker/offline_tools.py` 从「离线重写层」改为**纯转发层**：

- **删除**：49 条纯 stdlib 实现（`entryKind=real`）、81 条「上游优先」包装（`entryKind=upstream_first`）、`install_upstream_first()` 包装机制、`_bridge_first()` 双路回落、`_make_module_import_fail_closed()` 桩工厂。
- **保留**：工具名 → `biomni.tool.<domain>.<function>` 的名字映射表。
- **新增**：`import` 时直接从 `upstream/biomni` 绑定上游函数；绑定失败就让真实异常冒出来，不再转成「立即拒绝」。

改造后文件从 7,212 行降到百行以内，**没有一行算法代码是 BioAgent 自己写的**。

### 2. 注册层：复用 biomni 原生机制

按 Biomni 的配置方式接入，不自造：

- 元数据：`upstream/biomni/biomni/tool/tool_description/<domain>.py` 的 `description = [...]`
- 关联：`read_module2api()`
- 注册：`biomni.tool.tool_registry.ToolRegistry`
- 调用解析：`parse_tool_calls_from_code` / `parse_tool_calls_with_modules`

BioAgent 侧只提供运行容器与 I/O，工具发现、schema、注册全部由 biomni 原码完成。

### 3. 管线层：SKU 映射到 biomni 工具（**待执行，阻塞于执行通道**）

目标：`src/lib/pipelines/real/runners/*.ts`（19 个文件 / 6,257 行 / 83 条工具行）里的算法实现全部移除。SKU 不再有独立的 TypeScript 算法版本，改为**声明式映射**：每个 SKU 声明它组合哪些 biomni 工具函数与参数，执行时统一交给 biomni-worker 的 Python 上游。

**当前状态：未执行。** 原因不是「不想做」，而是执行通道未打通——`services/biomni-worker/rpc_server.py` 的 `TOOL_SANDBOX_POLICY` 通道只白名单了 **2 个**工具：

```python
if tool not in ("find_restriction_sites", "pcr_simple") or not isinstance(args, dict):
    raise RpcError(422, "sandbox_tool_not_allowed")
```

而 `src/lib/agent/biomni/registry.ts` 的 `routed` 分支（`routeToA1Proposal`）**不执行工具**，只返回一句「已交给 A1，请等内核回传真实输出」。

因此在这一步之前删掉 TS runner，结果是**功能净丢失**：原本能跑出真实结果的 83 条 SKU 会退化成一句提示文字。这不符合「整合」的定义。

**执行顺序（硬依赖）：**

1. 打通 Python 工具执行通道：把 `TOOL_SANDBOX_POLICY` 的白名单从 2 个工具扩展到 `TOOL_MAP` 的 120 条（需要 `a1_guardian_restricted_engine` 的逐工具调用计数与进程树终止证明，这是 `rpc_server.py` 注释里写明的既有门禁）。
2. 通道可用后，逐条把 TS runner 的 `run(ctx)` 换成「组装参数 → 调上游函数 → 解析返回」，`runners/*.ts` 里的算法实现随之删除。
3. 同步把 `src/lib/agent/biomni/registry.ts` 的 `NATIVE_IMPL` 里 16 个 biomni 工具本地实现（`query_uniprot` / `query_kegg` / `extract_pdf_content` / `find_sequence_mutations` 等）改为 `kind: "routed"`，仅保留 5 个平台基础设施工具（`list_official_biomni_tools` / `run_biomni_tool` / `list_biomni_data_lake` / `search_biomni_data_lake` / `describe_biomni_data_lake_file`）。

**在第 1 步完成前，TS runner 与 `NATIVE_IMPL` 是唯一能真跑的实现，保持现状。** 它们不是「第二真值」，是执行通道缺失期间的临时执行体。

### 4. 测试层

旧的 `test_offline_tools.py` 与 22 个 `test_oracle_*.py` 断言的是「本地重写实现的行为」，整合后不再适用，随本次变更删除。

替换为「上游直通」测试：

- 每个域模块可 `import`，224 条工具名全部能在 `upstream/biomni` 里解析到可调用对象
- 工具签名与 `tool_description` 的 `required_parameters` / `optional_parameters` 一致
- 名字映射表无遗漏、无多余（224 条恰好覆盖）
- 绑定失败时抛的是上游真实异常，不再有「伪造缺包」路径

`test_upstream_bridge.py` 只删掉 `OfflineToolsWiringTests`（176 行，断言的是已删除的包装机制），其余 7 个类测的是 `upstream_bridge.py` 自身能力，保留。runner 侧测试随 §3 一并推迟。

---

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
- status 为 `full / partial / unverified / missing`（四态，见 `CANONICAL.md` §二：
  `unverified` 表示未测量，不得计入通过率分子，也不得降级为 `missing`）；`partial` 表示入口存在但未做 1:1 复验
  （`api.public` 的 24 行已有 `tests/public-api-openapi-contract.test.ts` 契约测试），`missing` 表示本仓库没有对应实现。
  **`fail-closed` 与 `n/a` 已从状态集移除**：整合口径下不存在「主动拒绝」和「决定不做」，只有「接了」与「没接」。
- 52 个 offline 工具 + 124 条工具入口、R bridge、默认单列 / 计划卡状态都在清单内；`missing_dependency` 的 `gate` 字段改为
  **运行期依赖标记**，记录该工具需要哪些部署侧依赖，不再表示代码层拒绝。
- 执行排序：`BACKLOG-20261105.md`（7 个 wave，前 50 条可执行项，含 why/test）。

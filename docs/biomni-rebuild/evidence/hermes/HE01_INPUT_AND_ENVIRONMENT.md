# HE-01 收讫与盘点报告 · Airway 合法原始输入、环境与来源（只读）

- **领取方（owner）**：Hermes
- **任务书**：`docs/biomni-rebuild/plan-20261022/23_Hermes任务书.md`
- **工作分支（path）**：`hermes/biomni-science-input-audit-20261022`
- **基线 HEAD（base-head）**：`0cf0c0c9417cd97816a580013e66be2f4a429210`（源自 #20 `implementation_base_sha`）
- **独占文件（exclusive files，与另两方分区）**：
  1. `scripts/biomni-audit/airway-input-inventory.py`（只读盘点工具）
  2. `tests/test_airway_input_inventory.py`（合成小数据测试，20 项通过）
  3. `docs/biomni-rebuild/evidence/hermes/he01-input-inventory.json`（本任务证据）
  4. `docs/biomni-rebuild/evidence/hermes/HE01_INPUT_AND_ENVIRONMENT.md`（本报告）
  5. `docs/biomni-rebuild/evidence/hermes/HE02_SCIENCE_PROTOCOL_DRAFT.md`（方案草稿）
- **其他任务（other tasks）**：HE-02（Hermes 科学协议草稿）、HE-03（R/Airway 可复现环境）。本任务仅产出盘点与工具，不修改 `src/lib/agent/airway-freeze.ts`、`src/lib/agent/scientific-design.ts` 及既有契约测试。

---

## 0. 一句话结论（诚实）

> 当前**没有**任何可达的真实 Airway 原始输入、来源许可或 R 环境可独立核验。
> 状态：`real_input = input_missing` / `source = source_unverified` / `environment = environment_unverified`。
> **未伪造任何数据、hash 或版本信息。** 本任务交付的是"如何只读盘点"的工具与诚实的缺失证据。

---

## 1. 盘点范围与方法（只读）

- 只读定位 Airway 合法 `counts` / `metadata` 原始输入与来源（记录 hash、许可、维度）。
- 只读检查 R 环境及 `airway` / `DESeq2` / `apeglm` / `annotation` 版本，记录缺失项。
- 开发只读盘点工具（纯标准库），支持 CSV/TSV/gzip、流式 hash/stat、**缺输入时非零退出且不输出 `validated:true`**。
- 优先使用**已有显式 manifest 与归档目录索引**，再对候选文件名做**有界检索**（不递归 hash 整块 RAID / 生产 `/data/projects`、`/scratch`）。

## 2. Phase 1 — 输入盘点（真实原始输入）

| 项 | 结果 |
|---|---|
| 本机/workspace 内 Airway 原始 counts/metadata | **未找到**（仅有 `data/demo/skus/*` 占位 SKU） |
| `ssh bioserver`（100.73.119.38:22） | **Connection timed out**（不可达） |
| 有界本地扫描候选数 | 6（全部 `data/demo*`、`phase1/scrna*`、`demo/*.fastq.gz` 等占位数据） |
| 状态 | **`input_missing`** |

有界扫描（`--scan . --scan-max-depth 3 --scan-max-files 200`）命中文件均位于 `data/demo` 或 `skus` 占位目录（fastq / scrna / demo），**均非 production 64,102×8 bulk RNA-seq 矩阵**。

## 3. Phase 2 — 环境核查

| 组件 | 状态 |
|---|---|
| `R` / `Rscript` | **NOT_FOUND**（本机未安装 R） |
| `airway` / `DESeq2` / `apeglm` / `annotation` | **unverified**（R 缺失，无法 `library()` 检查版本） |
| `bioserver` SSH | **超时不可达** |
| `python` | 3.11.10（可用，工具运行环境） |
| 状态 | **`environment_unverified`** |

## 4. 来源与许可

- 契约声明来源：`Bioconductor airway`（Himes et al. 2014），许可 **GPL-3**。
- workspace 内**未找到** LICENSE / manifest 文件佐证；bioserver 不可达；无本地拷贝。
- 状态：**`source_unverified`**。

## 5. 验证目标（来自 `airway-freeze.ts` 契约，待确认而非需达成）

| 维度 | 值 |
|---|---|
| 基因数 | 64,102 |
| 样本数 | 8（4 细胞系 × control/treated） |
| 配对单元 | 4（~ cell + dex，配对 bulk RNA-seq） |
| 样本↔细胞系 | SRR1039508/09→N61311，SRR1039512/13→N052611，SRR1039516/17→N080611，SRR1039520/21→N061011 |
| 许可 | GPL-3 |
| 有意不强制 | 显著性 / PCA（契约明确不强制） |

> 这些是**契约声明的待确认目标**，不是本工具要"凑出"的结果。

## 6. 工具说明（只读盘点工具）

`scripts/biomni-audit/airway-input-inventory.py`（v1.0.0，纯标准库）：

- **能力**：流式 sha256 + 字节/行数统计；counts/metadata 结构与可读性检查；基因/样本 ID 唯一性；负数/小数/NaN/缺失检测；Ensembl ENSG 基因ID模式校验；metadata 列映射与配对重复结构；counts↔metadata 样本对齐；CSV/TSV/gzip；`--scan` 有界本地枚举；来源/许可/获取条件声明。
- **只读保证**：仅只读打开输入、从不写回原输入、`--out` 不得覆盖输入路径；仅处理显式文本 CSV/TSV/gzip，**拒绝 pickle/RDS/parquet/sqlite/numpy 等二进制反序列化**；不自动解包执行脚本；**无联网**（不 import urllib/requests/socket）、无依赖安装；拒绝读取密钥/token/session/受保护身份路径；**永不输出 `validated:true`**。
- **退出码**：`0`=盘点产出；`2`=缺失/不可读/不支持格式/敏感路径/`--out` 冲突；`1`=参数/内部错误。
- **测试**：`python -B -m unittest discover -s tests -p test_airway_input_inventory.py -v` → **20 passed**。覆盖：样本错位/重复ID、缺 metadata、负数/小数/NaN、fixture 过小、合法小合成输入结构检查，并明确 `source=fixture`。

## 7. 未知 / 阻塞（unknown / blocked）

1. 真实 Airway 原始 counts/metadata 未在本机或 bioserver 取得；ssh 超时，来源与 hash 不可独立核验。
2. R/Rscript 未安装；airway/DESeq2/apeglm/annotation 版本与可用性未验证。
3. GPL-3 许可文本与 Bioconductor 来源未找到 LICENSE/manifest 佐证。
4. production 64,102×8 维度与 ~cell+dex 配对设计仅来自契约声明，未以真实数据集独立确认（非目标）。

## 8. 下一步最小依赖（解锁 Phase 2/3 所需）

- 一个可达的 Airway 原始输入拷贝（counts matrix + colData/metadata），来源可声明并附 LICENSE。
- R≥4.x + airway + DESeq2 + apeglm + 注释包 的可复现环境（renv/conda 锁定版本）。
- 用本工具对原始输入做独立 sha256 + 维度核验，与 `airway-freeze.ts` 契约比对。
- bioserver 或等价归档目录的只读访问（或明确的本地归档路径）。

---
*本报告与 `he01-input-inventory.json` 均为 HE-01 独占交付物（Hermes）。未改动任何既有 Airway 契约代码或测试。*

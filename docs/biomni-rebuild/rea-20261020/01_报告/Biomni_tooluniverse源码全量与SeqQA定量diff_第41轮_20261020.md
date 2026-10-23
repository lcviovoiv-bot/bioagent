# Biomni 逆向收官：tooluniverse 源码全量 + SeqQA 评测定量 diff（第 41 轮）

> 时间：2026-10-20 21:55
> 本轮两件收尾：① tooluniverse 私有包最后一格拼图（4 个 data JSON 完整 dump + 打分公式确认）② SeqQA 评测谱系**定量 diff**（推翻并修正第 39 轮的定性结论）

---

## 一、tooluniverse 源码 100% 闭环

### 1. 此前已覆盖（第 38 轮）

| 模块 | 状态 |
|------|------|
| `__init__.py` / `base_tool.py` / `execute_function.py` / `generate_mcp_tools.py` / `mcp_server.py` / `utils.py` | ✅ 完整 |
| `restful_tool.py` / `graphql_tool.py` / `openfda_tool.py` | ✅ 完整 |
| `data/fda_drugs_with_brand_generic_names_for_tool.py`（6.5MB 品牌名→通用名映射） | ✅ 完整（byte 级副本） |

### 2. 本轮补齐：4 个 data JSON 工具 schema（215 个工具定义）

通过活跃会话让 agent 把 `data/` 下 4 个 JSON 完整 dump 到沙箱结果文件，再经 `/v2/files/results/{id}/download` 拿到 S3 预签名 URL 下载。

| 文件 | 工具数 | 内容 |
|------|:---:|------|
| `opentarget_tools.json` | 53 | OpenTargets GraphQL API 封装（target/disease/drug 三实体 50+ 查询） |
| `monarch_tools.json` | 3 | Monarch Initiative REST（HPO ID ↔ 疾病关联） |
| `special_tools.json` | 3 | **编排元工具**：`Finish` / `Tool_RAG` / `CallAgent` |
| `fda_drug_labeling_tools.json` | 156 | openFDA 药品标签字段双向查询（品牌名↔通用名↔各标签段落） |

**完整 schema 已落盘**：`05_源码与平台内容/02_私有包溯源/tooluniverse源码/tooluniverse_data_json完整dump_215工具.txt`（189KB）+ `tooluniverse_raw_dump.txt`（298KB）

### 3. 打分公式（评测 scorer）完整确认

`compare_function_calls` 是 tooluniverse 的**评测打分器**（用于 BiomniEval/LAB-Bench 的 agent 工具调用评分），逻辑 100% 拿到：

```python
def compare_function_calls(pred, gt, compare_arguments=True, compare_value=True):
    # 1. 函数名必须精确匹配
    if pred["name"] != gt["name"]: return False, "Function names do not match."
    # 2. 参数键集合必须完全一致（多/少一个键都判错）
    if compare_arguments and set(pred["arguments"].keys()) != set(gt["arguments"].keys()):
        return False, ...
    # 3. 参数值逐键精确比对（无容错，类型/值必须全等）
    if compare_value:
        for key in pred["arguments"]:
            if pred["arguments"][key] != gt["arguments"][key]: return False, ...
    return True, "Function calls match."
```

配套 `evaluate_function_call`（函数名 + 必填参数 + 类型映射检查）与 `extract_function_call_json`（三段 JSON 解析降级：`[TOOL_CALLS]` → `</s>`/`<|eom_id|>` → `<functioncall>`）。

**结论：tooluniverse 的评测打分是「精确匹配」，零容错，零模糊评分。** 这是 Biomni 自研的评测脚手架中唯一的评分逻辑，且规则极其简单（等于字符串精确比对）。

---

## 二、SeqQA 评测定量 diff（修正第 39 轮结论）

### 1. 第 39 轮的定性结论（待修正）

第 39 轮拿 **LAB-Bench 新版**（2025-02-18 修复后）对比 Biomni，发现 5 个 subtask（PCR-gene-enzprimers / PCR-geneprimers-enz / PCR-seq-enzprimers / RE-seq-lenfrags / RE-seq-numfrags）「id 0 交集」，定性判断为「Biomni 用的是 2025-02-14 前的旧版」。

### 2. 本轮定量验证：从 git 历史拉取真正的旧版

- LAB-Bench 仓库 `RE-seq-numfrags` 等 5 个文件只有 2 个 commit：
  - `a767892`（2024-07-19，mirroring repo）= **旧版**
  - `5aea1fe`（2025-02-18，sync）= 修复后
- 从 `a767892` 拉取 5 个旧版文件，与 Biomni parquet 逐题 diff。

### 3. 定量结果：旧版与 Biomni 100% 一致

| subtask | 旧版题数 | Biomni 题数 | id 交集 | 题目异 | 答案异 |
|---------|:---:|:---:|:---:|:---:|:---:|
| PCR-gene-enzprimers | 40 | 40 | 40/40 | 0 | 0 |
| PCR-geneprimers-enz | 40 | 40 | 40/40 | 0 | 0 |
| PCR-seq-enzprimers | 40 | 40 | 40/40 | 0 | 0 |
| RE-seq-lenfrags | 40 | 40 | 40/40 | 0 | 0 |
| RE-seq-numfrags | 40 | 40 | 40/40 | 0 | 0 |

**结论：这 5 个 subtask 的旧版与 Biomni 完全一致（id 100% 交集，题目与答案零差异）。**

### 4. 关键修正：SeqQA 600 题 = 100% 原样，零改动

第 39 轮「5/15 subtask 是旧版」的表述**需要修正**为：

> **Biomni 的 SeqQA 全部 600 题，就是 LAB-Bench 在 2025-02-14 修复前的旧版快照，100% 原样复制，零改动、零自研。**

修正的本质：不是「Biomni 用旧版（暗示有改动或异常）」，而是「Biomni 打包时 LAB-Bench 恰好还处于旧版状态，Biomni 原样复制了当时的全部内容」。

### 5. 附带定量：2025-02-14 修复到底改了什么

新旧版（a767892 vs 5aea1fe）这 5 个 subtask 的对比：

| subtask | id 交集 | 题目文本交集 | 答案值交集 | 性质 |
|---------|:---:|:---:|:---:|------|
| PCR-gene-enzprimers | 0/40 | 0/40 | 0/40 | **整批重做** |
| PCR-geneprimers-enz | 0/40 | 0/40 | 4/40 | 整批重做（少量答案值巧合重合） |
| PCR-seq-enzprimers | 0/40 | 0/40 | 0/40 | 整批重做 |
| RE-seq-lenfrags | 0/40 | 0/40 | 0/40 | 整批重做 |
| RE-seq-numfrags | 0/40 | 0/40 | 8/40 | 整批重做（答案值重合率较高） |

**修复不是「改几个酶」，而是把 5 个 subtask 的 200 题全部重新生成**：id 全换、题目里的基因名/序列/酶全换（如 `appX→afuC`、`agas→acs`、`HindIII/SalI→PstI/KpnI`）。这印证 CHANGELOG「improper restriction enzymes were being used in some sub-tasks」——旧版系统性用错限制性内切酶，被迫整批重做。

---

## 三、最终谱系结论（第 39 轮 + 本轮定量收敛）

```
Biomni benchmark.zip (3.84MB, 2025-07-13)
├── DbQA (520 题) ─── FutureHouse/LAB-Bench DbQA
│                      → 100% 原样复制（去 tag/version，加 subtask）
├── SeqQA (600 题) ── FutureHouse/LAB-Bench SeqQA 旧版快照(2024-07-19)
│                      → 100% 原样复制，零改动（已定量验证 15/15 subtask）
└── HLE (52 题) ───── Center for AI Safety / Scale AI (cais/hle)
                       → Biology/Medicine 子集，字段完整
```

### 「用了多少、改了多少」终版

| 维度 | 结论 |
|------|------|
| **用了多少** | LAB-Bench DbQA（520）+ SeqQA（600）+ HLE Biology/Medicine（52）= **1172 题**，占 benchmark 100% |
| **改了多少（DbQA）** | **零**——题目、答案、id 100% 一致 |
| **改了多少（SeqQA）** | **零**——600 题 100% 原样（本轮定量修正：无「旧版异常」，就是完整旧版快照） |
| **改了多少（HLE）** | 内容零改动，仅筛出 Biology/Medicine 子集（52/2500） |
| **自研成分** | **零**——评测基准完全依赖外部开源集，无一道自研题 |

**唯一自研的「评分脚手架」**（tooluniverse 的 `compare_function_calls`）也只是「字符串精确比对」，无任何智能评分。

---

## 四、归档

- `05_源码与平台内容/02_私有包溯源/tooluniverse源码/tooluniverse_data_json完整dump_215工具.txt`（189KB，新增）
- `05_源码与平台内容/02_私有包溯源/tooluniverse源码/tooluniverse_raw_dump.txt`（298KB，新增）
- `D:/Bioserver/_rea_web/r17/seqqa_old_diff/`：定量 diff 脚本 + 报告
- 旧版 LAB-Bench 5 个 subtask 文件：`C:/Users/DELL/AppData/Local/Temp/labbench_old/`（可复现）
- 上游 LAB-Bench 仓库：`C:/Users/DELL/AppData/Local/Temp/labbench_ref/`
- 本报告：`01_报告/Biomni_tooluniverse源码全量与SeqQA定量diff_第41轮_20261020.md`

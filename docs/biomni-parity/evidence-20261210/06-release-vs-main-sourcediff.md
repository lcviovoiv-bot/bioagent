# 06 · 发行版 vs main：源码级差异

> 全部结论基于本地两份完整快照对照：`repo/x/Biomni-0.0.8`（发行版）与 `repo/x/Biomni-main`（主线）。
> 总量由两条独立路径交叉验证：`git diff --no-index --numstat` 与 GitHub compare API，结果一致（104 文件 / +15,504 / −24）。

## 0. 先钉死"发行版"指什么

PyPI 上的 `biomni==0.0.8`（2025-10-27 上传，仍是唯一版本）与 git 标签 `v0.0.8` 的关系，我实测过：

| 比对项 | 结果 |
|---|---|
| 同路径文件内容差异 | **0 个文件**（122 个对照，逐一 `cmp`） |
| sdist 独有 | `PKG-INFO`、`biomni.egg-info/SOURCES.txt`、`setup.cfg` |
| tag 独有 | `docs/`、`tutorials/`、`.env.example`、`license_info.md` 等 22 个非包内文件 |

**结论：发行版与 `v0.0.8` 标签是同一份代码**，差异仅为打包元数据与未入包文档。所以下文用 tag 快照当发行版基线是可核的。
两个版本号都还是 `biomni/version.py: __version__ = "0.0.8"` —— **main 没有任何版本号增量**，这是可核性最大的断点。

## 1. 总量

| 指标 | 发行版 0.0.8 | main | 增量 |
|---|---|---|---|
| 仓库文件数 | 141 | 233 | +92（0 删除） |
| 变更文件数 | — | — | 104（92 新增 + 12 修改） |
| 代码行 | — | — | +15,504 / −24 |
| 工具条目 | 218（21 模块） | **224（22 模块）** | **+6** |

### 增量的构成（按行数）

| 类别 | 文件 | 新增行 | 占比 |
|---|---|---|---|
| 协议文本语料 `tool/protocols/**/*.txt` | 82 | 12,567 | **81.1%** |
| Python 代码 | 14 | 1,619 | 10.4% |
| `know_how` 文档（2 篇 md） | 2 | 642 | 4.1% |
| `know_how/resource` 数据（1 csv + 1 txt） | 2 | 560 | 3.6% |
| 教程 notebook | 1 | 84 | 0.5% |
| README | 1 | 27 | 0.2% |
| 配置（pyproject / pre-commit） | 2 | 5 | — |

**代码只占 10.4%。** 主线增长的是语料，不是引擎。

## 2. 六个代码改动，逐个定性

### 2.1 新增 `biomni/know_how/`（loader.py 348 行 + \_\_init\_\_ 9 行）

`KnowHowLoader` 扫 `know_how/*.md`，解析 `## Metadata` 块（Authors / Affiliations / Version / Last Updated / License / Commercial Use），产出 `documents` 字典与 `content_without_metadata`。

- 新增资源类目，**发行版完全无此概念**（`grep -rn "know_how"` 在 0.0.8 全空）
- 目录可用构造参数覆盖：`KnowHowLoader(know_how_dir=...)`
- 容错方式为"静默清零"：`glob` 无命中 → `documents={}`，只在 `a1.py` 打一行 `📚 Loaded 0 know-how documents`

### 2.2 新增 `biomni/tool/protocols.py`（305 行）+ `tool_description/protocols.py`（68 行）

4 个工具，即工具总量的 +4：

| 工具 | 数据来源 | 鉴权 |
|---|---|---|
| `search_protocols` | `https://www.protocols.io/api/v3/protocols` | 需 token |
| `get_protocol_details` | `.../api/v3/protocols/{id}` | 需 token |
| `list_local_protocols` | 包内 `biomni/tool/protocols/<source>/*.txt` | 无 |
| `read_local_protocol` | 同上 | 无 |

token 解析顺序：`PROTOCOLS_IO_ACCESS_TOKEN` → `BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN` → `BiomniConfig.protocols_io_access_token`，**无硬编码默认值**（源码注释明写 "no hardcoded defaults"），缺失时返回错误 dict 而非抛异常。

### 2.3 `biomni/model/retriever.py`（+47）

检索类目从 3 类扩到 4 类：`tools / data_lake / libraries / **know_how**`。响应格式串与解析正则都做了条件化拼接（`KNOW[-_]HOW:` 容忍连字符），空类别自动省略段落。这是**纯向后兼容扩展**：旧调用不传 `know_how` 时，prompt 与解析行为不变。

### 2.4 `biomni/agent/a1.py`（+130）

三件事：
1. `__init__` 里 `self.know_how_loader = KnowHowLoader()`，`commercial_mode=True` 时调 `_filter_know_how_for_commercial_mode()`
2. `_generate_system_prompt()` 新增 `know_how_docs` 参数，把文档**全文**写进 prompt
3. `_prepare_resources_for_retrieval()` 把 `know_how` 加入检索资源集，并回填命中文档全文

**构造签名未变**（`commercial_mode` 在 0.0.8 已存在），API 向后兼容。

### 2.5 `biomni/utils.py`（**+1 行**，但决定工具是否可见）

```python
 "lab_automation",
+ "protocols",
```

这一行把 `protocols` 加进 `module2api` 的扫描列表。没有它，`protocols.py` 里 4 个工具**不会进 ToolRegistry**。最小改动，最关键的一行。

### 2.6 `biomni/config.py`（+8）/ `biomni/llm.py`（+18）

- config：新增 `protocols_io_access_token` 字段 + 两个环境变量回退
- llm：Anthropic 分支新增兜底——若 `ANTHROPIC_API_KEY` 不在环境里，就
  `subprocess.run(["bash","-c","source ~/.bash_profile && echo $ANTHROPIC_API_KEY"])`
  然后写回 `os.environ`。**库代码里起 shell 读用户 profile**，异常被 `except Exception` 吞掉。Windows / 非 bash 环境下静默失效。

## 3. 会改变已有工具输出的两处修复（parity 关键）

这两处不是新增功能，是**同一函数、同一输入、结果不同**。

### 3.1 `analyze_fda_outcome_statistics`（pharmacology.py）

```python
- if result.get("patient", {}).get("patientdeath"):
+ if result.get("seriousnessdeath") == "1":
```

openFDA FAERS 记录把严重性标记放在**顶层** `seriousnessdeath / seriousnesslifethreatening / seriousnesshospitalization`，不在 `patient` 下。发行版取错路径 → `death_reports / life_threatening_reports / hospitalization_reports` **恒为 0**。主线修好后，同样输入会给出非零统计。

### 3.2 `query_openfda`（database.py，+19）

发行版签名有 `search_params / sort_params / count_params / skip_results`，文档还写了用例，但函数体**从未把它们拼进请求**；`search_params`/`count_params` 只在"至少给一个"的校验里出现过。等于：传了参数照样返回全量未过滤结果，且不报错。

主线补上参数拼装（含 `OR` 分组与 `AND` 连接），并新增 `tests/test_openfda_direct_parameters.py` 用 mock 断言 `params` 真的进了 `requests`。

**这两处意味着：拿 0.0.8 和 main 跑同一套夹具，FDA 相关结果必然不一致。**

### 3.3 顺带发现的存量坑（两版都有，本次未修）

AST 扫描"声明了但函数体从未引用"的形参，两版对照：

| 模块 | 未生效参数 | 状态 |
|---|---|---|
| `bioimaging` | `create_visualizations`（3 个 registration 函数）、`fixed_image`/`moving_image`（create_*_transform）、`transform`（register_images） | 两版都有，**未修** |
| `database` | `query_uniprot(max_results)`、`query_pubchem(max_results)` | 两版都有，**未修** |
| `database` | `query_openfda(sort_params, skip_results)` | **本次修了** |
| `pharmacology` | `query_drug_labels(sections)`、`query_drug_recalls(classification)` | 两版都有，**未修** |

对账本的含义：这些参数在 `tool_description` 里声明、Agent 会去填、但**结果与参数无关**。做行为对拍时不能把"参数传了"当作"参数生效了"。

## 4. 发行包会把新语料丢掉（实测）

`MANIFEST.in` 两版**完全相同**，只放行三类：

```
recursive-include biomni *.py
recursive-include biomni/tool/schema_db *.pkl
recursive-include biomni_env *.py *.sh *.yml *.yaml *.txt *.md *.json *.R
```

我用这套规则回放 0.0.8 的 sdist：预测 117 个文件，实际 120 个（多出的 3 个是 `docs/*.py` 与 `setup.cfg`），**0 个误判**，模型可信。同规则作用于 main：

| 项 | 结果 |
|---|---|
| 应入包文件 | 121 |
| `biomni/tool/protocols/**/*.txt` | **0 / 82** |
| `know_how` 入包内容 | 只有 `loader.py`、`__init__.py`，**无 md、无 resource** |

**即：任何 `pip install` 装到的都是"空知识库"** —— `KnowHowLoader` 加载 0 篇，`list_local_protocols()` 返回 `Protocols directory not found`。语料是仓内资产，不是发布资产。要用，只能从 git clone 或自己补 package-data。

## 5. 两条注入路径的差异（成本相关）

| 路径 | 条件 | 进 prompt 的内容 |
|---|---|---|
| `configure()` | 初始化时 | **全部** know-how 文档（22.1 KB 全文） |
| `go()` / `go_stream()` → `update_system_prompt_with_selected_resources()` | `use_tool_retriever=True`（默认） | **仅检索命中**的文档 |

默认配置下前者会被后者覆盖，所以稳态成本只按命中文档计。但 `BIOMNI_USE_TOOL_RETRIEVER=false` 时，`go()` 跳过检索分支，**那份 22 KB 全文就常驻每次调用**。

## 6. `commercial_mode` 过滤的真实覆盖

- 机制是**存量**（0.0.8 有 12 处引用，main 15 处，增量 3 处全在 know_how 过滤）
- 判定靠**字符串匹配**：`"❌" in commercial_use or "Not Allowed" in commercial_use or "Non-Commercial" in commercial_use`
- 现有 2 篇文档都是 `CC BY 4.0` + `Commercial Use: ✅ Allowed` → **当前过滤命中 0 篇，一条 Excluded 日志都不会打**

它是给未来投稿文档预留的闸门，不是当前生效的许可约束。

## 7. 收口：对 parity 的三个判断

1. **基线只能是 tag/发行版**。main 无版本号增量（仍是 0.0.8），且含 2 处会改输出的未发布修复 —— 拿 main 当"0.0.8 的行为"会直接错。
2. **账本要记两层**：工具层 218→224（+2 影像 / +4 协议），资源层 3→4 类（新增 know_how）。语料 82 篇协议 + 2 篇知识文档属于**资源**，不该折进工具数里充当"能力增长"。
3. **三条不可核点必须写进账本备注**：`protocols.io` 需外部 token（无 token 即降级）、`know_how` 语料不入包（pip 安装为空）、`query_openfda` 与 FDA 严重性统计两版结果不同。

## 附：复现命令

```bash
# 总量
git diff --no-index --numstat Biomni-0.0.8 Biomni-main

# 发行版一致性
cmp sdist/biomni-0.0.8/biomni/tool/database.py Biomni-0.0.8/biomni/tool/database.py

# 打包闸门回放
python -c "...manifest_scan..."   # 见 §4：对 0.0.8 回放 0 误判，仅漏 3 个非包内 .py

# 工具计数
grep -c '"required_parameters"' biomni/tool/tool_description/protocols.py   # 4
```

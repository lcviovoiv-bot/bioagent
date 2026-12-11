# 01 · GitHub 仓库增量（v0.0.8 → main）

## 目标与边界

- **问题**：开源仓库自上一个发行版以来做了什么，哪些是能力增量，哪些只是修补。
- **基线**：tag `v0.0.8`（2025-10-27 发布，PyPI 同步）。
- **终点**：`main` 分支，头提交 `77488682d7`（Merge PR #373，2026-11-16）。
- **方法**：`codeload` 拉两份完整快照逐文件比对，全部字段取自源码原文，不采信二手转述。
- **未做**：不运行仓库代码，不下载 11GB 数据湖，不调用任何外部 API。

## 一句话结论

**代码没有冻结，版本号冻结了。** 24 个提交、104 个文件变更、净增 92 个文件，能力面新增「Know-How 文档层」与「82 份湿实验协议库」两条主线，工具数 218 → 224；但 `biomni/version.py` 仍是 `0.0.8`，PyPI 也停在 2025-10-27 —— 用版本号无法区分「发行版」与「main」。

## 提交与文件账

| 指标 | 数值 | 取法 |
|---|---|---|
| ahead_by | 24 commits | `compare/v0.0.8...main` |
| 变更文件 | 104 | 同上 |
| 新增文件 / 删除文件 | 92 / 0 | 两份 tar 快照 `find` 差集 |
| 仓库文件总量 | 141 → 233 | 同上 |
| 首个提交 / 末个提交 | 2025-10-30 / 2026-11-16 | 同上 |

提交时间线只有三段，中间有 10 个月空档：

- **2025-10-30 ~ 11-13**：protocols.io 接入（PR #251）、know_how 模块（PR #252/#256）、Addgene/Thermo 协议入库
- **2025-12-08 ~ 2026-01-15**：ROI 图像工具（PR #266）、Gradio 版本兼容修复（PR #268）、protocols 数据库（PR #259）、pre-commit 升级
- **2026-11-14 ~ 11-16**：openFDA 参数与严重性统计修复（PR #372/#373，外部贡献者 rpinho）

## 增量一：Know-How 文档层（架构级）

新增包 `biomni/know_how/`：

```
know_how/__init__.py
know_how/loader.py                   348 行
know_how/sgRNA_design_guide.md       14.7 KB
know_how/single_cell_annotation.md    7.4 KB
know_how/resource/CRISPick_download_links.txt
know_how/resource/addgene_grna_sequences.csv
```

`KnowHowLoader` 扫目录下 `*.md`，从正文里解析元数据块（`_extract_metadata`），并生成一份 `content_without_metadata` 供注入上下文用；全大写的文件名（README/QUICK_START）被显式跳过，避免把说明文档当成知识文档。

**真正的架构变化在检索器**（`biomni/model/retriever.py`）：资源类目从 3 类扩到 4 类。

| 项 | v0.0.8 | main |
|---|---|---|
| `resources` 键 | `tools` / `data_lake` / `libraries` | 追加 `know_how` |
| 响应格式 | `TOOLS/DATA_LAKE/LIBRARIES` | 追加 `KNOW_HOW: [list of indices]` |
| 选择解析 | 3 个正则 | 追加 `KNOW_HOW` 正则 + 越界保护 `if i < len(...)` |

`agent/a1.py` 侧配套改了四处：构造时实例化加载器、把**全部**文档正文塞进初始 system prompt（注释原话：`This makes best practices always available, not just when retrieved`）、检索结果参与 prompt 组装、`has_custom_resources` 判定纳入 `know_how_formatted`。

## 增量二：协议库与 protocols.io（能力级）

- `biomni/tool/protocols.py`（305 行）+ `tool_description/protocols.py`（4 个工具）
- **新工具**：`search_protocols`（protocols.io API v3）、`get_protocol_details`、`list_local_protocols`、`read_local_protocol`
- **本地语料**：82 份 `.txt`，约 600 KB —— Addgene 48 份 / Thermo Fisher 34 份
- **鉴权**：`config.py` 新增 `protocols_io_access_token`，读 `PROTOCOLS_IO_ACCESS_TOKEN` 或 `BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN`

`a1.py` 新增一段 prompt 指令（原文节选）：要求模型用 `search_protocols()`、`advanced_web_search_claude()`、`list_local_protocols()`、`read_local_protocol()` 生成协议，并明确 **"ONLY include information found in these resources. Do not make up specifications, catalog numbers, or equipment details."** —— 这是抑制编造试剂货号的约束，不是普通功能描述。

## 增量三：工具面 +6

| 模块 | v0.0.8 | main | 新增 |
|---|---|---|---|
| pharmacology | 23 | 25 | `analyze_pixel_distribution`、`find_roi_from_image` |
| protocols | 0 | 4 | 上述 4 个 |
| **合计** | **218** | **224** | **+6** |

注意 `analyze_pixel_distribution` / `find_roi_from_image` 被放在 **pharmacology.py** 里（1774 行起），而 `bioimaging` 模块另有其文件 —— 这是上游的分类漂移，做 parity 对照时不能按模块名对齐，要按工具名。

## 增量四：商业许可门禁延伸到 Know-How

`commercial_mode` **不是新增功能**，v0.0.8 的 `config.py:43` 已有（环境变量 `BIOMNI_COMMERCIAL_MODE`）。增量是它现在也管 know_how：

```python
# a1.py:216
if commercial_mode:
    self._filter_know_how_for_commercial_mode()

# a1.py:876
if "❌" in commercial_use or "Not Allowed" in commercial_use or "Non-Commercial" in commercial_use:
    docs_to_remove.append(doc_id)
```

判定方式是**对元数据字符串做子串匹配**，不是结构化字段。当前随包的两份文档均为 `Commercial Use: ✅ Allowed`（License: CC BY 4.0），所以该过滤器**今天等于空转**；但机制已就位，任何标注非商用的文档会被静默剔除并打印 `⚠️ Excluded know-how ...`。

## 增量五：两处值得警惕的实现

1. **`llm.py` 从 `~/.bash_profile` 偷 API Key**
   ```python
   subprocess.run(["bash", "-c", "source ~/.bash_profile 2>/dev/null && echo $ANTHROPIC_API_KEY"], ...)
   ```
   Linux/macOS 可用，Windows 无效；`source` 会执行用户 profile 里的任意命令，在共享环境里属于风险面。

2. **README 与站点状态脱节**
   - `README.md:399` 仍写 `no-code web interface at biomni.stanford.edu` —— 该实例已于 2026-03-06 退役
   - `README.md:406` 仍写 `This release was frozen as of April 15 2025` —— 指发行包快照，容易被误读为「代码冻结」
   - 引用仍是 biorxiv 预印本，未更新到期刊版

## 环境侧：零变化

`env_desc.py` / `env_desc_cm.py` **逐字节未变**（24,049 / 25,144 字符），仍是 189 条 `data_lake_dict` + 113 条 `library_content_dict`。也就是说：新增 6 个工具与 4 类资源，**没有**同步进环境描述 prompt —— 新能力靠 know_how 注入与工具描述自注册生效，不靠 env_desc 列举。

## 对 parity 的直接含义

- **不能按版本号对齐**：`0.0.8` 同时指「PyPI 发行版」和「含 24 个未发布提交的 main」。
- **工具基线要按工具名建账**：224 个工具，新增 6 个，原有 218 个中 pharmacology 有 2 个被挪动。
- **资源类目是 4 个不是 3 个**：任何按 3 类资源实现的检索器都会漏掉 know_how。
- **commercial_mode 的语义边界变了**：从「过滤数据集」扩到「过滤数据集 + 过滤知识文档」，商业产品必须实现同一套元数据判定（哪怕是字符串匹配）。

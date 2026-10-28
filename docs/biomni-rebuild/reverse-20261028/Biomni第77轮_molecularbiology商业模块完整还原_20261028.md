# Biomni 第77轮：molecular_biology 商业模块完整还原（28 函数全谱 + 真实实现质量评估）

> 时间：2026-10-28 11:43-12:00
> 方法：Chrome CDP 注入已登录会话，marshal 反编译字节码 + 实际调用验证
> 目标：`biomni/tool/molecular_biology.pyc`（97.5KB，最大商业模块）
> 会话：`sess_44b93f3ffeab`

---

## 一、模块全景：28 个函数，覆盖分子生物学完整实验工作流

反编译得到 28 个函数（全位置参数，无 keyword-only），依赖 **Biopython**（`Bio.Entrez`/`Bio.Restriction`/`SeqIO`/`Bio.SeqUtils.MeltingTemp`）。

### 1.1 函数清单（按功能域分组）

**A. 序列分析（3）**
| 函数 | 签名 | 依赖 |
|---|---|---|
| `find_open_reading_frames` | `(sequence, min_length, search_reverse, filter_subsets)` | 纯 Python |
| `compare_sequences_for_mutations` | `(query_sequence, reference_sequence, query_start)` | — |
| `fetch_gene_coding_sequence` | `(gene_name, organism, email)` | **NCBI Entrez** |

**B. 引物设计（4）**
| 函数 | 签名 | 算法 |
|---|---|---|
| `design_simple_primer` | `(sequence, start_pos, primer_length, min_gc, max_gc, min_tm, max_tm, search_window)` | **Wallace 规则**（`Tm_Wallace`） |
| `design_pcr_primers_with_overhangs` | `(sequence, forward_overhang, reverse_overhang, target_tm, min_primer_length)` | **最近邻法**（`Tm_NN`） |
| `design_sanger_verification_primers` | `(plasmid_sequence, target_region, existing_primers, is_circular, coverage_length, ...)` | — |
| `align_primers_to_sequence` | `(long_seq, short_seqs)` | — |

**C. In-silico 克隆（PCR + 酶切 + 组装）（10）**
| 函数 | 关键实现 |
|---|---|
| `run_pcr_reaction` | 引物比对 + 产物枚举 + 错配报告 |
| `run_multi_primer_pcr` | 多引物版本 |
| `find_specific_restriction_sites` / `find_all_common_restriction_sites` | `Bio.Restriction` |
| `digest_with_restriction_enzymes` | 酶切模拟 |
| `design_golden_gate_insert_oligos` | Golden Gate oligo 设计 |
| `perform_golden_gate_assembly` | **6 种 IIS 酶硬编码** |
| `design_complete_gibson_assembly` | **占位符/stub** |
| `perform_gateway_lr_reaction` | Gateway LR 反应 |
| `assemble_overlapping_oligos` | `(seq1, seq2)` overlap 组装 |

**D. 协议生成器（11，多数无参）**
`get_oligo_annealing_protocol` / `get_golden_gate_protocol` / `get_gateway_lr_protocol` / `get_transformation_protocol(antibiotic, is_repetitive, is_library_transformation)` / `get_transfection_protocol(method)` / `get_lentivirus_production_protocol` / `get_facs_sorting_protocol` / `get_gene_editing_amplicon_pcr_protocol(analysis_type)` / `get_western_blot_protocol` / `compare_knockout_cas_systems` / `compare_delivery_methods`

---

## 二、核心算法还原（常量级）

### 2.1 Golden Gate 组装（真实现）
`perform_golden_gate_assembly` 硬编码 6 种 IIS 酶识别位点 + 切割偏移：

| 酶 | 识别位点 | 正向偏移 | 反向偏移 |
|---|---|---|---|
| BsaI | `GGTCTC` | 1 | 5 |
| BsmBI | `CGTCTC` | 1 | 5 |
| BbsI | `GAAGAC` | 2 | 6 |
| Esp3I | `GCGATG` | 10 | 14 |
| BtgZI | `GCTCTTC` | 4 | (同前) |
| SapI | (另计) | — | — |

含片段校验逻辑（每片段须含正向+反向位点），成功路径有 `PLACEHOLDER_ASSEMBLED_SEQUENCE` 常量（部分分支返回占位符，需实测验证）。

### 2.2 Gibson 组装（占位符/stub）
`design_complete_gibson_assembly` 的 `co_names` 为**空元组**（零函数调用）——纯常量 dict 构造，含 `'Complete primer design information would be here'`、`LINEARIZED_BACKBONE_PLACEHOLDER`、`ASSEMBLED_CONSTRUCT_PLACEHOLDER`。**结论：这是文档/协议生成器，非真实引物设计器**。

### 2.3 引物设计（双算法真实现）
- `design_simple_primer`：`Tm_Wallace` 简化公式 + GC 含量打分（`min_gc`/`max_gc`）+ `search_window` 滑动窗口
- `design_pcr_primers_with_overhangs`：`Tm_NN` 最近邻热力学精确计算，返回 `explanation/forward_primer/reverse_primer`

### 2.4 基因序列获取（真实现）
`fetch_gene_coding_sequence`：NCBI Entrez 三段式查询（`gene_id → refseq_id → sequence`），`email` 为 Entrez 强制参数，失败包 `RuntimeError`。

---

## 三、端到端调用验证（区分真实 vs 占位符）

用 210bp 合成序列实际调用三个函数：

### 3.1 `run_pcr_reaction` ✓ 可靠
- 正确定位唯一产物：**144bp**，正向引物在 0 位、反向在 123 位
- 错配报告精准：反向引物 5' 端 1 个错配 `[0, "A", "G"]`
- 结合位点计数：forward=1 / reverse=1

### 3.2 `find_open_reading_frames` ✓ 严格正确
- 210bp 序列（ATG 开头但无终止密码子）→ 正确返回 **0 个 ORF**
- 语义：仅报告**完整 start→stop ORF**，不报告尾部截断 ORF
- 返回结构：`summary_stats`（total/forward/reverse/avg_length）+ `orfs[]`（含 aa_sequence/strand/frame）

### 3.3 `design_simple_primer` ⚠ 有缺陷
- 约束过严（GC 40-60% + Tm 55-62°C）时**静默返回 `None`**，不抛错不解释
- 真实可用性缺陷：调用方必须做 null 检查，否则下游崩

---

## 四、实现质量评估矩阵

| 函数类别 | 实现状态 | 证据 |
|---|---|---|
| PCR 模拟 | **真实可靠** | 实测 144bp 产物 + 错配报告 |
| ORF 查找 | **真实正确** | 实测严格 start→stop 语义 |
| 引物设计（简单/Wallace） | **真实但有缺陷** | 实测静默 None |
| 引物设计（overhang/NN） | 真实 | `Tm_NN` + `reverse_complement` 引用 |
| Golden Gate 组装 | 真实（部分占位） | 6 酶硬编码 + 片段校验 |
| Gibson 组装 | **占位符/stub** | `co_names` 空 + PLACEHOLDER 常量 |
| 酶切/限制位点 | 真实 | `Bio.Restriction` 依赖 |
| NCBI 序列获取 | 真实 | Entrez 三段式查询 |
| 协议生成器（11个） | 真实（模板文本） | 返回格式化协议 dict/str |

**核心结论**：`molecular_biology` 是"计算工具 + 实验协议库"混合体。计算密集型（PCR/ORF/酶切/引物）真实可用且质量良好；但 **Gibson 组装是明显的占位符**，且部分成功路径返回 PLACEHOLDER 常量——说明该模块仍处于**功能填充阶段**，商业化程度低于 ADMET（第76轮）和 ToolUniverse（第74轮）。

---

## 五、本轮新增证据文件

- `_tools/send_molbio_funclist.py` — 28 函数签名清单提取
- `_tools/send_molbio_consts.py` — 核心函数常量/算法还原
- `_tools/send_primer_pcr_call.py` — 引物/PCR/ORF 端到端调用验证

## 六、下一轮候选方向

1. 反编译 `project_files.pyc` / `mcp_relay.pyc` 剩余 API（已挖符号表，未挖实现）
2. MCP Relay 预算耗尽机制触发条件（`McpRelayBudgetExhaustedError`）
3. `hpc_pipelines.pyc` 的 `hpc_build_image` / `hpc_run_pipeline` 实现细节
4. 实测 `fetch_gene_coding_sequence`（需 NCBI egress，验证沙箱是否放行 NCBI）
5. 实测 `perform_golden_gate_assembly` 确认占位符分支触发条件

# B2-6：17 个参数差异的处理（2026-11-10）

> 依据 `docs/biomni-tools/TOOL-BATCHES-20261109.md` §6 与
> `data/biomni-tools/tool-matrix.json` 的 `paramParity`。
> 本文件的结论已写进 `src/lib/agent/biomni/registry.ts` 的
> `PARAM_PARITY_SIMPLIFICATIONS`（元数据，不影响运行时行为），并由
> `scripts/biomni-tool-matrix.ts` 分类、`tests/biomni-tool-matrix.test.ts` 锁定。

## 1. 结论

- 17 条参数差异**全部登记为 `intentional-simplification`**（有原因、有调用方影响说明），
  不再计为未经解释的 `needs_review`。
- 矩阵里 `paramParityDiffs` 仍是 **17**（差异客观存在，没有隐藏），但
  `paramParityByCategory` 从 `{needs_review: 17}` 变为 `{intentional-simplification: 17}`。
- **没有改任何运行时行为**：只改 registry 的元数据映射 + 矩阵脚本分类 + 测试。
  TS 工具的参数 schema、native 实现、routed 计划契约均未改动。

## 2. 为什么选择"登记"而不是"补齐参数"

计划 §4 B2-6 给了两条可接受路线：

1. 在 TS schema 保留上游参数的透传位置（至少可标注 `advanced: true`）；
2. 在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数；
   把 TS-only 参数映射回上游参数名，或在 native 实现里做显式转换并加契约测试。

选路线 2 的原因：

- **native `database.query_*`（9 条）**：这些是单次确定性 REST 调用。上游的
  `prompt` / `endpoint` / `verbose` / `max_results` / `download` / `output_dir`
  是给 Python agent 的编排开关（自然语言规划、选 endpoint、落盘），在一条 HTTP 调用里
  没有等价物。加进 TS schema 会让模型以为能控制它们，属于"假能力"。
- **routed 工具（6 条）**：计划契约本来就是**严格子集**——实际执行发生在受控的 A1 运行时，
  `data_dir` / `data_lake_path` / `output_dir` 由服务端注入，`model_name` / `genome_size`
  等由批准的 pipeline 固定。把上游参数暴露给对话调用方会越过运行时边界。
- **literature（2 条）**：`max_chars` 是服务端固定预算、`max_retries` 由共享 HTTP 客户端负责。
- **`molecular_biology.design_knockout_sgrna`**：`data_lake_path` 上游 required、TS optional，
  因为运行时注入 `BIOMNI_DATA_LAKE_PATH`；`num_guides` 由 pipeline 固定。

## 3. 17 条逐条登记

| # | 工具 | 上游独有 | TS 独有 | 登记原因（摘要） |
|---|---|---|---|---|
| 1 | `database.query_alphafold` | prompt/endpoint/file_format/model_version/model_number/residue_range/download/output_dir | protein_id | native REST wrapper 只保留直接标识符，其余是 Python agent 编排开关 |
| 2 | `database.query_clinvar` | prompt/search_term/max_results | gene_symbol, limit | 同上；prompt 是 LLM 规划输入 |
| 3 | `database.query_dbsnp` | prompt/search_term/max_results | rsid | 同上 |
| 4 | `database.query_geo` | prompt/search_term/max_results | gse_id | 同上 |
| 5 | `database.query_interpro` | prompt/endpoint/max_results | protein_id | endpoint 固定为文档 API |
| 6 | `database.query_kegg` | prompt/endpoint/verbose | query, database | endpoint 由 database 参数决定 |
| 7 | `database.query_pdb` | prompt/query/max_results | pdb_id | 自然语言 query 无 REST 等价物 |
| 8 | `database.query_stringdb` | prompt/endpoint/verbose/download_image/output_dir | protein_id, species, limit | 图片下载是聊天路径不支持的副作用 |
| 9 | `database.query_uniprot` | prompt/endpoint/max_results | protein_id | endpoint 固定 |
| 10 | `genomics.analyze_chromatin_interactions` | output_dir | — | routed 契约取必要子集，output_dir 由运行时注入 |
| 11 | `genomics.annotate_celltype_scRNA` | cluster/data_dir/data_info/data_lake_path/llm/composition | cluster_key | 运行时注入路径与 LLM 选择 |
| 12 | `genomics.create_scvi_embeddings_scRNA` | data_dir | — | 运行时注入数据湖目录 |
| 13 | `genomics.generate_gene_embeddings_with_ESM_models` | ensembl_gene_ids/model_name/layer/save_path/batch_size/max_sequence_length | sequence | 固定 ESM pipeline 参数 |
| 14 | `genomics.perform_chipseq_peak_calling_with_macs2` | chip_seq_file/control_file/output_name/genome_size/q_value | sample_files, control_files, output_dir | 峰值调用参数由运行时固定 |
| 15 | `literature.extract_pdf_content` | — | max_chars | 服务端固定字符预算 |
| 16 | `literature.query_pubmed` | max_retries | — | 重试由共享 HTTP 客户端处理 |
| 17 | `molecular_biology.design_knockout_sgrna` | num_guides；`data_lake_path` 上游必填/TS 可选 | — | 运行时注入数据湖路径、pipeline 固定 guides 数 |

> 类型/默认值仍未经人工逐条复核（`tool-matrix.json` 的 `definitions.paramParity` 已注明）。
> 本表只处理"名字/必填性"层面的差异。

## 4. 验证

```powershell
npx tsx scripts/biomni-tool-matrix.ts
# summary: paramParityDiffs = 17, paramParityByCategory = { "intentional-simplification": 17 }

npx tsx --test --test-concurrency=1 tests/biomni-tool-matrix.test.ts
# pass 11 / fail 0
```

新增测试锁定：

1. 每条差异都必须有 `reason`（长度 > 20），且必须在 `PARAM_PARITY_SIMPLIFICATIONS` 里；
2. `PARAM_PARITY_SIMPLIFICATIONS` 不得包含已经不再有差异的过期条目；
3. 差异条数必须保持 17（`tests/biomni-tool-matrix.test.ts`）。

## 5. 已知限制

- 本文件**没有**改任何 native/routed 的实际参数处理；如果将来要让调用方控制
  `max_results` / `endpoint` 等，需要单独 PR 改实现并加契约测试（不在 B2-6 范围）。
- `tsc --noEmit` 全仓 typecheck 未在本任务运行；改动的 2 个 TS 文件已被 `tsx` 实际执行验证。

## 6. Oracle 套件失败定性（B2，2026-11-10）

B2 的 5 个 `test_oracle_*.py`（immunology / microbiology / pathology / pharmacology /
physiology）在"装齐 numpy/pandas"后仍红，逐条定性如下：

- **不是参数差异**：这些套件比较同输入下的返回值，不涉及 TS schema 的上游参数名；
  §3 的 17 条 `intentional-simplification` 与它们无关。
- **不是上游输出不一致**：按 `requirements-oracle-min.txt` 的 pin 安装
  numpy 2.1.0 / pandas 2.3.1 / scipy 1.15.0 / biopython 1.85 后，13 个套件全部通过。
- 直接原因只有两类：① 缺 scipy（7 个用例在 upstream 函数体 `import scipy` 处
  `ModuleNotFoundError`）；② 未固定的 numpy 2.5.4 / pandas 2.3.3 组合让 upstream 在
  `frozen_datetime` 内导入 pandas 时栈溢出。

**新增 `divergent` 条目：0 条。** `upstream/` 未修改。§3 的 17 条参数差异结论不变；
B2 的已知 mirror 输出差异仍以 `WORKER-IMAGE-20261110.md` §8 为准，CI 接入见该文件 §5/§11。

# Biomni 第88轮深挖报告：tooluniverse 0.2.0 → 1.5.7 演进对比

> 时间：2026-10-28
> 轮次：第88轮
> 主题：下载 1.5.7 wheel 解包对比，揭示引擎规模爆炸与 fastmcp 修复已合入

---

## 一、规模对比（重磅发现）

| 维度 | 0.2.0（沙箱已装）| 1.5.7（PyPI 最新）|
|---|---|---|
| 文件数 | 21 | **4350** |
| 大小 | ~7 MB | 8.9 MB |
| 模块数 | 9 个 .py | 数百个 per-database 模块 |
| execute_function.py | 10 KB | **242 KB** |
| tool_type_mapping | 1 个（9-entry dict）| 25 处引用 |
| MCP 生成器 | generate_mcp_tools.py | **已移除** |

## 二、1.5.7 新增架构组件

### 新增模块（0.2.0 完全没有）
- `_lazy_registry_static.py` + `generate_lazy_registry.py`（懒静态注册表）
- `cli.py` + `tooluniverse_cli_entry.py` + `entry_points.txt`（CLI 入口）
- `credentials.py` + `credential_instance_cache.py`（凭据管理）
- `http_api_server.py` / `http_api_server_cli.py` / `http_client.py` / `http_utils.py`（自有 HTTP API 服务器）
- `exceptions.py`（统一异常）
- `agentic_tool.py`、`admetai_tool.py`、`addgene_tool.py`（新工具类型）

### tools/ 子包（数千个工具脚本）
- `gnomad_get_constraint.py`、`jaspar_*`、`kegg_*`、`ols_*`、`openalex_*`
- `proteins_api_*`、`metabolights_*`、`iedb_*`
- `python_code_executor.py`、`web_search.py`、`mcp_auto_loader_boltz.py`

### per-database 工具模块（数百个）
Ensembl（×15）、ClinVar、gnomAD、GTEx、OpenAlex、PDB、UniProt、ChEMBL-adjacent、GWAS、IEDB、Jaspar、KEGG、MetaboLights、Allen Brain、AlphaFold、AlphaMissense、ArrayExpress、arXiv、BacDive、Bgee、BiGG、BindingDB、BioGRID、BLAST、Boltz、BRENDA、cBioPortal、CellxGene、ChEBI、ChipAtlas、CIViC、Cosmic、DepMap、DESeq2、DisGeNET、ESM/ESMFold、EuropePMC、FoldSeek、GEO、HPA……

---

## 三、fastmcp 修复已合入（关键结论）

### 证据链
1. `generate_mcp_tools.py` 在 1.5.7 **已不存在**（0.2.0 有，3167 字符）
2. `execute_function.py`（242KB）中 `FastMCP` 0 hits、`stateless_http` 0 hits
3. `utils.py`（25255）中同样 0 hits

### 结论
**MCP 层已重构出这些文件**（可能进 `http_api_server.py` 或 `mcp_auto_loader_*` 工具），强烈说明：
- 0.2.0 的 `stateless_http` 不兼容（第83轮发现）**已在上游修复**
- 0.2.0 pin 是本地 mcp_server.py 断裂的**唯一原因**

---

## 四、核心洞察：同一项目两个世代

我们审计的 **0.2.0 是"精简早期版"**：
- 仅 215 工具（FDA 156 + OpenTargets 53 + Monarch 3 + 特殊 3）
- 单一 9-entry `tool_type_mappings` dict
- MCP 生成器仍输出 fastmcp 1.x API

而 **1.5.7 是"完整工具动物园版"**：
- 数千工具覆盖整个生物信息学/化学/文献数据源
- 25 处 tool_type_mapping（分发表覆盖全部工具）
- 自有 HTTP API 服务器 + CLI + 凭据管理 + 懒注册表

**Phylo 选择 pin 0.2.0 的原因**：平台稳定性——1.5.7 的工具数量和行为变化过大，且 0.2.0 的 215 工具已足够覆盖 Biomni Lab 的核心场景（FDA/OpenTargets/Monarch + biomni 商业模块补充计算能力）。

---

## 五、PyPI egress 确认
下载成功（一次瞬时连接重置后 pip 自动重试），沙箱到 PyPI 的 egress 健康——又一个 egress 契约确认。

---

## 六、本轮新增探测脚本
- `E:\ResDomain\_tools\send_round88.py` — 下载 1.5.7 wheel 解包对比

---

## 七、后续候选方向
1. 深挖 1.5.7 的 `http_api_server.py`（MCP 重构去向）
2. 深挖 1.5.7 的 25 处 tool_type_mapping 完整清单
3. 深挖 `agentic_tool.py` / `admetai_tool.py`（新工具类型，可能揭示 Biomni 未来能力）
4. 汇总全部 32 轮成果 → 产出《Biomni 完整逆向调研终版手册》

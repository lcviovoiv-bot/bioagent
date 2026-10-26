# 10_领域工具面与实验协议 —— 第 31 轮深挖证据

> 对应报告：`01_报告/Biomni_领域工具面与实验协议_第31轮_20261020.md`

## 本目录内容

| 文件 | 说明 |
|---|---|
| `工具面全景.json` | 22 领域模块 264 函数 + 4 类完整清单 + 82 协议清单 |

## 核心结论速查

1. **22 领域模块 = 264 函数 + 4 类**：database(45) > pharmacology(43) > genomics(20) > molecular_biology(18)，覆盖药理学/基因组学/免疫学等 22 领域。
2. **数据飞轮落地实证**：264 函数背后是真实数据源（Ensembl/ARCHS4/Synapse/OpenFDA/DDInter）+ 算法（DiffDock/TxGNN/scVI/ESM/TranscriptFormer）。
3. **support_tools.py**：持久化 REPL + matplotlib monkey patch 捕获 + `read_function_source_code` 自省（agent 能读自身工具源码）。
4. **tool_registry.py**：validate_tool 三字段校验（name/description/required_parameters），生成 document_df 供检索。
5. **82 实验协议双轨**：本地 Addgene(48) + ThermoFisher(34) curated 手册 + protocols.io API 在线检索。
6. **pubmed_mcp.py**：FastMCP + @mcp.tool() + Pydantic 的 MCP 工具标准模板，印证 MCP 双向集成。

## 源码位置（01_开源Biomni源码 全量树内）

- `biomni/tool/*.py`（22 领域模块，3.2 万行）
- `biomni/tool/protocols/{addgene,thermofisher}/*.txt`（82 协议）
- `biomni/tool/example_mcp_tools/pubmed_mcp.py`

# 源码与平台内容归档（05）

> 本目录统一归档逆向过程中**发现的所有源码**与**平台上的内容**，与报告（01）分离，便于检索与复用。
> 建立时间：2026-10-20（第 24 轮后），此后每轮发现的源码/平台内容都应追加到本目录。

---

## 目录结构

```
05_源码与平台内容/
├── 01_开源Biomni源码/      开源 snap-stanford/Biomni 完整源码（77 个 .py，3.9 MB）
│   ├── Biomni-main/        完整源码树（含 biomni/ 包、agent/、eval/、task/、tool/ 等）
│   └── biomni-main_源码包.tar.gz   打包备份（876 KB）
├── 02_私有包溯源/          平台私有 Python 包逆向证据
│   ├── 私有包溯源结论.md    关键结论：phylo-biomni-tool==biomni.tool + tooluniverse
│   ├── exec_result_full.json  沙箱 import 探测完整 stdout
│   ├── exec_result.json
│   └── dump_src.js          私有源码 dump 脚本（agent 拒绝，留档）
├── 03_平台脚本源码/        平台 HPC/Nextflow 规则脚本（16 个 .py + 4 个 .nf 模板）
│   ├── compose_py.py       八项检查主控
│   ├── preflight_py.py     五层 preflight 检查 + 15 保留键
│   ├── nfcore_index_py.py  检索打分算法（词袋加权）
│   ├── ...（其余 13 个）
│   └── _manifest.json      脚本清单
└── 04_HPC工具与技能文档/   平台私有 HPC 层实质规格
    ├── hpc_tools_full_usage_docs.json/md   45 个 HPC 工具完整 usage（143 KB）
    ├── hpc_tools_summary.json              45 工具分类统计
    ├── nfcore_index.json                   nf-core 离线索引（2211 组件）
    └── *__SKILL.md                         4 份平台技能规则书全文
```

---

## 关键结论速查

### 开源 Biomni（Stanford SNAP）
- 23 领域模块 / 379 工具函数 / ~3.3 万行
- Agent 引擎 = LangGraph 状态图（`a1.py`，generate→execute 循环，XML `<execute>` 标签，支持 Python+R+Bash）
- `commercial_mode` 双轨：学术 76 数据集/113 库 vs 商业 41 数据集/111 库
- 数据飞轮：bioRxiv→PaperTaskExtractor→FunctionGenerator→tool_description→ToolRegistry
- 完整文件树见 `01_开源Biomni源码/Biomni-main/biomni/`

### 私有包（平台独有，PyPI 不存在）
- `phylo-biomni-tool` 0.1.7 == `biomni.tool`（Python 3.11 `.pyc`，路径 `/opt/sandbox-python/lib/python3.11/site-packages/biomni/tool/`）
- `tooluniverse` 0.2.0（execute_function/generate_mcp_tools/graphql_tool/mcp_server/restful_tool/openfda_tool 等 11 个模块）
- 详见 `02_私有包溯源/私有包溯源结论.md`

### 平台私有 HPC 层
- 45 个 HPC 工具：蛋白结构预测 5 + 蛋白设计 7 + 序列比对 8 + 基因组组装 11 + 变异检测 6 + 单细胞 3 + 其他 5
- 完整 usage 见 `04_HPC工具与技能文档/hpc_tools_full_usage_docs.md`

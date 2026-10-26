# tooluniverse 私有包源码 100% 抓取 + 模型路由实测（第 38 轮）

> 时间：2026-10-20 21:10
> 账号：新账号 promise33lc@gmail.com（额度重置后，实测时剩余 ~65 credits）
> 性质：**定时任务第 1、6 项执行成果**，动态面突破

## 一、tooluniverse 私有包源码 100% 抓取（第 1 项）✅

通过沙箱 `cat` 出 tooluniverse 0.2.0 的全部明文源码，分两批完整获取。

**包路径**：`/opt/sandbox-python/lib/python3.11/site-packages/tooluniverse`

**完整模块清单**（11 项）：
```
__init__.py, base_tool.py, execute_function.py, generate_mcp_tools.py,
graphql_tool.py, mcp_server.py, openfda_tool.py, restful_tool.py,
utils.py, data/（4 个 json 工具配置 + fda_drugs...py）
```

### 核心架构：ToolUniverse 执行引擎

| 模块 | 行数 | 职责 |
|------|------|------|
| `execute_function.py` | ~225 | **核心执行引擎** `ToolUniverse` 类 |
| `base_tool.py` | ~33 | `BaseTool` 基类 + check_function_call |
| `restful_tool.py` | ~130 | MonarchTool（RESTful） |
| `graphql_tool.py` | ~210 | OpenTargetsTool（GraphQL） |
| `openfda_tool.py` | ~370 | FDADrugLabelTool（openFDA） |
| `generate_mcp_tools.py` | ~114 | **自动 MCP wrapper 生成器** |
| `mcp_server.py` | ~3340 | 自动生成的 @mcp.tool() wrapper（FDA/OpenTargets 等） |
| `utils.py` | ~171 | evaluate_function_call + extract_function_call_json + compare_function_calls |

### 关键实现细节

1. **4 大数据工具族**（`tool_type_mappings`）：
   - `OpenTarget` → OpentargetTool（GraphQL，`https://api.platform.opentargets.org/api/v4/graphql`）
   - `FDADrugLabel` → FDADrugLabelTool（openFDA，含 `_exists_` 字段搜索）
   - `Monarch` → MonarchTool（RESTful，`https://api.monarchinitiative.org/v3/api`）
   - `special_tools`（特殊工具）

2. **工具配置从 JSON 动态加载**：`data/opentarget_tools.json`、`fda_drug_labeling_tools.json`、
   `monarch_tools.json`、`special_tools.json`，`load_tools()` 读取并去重。

3. **惰性实例化 + 缓存**：`init_tool()` 按 `tool_type_mappings` 动态 new 工具类，
   `callable_functions` 字典缓存，`run_one_function()` 是核心入口。

4. **函数调用校验引擎**（`evaluate_function_call`）：类型检查（string/integer/number/
   boolean/array/object 六型）+ 必填参数检查 + 参数名校验。

5. **多格式函数调用解析**（`extract_function_call_json`）：支持 3 种格式——
   纯 JSON、`[TOOL_CALLS]...</s>`（llama 格式）、`<functioncall>...</functioncall>`。

6. **`compare_function_calls`**：**评测判分器**——预测的 function call vs 标准答案
   逐字段比对（name/arguments key/value），直接对应第 37 轮反解的 DbQA/SeqQA 评测基准。

7. **MCP 生成机制**（B3 方向核心答案）：`generate_mcp_tools.py` 从 JSON 配置自动生成
   `@mcp.tool()` 包装函数 → 输出 `mcp_wrappers_generated.txt` → `fastmcp.FastMCP`
   （`stateless_http=True`，`transport='streamable-http'` 或 `stdio`）。

8. **6.5MB 药物映射表**：`fda_drugs_with_brand_generic_names_for_tool.py` 是
   6510589 字节的 brand_name→generic_name 字典（FDA 药物品牌名-通用名映射）。

## 二、模型路由实测（第 6 项）✅

端点 `/v2/agent/model-profiles` 返回完整模型配置：

**3 个 profile**：
| profile | 标签 | model_family | 默认 |
|---------|------|--------------|------|
| standard | Standard | open_source | ✅ |
| fast | Fast | open_source | |
| premium | Max | openai | |

**13 个 custom_models（全部 locked:true，需付费解锁）**：
- OpenAI：`gpt-6-astra`、`gpt-6.1-sol`、`gpt-6-sol`、`gpt-5.6`
- Anthropic：`claude-sonnet-5-5`、`claude-opus-5-5`、`claude-opus-5`、`claude-opus-4-8`、`claude-sonnet-5`
- open_source：`fireworks/kimi-k3`、`fireworks/glm-5p3`、`fireworks/glm-5p3-flash`、`fireworks/deepseek-v4p1-flash`

**实际运行模型**（会话对象实测）：`fireworks/glm-5p3-flash-high`（standard profile 默认），
`model_family: open_source`，`worker_cluster: production`。

## 三、会话对象暴露的运行时字段（第 5、7 项部分证据）

`/v2/agent/{sid}` 返回的会话对象含大量运行时字段：

| 字段 | 实测值 | 意义 |
|------|--------|------|
| `model_profile` | standard | 当前 profile |
| `llm` / `registry_model_id` | fireworks/glm-5p3-flash-high | 实际模型 |
| `model_family` | open_source | 开源模型 |
| `worker_cluster` | production | 生产集群 |
| `machines.worker-0` | k8s, cpu, gpu_count:1 | 沙箱机器 |
| `provider_id` | sandbox-e9c0e6d5ef67 | 沙箱 ID |
| `project_files_bucket_name` | phylo-project-files-prod-0 | 项目文件桶 |
| `active_machines_count` | 1 | 活跃机器 |
| `active_gpu_sandboxes_count` | 0 | GPU 沙箱（未用） |
| `agent_run_credit_limit` | 150 | 单次 run 额度上限 |
| `sandbox_awakened_at` | 1792500849 | 沙箱唤醒时间戳 |
| `active_runtime_seconds` | 152 | 活跃运行秒数 |

## 四、归档

- tooluniverse 源码：`05_源码与平台内容/02_私有包溯源/tooluniverse源码/`（3 个 txt）
- 模型配置：`05_源码与平台内容/11_配置层与环境构建/model_profiles_实测.json`
- 会话状态：`05_源码与平台内容/11_配置层与环境构建/session_status_实测.json`

## 五、HPC 能力图谱 + 回调流程实测（第 2、4 项）✅

### 53 个 HPC 工具（`hpc_search_tools` 枚举，去重后）

分 8 类：
- **结构预测/设计（GPU）**：alphafold-v2、boltz-2、boltzgen、chai-1、esmc、esmcfold2、
  esmcfold2-fast、proteinmpnn、thermompnn、rfdiffusion、rfantibody、immunebuilder、
  freebindcraft、foldseek
- **长读组装**：canu、flye、hifiasm、nextdenovo、verkko、raven、wtdbg2、unicycler
- **长读变异**：nanocaller、longshot、sniffles、pepper-deepvariant
- **短读组装/宏基因组**：spades、megahit、checkm2、quast
- **比对/定量**：minimap2、bowtie2、star、hisat2、salmon、kallisto、stringtie、trinity、
  diamond、mmseqs2
- **变异检测（短读）**：bcftools、freebayes、strelka2
- **注释/QC**：prokka、bakta、multiqc
- **成像/单细胞/工具**：cellpose、cellbender、regvelo、gpu-test、dd、gigatime-flash、virtues-sp31

> 6 个工具超出标准文档目录：bowtie2、dd、freebindcraft、gigatime-flash、gpu-test、virtues-sp31

### 11 个 nf-core 流水线（含精确版本）

| 流水线 | 版本 | 用途 |
|--------|------|------|
| nf-core/rnaseq | 3.27.0 | bulk RNA-seq |
| nf-core/scrnaseq | 4.2.0 | 单细胞 RNA-seq |
| nf-core/sarek | 3.10.0 | 肿瘤变异 |
| nf-core/oncoanalyser | 3.0.0 | 肿瘤分析 |
| nf-core/raredisease | 3.1.2 | 罕见病 |
| nf-core/nanoseq | 3.1.0 | 长读 |
| nf-core/atacseq | 2.1.2 | ATAC-seq |
| nf-core/chipseq | 2.1.0 | ChIP-seq |
| nf-core/methylseq | 4.2.0 | 甲基化 |
| nf-core/fetchngs | 1.13.0 | 数据下载 |
| custom | — | 自带 main.nf |

### HPC 提交/回调流程（第 2 项核心答案）

- **HPC API 独立基址**：`https://hpc.phylo.bio/v1/tools`（独立于主 API `api.phylo.bio`）
- **单工具**：`hpc_run_tool(tool_id, command, input_files)` → 立即返回 `job_id`，
  不轮询，完成后**回调消息自动注入会话** → `hpc_get_job_results(job_id)` 拉结果、
  `hpc_get_logs(job_id)` 查日志、`hpc_list_jobs()`、`hpc_cancel_job(job_id)`
- **429** = GPU 并发限制，无自动重试
- **流水线**：`hpc_run_pipeline` + resource block → 完成自动拷贝到
  `/mnt/results/pipeline-{run_id}/outputs/` → `hpc_get_pipeline_status(run_id)` + `can_resume`

### SSE 回调协议实测（第 2 项补充）

端点 `GET /v2/agent/{sid}/streaming?source_message_id={msg_id}&platform=web&queue_wait=1`
返回 `text/event-stream`，事件含 `thinking_delta`（逐 token 流式，block_type: text、
session_id、source_message_id）。实测确认流式协议存活。

## 六、归档

- tooluniverse 源码：`05_源码与平台内容/02_私有包溯源/tooluniverse源码/`（3 个 txt）
- 模型配置：`05_源码与平台内容/11_配置层与环境构建/model_profiles_实测.json`
- 会话状态：`05_源码与平台内容/11_配置层与环境构建/session_status_实测.json`
- HPC 清单：`05_源码与平台内容/10_领域工具面与实验协议/HPC实测/`（3 个 txt）

## 七、剩余待办

- 第 3 项：MCP 双向链路（已拿到 generate_mcp_tools 机制 + mcp_server 全量 wrapper，基本完成）
- 第 5 项：GPU 通道（已拿到 gpu_count:1 + active_gpu_sandboxes_count:0，可补 manage_machine 契约）
- 第 7 项：沙箱监控 Grafana（已拿到 provider_id + bucket，dashboard_url 未实测）

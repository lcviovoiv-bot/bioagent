# Biomni 逆向：主 Agent 类纠偏 + 配置层与环境构建体系（第 33 轮）

> 日期：2026-10-20
> 性质：纯静态源码分析，零额度消耗
> 源码位置：`Biomni-main/`（开源源码已落地桌面）

---

## 一、重大纠偏：真正的主 Agent 是 react.py（不是 a1.py）

第 29 轮我把 `a1.py`（3001 行）当作"核心推理循环"精读了，但本轮从 `DETAILS.md` 确认：**`a1.py` 是"experimental/auxiliary"（实验性/辅助），真正的主 ReAct agent 是 `react.py`（465 行）**。两者是并行的两套实现：

| 维度 | react.py（主） | a1.py（实验） |
|---|---|---|
| 定位 | 主 ReAct agent，`biomni.agent.react` | 实验性/辅助 |
| 推理范式 | LangGraph + langchain 标准 ReAct | 自研 XML 三标签（think/execute/solution） |
| 递归上限 | `recursion_limit: 50` | `recursion_limit: 500` |
| 扩展机制 | plan/reflect/data_lake/library_access 四开关 | self_critic/test_time_scale_round |
| 工具检索 | prompt_based_retrieval（ToolRetriever） | prompt_based_retrieval（同款） |
| 结果格式化 | `result_formatting`（evaluateGPT 提取结构化输出） | XML `<solution>` 标签 |

### react.py 的 configure 四开关（提示词工程核心）

- `plan`：让 agent 先写"Research Plan and Status"（高层计划/已完成步骤/每步结论），可修订
- `reflect`：每轮工具调用后强制"reflection"（反思当前状态、错误原因、如何 debug）
- `data_lake`：注入数据湖清单（`data_lake_dict` 描述）
- `library_access`：注入软件库清单（`library_content_dict` 描述）
- 组合出 4 种模式：基础 / plan / reflect / plan+reflect

### go 主循环（真正执行流）

```
go(prompt)
  → 若 use_tool_retriever:
      收集 tools + data_lake + libraries 三类资源
      → retriever.prompt_based_retrieval(prompt, resources, llm)
      → 动态选工具，强制补回 run_python_repl
      → 重建 agent
  → app.stream(messages, recursion_limit=50)
  → 返回 log + 最后一条消息内容
```

### result_formatting（结构化输出提取）

用 `evaluateGPT`（ChatPromptTemplate + `with_structured_output(output_class)`）从 agent 的完整历史 `log` 里按 `task_intention` 提取结构化结果——这是评测时把自由文本回答转成可判分 JSON 的关键。

---

## 二、llm.py：8 源模型工厂 + 自动路由（深化 C8）

`get_llm()` 支持 **8 种模型源**，并实现**模型名自动检测路由**：

| 源 | 触发条件 | 底层 |
|---|---|---|
| OpenAI | `gpt-` 前缀 | ChatOpenAI |
| AzureOpenAI | `azure-` 前缀 | AzureChatOpenAI |
| Anthropic | `claude-` 前缀 | ChatAnthropic（max_tokens=8192） |
| Ollama | llama/mistral/qwen/gemma/phi/deepseek 或含 `/` | ChatOllama |
| Gemini | `gemini-` 前缀 | ChatOpenAI（base_url 指向 google） |
| Bedrock | `anthropic.claude-`/`amazon.titan-` 等 | ChatBedrock |
| Groq | 含 `groq` | ChatOpenAI（api.groq.com） |
| Custom | 指定 base_url（如 SGLang） | ChatOpenAI |

**关键细节**：
- 默认模型 `claude-3-5-sonnet-20241022`，默认 temperature 0.7
- **gpt-5 强制走 Responses API**：代码专门 subclass 丢弃 `stop`/`temperature` 字段，避免 400 错误（`_ChatOpenAIResponsesNoStop`）
- Anthropic API key 从 `~/.bash_profile` 兜底加载

> 这印证第 28 轮 C8：前端默认 `fireworks/glm-5p3`，开源层 `get_llm` 工厂是这套多源路由的"本地版"，平台云端则是 Fireworks 托管 GLM。

---

## 三、PaperTaskExtractor = 数据飞轮真正实现

第 29 轮我在 biorxiv_scripts 里提到数据飞轮，但**真正实现类在 `agent/env_collection.py`**：

```
PaperTaskExtractor(base_agent)
  ├── process_paper(paper_text) → 分块处理
  ├── _process_chunk(chunk) → 单块提取任务
  ├── _consolidate_tasks(chunk_results) → 合并去重
  ├── go(paper_text) → 主入口
  └── save_results(results, path) → 落盘
```

完整数据飞轮闭环（补全）：
```
bioRxiv PDF → extract_biorxiv_tasks.py
  → PaperTaskExtractor（env_collection.py，默认 claude-3-haiku）
  → tasks/databases/software 三 CSV
  → generate_function.py → 工具函数
  → ToolRegistry → 注入 agent
```

---

## 四、cli_tools_config.json：7 个外部 CLI 生物信息学工具

平台环境构建体系（`biomni_env/`）会自动安装 7 个外部命令行工具：

| 工具 | 用途 | 版本命令 |
|---|---|---|
| PLINK 2.0 | 全基因组关联分析 | `--version` |
| IQ-TREE | 最大似然系统发育 | `--version` |
| GCTA | 全基因组复杂性状分析 | — |
| BWA | 短读比对 | — |
| FastTree | 近似最大似然进化树 | `-help` |
| MUSCLE | 多序列比对 | `-version` |
| HOMER | motif 发现/NGS 分析 | `-h` |

每个含完整下载 URL（linux/macos_intel/macos_arm64 三平台）、binary_path、version_command，由 `install_cli_tools.sh` 自动下载/编译/验证。

> 这补齐了"平台工具面"的最后一块：除了 264 个 Python 函数 + 45 个 HPC 工具 + 82 协议，还有这 7 个本地 CLI 工具作为底层支撑。

---

## 五、环境构建体系全貌（biomni_env/）

```
biomni_env/
  ├── environment.yml / bio_env.yml / bio_env_py310.yml / fixed_env.yml  # conda 环境
  ├── r_packages.yml + install_r_packages.R  # R 包
  ├── cli_tools_config.json + install_cli_tools.sh  # CLI 工具（7个）
  ├── setup.sh / setup_path.sh  # 主安装脚本 + PATH 配置
  └── new_software_v008.sh  # 新增软件脚本
```

---

## 六、本轮纠偏总结

| 之前误判 | 本轮纠正 |
|---|---|
| a1.py 是核心推理循环 | **react.py 才是主 agent**，a1.py 是实验性 |
| schema_db 33 个（我说对，DETAILS 旧快照写 25） | 实际 33 pkl 确认无误 |
| tool_description 22 个（我说对，DETAILS 写 18） | 实际 22 确认无误 |
| 数据飞轮在 biorxiv_scripts | **真正实现类是 env_collection.PaperTaskExtractor** |
| 模型路由只在云端 | **开源层 get_llm 有 8 源自动路由工厂** |

---

## 七、归档

- 报告：本文件
- 补充证据待归档：`cli_tools_config.json`、`mcp_integration.md`（完整 MCP 官方文档 348 行）、`llm.py`、`react.py`、`env_collection.py` 源码已在开源源码树内

# snap-stanford/Biomni @ 77488682d7f687486742a19f5177a1ea37cfb698（2026-11-16T15:20:25Z，branch=main）

> 取证方式：`GET /repos/snap-stanford/Biomni` → default_branch=`main`；`GET /commits/main` → sha `77488682d7f687486742a19f5177a1ea37cfb698`（commit date 2026-11-16T15:20:25Z，标题 `Merge pull request #373 from rpinho/fix-openfda-direct-params`）。源码用 `codeload.github.com/.../tar.gz/77488682...` 取到 `E:/tmp/biomni-swarm-20261125/src/`，下文所有 `path:line` 均在该 SHA 下成立。仓库 257 个 tree 条目、234 个 blob、无 `.github/`（无 CI 工作流）。

## 1 执行入口与主循环（path:line + 步骤列表）

唯一入口是 **`A1` 类**（`biomni/agent/a1.py:56`），构造时 `__init__` 末尾调用 `self.configure()`（`biomni/agent/a1.py:223`）。用户调用 **`A1.go(prompt)`**（`biomni/agent/a1.py:1759`），流式版 `go_stream()`（`:1791`）。

主循环**不是手写 while**，而是一张 LangGraph `StateGraph`（`configure()` = `biomni/agent/a1.py:1289`）：

| 步骤 | 位置 | 说明 |
|---|---|---|
| 建系统提示词 | `a1.py:1289-1378` + 模板 `a1.py:1098-1143` | `_generate_system_prompt`（`:898`）拼装：角色+计划清单要求（`:1102-1119`）+ `<execute>/<solution>` 二选一协议（`:1124`、`:1130`）+ 全量工具字典 `textify_api_dict(tool_desc)`（`:1266`）+ data lake 清单（`:1230`）+ 软件库清单（`:1237-1238`）；可选用 `use_tool_retriever` 先在 `_prepare_resources_for_retrieval`（`:1646`）里检索，再 `update_system_prompt_with_selected_resources`（`:1829`）改写提示词 |
| 调 LLM | `generate` 节点 `a1.py:1381`，`self.llm.invoke(messages)` `a1.py:1390` | 每轮重新 `[SystemMessage(system_prompt)] + state["messages"]`（`:1389`）；`get_llm(..., stop_sequences=["</execute>","</solution>"])`（`:197-204`） |
| 解析动作 | `a1.py:1413-1444` | 正则抽 `<think>` / `<execute>` / `<solution>`（`:1423-1425`）；缺失闭合标签自动补（`:1415-1420`）；OpenAI 模型额外提醒（`:1387`）；`next_step` 决定路由（`:1438-1444`） |
| 执行 | `execute` 节点 `a1.py:1471-1553` | 按前缀分派：`#!R` → `run_r_code`（`:1492`），`#!BASH`/`#!CLI` → `run_bash_script`（`:1505/:1509`），否则 `run_python_repl`（`:1517`），均包在 `run_with_timeout(..., timeout=self.timeout_seconds)`（`:1482/:1492/:1505/:1517`） |
| 结果回填 | `a1.py:1521-1551` | 超 10 000 字符截断（`:1521-1525`）；抓 matplotlib 图存 `_execution_results`（`:1531-1548`）；以 **`AIMessage(content="<observation>…</observation>")`** 追加到 messages（`:1550-1551`）——即把观察伪装成 AI 消息，而不是 ToolMessage |
| 判断结束 | `routing_function` `a1.py:1555-1566` | `next_step=="end"` → `END`；`"execute"`→execute；`"generate"`→generate（自循环） |
| 图装配 | `a1.py:1607-1641` | `START→generate`，`execute→generate`（`:1637-1638`），`MemorySaver` 作 checkpointer（`:1642-1643`） |

**结束条件（三种，无显式步数计数器）**：
1. 模型输出 `<solution>` → `state["next_step"]="end"`（`a1.py:1438-1439`）→ `END`；
2. 连续解析失败 ≥2 次（消息里含 "There are no tags"）→ 强制 end 并追加终止说明（`a1.py:1447-1454`）；
3. LangGraph 的硬上限 `config={"recursion_limit": 500, ...}`（`a1.py:1774`，`go_stream` 同 `:1811`；Gradio 里 `:2700`）——这是**图步数**上限（约 250 轮 generate/execute），不是业务语义的 max_steps。
   另有 `self_critic` 可选路径：`configure(self_critic=True, test_time_scale_round=N)` 增加 `self_critic` 节点（`a1.py:1579-1604`），用 `critic_count < test_time_scale_round` 做"自我批评重生成"（`:1580-1602`），这是**同一智能体的重试**，不是第二个 agent。
   另一份**遗留**实现 `biomni/agent/react.py`（`class react`，ReAct + `plan`/`reflect` 提示开关 `react.py:168`、`recursion_limit: 50` `react.py:438`），不是 `A1` 的调用路径，属并行老代码。

**产物落盘**：仅 `save_conversation_history(filepath, ..., save_pdf=True)`（`a1.py:2061`）把 log 渲染成 markdown→PDF（`_generate_markdown_content` `:2139`、`_convert_markdown_to_pdf` `:2506`）。主循环内部**不写任何任务级 artifact 目录/清单**；`A1.go()` 只返回 `(self.log, message.content)`（`a1.py:1789`）。

## 2 工具注册与执行

- **清单来源 = 静态 Python 字典，不是装饰器也不是 JSON Schema 文件**。`read_module2api()`（`biomni/utils.py:845-877`）按 22 个硬编码模块名 `import biomni.tool.tool_description.<field>` 并取其 `module.description` 列表；`module2api` 在 `a1.py:195` 注入。每个条目形如 `{"name","description","required_parameters","optional_parameters"}`（样例 `biomni/tool/tool_description/genomics.py:1-40`）。实现函数在 `biomni/tool/<同名模块>.py`。当前该 SHA 共 **224 个工具**（22 个描述文件；`database.py` 40、`pharmacology.py` 25、`genomics.py` 19…）。
- **`ToolRegistry`**（`biomni/tool/tool_registry.py:6`）只是在 `use_tool_retriever=True` 时把 `module2api` 扁平化成列表供检索：`__init__:11-18`、`register_tool:24`、`validate_tool:32`（要求 `name/description/required_parameters`）、`save_registry/load_registry`（pickle，`:79-89`）。**它不负责执行**。
- **执行方式 = 让模型写代码，再由宿主 exec**，没有 OpenAI function-calling 派发、没有 `tool_name→callable` 路由：
  - Python：`run_python_repl`（`biomni/tool/support_tools.py:13`）→ `exec(command, _persistent_namespace)`（`support_tools.py:31`），`_persistent_namespace` 是**跨轮持久字典**（`support_tools.py:7`），所以上一轮的变量下一轮还在。
  - R：`run_r_code`（`utils.py:25-53`，`subprocess.run(["Rscript", temp_file])`）。
  - Bash/CLI：`run_bash_script`（`utils.py:56+`，`subprocess`，`shell=True` 语义）。
  - MCP：`add_mcp(config_path)`（`a1.py:350`，stdio server 发现 + `sync_tool_wrapper` `:415-423`）、`create_mcp_server`（`:1995`）反向把 Biomni 暴露成 MCP server。
- **超时**：`run_with_timeout`（`utils.py:183-241`）用**线程 + `queue`**，超时后 `ctypes.pythonapi.PyThreadState_SetAsyncExc(..., SystemExit)` 强杀（`utils.py:220-232`），返回字符串 `"ERROR: Code execution timed out after {timeout} seconds..."`（`utils.py:235`）。默认 600 s（`biomni/config.py:33` `timeout_seconds: int = 600`，可 `BIOMNI_TIMEOUT_SECONDS` 覆盖 `config.py:62`）。
- **错误回传**：Python 异常被捕获成字符串 `f"Error: {str(e)}"`（`support_tools.py:38`）；其它失败 `"Error in execution: {result}"`（`utils.py:240`）。这些字符串原样进入 `<observation>` 回给模型（`a1.py:1550`），模型自行决定重试——**主循环没有重试策略/退避**（`grep -i "retry|tenacity|backoff"` 仅命中个别工具内部，如 `database.py:2883` BLAST、`literature.py:151` 检索改写）。
- **沙箱：无**。`README.md:405` 原文自认："Currently, Biomni executes LLM-generated code with full system privileges… use in isolated/sandboxed environments." 仓库内 `docker` 只出现在 DiffDock 工具（`biomni/tool/pharmacology.py:29-75`）和 MCP 文档（`docs/mcp_integration.md:22`），与 agent 执行隔离无关。

## 3 多智能体 / Swarm / 计划：**公开仓库不含任何 Swarm 调度器、子智能体、计划审批或成员间产物交接**

检索范围：整个 tarball（`biomni/**`、`tests/**`、`docs/**`、`tutorials/**`、`*.md`、`*.ipynb`、`*.rst`，排除 `biomni/tool/protocols/**` 的 100+ 协议 txt 语料），大小写不敏感。

| 关键词 | 命中数 | 命中位置与性质 |
|---|---|---|
| `swarm` | **0** | — |
| `subagent` / `sub-agent` / `child_agent` | **0 / 0 / 0** | — |
| `handoff` / `supervisor` / `multi-agent` / `multi_agent` | **0 / 0 / 0 / 0** | — |
| `delegate` | 2 | 仅在文档字符串：`a1.py:2258`、`a1.py:2518`，指"方法内部转调另一个函数"，非 agent 委派 |
| `orchestrat` | 4 | 全部是宣传/描述性文字：`DETAILS.md:18`、`:32`、`:180`（"langgraph for workflow graph orchestration"）、`biomni/tool/cancer_biology.py:967`（CNVkit workflow） |
| `plan`（词边界，`.py`） | 16，**全部在 `biomni/agent/`** | `a1.py:1102-1119` 是**提示词要求模型自己写 checklist**；`react.py:168/192-213` 是 `plan=True/False` 的提示词开关。`biomni/tool|eval|task` 中 0 命中；无 `Planner` 类、无 plan 对象、无 plan 状态字段（`AgentState` 仅 `messages` + `next_step`，`a1.py:51-54`） |

**结论**：
- 没有 Swarm 调度器（无 coordinator/scheduler/queue/worker 概念）、没有子智能体创建（唯一的"子进程"是 `multiprocessing` 跑超时，`react.py:7` 导入 `Process, Queue`；`a1.py` 中无并发，`grep concurrent.futures|ThreadPool|asyncio.gather` 在 `biomni/agent`、`biomni/eval` 均为 0）。
- 没有计划审批机制：plan 只存在于提示词里（模型自述 checklist），代码侧不解析、不校验、不 gate。
- 没有成员间产物交接：无共享黑板/消息总线/artifact 契约；`self_critic` 的"反馈"是**同一个 llm 对自己历史**再问一遍（`a1.py:1583-1598`），不是第二个 agent 的产物。
- 能力最接近"多轮自省"的只有两处：`self_critic` 节点（`a1.py:1579`）与 `test_time_scale_round` 重试；单次 run 内所有轮次共享一个持久 REPL 命名空间（`support_tools.py:7`）。

## 4 测试覆盖

`tests/` 只有 **2 个文件、2 个 `unittest.TestCase`、9 个用例**，全部是 **OpenFDA 单个工具的离线回归测试**（用 `patch("requests.sessions.Session.request")` 造 HTTP 响应）：

- `tests/test_fda_outcome_statistics.py`（60 行）`FDAOutcomeStatisticsTest`
  - `test_public_summary_includes_all_three_outcomes`（验证 Deaths / Life-threatening / Hospitalizations 三项计数与百分比，`assertIn("- Deaths: 1 (33.3%)")`）
  - `test_missing_flags_do_not_count`
  - `test_counts_reports_rather_than_reactions`（按 report 计数而非 reaction）
- `tests/test_openfda_direct_parameters.py`（60 行）`OpenFDADirectParametersTest`
  - `test_documented_drug_search`、`test_list_terms_and_multiple_fields`、`test_documented_count_query`、`test_sort_and_pagination`、`test_no_options_preserves_default_query`、`test_full_url_with_existing_search_is_preserved`（校验 `search/count/sort/skip` 参数拼装与默认 URL `https://api.fda.gov/drug/event.json?limit=100`）

**没有**：多轮工具调用/图路由测试、`<execute>/<solution>` 解析测试、超时与失败重试测试、`run_python_repl` 持久命名空间测试、artifact（markdown/PDF）落盘测试、MCP 集成测试、`A1.go()` 端到端测试。也没有 CI：仓库无 `.github/`；`pyproject.toml:32` 反而有 `exclude = ["test*", "tutorials*"]`（针对 lint/格式化）。唯一"集成形态"的验证是 notebook：`tutorials/biomni_101.ipynb`、`tutorials/examples/*.ipynb`、`tutorials/examples/expose_biomni_server/test_mcp_server.py`（脚本，不在 `tests/`）。

## 5 不能从仓库推出的东西

README 原话（`README.md:406`）：
> "This release was frozen as of April 15 2025, so it differs from the current web platform."

配套警告（`README.md:405`）："Biomni executes LLM-generated code with full system privileges… The agent can access files, network, and system commands."

因此仓库**推不出**（托管平台侧能力，源码零证据）：
- **排队/调度/并发**：无 job queue、无 worker pool、无 lease/心跳/超时回收（`recursion_limit` 是图步数，不是排队）；单 run 是同步 `for s in self.app.stream(...)`（`a1.py:1780`）。
- **租约/多租户隔离**：`thread_id` 被硬编码为 `42`（`a1.py:1774`），`MemorySaver` 进程内内存（`:1642`），无 session 存储、无鉴权/配额。
- **计费/用量统计**：无 token 计数、无 cost 记账、无 rate-limit 逻辑（`llm.py`、`config.py` 全无）。
- **数据库/持久化**：无 ORM/迁移；`ToolRegistry.save_registry` 是 pickle 文件（`tool_registry.py:79`），data lake 走 S3 公开桶下载（`a1.py:168-189`）。
- **沙箱/权限**：代码在宿主进程内 `exec`（`support_tools.py:31`），无容器、无 seccomp、无文件系统白名单。
- **平台级评测/回归**：`biomni/eval/biomni_eval1.py`（433 实例 benchmark 的跑分脚本，`:267 main`）与 `biomni/task/*` 是离线评测脚手架，不含线上 trace/回放/审计。
- **Web UI 的富交互**：仅有 Gradio demo `launch_gradio_demo`（`a1.py:2627`），与 `biomni.stanford.edu` 不是同一实现。

## 6 对 BioAgent 的含义（哪些能直接对齐上游、哪些必须自建）

**可直接对齐（照抄语义，成本低）**
1. **动作协议**：`<execute>/<solution>` 二选一 + 缺标签自动补齐 + "连续 2 次解析失败即终止"（`a1.py:1413-1454`）——这是比 function-calling 更省 schema 的路线，A1 worker 的解析器可以直接对齐；`stop_sequences=["</execute>","</solution>"]`（`:199`）也要对齐，否则模型会续写。
2. **工具清单形态**：`tool_description/*.py` 的 `description` 列表 + `textify_api_dict` 渲染进系统提示词（`utils.py:845`、`a1.py:1266`）——若 BioAgent 要复用 Biomni 的 224 个工具，可直接吃这批 dict（字段 `name/description/required_parameters/optional_parameters`），无需重写成 OpenAPI。
3. **执行语义**：持久 REPL 命名空间（`support_tools.py:7,31`）+ 10 000 字符截断（`a1.py:1521`）+ `run_with_timeout` 的超时文案（`utils.py:235`）。注意其线程 + `PyThreadState_SetAsyncExc` 的强杀**不可靠**（源码注释自认 `:207-209`），BioAgent 若要硬超时应改成子进程/容器。
4. **自我批评**：`self_critic` + `test_time_scale_round`（`a1.py:1579-1604`）可作为 A1 worker 的"单机内重试"原语，但它是**同一 agent 重生成**，不能替代多角色。

**必须自建（上游完全没有，且上游 README 明说与线上平台不同）**
1. **Swarm / 多智能体编排**：成员注册、任务分发、成员间产物交接、冲突合并——上游 0 证据（第 3 节）。BioAgent 的 swarm 层是纯自研，不要声称"对齐 Biomni 的 swarm"。
2. **计划（plan）作为一等对象**：上游只有"让模型在文本里写 checklist"（`a1.py:1102-1119`），无结构化 plan、无审批、无重规划判定。要做 plan 审批/DAG，需要自己定义 schema 与状态机。
3. **执行隔离与安全**：上游明确无沙箱（`README.md:405`）。BioAgent 生产必须自建容器/nsjail + 网络与文件白名单 + 资源配额；不能沿用 `exec` 在宿主进程。
4. **超时/重试/幂等的可靠性层**：上游主循环无重试、超时靠线程强杀（不可靠）、无 checkpoint 恢复语义（`MemorySaver` 仅内存，`thread_id=42` 写死）。BioAgent 需要自己的 lease + 心跳 + 断点续跑 + 失败重放。
5. **产物与可观测性**：上游只有"对话 PDF"（`a1.py:2061`），无结构化 artifact 契约、无步骤级 trace、无 token/成本计量。BioAgent 的产物落盘、审计、计费全部自建。
6. **测试基线**：上游 9 个用例只覆盖 OpenFDA 工具（第 4 节），**不能**把 Biomni 的测试当作 A1 worker 的回归保障；多轮工具调用/失败重试/落盘三类测试需在 BioAgent 侧新建。

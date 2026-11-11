# A1 上游内核正式化（WP3，2026-11-09）

- 仓库/分支：`cursor/wp3-kernel-formalize-20261109`，基线 `ed1cc6e6`（生产分支 `origin/feat/biomni-a1-strict-20261105`）。
- 依据：#496 手册 `docs/biomni-1to1-agent-handoff-20261109.md` §WP3（`git show origin/main:...`，本 worktree 读的是该文件）。
- 本文件只描述**本 worktree 内已核实的事实**；生产主机状态引用既有文档并明确标注“文档证据、未复跑”。
- 代码改动只做“透传 + 调用点”，不重写上游 `A1`。`services/biomni-worker/` 属安全审查路径，见 §10。

---

## 1. 结论摘要

| # | 目标（#496 WP3） | 结果 |
|---|---|---|
| 1 | 构造参数 `use_tool_retriever` / `timeout_seconds` / `commercial_mode` 透传 | ✅ 已透传；kernel env 显式控制，默认值有据（§4.1） |
| 2 | `A1.configure(self_critic=..., test_time_scale_round=...)` | ✅ `_build_agent` 构造后显式调用 `configure()`（`a1_kernel_adapter.py:564-567`） |
| 3 | `commercial_mode` 下保持上游 `_filter_know_how_for_commercial_mode` | ✅ 只传 `commercial_mode=True`，过滤由上游 `a1.py:224-225, 884-904` 自己完成，未复制逻辑 |
| 4 | 会话导出 `save_conversation_history` | ✅ 调用点已补（`a1_kernel_adapter.py:612-637, 878-881`），env 开关、失败不影响回合 |
| 5 | `add_tool`/`add_mcp`/`add_data`/`add_software` + `list_*`/`remove_*` | ✅ 2026-11-10（B4）：`add_data`/`add_software`/`add_tool` + `list_custom_*`/`remove_custom_*` 已由 `kernel_extensions.py` 校验后直接调用上游方法（§14）；`add_mcp` 由 WP7-c step 2 接线（§13）。A5-b 另用 `agent.add_data()` 注册本轮输入文件（§15） |
| 6 | `go_stream` 作为唯一事件源 | ⚠️ 未采用：现实现直接驱动 `agent.app.stream`（原因与证据见 §3 G8、§11） |
| 7 | 正式 systemd unit / 健康检查 / 日志轮转 / 重启策略 / 监控 | ✅ `deploy/a1-kernel/` 草案（未安装、未部署、未重启任何服务） |

验证：`test_rpc.py` 24/24 通过；新增 11 个不依赖上游运行时的 Python 测试（adapter 8 + server 3）连同同套件的既有用例共 15 例全过；需要 langgraph/langchain/pandas 的完整套件未跑（原因见 §9）。

---

## 2. 现状（基线 `ed1cc6e6` 的真实代码路径）

### 2.1 上游 `A1`（`upstream/biomni`）

| 事实 | 位置 |
|---|---|
| 构造参数：`path, llm, source, use_tool_retriever, timeout_seconds, base_url, api_key, commercial_mode, expected_data_lake_files` | `upstream/biomni/biomni/agent/a1.py:57-68` |
| 参数为 `None` 时取 `default_config`（即 `biomni/config.py`） | `a1.py:83-98` |
| `commercial_mode` 决定导入 `env_desc_cm` 还是 `env_desc` | `a1.py:100-113` |
| `commercial_mode=True` 时在 `__init__` 内调用 `_filter_know_how_for_commercial_mode()` | `a1.py:224-225`；过滤器本体 `884-904` |
| `self.timeout_seconds = timeout_seconds`，`execute` 节点用它做执行超时 | `a1.py:230, 1479-1500` |
| `__init__` 末尾调用 `self.configure()`（无参） | `a1.py:231` |
| `configure(self_critic=False, test_time_scale_round=0)`；`self_critic` 才会加 `self_critic` 图节点 | `a1.py:1297-1306, 1621-1636` |
| `go_stream(prompt)` 是 generator，只 yield `{"output": pretty_print(message)}` | `a1.py:1799-1836` |
| `save_conversation_history(filepath, include_images=True, save_pdf=True)`，只写 PDF；用 `signal.SIGALRM` 做 60s 超时 | `a1.py:2069-2145`；PDF 转换 `upstream/biomni/biomni/utils.py:1922-…` |
| 扩展接口：`add_tool` `233`、`add_mcp` `358`（`StdioServerParameters` 起本地子进程）、`add_data` `684`、`add_software` `785`；`list_custom_tools` `611`、`list_custom_data` `745`、`list_custom_software` `844`；`remove_custom_tool` `622`、`remove_custom_data` `756`、`remove_custom_software` `855` | `a1.py` 对应行 |
| `path` 参数最终变成 `<path>/biomni_data`；`expected_data_lake_files=None` 会从 S3 拉整个 data lake + benchmark | `a1.py:159-202` |

### 2.2 `biomni/config.py`（`default_config` 默认值来源）

| 字段 | 默认 | 行 | 上游 env 覆盖（`__post_init__`） |
|---|---|---|---|
| `path` | `"./data"` | 32 | `BIOMNI_PATH` / `BIOMNI_DATA_PATH`（59-60） |
| `timeout_seconds` | `600` | 33 | `BIOMNI_TIMEOUT_SECONDS`（61-62） |
| `llm` | `"claude-sonnet-4-5"` | 36 | `BIOMNI_LLM` / `BIOMNI_LLM_MODEL`（63-64） |
| `temperature` | `0.7` | 37 | `BIOMNI_TEMPERATURE`（69-70） |
| `use_tool_retriever` | `True` | 40 | `BIOMNI_USE_TOOL_RETRIEVER`（65-66） |
| `commercial_mode` | `False` | 43 | `BIOMNI_COMMERCIAL_MODE`（67-68） |
| `base_url` | `None` | 46 | `BIOMNI_CUSTOM_BASE_URL`（71-72） |
| `api_key` | `None` | 47 | `BIOMNI_CUSTOM_API_KEY`（73-74） |
| `source` | `None` | 50 | `BIOMNI_SOURCE`（75-76） |
| 全局实例 | `default_config = BiomniConfig()` | 99 | — |

> 顺带核实到一个上游潜在缺陷（不影响本内核，因为模型是注入的）：`biomni/llm.py:38` 在 `config is not None and model is None` 时读取 `config.llm_model`，而 `BiomniConfig` 的字段名是 `llm`（`config.py:36`）。只要调用方传了 `model` 就不会触发；本 worktree 未修改上游。

### 2.3 worker 侧内核（本分支改动前的基线）

| 事实 | 位置（基线 `ed1cc6e6`） |
|---|---|
| `_build_agent` 只传 `path/llm/use_tool_retriever=False/timeout_seconds/expected_data_lake_files=[]` | `services/biomni-worker/a1_kernel_adapter.py:457-470`（`use_tool_retriever=False` 在 465 行硬编码） |
| 未传 `commercial_mode`，未调用带参 `configure()` | 同上 |
| 未调用 `save_conversation_history` | 全文无调用 |
| `run_turn` 自己驱动 `agent.app.stream` 并从 AIMessage 映射事件，绕过 `go_stream` | `a1_kernel_adapter.py:512-526, 659-735` |
| `KernelServerConfig` 有 `default_timeout_seconds`，但路由实际用 `contract` 里硬编码的 600 | `a1_kernel_server.py:60-96`；`a1_kernel_contract.py:116`；handler `a1_kernel_server.py:560, 578, 605` |
| 健康检查只有 `/healthz`（无鉴权） | `a1_kernel_server.py:466-468`（基线行号） |
| 原型 unit：`Restart=on-failure`、`RestartSec=2`、**未 enable**、无 StartLimit/无健康检查定时器 | `services/biomni-worker/a1_kernel_proto.service:1-23` |
| 部署脚本只做“装文件 + restart + 等 healthz” | `scripts/a1-kernel-proto-deploy.sh:75-88` |

### 2.4 生产部署现状（文档证据，未复跑）

- `docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md`：GCP `biomni-a1`，`a1-kernel-proto.service` 临时 unit、**not enabled**、`127.0.0.1:18796`、脚本模型。
- `docs/biomni-rebuild/a1-kernel-production-20261106.md`：后续已切生产形状——kernel env 含 `BIOGENIUS_A1_KERNEL=upstream`、`BIOGENIUS_A1_KERNEL_EXECUTOR=http`、`BIOMNI_A1_KERNEL_PROVIDER=deepseek`；**“系统服务已 enable，开机自启”**；nginx 8443 增加 `/v1/chat/a1/kernel/` 反代；health 返回 `{"status":"ok","kernel":"upstream","mode":"biomni-a1-kernel-provider"}`。
- 本次**没有 SSH/生产只读核查**，以上只能算 `文档证据 / confidence=inferred`。真实 systemd 状态、journald 配置、token 轮换周期均未复核 → 见 §12。

---

## 3. 现状差距表

状态：✅ 本分支已闭环；⚠️ 部分/有意保留；⛔ 未做（有明确理由或依赖）。

| ID | #496 WP3 要求 | 基线状态（证据） | 本分支动作 | 状态 |
|---|---|---|---|---|
| G1 | 构造参数 `use_tool_retriever` | 硬编码 `False`（adapter:465），无 env，无解释 | 新增 `KernelAgentOptions`（adapter:155 起），`_build_agent` 显式传参（558） | ✅ |
| G2 | 构造参数 `commercial_mode` | 未传 → 只能靠 `BIOMNI_COMMERCIAL_MODE` 隐式生效，无 kernel 控制、无测试 | 显式传参（adapter:558），kernel env 控制 | ✅ |
| G3 | 构造参数 `timeout_seconds` | per-turn 已传；但 `KernelServerConfig.default_timeout_seconds` 解析后**未使用**（contract 硬编码 600） | `validate_turn_request(..., default_timeout_seconds=…)`（contract:107 起），handler 传 config（server:572-575） | ✅ |
| G4 | `configure(self_critic, test_time_scale_round)` | 从未带参调用；self-critic 完全不可达 | 构造后显式 `configure()`（adapter:564-567） | ✅ |
| G5 | `commercial_mode` 下 know-how 过滤 | 过滤逻辑只在上游；基线无显式触发路径 | 由 G2 触发，上游自己过滤（a1.py:224-225），未复制 | ✅ |
| G6 | 会话导出 `save_conversation_history` | 无调用点 | `_export_conversation`（adapter:612-637）+ 完成回合调用（878-881）+ 结果字段 | ✅ |
| G7 | `add_tool/add_mcp/add_data/add_software` + `list_*/remove_*` | 未接线 | `add_mcp` 已由 WP7-c step 2 接线（`mcp_config.py` 闸门 + 上游 `add_mcp`，见 §13）；`add_tool`/`add_data`/`add_software` + `list_*`/`remove_*` 由 B4 接线（`kernel_extensions.py` + `_apply_extensions_to_agent`，见 §14）；A5-b 用 `add_data` 注册每轮输入（§15） | ✅ |
| G8 | `go_stream` 是唯一事件源 | 现实现绕过它，直接消费 `app.stream(stream_mode="values")` | 保留现状并记录原因（见下） | ⚠️ |
| G9 | 正式 systemd unit | 只有原型 unit（on-failure/2s/未 enable） | `deploy/a1-kernel/a1-kernel.service` 草案 | ✅（草案） |
| G10 | 健康检查 | 只有手工 `curl /healthz` + 部署脚本 30 次轮询 | `healthcheck-a1-kernel.sh` + oneshot unit + 每分钟 timer | ✅（草案） |
| G11 | 日志轮转 | 无显式配置；job 走 journald 默认 | unit 显式 `StandardOutput=journal` + `SyslogIdentifier`；文件模式给了 `logrotate-a1-kernel.conf` | ✅（草案） |
| G12 | 监控 | 无 metrics/告警接入 | 健康检查 timer 失败态 + journald 标识作为接入点；metrics 端点仍未做 | ⚠️ |
| G13 | 重启策略 | `Restart=on-failure`、`RestartSec=2`、无 StartLimit | `Restart=always`、`RestartSec=5`、`StartLimitIntervalSec=300`、`StartLimitBurst=5` | ✅（草案） |
| G14 | 第二个 provider 故障切换 | 无 | 未做：选型等 U2（#496 明示） | ⛔ |
| G15 | 持久化 / 重放 | `TurnStore` 纯内存，有界 64（proto 文档 Gaps#3） | 未做：属独立工作包；unit 注释说明重启会丢在途回合 | ⛔ |
| G16 | `BIOMNI_TEMPERATURE` 等生成参数 | provider 模型硬编码 `temperature=0.0`（server:285） | 未做：属 WP2/模型策略；记录在 §4.3 | ⛔ |

### G8 为什么没有改成 `go_stream`

`go_stream` 只 yield `{"output": out}`，`out` 是 `pretty_print(message)` 的结果，**不是**结构化消息；而现有 SSE 契约（`a1_kernel_contract.map_kernel_event`）需要区分 `think/execute/observation/solution/parse_error` 并把 `execute.code` 原样送出。若改用 `go_stream`，就必须再解析 `out` 字符串才能还原事件——等于把上游已经解析过的东西重新解析一遍，属于“重写上游逻辑”，且会丢掉 `raw` 消息（WP5 的 raw 直出依赖 `a1_kernel_adapter.py` 的 `raw` 字段；基线在 672-673 / 702-703 行，本分支后为 810 / 840 行）。

现状是：**图还是上游的图**（`agent.app.stream` 是上游 LangGraph 实例）、解析还是上游的解析（`_THINK/_SOLUTION` 正则与上游标签一致）、执行还是上游 `run_with_timeout` 被替换的沙箱回调；adapter 只做“事件投影”。这一点与 #496 WP3-5 的字面要求有出入，作为 ⚠️ 留档，建议在 WP5 raw 渲染定稿后评估是否让 `go_stream` 携带结构化事件（需要上游改动，不在本分支）。

---

## 4. 配置透传映射表（上游参数 → 环境变量 → default_config 默认值）

优先级：**kernel env > 上游 `BIOMNI_*` env > `biomni/config.py` `default_config`**。本内核**总是**给 `A1` 传显式值，所以上游 `BIOMNI_*` 覆盖对已透传字段不再生效（这是有意行为：内核必须跨主机确定性）。新增 env 的解析在 `a1_kernel_adapter.py:183-215`，服务端在 `a1_kernel_server.py:74-102`。

### 4.1 `A1.__init__` 构造参数

| 上游参数 | `default_config` 默认（config.py 行） | 上游 env | kernel env | kernel 默认 | 传递位置 | 说明 |
|---|---|---|---|---|---|---|
| `path` | `"./data"`（32） | `BIOMNI_PATH` / `BIOMNI_DATA_PATH` | `BIOGENIUS_A1_KERNEL_WORK_DIR` | 未设 → 每回合临时目录；生产 `/var/lib/biomni-kernel` | server:252 → adapter `run_turn(work_dir=…)`；`_build_agent` 传 `path=`（adapter:554） | 上游内部再拼 `/biomni_data`（a1.py:202） |
| `llm` | `"claude-sonnet-4-5"`（36） | `BIOMNI_LLM` / `BIOMNI_LLM_MODEL` | `DEEPSEEK_MODEL` / `BIOMNI_LLM` | `deepseek-chat`（server:274 构造） | `get_llm` 被 monkeypatch 注入现成 LLM 对象（adapter:550） | A1 里 `llm` 字符串只是占位，真实模型由 provider 决定 |
| `source` | `None`（50） | `BIOMNI_SOURCE` | —（不适用） | — | 不调用上游 `get_llm`，source 不参与 | provider 由 `langchain_openai.ChatOpenAI` 直接构造 |
| `use_tool_retriever` | `True`（40） | `BIOMNI_USE_TOOL_RETRIEVER` | `BIOGENIUS_A1_KERNEL_USE_TOOL_RETRIEVER` | **`false`（有意偏离上游默认）** | `_build_agent`（adapter:556） | 打开会构造 `ToolRetriever()`（加载 embedding，a1.py:216-218），不在已验证路径内；需实测后再开 |
| `timeout_seconds` | `600`（33） | `BIOMNI_TIMEOUT_SECONDS` | `BIOMNI_A1_KERNEL_TIMEOUT_SECONDS`（服务端兜底）+ 请求 `timeoutSeconds`（每回合） | `600`；每回合 1..3600，客户端值优先 | 服务端 `default_timeout_seconds`（server:80-86）→ handler（572-575）→ `run_turn(timeout_seconds=…)` → `_build_agent`（557） → `A1.timeout_seconds` → `execute`（a1.py:1490） | TS 侧每次都会发 `ceil(BIOGENIUS_A1_KERNEL_TIMEOUT_MS/1000)`（transport:336-337），所以 env 兜底只对非 TS 客户端生效 |
| `base_url` | `None`（46） | `BIOMNI_CUSTOM_BASE_URL` | `DEEPSEEK_BASE_URL` / `BIOMNI_CUSTOM_BASE_URL` | `https://api.deepseek.com` | provider 构造（server:275） | 与 A1 构造参数解耦（模型是注入的） |
| `api_key` | `None`（47） | `BIOMNI_CUSTOM_API_KEY` | `DEEPSEEK_API_KEY` / `LLM_API_KEY` / `BIOMNI_CUSTOM_API_KEY` | 无 → 启动失败（fail closed） | provider 构造（server:272-274）；真实值在 `secrets.env` | 从不日志、不回显 |
| `commercial_mode` | `False`（43） | `BIOMNI_COMMERCIAL_MODE` | `BIOGENIUS_A1_KERNEL_COMMERCIAL_MODE` | `false` | `_build_agent`（adapter:558） | `true` 时上游导入 `env_desc_cm` 并过滤 know-how（a1.py:100-108, 224-225, 884-904） |
| `expected_data_lake_files` | 未设 → 下载 data lake + benchmark（a1.py:171-197） | 无 | 固定 `[]`（adapter:559） | `[]` | `_build_agent` | 正式服务不在启动/回合路径上下载 S3；数据湖由 WP4 负责 |

### 4.2 `configure()` 参数（不是构造参数）

| 上游参数 | 上游默认 | 上游 env | kernel env | kernel 默认 | 传递位置 |
|---|---|---|---|---|---|
| `self_critic` | `False`（a1.py:1297） | 无（只能代码调用） | `BIOGENIUS_A1_KERNEL_SELF_CRITIC` | `false` | `_build_agent` 构造后 `agent.configure(...)`（adapter:564-567） |
| `test_time_scale_round` | `0`（a1.py:1297） | 无 | `BIOGENIUS_A1_KERNEL_TEST_TIME_SCALE_ROUND` | `0`，允许 0..10，非法值启动即失败 | 同上 |

> `configure()` 在 `A1.__init__` 末尾已被无参调用一次（a1.py:231），本改动再调用一次并显式传入两值，是上游文档化的用法；`self_critic=True` 会重建带 `self_critic` 节点的图（a1.py:1621-1636）。

### 4.3 生成参数（provider 模型，不经过 `A1` 构造）

| 参数 | `default_config` 默认 | 上游 env | kernel env | kernel 当前值 |
|---|---|---|---|---|
| `temperature` | `0.7`（config.py:37） | `BIOMNI_TEMPERATURE`（69-70） | 无 | `0.0` 硬编码（server:285），不可配置（有意用确定性） |
| `max_tokens` | 上游代码不传，取 ChatOpenAI 默认 | 无 | `BIOMNI_A1_KERNEL_MAX_TOKENS` | `8192`（server:286） |
| LLM 请求超时 | 无上游参数 | 无 | `BIOMNI_A1_KERNEL_LLM_TIMEOUT_SECONDS` | `540`s（server:287） |

> 这三项不写成 `A1` 构造参数，因为内核把现成 LLM 对象注入 `A1`（monkeypatch 上游 `get_llm`），`default_config` 的生成参数不参与。

### 4.4 know-how / commercial_mode

- 上游 `KnowHowLoader` 在 `A1.__init__` 里构造（a1.py:221），`commercial_mode=True` 时立即执行 `_filter_know_how_for_commercial_mode()`（224-225）。
- 过滤判据：metadata `commercial_use` 含 `❌` / `Not Allowed` / `Non-Commercial` 即移除（a1.py:892-904）。
- **本分支没有复制这段逻辑**；只是把 `commercial_mode` 透传进构造函数，过滤仍由上游执行。测试侧只能验证“参数被传到构造函数”，过滤行为本身需要上游运行时（本机未装依赖，见 §9）。

### 4.5 一次启动的完整 kernel env（草案）

见 `deploy/a1-kernel/a1-kernel.env.example`。gate 必须有 `BIOGENIUS_A1_KERNEL=upstream`；token 至少 32 字符；`BIOGENIUS_A1_KERNEL_PROVIDER` 存在才走 provider 模型，否则走 scripted harness（`BIOGENIUS_A1_KERNEL_RESPONSES_FILE`）。

---

## 5. 代码改动（本分支，小步可审）

| 文件 | 改动 | 安全审查 |
|---|---|---|
| `services/biomni-worker/a1_kernel_adapter.py` | 新增 `KernelAgentOptions`（from_env/to_dict）；`_build_agent` 透传 `use_tool_retriever`/`commercial_mode` 并调用 `configure()`；新增 `_export_conversation`；`run_turn` 新增 `options=`、记录 `_conversation_state`/`log=[]`、完成回合调用导出；结果新增 `agentOptions`/`conversationExport`；CLI 新增 5 个参数 | **是** |
| `services/biomni-worker/a1_kernel_server.py` | `KernelServerConfig.agent_options`；`from_env` 解析并校验新 env；两个 runner 接收并转发 options；handler 把 `default_timeout_seconds` 传给 contract；启动日志输出 `agentOptions` | **是** |
| `services/biomni-worker/a1_kernel_contract.py` | `validate_turn_request(..., default_timeout_seconds=600)`，客户端值仍优先 | **是** |
| `services/biomni-worker/test_a1_kernel_adapter.py` | 新增 `KernelAgentOptionsTest`（8 例，不依赖上游依赖） | 测试 |
| `services/biomni-worker/test_a1_kernel_server.py` | 新增 3 例 env 透传/非法值/默认超时回退 | 测试 |
| `deploy/a1-kernel/*` | unit、env 模板、健康检查脚本、timer、logrotate、README（全部草案） | 是（部署面） |
| `docs/biomni-rebuild/A1-KERNEL-FORMALIZATION-20261109.md` | 本文 | 否 |

2026-11-10（B4 + A5-b，同一分支 `cursor/b4-kernel-ext-20261110`）：

| 文件 | 改动 | 安全审查 |
|---|---|---|
| `services/biomni-worker/kernel_extensions.py` | 新增：operator-only 扩展文档校验（data/software/tool allowlist） | **是** |
| `services/biomni-worker/a1_kernel_adapter.py` | `_apply_extensions_to_agent`、`_register_turn_inputs`、Q5 `_solution_text`、结果字段 | **是** |
| `services/biomni-worker/a1_kernel_server.py` | 每对话工作目录、分块 `/input`、`/files`/`/file` 对话作用域、`input_max_bytes`、启动日志 | **是** |
| `services/biomni-worker/a1_kernel_contract.py` | 回合请求新增 `inputFiles` 校验 | **是** |
| `services/biomni-worker/test_kernel_extensions.py`、`test_a1_kernel_isolation.py`、`test_a1_kernel_server.py` | 新增/更新测试 | 测试 |
| `services/biomni-worker/a1_kernel_extensions.example.json`、`a1_kernel_tool_schema.example.json` | operator 配置示例 + 录制的 structured-output 响应 | 示例 |
| `src/lib/agent/biomni/a1-kernel-transport.ts`、`a1-turn.ts`、`kernel-artifacts.ts`、`src/lib/agent/engine.ts` | 分块输入、`inputFiles`、对话作用域快照/收集（最小接线） | 否（调用的 Python 路由属安全路径，已在上方列出） |
| `tests/a1-kernel-transport.test.ts` | 分块上传 + 回合 body `inputFiles` 测试 | 测试 |

未改：`src/lib/agent/biomni/a1-kernel-transport.ts`、`a1-turn.ts`。原因是这些配置项都是**服务端（Python 内核）**属性，TS 侧每回合的 `timeoutSeconds` 已经透传；在 TS 里加一层同名配置只会产生第二个真相源。

---

## 6. 会话导出（`save_conversation_history`）

调用链：

1. `KernelAgentOptions.from_env()` 读 `BIOGENIUS_A1_KERNEL_CONVERSATION_EXPORT_DIR`；未设置 = 关闭。
2. `run_turn` 正常跑完图后（**取消/超时/异常不会走到这里**），设置 `agent._conversation_state = final_state`、`agent.log = []`，然后 `_export_conversation(agent, dir)`（adapter:878-881）。
3. `_export_conversation` 用 `a1-<UTC时间戳>-<8位随机>.pdf` 作为文件名调用上游 `agent.save_conversation_history(base, include_images=True, save_pdf=True)`；上游只写 PDF。
4. 结果写入 `KernelTurnResult.conversation_export = {path, ok, bytes|error}`；导出失败只记录，不影响回合。

限制（必须知道）：

- 上游内部用 `signal.SIGALRM` 做 60s 超时（a1.py:2119-2134）。**在 ThreadingHTTPServer 的工作线程里 `signal.signal` 会抛 `ValueError`**，被上游自己的 `except Exception` 吞掉只打印 warning；因此服务端线程里导出通常得到 `ok:false, error:"pdf_not_written"`。这是上游实现限制，不是本改动的 bug；若要让导出在生产可用，需要把导出移到主线程/独立 worker（建议后续工作项）。
- PDF 依赖 `weasyprint` / `markdown2pdf` / `pandoc` 之一（utils.py:1941-1991），worker venv 目前未固定（WP4）。
- 导出目录必须在 unit 的 `ReadWritePaths` 内（草案已留注释）。

---

## 7. 生命周期（`deploy/a1-kernel/`，全部为草案，未安装）

### 7.1 systemd unit

`a1-kernel.service`：`Type=simple`、`User/Group=__APP_USER__`、`WorkingDirectory=__A1_KERNEL_DIR__/app`、三个 `EnvironmentFile`（secrets/chat/kernel）、`UnsetEnvironment=PYTHONPATH PYTHONHOME`、`BIOMNI_A1_KERNEL_HOST=127.0.0.1` 由 unit 强制（env 文件不能把它改成公网）、`Restart=always`、`RestartSec=5`、`KillSignal=SIGTERM`、`TimeoutStopSec=30`；加固 `NoNewPrivileges/PrivateTmp/ProtectSystem=strict/ProtectHome=read-only/ReadWritePaths=__A1_KERNEL_DATA_DIR__/RestrictAddressFamilies/CapabilityBoundingSet=/LockPersonality`；`MemoryMax=4G`、`TasksMax=256`（“从 4G 起，实测 RSS 后再调”）；`StandardOutput/Error=journal` + `SyslogIdentifier=a1-kernel`。

与 `services/biomni-worker/a1_kernel_proto.service` 的差异：后者 `Restart=on-failure`、`RestartSec=2`、无 StartLimit、无健康检查 timer，且文档记录为“临时、boot 不 enable”。两个 unit 不能同时占用同一端口。

**Watchdog 说明**：`a1_kernel_server.py` 不调用 `sd_notify`，所以没有设置 `WatchdogSec=`；存活判定用健康检查 timer，避免“watchdog 必然误杀”。

### 7.2 健康检查

`healthcheck-a1-kernel.sh`（exit 0 健康 / 1 不健康 / 2 配置错误，stdout 一行 JSON）：

1. `GET /healthz` → 200 且 body 含 `"status":"ok"`、`"kernel":"upstream"`；
2. `GET /v1/chat/a1/kernel/turn/__healthcheck__` + bearer → 404 `kernel_turn_not_found`（证明鉴权已接受且路由在线；**不会创建回合**）；
3. 同 URL 不带 bearer → 401（鉴权边界）；
4. `systemctl is-active a1-kernel.service`（可选，`--skip-systemd` 关闭）。

`a1-kernel-healthcheck.service`（oneshot，环境文件注入 token，避免读 root-only 文件）+ `a1-kernel-healthcheck.timer`（每分钟，`AccuracySec=10s`，`RandomizedDelaySec=5`）。不设 `Requires=`：内核挂了要让检查**失败可见**，而不是把内核拉起来。健康检查**不调用模型、不产生费用**。

### 7.3 日志轮转

默认 journald（unit 已显式 `StandardOutput=journal`），轮转由 journald 全局配置负责（README 给出 `SystemMaxUse`/`MaxRetentionSec` 示例）。`logrotate-a1-kernel.conf` 只在运营方主动改成 `StandardOutput=append:/var/log/a1-kernel/a1-kernel.log` 时使用（`copytruncate`，因为 systemd 持续持有 fd）。服务端访问日志只到“method/path/status”（`a1_kernel_server.py:398-400`），不记录 body/prompt/生成代码。

### 7.4 重启策略

`Restart=always` + `RestartSec=5` + 5 分钟最多 5 次（StartLimit）；超过后停在 failed 等人工。回合存储在内存（`TurnStore`，默认 64，有界 LRU），重启会丢在途/已持久化回合 → TS transport 看到流错误，用户重试；这与 proto 文档 Gaps#3 一致，持久化未在本分支解决。

### 7.5 监控

已给“接入点”，未接具体后端：

- 健康检查 timer 的失败态（`systemctl is-failed a1-kernel-healthcheck.service`）与 journald 的 `a1-kernel-healthcheck` 标识；
- 启动日志一行 `{"status": "listening", ..., "agentOptions": {...}}`（无密钥），可用于确认实际生效配置；
- 建议告警：健康检查连续 2 次失败、unit 非 active、RSS > `MemoryMax` 80%、重启后 60s 内没有 `listening` 行。
- 未做：`/metrics`、版本/构建号暴露（`/healthz` 目前只有 status/kernel/mode）。加版本字段会动 SSE 邻接契约，留作后续。

---

## 8. `scripts/a1-kernel-live-smoke.ts` 适配点（**未真跑**，避免真实模型费用）

现状（`scripts/a1-kernel-live-smoke.ts`）：

- 依赖已运行的内核服务 + `BIOGENIUS_A1_KERNEL_URL/TOKEN`；三种模式 `normal|cancel|timeout`（文件头 11-13 行，主函数 201-207 行）。
- `normal` 断言回复固定为 `"The answer is 42."`、事件序列固定 5 个（105-112 行）——**只对 scripted harness 成立**。用 provider 真模型时回复不确定，这条断言会假红。

适配建议（写进脚本注释/后续 PR，本分支未改脚本）：

1. scripted 冒烟：不设 `BIOMNI_A1_KERNEL_PROVIDER`，设 `BIOGENIUS_A1_KERNEL_RESPONSES_FILE`，沿用现有断言；这是唯一零费用的默认路径。
2. provider 冒烟：新增 env（如 `A1_KERNEL_SMOKE_EXPECT_REPLY`）或改断言为“非空 + `done.rounds >= 1` + 事件顺序合法”，否则每次真跑都可能失败。
3. 若服务端开了 `self_critic`/`test_time_scale_round`，图会多 `self_critic` 节点；事件序列/`rounds` 可能变化，冒烟应把这两个开关当作变量记录（启动日志的 `agentOptions` 可用于核对）。
4. `cancel`/`timeout` 模式不依赖模型内容，仍可用；但 `timeoutSeconds=1` 对 provider 首次 token 延迟可能过紧，建议单独参数化。
5. `scripts/a1-kernel-proto-e2e.ts` 同理：它固定断言 `mode=biomni-a1-kernel`（scripted 模式），provider 模式下 `done.mode` 是 `biomni-a1-kernel-provider`（`a1_kernel_server.py:759` 与 `767`）——真跑前必须按模式断言，否则会失败。
6. 本分支新增的 `agentOptions` 只在**启动日志**里，不在 HTTP 契约里；冒烟脚本无法通过 HTTP 读取它，需要 `journalctl` 或后续加只读端点。

**本分支明确没有执行 live-smoke / proto-e2e**：没有运行中的内核服务，且 provider 模式会产生真实模型费用。验收用的替代是 §9 的离线测试 + 纯函数单测。

---

## 9. 验证记录（真实命令输出摘要）

环境：Windows worktree，`node_modules` 已就绪；`python` 是 Windows Store 占位，实际用 `py`（Python 3.12.10）；**未安装 langgraph/langchain_core/pandas/python-dotenv**，且 BRIEF 禁止 `npm ci/install`，也没有现成 `.venv-a1`。

| 命令 | 结果 |
|---|---|
| `py -B -S services/biomni-worker/test_rpc.py` | `Ran 24 tests in 12.598s` / `OK`（exit 0） |
| `py -B -S -m unittest test_a1_kernel_adapter.KernelAgentOptionsTest -v`（cwd `services/biomni-worker`） | `Ran 8 tests … OK`（本分支新增的透传/导出测试） |
| `py -B -S -m unittest test_a1_kernel_server.KernelContractTest test_a1_kernel_server.KernelServerBoundaryTest -v` | `Ran 7 tests … OK`（含新增 env 透传/非法值/默认超时 3 例） |
| `py -B -m py_compile a1_kernel_adapter.py a1_kernel_server.py a1_kernel_contract.py` | exit 0 |
| `test_a1_kernel_adapter.A1KernelAdapterTest`（10 例，需要真实上游运行时） | **not-run**：`ModuleNotFoundError: langgraph / langchain_core / pandas / dotenv`；无 venv，禁止安装 |
| `test_a1_kernel_server.KernelServerTurnTest`（3 例，需要真实上游） | **not-run**：同上 |
| `bash -n deploy/a1-kernel/healthcheck-a1-kernel.sh` | **not-run**：本机无可用 bash（`C:\WINDOWS\system32\bash.exe` 是 WSL 启动器，无发行版；MinGit 不带 bash）。脚本按人工审读校验；部署前必须在 Linux 上跑 `bash -n` 与一次真实 `--help`/健康检查 |
| `npx tsc --noEmit` | **not-run**：本分支无 TS 改动，不引入新类型面；为避免与其它 WP 的基线噪声混淆未跑 |

## 10. 安全审查标注

**`services/biomni-worker/` 属安全审查路径**，本分支改动文件：

- `a1_kernel_adapter.py`（鉴权之外的回合执行/模型注入/文件导出）
- `a1_kernel_server.py`（bearer 鉴权、turn 路由、work-dir 文件读取/写入）
- `a1_kernel_contract.py`（请求校验、SSE 映射）
- `test_a1_kernel_adapter.py`、`test_a1_kernel_server.py`

本次改动的安全面：

- 没有修改 `_auth()`、token 比较（`hmac.compare_digest`）、`_resolve_work_file` 的路径逃逸防护、`/input` 的 sha256 校验；
- 新增的导出目录来自运营方 env，不是用户输入；导出文件名由服务端生成（时间戳+随机），不含用户字符串；
- 新增 env 全部 fail-closed：非法布尔/非法轮次导致启动失败（`KernelServerDisabled`），不会静默降级；
- `commercial_mode=true` 会减少可用数据/know-how（上游行为），属于产品策略，需运营确认后开启；`use_tool_retriever=true` 会加载 embedding 模型，需实测内存与延迟后再开。

**`deploy/` 全部是草案，未安装、未 enable、未重启任何服务**；改动部署面同样建议安全审查（unit 强制 `127.0.0.1` 监听、`ProtectSystem=strict`、只放开 state 目录写权限）。

---

## 11. 剩余缺口与下一步

1. ~~**扩展接口未接线**（G7）：`add_tool` / `add_data` / `add_software` + `list_*`/`remove_*`。~~ **2026-11-10 已由 B4 接线**（§14）：operator-only JSON + 工具 dotted-ref 精确白名单，直接调用上游方法。`add_mcp` 已由 WP7-c step 2 以 operator-only + allowlist 方式接线（见 §13）；多租户下仍不允许用户自定义 command，只允许平台预审的 stdio 或远程 HTTP MCP（`divergent-security`）。
2. **provider 故障切换**（G14）：等 U2 选型（#496 明示不要自行决定）。
3. **持久化**（G15）：`TurnStore` 内存态与单进程；要支持多副本/重启续看需要 DB。
4. **温度/生成参数**（G16）：provider 模型固定 `temperature=0.0`（有意为了确定性）；若要暴露 `BIOMNI_TEMPERATURE`，必须在 WP2 模型策略里一起定。
5. **会话导出可用性**：见 §6 的线程 + PDF 依赖限制；建议后续把导出放到主线程/独立 worker，并在 WP4 固定 PDF 依赖。
6. **`/healthz` 加版本**：监控无法判断部署的是哪个 commit；建议加 `version`（构建时注入），属小改动但会动公开响应，留待与 WP5/WP8 一起做。
7. **`go_stream` 事件源**（G8）：若上游愿意给结构化事件，可去掉 adapter 的投影层；否则维持现状并保留本说明。
8. **`.gitattributes`**：应补 `deploy/a1-kernel/** text eol=lf`（该文件在本任务写作用域之外，未改；当前提交的 blob 已是 LF，但 Windows 检出后直接 scp 到 Linux 会变 CRLF，`deploy/a1-kernel/README.md` 已给出 `sed -i 's/\r$//'` 的安装前处理）。

---

## 12. source-insufficient（无证据，不猜）

| 事项 | 原因 |
|---|---|
| 生产 `a1-kernel-proto.service` 当前 true 状态（active/enabled/MainPID/Restarts 计数） | 本 worktree 无 SSH，未做只读核查；只有 2026-11-05/11-06 文档记录 |
| 生产 journald 轮转配置、`MemoryMax` 实配、RSS | 同上 |
| 生产 `DEEPSEEK_API_KEY` 是否存在/有效、模型档 | 未读 `secrets.env`（也不应读） |
| 真实 weasyprint/pandoc 是否在 worker venv 内 | venv 未固定（WP4），本机无依赖 |
| `commercial_mode=true` 的真实数据/许可差异 | 需要上游 `env_desc_cm` 运行时与许可清单，本机未装依赖；只能引用代码判据 |
| 上游 provider 真实费用/延迟 | 未真跑（避免费用），无数据 |
---

## 12. 2026-11-09：按 Biomni 默认值对齐（本次改动）

上游 `biomni/config.py` 的 `BiomniConfig` 默认值就是 Biomni 的"出厂设置"。本次把 BioAgent 内核里与上游不同的项逐条对齐，并明确保留两处不可直接照搬的偏离。

| 上游默认（`biomni/config.py:14-52`） | 对齐前 | 对齐后 | 说明 |
|---|---|---|---|
| `use_tool_retriever = True` | `False`（内核钉死） | **`True`** | 与上游一致。上游 `ToolRetriever`（`upstream/biomni/biomni/model/retriever.py:8`）是 prompt-based：`__init__` 为空，每轮多一次 LLM 调用筛选 tools / data lake / know-how（`a1.py:1710`），只耗 token、不依赖 embedding；不需要时用 `BIOGENIUS_A1_KERNEL_USE_TOOL_RETRIEVER=false` 关掉 |
| `temperature = 0.7` | 硬编码 `0.0` | **`0.7`**（新增 `kernel_temperature()`） | 可用 `BIOMNI_A1_KERNEL_TEMPERATURE` 或上游名 `BIOMNI_TEMPERATURE` 覆盖，范围 0–2，非法值 fail-closed |
| `timeout_seconds = 600` | 600 | 600 | 新增上游名 `BIOMNI_TIMEOUT_SECONDS` 作为回退 |
| `commercial_mode = False` | `False` | `False` | 已一致；`True` 时上游自己切 `env_desc_cm` 并过滤 know-how |
| `self_critic = False`（`configure()`） | `False` | `False` | 已一致 |
| `test_time_scale_round = 0`（`configure()`） | `0` | `0` | 已一致 |
| `llm = "claude-sonnet-4-5"` | `deepseek-chat` | `deepseek-chat` | **保留偏离**：生产凭据是 DeepSeek；换模型属于 U2 决策。上游名 `BIOMNI_LLM` 已被 `provider_model_from_env` 识别 |
| `path = "./data"` | `/var/lib/biomni-kernel`（沙箱工作目录） | 不变 | **保留偏离**：内核在独立沙箱工作目录执行，这是部署结构差异 |
| `expected_data_lake_files = None` | `[]`（跳过数据湖） | 默认仍 `[]`；新增 `BIOGENIUS_A1_KERNEL_DATA_LAKE_DOWNLOAD=true` 还原上游行为 | **保留偏离**：上游 `None` 会在构造时从 S3 检查并下载整个数据湖（数十 GB），生产内核不能默认这么做 |

新增环境变量：

| 变量 | 默认 | 作用 |
|---|---|---|
| `BIOGENIUS_A1_KERNEL_USE_TOOL_RETRIEVER` | `true` | 对应 `A1(use_tool_retriever=...)` |
| `BIOGENIUS_A1_KERNEL_TEMPERATURE` | `0.7` | 模型温度（也接受 `BIOMNI_TEMPERATURE`） |
| `BIOGENIUS_A1_KERNEL_DATA_LAKE_DOWNLOAD` | `false` | `true` 时构造参数传 `None`（上游行为） |

启动日志里的 `agentOptions` 现在会带 `downloadDataLake` 字段，便于核对生效配置。

---

## 13. WP7-c step 2：MCP stdio 内核加载（2026-11-09）

本节记录“按上游 `A1.add_mcp` 配置方式加载 operator MCP 工具”的实现、我们额外加的闸门，以及 RCE 责任边界。代码：`services/biomni-worker/mcp_config.py`、`a1_kernel_adapter.py` 的 `_apply_mcp_to_agent`/`run_turn`、`a1_kernel_server.py` 启动日志、`deploy/a1-kernel/a1-kernel.env.example`、`deploy/a1-kernel/mcp_servers.example.yaml`、`services/biomni-worker/test_mcp_config.py`。

### 13.1 结论

- **默认关闭**：`BIOGENIUS_A1_MCP_CONFIG` 未设置时完全不加载，行为与此前一致。
- **只透传、不重写**：校验通过后调用上游 `agent.add_mcp(config_path=...)`（`upstream/biomni/biomni/agent/a1.py:358-595`）；YAML 解析、stdio 子进程、工具发现与注册全部是上游代码。
- **fail-closed**：文件/结构/白名单任一不合法 → 拒绝**整个**文档（`enabled=false` + 明确 `errors`），回合继续运行、只是没有 MCP 工具；`add_mcp` 抛错同样只记录，不影响回合。
- **operator-only**：命令只来自 root-only 环境变量 + root-only YAML，没有任何用户输入能进入 `command`/`args`/`env`（`mcp_config.py` 的 docstring 是不变量声明）。

### 13.2 与上游一致的部分（逐条对照）

| 上游行为 | 位置 | 内核行为 |
|---|---|---|
| 读取 `config_path` 指向的 YAML | `a1.py:458-465` | 同一个文件；我们只先做只读校验，再把同一路径交给 `add_mcp` |
| 顶层键是 `mcp_servers` **映射**，每项 `command` 是 **list**（`[cmd, *args]`） | `a1.py:467-483`；示例 `upstream/biomni/tutorials/examples/add_mcp_server/mcp_config.yaml` | 完全按这个形状校验；任务卡里写的“servers 列表 + command/args 分开”与真实上游不符，**以上游代码为准**（否则 `add_mcp` 读不到任何 server） |
| `enabled: false` 的服务跳过 | `a1.py:474-475` | 与上游一致；但见 13.3：我们仍会校验它的 command |
| `env` 中 `${VAR}` 从进程环境展开 | `a1.py:487-495` | 与上游一致（不做改写）；安全含义见 13.4 |
| 服务端 `tools` 手工定义，缺省则用 stdio 自动发现（`list_tools`） | `a1.py:503-518, 390-421` | 与上游一致 |
| 用 `mcp.client.stdio.StdioServerParameters` + `stdio_client` 起子进程 | `a1.py:386, 429-445` | 与上游一致 |
| 把工具注册进 `tool_registry` / `module2api` / `_custom_tools` 后调用 `configure()` | `a1.py:578-595` | 与上游一致；因此需要 `tool_registry`（见 13.3） |

依赖：`add_mcp` 在函数内 import `yaml`、`mcp`、`nest_asyncio`（`a1.py:383-386`），但上游 `pyproject.toml` 并未声明它们。版本按上游 `biomni_env/fixed_env.yml` 固定为 `pyyaml=6.0.2`、`mcp==1.12.3`、`nest-asyncio==1.6.0`，已补进 `services/biomni-worker/requirements-a1-kernel-prototype.txt`（此前该文件缺这三项）。缺 `pyyaml` 时校验层直接以 `mcp_yaml_module_missing` 拒绝加载，不会退化。

### 13.3 我们额外加的 fail-closed 闸门（上游没有）

环境变量（都是 operator 配置，只读一次/回合）：

| 变量 | 作用 |
|---|---|
| `BIOGENIUS_A1_MCP_CONFIG` | 上游同构 YAML 的路径；未设置 = MCP 关闭 |
| `MCP_STDIO_ALLOWLIST` | JSON 字符串数组，列出允许被 spawn 的**精确** `command[0]`（如 `["/opt/biogenius/a1-kernel/venv/bin/python"]`）；设置 `BIOGENIUS_A1_MCP_CONFIG` 时必填 |

校验清单（`mcp_config.load_plan`，任一条失败都拒绝整个文档）：

1. 文件存在、可读、≤ 256 KiB；
2. PyYAML 可导入（缺失 → `mcp_yaml_module_missing`）；
3. YAML 可解析（`mcp_config_yaml_invalid`）；
4. 根节点是 mapping，且 `mcp_servers` 非空映射、数量 ≤ 8（`mcp_servers_missing`/`mcp_servers_too_many`/`mcp_config_root_invalid`）；
5. server 名匹配 `[A-Za-z0-9][A-Za-z0-9_-]{0,63}`；
6. `command` 是非空 `list[str]`（≤64 项、无 NUL），`env` 是 `str→str`，`tools` 是 list，`enabled` 是严格 bool；
7. `MCP_STDIO_ALLOWLIST` 是 JSON 数组（缺失/坏 JSON/空数组/非字符串元素 → `mcp_allowlist_missing`/`mcp_allowlist_invalid`/`mcp_allowlist_empty`）；
8. **每个声明服务的 `command[0]` 都必须在白名单里——包括 `enabled: false` 的条目**（否则以后把 `enabled` 改 true 就能绕过白名单）；
9. 至少有一个 `enabled: true` 的服务（`mcp_server_none_enabled`），避免“配置了但什么都没加载”的静默状态。

错误码是稳定字符串（如 `mcp_server_command_not_allowed:<name>`），**只带 server 名，不回显 command/env 值**（防止把路径或 token 写进日志/接口）。任何一条错误 → `enabled=false, errors=(...)`，不会部分加载。

运行时接线：

- `run_turn` 在 `_build_agent` 之后、进入图之前调用 `_apply_mcp_to_agent(agent, mcp_config.load_plan())`；
- 如果 `use_tool_retriever=false`（`tool_registry` 不存在，上游 `add_mcp` 会在 `a1.py:579` 崩），记录 `mcp_tool_registry_unavailable`，不调用 `add_mcp`、不抛异常；
- `add_mcp` 抛异常 → 记录 `error`，回合照常继续；
- 回合结果新增 `mcp` 字段：`enabled/configPath/errors/servers/commands/loaded/error`（`conversationExport` 同级）；
- 服务启动日志新增 `mcp` 对象（同 `agentOptions`），operator/监控可以确认“配置被拒还是已加载、为什么”。

### 13.4 RCE 面与责任边界（安全审查重点）

- **信任域不同**：`<execute>` 里的代码进 bwrap/cgroup/no-network 的 worker 沙箱；MCP server 是 kernel 进程 `stdio_client` 直接 spawn 的子进程，**没有**那层沙箱，运行身份等同 `a1-kernel.service` 的 `User`。因此 MCP 配置的信任级 = systemd unit 的信任级。
- **operator-only，不是用户可控**：`a1-kernel.env`（`/etc/biomni-worker/*.env`，root:root 0600）与 YAML 文件（root:root 0600）都不进 git、不进 DB、不经 UI/API；`/api/chat`、`/api/chat/stream`、`/v1/chat/a1/kernel/turn` 的请求体里没有任何 MCP 字段。任何人若能改这两个文件，已经能改 systemd unit，因此**没有引入新的用户可达 RCE 面**；新增的是“把运维配置错误限制在 fail-closed 范围内”的校验。
- **allowlist 是第二道控制，不是“安全证明”**：命令一旦在白名单内就假定已人工审查过；白名单里的 `python` 仍可执行任意代码，所以审查对象是“配置里的 server 是什么”，不是命令名本身。建议只放绝对路径、只放平台预审过的 server。
- **`${VAR}` 会读取 kernel 进程环境**（可能含 `DEEPSEEK_API_KEY` 等）：只给需要凭据的 server 传对应变量；不要把整个环境塞给不受信任的 server。
- **每回合都会重新 `add_mcp`**：当前架构每回合新建 `A1`，所以每回合都会重新 spawn 每个 server 做工具发现（成本/延迟/挂起风险；上游没有 discovery 超时，阻塞会占用该回合线程，回合 deadline 不会强制中断它）。后续可缓存 agent 或加超时；当前受 `MAX_SERVERS=8` 约束。
- **`divergent-security` 登记**：允许 operator 预审的 stdio server；不允许用户/项目自定义 command；额外加文档校验 + allowlist。这是与上游的有意偏离，必须在 manifest/PR 中标注 `divergent-security`（#496 WP7-c）。

### 13.5 验证（真实输出）

| 命令 | 结果 |
|---|---|
| `py -B -S services/biomni-worker/test_mcp_config.py` | `Ran 25 tests` / `OK (skipped=2)`：23 通过 + 2 个真实 PyYAML 用例因本机无 PyYAML 跳过（有 PyYAML 的 CI/worker 会执行它们） |
| `py -B -S -m unittest test_a1_kernel_adapter.KernelAgentOptionsTest`（回归） | `Ran 8 tests` / `OK` |
| `py -B -S -m unittest test_a1_kernel_server.KernelContractTest test_a1_kernel_server.KernelServerBoundaryTest`（回归） | `Ran 7 tests` / `OK` |
| `py -B -m py_compile mcp_config.py a1_kernel_adapter.py a1_kernel_server.py test_mcp_config.py` | exit 0 |
| 真实 MCP server 端到端（起子进程 + list_tools） | **not-run**：本机无 `mcp`/`nest_asyncio`/PyYAML 依赖，且会起本地进程；按要求不引入真实模型/付费调用 |


---

## 14. WP3 B4：扩展接口接线（add_tool / add_data / add_software + list_* / remove_*，2026-11-10）

分支 `cursor/b4-kernel-ext-20261110`（基线 `origin/main` `d40ff4de`）。本节记录 B4 的实现与验证；全部为**本地**结果，未部署。

### 14.1 结论

- `add_tool` / `add_data` / `add_software` 与对应的 `list_custom_*` / `remove_custom_*` 已接线，**直接调用上游 `A1` 方法**（未在 Python/TS 里重写 registry、schema 生成、prompt 内容或持久化逻辑）。
- 唯一输入来源是 operator 进程环境 + root-only JSON 文档；HTTP/SSE 请求体、数据库、TS 客户端都没有任何字段能进入这三个方法（`a1_kernel_contract.validate_turn_request` 不读取它们，`run_turn` 也没有对应参数）。
- 未设置配置 = 功能关闭；配置任何一处不合法 = **整份文档拒绝**（`enabled=false` + 稳定错误码），回合继续运行、只是没有扩展。工具额外要求 dotted-ref 精确白名单，空白名单 = 拒绝。`add_software` 只写 prompt 文本，不执行任何命令。

### 14.2 上游方法对照

| 上游方法 | 上游位置 | 内核行为 |
|---|---|---|
| `A1.add_data(data)` | `a1.py:684` | 调用一次，参数是校验后的 `{path: description}`；上游自己写 `_custom_data` 与模块级 `data_lake_dict` 并 `configure()` |
| `A1.add_software(software)` | `a1.py:785` | 调用一次，参数是校验后的 `{name: description}`；上游只写 `_custom_software` 与 `library_content_dict`（prompt 文本），**没有命令/代码语义** |
| `A1.add_tool(api)` | `a1.py:233` | 对每个白名单 ref 解析出 callable 后调用；`inspect.getsource` + `function_to_api_schema`（一次 LLM structured-output 调用）+ registry 注册都由上游完成 |
| `A1.list_custom_tools/data/software` | `a1.py:611/745/844` | 每次应用后调用，结果写入回合 `extensions.verified`，用于确认 registry 实际内容 |
| `A1.remove_custom_tool/data/software` | `a1.py:622/756/855` | operator 从配置里删条目后，下一回合先调用 remove_* 撤销，再 add 当前条目；只撤销本内核记录过的条目 |

### 14.3 配置与校验（`services/biomni-worker/kernel_extensions.py`）

环境变量（都是 operator 配置，不进 git、不进 DB、不经 UI/API）：

| 变量 | 作用 |
|---|---|
| `BIOGENIUS_A1_KERNEL_EXTENSIONS` | JSON 文档路径；未设置 = 扩展关闭 |
| `BIOGENIUS_A1_KERNEL_EXTENSION_TOOL_ALLOWLIST` | JSON 字符串数组，允许被 import 的**精确** `module:function`；`tools` 非空时必填 |

校验清单（任一失败整份拒绝，错误码稳定且不回显 description）：文件存在/大小 ≤256 KiB/UTF-8 JSON/根为对象/只允许 `data`、`software`、`tools` 三个键/至少一个非空段；`data` 条数 ≤32、path 与 description 无控制字符、basename 合法且不冲突（上游按 basename 建 key，冲突会静默覆盖）；`software` 名称 `[A-Za-z0-9][A-Za-z0-9._+-]{0,63}`、description ≤2000 字符；`tools` ≤8、ref 形如 `pkg.module:function`、不重复、逐条必须在白名单里。示例：`services/biomni-worker/a1_kernel_extensions.example.json`。

### 14.4 调用顺序与进程级状态

`_apply_extensions_to_agent(agent, plan)`（`a1_kernel_adapter.py`）在 `_build_agent` 之后、进入图之前：

1. `remove_custom_data`/`remove_custom_software`/`remove_custom_tool` 撤销 operator 已删除的旧条目；
2. `add_data` → `add_software` → `add_tool`（每个工具一次）；
3. `list_custom_*` 核对 registry，写入 `extensions.verified`；不一致记 `kernel_extensions_verify_mismatch:*`。

为什么需要进程级记录：上游 `add_data`/`add_software` 改的是从 `biomni/env_desc.py` import 的**模块级字典**（`a1.py:102-112, 716-717, 814-815`），条目会活过每回合新建的 agent；`_APPLIED_EXTENSIONS`（加锁）只跟踪本内核自己加过的条目，避免误删别处加的条目。

已知限制（**Not claimed**）：

- `add_tool` 注册的 callable 只存在于内核进程（`_custom_functions` / `builtins._biomni_custom_functions` / upstream REPL namespace）；`<execute>` 代码实际由外部 worker 沙箱执行（`HttpChatSandboxExecutor`），内核不会把 callable 传过去。因此目前 `add_tool` 影响的是 prompt/registry 可见性，模型在 `<execute>` 里调用自定义工具会得到 NameError。要让自定义工具真正可执行，需要 worker 侧支持（独立工作项）。
- `add_tool` 每次会增加一次 structured-output 模型调用（上游行为），有 token 费用；未在本地真跑模型（见 14.5）。
- 每回合重新 import/注册（与 MCP 相同架构），未做进程内缓存。

### 14.5 验证（真实输出）

| 命令 | 结果 |
|---|---|
| `py -3 -B -S services/biomni-worker/test_kernel_extensions.py` | `Ran 40 tests … OK (skipped=1)`：39 通过 + 1 个需要上游 runtime 的 optional 真上游用例跳过 |
| `py -3 -B -m py_compile kernel_extensions.py a1_kernel_adapter.py a1_kernel_server.py a1_kernel_contract.py test_kernel_extensions.py` | exit 0 |
| 上游 `A1.add_tool` 真跑（structured-output 录制响应） | **not-run（本地）**：本机无 langgraph/langchain-core/pandas/python-dotenv；`RealUpstreamExtensionTest` 在缺少这些依赖时 `skip`，录制响应见 `a1_kernel_tool_schema.example.json` |

### 14.6 安全审查要点（`services/biomni-worker/` 是 SECURITY.md 路径）

- 信任域：JSON 文档与 allowlist 的信任级 = systemd unit 信任级（root-only 文件）。`tools` 里的模块会被内核**进程内 import**，导入期代码以 `a1-kernel.service` 身份执行，没有 bwrap 沙箱；因此白名单里的模块必须平台预审。这是 `divergent-security`：上游没有 allowlist，我们额外加。
- 没有任何用户可达路径：`POST /v1/chat/a1/kernel/turn` 的契约只读 `query/history/conversationId/turnId/timeoutSeconds/inputFiles`（`inputFiles` 只用于数据湖文件，见 §15），其余字段被忽略；`run_turn` 无扩展参数。`test_kernel_extensions.ExtensionTurnBoundaryTest` 断言这两点。
- `add_software` 特别说明：它**只**把 name+description 放进系统提示词（上游 `library_content_dict`），没有 shell/命令/代码执行语义；名称与描述都做了字符集/长度/控制字符校验，空格、换行、NUL 被拒绝，避免向 prompt 结构注入。
- 错误码只带 index / 已校验的 basename / 已知 server 名，不回显 description 或 operator 路径；启动日志只输出 `extensions` 的 names/refs/counts（不含 description）。
- **#532 的白名单证明**（A3 于 2026-11-10 由 PR #544 取消，问题本身仍需证据）：`test_mcp_config.McpWhitelistA3Test` 4 例证明——allowlist 为空时 0 个 stdio server 被加载；文档里任一 `command[0]` 不在精确白名单时整份拒绝、`server_names`/`commands` 为空、`add_mcp` 不被调用；启用文档的 commands 是白名单子集；内核只把 operator YAML 路径交给 `add_mcp`，`command`/`args`/`env` 不经过 HTTP；回合请求没有任何字段或 `run_turn` 参数能进入 MCP 文档（`mcp`/`command`/`args` 均被忽略）。

---

## 15. A5-b：每对话数据隔离、分块输入与 Q5 答案截取（2026-11-10）

分支 `cursor/b4-kernel-ext-20261110`，与 §14 同一 PR。依据 `docs/biomni-1to1-next-phase-20261109.md` §3 A5（Q2、Q5），**未做** A5 第 0 步的 ssh 只读核查（由 Lead 处理），未部署。

### 15.1 Q2：每对话独立工作目录 + 每轮只保留本轮输入

- 路径：`<BIOGENIUS_A1_KERNEL_WORK_DIR>/conversations/<conversationId>/`；上游 `A1` 自己再拼 `/biomni_data`（`a1.py:202`），data lake 即 `<conv>/biomni_data/data_lake`。conversationId 必须是 `[A-Za-z0-9][A-Za-z0-9_-]{0,119}`，无法含 `/`、`..`、NUL。
- 输入落盘：`POST /v1/chat/a1/kernel/input` 现在必须带 `conversationId`（旧的不带 id 的写法 422 `kernel_conversation_id_invalid`，**故意不保留共享目录回退**），写入该对话的 data lake；写入 `.<name>.upload` 临时文件，整文件 sha256 匹配后才原子 rename，回合永远看不到半截文件。
- 每轮开始前：`prepare_conversation_workdir(conversationId, inputFiles)` 删除该对话 data lake 里不在本轮 `inputFiles` 中的文件（含未完成的 `.upload`），因此上一轮/别的对话的输入不会出现在本轮的 prompt 里。
- 回合请求新增 `inputFiles`（≤16 个 basename，`a1_kernel_contract.validate_input_files`）；服务端把它交给 runner → `adapter.run_turn(input_files=…)` → `_register_turn_inputs` 用上游 `A1.add_data` 注册本轮文件（A5-b 与 B4 共用实现，未在 TS 重写）。
- 读回隔离：`GET /v1/chat/a1/kernel/files?conversationId=` 只列该对话子树；`GET /v1/chat/a1/kernel/file?path=…&conversationId=` 拒绝跨对话路径（404）。TS 侧 `kernel-artifacts.ts` 的 snapshot/collect 都带 conversationId，并额外过滤 `conversations/<其他对话>/` 路径（旧共享布局路径仍兼容一次升级）。
- 分块上传：JSON body 上限 1 MB，TS 以 512 KiB 分块（`KERNEL_INPUT_CHUNK_BYTES`）顺序发送 `offset/complete`；服务端校验 offset 连续、单文件 ≤ `BIOGENIUS_A1_KERNEL_INPUT_MAX_BYTES`。该变量两侧**同一规则**：只接受纯十进制数字，其余取值忽略并回退 64 MiB，超过 64 MiB 一律夹紧到 64 MiB（TS `kernelInputMaxBytes` 与 Python `_input_max_bytes_from_env` 各有一份，2026-11-10 起一致；此前 Python 对同样的取值直接拒绝启动）。
- TS 侧最小接线：`stageKernelProjectFiles(..., {conversationId})`、`runKernelA1Turn` body 的 `inputFiles`、`a1-turn.ts` 的 `kernelInputFiles`、`engine.ts` 传入 `conv.id` 与 `stagedInputs`。A5-a（附件选择、事实块、交付要求）不在本 PR 范围内，本 PR 没有改选择规则与事实块。

### 15.2 Q5：答案只取最后一个位于 `</think>` 之后的 `<solution>`

`adapter._solution_text` 改为：先找最后一个 `</think>`，只考虑其后的 `<solution>` 起点；从后往前取第一个有 `</solution>` 配对的块。**只改展示/返回的答案字符串**，上游图、终止规则、`parse_error` 判定与 SSE 事件不变。登记为 `divergent-ux`：

- 上游原写法：`a1.py:1433`、`2777`、`2910` 均取**第一个** `<solution>...</solution>`；模型在正文里先提到 `<solution>` 字面量时，会把那段散文一起截进答案（用户实测现象）。
- 我们的偏离：只影响内核适配层返回给 BioAgent 的 `answer`/`reply`；上游 `A1` 源码未改（`upstream/` 只读）。
- manifest 登记：已落账。`kernel.a1.solution-display-last-block`（status `full`，字段 `divergence: "divergent-ux"`）由 `scripts/biomni-parity-manifest.mjs` 生成，见 `docs/biomni-parity/MANIFEST-20261110.json`；备注保留上游 `a1.py:1433` / `2777` / `2910` 的 first-match 写法。

### 15.3 验证（真实输出）

| 命令 | 结果 |
|---|---|
| `py -3 -B -S services/biomni-worker/test_a1_kernel_isolation.py` | `Ran 27 tests … OK`（跨对话不可见、旧输入不残留、分块/offset/digest、cap、Q5 双标签） |
| `py -3 -B -S services/biomni-worker/test_kernel_extensions.py` | `Ran 40 tests … OK (skipped=1)` |
| `py -3 -B -S services/biomni-worker/test_a1_kernel_server.py` | `Ran 10 tests … FAILED (failures=1)`：唯一失败是既有 `KernelServerTurnTest` 需要本机没有的 pandas/langgraph，与本次改动无关（基线同样 1 failure） |
| `py -3 -B -S services/biomni-worker/test_rpc.py` | `Ran 24 tests … OK` |
| `py -3 -B -S services/biomni-worker/test_mcp_config.py` | `Ran 29 tests … OK (skipped=2)`（#532 白名单证明移到本文件，见 §14.6） |
| `py -3 -B -m unittest discover -s tests -p "test_biomni_migration.py" -v` | `Ran 10 tests … OK` |
| `py -3 -B -S services/biomni-worker/test_authorized_data_plane.py` | `Ran 4 tests … FAILED (errors=4)`：本机 Windows 无 bwrap，该套件按 ci-linux 只在 Linux+bubblewrap 下执行（基线同样 4 errors） |
| `npx tsc --noEmit` | exit 0 |
| `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/a1-kernel-transport.test.ts` | `tests 10 / pass 10 / fail 0`（含新增分块上传 2 例） |

**Not claimed**：未运行真实内核服务、provider 模型、live-smoke、proto-e2e；未部署任何 unit；未做 A5 第 0 步的 ssh 只读核查；未清理 `biomni-a1` 上旧的共享 data_lake（等待 O10 用户决定）；A5-a 的附件选择/事实块/交付要求规则不在本 PR。

## 16. 输入上限对齐 Biomni（2026-11-10）

### 16.1 问题

用户上传 2.2 MiB 的 `airway_rawcounts.csv`，回答里出现“文件过大，未载入执行环境（2.2 MiB，上限 1.0 MiB）”。1 MiB 来自 A5-a 的占位默认值 `DEFAULT_KERNEL_INPUT_MAX_BYTES`，当时注释写“A5-b 的流式上传路径决定真实上限”；A5-b（#548）已把服务端单文件上限做成 64 MiB，但 TS 侧默认值没跟着改，于是 2.2 MiB 在**上传前**就被判超限。

### 16.2 Biomni 的实际上限

| 项 | Biomni 原平台 | 依据 |
|---|---|---|
| 内联上限 | 1 MiB | `_serialize_job_input`：非 mount 前缀的输入 base64 内联 `{filename,type,content}`，超过 1 MiB 提示复制到 `/mnt/results/` 或 `/mnt/user-uploads/` |
| 已挂载/已落盘文件 | 不受 1 MiB 限制，传 mount 引用 `{filename,type,path}` | `ASYNC_INPUT_MOUNT_PREFIXES` 分支 |

即：1 MiB 只约束**把字节塞进 prompt/job 载荷**，文件一旦在执行环境里就按路径引用。

### 16.3 我们的对应关系与修改

- 内核暂存（`stageKernelProjectFiles` → 分块 `/input` → 回合只传 basename）是 Biomni 的 **mount 引用**等价物，不是内联，因此不应套用 1 MiB。
- `DEFAULT_KERNEL_INPUT_MAX_BYTES` 改为 `KERNEL_INPUT_MAX_BYTES`（64 MiB，即内核自己的单文件上限）；`BIOGENIUS_A1_KERNEL_INPUT_MAX_BYTES` 仍可下调，超过 64 MiB 被 clamp（新增用例覆盖）。
- 新增 `KERNEL_INLINE_INPUT_MAX_BYTES = 1 MiB`，只用于 Q4 事实块把前 5 行**内联**进 prompt（`describeKernelInputs`）。大于 1 MiB 的文件照样暂存、代码可读，只是不贴逐字前几行——与 Biomni 的“内联/引用”二分一致。
- 超出 64 MiB 时行为不变：事实块与回答仍写“文件过大，未载入执行环境（…，上限 64.0 MiB）”，不静默跳过。
- 单文件失败不再拖垮整轮（2026-11-10 补）：分块上传非 2xx、读取失败、sha256 不一致、文件名不可用时，只把**该文件**写入 `skipped` 并给出原因（`upload_failed`/`verify_failed`/`invalid_name`），其余文件照常暂存；此前任一 chunk 失败会抛错，经 `engine.ts` 的 `.catch` 变成 `staged: []`，整轮输入静默消失。

### 16.4 验证

| 命令 | 结果 |
|---|---|
| `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/a5-kernel-chat-quality.test.ts` | `tests 34 / pass 34 / fail 0` |
| `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/a1-kernel-transport.test.ts` | `tests 10 / pass 10 / fail 0` |
| `npx tsc --noEmit` | 见 PR |

**Not claimed**：未用 2.2 MiB 真实文件跑 live 内核；未部署；生产 `bioagent.cloud` 仍是旧构建，需按发布文档重新部署后才生效。

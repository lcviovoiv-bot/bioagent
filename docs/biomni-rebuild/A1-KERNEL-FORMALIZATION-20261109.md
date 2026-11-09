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
| 5 | `add_tool`/`add_mcp`/`add_data`/`add_software` + `list_*`/`remove_*` | ⛔ 未接线；`add_mcp` 是 WP7-c 依赖且属 RCE 风险点，见 §11 |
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
| G7 | `add_tool/add_mcp/add_data/add_software` + `list_*/remove_*` | 未接线 | 未做；`add_mcp` 属 WP7-c 且是 RCE 风险，见 §11 | ⛔ |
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

1. **扩展接口未接线**（G7）：`add_tool` / `add_mcp` / `add_data` / `add_software` + `list_*`/`remove_*`。建议顺序：先做 `add_data`/`add_software`（低风险、只影响 prompt 资源），再做 `add_tool`（依赖 `function_to_api_schema` 再调一次模型，有费用），最后 `add_mcp`（WP7-c；`add_mcp(config_path)` 读 YAML 并用 `StdioServerParameters` 起本地子进程 = 远程代码执行面，多租户下只能允许平台预审的 stdio 或远程 HTTP MCP，必须登记 `divergent-security`）。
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

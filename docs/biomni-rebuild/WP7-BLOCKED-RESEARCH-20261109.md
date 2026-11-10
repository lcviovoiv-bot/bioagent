# WP7 四个待决策项：Biomni 侧的真实做法与证据（2026-11-09）

这份文档回答一个问题：**我们卡住的四件事，Biomni 自己到底是怎么做的**。
结论先行：四件事里有三件在**开源库 `upstream/biomni` 里根本没有实现**，它们只是托管产品（web app）的功能开关；唯一有真实代码的是 MCP（`A1.add_mcp`），而它的实现正是我们策略禁止的本地 stdio 子进程。

证据均来自本仓库已抓取的材料：
- 开源库：`upstream/biomni/`（`biomni/agent/a1.py`、`docs/mcp_integration.md`、`README.md`）
- 托管产品 bundle：`docs/biomni-rebuild/biomni-deep-audit-20261108/data/bundle-flags.json`
- 托管产品 API：`docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`
- 逐 flag 现状：`docs/biomni-parity/FLAGS-35-MAP.md`

## 1. c MCP 连接器

**开源库的做法（有代码）**：`A1.add_mcp(config_path)`（`upstream/biomni/biomni/agent/a1.py:358`）
- 读一份 YAML：每个 server 给 `command` / `args` / `env`；
- 用 `mcp.client.stdio.stdio_client` **本地起子进程**，`session.initialize()` + `session.list_tools()` 发现工具；
- 把每个工具包成同步函数 `sync_tool_wrapper`，注册进 agent 的命名空间，调用时再起一次 stdio 连接执行。

也就是说：上游的实现就是「用户配置什么命令，就在内核机器上跑什么命令」。`docs/mcp_integration.md` 的安全建议只有「用环境变量存敏感信息、用可信 Docker 镜像」，**没有任何白名单或沙箱**。

**托管产品的做法（只有开关与设置契约）**：bundle 里有 `NEXT_PUBLIC_ENABLE_MCP_CONNECTORS`；设置契约（我们已实现）是**远程 HTTP MCP**：`CustomConnector{name, serverUrl, authMode: oauth|token}`，URL 只允许 https（我们额外允许 loopback http 用于本地开发）。openapi 里没有任何 MCP 工具调用端点——说明它由服务端内部 agent 运行时消化，不暴露给公开 API。

**给出建议**：保持「禁止用户配置 stdio」；若要对齐托管产品，应做**远程 HTTP MCP 客户端**（选项②），由服务端按已存的 `CustomConnector` 连接，而不是照抄开源库的本地子进程（选项③的运维白名单只会把 RCE 面转移到运维身上）。

## 2. f 定时任务

**开源库：没有**。`git grep cron|schedule upstream/biomni/biomni/**` 只命中无关的 CSV/实验方案文本，没有调度器、没有任务表、没有预算。

**托管产品：只有 flag**。bundle 里 `NEXT_PUBLIC_ENABLE_CRON_JOBS` / `FEATURE_ENABLE_CRON_JOBS` 只被读成一个布尔，抓到的 bundle 片段里没有调度逻辑（调度在服务端，未暴露）；openapi **没有任何 cron/schedule 端点**。

**给出建议**：没有可 1:1 对照的实现，只能按产品语义自建。我们已落地 `ScheduledTask`（定义、间隔、预算、连续失败停用）与 CRUD；执行器需要 owner 决定「谁来跑、预算从哪扣、多实例如何不重复」，这三件事没有上游答案。

## 3. d 子代理

**开源库：没有**。`git grep subagent upstream/biomni/**` 零命中。

**托管产品：只有开关**。bundle 有 `NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS` 与 `NEXT_PUBLIC_SHOW_SUBAGENT_TRACE`；openapi 没有子代理端点；`CreateTaskRequest` 里也没有子代理参数——说明子代理发生在服务端 agent 运行时内部，流式 trace 里体现，由产品自己决定并发/预算/嵌套深度。

**给出建议**：没有上游实现可抄，我们的契约（角色白名单、每父 run ≤8、只允许一层、预算上限、嵌套 trace 存储）是合理自定；执行器同样需要 owner 决定「是否允许真实并发子运行、预算从哪里来」。

## 4. a 模型档 / 选择器

**开源库：provider 路由 + 自定义 endpoint**。`biomni/llm.py` 支持 8 个 provider（OpenAI/Azure/Anthropic/Ollama/Gemini/Bedrock/Groq/Custom）；`README.md:102-103` 用 `CUSTOM_MODEL_BASE_URL` / `CUSTOM_MODEL_API_KEY` 指向自定义 OpenAI 兼容端点。**没有**「模型档」概念。

**托管产品：档位是 standard / fast / max**。
- `CreateTaskRequest.model` 枚举就是 `standard | fast | max`（描述：standard 平衡、fast 低延迟、max 最高能力）；
- `NEXT_PUBLIC_SHOW_MODEL_SELECTOR` 控制选择器显隐；`NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES` 控制「自定义模型档」；
- 文档 `features/models-and-compute` 也写这三档；`FLAGS-35-MAP` 记录我们的 `ModelPicker` 目前只有 standard/max，不是上游的 provider/model 选择器。

**给出建议**：1:1 的选择器应该是**三档 tier 选择器（standard/fast/max）**，不是「任意 provider+model 下拉」。我们已落地的 `ModelProfile`（provider+model+baseUrl，按能力矩阵校验）对应的是 `ENABLE_CUSTOM_MODEL_PROFILES`（组织级自定义 provider）；两者可以并存，但**用户可见的选择器应先做 tier**，接线到 agent 的模型路由。

## 5. 决策清单（需要 owner）

| 项 | 上游证据 | 建议 | 需要你决定 |
|---|---|---|---|
| c MCP | `A1.add_mcp` 本地 stdio 子进程；托管侧远程 HTTP 设置 | 做远程 HTTP MCP 客户端（选项②），禁 stdio | **2026-11-10 用户已批准选项②并已实现内核侧加载**：`services/biomni-worker/mcp_http_config.py` + `mcp_http_client.py`（HTTPS-only、主机白名单、header 只允许 `${ENV_VAR}`）；设计见 `docs/biomni-rebuild/REMOTE-HTTP-MCP-20261110.md`，审计条目 `WP7-FEATURE-AUDIT-20261109.md` §28 |
| f 定时任务 | 无实现、无端点，只有 flag | 维持定义+CRUD，执行器需定预算与租约 | 执行器是否上线、预算扣费口径 |
| d 子代理 | 无实现、无端点，只有 flag | 维持契约+trace 存储，执行器需定并发/预算 | 执行器是否上线 |
| a 模型选择器 | 上游是 standard/fast/max 三档 + 自定义档 flag | 先做 tier 选择器并接路由；`ModelProfile` 留作自定义档 | 是否按三档接线路由 |

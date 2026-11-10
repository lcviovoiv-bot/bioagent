# 内核远程 HTTP MCP（B6-11，2026-11-10）

对应：`docs/biomni-1to1-next-phase-20261109.md` §4 B6-11、§5 O5；`docs/biomni-rebuild/WP7-BLOCKED-RESEARCH-20261109.md` §1/§5。
决策：用户 2026-11-10 批准"内核连接远程 HTTP MCP"（选项②）；本条因此从"需用户决定"转为已实现。

## 1. 为什么（上游没有这个能力）

- 上游 `A1.add_mcp(config_path)`（`upstream/biomni/biomni/agent/a1.py:358`）只支持**本地 stdio**：读 YAML → `StdioServerParameters` → 在内核机器上起子进程。托管 Biomni 产品的 MCP 连接器是**远程 HTTP**（设置契约 `CustomConnector{name, serverUrl, authMode}`，只允许 https），上游没有对应入口。
- 因此本实现是**对齐托管产品的自建能力**，在 manifest 里属于"基础设施对齐"，不是照抄上游。stdio 路径保持原样（`mcp_config.py` + `MCP_STDIO_ALLOWLIST`，默认拒绝一切 stdio），两条路径互相独立、可同时关闭。
- 与上游的关系：**不修改 `upstream/`**；工具注册完全复用上游 `add_mcp` 的注册形状（`mcp_servers.<name>` 模块命名空间扩为 `mcp_http_servers.<name>`；`tool_registry.register_tool` / `module2api` / `_custom_functions` / `_custom_tools` / `configure()`），所以模型看到的是同一套工具 schema，不需要第二套机制。

## 2. 配置契约（仅运维可配）

两个环境变量，只从**内核进程自身**读取；不接受任何请求体、项目、数据库或用户输入：

| 变量 | 含义 |
|---|---|
| `BIOGENIUS_A1_MCP_HTTP_CONFIG` | 内核主机上**root-only** JSON 文档路径；不设置 = 关闭（正常状态） |
| `MCP_HTTP_HOST_ALLOWLIST` | JSON 数组，精确主机白名单，元素为 `host` 或 `host:port`（大小写不敏感）；缺失/空/非法 = 拒绝全部 |

文档形状（JSON，不是 YAML——JSON 是严格子集且不需要额外解析依赖）：

```json
{
  "mcp_servers": {
    "pubmed": {
      "url": "https://mcp.example.com/mcp",
      "enabled": true,
      "timeout_seconds": 30,
      "headers": {"Authorization": "${MCP_HTTP_TOKEN}"}
    }
  }
}
```

规则（任何一条不满足 → **整份文档拒绝**，内核继续跑回合，只是不加载 HTTP MCP 工具）：

| # | 规则 | 稳定错误码 |
|---|---|---|
| 1 | 文件存在、可读、≤128 KiB、JSON 对象、含非空 `mcp_servers` | `mcp_http_config_not_found` / `_unreadable` / `_too_large` / `_json_invalid` / `_root_invalid` / `_servers_missing` |
| 2 | 服务器 ≤8 个；名字 `[A-Za-z0-9][A-Za-z0-9_-]{0,63}` | `mcp_http_servers_too_many` / `mcp_http_server_name_invalid` |
| 3 | URL 必须 `https`（**不接受明文 http**，含 loopback）；无内嵌凭据；无 fragment；长度 ≤2048 | `mcp_http_url_not_https:<name>` / `_credentials:` / `_fragment:` / `_invalid:` |
| 4 | URL 主机必须在 `MCP_HTTP_HOST_ALLOWLIST` 中**逐字**出现（不做后缀/通配匹配） | `mcp_http_host_not_allowed:<name>` |
| 5 | `timeout_seconds` 为整数 1–120（默认 30） | `mcp_http_timeout_invalid:<name>` |
| 6 | `headers` ≤16，名字合法且不能是 `Host`/`Content-Length`/`Connection`/`Transfer-Encoding`；值**只能是 `${ENV_VAR}` 引用**且该环境变量非空 | `mcp_http_header_name_invalid:` / `_value_not_env_ref:` / `_env_missing:` |
| 7 | 每个条目都要过校验，**包括 `enabled: false`**（防止后续把 enabled 打开绕过检查）；至少一个 enabled | `mcp_http_server_none_enabled` |

示例（不含真实密钥）：`services/biomni-worker/a1_kernel_extensions.example.json` 同目录的风格；HTTP MCP 的示例见 `services/biomni-worker/mcp_http_config.py` 顶部 docstring 与 `test_mcp_http.py` 的 fixture。

## 3. 运行时行为

- `mcp_http_client.apply_http_mcp_to_agent(agent, plan)`：
  - 计划校验通过后，用 **MCP Streamable HTTP** 连接（`mcp.client.streamable_http.streamablehttp_client` + `ClientSession`），`initialize()` → `list_tools()` → 每个工具注册为同步 wrapper；
  - 每个服务器单独处理：一台失败（握手/发现/注册）只跳过该服务器，其余继续，错误码进 `state["errors"]`，**不打断回合**（与 stdio gate 相同的 fail-closed 语义）；
  - 没有 `mcp` 包 → `mcp_http_client_missing`（运行时错误，记录进 state）；内核镜像本来就带 `mcp`（stdio 也需要），但纯策略测试不需要它；
  - `tool_registry` 不存在（`use_tool_retriever=False`）→ `mcp_http_tool_registry_unavailable`。
- 审计：每次尝试写一条 `state["audit"]` 记录 `{server, host, outcome(loaded|skipped), tools, error?}`；回合结果字段 `mcpHttp` 与启动日志 `"mcpHttp"` 都只含 **server 名、host、path、header 名、超时、工具数**，**不含 header 值、URL 凭据或环境变量值**。
- 超时：连接/调用按服务器 `timeout_seconds` 上限执行；wrapper 失败统一抛 `RuntimeError("MCP tool execution failed for '<tool>': …")`（与上游 wrapper 的错误文本同形）。

## 4. 安全边界与偏离

- **用户不可达**：请求契约 `validate_turn_request` 只保留 `query/conversationId/turnId/history/timeoutSeconds/inputFiles`，HTTP MCP 的 URL/headers 无法从回合请求进入（`test_mcp_http.py::test_no_turn_request_field_can_reach_the_http_document` 断言）。
- **密钥不入库、不入日志**：文档里只允许 `${ENV_VAR}` 引用，真实 token 由环境/Secret Manager 注入；`to_dict()` 只暴露 header 名。
- **主机白名单**：即使运营方误配了恶意域名，非白名单主机直接拒绝（`test_mcp_http.py` 覆盖明文 http、内嵌凭据、后缀伪装 `mcp.example.com.evil.net`）。
- **信任域说明（divergent-security）**：远程 MCP 工具在**内核进程内**注册，与上游 stdio 工具同级；工具返回内容会作为 observation 进入模型上下文。这与"远程 HTTP 比本地子进程安全"不是一回事——它消除的是**内核机器上执行任意命令**的面，不是"远程服务返回恶意内容"的面。manifest 与本文都按 `divergent-security`/基础设施对齐记录，不声称等同上游。
- 未接入真实 KMS/broker；未修改 `SECURITY.md` 所列的安全路径之外逻辑（`services/biomni-worker/` 属安全路径，PR 已逐项填安全清单）。

## 5. 运维启用步骤

1. 在内核主机写 root-only 文档（建议 `/etc/biogenius/a1-kernel/mcp_http.json`，`chown root:root && chmod 600`）。
2. 在 `a1-kernel.service` 环境里设置 `BIOGENIUS_A1_MCP_HTTP_CONFIG=<path>` 与 `MCP_HTTP_HOST_ALLOWLIST=["mcp.example.com"]`；token 走 Secret Manager/受控环境变量（不要写进文档）。
3. 重启内核服务，检查启动日志 `"mcpHttp": {"enabled": true, "servers": [...]}`；`enabled:false + errors` 表示文档被拒绝，按错误码修正。
4. 回滚：取消这两个环境变量并重启（或把文档移走）——立即回到"无 HTTP MCP"的旧行为，无数据迁移。

## 6. 测试

```bash
# 纯策略 + 注入式客户端测试（无网络、无 mcp 包、无费用）
py -3.12 -B -S services/biomni-worker/test_mcp_http.py
# 既有 MCP/内核测试回归
py -3.12 -B -S services/biomni-worker/test_mcp_config.py
py -3.12 -B -S services/biomni-worker/test_kernel_extensions.py
py -3.12 -B -S services/biomni-worker/test_a1_kernel_isolation.py
```

`test_mcp_http.py` 覆盖：allowlist 缺失/空/非法、非白名单主机、后缀伪装、明文 http（含 loopback）、内嵌凭据、fragment、超时上下界、明文 header 值、缺失 header 环境变量、禁用条目仍校验、无启用服务器、错误码不含密钥、注册后 wrapper 实际调用、单服务器失败隔离、注册失败隔离、审计记录、回合契约不可达、`mcpHttp` 字段存在。

## 7. Not claimed

- 没有对真实远程 MCP 服务器做端到端联调（本 PR 不联网、不产生费用）；生产内核是否启用由运维按 §5 执行，本 PR 未部署、未改生产。
- 没有引入/验证 OAuth 动态客户端注册；当前认证方式是"环境变量注入 header"，与设置层 `CustomConnector.authMode=oauth|token` 里的 token 模式对应，oauth 流程仍属后续工作。
- 没有改上游 `add_mcp`；stdio 路径行为不变。

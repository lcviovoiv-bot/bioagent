# 深挖报告 · MCP 连接 preflight（2026-11-02）

## 目标

确认 MCP connections preflight 的输入/输出和当前连接状态；不完成 OAuth、不写入连接。

## 当前 MCP servers

```text
GET /v2/mcp/servers
→ 200
```

```json
{"servers":[
  {"registry_key":"github","auth_mode":"platform_oauth","enabled":false,"connected":false},
  {"registry_key":"linear","auth_mode":"dcr","enabled":false,"connected":false}
]}
```

## Preflight

```text
POST /v2/mcp/connections/preflight
```

测试输入：

```text
{}
{"registry_key":"github"}
{"server_id":"github"}
{"registry_key":"github","server_id":null}
```

全部返回：

```text
200 {"connectors":[]}
```

## 结论

- preflight 是只读/探测接口
- 当前没有可发现的 MCP connector
- GitHub/Linear 均未启用、未连接
- preflight 不会触发 OAuth
- 未写入任何 MCP 连接

## 未做

- 未启用 MCP server
- 未完成 OAuth
- 未调用 MCP tools
- 未写入连接配置

## 待补

- 启用 GitHub/Linear 后的 preflight 结果
- OAuth 连接流程
- MCP tool 调用/审计

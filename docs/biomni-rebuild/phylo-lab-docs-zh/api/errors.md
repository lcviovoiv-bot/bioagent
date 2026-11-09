> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 错误

> Phylo API 的状态码与错误响应

所有错误都返回相同的响应体：

```json theme={null}
{
  "type": "error",
  "error": {
    "type": "invalid_request_error",
    "code": "not_found",
    "message": "Project prj_01xxxxxxxxxxxxxxxxxxxxxx not found."
  }
}
```

`code` 是稳定的、机器可读的；`message` 则不是。校验错误时，`error.param` 会指出有问题的字段。

| 状态码 | `error.type` | 含义 |
| - | - | - |
| `400` | `invalid_request_error` | 缺少必填字段或字段无效，或没有可用的预付额度（`code` 为 `payment_required`）。API 用量只消耗工作区的预付额度；Pro 或 Team 套餐的工作区管理员可以在 **设置 → 计费** 中充值。 |
| `401` | `authentication_error` | 密钥缺失、格式错误、已吊销或已过期。请检查 `Authorization` 头以及 **设置 → API 密钥** 中的密钥状态。 |
| `403` | `permission_error` | 密钥有效但缺少权限。密钥在其所属工作区内以你的权限行事。 |
| `404` | `invalid_request_error` | 该项目、任务或文件 id 在此工作区中不存在。 |
| `422` | `invalid_request_error` | 请求体未通过校验。`error.param` 会指出字段。 |
| `429` | `rate_limit_error` | 请求过多（见[速率限制](https://bioagent.cloud/docs/api/rate-limits.md)），或同时运行的任务过多（`code` 为 `too_many_running_tasks`）。 |
| `5xx` | `api_error` | 服务器错误。 |
本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。

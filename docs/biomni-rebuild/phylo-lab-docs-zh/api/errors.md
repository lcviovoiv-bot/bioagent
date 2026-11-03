# Errors

> Phylo API 的状态码与错误响应

所有错误返回相同的响应体结构：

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

`code` 是稳定的、机器可读的标识；`message` 不保证稳定。在验证错误时，
`error.param` 会标明出错的字段。

| Status | `error.type` | 含义 |
| - | - | - |
| `400` | `invalid_request_error` | 必填字段缺失或无效，或预付费余额不足（`code` 为 `payment_required`）。API 用量仅从工作区的预付费余额中扣除；Pro 或 Team 套餐的工作区管理员可在 **Settings → Billing** 中充值。 |
| `401` | `authentication_error` | key 缺失、格式错误、已吊销或已过期。请检查 `Authorization` header 以及 key 在 **Settings → API Keys** 中的状态。 |
| `403` | `permission_error` | key 有效但权限不足。key 以您的权限在其所属工作区内执行操作。 |
| `404` | `invalid_request_error` | 该 project、task 或 file id 在此工作区中不存在。 |
| `422` | `invalid_request_error` | 请求体验证失败。`error.param` 会标明出错的字段。 |
| `429` | `rate_limit_error` | 请求过多（参见 [Rate limits](https://docs.biomni.phylo.bio/api/rate-limits.md)），或同时运行的任务过多（`code` 为 `too_many_running_tasks`）。 |
| `5xx` | `api_error` | 服务器错误。 |

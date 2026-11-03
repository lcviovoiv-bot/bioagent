# Rate limits

> 各 Phylo API 端点的请求限制

限制按 API key、按分钟计算。

| Endpoints | Requests per minute |
| - | - |
| `POST /v1/experimental/tasks` `POST /v1/experimental/tasks/{task_id}/messages` `POST /v1/experimental/tasks/{task_id}/review` | 60 |
| `POST /v1/experimental/tasks/{task_id}/cancel` `POST /v1/experimental/tasks/{task_id}/messages/{message_id}/cancel` `DELETE /v1/experimental/tasks/{task_id}` | 120 |
| `POST /v1/projects` `PUT /v1/projects/{project_id}` `DELETE /v1/projects/{project_id}` | 60 |
| `POST /v1/experimental/files` `POST /v1/experimental/files/{file_id}/parts` `POST /v1/experimental/files/{file_id}/finalize` | 300 |
| `GET /v1/experimental/tasks/{task_id}/results` | 60 |
| `GET /v1/experimental/files/{file_id}/content` `GET /v1/experimental/tasks/{task_id}/results/{result_id}/download` | 300 |
| All other `GET` endpoints | 600 |

最多同时运行 10 个 task。

每个响应包含以下 header：

| Header | 含义 |
| - | - |
| `phylo-ratelimit-requests-limit` | 每分钟允许的请求数 |
| `phylo-ratelimit-requests-remaining` | 本分钟剩余请求数 |
| `phylo-ratelimit-requests-reset` | 计数重置时间（RFC 3339，UTC） |

超过限制时，API 返回 `429`，`error.type` 为 `rate_limit_error`，
并在 `retry-after` header 中给出建议等待秒数。

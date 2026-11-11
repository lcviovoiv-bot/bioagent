> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 速率限制

> 每个 Phylo API 端点的请求限制

限制按 API 密钥、按分钟计算。

| 端点 | 每分钟请求数 |
| - | - |
| `POST /v1/experimental/tasks` `POST /v1/experimental/tasks/{task_id}/messages` `POST /v1/experimental/tasks/{task_id}/review` | 60 |
| `POST /v1/experimental/tasks/{task_id}/cancel` `POST /v1/experimental/tasks/{task_id}/messages/{message_id}/cancel` `DELETE /v1/experimental/tasks/{task_id}` | 120 |
| `POST /v1/projects` `PUT /v1/projects/{project_id}` `DELETE /v1/projects/{project_id}` | 60 |
| `POST /v1/experimental/files` `POST /v1/experimental/files/{file_id}/parts` `POST /v1/experimental/files/{file_id}/finalize` | 300 |
| `GET /v1/experimental/tasks/{task_id}/results` | 60 |
| `GET /v1/experimental/files/{file_id}/content` `GET /v1/experimental/tasks/{task_id}/results/{result_id}/download` | 300 |
| 所有其他 `GET` 端点 | 600 |

同一时间最多可有 10 个任务运行。

每个响应都包含以下响应头：

| 响应头 | 含义 |
| - | - |
| `phylo-ratelimit-requests-limit` | 每分钟允许的请求数 |
| `phylo-ratelimit-requests-remaining` | 本分钟剩余请求数 |
| `phylo-ratelimit-requests-reset` | 计数重置时间（RFC 3339，UTC） |

超过限制时，API 返回 `429`，`error.type` 为 `rate_limit_error`，并带有以秒为单位的 `retry-after` 响应头。
本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。

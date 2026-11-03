# Quickstart

> 从 API key 到运行 agent task 并下载结果

## 前提条件

* [Phylo 账号](https://biomni.phylo.bio)，使用 Pro 或 Team 套餐，
  且有预付费余额。API 用量仅从预付费余额中扣除，不会使用每日的 credit
  额度。参见[套餐与计费](https://docs.biomni.phylo.bio/api/authentication.md#plan-and-billing)。
* [API key](https://docs.biomni.phylo.bio/api/authentication.md)

以下步骤假设您的 key 已设置为 `PHYLO_API_KEY`：

```bash theme={null}
export PHYLO_API_KEY="<your-api-key>"
```

测试 API key 是否生效，可以尝试列出 projects：

```bash theme={null}
curl https://api.phylo.bio/v1/projects \
  -H "Authorization: Bearer $PHYLO_API_KEY"
```

请注意，`https://api.phylo.bio/v1` 是自助平台的 base URL。
如果您是 Enterprise 客户，请联系您的 Phylo 代表获取 API base URL。

## 使用 Biomni agent

**1. 创建 project**

首先创建一个 project。Project 用于将相关的 task 和文件分组管理：

```bash theme={null}
PROJECT_ID=$(curl -s -X POST https://api.phylo.bio/v1/projects \
  -H "Authorization: Bearer $PHYLO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title": "BRCA1 variant workup"}' | jq -r '.id')
```

返回结果类似如下：

```json theme={null}
{
  "id": "prj_014OwAG97UY0UfcHlLHQRnKO",
  "type": "project",
  "title": "BRCA1 variant workup",
  "description": "",
  "created_at": "2026-08-12T21:21:01.919692Z",
  "updated_at": "2026-08-12T21:21:01.919698Z"
}
```

**2. 启动 task**

有了 project 之后，开始一个 task。Task 是与 agent 的一次对话：

```bash theme={null}
TASK_ID=$(curl -s -X POST https://api.phylo.bio/v1/experimental/tasks \
  -H "Authorization: Bearer $PHYLO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "project_id": "'"$PROJECT_ID"'",
    "title": "BRCA1 variant workup",
    "auto_mode": true,
    "initial_messages": [
      {"role": "user", "content": "Look up the ClinVar status of BRCA1 variants rs80357065, rs28897696, and rs80357382, and write a short markdown summary report."}
    ]
  }' | jq -r '.id')
```

返回结果类似如下：

```json theme={null}
{
  "id": "tsk_017ilCeuDpMWTSH9Ah1syUGJ",
  "type": "task",
  "created_at": "2026-08-12T21:21:02.815306Z",
  "status": "running",
  "project_id": "prj_014OwAG97UY0UfcHlLHQRnKO",
  "title": "BRCA1 variant workup",
  "platform": "api"
}
```

**3. 查看状态**

agent 正在执行，检查一下进度。`status` 会从 `running` 变为
`completed`、`failed` 或 `cancelled`：

```bash theme={null}
curl -s https://api.phylo.bio/v1/experimental/tasks/$TASK_ID \
  -H "Authorization: Bearer $PHYLO_API_KEY" | jq -r '.status'
```

完整的记录返回类似如下：

```json theme={null}
{
  "id": "tsk_017ilCeuDpMWTSH9Ah1syUGJ",
  "type": "task",
  "created_at": "2026-08-12T21:21:02.815000Z",
  "status": "completed",
  "project_id": "prj_014OwAG97UY0UfcHlLHQRnKO",
  "title": "BRCA1 variant workup",
  "platform": "api",
  "reviews": []
}
```

Agent task 可能运行数小时，因此应按长时间运行的模式设计，
而非在单个请求中阻塞等待结果。

**4. 下载结果**

task 完成后，获取其输出。保存 agent 生成的文件：

```bash theme={null}
curl -s "https://api.phylo.bio/v1/experimental/tasks/$TASK_ID/results?with_urls=true" \
  -H "Authorization: Bearer $PHYLO_API_KEY" \
  | jq -r '.data[] | .download_url + " -o " + .name' \
  | xargs -L1 curl -s
```

结果列表返回类似如下：

```json theme={null}
{
  "type": "list",
  "data": [
    {
      "type": "result_file",
      "result_id": "res_016YNAz7cvmPXcqvGoR1U57t",
      "name": "BRCA1_ClinVar_variant_summary.md",
      "size_bytes": 6149,
      "mime_type": "text/markdown",
      "message_id": null,
      "created_at": "2026-08-12T21:23:32Z",
      "download_url": "https://files.s3.us-west-2.amazonaws.com/...?X-Amz-Signature=..."
    }
  ],
  "has_more": false,
  "first_id": "res_016YNAz7cvmPXcqvGoR1U57t",
  "last_id": "res_016YNAz7cvmPXcqvGoR1U57t"
}
```

`download_url` 是预签名链接且有效期较短，请在获取列表后尽快下载。

**5. 发送消息**

获取了结果之后，继续对话。在同一 task 中发送追问消息：

```bash theme={null}
curl -s -X POST https://api.phylo.bio/v1/experimental/tasks/$TASK_ID/messages \
  -H "Authorization: Bearer $PHYLO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"content": "Which of those three variants has the strongest PARP inhibitor evidence?"}'
```

返回您的消息以及 agent 目前的回复：

```json theme={null}
{
  "type": "message_result",
  "user_message": {
    "id": "msg_f6872d1e0fb242fd",
    "type": "message",
    "task_id": "tsk_017ilCeuDpMWTSH9Ah1syUGJ",
    "created_at": "2026-08-12T21:26:51.413000Z",
    "role": "user",
    "content": [
      {"type": "text", "text": "Which of those three variants has the strongest PARP inhibitor evidence?"}
    ],
    "platform": "api"
  },
  "assistant_message": {
    "id": "msg_0e9eb143c44838c4",
    "type": "message",
    "task_id": "tsk_017ilCeuDpMWTSH9Ah1syUGJ",
    "created_at": "2026-08-12T21:26:28.611000Z",
    "role": "assistant",
    "content": [
      {
        "type": "text",
        "text": "Searching PubMed and CIViC for PARP inhibitor and functional HDR evidence for each of the three BRCA1 variants."
      },
      {
        "type": "tool_result",
        "tool_use_id": "toolu_01BmvmDbqJwohi5WxdBoWk17",
        "content": "{\"delivered\": true}"
      }
    ],
    "status": "running",
    "platform": "api",
    "input": {"user_message_id": "msg_f6872d1e0fb242fd", "file_ids": []}
  }
}
```

## 接下来去哪里

恭喜，您刚刚运行了一个 Biomni agent！上述循环是基础操作，
agent 还能做更多事情：

* [上传文件](https://docs.biomni.phylo.bio/api-reference/pages/upload-file.md)并通过 `file_ids` 附加到消息中，
  让 agent 处理您自己的数据。
* [运行科学审查](https://docs.biomni.phylo.bio/api-reference/pages/review-task.md)，让 reviewer agent
  检查已完成 task 的分析结果的科学准确性。
* 以 `plan_mode` [启动 task](https://docs.biomni.phylo.bio/api-reference/pages/start-task.md)，
  agent 会先生成计划供您审批，然后再开始工作。
* [错误处理](https://docs.biomni.phylo.bio/api/errors.md)涵盖状态码、重试与退避策略。

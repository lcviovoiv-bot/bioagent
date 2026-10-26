# Biomni SSE 回调协议完整清单（45 事件）

来源：前端 `allsrc.js` 逆向，`EventSource.addEventListener()` 全部监听事件。
生成：2026-10-20 第 26 轮。
端点：`/v2/agent/{sid}/{stream}?source_message_id={msg_id}&platform=web&queue_wait=1&client_stream_id={uuid}&reconnect_attempt={n}&total_reconnects={n}`

---

## 一、HPC 回调（核心，观察作业全流程）

| 事件 | 载荷（metadata） | 语义 |
|---|---|---|
| `hpc_job_update` | `job_id`, `tool_id`, `status`, `error_message` | 单个 HPC 作业状态更新；`job_id` 前缀 `pipeline_` 或 `tool_id` 前缀 `pipeline:` 归为流水线；终态 completed/failed/cancelled 触发桌面通知 |
| `hpc_pipeline_update` | `run_id`（必需） | 流水线状态增量合并（`ta.pV(new, prev)`） |
| `hpc_callback` | 通用 | HPC 通用回调事件（独立于 job/pipeline） |
| `bg_callback` | 通用 | 后台回调事件 |

## 二、消息/执行生命周期

| 事件 | 语义 |
|---|---|
| `agent_message` | agent 回复正文 |
| `answer` | 最终答案 |
| `message_injected` | 注入消息 |
| `thinking` / `thinking_delta` | 思考中 / 思考增量（`stream_id` = `lastEventId`） |
| `reasoning_title` | 推理标题 |
| `tool_use_start` | 工具调用开始 |
| `tool_call` | 工具调用（tentative 临时态） |
| `tool_results` | 工具结果 |
| `tool_output_chunk` | 工具输出分片 |
| `stream_reset` | 流重置 |
| `compacting` | 上下文压缩中 |
| `paused` | 暂停 |
| `complete` | 完成（关闭 SSE，`V()`） |
| `agent_error` / `error` | agent 错误 / 服务器错误（关闭 SSE） |

## 三、会话/状态

| 事件 | 语义 |
|---|---|
| `session_status_update` | 会话状态更新 |
| `session_name_updated` | 会话改名 |
| `checkpoint_saving` / `checkpoint_saved` | 检查点保存中/已保存 |
| `workspace_restoring` / `workspace_ready` / `workspace_setup` | 工作区恢复/就绪/建立 |
| `queue_wait` | 排队等待 |
| `plan_state_changed` | 计划状态变化 |
| `app_view_state_changed` / `app_data_changed` | 应用视图/数据变化 |
| `model_switched` / `model_fallback` / `model_recovery` | 模型切换/降级/恢复 |
| `mcp_reauthorization_required` | MCP 需重新授权（server_id/display_name/auth_mode） |
| `scientific_review_request_changed` | 科学评审请求变化 |
| `subagent_thinking` / `subagent_tool_result` / `subagent_completed` | 子代理三阶段 |
| `connected` | 连接建立 |
| `navigate` / `navigateerror` / `navigatesuccess` | 导航事件 |
| `ui_event` | UI 事件 |
| `focusin` | 聚焦 |

## 四、进度文案映射（前端 progress 状态 → 文案）

- `checkpoint_saving` → "Saving Checkpoint"
- `checkpoint_saved` → "Checkpoint Saved"
- `tool_use_start` / `tool_call` / `tool_results` / `model_recovery` / `model_fallback` → "Executing"
- 默认 → "Thinking"

---

## 五、前端 onEvent 分发层（`switch(e.type)` 的 case）

`agent_message`、`message_injected`、`tool_call`、`tool_results`、`tool_output_chunk`、`subagent_tool_result`、`subagent_thinking`、`subagent_completed`、`plan_state_changed`、`app_view_state_changed`、`model_switched`、`mcp_reauthorization_required`、`scientific_review_request_changed`、`hpc_pipeline_update`、`hpc_job_update`、`thinking`、`notebook`、`markdown`、`code`、`chart`、`excel`、`pdf`、`image`、`tiff`、`molstar`、`igv`、`seqviz`、`tabular`、`webpage`、`app`、`slide`

（后 12 个是「结果渲染类型」，决定回调产物在前端以何种 UI 形态展示。）

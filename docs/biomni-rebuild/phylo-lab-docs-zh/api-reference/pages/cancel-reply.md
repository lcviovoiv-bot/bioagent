> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 取消回复

> 在该回复仍在撰写时停止智能体。

取消该消息所属的任务，因为智能体一次只处理一个回复。等价于 `POST /tasks/{task_id}/cancel`。

## OpenAPI

````yaml api-reference/openapi.json POST /experimental/tasks/{task_id}/messages/{message_id}/cancel
openapi: 3.1.0
info:
  title: Phylo API — V1
  description: Public API for Phylo, the biomedical AI agent platform.
  version: 0.1.0
servers:
  - url: https://api.phylo.bio/v1
    description: >-
      Self-serve platform. Enterprise customers should contact the Phylo team to
      get their API base URL. Learn more at https://phylo.bio/enterprise.
security: []
paths:
  /experimental/tasks/{task_id}/messages/{message_id}/cancel:
    post:
      tags:
        - messages
      summary: Cancel a reply
      description: Stop the agent while it is writing this reply.
      operationId: >-
        cancel_message_experimental_tasks__task_id__messages__message_id__cancel_post
      parameters:
        - name: message_id
          in: path
          required: true
          schema:
            type: string
            title: Message Id
        - name: task_id
          in: path
          required: true
          schema:
            type: string
            title: Task Id
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CancelMessageRequest'
              default:
                force: false
            examples:
              graceful:
                summary: Graceful — settles at `cancelling` then `cancelled` (default)
                value: {}
              force:
                summary: Force — settles at `cancelled` immediately
                value:
                  force: true
      responses:
        '200':
          description: Cancel accepted.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/MessageStatusAck'
              examples:
                graceful:
                  summary: Graceful cancel — settles at `cancelling` then `cancelled`
                  value:
                    type: message_status
                    id: msg_1a0ef0fa8e26
                    status: cancelling
                force:
                  summary: Force cancel — settles immediately
                  value:
                    type: message_status
                    id: msg_1a0ef0fa8e26
                    status: cancelled
      security:
        - bearerAuth: []
components:
  schemas:
    CancelMessageRequest:
      properties:
        force:
          type: boolean
          title: Force
          default: false
      additionalProperties: false
      type: object
      title: CancelMessageRequest
      description: Omit the body for a graceful cancel.
    MessageStatusAck:
      properties:
        type:
          type: string
          const: message_status
          title: Type
          default: message_status
        id:
          type: string
          title: Id
        status:
          type: string
          enum:
            - cancelling
            - cancelled
            - backgrounded
          title: Status
      type: object
      required:
        - id
        - status
      title: MessageStatusAck
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。

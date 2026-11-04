# 运行科学审查

> 检查已完成任务分析的科学准确性。

审查 agent 会重新阅读已完成任务的分析，并检查其科学准确性、数据的正确使用、无依据的声明以及已说明的局限性。处于 `idle` 或仍在 `running` 的任务没有可审查的内容。

审查在后台运行。此调用立即返回 `status: "running"`，不返回审查本身。审查完成后，`GET /tasks/{task_id}` 的 `reviews` 中会出现新条目。使用该条目的 `message_id` 通过 `GET /tasks/{task_id}/messages/{message_id}` 读取审查结果。

在审查运行期间调用此接口会返回运行中的状态。在审查完成后调用会启动新的审查，替换之前的结果。


## OpenAPI

````yaml api-reference/openapi.json POST /experimental/tasks/{task_id}/review
openapi: 3.1.0
info:
  title: Phylo API — V1
  description: Public API for Phylo, the biomedical AI agent platform.
  version: 0.1.0
servers:
  - url: https://bioagent.cloud/v1
    description: >-
      Self-serve platform. Enterprise customers should contact the Phylo team to
      get their API base URL. Learn more at https://bioagent.cloud/enterprise.
security: []
paths:
  /experimental/tasks/{task_id}/review:
    post:
      tags:
        - tasks
      summary: Run a Scientific Review of a Task
      description: Check a completed task's analysis for scientific accuracy.
      operationId: review_task_experimental_tasks__task_id__review_post
      parameters:
        - name: task_id
          in: path
          required: true
          schema:
            type: string
            title: Task Id
      responses:
        '200':
          description: The review is running in the background.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/TaskReviewAck'
              example:
                type: task_review
                id: tsk_014MUnN99MEVcklVXXfFbxXb
                status: running
      security:
        - bearerAuth: []
components:
  schemas:
    TaskReviewAck:
      properties:
        type:
          type: string
          const: task_review
          title: Type
          default: task_review
        id:
          type: string
          title: Id
        status:
          type: string
          enum:
            - running
            - done
            - failed
          title: Status
      type: object
      required:
        - id
        - status
      title: TaskReviewAck
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

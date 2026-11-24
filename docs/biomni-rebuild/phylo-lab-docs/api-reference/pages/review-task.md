> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Run a scientific review

> Check a completed task's analysis for scientific accuracy.

> **Partially available on BioAgent:** the call is accepted, but a finished review is not yet listed in `reviews` on `GET /tasks/{task_id}`. Read the reviewer's output from the task's messages instead.

A reviewer agent re-reads a completed task's analysis and checks it for scientific accuracy, correct use of the data, unsupported claims, and stated limitations. A task that is `idle` or still `running` has nothing to review.

The review runs in the background. This call returns immediately with `status: "running"` and does not return the review itself. When it finishes, a new entry appears in `reviews` on `GET /tasks/{task_id}`. Read the findings with `GET /tasks/{task_id}/messages/{message_id}` using that entry's exact `message_id`.

Calling this while a review is running returns the running state. Calling it after a review finishes starts a new one that replaces the previous result.


## OpenAPI

````yaml api-reference/openapi.json POST /experimental/tasks/{task_id}/review
openapi: 3.1.0
info:
  title: BioAgent API — V1
  description: Public API for BioAgent, the biomedical AI agent platform.
  version: 0.1.0
servers:
  - url: https://bioagent.cloud/api/v1
    description: >-
      BioAgent public API base URL. Every endpoint on this page is served from
      this host.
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

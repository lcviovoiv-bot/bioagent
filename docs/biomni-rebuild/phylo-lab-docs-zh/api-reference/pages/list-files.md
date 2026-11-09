> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# List files

> List the files uploaded to a project.

Returns metadata, not contents. Download a file with `GET /experimental/files/{id}/content`. Pass a file's `id` in `file_ids` on `POST /experimental/tasks/{id}/messages` to attach it to a task.


## OpenAPI

````yaml api-reference/openapi.json GET /experimental/files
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
  /experimental/files:
    get:
      tags:
        - files
      summary: List files
      description: List the files uploaded to a project.
      operationId: list_files_experimental_files_get
      parameters:
        - name: project_id
          in: query
          required: true
          schema:
            type: string
            title: Project Id
        - name: limit
          in: query
          required: false
          schema:
            type: integer
            maximum: 100
            minimum: 1
            description: Maximum objects to return.
            default: 20
            title: Limit
          description: Maximum objects to return.
        - name: before_id
          in: query
          required: false
          schema:
            anyOf:
              - type: string
              - type: 'null'
            title: Before Id
        - name: after_id
          in: query
          required: false
          schema:
            anyOf:
              - type: string
              - type: 'null'
            title: After Id
      responses:
        '200':
          description: Page of files uploaded to the project, newest first.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/FileList'
              example:
                type: list
                data:
                  - id: file_010kaWC7SjxErybg3OdscqX8
                    type: file
                    created_at: '2026-08-12T22:06:06.837000Z'
                    filename: wgs_sample.cram
                    size_bytes: 21474836480
                    purpose: input
                    mime_type: application/octet-stream
                    project_id: prj_014OwAG97UY0UfcHlLHQRnKO
                    platform: api
                  - id: file_017jG6PPIYy41dqnVz47lrmo
                    type: file
                    created_at: '2026-08-12T22:05:08.095000Z'
                    filename: patient001_brca1.vcf
                    size_bytes: 4321
                    purpose: input
                    mime_type: text/plain
                    project_id: prj_014OwAG97UY0UfcHlLHQRnKO
                    platform: api
                has_more: false
                first_id: file_010kaWC7SjxErybg3OdscqX8
                last_id: file_017jG6PPIYy41dqnVz47lrmo
      security:
        - bearerAuth: []
components:
  schemas:
    FileList:
      properties:
        type:
          type: string
          const: list
          title: Type
          default: list
        data:
          items:
            $ref: '#/components/schemas/File'
          type: array
          title: Data
        has_more:
          type: boolean
          title: Has More
          default: false
        first_id:
          anyOf:
            - type: string
            - type: 'null'
          title: First Id
        last_id:
          anyOf:
            - type: string
            - type: 'null'
          title: Last Id
      type: object
      required:
        - data
      title: FileList
    File:
      properties:
        id:
          type: string
          title: Id
        type:
          type: string
          const: file
          title: Type
          default: file
        created_at:
          type: string
          format: date-time
          title: Created At
        filename:
          type: string
          title: Filename
        size_bytes:
          type: integer
          title: Size Bytes
        purpose:
          type: string
          enum:
            - input
            - output
          title: Purpose
        mime_type:
          anyOf:
            - type: string
            - type: 'null'
          title: Mime Type
        task_id:
          anyOf:
            - type: string
            - type: 'null'
          title: Task Id
        project_id:
          anyOf:
            - type: string
            - type: 'null'
          title: Project Id
        platform:
          type: string
          enum:
            - api
            - mcp
            - web
            - desktop
            - mobile
          title: Platform
          default: api
      type: object
      required:
        - id
        - created_at
        - filename
        - size_bytes
        - purpose
      title: File
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.

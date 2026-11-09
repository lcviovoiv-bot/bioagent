> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Delete a project

> Delete a project and everything in it.

Its tasks and files become inaccessible immediately. This cannot be undone.


## OpenAPI

````yaml api-reference/openapi.json DELETE /projects/{project_id}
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
  /projects/{project_id}:
    delete:
      tags:
        - projects
      summary: Delete a project
      description: Delete a project and everything in it.
      operationId: delete_project_projects__project_id__delete
      parameters:
        - name: project_id
          in: path
          required: true
          schema:
            type: string
            title: Project Id
      responses:
        '200':
          description: Confirmation that the project was deleted.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ProjectDeleted'
              example:
                type: project_deleted
                id: prj_0126xxQZB9MmSUaTs1MtRAgU
      security:
        - bearerAuth: []
components:
  schemas:
    ProjectDeleted:
      properties:
        type:
          type: string
          const: project_deleted
          title: Type
          default: project_deleted
        id:
          type: string
          title: Id
      type: object
      required:
        - id
      title: ProjectDeleted
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.

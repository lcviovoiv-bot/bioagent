> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Get a project

> Get a project by id.



## OpenAPI

````yaml api-reference/openapi.json GET /projects/{project_id}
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
    get:
      tags:
        - projects
      summary: Get a project
      description: Get a project by id.
      operationId: get_project_projects__project_id__get
      parameters:
        - name: project_id
          in: path
          required: true
          schema:
            type: string
            title: Project Id
      responses:
        '200':
          description: Project record.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Project'
              example:
                id: prj_014OwAG97UY0UfcHlLHQRnKO
                type: project
                title: BRCA1 variant workup
                description: Clinical genomics workup for three BRCA1 variants.
                created_at: '2026-08-12T21:21:01.919000Z'
                updated_at: '2026-08-12T22:05:44.612000Z'
      security:
        - bearerAuth: []
components:
  schemas:
    Project:
      properties:
        id:
          type: string
          title: Id
        type:
          type: string
          const: project
          title: Type
          default: project
        title:
          type: string
          title: Title
        description:
          anyOf:
            - type: string
            - type: 'null'
          title: Description
          description: Free-text description of the project.
        created_at:
          type: string
          format: date-time
          title: Created At
        updated_at:
          anyOf:
            - type: string
              format: date-time
            - type: 'null'
          title: Updated At
      type: object
      required:
        - id
        - title
        - created_at
      title: Project
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.

> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 获取分片上传地址

> 获取分片上传中各分片的 PUT 地址。

仅当 `POST /experimental/files` 返回 `upload_type: "multipart"` 时使用。传入该响应中的 `upload_id` 与你要上传的分片编号；每个分片会获得一个 PUT URL。

你可以分批请求分片。把每个分片 PUT 到它的 URL，保留每个响应的 `ETag`，然后把每个 `{part_number, etag}` 传给 `POST /experimental/files/{file_id}/finalize`。

## OpenAPI

````yaml api-reference/openapi.json POST /experimental/files/{file_id}/parts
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
  /experimental/files/{file_id}/parts:
    post:
      tags:
        - files
      summary: Get multipart part URLs
      description: Get upload URLs for a multipart upload's parts.
      operationId: get_part_urls_experimental_files__file_id__parts_post
      parameters:
        - name: file_id
          in: path
          required: true
          schema:
            type: string
            title: File Id
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/PartUrlsRequest'
            examples:
              first_batch:
                summary: URLs for parts 1–3
                value:
                  upload_id: 2~aBcD…
                  part_numbers:
                    - 1
                    - 2
                    - 3
      responses:
        '200':
          description: Presigned PUT URL per requested part number.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/UploadPartUrls'
              example:
                type: upload_part_urls
                part_urls:
                  '1': >-
                    https://<bucket>.s3.us-west-2.amazonaws.com/orgs/<org>/users/<user>/uploads/projects/proj_6b3606df1c/wgs_sample.cram?uploadId=aUU9ZO9qqsHiXssnDqXzfUlAMHYzK537OiMUJrsJrfsCoHXFm...&partNumber=1&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=...
                  '2': >-
                    https://<bucket>.s3.us-west-2.amazonaws.com/orgs/<org>/users/<user>/uploads/projects/proj_6b3606df1c/wgs_sample.cram?uploadId=aUU9ZO9qqsHiXssnDqXzfUlAMHYzK537OiMUJrsJrfsCoHXFm...&partNumber=2&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=...
                  '3': >-
                    https://<bucket>.s3.us-west-2.amazonaws.com/orgs/<org>/users/<user>/uploads/projects/proj_6b3606df1c/wgs_sample.cram?uploadId=aUU9ZO9qqsHiXssnDqXzfUlAMHYzK537OiMUJrsJrfsCoHXFm...&partNumber=3&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=...
      security:
        - bearerAuth: []
components:
  schemas:
    PartUrlsRequest:
      properties:
        upload_id:
          type: string
          title: Upload Id
        part_numbers:
          items:
            type: integer
          type: array
          minItems: 1
          title: Part Numbers
          description: 1-based part numbers
      additionalProperties: false
      type: object
      required:
        - upload_id
        - part_numbers
      title: PartUrlsRequest
      description: Ask for presigned PUT URLs for a multipart upload's parts.
    UploadPartUrls:
      properties:
        type:
          type: string
          const: upload_part_urls
          title: Type
          default: upload_part_urls
        part_urls:
          additionalProperties:
            type: string
          type: object
          title: Part Urls
      type: object
      required:
        - part_urls
      title: UploadPartUrls
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。

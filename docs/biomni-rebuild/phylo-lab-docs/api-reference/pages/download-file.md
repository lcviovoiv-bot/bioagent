# Download a file

> Download an input or result file.

Usually returns `302 Found` with a `Location` header that points to a short-lived download link. If the file is served directly, it returns `200` with the file contents instead. Use a client that follows redirects, such as `curl -L`, to handle both:

```bash
curl -L -o data.csv \
  -H "Authorization: Bearer $BIOAGENT_API_KEY" \
  https://api.bioagent.cloud/v1/experimental/files/file_014Cj9dpG90jsSrTLXhguYoq/content
```

The `file_id` comes from [Upload a file](/docs/api-reference/pages/upload-file) or [List files](/docs/api-reference/pages/list-files). For files a task produced, use [Download a result](/docs/api-reference/pages/download-result) with the `result_id` instead.

## OpenAPI

````yaml
openapi: 3.1.0
info:
  title: BioAgent API — V1
  description: Public API for BioAgent, the biomedical AI agent platform.
  version: 0.1.0
servers:
  - url: https://api.bioagent.cloud/v1
    description: >-
      Self-serve platform. Enterprise customers should contact the BioAgent team to
      get their API base URL. Learn more at https://bioagent.cloud/enterprise.
security: []
paths:
  /experimental/files/{file_id}/content:
    get:
      tags:
        - files
      summary: Download a file
      description: Download an input or result file.
      operationId: download_file_experimental_files__file_id__content_get
      parameters:
        - name: file_id
          in: path
          required: true
          schema:
            type: string
            title: File Id
      responses:
        '200':
          description: File contents returned inline.
          content:
            application/json:
              schema: {}
            application/octet-stream: {}
        '302':
          description: Redirect to a short-lived download link for the file.
          headers:
            Location:
              description: Short-lived download link (≈5 min TTL).
              schema:
                type: string
                format: uri
      security:
        - bearerAuth: []
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      description: Requires an API key. See the Authentication guide.

````

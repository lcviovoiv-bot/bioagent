# BioAgent MCP server (`services/mcp-server`)

The public MCP endpoint that lets Claude Desktop, Cursor, and any other MCP
client drive BioAgent — a **1:1 mirror of `mcp.phylo.bio`**, re-hosted on
BioAgent's own authorization server and API.

- Twelve tools, schema-identical to the capture in
  [`contract/mcp-tools-2026-11-30.json`](contract/mcp-tools-2026-11-30.json).
  `tests/mcp/mcp-contract.test.ts` asserts deep equality, so drift fails CI
  instead of surfacing as a client-side type error.
- OAuth 2.1 authorization server: RFC 9728 discovery, RFC 8414 metadata, open
  dynamic client registration (RFC 7591), PKCE `S256` only, RS256 access tokens
  verified against a local JWKS.
- Tool calls are forwarded to BioAgent's own `/api/v1/*` with the caller's
  subject and tenant in `X-BioAgent-*` headers.

## Why a separate service

The Streamable HTTP transport needs to hold `wait_for_next_update` open for
tens of seconds. Running that inside the Next.js request handler would tie up a
serverless slot per poll and couple the public MCP surface to the web app's
deploy cadence. This service is stateless (apart from in-flight OAuth codes) and
scales horizontally — give every replica the same `MCP_SIGNING_KEY_PEM`.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/.well-known/oauth-protected-resource/mcp` | RFC 9728 resource metadata; `resource` + `authorization_servers` |
| `GET` | `/.well-known/oauth-authorization-server` | RFC 8414 AS metadata (`S256` only, DCR endpoint) |
| `GET` | `/.well-known/jwks.json` | RS256 public key (`kid`, `use=sig`) |
| `POST` | `/oauth2/register` | RFC 7591 dynamic client registration → `201` |
| `GET` | `/oauth2/authorize` | Validates the request, mints a signed consent carrier |
| `POST` | `/oauth2/authorize/consent` | Gateway-authenticated subject (`X-MCP-User`) → `302` with `code` |
| `POST` | `/oauth2/token` | `authorization_code` (PKCE verify) and `refresh_token` (rotating) |
| `POST` | `/mcp` | Streamable HTTP JSON-RPC (`initialize`, `tools/list`, `tools/call`, …) |
| `GET` | `/healthz` | Liveness |

`GET /mcp` returns `405` with `Allow: POST, DELETE, OPTIONS` — the endpoint has no
server-initiated stream. `DELETE /mcp` is a `204` no-op: no session state is kept.

## Authorization chain

```
client                          mcp-server                     BioAgent API
  │ GET /.well-known/oauth-protected-resource/mcp  │                 │
  │ POST /oauth2/register (redirect_uris, "none")  │                 │
  │ GET  /oauth2/authorize?code_challenge=…        │                 │
  │      ← consent page / request_token            │                 │
  │ POST /oauth2/authorize/consent + X-MCP-User    │                 │
  │      ← 302 redirect_uri?code=…                 │                 │
  │ POST /oauth2/token (code_verifier)             │                 │
  │      ← access_token (300s) + refresh_token     │                 │
  │ POST /mcp {tools/call}                         │                 │
  │                                                │── /api/v1/… ───▶│
```

The service never authenticates a human. The gateway in front of it does, and
says so with `X-MCP-User` (plus optional `X-MCP-Org` / `X-MCP-Workspace`). That
is the same trust boundary the settings API uses for its session cookie, without
duplicating it.

## Tools

Each tool maps to exactly one upstream resource (`src/routes.ts` is the table).

| Tool | Upstream |
|---|---|
| `start_new_task` | `POST /api/v1/experimental/tasks` → `POST …/{id}/messages` |
| `send_message` | `POST /api/v1/experimental/tasks/{id}/messages` |
| `wait_for_next_update` | `GET /api/v1/experimental/tasks/{id}` polled (no streaming in `/v1`) |
| `list_tasks` | `GET /api/v1/experimental/tasks` |
| `request_review` | `POST /api/v1/experimental/tasks/{id}/review` |
| `list_result_files` | `GET /api/v1/experimental/tasks/{id}/results` |
| `upload_file` | `POST /api/v1/experimental/files` → `POST …/{id}/finalize` |
| `list_files` | `GET /api/v1/experimental/files` |
| `create_project` | `POST /api/v1/projects` |
| `list_projects` | `GET /api/v1/projects` |
| `list_workspaces` | `GET /api/organizations` (internal; no `/v1` equivalent) |
| `switch_workspace` | `POST /api/organizations/active` (internal) |

`wait_for_next_update` caps the wait twice: the caller's `max_wait_seconds` and
`BIOAGENT_MCP_MAX_LONG_POLL_SECONDS`. On timeout it returns
`timed_out: true` with the last known status and the web `url` instead of
blocking indefinitely — a client that polls forever looks broken to the user.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `MCP_ISSUER` | `http://127.0.0.1:43128` | AS issuer; must be https unless loopback |
| `MCP_RESOURCE` | `${MCP_ISSUER}/mcp` | RFC 9728 resource id, also the token `aud` |
| `MCP_SIGNING_KEY_PEM` | *(generated)* | RSA private key; set it in production |
| `MCP_SIGNING_KEY_ID` | `bioagent-mcp-1` | JWKS `kid` |
| `MCP_PORT` / `MCP_HOST` | `43128` / `0.0.0.0` | Listener |
| `MCP_ACCESS_TOKEN_TTL` | `300` | Matches upstream |
| `BIOAGENT_API_BASE_URL` | `http://127.0.0.1:43127` | Where `/api/v1` lives |
| `BIOAGENT_MCP_UPSTREAM_TOKEN` | — | Bearer credential for the BioAgent API |
| `BIOAGENT_WEB_BASE_URL` | `https://bioagent.cloud` | Builds the `url` field in results |
| `BIOAGENT_MCP_MAX_LONG_POLL_SECONDS` | `120` | Ceiling for `wait_for_next_update` |

## Running

```bash
npx tsx services/mcp-server/index.ts
curl -s http://127.0.0.1:43128/.well-known/oauth-protected-resource/mcp | jq
```

Point a client at it (Claude Desktop `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "bioagent": { "type": "http", "url": "https://mcp.bioagent.cloud/mcp" }
  }
}
```

Clients discover the authorization server from the `WWW-Authenticate` challenge
on an unauthenticated request, register themselves, and run the PKCE flow.

## Contract

`contract/mcp-tools-2026-11-30.json` is a verbatim copy of the twelve
`tools/list` objects captured from `mcp.phylo.bio` on 2026-11-30 (descriptions
included). Regenerate only from a fresh capture:

```bash
node services/mcp-server/scripts/vendor-contract.mjs --from <capture>/mcp-tools-2026-11-30.json
```

## Tests

```bash
npx tsx --import ./scripts/test-env.ts --test services/../tests/mcp/*.test.ts
```

`tests/mcp/mcp-server-*.test.ts` drive the full chain over a real socket:
discovery → DCR → PKCE → token → JWKS signature check → `tools/list` → all twelve
`tools/call` against a stub upstream.

## Known gaps (inherited from the contract, not from this code)

- No download tool: `list_result_files` returns names and counts only, so a
  client cannot read result contents. Adding one would break the 12-tool parity
  this service exists to preserve.
- `upload_file` takes small text payloads. Multipart upload (`parts` +
  `finalize`) exists in `/api/v1` but is not exposed as a tool.
- `list_workspaces` / `switch_workspace` hit product-internal endpoints and need
  `Authorization` that only the gateway can supply; they return
  `upstream_unauthorized` when that is missing rather than pretending to work.

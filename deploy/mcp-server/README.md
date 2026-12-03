# BioAgent MCP Server — Deployment & Operator Runbook

Deployment assets for the standalone external **BioAgent MCP Server**
(`services/mcp-server/`, 12 tools, OAuth 2.1 DCR + PKCE `S256` + RFC 9728
`/.well-known/oauth-protected-resource/mcp`), exposed at
`https://mcp.bioagent.cloud` behind Nginx and bound locally on
`127.0.0.1:43128`.

BioAgent 独立外部 MCP 服务运维部署手册（用于 Claude Desktop、Cursor 等外部
MCP 客户端接入 `https://mcp.bioagent.cloud/mcp`）。

## Files / 文件清单

| File | Purpose / 用途 |
|---|---|
| `bioagent-mcp.service` | Hardened systemd unit (`User=biomni`, `MemoryMax=512M`, `127.0.0.1:43128`) |
| `mcp-server.env.example` | Complete environment template for `/opt/biomni/mcp-server.env` (placeholders only) |
| `nginx-mcp.conf` | TLS reverse proxy for `mcp.bioagent.cloud` (`proxy_buffering off`, 660s long-poll read timeout) |
| `healthcheck-mcp.sh` | LF-only bash liveness + RFC 9728 + 401 `WWW-Authenticate` probe |

---

## 1. Prerequisites & Install / 前置检查与安装

1. Confirm the BioAgent repository is deployed at `/opt/biomni/app` with
   `node_modules` installed and the `biomni` system user exists.
2. Check port `43128` is free on loopback (if the host previously ran a legacy
   `biomni-gateway.service` on `:43128`, move or stop it before starting
   `bioagent-mcp.service`):

```bash
ss -tlnp | grep 43128 || echo "port 43128 is free"
```

3. Generate a dedicated RS256 signing key (do **not** leave
   `MCP_SIGNING_KEY_FILE`/`MCP_SIGNING_KEY_PEM` unset in production, or tokens
   break on restart/multi-replica):

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
  -out /opt/biomni/mcp-signing.pem
chmod 600 /opt/biomni/mcp-signing.pem
chown biomni:biomni /opt/biomni/mcp-signing.pem
```

4. Install the env template, healthcheck script, and systemd unit:

```bash
install -m 600 -o biomni -g biomni deploy/mcp-server/mcp-server.env.example /opt/biomni/mcp-server.env
install -m 755 -o biomni -g biomni deploy/mcp-server/healthcheck-mcp.sh /opt/biomni/healthcheck-mcp.sh
install -m 644 deploy/mcp-server/bioagent-mcp.service /etc/systemd/system/bioagent-mcp.service
```

If files were copied from a Windows checkout, ensure LF endings on the shell
script and unit file:

```bash
sed -i 's/\r$//' /opt/biomni/healthcheck-mcp.sh /etc/systemd/system/bioagent-mcp.service
```

---

## 2. Environment Dual-Check / 环境变量双检

Edit `/opt/biomni/mcp-server.env` and verify every critical setting before
starting the unit:

- `MCP_ISSUER=https://mcp.bioagent.cloud` — must be `https://` (non-loopback
  plaintext is refused at startup).
- `MCP_RESOURCE=https://mcp.bioagent.cloud/mcp` — matches the public MCP URL
  and JWT `aud`.
- `MCP_SIGNING_KEY_FILE=/opt/biomni/mcp-signing.pem` (mode `0600`, owned by
  `biomni:biomni`) and `MCP_SIGNING_KEY_ID=bioagent-mcp-1`.
- `BIOAGENT_API_BASE_URL` — set to `http://127.0.0.1:3000` when co-located with
  `biomni.service` on Tencent Cloud (or `http://127.0.0.1:43127` for default
  Next.js port).
- `BIOAGENT_WEB_BASE_URL=https://bioagent.cloud`.
- `BIOAGENT_MCP_UPSTREAM_TOKEN` — replace `REPLACE_WITH_BIOAGENT_MCP_UPSTREAM_TOKEN`
  with the real service-to-service Bearer token accepted by BioAgent API.
- `BIOAGENT_MCP_MAX_LONG_POLL_SECONDS=120` (must stay strictly below Nginx
  `proxy_read_timeout 660s`).

Quick preflight check (never prints secret values):

```bash
stat -c '%a %U:%G %n' /opt/biomni/mcp-server.env /opt/biomni/mcp-signing.pem
grep -n 'REPLACE_WITH_' /opt/biomni/mcp-server.env && echo "ERROR: unreplaced placeholder" || echo "OK: no placeholders"
```

---

## 3. TLS & Nginx / 反向代理与证书配置

1. Provision TLS certificates for `mcp.bioagent.cloud` (e.g. via certbot):

```bash
certbot certonly --nginx -d mcp.bioagent.cloud
```

2. Install and reload `nginx-mcp.conf`:

```bash
install -m 644 deploy/mcp-server/nginx-mcp.conf /etc/nginx/sites-available/bioagent-mcp.conf
ln -sf /etc/nginx/sites-available/bioagent-mcp.conf /etc/nginx/sites-enabled/bioagent-mcp.conf
nginx -t && systemctl reload nginx
```

> **Security note / 安全提示**: `nginx-mcp.conf` explicitly clears client
> `X-MCP-User`, `X-MCP-Org`, and `X-MCP-Workspace` headers on `/oauth2/*` and
> `/oauth/*`. Wire an `auth_request` subrequest against BioAgent's session
> gateway before enabling interactive browser consent on
> `/oauth2/authorize/consent`.

---

## 4. Enable systemd Service / 启动与自启

```bash
systemctl daemon-reload
systemctl enable --now bioagent-mcp.service
systemctl status bioagent-mcp.service --no-pager
journalctl -u bioagent-mcp -n 50 --no-pager
```

Confirm the startup log prints:
- `[mcp] listening on http://127.0.0.1:43128`
- `[mcp] resource   https://mcp.bioagent.cloud/mcp`
- **No** warning about `MCP_SIGNING_KEY_PEM is unset` or `BIOAGENT_MCP_UPSTREAM_TOKEN is unset`.

---

## 5. Verify / 验收检查

Run the healthcheck against both local loopback and the public TLS domain:

```bash
# Local loopback + systemd check
/opt/biomni/healthcheck-mcp.sh

# Public HTTPS end-to-end check through Nginx
/opt/biomni/healthcheck-mcp.sh --base-url https://mcp.bioagent.cloud --skip-systemd
```

Expected exit code `0` and single JSON line:

```json
{"status":"ok","healthz":200,"protectedResourceMetadata":200,"authorizationServerMetadata":200,"mcpAuthBoundary":401,"baseUrl":"https://mcp.bioagent.cloud"}
```

MCP client configuration example (Claude Desktop / Cursor):

```json
{
  "mcpServers": {
    "bioagent": {
      "type": "http",
      "url": "https://mcp.bioagent.cloud/mcp"
    }
  }
}
```

---

## 6. Rollback & Key Rotation / 回滚与密钥轮换

### Rollback / 回滚

```bash
# 1. Stop and disable the MCP server (does not affect biomni.service)
systemctl disable --now bioagent-mcp.service

# 2. Remove the Nginx site and reload
rm -f /etc/nginx/sites-enabled/bioagent-mcp.conf
nginx -t && systemctl reload nginx
```

### RS256 Key Rotation / 密钥轮换

1. Generate a new RSA-2048 key file (e.g. `/opt/biomni/mcp-signing-v2.pem`,
   `0600`, `biomni:biomni`).
2. Update `MCP_SIGNING_KEY_FILE` and bump `MCP_SIGNING_KEY_ID` (e.g.
   `bioagent-mcp-2`) in `/opt/biomni/mcp-server.env`.
3. `systemctl restart bioagent-mcp.service` and re-run
   `/opt/biomni/healthcheck-mcp.sh`. Existing access tokens expire within
   `MCP_ACCESS_TOKEN_TTL` (300s) and clients automatically re-authenticate.

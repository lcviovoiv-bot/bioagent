/**
 * Validates deployment assets under `deploy/mcp-server/` against
 * `services/mcp-server/` so unit files, nginx routes, env templates,
 * healthchecks, and brand strings never drift out of sync.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { configFromEnv } from "../../services/mcp-server/src/config";
import { createMcpApp } from "../../services/mcp-server/src/app";
import { generateSigningMaterial } from "../../services/mcp-server/src/jwt";
import { startServer } from "../../services/mcp-server/src/serve";
import { mintAccessToken } from "../../services/mcp-server/src/app";

const ROOT = process.cwd();
const DEPLOY_DIR = join(ROOT, "deploy", "mcp-server");
const SERVER_DIR = join(ROOT, "services", "mcp-server");

function readDeployFile(name: string): string {
  return readFileSync(join(DEPLOY_DIR, name), "utf8");
}

/** Extract every env key referenced as `env.FOO` or `process.env.FOO`. */
function extractEnvKeys(source: string): string[] {
  const keys = new Set<string>();
  const re = /\b(?:process\.)?env\.([A-Z][A-Z0-9_]+)\b/g;
  for (const match of source.matchAll(re)) {
    keys.add(match[1]);
  }
  return [...keys].sort();
}

/** Parse documented env keys (both active `KEY=val` and commented `# KEY=val`). */
function parseEnvTemplate(content: string): {
  documented: Set<string>;
  active: Record<string, string>;
} {
  const documented = new Set<string>();
  const active: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const commented = /^#\s*([A-Z][A-Z0-9_]+)\s*=(.*)$/.exec(trimmed);
    if (commented) {
      documented.add(commented[1]);
      continue;
    }
    const plain = /^([A-Z][A-Z0-9_]+)\s*=(.*)$/.exec(trimmed);
    if (plain) {
      documented.add(plain[1]);
      active[plain[1]] = plain[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return { documented, active };
}

describe("MCP server deployment config", () => {
  it("ships all five required deployment files with LF-only line endings", () => {
    const required = [
      "bioagent-mcp.service",
      "mcp-server.env.example",
      "nginx-mcp.conf",
      "healthcheck-mcp.sh",
      "README.md",
    ];
    for (const file of required) {
      const content = readDeployFile(file);
      assert.ok(content.length > 0, `${file} must not be empty`);
      assert.equal(content.includes("\r"), false, `${file} must use LF-only line endings (found CR)`);
    }
  });

  it("documents every env var read by services/mcp-server/src/config.ts and index.ts", () => {
    const configSrc = readFileSync(join(SERVER_DIR, "src", "config.ts"), "utf8");
    const indexSrc = readFileSync(join(SERVER_DIR, "index.ts"), "utf8");
    const expectedKeys = [...new Set([...extractEnvKeys(configSrc), ...extractEnvKeys(indexSrc)])].sort();
    assert.ok(expectedKeys.length >= 10, `expected at least 10 env keys, found ${expectedKeys.length}`);

    const envExample = readDeployFile("mcp-server.env.example");
    const { documented, active } = parseEnvTemplate(envExample);

    for (const key of expectedKeys) {
      assert.ok(documented.has(key), `mcp-server.env.example is missing env key: ${key}`);
    }

    // Active template values must parse cleanly through configFromEnv().
    const parsed = configFromEnv(active);
    assert.equal(parsed.issuer, "https://mcp.bioagent.cloud");
    assert.equal(parsed.resource, "https://mcp.bioagent.cloud/mcp");
    assert.equal(parsed.webBaseUrl, "https://bioagent.cloud");
    assert.equal(parsed.allowInsecureIssuer, false);
    assert.equal(parsed.tokenTtlSeconds, 300);
    assert.equal(parsed.maxLongPollSeconds, 120);
  });

  it("contains zero real secrets or private keys in mcp-server.env.example", () => {
    const envExample = readDeployFile("mcp-server.env.example");
    assert.doesNotMatch(envExample, /-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    assert.match(envExample, /BIOAGENT_MCP_UPSTREAM_TOKEN=REPLACE_WITH_/);
    assert.match(envExample, /MCP_SIGNING_KEY_PEM=REPLACE_WITH_/);
  });

  it("configures bioagent-mcp.service with required user, limits, hardening, and loopback port", () => {
    const unit = readDeployFile("bioagent-mcp.service");
    assert.match(unit, /^User=biomni$/m);
    assert.match(unit, /^Group=biomni$/m);
    assert.match(unit, /^EnvironmentFile=\/opt\/biomni\/mcp-server\.env$/m);
    assert.match(unit, /^Restart=always$/m);
    assert.match(unit, /^StartLimitBurst=5$/m);
    assert.match(unit, /^MemoryMax=512M$/m);
    assert.match(unit, /^Environment=MCP_HOST=127\.0\.0\.1$/m);
    assert.match(unit, /^Environment=MCP_PORT=43128$/m);
    assert.match(unit, /^ExecStart=.*services\/mcp-server\/index\.ts$/m);
    assert.match(unit, /^KillSignal=SIGTERM$/m);
    assert.match(unit, /^NoNewPrivileges=yes$/m);
    assert.match(unit, /^ProtectSystem=strict$/m);
    assert.match(unit, /^PrivateTmp=yes$/m);
  });

  it("configures nginx-mcp.conf for mcp.bioagent.cloud, port 43128, OAuth/MCP routes, and long-poll", () => {
    const nginx = readDeployFile("nginx-mcp.conf");

    // Balanced braces
    const opens = (nginx.match(/\{/g) ?? []).length;
    const closes = (nginx.match(/\}/g) ?? []).length;
    assert.equal(opens, closes, "nginx-mcp.conf braces must be balanced");
    assert.ok(opens >= 10, "nginx-mcp.conf should declare server and location blocks");

    // Domain, TLS, and upstream matching bioagent-mcp.service
    assert.match(nginx, /server_name\s+mcp\.bioagent\.cloud;/);
    assert.match(nginx, /listen\s+443\s+ssl\b/);
    assert.match(nginx, /ssl_certificate\s+/);
    assert.match(nginx, /ssl_certificate_key\s+/);
    assert.match(nginx, /ssl_protocols\s+TLSv1\.2\s+TLSv1\.3;/);
    assert.match(nginx, /server\s+127\.0\.0\.1:43128;/);
    assert.match(nginx, /keepalive\s+\d+;/);

    // Required routes
    assert.match(nginx, /location\s+=\s+\/mcp\s*\{/);
    assert.match(nginx, /location\s+=\s+\/\.well-known\/oauth-protected-resource\/mcp\s*\{/);
    assert.match(nginx, /location\s+=\s+\/\.well-known\/oauth-authorization-server\s*\{/);
    assert.match(nginx, /location\s+=\s+\/\.well-known\/jwks\.json\s*\{/);
    assert.match(nginx, /location\s+\^~\s+\/oauth2\/\s*\{/);
    assert.match(nginx, /location\s+\^~\s+\/oauth\/\s*\{/);
    assert.match(nginx, /location\s+=\s+\/healthz\s*\{/);
    assert.match(nginx, /location\s+\/\s*\{\s*return\s+404;\s*\}/);

    // Streamable HTTP / SSE / wait_for_next_update long-poll settings
    assert.match(nginx, /proxy_buffering\s+off;/);
    assert.match(nginx, /proxy_http_version\s+1\.1;/);
    assert.match(nginx, /proxy_set_header\s+Connection\s+"";/);

    // Long-poll read timeout must exceed BIOAGENT_MCP_MAX_LONG_POLL_SECONDS ceiling (600s)
    const mcpBlock = /location\s+=\s+\/mcp\s*\{([\s\S]*?)\n    \}/.exec(nginx);
    assert.ok(mcpBlock, "could not isolate /mcp location block");
    assert.match(mcpBlock[1], /proxy_buffering\s+off;/);
    const timeoutMatch = /proxy_read_timeout\s+(\d+)s;/.exec(mcpBlock[1]);
    assert.ok(timeoutMatch, "/mcp block must set proxy_read_timeout");
    assert.ok(
      Number.parseInt(timeoutMatch[1], 10) > 600,
      `proxy_read_timeout (${timeoutMatch[1]}s) must exceed max long-poll cap (600s)`,
    );

    // Strip untrusted client identity headers on OAuth paths
    assert.match(nginx, /proxy_set_header\s+X-MCP-User\s+"";/);
    assert.match(nginx, /proxy_set_header\s+X-MCP-Org\s+"";/);
    assert.match(nginx, /proxy_set_header\s+X-MCP-Workspace\s+"";/);
  });

  it("validates healthcheck-mcp.sh syntax, LF endings, and live probe contract", async () => {
    const scriptPath = join(DEPLOY_DIR, "healthcheck-mcp.sh");
    const script = readDeployFile("healthcheck-mcp.sh");

    assert.equal(script.includes("\r"), false, "healthcheck-mcp.sh must be LF-only");
    assert.ok(script.startsWith("#!/usr/bin/env bash\n"), "healthcheck-mcp.sh must start with bash shebang");
    assert.match(script, /\/healthz/);
    assert.match(script, /\/\.well-known\/oauth-protected-resource\/mcp/);
    assert.match(script, /authorization_servers/);
    assert.match(script, /resource/);
    assert.match(script, /www-authenticate/i);
    assert.match(script, /Bearer/);
    assert.match(script, /"401"/);

    // Structural bash balance check (always runs, including on Windows without bash)
    const ifCount = (script.match(/(?:^|[;\s])if\s+\[/gm) ?? []).length + (script.match(/(?:^|[;\s])if\s+!\s+/gm) ?? []).length;
    const fiCount = (script.match(/^\s*fi\b/gm) ?? []).length;
    assert.equal(ifCount, fiCount, "if/fi blocks must be balanced");
    assert.equal((script.match(/^\s*case\b/gm) ?? []).length, (script.match(/^\s*esac\b/gm) ?? []).length, "case/esac must be balanced");
    assert.equal((script.match(/^\s*while\b/gm) ?? []).length, (script.match(/^\s*done\b/gm) ?? []).length, "while/done must be balanced");

    // Run `bash -n` on POSIX or when Git Bash is installed on Windows.
    // Avoid `C:\Windows\System32\bash.exe`, which is the WSL launcher stub.
    const bashBin =
      process.platform !== "win32"
        ? "bash"
        : ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\usr\\bin\\bash.exe"].find((p) => existsSync(p)) ?? null;
    if (bashBin) {
      const bashCheck = spawnSync(bashBin, ["-n", scriptPath], { encoding: "utf8", timeout: 10_000 });
      assert.equal(bashCheck.status, 0, `bash -n failed: ${bashCheck.stderr}`);
    }

    // Live verification: confirm the real server satisfies every pattern checked by healthcheck-mcp.sh
    const config = configFromEnv({ MCP_ISSUER: "http://127.0.0.1:43128" });
    const material = generateSigningMaterial("bioagent-mcp-deploy-test");
    const app = createMcpApp({
      config,
      material,
      fetchImpl: async () => new Response(JSON.stringify({ items: [] }), { status: 200 }),
    });
    const running = await startServer(app.handler, { port: 0, host: "127.0.0.1" });
    try {
      const healthz = await fetch(`${running.origin}/healthz`);
      assert.equal(healthz.status, 200);
      const healthzText = await healthz.text();
      assert.match(healthzText, /"status"\s*:\s*"ok"/);
      assert.match(healthzText, /"service"\s*:\s*"bioagent-mcp"/);

      const prm = await fetch(`${running.origin}/.well-known/oauth-protected-resource/mcp`);
      assert.equal(prm.status, 200);
      const prmText = await prm.text();
      assert.match(prmText, /"resource"\s*:\s*"https?:\/\/[^"]+"/);
      assert.match(prmText, /"authorization_servers"\s*:\s*\[/);

      const unauth = await fetch(`${running.origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(unauth.status, 401);
      const wwwAuth = unauth.headers.get("www-authenticate") ?? "";
      assert.match(wwwAuth, /^Bearer\s+.*resource_metadata=/i);

      // Verify SSE response disables upstream proxy buffering via X-Accel-Buffering
      const token = mintAccessToken(material, config, "user_deploy_test");
      const sse = await fetch(`${running.origin}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
      });
      assert.equal(sse.status, 200);
      assert.equal(sse.headers.get("x-accel-buffering"), "no");
    } finally {
      await running.close();
    }
  });

  it("uses BioAgent branding only and contains zero retired brand strings", () => {
    const files = readdirSync(DEPLOY_DIR);
    assert.ok(files.length >= 5);
    const retired = [/biogenius/i, /zhisheng-yun-suan/i, /zhisheng/i, /智生云算/];
    for (const file of files) {
      const content = readDeployFile(file);
      for (const pattern of retired) {
        assert.doesNotMatch(content, pattern, `${file} contains retired brand string matching ${pattern}`);
      }
    }
    assert.match(readDeployFile("README.md"), /BioAgent/);
    assert.match(readDeployFile("bioagent-mcp.service"), /BioAgent/);
  });
});

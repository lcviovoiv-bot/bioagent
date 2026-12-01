#!/usr/bin/env node
/**
 * Entry point for the public MCP server.
 *
 *   npx tsx services/mcp-server/index.ts
 *
 * Production supplies `MCP_SIGNING_KEY_PEM`; without it a fresh RSA key is
 * generated per process, which is fine for a laptop and wrong for a multi-replica
 * deployment (a token minted by replica A would be rejected by replica B).
 */
import { configFromEnv } from "./src/config";
import { createMcpApp } from "./src/app";
import { generateSigningMaterial, signingMaterialFromPem, type SigningMaterial } from "./src/jwt";
import { startServer } from "./src/serve";

function material(): { material: SigningMaterial; ephemeral: boolean } {
  const pem = (process.env.MCP_SIGNING_KEY_PEM ?? "").trim();
  const kid = (process.env.MCP_SIGNING_KEY_ID ?? "").trim() || "bioagent-mcp-1";
  if (pem) return { material: signingMaterialFromPem(pem, kid), ephemeral: false };
  return { material: generateSigningMaterial(kid), ephemeral: true };
}

async function main(): Promise<void> {
  const config = configFromEnv();
  const { material: signing, ephemeral } = material();
  if (ephemeral) {
    console.warn("[mcp] MCP_SIGNING_KEY_PEM is unset: signing with an ephemeral key (single-process only)");
  }
  if (!config.upstreamToken) {
    console.warn("[mcp] BIOAGENT_MCP_UPSTREAM_TOKEN is unset: tool calls will be rejected by the BioAgent API");
  }

  const app = createMcpApp({ config, material: signing });
  const port = Number.parseInt(process.env.MCP_PORT ?? "43128", 10) || 43128;
  const host = (process.env.MCP_HOST ?? "0.0.0.0").trim() || "0.0.0.0";
  const running = await startServer(app.handler, { port, host });

  console.log(`[mcp] listening on ${running.origin}`);
  console.log(`[mcp] resource   ${config.resource}`);
  console.log(`[mcp] discovery  ${running.origin}/.well-known/oauth-protected-resource/mcp`);
  console.log(`[mcp] register   POST ${running.origin}/oauth2/register`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[mcp] ${signal}: closing`);
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[mcp] fatal:", error);
  process.exit(1);
});

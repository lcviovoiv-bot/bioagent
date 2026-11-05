#!/usr/bin/env node
/**
 * Persistent agent-run worker. Claims approved reviewed/A1 runs and advances
 * them one at a time. A1 remains disabled by BIOGENIUS_A1_ENABLED; reviewed
 * tools use the configured Python interpreter.
 */
import { workOneAgentRun } from "../services/biomni-worker/worker";

const pollMs = Math.max(500, Number(process.env.BIOGENIUS_AGENT_WORKER_POLL_MS || 2000));
let stopping = false;

function stop(signal: string) {
  stopping = true;
  console.log(`[agent-worker] ${signal}, draining`);
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

async function main() {
  console.log(`[agent-worker] started pollMs=${pollMs}`);
  while (!stopping) {
    let worked = false;
    try {
      worked = await workOneAgentRun();
    } catch (error) {
      console.error("[agent-worker] run failed:", error instanceof Error ? error.message : String(error));
    }
    if (!worked && !stopping) await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

main().catch((error) => {
  console.error("[agent-worker] fatal:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

/**
 * Runnable pre-ship probe. Read-only; prints one line per check and exits
 * non-zero when any check fails, so a ship script can gate on it.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/ship-preflight.ts
 *
 * Environment:
 *   SHIP_APP_URL                  default https://bioagent.cloud
 *   BIOGENIUS_CONTROL_URL         control plane base URL
 *   BIOGENIUS_CONTROL_SERVICE_TOKEN
 *   SHIP_PREFLIGHT_TIMEOUT_MS     default 10000
 */
import { runShipPreflight } from "../src/lib/ops/ship-preflight";

async function main() {
  const timeout = Number(process.env.SHIP_PREFLIGHT_TIMEOUT_MS || 10_000);
  const result = await runShipPreflight({
    appUrl: process.env.SHIP_APP_URL || "https://bioagent.cloud",
    controlUrl: process.env.BIOGENIUS_CONTROL_URL || null,
    serviceToken: process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN || null,
    timeoutMs: Number.isFinite(timeout) ? timeout : 10_000,
  });
  for (const check of result.checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.id.padEnd(36)} ${check.description}  [${check.detail}]`);
  }
  console.log(result.ok ? "PREFLIGHT OK" : "PREFLIGHT FAILED");
  // Set the exit code instead of calling process.exit(): under tsx on Windows
  // an immediate exit trips a libuv assertion while handles are still closing.
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  console.error("PREFLIGHT ERROR", error);
  process.exitCode = 1;
});

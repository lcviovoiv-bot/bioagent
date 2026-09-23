import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertHisProvisioned } from "../src/lib/hpc/his";
import { createGatewayClient, shellQuote } from "../src/lib/hpc/gateway";

function loadDotEnv() {
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || trimmed.startsWith("#")) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function main() {
  loadDotEnv();
  const remote = process.argv[2];
  const jobId = process.argv[3];
  if (!remote || !jobId) throw new Error("usage: poll-tfeb-hcc.ts <remote> <jobId>");
  const client = createGatewayClient(assertHisProvisioned());
  const status = await client.exec(`yhcontrol show job ${shellQuote(jobId)} 2>/dev/null || yhacct ${shellQuote(jobId)} 2>/dev/null || yhqueue ${shellQuote(jobId)} 2>/dev/null || true`);
  const files = await client.exec(`cat ${shellQuote(`${remote}/STATUS`)} 2>/dev/null || true; tail -n 80 ${shellQuote(`${remote}/logs/analysis.log`)} 2>/dev/null || true; ls -lh ${shellQuote(`${remote}/results`)} ${shellQuote(`${remote}/figures`)} 2>/dev/null || true`);
  console.log(JSON.stringify({ status: status.stdout, logs: files.stdout, stderr: status.stderr || files.stderr }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

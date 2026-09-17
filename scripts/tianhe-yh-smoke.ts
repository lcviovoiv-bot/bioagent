#!/usr/bin/env npx tsx
/**
 * On-prem Tianhe YH smoke: probe login node + optional dry yhbatch.
 *
 * Requires EasyConnect (or machine-room) reachability to HPC_GATEWAY_HOST.
 * Never invents yh- ids; failure → non-zero exit (refuseFakeCluster semantics).
 *
 * Usage:
 *   HPC_ADAPTER=tianhe-yh \
 *   HPC_GATEWAY_HOST=25.8.100.22 \
 *   HPC_GATEWAY_USER=hnyy_lc \
 *   HPC_HIS_ACCOUNT=hnyy_lc \
 *   HPC_GATEWAY_PASSWORD='…' \
 *   npm run tianhe:smoke
 *
 * Or with key: HPC_SSH_KEY=/path/to/id_ed25519
 * Modes: default=probe; TIANHE_SMOKE_SUBMIT=1 also dry-submits a tiny yhbatch.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  HisAccountNotProvisionedError,
  HisGatewayNotConnectedError,
  assertHisProvisioned,
  defaultYhQueue,
  readHisConfig,
} from "../src/lib/hpc/his";
import {
  createGatewayClient,
  parseYhbatchJobId,
  shellQuote,
} from "../src/lib/hpc/gateway";

function loadDotEnv() {
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

function fail(msg: string, code = 1): never {
  console.error(`[tianhe:smoke] FAIL: ${msg}`);
  process.exit(code);
}

async function main() {
  loadDotEnv();

  const adapter = process.env.HPC_ADAPTER?.trim() || "local";
  if (adapter !== "tianhe-yh") {
    console.warn(
      `[tianhe:smoke] warn: HPC_ADAPTER=${adapter} (expected tianhe-yh for auto channel; continuing probe)`,
    );
  }

  let cfg;
  try {
    cfg = assertHisProvisioned();
  } catch (e) {
    if (e instanceof HisAccountNotProvisionedError) fail(e.message);
    throw e;
  }

  const authMode = cfg.sshKey ? "key" : "password";
  console.log(
    `[tianhe:smoke] probe ${cfg.user}@${cfg.host} (account=${cfg.account}, auth=${authMode}, queue=${defaultYhQueue()})`,
  );

  const client = createGatewayClient(cfg);
  let ok = false;
  try {
    ok = await client.probe();
  } catch (e) {
    fail(`probe threw: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!ok) {
    fail(
      new HisGatewayNotConnectedError(
        `网关不可达：${cfg.user}@${cfg.host}（EasyConnect 是否已连？口令/密钥是否正确？）`,
      ).message,
    );
  }

  const pwd = await client.exec("pwd && hostname && echo OK_PROBE");
  console.log(`[tianhe:smoke] probe stdout:\n${pwd.stdout.trim()}`);
  if (pwd.code !== 0 || !pwd.stdout.includes("OK_PROBE")) {
    fail(`pwd/hostname failed code=${pwd.code}: ${(pwd.stderr || pwd.stdout).trim()}`);
  }

  const yhi = await client.exec("yhi 2>/dev/null || yhinfo -s 2>/dev/null || true");
  if (yhi.stdout.trim()) {
    console.log(`[tianhe:smoke] partitions (yhi):\n${yhi.stdout.trim().slice(0, 2000)}`);
  }

  const doSubmit = process.env.TIANHE_SMOKE_SUBMIT === "1";
  if (!doSubmit) {
    console.log("[tianhe:smoke] OK probe-only (set TIANHE_SMOKE_SUBMIT=1 for dry yhbatch)");
    process.exit(0);
  }

  const queue = defaultYhQueue();
  const stamp = Date.now();
  const remoteScript = `/tmp/zs_auto_smoke_${stamp}.yh`;
  const jobName = `zs_auto_${stamp}`;
  const scriptBody = [
    "#!/bin/bash",
    `#SBATCH -N 1 -n 1 -p ${queue}`,
    `#SBATCH --job-name=${jobName}`,
    "hostname",
    "date -u",
    "echo ok_auto_smoke",
  ].join("\n");

  const write = await client.exec(
    `printf '%s\\n' ${shellQuote(scriptBody)} > ${shellQuote(remoteScript)} && chmod +x ${shellQuote(remoteScript)}`,
  );
  if (write.code !== 0) {
    fail(`write remote script failed: ${(write.stderr || write.stdout).trim()}`);
  }

  const batch = await client.exec(`yhbatch ${shellQuote(remoteScript)}`);
  const jobId = parseYhbatchJobId(batch.stdout, batch.stderr);
  if (batch.code !== 0 || !jobId) {
    fail(
      `yhbatch failed or no jobid (refuseFakeCluster): code=${batch.code} ${(batch.stderr || batch.stdout).trim()}`,
    );
  }

  console.log(`[tianhe:smoke] Submitted batch job ${jobId} → externalId yh-${jobId}`);
  console.log(`[tianhe:smoke] script=${remoteScript} queue=${queue}`);
  console.log(
    "[tianhe:smoke] OK dry submit (poll with: yhqueue / yhacct on login node; do not write product DB)",
  );
  process.exit(0);
}

main().catch((e) => {
  console.error("[tianhe:smoke] unexpected:", e);
  // Surface provisioned-but-unreachable as refuse semantics
  const cfg = readHisConfig();
  if (cfg) {
    fail(e instanceof Error ? e.message : String(e));
  }
  process.exit(1);
});

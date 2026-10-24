#!/usr/bin/env npx tsx
/**
 * On-prem Tianhe YH smoke: probe login node + optional REAL yhbatch submit.
 *
 * Requires EasyConnect (or machine-room) reachability to HPC_GATEWAY_HOST.
 * Never invents yh- ids; failure → non-zero exit (refuseFakeCluster semantics).
 *
 * WB6B semantics (agents/v35/WB6B.md):
 * - default mode probes ONLY (no scheduler submission of any kind);
 * - TIANHE_SMOKE_SUBMIT=1 performs a REAL yhbatch submission (there is no
 *   "dry" submit — a submitted job occupies the queue);
 * - every run persists a unique local state file under TIANHE_SMOKE_STATE_DIR
 *   (default .data/tianhe-smoke): runId, remote script path, job id and the
 *   outcome (ok | failed | submission_unknown);
 * - if yhbatch ran but the SSH RESPONSE was lost, the outcome is
 *   submission_unknown and the script exits 3 — the job may be queued, so
 *   NEVER automatically resubmit; resolve it with yhqueue/yhacct by job name;
 * - the remote script is intentionally NOT deleted after submission: the
 *   scheduler may read it any time before spooling completes, and we cannot
 *   prove a safe deletion point — the path stays recorded in the run state
 *   for traceability;
 * - tests drive this exact path with a local fake SSH factory via
 *   TIANHE_SMOKE_FAKE_SSH (only paths under tests/fixtures/v35-tianhe-smoke/
 *   are accepted; nothing else changes the real-SSH behaviour).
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
 * Modes: default=probe; TIANHE_SMOKE_SUBMIT=1 additionally submits one real
 * tiny yhbatch job.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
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
  setTianheGatewayFactory,
  shellQuote,
} from "../src/lib/hpc/gateway";

/** Exit codes: 0 ok; 1 explicit failure; 3 submission_unknown (no auto-retry). */
const EXIT_FAIL = 1;
const EXIT_SUBMISSION_UNKNOWN = 3;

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

/** Test-only fake SSH injection; refuses anything outside the fixtures dir. */
async function maybeInstallFakeSsh() {
  const fixture = process.env.TIANHE_SMOKE_FAKE_SSH?.trim();
  if (!fixture) return;
  const root = process.cwd();
  const fixturesDir = resolve(root, "tests/fixtures/v35-tianhe-smoke");
  const target = resolve(root, fixture);
  const rel = relative(fixturesDir, target);
  if (isAbsolute(fixture) || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`TIANHE_SMOKE_FAKE_SSH must be a relative path inside tests/fixtures/v35-tianhe-smoke/`);
  }
  const mod = await import(pathToFileURL(target).href);
  setTianheGatewayFactory(mod.factory ?? mod.default);
  console.log(`[tianhe:smoke] using FAKE ssh factory: ${fixture} (no network)`);
}

function stateDir(): string {
  const dir = process.env.TIANHE_SMOKE_STATE_DIR?.trim() || resolve(process.cwd(), ".data", "tianhe-smoke");
  mkdirSync(dir, { recursive: true });
  return dir;
}

type RunOutcome = "ok" | "failed" | "submission_unknown";

function persistRunState(entry: {
  runId: string;
  mode: "probe" | "submit";
  remoteScript?: string;
  jobId?: string;
  outcome: RunOutcome;
  detail?: string;
}) {
  const dir = stateDir();
  const file = resolve(dir, `run-${entry.runId}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        ...entry,
        at: new Date().toISOString(),
        // The remote script is retained on purpose: no provable safe deletion
        // point before the scheduler finishes spooling; keep the path so the
        // submission stays auditable on the login node.
        scriptRetention: "remote script intentionally kept; delete manually after yhacct confirms the job",
      },
      null,
      2,
    ),
    "utf8",
  );
  return file;
}

function fail(msg: string, code = EXIT_FAIL): never {
  console.error(`[tianhe:smoke] FAIL: ${msg}`);
  process.exit(code);
}

async function main() {
  loadDotEnv();
  await maybeInstallFakeSsh();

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
  const stamp = Date.now();
  // Unique per run even when two runs start within the same millisecond.
  const runId = `zs_${stamp}_${randomBytes(3).toString("hex")}`;
  if (!doSubmit) {
    persistRunState({ runId, mode: "probe", outcome: "ok", detail: "probe-only; no scheduler submission" });
    console.log("[tianhe:smoke] OK probe-only (set TIANHE_SMOKE_SUBMIT=1 for a real yhbatch submission)");
    process.exit(0);
  }

  const queue = defaultYhQueue();
  const remoteScript = `/tmp/${runId}.yh`;
  const jobName = runId;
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
    persistRunState({ runId, mode: "submit", remoteScript, outcome: "failed", detail: "remote script write failed" });
    fail(`write remote script failed: ${(write.stderr || write.stdout).trim()}`);
  }

  let batch;
  try {
    batch = await client.exec(`yhbatch ${shellQuote(remoteScript)}`);
  } catch (e) {
    // yhbatch RAN remotely but the response never came back: the job may be
    // queued. Recording submission_unknown and refusing to resubmit is the
    // only honest state — a retry could double-submit a real job.
    const detail = e instanceof Error ? e.message : String(e);
    persistRunState({
      runId, mode: "submit", remoteScript, outcome: "submission_unknown",
      detail: `yhbatch response lost: ${detail}; DO NOT resubmit automatically — resolve with yhqueue/yhacct by job name ${jobName}`,
    });
    fail(
      `submission_unknown: yhbatch 已执行但回包丢失（${detail}）。禁止自动重投；请在登录节点用 yhqueue/yhacct 按 job name ${jobName} 核实后人工处理。state=${runId}`,
      EXIT_SUBMISSION_UNKNOWN,
    );
  }
  const jobId = parseYhbatchJobId(batch.stdout, batch.stderr);
  if (batch.code !== 0 || !jobId) {
    persistRunState({ runId, mode: "submit", remoteScript, outcome: "failed", detail: `yhbatch code=${batch.code}` });
    fail(
      `yhbatch failed or no jobid (refuseFakeCluster): code=${batch.code} ${(batch.stderr || batch.stdout).trim()}`,
    );
  }

  persistRunState({ runId, mode: "submit", remoteScript, jobId, outcome: "ok" });
  console.log(`[tianhe:smoke] Submitted batch job ${jobId} → externalId yh-${jobId}`);
  console.log(`[tianhe:smoke] run=${runId} script=${remoteScript} queue=${queue}`);
  console.log(
    "[tianhe:smoke] OK real submit (poll with yhqueue / yhacct on the login node; do not write product DB); " +
      "the remote script is intentionally retained until the job is confirmed finished",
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
  process.exit(EXIT_FAIL);
});

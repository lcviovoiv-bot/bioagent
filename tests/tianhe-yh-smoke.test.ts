import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, symlinkSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * WB6B — Tianhe YH smoke submission semantics via a local fake SSH factory.
 *
 * The script runs as a REAL child process (the same entry the shell wrapper
 * uses); only the SSH transport is faked through the script's own
 * TIANHE_SMOKE_FAKE_SSH hook, restricted to the fixtures directory. No real
 * host, key or scheduler is ever contacted: HPC_GATEWAY_HOST is a sentinel.
 */
const ROOT = resolve(__dirname, "..");
const SCRIPT = join(ROOT, "scripts", "tianhe-yh-smoke.ts");
const FIXTURE = "fake-ssh.ts";

let stateDir: string;
let logPath: string;

function runSmoke(extra: Record<string, string>, expectNonZero = false, opts: { isolate?: boolean } = {}) {
  // Per-scenario isolation: the fake-SSH log and the run-state directory are
  // reset so every assertion sees exactly its own run's traffic (tests that
  // deliberately accumulate runs pass isolate:false).
  if (opts.isolate !== false) {
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(logPath, { force: true });
  }
  const env: Record<string, string> = {
    ...process.env,
    HPC_ADAPTER: "tianhe-yh",
    HPC_GATEWAY_HOST: "fake.invalid",
    HPC_GATEWAY_USER: "fake-user",
    HPC_HIS_ACCOUNT: "fake-account",
    HPC_GATEWAY_PASSWORD: "fake-password",
    TIANHE_SMOKE_FAKE_SSH: `tests/fixtures/v35-tianhe-smoke/${FIXTURE}`,
    TIANHE_SMOKE_STATE_DIR: stateDir,
    FAKE_SSH_LOG: logPath,
    ...extra,
  };
  delete env.HPC_SSH_KEY;
  delete env.HPC_GATEWAY_KEY;
  const result = spawnSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), SCRIPT], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (!expectNonZero && result.status !== 0) {
    throw new Error(`smoke exited ${result.status}\nSTDOUT:${result.stdout}\nSTDERR:${result.stderr}`);
  }
  return result;
}

function runSmokeAsync(extra: Record<string, string>): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const env: Record<string, string> = {
    ...process.env,
    HPC_ADAPTER: "tianhe-yh",
    HPC_GATEWAY_HOST: "fake.invalid",
    HPC_GATEWAY_USER: "fake-user",
    HPC_HIS_ACCOUNT: "fake-account",
    HPC_GATEWAY_PASSWORD: "fake-password",
    TIANHE_SMOKE_FAKE_SSH: `tests/fixtures/v35-tianhe-smoke/${FIXTURE}`,
    TIANHE_SMOKE_STATE_DIR: stateDir,
    FAKE_SSH_LOG: logPath,
    ...extra,
  };
  delete env.HPC_SSH_KEY;
  delete env.HPC_GATEWAY_KEY;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), SCRIPT], {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", rejectPromise);
    child.once("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

function readStates() {
  if (!existsSync(stateDir)) return [];
  return readdirSync(stateDir)
    .filter((name) => name.startsWith("run-") && name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(stateDir, name), "utf8")) as Record<string, unknown>);
}

function readLog() {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; command?: string; intentExists?: boolean });
}

before(() => {
  const base = mkdtempSync(join(tmpdir(), "wb6b-smoke-"));
  stateDir = join(base, "state");
  logPath = join(base, "fake-ssh.jsonl");
});

after(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

describe("WB6B Tianhe smoke semantics (local fake SSH)", () => {
  it("default mode probes only — no yhbatch, no script write; a state run is still recorded", () => {
    const run = runSmoke({});
    assert.match(run.stdout, /OK probe-only/);
    const commands = readLog().filter((entry) => entry.kind === "exec").map((entry) => entry.command ?? "");
    assert.equal(commands.some((command) => command.startsWith("yhbatch")), false, "probe mode must never submit");
    assert.equal(commands.some((command) => /\b(?:yhi|yhinfo|yhqueue|yhacct)\b/.test(command)), false, "probe mode makes no scheduler queries");
    assert.equal(commands.some((command) => command.includes("printf")), false, "probe mode writes no remote script");
    const states = readStates();
    assert.equal(states.length, 1);
    assert.equal(states[0].mode, "probe");
    assert.equal(states[0].outcome, "ok");
  });

  it("explicit submit is a REAL submission — the copy never claims 'dry'", () => {
    const run = runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-ok" });
    assert.match(run.stdout, /Submitted batch job 123456/);
    assert.doesNotMatch(run.stdout, /dry/i, "an explicit submit occupies the queue — never call it dry");
    assert.match(run.stdout, /real submit/);

    const commands = readLog().filter((entry) => entry.kind === "exec").map((entry) => entry.command ?? "");
    const writeIdx = commands.findIndex((command) => command.includes("printf"));
    const batchIdx = commands.findIndex((command) => command.startsWith("yhbatch"));
    assert.ok(writeIdx >= 0 && batchIdx > writeIdx, "the script is written BEFORE yhbatch reads it");
    const writeEvent = readLog().find((entry) => entry.kind === "exec" && entry.command?.includes("printf"));
    assert.equal(writeEvent?.intentExists, true, "the durable intent precedes remote script creation");
    assert.equal(
      commands.some((command) => /\brm\b/.test(command)),
      false,
      "the remote script is never deleted right after yhbatch returns (spool timing is unprovable)",
    );

    const states = readStates();
    const submitState = states.find((entry) => entry.mode === "submit");
    assert.ok(submitState, "submit run persisted");
    assert.equal(submitState.outcome, "ok");
    assert.equal(submitState.jobId, "123456");
    assert.match(String(submitState.remoteScript), /zs_\d+_[0-9a-f]{6}\.yh$/, "unique run-scoped script name");
    assert.match(String(submitState.scriptRetention), /intentionally kept/, "retention is explained in the state");
  });

  it("a lost yhbatch response is submission_unknown: exit 3, state recorded, exactly ONE yhbatch — never auto-resubmitted", () => {
    const runId = "zs_lost_response_probe_guard";
    const run = runSmoke({ TIANHE_SMOKE_SUBMIT: "1", TIANHE_SMOKE_RUN_ID: runId, FAKE_SSH_MODE: "probe-ok-submit-lost" }, true);
    assert.equal(run.status, 3, "submission_unknown has its own exit code");
    assert.match(run.stderr, /submission_unknown/);
    assert.match(run.stderr, /禁止自动重投/);

    const commands = readLog().filter((entry) => entry.kind === "exec").map((entry) => entry.command ?? "");
    assert.equal(
      commands.filter((command) => command.startsWith("yhbatch")).length,
      1,
      "the lost response must not trigger a resubmit",
    );

    const states = readStates();
    const unknown = states.find((entry) => entry.outcome === "submission_unknown");
    assert.ok(unknown, "the unknown outcome is persisted");
    assert.match(String(unknown.detail), /DO NOT resubmit automatically/);
    assert.match(String(unknown.detail), /yhqueue\/yhacct/);

    const statePath = join(stateDir, `run-${runId}.json`);
    const originalBytes = readFileSync(statePath);
    const priorExecCount = readLog().filter((entry) => entry.kind === "exec").length;
    const probeReuse = runSmoke({ TIANHE_SMOKE_RUN_ID: runId }, true, { isolate: false });
    assert.notEqual(probeReuse.status, 0, "probe must refuse an existing submission record with the same run id");
    assert.deepEqual(readFileSync(statePath), originalBytes, "probe reuse must preserve the original unknown record byte for byte");
    const afterProbeCommands = readLog().filter((entry) => entry.kind === "exec").slice(priorExecCount).map((entry) => entry.command ?? "");
    assert.equal(afterProbeCommands.some((command) => /\b(?:yhbatch|yhi|yhinfo|yhqueue|yhacct)\b/.test(command)), false, "reused-id probe performs no scheduler operation");
  });

  it("a returned channel-closed code 255 remains submission_unknown unless refusal evidence is explicit", () => {
    const run = runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-closed-255" }, true);
    assert.equal(run.status, 3);
    assert.match(run.stderr, /submission_unknown/);
    const state = readStates().find((entry) => entry.mode === "submit");
    assert.ok(state);
    assert.equal(state.outcome, "submission_unknown");
    assert.equal(state.jobId, undefined);
  });

  it("persists an exclusive unknown intent before yhbatch starts and blocks reuse of that run id", () => {
    const runId = "zs_fixed_run_for_retry_test";
    const run = runSmoke({
      TIANHE_SMOKE_SUBMIT: "1",
      TIANHE_SMOKE_RUN_ID: runId,
      FAKE_SSH_MODE: "probe-ok-submit-ok",
    });
    assert.equal(run.status, 0);
    const statePath = join(stateDir, `run-${runId}.json`);
    assert.ok(existsSync(statePath), "intent file must exist before dispatch");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
    assert.equal(state.outcome, "ok");
    assert.equal(state.jobId, "123456");

    const duplicate = runSmoke({
      TIANHE_SMOKE_SUBMIT: "1",
      TIANHE_SMOKE_RUN_ID: runId,
      FAKE_SSH_MODE: "probe-ok-submit-ok",
    }, true, { isolate: false });
    assert.notEqual(duplicate.status, 0, "an existing submission intent cannot be reused");
    const batches = readLog().filter((entry) => entry.kind === "exec" && entry.command?.startsWith("yhbatch"));
    assert.equal(batches.length, 1, "run id can dispatch yhbatch at most once");
    assert.equal(batches[0].intentExists, true, "the durable intent must be on disk before yhbatch is called");
    const writes = readLog().filter((entry) => entry.kind === "exec" && entry.command?.includes("printf"));
    assert.equal(writes.length, 1, "a duplicate run id is rejected before rewriting its existing remote script");
    const submittedStatePath = join(stateDir, `run-${runId}.json`);
    const submittedBytes = readFileSync(submittedStatePath);
    const probeReuse = runSmoke({ TIANHE_SMOKE_RUN_ID: runId }, true, { isolate: false });
    assert.notEqual(probeReuse.status, 0);
    assert.deepEqual(readFileSync(submittedStatePath), submittedBytes, "probe cannot replace a submitted record either");
  });

  it("two concurrent processes sharing a run id can enter yhbatch only once", async () => {
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(logPath, { force: true });
    const runId = "zs_concurrent_single_submit";
    const outcomes = await Promise.all([
      runSmokeAsync({ TIANHE_SMOKE_SUBMIT: "1", TIANHE_SMOKE_RUN_ID: runId, FAKE_SSH_MODE: "probe-ok-submit-ok" }),
      runSmokeAsync({ TIANHE_SMOKE_SUBMIT: "1", TIANHE_SMOKE_RUN_ID: runId, FAKE_SSH_MODE: "probe-ok-submit-ok" }),
    ]);
    assert.equal(outcomes.filter((outcome) => outcome.status === 0).length, 1);
    const batches = readLog().filter((entry) => entry.kind === "exec" && entry.command?.startsWith("yhbatch"));
    assert.equal(batches.length, 1);
    assert.equal(batches[0].intentExists, true);
    assert.equal(readLog().filter((entry) => entry.kind === "exec" && entry.command?.includes("printf")).length, 1);
    assert.equal(readStates().length, 1, "exclusive intent leaves one durable run record");
  });

  it("a final state write failure preserves unknown and prints the acquired job id", () => {
    const runId = "zs_state_write_failure";
    const run = runSmoke({
      TIANHE_SMOKE_SUBMIT: "1",
      TIANHE_SMOKE_RUN_ID: runId,
      TIANHE_SMOKE_TEST_FAIL_STATE_UPDATE: "1",
      FAKE_SSH_MODE: "probe-ok-submit-ok",
    }, true);
    assert.equal(run.status, 3);
    assert.match(run.stderr, /submission_unknown/);
    assert.match(run.stderr, /jobId=123456/);
    const state = readStates().find((entry) => entry.runId === runId);
    assert.ok(state, "the pre-submit unknown intent remains available");
    assert.equal(state.outcome, "submission_unknown");
  });

  it("an explicit scheduler failure exits non-zero with no invented job id", () => {
    const run = runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-fail" }, true);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /refuseFakeCluster/);
    const states = readStates();
    const failed = states.find((entry) => entry.mode === "submit" && entry.outcome === "failed");
    assert.ok(failed);
    assert.equal(failed.jobId, undefined, "no fabricated job id on failure");
  });

  it("an unreachable gateway fails the probe with a non-zero exit", () => {
    const run = runSmoke({ FAKE_SSH_MODE: "probe-fail" }, true);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /网关不可达/);
    assert.equal(readStates().length, 0, "no run state before a successful probe");
  });

  it("concurrent-looking runs get unique run ids and separate state files", () => {
    rmSync(stateDir, { recursive: true, force: true });
    runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-ok" }, false, { isolate: false });
    runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-ok" }, false, { isolate: false });
    const submitStates = readStates().filter((entry) => entry.mode === "submit");
    assert.equal(submitStates.length, 2);
    const ids = submitStates.map((entry) => entry.runId);
    assert.equal(new Set(ids).size, 2, "run ids are unique even in quick succession");
    for (const state of submitStates) {
      assert.ok(existsSync(join(stateDir, `run-${state.runId}.json`)));
    }
  });

  it("the fake-SSH hook refuses fixture paths outside the fixtures directory", () => {
    const result = runSmoke({ TIANHE_SMOKE_FAKE_SSH: "../hpc/real-gateway" }, true);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /tests\/fixtures\/v35-tianhe-smoke/);
  });

  it("rejects an in-bound fixture module that exports no callable factory", () => {
    const result = runSmoke({ TIANHE_SMOKE_FAKE_SSH: "tests/fixtures/v35-tianhe-smoke/no-factory.ts" }, true);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /factory/i);
    assert.equal(readLog().length, 0, "validation must fail before any gateway call");
  });

  it("rejects a fixture symlink whose canonical target escapes the fixture directory", (t) => {
    const link = join(ROOT, "tests/fixtures/v35-tianhe-smoke/escape-gateway.ts");
    try {
      symlinkSync(join(ROOT, "src/lib/hpc/gateway.ts"), link);
      // Windows can silently degrade symlinkSync into a plain file (no dev
      // mode / non-NTFS target) without throwing, which would make realpathSync
      // resolve the link to itself and skip the canonical-boundary guard. Only
      // assert the escape when the link is a genuine symlink.
      if (!lstatSync(link).isSymbolicLink()) {
        rmSync(link, { force: true });
        t.skip("this platform does not materialise a real symlink (symlinkSync degraded to a plain file)");
        return;
      }
    } catch {
      t.skip("the Windows runner does not permit creating a local symlink");
      return;
    }
    try {
      const result = runSmoke({ TIANHE_SMOKE_FAKE_SSH: "tests/fixtures/v35-tianhe-smoke/escape-gateway.ts" }, true);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /canonical|fixture|inside/i);
      assert.equal(readLog().length, 0, "canonical-boundary rejection must precede gateway calls");
    } finally {
      rmSync(link, { force: true });
    }
  });

  it("uses the gateway retry strategy for default exec and supports a one-shot exec", async () => {
    const { createSshGatewayClientWithRunner } = await import("../src/lib/hpc/gateway");
    assert.equal(typeof createSshGatewayClientWithRunner, "function", "test must fail before running if its local-only gateway seam is unavailable");
    assert.throws(
      () => (createSshGatewayClientWithRunner as unknown as (runner?: unknown) => unknown)(undefined),
      /requires a local SSH runner/,
      "the test seam must reject a missing runner before any production fallback is possible",
    );
    const originalBudget = process.env.HPC_SSH_RETRY_BUDGET_MS;
    process.env.HPC_SSH_RETRY_BUDGET_MS = "5000";
    const calls: Array<{ command: string; timeoutMs?: number }> = [];
    let lostFirstResponse = true;
    const client = createSshGatewayClientWithRunner(async (command, timeoutMs) => {
      assert.match(command, /^(?:yhbatch|yhqueue)\b/, "local runner only accepts the two test commands");
      calls.push({ command, timeoutMs });
      if (lostFirstResponse) {
        lostFirstResponse = false;
        return { code: 255, stdout: "", stderr: "Connection reset by peer" };
      }
      return { code: 0, stdout: "Submitted batch job 123456\n", stderr: "" };
    });
    try {
      await client.exec("yhbatch /tmp/run.yh", { retry: false });
      assert.equal(calls.length, 1, "one-shot submit must bypass gateway retries");
      calls.length = 0;
      lostFirstResponse = true;
      await client.exec("yhqueue -u fake-user");
      assert.equal(calls.length, 2, "legacy/default calls still pass through real gateway retry policy");
    } finally {
      if (originalBudget === undefined) delete process.env.HPC_SSH_RETRY_BUDGET_MS;
      else process.env.HPC_SSH_RETRY_BUDGET_MS = originalBudget;
    }
  });

  it("the shell wrapper invokes the explicitly installed tsx entry", () => {
    const wrapper = readFileSync(join(ROOT, "scripts/tianhe-yh-smoke.sh"), "utf8");
    assert.match(wrapper, /node "\$ROOT\/node_modules\/tsx\/dist\/cli\.mjs"/);
    assert.doesNotMatch(wrapper, /npx tsx/, "npx may resolve a different runner on the login node");
  });

  it("tsc still typechecks (script compiles)", () => {
    // Cheap canary that the rewritten script parses under the project config.
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"], {
      cwd: ROOT,
      stdio: "ignore",
      timeout: 300_000,
    });
  });
});

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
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

function readStates() {
  if (!existsSync(stateDir)) return [];
  return readdirSync(stateDir)
    .filter((name) => name.startsWith("run-") && name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(stateDir, name), "utf8")) as Record<string, unknown>);
}

function readLog() {
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; command?: string });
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
    const run = runSmoke({ TIANHE_SMOKE_SUBMIT: "1", FAKE_SSH_MODE: "probe-ok-submit-lost" }, true);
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

import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  classifyExecRuntime,
  stripExecMarker,
  normalizeCliCommand,
  planExecSharedFiles,
  execCommandLine,
  terminalExecStatus,
  dispatchExecBlock,
  observeExecResult,
  assembleExecObservation,
  isTerminalExecStatus,
  type ExecRuntime,
} from "../src/lib/agent/exec-dispatch";

const ALL_BINS = (_bin: string) => true;
const NO_R = (bin: string) => bin !== "Rscript";

test("classifyExecRuntime: R marker before CLI before Bash before Python", () => {
  assert.equal(classifyExecRuntime("#!R\nx <- 1"), "r");
  assert.equal(classifyExecRuntime("#!CLI\nls -la"), "cli");
  assert.equal(classifyExecRuntime("#!BASH\necho hi"), "bash");
  assert.equal(classifyExecRuntime("print(1)"), "python");
  assert.equal(classifyExecRuntime("#!Bash script\necho x"), "bash");
});

test("stripExecMarker removes only the leading marker", () => {
  assert.equal(stripExecMarker("#!R\nx <- 1"), "x <- 1");
  assert.equal(stripExecMarker("#!CLI\nls -la"), "ls -la");
  assert.equal(stripExecMarker("print(1)"), "print(1)");
});

test("normalizeCliCommand collapses newlines into one command", () => {
  assert.equal(normalizeCliCommand("#!CLI\n  ls   -la\n  pwd"), "ls -la pwd");
});

test("planExecSharedFiles is deterministic per runtime + dir", () => {
  const py = planExecSharedFiles("/scratch/run1", "python");
  const r = planExecSharedFiles("/scratch/run1", "r");
  assert.equal(py.script, "/scratch/run1/exec.py");
  assert.equal(py.stdout, "/scratch/run1/stdout.log");
  assert.equal(r.script, "/scratch/run1/exec.R");
  assert.deepEqual(planExecSharedFiles("/scratch/run1", "python"), py);
});

test("execCommandLine uses Rscript for R, independent argv for CLI/bash (no -c path)", () => {
  assert.deepEqual(execCommandLine("r", "/s/exec.R"), ["Rscript", "/s/exec.R"]);
  assert.deepEqual(execCommandLine("cli", "/s/exec.sh"), ["bash", "/s/exec.sh"]);
  assert.deepEqual(execCommandLine("bash", "/s/exec.sh"), ["bash", "/s/exec.sh"]);
  assert.deepEqual(execCommandLine("python", "/s/exec.py"), ["python3", "/s/exec.py"]);
});

test("execCommandLine never embeds script path into a -c shell string", () => {
  // A path with spaces/meta must stay a single argv element, never split.
  const spaced = "/scratch/project a/exec.sh";
  const argv = execCommandLine("cli", spaced);
  assert.deepEqual(argv, ["bash", "/scratch/project a/exec.sh"]);
  assert.equal(argv.length, 2); // exactly [bash, path], no shell word-splitting
  assert.ok(!argv.includes("-c"));
});

test("dispatchExecBlock: cli body is file-backed, path kept separate from code", () => {
  // Body with shell metacharacters must travel via the script file, never argv.
  const r = dispatchExecBlock("#!CLI\necho 'a;b' && rm -rf /tmp/x", "/scratch/project a", ALL_BINS);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.plan.runtime, "cli");
    assert.deepEqual(r.plan.commandLine, ["bash", "/scratch/project a/exec.sh"]);
    // The metacharacter-laden body is the code, not part of the command line.
    assert.ok(r.plan.code.includes("rm -rf"));
    assert.ok(!r.plan.commandLine.join(" ").includes("rm -rf"));
  }
});

test("terminalExecStatus: cancel > timeout > exit0 > else failed", () => {
  assert.equal(terminalExecStatus(0, false, false), "completed");
  assert.equal(terminalExecStatus(42, false, false), "failed");
  assert.equal(terminalExecStatus(null, true, false), "timed_out");
  assert.equal(terminalExecStatus(null, false, true), "cancelled");
  assert.equal(terminalExecStatus(0, true, true), "cancelled"); // cancel wins
});

test("dispatchExecBlock: happy path yields a plan for each runtime", () => {
  const py = dispatchExecBlock("print('x')", "/scratch/a", ALL_BINS);
  assert.ok(py.ok);
  if (py.ok) {
    assert.equal(py.plan.runtime, "python");
    assert.equal(py.plan.code, "print('x')");
    assert.equal(py.plan.files.script, "/scratch/a/exec.py");
    assert.equal(py.plan.cancel.groupKill, true);
  }
  const r = dispatchExecBlock("#!R\nlibrary(DESeq2)", "/scratch/a", ALL_BINS);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.plan.runtime, "r");
});

test("dispatchExecBlock: refuses honestly when a runtime binary is absent", () => {
  const r = dispatchExecBlock("#!R\nlibrary(DESeq2)", "/scratch/a", NO_R);
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.equal(r.reason, "missing_runtime_r");
    assert.deepEqual(r.missing, ["Rscript"]);
    assert.equal(r.runtime, "r");
  }
});

test("dispatchExecBlock: empty body refuses instead of dispatching nothing", () => {
  const r = dispatchExecBlock("#!R\n", "/scratch/a", ALL_BINS);
  assert.ok(!r.ok);
  if (!r.ok) assert.equal(r.reason, "empty_execute_body");
});

test("observeExecResult folds raw results into a terminal observation", () => {
  const plan = dispatchExecBlock("print(1)", "/scratch/a", ALL_BINS);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const ok = observeExecResult(plan.plan, {
    exitCode: 0, stdout: "1\n", stderr: "", plots: [], durationSeconds: 0.4,
  });
  assert.equal(ok.status, "completed");
  assert.equal(ok.stdout, "1\n");
  assert.equal(ok.errorCode, null);

  const failed = observeExecResult(plan.plan, {
    exitCode: 1, stdout: "", stderr: "boom", plots: [], errorCode: "traceback",
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "traceback");
});

test("assembleExecObservation never throws on null/malformed input", () => {
  const o = assembleExecObservation({
    runtime: "python", exitCode: null, stdout: "", stderr: "", plots: [],
  });
  assert.equal(o.status, "failed");
  assert.equal(o.errorCode, "exec_failed");
  assert.equal(o.durationSeconds, null);
});

test("isTerminalExecStatus true only for terminal states", () => {
  for (const s of ["completed", "timed_out", "cancelled", "failed"] as const) {
    assert.equal(isTerminalExecStatus(s), true);
  }
  assert.equal(isTerminalExecStatus("planned"), false);
  assert.equal(isTerminalExecStatus("running"), false);
});

test("unknown runtime markers fall back to python, never crash", () => {
  const r = dispatchExecBlock("#!FOO\nbar", "/scratch/a", ALL_BINS);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.plan.runtime, "python");
});

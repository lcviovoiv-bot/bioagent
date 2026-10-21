import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assembleExecObservation,
  cancelContract,
  classifyExecRuntime,
  execCommandLine,
  execRequirements,
  isTerminalExecStatus,
  normalizeCliCommand,
  planExecSharedFiles,
  stripExecMarker,
  terminalExecStatus,
} from "../src/lib/agent/exec-observation";

describe("classifyExecRuntime", () => {
  it("dispatches #!R before #!BASH/#!CLI and defaults to python", () => {
    assert.equal(classifyExecRuntime("#!R\nlibrary(ggplot2)"), "r");
    assert.equal(classifyExecRuntime("# R code\nprint(1)"), "r");
    assert.equal(classifyExecRuntime("# R script\nprint(1)"), "r");
    assert.equal(classifyExecRuntime("#!BASH\necho hi"), "bash");
    assert.equal(classifyExecRuntime("# Bash script\necho hi"), "bash");
    assert.equal(classifyExecRuntime("#!CLI\nls -la"), "cli");
    assert.equal(classifyExecRuntime("print('hello')"), "python");
    assert.equal(classifyExecRuntime("  \nprint(1)"), "python");
  });

  it("ignores leading blank lines before the marker (tolerant of leading newlines)", () => {
    // Tolerant of a leading newline before the marker, so an LLM that emits a
    // stray blank line still classifies correctly (upstream only strips
    // horizontal whitespace; this contract also tolerates a leading newline).
    assert.equal(classifyExecRuntime("\n#!R\nprint(1)"), "r");
    assert.equal(classifyExecRuntime("\n  #!BASH\necho hi"), "bash");
  });
});

describe("stripExecMarker / normalizeCliCommand", () => {
  it("removes the marker and surrounding whitespace", () => {
    assert.equal(stripExecMarker("#!R\nlibrary(ggplot2)\nprint(1)"), "library(ggplot2)\nprint(1)");
    assert.equal(stripExecMarker("#!BASH\necho hi"), "echo hi");
    assert.equal(stripExecMarker("print(1)"), "print(1)");
  });

  it("collapses a CLI dispatch into a single command", () => {
    assert.equal(normalizeCliCommand("#!CLI\nls -la\n  /tmp"), "ls -la /tmp");
    assert.equal(normalizeCliCommand("#!CLI\necho a   b"), "echo a b");
  });
});

describe("planExecSharedFiles", () => {
  it("is deterministic per runtime and keeps streams separate", () => {
    const r = planExecSharedFiles("/tmp/run", "r");
    assert.deepEqual(r, { script: "/tmp/run/exec.R", stdout: "/tmp/run/stdout.log", stderr: "/tmp/run/stderr.log", plot: "/tmp/run/plot.png" });
    const bash = planExecSharedFiles("/tmp/run", "bash");
    assert.equal(bash.script, "/tmp/run/exec.sh");
    assert.notEqual(r.stdout, r.stderr);
  });
});

describe("execRequirements / execCommandLine", () => {
  it("reports only the genuinely absent binaries", () => {
    const have = (bin: string) => bin === "bash" || bin === "Rscript";
    assert.deepEqual(execRequirements("r", have), { runtime: "r", missing: [] });
    assert.deepEqual(execRequirements("python", have), { runtime: "python", missing: ["python3", "python"] });
  });

  it("builds the correct argv per runtime", () => {
    assert.deepEqual(execCommandLine("r", "x.R"), ["Rscript", "x.R"]);
    assert.deepEqual(execCommandLine("bash", "x.sh"), ["bash", "x.sh"]);
    assert.deepEqual(execCommandLine("cli", "ls"), ["bash", "-c", "ls"]);
    assert.deepEqual(execCommandLine("python", "x.py"), ["python3", "x.py"]);
  });
});

describe("cancelContract / terminalExecStatus / isTerminalExecStatus", () => {
  it("requires a process-group kill by default", () => {
    const c = cancelContract(1234);
    assert.equal(c.processGroupId, 1234);
    assert.equal(c.groupKill, true);
    assert.equal(c.terminalStatus, "cancelled");
  });

  it("derives the terminal status from exit code + signals", () => {
    assert.equal(terminalExecStatus(0, false, false), "completed");
    assert.equal(terminalExecStatus(1, false, false), "failed");
    assert.equal(terminalExecStatus(null, true, false), "timed_out");
    assert.equal(terminalExecStatus(null, false, true), "cancelled");
    assert.equal(terminalExecStatus(137, false, true), "cancelled");
  });

  it("knows which statuses are terminal", () => {
    assert.equal(isTerminalExecStatus("completed"), true);
    assert.equal(isTerminalExecStatus("failed"), true);
    assert.equal(isTerminalExecStatus("running"), false);
    assert.equal(isTerminalExecStatus("planned"), false);
  });
});

describe("assembleExecObservation", () => {
  it("keeps stdout/stderr separate and carries exit code + plots", () => {
    const obs = assembleExecObservation({
      runtime: "r",
      exitCode: 0,
      stdout: "out\n",
      stderr: "warn\n",
      plots: ["/tmp/run/plot.png"],
      durationSeconds: 1.5,
    });
    assert.equal(obs.status, "completed");
    assert.equal(obs.exitCode, 0);
    assert.equal(obs.stdout, "out\n");
    assert.equal(obs.stderr, "warn\n");
    assert.deepEqual(obs.plots, ["/tmp/run/plot.png"]);
    assert.equal(obs.durationSeconds, 1.5);
    assert.equal(obs.errorCode, null);
  });

  it("degrades a non-zero exit to failed with a stable errorCode", () => {
    const obs = assembleExecObservation({ runtime: "bash", exitCode: 2, stdout: "", stderr: "boom", plots: [] });
    assert.equal(obs.status, "failed");
    assert.equal(obs.errorCode, "exec_failed");
  });

  it("never throws on a null exit code", () => {
    const obs = assembleExecObservation({ runtime: "python", exitCode: null, stdout: "", stderr: "", plots: [] });
    assert.equal(obs.status, "failed");
  });
});

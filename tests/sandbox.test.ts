import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { readFileSync } from "fs";
import {
  SandboxPolicyError,
  assertInsideSandbox,
  refuseFreeExec,
  withBlockedNetwork,
  withTimeout,
  PLOT_SANDBOX,
} from "../src/lib/sandbox/boundary";
import { runPlotInSandbox } from "../src/lib/plot/sandbox";

describe("plot sandbox boundary", () => {
  it("documents blocked network, job-dir fs, and timeout", () => {
    assert.equal(PLOT_SANDBOX.network, "blocked");
    assert.equal(PLOT_SANDBOX.fs, "job-work-dir-only");
    assert.equal(PLOT_SANDBOX.timeoutMs, 120_000);
    assert.equal(PLOT_SANDBOX.allowFreeScript, false);
  });

  it("rejects path escape", () => {
    assert.throws(() => assertInsideSandbox("/tmp/job-a", "/tmp/job-b/out.svg"), SandboxPolicyError);
    assert.throws(() => assertInsideSandbox("/tmp/job-a", "/etc/passwd"), SandboxPolicyError);
    assert.throws(() => assertInsideSandbox("/tmp/job-a", "../../etc/passwd"), SandboxPolicyError);
    assert.equal(assertInsideSandbox("/tmp/job-a", "/tmp/job-a/out/plot.svg").endsWith("out/plot.svg"), true);
    assert.ok(assertInsideSandbox("/tmp/job-a", "out/plot.svg").includes("/tmp/job-a/"));
  });

  it("blocks fetch while the sandbox wrapper is active", async () => {
    await assert.rejects(
      () => withBlockedNetwork(() => fetch("https://example.invalid")),
      (e: unknown) => e instanceof SandboxPolicyError && /network blocked/.test((e as Error).message),
    );
  });

  it("refuses free analysis scripts", () => {
    assert.throws(() => refuseFreeExec(), /自由分析脚本未开放/);
  });

  it("times out runaway work", async () => {
    await assert.rejects(
      () => withTimeout(30, () => new Promise((r) => setTimeout(r, 500))),
      SandboxPolicyError,
    );
  });

  it("writes SVG only inside the job work directory", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "zs-plot-"));
    try {
      await assert.rejects(
        () =>
          runPlotInSandbox({
            workDir,
            kind: "bar",
            sourceText: "name\tvalue\nA\t1\nB\t2\n",
            outDir: "/tmp",
          }),
        SandboxPolicyError,
      );
      const result = await runPlotInSandbox({
        workDir,
        kind: "bar",
        sourceText: "name\tvalue\nA\t1\nB\t2\n",
      });
      assert.ok(result.file.startsWith(workDir));
      const svg = await readFile(result.file, "utf8");
      assert.match(svg, /<svg/);
      assert.match(result.log, /sandbox=no-network/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("keeps plot/run.ts free of network imports", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/plot/run.ts"), "utf8");
    const imports = src.split("\n").filter((l) => /^\s*import\s/.test(l));
    assert.equal(
      imports.some((l) => /\b(node:)?(http|https|net|dns|child_process)\b/.test(l) || /\bfetch\b/.test(l)),
      false,
    );
  });
});

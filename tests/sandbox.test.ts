import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { assertInsideSandbox, SandboxPolicyError, withBlockedNetwork } from "../src/lib/sandbox/boundary";
import { runPlotInSandbox } from "../src/lib/plot/sandbox";

describe("plot sandbox", () => {
  it("blocks fetch via ALS without breaking the outer fetch binding", async () => {
    await assert.rejects(
      () => withBlockedNetwork(() => fetch("https://example.com")),
      (e: unknown) => e instanceof SandboxPolicyError,
    );
    assert.equal(typeof fetch, "function");
  });

  it("rejects path escape", () => {
    assert.throws(() => assertInsideSandbox("/tmp/job", "/etc/passwd"), SandboxPolicyError);
  });

  it("writes svg only inside the job work dir", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "plot-sbx-"));
    await writeFile(
      join(workDir, "table.tsv"),
      "gene\tlog2FC\tpadj\nA\t2\t0.001\n",
      "utf8",
    );
    const src = await import("fs/promises").then((fs) => fs.readFile(join(workDir, "table.tsv"), "utf8"));
    const result = await runPlotInSandbox({
      workDir,
      kind: "volcano",
      sourceText: src,
      outDir: join(workDir, "out"),
    });
    assert.match(result.file, /volcano\.svg$/);
    assert.match(result.log, /plot/);
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { assertInside } from "../src/lib/files";
import { runPlotIsolated } from "../src/lib/plot/isolated";
import { runPlot } from "../src/lib/plot/run";

describe("plot isolation", () => {
  it("does not claim a network sandbox in the plot log", async () => {
    const { log } = await runPlot({
      kind: "bar",
      sourceText: "lab\tv\na\t1\nb\t2\n",
      outDir: await mkdtemp(join(tmpdir(), "plot-log-")),
    });
    assert.equal(log.includes("sandbox=no-network"), false);
  });

  it("rejects sourcePath escape", () => {
    assert.throws(() => assertInside("/tmp/job", "/etc/passwd"), /path escape/);
  });

  it("writes svg via isolated helper without sandbox marketing", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "plot-iso-"));
    await writeFile(join(workDir, "table.tsv"), "gene\tlog2FC\tpadj\nA\t2\t0.001\n", "utf8");
    const src = await import("fs/promises").then((fs) => fs.readFile(join(workDir, "table.tsv"), "utf8"));
    const result = await runPlotIsolated({
      workDir,
      kind: "volcano",
      sourceText: src,
      outDir: join(workDir, "out"),
    });
    assert.match(result.file, /volcano\.svg$/);
    assert.equal(result.log.includes("sandbox=no-network"), false);
    assert.match(result.log, /isolation=/);
  });
});

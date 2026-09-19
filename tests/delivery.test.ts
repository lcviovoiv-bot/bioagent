import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { organizeStubDelivery } from "../src/lib/pipelines/delivery";

const tempDirs: string[] = [];

after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("application stub delivery", () => {
  it("moves produced files into categories without leaving flat duplicates", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "biogenius-delivery-"));
    tempDirs.push(outDir);
    await writeFile(join(outDir, "result.tsv"), "item\tvalue\nA\t1\n", "utf8");
    await writeFile(join(outDir, "normalized_counts.tsv"), "gene\tA\nTP53\t1\n", "utf8");

    await organizeStubDelivery({
      outDir,
      pipelineId: "enrichment-v1",
      pipelineName: "Enrichment",
      priceCopy: "demo",
    });

    const root = await readdir(outDir);
    assert.equal(root.includes("result.tsv"), false);
    assert.equal(root.includes("normalized_counts.tsv"), false);
    assert.deepEqual(await readdir(join(outDir, "results")), ["result.tsv"]);
    assert.deepEqual(await readdir(join(outDir, "processed_data")), ["normalized_counts.tsv"]);
    assert.ok(root.includes("REPORT.md"));
    assert.ok(root.includes("MANIFEST.tsv"));
    assert.deepEqual(await readdir(join(outDir, "figures")), ["FIGURE_INDEX.md"]);
  });
});

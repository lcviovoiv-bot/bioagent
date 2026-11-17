import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "fs/promises";
import { join } from "path";

/**
 * The RNA-seq submission script is still the contract the batch scheduler
 * consumes, so its env-driven resources stay pinned even though the SKU draft
 * path that first shipped it no longer exists.
 */
describe("yhbatch template", () => {
  it("uses /scratch/zhisheng and env-driven cpus, not hardcoded 16/64G", async () => {
    const text = await readFile(join(process.cwd(), "pipelines/submit_rna_seq.yhbatch.sh"), "utf8");
    assert.match(text, /(?:ZS_SCRATCH_DIR|\/scratch\/zhisheng\/\$\{TENANT_ID\}\/\$\{TASK_ID\})/);
    assert.match(text, /ZS_CPUS/);
    assert.match(text, /fastp/);
    assert.match(text, /hisat2/);
    assert.match(text, /featureCounts/);
    assert.match(text, /ZS_ANALYSIS_SCRIPT/);
    assert.match(text, /python3/);
    assert.match(text, /in\/out\/work/);
    assert.equal(text.includes("/scratch/jobs/${TASK_ID}"), false);
    assert.equal(/--cpus-per-task=16/.test(text), false);
  });
});

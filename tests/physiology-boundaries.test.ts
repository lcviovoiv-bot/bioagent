import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupComparison } from "../src/lib/analysis/assays";
import { oneWayAnova, welchP } from "../src/lib/analysis/stats";
import { physiologyRunner } from "../src/lib/pipelines/real/runners/light-extra";
import { RunnerUserError, type RunnerContext } from "../src/lib/pipelines/real/types";

function context(filename: string, text: string): RunnerContext {
  return { pipelineId: "physiology-v1", workDir: "", params: {}, inputs: new Map([[filename, text]]), log: () => {} };
}

describe("physiology input boundaries", () => {
  for (const value of ["", "   ", "NA", "not-a-number", "Infinity"]) {
    it(`rejects a missing or invalid group observation: ${JSON.stringify(value)}`, async () => {
      const text = `group\tvalue\nA\t1\nA\t${value}\nA\t3\nB\t4\nB\t5\nB\t6\n`;
      await assert.rejects(() => physiologyRunner.run(context("groups.tsv", text)), (error: unknown) =>
        error instanceof RunnerUserError && /groups.tsv.*第 3 行/.test(error.message));
    });
  }

  for (const label of ["", "   ", '"   "']) {
    it(`rejects a blank group label: ${JSON.stringify(label)}`, async () => {
      await assert.rejects(() => physiologyRunner.run(context("groups.tsv", `group\tvalue\n${label}\t1\n${label}\t2\nA\t2\nA\t3\nB\t3\nB\t4\n`)), RunnerUserError);
    });
  }

  it("rejects a missing rhythm observation before fitting", async () => {
    await assert.rejects(() => physiologyRunner.run(context("rhythm.tsv", "hour\tvalue\n0\t1\n4\t\n8\t2\n12\t1\n16\t2\n20\t1\n")), RunnerUserError);
  });

  it("keeps genuine zero observations in a valid group comparison", async () => {
    const result = await physiologyRunner.run(context("groups.tsv", "group\tvalue\nA\t0\nA\t1\nA\t2\nB\t3\nB\t4\nB\t5\n"));
    const table = result.outputs.find((output) => output.id === "physiology.anova")!.contents;
    assert.equal(Number(table.trim().split("\n")[1].split("\t")[2]), -3);
    assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity/);
  });

  for (const values of [[1, 1, 2, 2], [1, 1, 1, 1]]) {
    it(`rejects unestimable constant groups ${values.join(",")}`, async () => {
      const text = `group\tvalue\nA\t${values[0]}\nA\t${values[1]}\nB\t${values[2]}\nB\t${values[3]}\n`;
      await assert.rejects(() => physiologyRunner.run(context("groups.tsv", text)), (error: unknown) =>
        error instanceof RunnerUserError && /方差|变异/.test(error.message));
    });
  }

  it("identifies an unestimable pair even when the overall ANOVA has variance", async () => {
    const text = "group\tvalue\nA\t1\nA\t1\nB\t2\nB\t2\nC\t3\nC\t4\n";
    await assert.rejects(() => physiologyRunner.run(context("groups.tsv", text)), (error: unknown) =>
      error instanceof RunnerUserError && /A.*B/.test(error.message));
  });
});

describe("statistical estimability", () => {
  it("rejects a zero total Welch variance and zero within-group ANOVA variance", () => {
    assert.throws(() => welchP([1, 1], [2, 2]), /方差|变异/);
    assert.throws(() => oneWayAnova([[1, 1], [2, 2]]), /方差|变异/);
    assert.throws(() => groupComparison({ A: [1, 1], B: [1, 1] }), /方差|变异/);
  });

  it("allows one constant group when the other supplies variance", () => {
    const welch = welchP([1, 1, 1], [2, 3, 4]);
    assert.ok(Math.abs(welch.p - 0.07417990022744854) < 1e-10);
    assert.ok(Number.isFinite(welch.df));
    const anova = oneWayAnova([[1, 1, 1], [2, 3, 4]]);
    assert.equal(anova.f, 12);
    assert.ok(anova.p > 0 && anova.p < 0.05);
  });

  it("retains the known small-sample Welch result", () => {
    const result = welchP([5.1, 5.3, 4.9, 5.2], [6.1, 6.4, 6, 6.2]);
    assert.ok(Math.abs(result.t + 8.694826047713661) < 1e-9);
    assert.ok(Math.abs(result.p - 0.0001278167558329044) < 1e-12);
  });

  it("rejects insufficient and nonfinite observations at the numeric boundary", () => {
    assert.throws(() => welchP([1], [2, 3]));
    assert.throws(() => welchP([1, NaN], [2, 3]));
    assert.throws(() => oneWayAnova([[1, 2]]));
    assert.throws(() => oneWayAnova([[1, 2], [3, Infinity]]));
    assert.throws(() => welchP([1e308, 1e308], [1, 2]));
    assert.throws(() => oneWayAnova([[1e308, 1e308], [1, 2]]));
  });
});

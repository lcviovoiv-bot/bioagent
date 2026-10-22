import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  auditScientificDesign,
  designBlockers,
  designIsSubmittable,
  type SampleAnnotation,
} from "../src/lib/agent/scientific-design";

function check(name: string, samples: SampleAnnotation[], extra: Parameters<typeof auditScientificDesign>[0] = { formula: "~ condition", samples }) {
  const checks = auditScientificDesign({ formula: "~ condition", samples, ...extra });
  return checks.find((c) => c.name === name);
}

function status(name: string, input: Parameters<typeof auditScientificDesign>[0]): "pass" | "fail" | "warn" | undefined {
  return auditScientificDesign(input).find((c) => c.name === name)?.status;
}

// The classic airway dataset: 4 donors × 2 dex conditions (paired/repeated).
const airway: SampleAnnotation[] = [
  { sampleId: "SRR1039508", condition: "untrt", subjectId: "N61311" },
  { sampleId: "SRR1039509", condition: "trt", subjectId: "N61311" },
  { sampleId: "SRR1039512", condition: "untrt", subjectId: "N052611" },
  { sampleId: "SRR1039513", condition: "trt", subjectId: "N052611" },
  { sampleId: "SRR1039516", condition: "untrt", subjectId: "N080611" },
  { sampleId: "SRR1039517", condition: "trt", subjectId: "N080611" },
  { sampleId: "SRR1039520", condition: "untrt", subjectId: "N061011" },
  { sampleId: "SRR1039521", condition: "trt", subjectId: "N061011" },
];

const integerCounts = (features: number, samples: number) =>
  Array.from({ length: features }, (_, i) => Array.from({ length: samples }, (_, j) => (i * samples + j) % 10));

describe("scientific design audit", () => {
  it("accepts a correctly modelled paired (airway) design", () => {
    const res = auditScientificDesign({
      formula: "~ subjectId + condition",
      samples: airway,
      countsMatrix: integerCounts(10, 8),
      thresholds: { fdr: 0.05, log2FoldChange: 1 },
    });
    assert.equal(designIsSubmittable(res), true);
    assert.equal(res.find((c) => c.name === "paired_design_modelled")?.status, "pass");
  });

  it("warns when a paired structure is detected but not modelled", () => {
    // `~ condition` ignores the donor pairing → must not silently approve.
    assert.equal(status("paired_design_modelled", { formula: "~ condition", samples: airway }), "warn");
  });

  it("fails a confounded batch/condition design (rank deficiency)", () => {
    const confounded: SampleAnnotation[] = [
      { sampleId: "a1", condition: "trt", batch: "b1" },
      { sampleId: "a2", condition: "trt", batch: "b1" },
      { sampleId: "c1", condition: "ctrl", batch: "b2" },
      { sampleId: "c2", condition: "ctrl", batch: "b2" },
    ];
    assert.equal(status("design_matrix_rank", { formula: "~ condition + batch", samples: confounded }), "fail");
  });

  it("accepts a batch that is not fully confounded with condition", () => {
    const balanced: SampleAnnotation[] = [
      { sampleId: "a1", condition: "trt", batch: "b1" },
      { sampleId: "a2", condition: "ctrl", batch: "b1" },
      { sampleId: "c1", condition: "trt", batch: "b2" },
      { sampleId: "c2", condition: "ctrl", batch: "b2" },
    ];
    assert.equal(status("design_matrix_rank", { formula: "~ condition + batch", samples: balanced }), "pass");
  });

  it("fails a condition with fewer than two replicates", () => {
    const under: SampleAnnotation[] = [
      { sampleId: "a1", condition: "trt" },
      { sampleId: "b1", condition: "ctrl" },
      { sampleId: "b2", condition: "ctrl" },
    ];
    assert.equal(status("min_replicates", { formula: "~ condition", samples: under }), "fail");
  });

  it("fails non-integer counts", () => {
    const bad = integerCounts(2, 8);
    bad[0][0] = 1.5;
    assert.equal(
      status("counts_integer_nonnegative", { formula: "~ condition", samples: airway, countsMatrix: bad }),
      "fail",
    );
  });

  it("fails negative counts", () => {
    const bad = integerCounts(2, 8);
    bad[0][1] = -3;
    assert.equal(
      status("counts_integer_nonnegative", { formula: "~ condition", samples: airway, countsMatrix: bad }),
      "fail",
    );
  });

  it("fails a counts matrix whose columns do not match the samples", () => {
    assert.equal(
      status("counts_dimensions", { formula: "~ condition", samples: airway, countsMatrix: integerCounts(3, 7) }),
      "fail",
    );
  });

  it("fails a formula factor absent from the sample annotations", () => {
    assert.equal(
      status("formula_factors_present", { formula: "~ celltype + condition", samples: airway }),
      "fail",
    );
  });

  it("rejects interactions and incomplete formulae outside the additive grammar", () => {
    assert.equal(status("formula_parse", { formula: "~ condition * batch", samples: airway }), "fail");
    assert.equal(status("formula_parse", { formula: "~ condition +", samples: airway }), "fail");
  });

  it("fails a formula that does not start with ~", () => {
    assert.equal(status("formula_parse", { formula: "condition + batch", samples: airway }), "fail");
  });

  it("rejects an acceptance criterion that demands significance", () => {
    const res = auditScientificDesign({
      formula: "~ condition",
      samples: airway,
      acceptanceCriteria: ["必须 p < 0.05"],
    });
    assert.equal(res.find((c) => c.name === "no_forced_significance")?.status, "fail");
    assert.ok(designBlockers(res).some((c) => c.name === "no_forced_significance"));
  });

  it("rejects a direct FDR cutoff used as an acceptance gate", () => {
    assert.equal(status("no_forced_significance", {
      formula: "~ condition",
      samples: airway,
      acceptanceCriteria: ["FDR < 0.05 作为通过标准"],
    }), "fail");
  });

  it("rejects common English significance and PCA hard gates", () => {
    const significant = auditScientificDesign({
      formula: "~ condition",
      samples: airway,
      acceptanceCriteria: ["The analysis must detect significant genes."],
    });
    assert.equal(significant.find((item) => item.name === "no_forced_significance")?.status, "fail");

    const pca = auditScientificDesign({
      formula: "~ condition",
      samples: airway,
      acceptanceCriteria: ["PCA groups must separate."],
    });
    assert.equal(pca.find((item) => item.name === "no_forced_pca")?.status, "fail");
  });

  it("requires human review for every nonempty acceptance text even when patterns do not match", () => {
    const checks = auditScientificDesign({
      formula: "~ condition",
      samples: airway,
      acceptanceCriteria: ["The result should be biologically interpretable."],
    });
    assert.equal(checks.find((item) => item.name === "acceptance_criteria_review")?.status, "warn");
    assert.equal(designIsSubmittable(checks), false);
  });

  it("rejects an acceptance criterion that demands PCA separation", () => {
    assert.equal(
      status("no_forced_pca", {
        formula: "~ condition",
        samples: airway,
        acceptanceCriteria: ["PCA 必须组间分离"],
      }),
      "fail",
    );
  });

  it("warns when no multiple-testing threshold is declared", () => {
    assert.equal(status("thresholds_auditable", { formula: "~ condition", samples: airway }), "warn");
  });

  it("rejects non-finite statistical thresholds", () => {
    assert.equal(status("thresholds_fdr_finite", { formula: "~ condition", samples: airway, thresholds: { fdr: Number.NaN } }), "fail");
    assert.equal(status("thresholds_pvalue_finite", { formula: "~ condition", samples: airway, thresholds: { pValue: Number.POSITIVE_INFINITY } }), "fail");
    assert.equal(status("thresholds_lfc_finite", { formula: "~ condition", samples: airway, thresholds: { log2FoldChange: Number.NaN } }), "fail");
  });

  it("fails an out-of-range FDR threshold", () => {
    assert.equal(
      status("thresholds_fdr_range", { formula: "~ condition", samples: airway, thresholds: { fdr: 1.5 } }),
      "fail",
    );
  });

  it("fails a negative log2-fold-change threshold", () => {
    assert.equal(
      status("thresholds_lfc_range", { formula: "~ condition", samples: airway, thresholds: { fdr: 0.05, log2FoldChange: -1 } }),
      "fail",
    );
  });

  it("passes a clean independent design end to end", () => {
    const samples: SampleAnnotation[] = [
      { sampleId: "t1", condition: "trt" },
      { sampleId: "t2", condition: "trt" },
      { sampleId: "t3", condition: "trt" },
      { sampleId: "c1", condition: "ctrl" },
      { sampleId: "c2", condition: "ctrl" },
      { sampleId: "c3", condition: "ctrl" },
    ];
    const res = auditScientificDesign({
      formula: "~ condition",
      samples,
      countsMatrix: integerCounts(4, 6),
      thresholds: { fdr: 0.05, log2FoldChange: 1 },
    });
    assert.equal(designIsSubmittable(res), true);
    assert.deepEqual(designBlockers(res), []);
  });

  it("detects rank deficiency when batch and condition support has disconnected components", () => {
    const samples: SampleAnnotation[] = [
      { sampleId: "a1", condition: "A", batch: "X" },
      { sampleId: "a2", condition: "A", batch: "X" },
      { sampleId: "b1", condition: "B", batch: "X" },
      { sampleId: "b2", condition: "B", batch: "X" },
      { sampleId: "c1", condition: "C", batch: "Y" },
      { sampleId: "c2", condition: "C", batch: "Y" },
      { sampleId: "d1", condition: "D", batch: "Y" },
      { sampleId: "d2", condition: "D", batch: "Y" },
    ];
    assert.equal(status("design_matrix_rank", { formula: "~ condition + batch", samples }), "fail");
  });

  it("requires the condition effect in paired models", () => {
    assert.equal(status("condition_in_formula", { formula: "~ subjectId", samples: airway }), "fail");
  });

  it("rejects designs with only one observed condition level", () => {
    const oneGroup: SampleAnnotation[] = [
      { sampleId: "a1", condition: "treated" },
      { sampleId: "a2", condition: "treated" },
      { sampleId: "a3", condition: "treated" },
      { sampleId: "a4", condition: "treated" },
    ];
    assert.equal(status("min_replicates", { formula: "~ condition", samples: oneGroup }), "pass");
    assert.equal(status("condition_levels", { formula: "~ condition", samples: oneGroup }), "fail");
  });

  it("rejects a formula factor with only one observed level", () => {
    const constantBatch: SampleAnnotation[] = [
      { sampleId: "t1", condition: "trt", batch: "X" },
      { sampleId: "t2", condition: "trt", batch: "X" },
      { sampleId: "c1", condition: "ctrl", batch: "X" },
      { sampleId: "c2", condition: "ctrl", batch: "X" },
    ];
    assert.equal(status("condition_levels", { formula: "~ condition + batch", samples: constantBatch }), "pass");
    assert.equal(status("constant_formula_factor", { formula: "~ condition + batch", samples: constantBatch }), "fail");
  });

  it("counts distinct subjects, not technical rows, as biological replicates", () => {
    const technical: SampleAnnotation[] = [
      { sampleId: "c1a", condition: "ctrl", subjectId: "donor-c" },
      { sampleId: "c1b", condition: "ctrl", subjectId: "donor-c" },
      { sampleId: "t1a", condition: "trt", subjectId: "donor-t" },
      { sampleId: "t1b", condition: "trt", subjectId: "donor-t" },
    ];
    assert.equal(status("min_replicates", { formula: "~ condition", samples: technical }), "fail");
  });

  it("blocks unacknowledged warnings and never lets acknowledgements override failures", () => {
    const warningChecks = auditScientificDesign({ formula: "~ condition", samples: airway });
    assert.equal(warningChecks.find((item) => item.name === "paired_design_modelled")?.status, "warn");
    assert.equal(designIsSubmittable(warningChecks), false);
    const acknowledged = warningChecks.filter((item) => item.status === "warn").map((item) => item.name);
    assert.equal(designIsSubmittable(warningChecks, acknowledged), true);

    const failedChecks = auditScientificDesign({ formula: "~ condition * batch", samples: airway });
    assert.equal(designIsSubmittable(failedChecks, failedChecks.map((item) => item.name)), false);
  });

  it("rejects an empty sample design", () => {
    const checks = auditScientificDesign({ formula: "~ condition", samples: [] });
    assert.equal(checks.find((item) => item.name === "samples_present")?.status, "fail");
    assert.equal(designIsSubmittable(checks, checks.map((item) => item.name)), false);
  });
});

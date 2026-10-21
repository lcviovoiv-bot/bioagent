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
    assert.equal(status("confounded_batch", { formula: "~ condition + batch", samples: confounded }), "fail");
  });

  it("accepts a batch that is not fully confounded with condition", () => {
    const balanced: SampleAnnotation[] = [
      { sampleId: "a1", condition: "trt", batch: "b1" },
      { sampleId: "a2", condition: "ctrl", batch: "b1" },
      { sampleId: "c1", condition: "trt", batch: "b2" },
      { sampleId: "c2", condition: "ctrl", batch: "b2" },
    ];
    assert.equal(status("confounded_batch", { formula: "~ condition + batch", samples: balanced }), "pass");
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

  it("warns on an interaction term it cannot auto-verify", () => {
    assert.equal(status("formula_interaction", { formula: "~ condition * batch", samples: airway }), "warn");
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
});

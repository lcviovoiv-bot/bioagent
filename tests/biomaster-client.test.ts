import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planSteps } from "../src/lib/biomaster/client";

describe("planSteps", () => {
  it("formats BioMaster PLAN.json steps", () => {
    const steps = planSteps({
      plan: [
        { step_number: 1, description: "QC", tools: "FastQC" },
        { step_number: 2, description: "Align", tools: "BWA" },
      ],
    });
    assert.equal(steps.length, 2);
    assert.match(steps[0], /QC/);
    assert.match(steps[1], /BWA/);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseScienceReview } from "../src/lib/science-review/task-review";

describe("parseScienceReview", () => {
  it("extracts the four review arrays from a JSON object", () => {
    const review = parseScienceReview(`Here you go:
{"approach":["Uses controls"],"materials":["RNA-seq FASTQ"],"hallucinations":[],"limitations":["n=1"]}`);
    assert.deepEqual(review, {
      approach: ["Uses controls"],
      materials: ["RNA-seq FASTQ"],
      hallucinations: [],
      limitations: ["n=1"],
    });
  });

  it("returns undefined for non-JSON bodies", () => {
    assert.equal(parseScienceReview("no review available"), undefined);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAirwaySignificantGeneSetMatchesResults } from "./helpers/airway-significance";

const row = (gene: string, log2FoldChange: string, padj: string) =>
  [gene, "20", log2FoldChange, "0.1", "3", "0.001", padj];

describe("Airway significant table completeness", () => {
  it("accepts exactly the full-table genes meeting the frozen rule", () => {
    const full = [row("sig-a", "1.2", "0.01"), row("sig-b", "-2", "0.04"), row("other", "0.5", "0.01")];
    assert.doesNotThrow(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0], full[1]]));
  });

  it("rejects an empty or truncated significant table", () => {
    const full = [row("sig-a", "1.2", "0.01"), row("sig-b", "-2", "0.04")];
    assert.throws(() => assertAirwaySignificantGeneSetMatchesResults(full, []), /missing=\[sig-a,sig-b\]/);
    assert.throws(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0]]), /missing=\[sig-b\]/);
  });

  it("rejects rows outside the frozen significance rule", () => {
    const full = [row("qualifies", "1.2", "0.01"), row("padj-boundary", "2", "0.05")];
    assert.throws(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0], full[1]]), /unexpected=\[padj-boundary\]/);
  });

  it("treats NA statistics as non-significant and rejects them in the subset", () => {
    const full = [row("valid", "1.2", "0.01"), row("na-padj", "2", "NA"), row("na-lfc", "NA", "0.01")];
    assert.doesNotThrow(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0]]));
    assert.throws(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0], full[1]]), /unexpected=\[na-padj\]/);
  });

  it("uses strict padj and absolute log2 fold-change boundaries", () => {
    const full = [
      row("padj-equal", "2", "0.05"),
      row("lfc-positive-equal", "1", "0.01"),
      row("lfc-negative-equal", "-1", "0.01"),
      row("inside-both", "1.0001", "0.0499"),
    ];
    assert.doesNotThrow(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[3]]));
  });

  it("rejects duplicate significant genes", () => {
    const full = [row("sig-a", "1.2", "0.01")];
    assert.throws(() => assertAirwaySignificantGeneSetMatchesResults(full, [full[0], full[0]]), /repeats sig-a/);
  });
});

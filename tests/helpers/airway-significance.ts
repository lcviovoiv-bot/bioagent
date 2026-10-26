/** Compare emitted significance rows with every row meeting the frozen rule. */
export function assertAirwaySignificantGeneSetMatchesResults(
  fullResultRows: readonly (readonly string[])[],
  significantRows: readonly (readonly string[])[],
): void {
  const expected = new Set<string>();
  for (const row of fullResultRows) {
    const gene = row[0];
    const log2FoldChange = Number(row[2]);
    const adjustedPValue = Number(row[6]);
    if (Number.isFinite(adjustedPValue) && adjustedPValue < 0.05
      && Number.isFinite(log2FoldChange) && Math.abs(log2FoldChange) > 1) {
      expected.add(gene);
    }
  }

  const actual = new Set<string>();
  for (const row of significantRows) {
    const gene = row[0];
    if (actual.has(gene)) throw new Error(`significant table repeats ${gene}`);
    actual.add(gene);
  }

  const missing = [...expected].filter((gene) => !actual.has(gene)).sort();
  const unexpected = [...actual].filter((gene) => !expected.has(gene)).sort();
  if (missing.length || unexpected.length) {
    throw new Error(`significant table gene set mismatch: missing=[${missing.join(",")}] unexpected=[${unexpected.join(",")}]`);
  }
}

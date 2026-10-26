"""Compare every frozen gene and missing-value pattern, not only significant rows."""
import argparse
import csv
import hashlib
import json
import math
from pathlib import Path


def load(path):
    rows = {}
    with Path(path).open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream, delimiter='\t')
        if not {'gene_id', 'log2FoldChange', 'padj'} <= set(reader.fieldnames or []):
            raise ValueError('required_columns_missing')
        for row in reader:
            gene = row['gene_id']
            if not gene or gene in rows:
                raise ValueError('duplicate_or_empty_gene')
            values = []
            for column in ('log2FoldChange', 'padj'):
                text = row[column]
                value = None if text in {'NA', 'NaN', ''} else float(text)
                if value is not None and not math.isfinite(value):
                    raise ValueError('non_finite_value')
                values.append(value)
            rows[gene] = values
    return rows


def compare(baseline, candidate, expected_genes):
    lfc_bad, padj_bad, missing_bad = [], [], []
    max_lfc = max_padj = 0.0
    for gene in baseline.keys() & candidate.keys():
        left, right = baseline[gene], candidate[gene]
        for index, tolerance, bad in ((0, 1e-6, lfc_bad), (1, 1e-12, padj_bad)):
            if (left[index] is None) != (right[index] is None):
                missing_bad.append(gene)
                continue
            if left[index] is None:
                continue
            delta = abs(left[index] - right[index])
            if index == 0:
                max_lfc = max(max_lfc, delta)
            else:
                max_padj = max(max_padj, delta)
            if delta > tolerance:
                bad.append(gene)
    def significant(rows):
        return {gene for gene, (lfc, padj) in rows.items() if lfc is not None and padj is not None and padj < .05 and abs(lfc) > 1}
    base_sig, cand_sig = significant(baseline), significant(candidate)
    coverage = len(baseline) == expected_genes and baseline.keys() == candidate.keys()
    passed = coverage and not lfc_bad and not padj_bad and not missing_bad and base_sig == cand_sig
    return {'numericComparison': 'pass' if passed else 'fail', 'expectedGenes': expected_genes,
            'baselineGenes': len(baseline), 'candidateGenes': len(candidate), 'exactGeneCoverage': coverage,
            'baselineSignificant': len(base_sig), 'candidateSignificant': len(cand_sig),
            'significantSetEqual': base_sig == cand_sig,
            'maxAbsLog2fcDifference': max_lfc, 'maxAbsPadjDifference': max_padj,
            'log2fcTolerance': 1e-6, 'padjTolerance': 1e-12,
            'log2fcViolations': len(lfc_bad), 'padjViolations': len(padj_bad),
            'missingPatternViolations': len(set(missing_bad)),
            'examples': {'log2fc': lfc_bad[:20], 'padj': padj_bad[:20], 'missing': missing_bad[:20]},
            'scope': 'numeric-all-row-comparison-only; provenance and execution require separate receipts'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--candidate', required=True)
    parser.add_argument('--expected-genes', type=int, default=63677)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    report = compare(load(args.baseline), load(args.candidate), args.expected_genes)
    report['sourceHashes'] = {name: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                            for name, path in [('baseline', args.baseline), ('candidate', args.candidate)]}
    with Path(args.out).open('x', encoding='utf-8') as output:
        json.dump(report, output, indent=2)
        output.write('\n')
    print(json.dumps(report))
    return 0 if report['numericComparison'] == 'pass' else 1


if __name__ == '__main__':
    raise SystemExit(main())

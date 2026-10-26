# ARM/x86 exported-column diagnostic

The x86 result was produced by the approved read-only TAT invocation `inv-2ad7bw0sxe`. The TAT process verified the x86 file identity (4,940,602 bytes; SHA-256 `cfba29234b0f3b9943b0ce5d6556822e39580bcc3539af331cd50bb52809b82f`) before emitting summary JSON. The local ARM summary uses the identical stdlib-only script and verifies the 4,938,962-byte ARM table SHA-256 `4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27`.

Both summaries cover 63,677 unique gene IDs and the same seven columns. The normalized gene-sorted hashes for `gene_id` and `baseMean` match exactly. The first nonmatching exported column in TSV header order is `log2FoldChange`; `lfcSE`, `stat`, `pvalue`, and `padj` also differ. NA counts match for every column. The ten included genes are the first five LFC and first five padj IDs listed as examples by the existing full-table comparator report.

This is compact column fingerprint and selected-row evidence. It does not include or reconstruct the x86 full table, and does not rerun the strict per-row threshold comparison or recompute the recorded 5 LFC / 13,679 padj violation counts. The first differing exported field is observational and does not establish computational cause.

Files: `column_diagnostic.py`, `arm-column-diagnostic.json`, `x86-column-diagnostic.json`, `sanitized-tat-receipt.json`, and `arm-x86-column-comparison.json`.

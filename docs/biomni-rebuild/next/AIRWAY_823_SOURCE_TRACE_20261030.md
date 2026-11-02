# Round49 / 823 source trace — 2026-10-30

Status: archived result confirmed; original scientific rerun NOT reproduced.
Deadline: 2026-11-02 18:00 Asia/Shanghai; maximum planned investigation effort
8 working hours. This bounded pass is complete, not a claim of continuous
background searching or expiry of that deadline.

## Correction to the blocker description

The PLAN is present. The earlier broad statement that Round49 PLAN and all
materials are missing is incorrect. At code baseline
`6343486b0a7f3b5a547686207799cf3b07a378ac`, archive directory
`docs/biomni-rebuild/rea-20261020/03_证据数据/第49轮_DE分析实证/`
contains 12 files. Main-session CSV parsing independently confirmed:

- `PLAN.md`: SHA-256 `1fb3653f7120ecf16d8a21c60041683acbda9f19fcd72494ccc606a7f592dbfd`.
- `deseq2_results_annotated.csv`: 22,369 data rows, SHA-256
  `7cf30701fb4fcc940e0bf86d103127737dce3a0055ebfed0fa762171f3d2a870`.
- `deseq2_significant.csv`: 823 data rows; log2FoldChange > 0: 454,
  < 0: 369; SHA-256
  `c6c93e71cb06eccf61a99ae000260bd9787f3f954c100a26d4524828bd6e0767`.
- `normalized_counts.csv`: 22,369 data rows, SHA-256
  `839609c9040b416d7e55a058189b75096d1903c25e74162e6b958eaae56bab7e`.

These are counts of archived outputs, not a DESeq2 rerun and not raw counts.

## Unresolved provenance

PLAN describes 64,102 genes × 8 samples, paired design `~ celltype + group`
(control reference), and filtering only as “very low counts (skill default)”.
It does not provide the exact rule yielding 22,369 tested genes. INDEX around
lines 389–393 and the Round49 report around lines 30–48 describe R 4.4.2 and
`dds_object.rds` (9.9 MB), but the examined archive has no RDS. Preserve this
report-versus-file discrepancy; do not fabricate a replacement.

Still required: original raw counts and metadata hashes, original RDS, exact
filter implementation/order, run script/PLAN execution choices, R 4.4.2 package
lock/sessionInfo, contrast and shrinkage configuration. A normalized matrix
cannot substitute for original integer counts.

## Scope and next action

Read-only repository exploration covered the REA archive/INDEX/Round49 report,
current production-plan next/T17 records, audit_20261029, relevant names in
E:/BioGenius/docs-dump and polling-logs, and related Git paths/objects. It did
not exhaust all worktrees, external archive media or Tianhe remote contents.
No credentials were exposed; no paid or remote scientific run was started.

Next investigate the original Round49 export/retention location or its archive
holder for the missing RDS and input freeze. Record an exact location/hash if
recovered. At the deadline, if missing, retain “historical reference, unreproduced”
and use the separately validated 790 baseline for release evidence. New material
can reopen the investigation. Do not infer that the files do not exist globally.

790 uses 63,677 genes, R 4.5.3 / DESeq2 1.50.2 / apeglm 1.32.0 and yields
790/436/354; do not combine that run with Round49's 823/454/369. T17 end-to-end
acceptance and production readiness remain unaccepted.

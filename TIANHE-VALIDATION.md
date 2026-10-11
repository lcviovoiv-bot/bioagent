# Tianhe Deployment Validation Checklist

## Completed on this branch (main now)

### P0 Critical Blockers
- [x] **P0-1**: plot-pro-v1 routed to Tianhe, rejects unsupported kinds locally
  - [x] catalog.ts: plot-pro-v1 marked requiresTianhe="tianhe", defaultQueue="ft_test"
  - [x] ids.ts: moved to HEAVY_TIANHE list
  - [x] local.ts rejects non-local kinds for plot pipelines
  - [x] Regression test: plot-pro-tianhe-routing.test.ts

- [x] **P0-2/P0-3**: No re-run after SHA-verified retrieval; ship real Tianhe code
  - [x] publishAnalysisCode executor branching (Tianhe vs local paths)
  - [x] out/code/tianhe/ contains analysis.py, run_task.sh, env.sh, reference.py, plots/**
  - [x] SHA256SUMS and REVISION.json in delivered code
  - [x] REPRODUCE.md truthful about which code produced results
  - [x] PROVENANCE.json.producedBy = "tianhe-runtime" vs "customer-script"
  - [x] stage-out persists remote manifest as out/SHA256SUMS
  - [x] appendFigureSection walks out/figures recursively

### P1 Important Improvements
- [x] **P1-4**: task.json seed and figure params
  - [x] figureTaskParams() extracts from plan params
  - [x] writeGenomeBundle carries seed + figure to task.json
  - [x] analysis.py reads seed from ZS_SEED env or task.json

- [x] **P1-5**: yhbatch flags, parsing, command digest
  - [x] yhbatch -t HH:MM:SS, --mem MB, --export=ALL
  - [x] parseYhacctRows reads per-job (JobID, State, ExitCode, Elapsed)
  - [x] summarizeYhacct: COMPLETED with ExitCode!=0 fails
  - [x] status() returns accurate elapsedSec
  - [x] yhbatchCommandDigest() SHA-256 of submit command
  - [x] PROVENANCE.json.scheduler.submitCommandSha256

## Remaining work (P1-6, P1-7, P2) — Deferred to post-merge

### P1-6: Plot rendering and environment
- [ ] Create `pipelines/tianhe/plots/env-zs_viz.yml` with locked R/Python/plot versions
- [ ] Verify scipy version recorded in MANIFEST.tsv (not boolean)
- [ ] P-value axis label fix in volcano plots
- [ ] Normalization method option in heatmap/QC

### P1-7: Plot delivery QA
- [ ] render.py forwards plot params (kind, padj, absLog2Fc, topN) correctly
- [ ] appendFigureSection generates accurate figure list in REPORT.md
- [ ] QA summary in REPORT showing which figures were rendered vs skipped

### P2: Cleanup and infrastructure
- [ ] Dead code removal (redundant fallbacks, test doubles)
- [ ] site.env synchronization checks in CI
- [ ] FASTQ pin consistency across pipeline registry
- [ ] Sync list audit (all SKUs accounted for in catalog drift tests)

## Deployment checklist for Tianhe

### Pre-merge validation (done locally)
- [x] Typecheck passes (tsc --noEmit)
- [x] Regression tests pass (plot-pro-tianhe-routing.test.ts)
- [x] Unit tests pass (yhacct parsing, command digest, figure listing)

### Pre-deployment Tianhe validation (needed)
- [ ] **yhbatch submit** with -t, --mem, --export=ALL flags
  - [ ] Verify job starts (not rejected by yhcontrol)
  - [ ] Verify ZS_SEED reaches compute node
  - [ ] Verify job respects time limit and mem limit

- [ ] **Status polling** with yhacct
  - [ ] Verify status() parses ExitCode correctly
  - [ ] Verify COMPLETED + ExitCode!=0 → failed (not billed as success)
  - [ ] Verify elapsed time accurate

- [ ] **Code shipping and execution**
  - [ ] out/code/tianhe/ fully populated (analysis.py, plots/**, SHA256SUMS)
  - [ ] REVISION.json correct (platformRevision, fileListSha256)
  - [ ] run_task.sh executes and produces out/figures/**
  - [ ] No local demo script re-run (analysis.py in out/ is unchanged)

- [ ] **Figure delivery**
  - [ ] Figures render correctly (volcano, heatmap, box, etc.)
  - [ ] REPORT.md lists figures from out/figures/ (recursive)
  - [ ] PROVENANCE.json.producedBy = "tianhe-runtime"
  - [ ] out/SHA256SUMS persisted and matches remote

- [ ] **Real job end-to-end**
  - [ ] Submit plot-pro-v1 job with DEG input (bulk RNA-seq)
  - [ ] Verify it routes to Tianhe (not local)
  - [ ] Let it complete and check results

## Known limitations / Future work

1. **Normalization option** not yet wired (P1-6) — plot templates still hard-code CPM
2. **P-axis label** in volcano plots awaits R script fix (P1-6)
3. **zs_viz env file** still uses defaults; no explicit lock of R/Python versions (P1-6)
4. **Local fallback** for plot-agent-v1 (non-plot-pro) still exists; not yet audited (P1-1)
5. **Dead code** from earlier plot merges not yet removed (P2)

## Validation environment

- **Local**: Windows PowerShell, tsc, node test runner (baseline only)
- **Tianhe**: yhbatch/yhqueue/yhacct, conda/R/Python, real container runtime
  - Contact: Tianhe operations or HPC-agent platform team
  - Test queue: ft_test (fastest turnaround for validation)
  - Reference root: /vol8/home/hnyy_lc/zhisheng-test/ref

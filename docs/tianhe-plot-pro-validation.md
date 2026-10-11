# plot-pro-v1 on Tianhe: validation record

Validated 2026-10-11 by submitting real `yhbatch` jobs to the `ft_test` queue
from login node `ln2` (SSH alias `csns-th`, user `hnyy_lc`). This replaces the
earlier set of root-level deployment documents, which described an unverified
setup (see "Corrections" below).

## What the cluster actually looks like

| Item | Reality |
| --- | --- |
| Login node | `ln2`, aarch64. System Python 3.8, no R, no conda on `PATH`, no `pip` |
| Internet | None, on login or compute nodes. Nothing can be downloaded or `pip`/`mamba` installed there |
| Environments | micromamba at `~/biomni-e1/bin/micromamba`, envs under `~/biomni-e1/mamba-root/envs/` |
| Figure engine | `zs_viz`: R 4.5.3, Python 3.11, ggplot2, ComplexHeatmap, EnhancedVolcano, survminer |
| edgeR / limma | In `r_bio` (R 4.5.3, same as `zs_viz`), **not** in `zs_viz` |
| Scratch | `/scratch` does not exist. Use a directory under `/vol8/home/hnyy_lc/` |
| Pipeline install | `/vol8/home/hnyy_lc/biogenius-agent/pipelines/tianhe/` |

`pipelines/tianhe/plots/env-zs_viz.yml` is a record of the engine's packages.
It cannot be applied on the cluster, because there is no network.

## Deploying

`scripts/sync-tianhe-pipelines.sh` assumes an EasyConnect SOCKS proxy. From a
machine with a working `ssh csns-th`, copy the same files with `scp`:

- `analysis.py reference.py run_task.sh env.sh` to `.../pipelines/tianhe/`
- `plots/render.py` to `.../pipelines/tianhe/plots/`
- `plots/r/*.R` and `plots/py/*.py` to the matching subfolders

Files must be LF. `.gitattributes` enforces this; `yhbatch` rejects CRLF scripts.
Back up the existing `pipelines/tianhe` first (this run used `tianhe.bak.20261011`).

## Defects found by running it, and fixed

| Symptom on the cluster | Cause | Fix |
| --- | --- | --- |
| `Batch script contains DOS line breaks` | Windows checkout gave CRLF | `.gitattributes` forces LF |
| `env.sh: No such file or directory` | yhbatch runs a copy in `/tmp/slurmd/job<ID>/` | `run_task.sh` resolves the install dir explicitly |
| `Cannot activate, prefix does not exist` | `MAMBA_ROOT_PREFIX` one level too high | `env.sh` roots at `<root>/mamba-root` |
| `target_platform: unbound variable` | conda hooks vs `set -u` | `set +u` around activation |
| `kind=volcano needs ['deg.tsv', ...]` | `plot_pro` passed task root, inputs are in `in/` | pass `<task>/in` |
| `--norm cpm/voom` unreachable | `plot_pro` never forwarded it | read `norm` from `task.json` / `ZS_PLOT_NORM` |
| voom would fail to load edgeR | edgeR is in `r_bio` | `heatmap.R` appends `r_bio`'s library (`ZS_EXTRA_RLIB` overrides) |
| PCA output differed run to run | font picked per node (Liberation vs DejaVu) | default fixed to DejaVu Sans (`ZS_FONT_FAMILY` overrides) |

## Results

Synthetic bulk RNA-seq (1200 genes, 6 vs 6 samples, seeded). Real data was not
used: the cluster has no internet and no GEO matrix was staged.

| Case | Job state | Notes |
| --- | --- | --- |
| volcano | COMPLETED 0:0, 36 s | QA pass; figure inspected by eye |
| heatmap `--norm log2` / `cpm` / `voom` | COMPLETED 0:0 | provenance records each method; top genes and z-scores differ between methods; voom ran edgeR from `r_bio` |
| pca, box | COMPLETED 0:0 | QA pass |
| survival (job 6086088) | COMPLETED 0:0 | QA pass; MANIFEST 9/9 hashes OK; log-rank p = 0.0144 (n = 80); figure inspected by eye |
| bar (job 6086089) | COMPLETED 0:0 | QA pass; MANIFEST 9/9 hashes OK; values pass through `abs()` and the report says `value_transform: absolute value` |
| invalid `--norm`, unsupported kind, missing input | FAILED 1:0 | clear message; no `REPORT.md`, no `MANIFEST.tsv` |
| infercnv, hic, scatac-multiome (other pipelines) | COMPLETED 0:0 | still work through the changed `run_task.sh`/`env.sh` |

Integrity: every file in `MANIFEST.tsv` re-hashes to its recorded SHA-256. A
stage-out replica (`sha256sum` on the cluster, `scp -r`, re-hash locally) matched
13 of 13 files.

Reproducibility, same inputs and seed, including two runs pinned to different
nodes (`cn6161`, `cn6175`): result tables, PNGs, provenance and R-generated SVGs
are byte-identical. PDFs, and matplotlib SVGs (PCA), differ in embedded
timestamps and element ids only.

## Platform adapter, driven for real

The real `TianheYhAdapter` (no stubs, over SSH to the login node) was run in
sequence: `writeGenomeBundle` + `figureTaskParams` (voom, top 25) → `stageIn` →
`submit` → `status` → `stageOut` → `writeAnalysisBundle` + `publishAnalysisCode`.
Job 6086080 COMPLETED 0:0 in 22 s.

- `stageIn` uploaded and SHA-checked every input; `submit` returned a numeric
  cluster id; `status` mapped the finished job to `completed`.
- `stageOut` verified 13 of 13 files, wrote `out/SHA256SUMS`, archived `out/`
  under `job-logs/`, and reclaimed the scratch tree.
- `--norm voom --top-n 25` reached the render command; the result has 25 genes.
- `code/tianhe/` shipped 14 files; all 14 re-hash to its `SHA256SUMS`.
- `REPRODUCE.md` names `code/tianhe/`, carries the code digest and says the
  results were computed on Tianhe.

Defect found this way, and fixed: `publishAnalysisCode` appends sections to
`REPORT.md` after `stageOut` has written `SHA256SUMS`, so the delivered checksum
list no longer matched `REPORT.md` and `sha256sum -c SHA256SUMS` failed on every
Tianhe delivery. Rows for files the publish step changes are now refreshed;
every other row keeps the cluster's digest, so a file damaged after the verified
download still fails. Covered by a test that fails without the fix.

Caveat for operators: the default scratch root `/scratch/zhisheng` does not
exist on this account. Set `TIANHE_SCRATCH_ROOT` to a writable path (this run
used `/vol8/home/hnyy_lc/zhisheng-test/adapter-scratch`).

## The platform's own `jobs.ts` flow, run for real

`createDraftPlan` → `confirmAndSubmit` → `syncJob` (polling) → stage-out →
finalize → billing, with `HPC_ADAPTER=tianhe-yh`, the real `TianheYhAdapter`
over SSH and a fresh SQLite database (no stubs). Jobs `yh-6086118` and
`yh-6086119` (plot-pro-v1, volcano) both reached `completed`; the bill settled
(97 fen frozen, 81 fen charged); `out/` had 44 files; `SHA256SUMS` 13/13 rows
re-hash; `PROVENANCE.json` was written by the platform and its
`outputChecksums.sha256` equals the digest of the delivered `SHA256SUMS`.

Defect found this way, and fixed: `PROVENANCE.json` had `scheduler: null` on
every Tianhe delivery. `confirmAndSubmit` stored the yhbatch command digest in
`out/.command-digest`, and `stageOut` deletes `out/` before downloading the
cluster copy, so the digest was gone when provenance was written. It now lives
at `<workDir>/.command-digest` (`commandDigestPath`). The mock adapter never
runs stage-out, which is why no existing test saw it. A new test in
`tests/tianhe.test.ts` runs the real `stageOut` and fails if the path goes back
under `out/` (mutation-checked). After the fix, run `yh-6086119` records
`scheduler.submitCommandSha256`.

## `npm test` on Tianhe

Node is not installed on the cluster and there is no internet. A Node v24
linux-arm64 toolchain, the matching `node_modules` (`npm ci --os=linux
--cpu=arm64 --libc=glibc --ignore-scripts`) and the Prisma arm64 schema engine
were built off-cluster, uploaded with SHA-256 checks, and the suite runs on a
compute node through `yhbatch` (`nodetest/run_suite.sh`). Prisma needs
`PRISMA_SCHEMA_ENGINE_BINARY`, `PRISMA_QUERY_ENGINE_LIBRARY` and
`PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1`. The source must be exported with
`core.autocrlf=false` (a Windows `git archive` exported CRLF and broke the
SQLite and HeroUI tests). The run puts `zs_viz/bin` (Python 3.11 + matplotlib)
and `biomni_e1/bin` (`sqlite3`) on `PATH`; the compute node's own `python3` is
3.7 and has neither.

| Run | Tests | Pass | Fail |
| --- | --- | --- | --- |
| first (job 6086090) | 841 | 812 | 28 |
| second (job 6086094) | 843 | 830 | 12 |
| third (job 6086111) | 843 | 837 | 5 |
| final (job 6086122, all fixes, `exit=0`) | 844 | 842 | 0 (2 skipped) |

The two skips are the tests' own rule for `biogenius-v1`, which needs the
BioGenius gateway on :43128; it is not running on the cluster.

Real defects this found, all fixed:

- `bwa mem -R` was built with literal TAB bytes, which real bwa rejects. It is
  now `@RG\tID:...` (escaped); the test's mock bwa now refuses literal TABs.
- `code.propose` path validation on POSIX accepted `C:/abs/evil.ts`, backslash
  and UNC paths.
- A strong lexical pipeline match dropped the intent parameters (`mode=deconv`
  and similar); they are now merged when the pipeline is the same.
- The liquid-handler syntax check used `ast.unparse` (Python 3.9+), so on
  Python 3.7 hardware calls such as `lh.aspirate` were silently not detected.
- `/api/auth/login` with `BIOGENIUS_CONTROL_PROXY=1` forwarded an empty body to
  biogeniusd (`body: undefined` made `callControl` skip reading the request).
- Demo runs added three generic `biomni-*` files next to a real runner's own
  demo input, so the strict runners refused with "does not accept
  biomni-genes.txt" (16 pipelines). They are now added only when no runner
  staged its own demo.
- Plus the SHA256SUMS/REPORT.md defect above.

Test-side fixes (stale or environment-bound, not product bugs): the literature
tools resolved a real DNS name before the injected `fetchImpl` (a resolver is
now injectable through `BiomniContext.resolveHost`; every returned address still
goes through the private-IP check, and a new test covers a hostname that
resolves to `10.0.0.5`); gzipped demo FASTQ fixtures; the plot-pro local-adapter
refusal; the HeroUI login test expected `Typography.Heading`; the WGS/WES tests
now skip micromamba activation and pin `SAMTOOLS` to the mock so the real
samtools on Tianhe does not shadow it; the control-proxy test now issues a real
SMS code and owns its SQLite file; the flow test lists four honest fail-closed
refusals (`sandbox-96`, `literature-search-v1`, `database-query-v1`,
`bioimaging-seg-v1`) that need an interactive queue, outbound network or GPU
weights, and matches each message so a placeholder success still fails.

## Not verified

- Real (non-synthetic) data. The cluster has no internet and no GEO matrix was
  staged; every run above used synthetic or bundled demo inputs.
- Cluster behaviour under load, and the `yhbatch` flags other than `-N -n -p -t
  --mem --export=ALL --job-name`, which were the ones used.
- Label overlap in the volcano plot when many genes hit the p-value cap.
- The paths that need infrastructure the cluster does not have: outbound
  network (PubMed/NCBI, database queries), nnU-Net GPU weights, the 96-core
  interactive queue, and the BioGenius gateway on :43128 (that one test is
  skipped by its own rule).
- GATK is not installed on the cluster, so the WGS/WES calling tests use mock
  tools. They prove the command lines and read-group quoting, not a real call.
- The Windows host still fails some tests (they need bash or the DB set-up the
  cluster run provides). Per the project decision only the Tianhe result counts.

## Corrections to earlier documents

The earlier documents said or implied: `ssh tianhe`, `mamba env create -f
env-zs_viz.yml`, `~/miniconda3`, R 4.3, a `/scratch` working directory, a local
`http://local:3000` gateway, and that cluster validation was complete. None of
that matched the cluster, and no cluster job had been run when it was written.

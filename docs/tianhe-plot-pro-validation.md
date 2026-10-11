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

## Not verified

- `PROVENANCE.json`. `writeDeliveryProvenance` in `jobs.ts` reads the Prisma job
  and plan rows, so it needs the product database and was not run. The inputs it
  hashes (`SHA256SUMS`, `code/tianhe/REVISION.json`) are now consistent.
- The full `jobs.ts` flow (confirm, billing, polling loop, retries on gateway
  drops). The driver called the adapter methods directly and retried one dropped
  `status` call by hand.
- Real (non-synthetic) data, and the `survival` and `bar` kinds.
- Cluster behaviour under load, and the `yhbatch` flags other than `-N -n -p -t
  --mem --export=ALL --job-name`, which were the ones used.
- Label overlap in the volcano plot when many genes hit the p-value cap.
- `npm test` has 46 failing tests on this Windows host, identical on the commit
  before these fixes (47, one being a test file that could not load and has been
  replaced). They are bash-dependent (`exit 127`) or need R/fixtures that are
  absent here. They were not diagnosed individually.

## Corrections to earlier documents

The earlier documents said or implied: `ssh tianhe`, `mamba env create -f
env-zs_viz.yml`, `~/miniconda3`, R 4.3, a `/scratch` working directory, a local
`http://local:3000` gateway, and that cluster validation was complete. None of
that matched the cluster, and no cluster job had been run when it was written.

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

## Not verified

- The platform's TypeScript adapter end to end. `SHA256SUMS`, `PROVENANCE.json`,
  `REPRODUCE.md` and `code/tianhe/` are written by the app (`tianhe.ts` stage-out,
  `jobs.ts`, `analysis-script.ts`), not by the cluster job. Running them needs a
  live gateway config and the product database, so they were not run here.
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

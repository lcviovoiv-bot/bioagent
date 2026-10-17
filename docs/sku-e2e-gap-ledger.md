# BioAgent SKU end-to-end gap ledger

Product brand is BioAgent. Catalog ids still use the `biogenius-v1` slug. This ledger is the inventory for the online-SKU smoke gap. It does not delist or ban any SKU.

## How a SKU was counted

**Online.** `productionComputeWired` is true for every catalog row except the two GPU-weight SKUs (`protein-design-v1`, `sc-foundation-v1`). That is the same set the capability matrix marks 已上线 (phase 1): the four first-class hubs plus every server real runner. **66 online.** The two GPU SKUs stay registered and submittable only as a refusal; they are not in the 66.

**Real end-to-end hit.** A committed test stages that SKU's own fixture and drives a production entry, then asserts a domain file:

- Tianhe entry: `pipelines/tianhe/run_task.sh` exits 0 and the artifact matches.
- Local entry: `runLocalPipeline` in `src/lib/hpc/local.ts` (the function `LocalRunnerAdapter` calls after submit) returns and the artifact matches.

`executeRealRunner` unit tests, catalog assertions, and fail-closed rejection tests do not count. `tests/pipeline-flows.test.ts` only checks job status and allows several SKUs to fail, so it does not count as a per-SKU hit. `tests/settle-loop.e2e.test.ts` drives `plot-agent-v1` through mock / tianhe-stub adapters, not the plot engine.

## Counts

| | n |
| --- | ---: |
| Catalog SKUs | 68 |
| Online (enabled, not GPU-weight) | 66 |
| Already had a `run_task.sh` artifact hit | 30 |
| Missing a production-entry hit before Batch A | 36 |
| Batch A covered | 30 |
| Batch B covered | 6 |
| Still missing a production-entry hit | 0 |

The earlier ~42 estimate matches 66 − 24 if only `tests/stage1-tianhe-e2e.test.ts` (23 heavy artifacts) and one extra hub are treated as hits. The definitive list also counts the `run_task.sh` happy paths in `tests/ngs-tianhe-batch-b.test.ts` (4) and `tests/batch-g-tianhe.test.ts` (3). `spatial-deconv-v1`, `wgs-v1`, and `wes-v1` are already inside the stage-1 list.

## Already had a hit (30)

`scrna-seq-v1`, `proteomics-v1`, `trajectory-v1`, `cell-comm-v1`, `flow-cyto-v1`, `multiomics-grn-v1`, `bulk-bridge-v1`, `sc-annotation-v1`, `sc-batch-v1`, `spatial-tx-v1`, `spatial-neighbors-v1`, `spatial-stats-v1`, `spatial-domains-v1`, `spatial-comm-v1`, `perturb-seq-v1`, `spatial-deconv-v1`, `cancer-cnv-v1`, `enhancer-gene-v1`, `chromatin-state-v1`, `longread-v1`, `gwas-v1`, `wgs-v1`, `wes-v1`, `chipseq-v1`, `atac-bulk-v1`, `mirna-seq-v1`, `methylation-v1`, `infercnv-v1`, `hic-v1`, `scatac-multiome-v1`.

## Batch A — covered here (30)

New smoke: `tests/sku-batch-a-e2e.test.ts`.

Tianhe `run_task.sh` (Python runner and demo files already existed; no shell hit yet):

| id | artifact |
| --- | --- |
| enrichment-v1 | `ora.tsv` |
| enzyme-kinetics-v1 | `kinetics.tsv` |
| glycoengineering-v1 | `n_linked.tsv` |
| molbio-clone-v1 | `restriction.tsv` |
| immunology-assay-v1 | `assay.tsv` |

Local adapter path (`runLocalPipeline` + the SKU's bundled demo):

| id | artifact | note |
| --- | --- | --- |
| physiology-v1 | `cosinor.tsv` | |
| tf-motif-v1 | `hits.tsv` | |
| crispr-edit-v1 | `edits.tsv` | |
| st-agent-v1 | `workflow.tsv` | |
| sc-cellagent-v1 | `cellagent.labels.tsv` | offline marker forward only |
| tooluniverse-bus-v1 | `routes_result.tsv` | demo route is `sc-annotation-v1` |
| tcr-bcr-v1 | `diversity.tsv` | |
| metagenome-v1 | `diversity.tsv` | |
| tumor-mut-pack-v1 | `by_gene.tsv` | |
| bacterial-genome-v1 | `growth_fit.tsv` | |
| cell-free-tx-v1 | `yields.tsv` | |
| ngs-analysis-v1 | `route.tsv` | routes the demo peak table to `chipseq-v1` when the process is not the production memory gate |
| tme-immune-v1 | `immune_phenotype.tsv` | |
| spatial-agent-v1 | `orchestration.tsv` | |
| heritability-v1 | `h2.tsv` | offline LD scores in the demo |
| protocols-lookup-v1 | `protocols.tsv` | offline index |
| fba-metabolic-v1 | `objective.tsv` | in-process simplex, demo SBML |
| synbio-circuit-v1 | `sequence_stats.tsv` | |
| bioengineering-v1 | `edits.tsv` | reuses the crispr-edit demo |
| lab-liquid-handler-v1 | `syntax.tsv` | syntax check, does not exec |
| pathology-image-v1 | `mask_stats.tsv` | numeric mask demo |
| bioimaging-seg-v1 | `mask_stats.tsv` | `method=threshold` on `image.tsv` |
| plot-agent-v1 | `volcano.svg` | local SVG engine, demo DEG |
| bulk-rnaseq-v1 | `deg.tsv` | demo counts + metadata |
| bulk-rnaseq-fastq-v1 | `counts.txt` | local lite tally of the bundled FASTQ. The Tianhe STAR path is not this hit |

`bioimaging-seg-v1` needed no new fixture. The smoke passes `method=threshold`, which is the only mode the in-process runner accepts.

## Batch B — covered here (6)

New smoke: `tests/sku-batch-b-e2e.test.ts`. These stay online. Nothing was delisted.

Recorded HTTP bodies live in `tests/fixtures/sku-batch-b/http/`. They were captured from the public hosts on 2026-10-17. PubMed esearch/efetch are the full responses. UniProt, PDB, AlphaFold, GEO, ClinVar, and openFDA bodies are reduced to the fields the runners parse (the raw UniProt document is ~875 KB and the warfarin label is ~130 KB). The test turns `BIOGENIUS_EXTERNAL_DBS=1` on, replays those bodies through `fetch`, and drives `runLocalPipeline`. A miss against the fixture map fails the test. Vina, DiffDock, and local ADMET models stay refused.

| id | entry | artifact |
| --- | --- | --- |
| literature-search-v1 | `runLocalPipeline` | `papers.tsv` (PMID 42883129, PEPD) |
| database-query-v1 | `runLocalPipeline` | `hits.tsv` for UniProt P04637, GEO 200316129, and ClinVar 4982772. The catalog demo query is only the UniProt row; the smoke overlays `tests/fixtures/sku-batch-b/database-query.tsv` so all three allowlisted hosts are hit. |
| structure-query-v1 | `runLocalPipeline` | `structures.tsv` (PDB 4HHB and AlphaFold P04637, pLDDT 75.06) |
| pharmacology-admet-v1 | `runLocalPipeline` | `safety.tsv` (openFDA event FATIGUE count 38666, warfarin label interactions) |
| plot-pro-v1 | `pipelines/tianhe/run_task.sh` | `kind=pca`: `figures/pca.result.tsv`, `figures/pca.svg`, `figures/qa.json` with `pass: true`. `panel`, `volcano`, `heatmap`, `box`, `survival`: same entry exits non-zero with `拒绝执行` when the R packages are absent |
| biogenius-v1 | `integrations/biogenius/gateway.py` via the TypeScript client | demo confirm, then `out/results/enrichment_results.tsv` |

`plot-pro-v1` happy-path hit is `kind=pca` only. `render.py` will not draw anything, including PCA, unless `ZS_VIZ_PREFIX` contains both `bin/Rscript` and `bin/python`. CI does not have the Tianhe figure-engine R packages. The smoke builds a prefix whose Python is the system interpreter with numpy, matplotlib, and pypdf, and whose Rscript only prints `CI probe, not a figure engine`. The PCA template and `figure_qa.py` are the real files.

`panel`, `volcano`, `heatmap`, `box`, and `survival` use the same `run_task.sh` entry. Those templates are R (`plots/r/volcano.R`, `heatmap.R`, `box.R`, `km.R`). Before drawing, `render.py` requires Rscript to print `ZS_R_STATUS ok` for that kind's packages. The CI probe does not, so each kind exits non-zero, the log contains `拒绝执行`, and the job writes no `REPORT.md`, no `outputs.json`, and no SVG. A stub that prints `ZS_R_STATUS ok` and then exits 0 without the figure files is also `拒绝执行` (`tests/plot-pro-r-gate.test.ts`). Panel does not fall back to a PCA-only figure. These five cases are fail-closed gates, not extra happy-path hits.

When a prefix's Rscript does report `ZS_R_STATUS ok` for ggplot2, ComplexHeatmap, survminer, and the rest of the core list, the same smoke draws the real R templates. That case is skipped on hosts where the probe does not pass. Skipping it does not mean the packages are installed on Tianhe.

Package list (not an install record): `deploy/tianhe/plot-pro-r-packages.txt`. Probe or off-cluster create: `deploy/tianhe/install-plot-pro-r.sh`. Core packages the templates load: ggplot2, jsonlite, systemfonts, svglite, ragg, ggrepel, scales, ComplexHeatmap, circlize, ggbeeswarm, survival, survminer, plus a cairo device. `heatmap --norm voom` also needs edgeR and limma, searched in the prefix and then `ZS_EXTRA_RLIB` / `r_bio`. DESeq2, clusterProfiler, Seurat, and EnhancedVolcano are not loaded by these templates. The ln2 module R 4.2.2 is a different interpreter and is not selected by `ZS_VIZ_PREFIX`.

`biogenius-v1` does not read a production token or an LLM key. The test starts the gateway on a free loopback port with `BIOGENIUS_GATEWAY_TOKEN=ci-batch-b-gateway-token`, sends the demo chain (`biogenius-demo-local`), and asserts confirm, then execute/debug/check through to `status=completed`. Class-1 steps do not call the LLM. `tests/biogenius-demo-flow.test.ts` still skips when nothing is already listening.

Also not a hit, and not one of the six, because the local lite path is now covered: the Tianhe STAR / featureCounts execution of `bulk-rnaseq-fastq-v1`. A follow-up can smoke `pipelines/run_rna_seq.local.sh` or the yhbatch FASTQ script where the binaries and the reference index exist.

`protein-design-v1` and `sc-foundation-v1` are outside this ledger's online set. They still refuse without GPU weights. Do not delete them to shrink the gap list.

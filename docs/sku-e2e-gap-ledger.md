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
| Missing a production-entry hit before this PR | 36 |
| Batch A covered in this PR | 30 |
| Batch B still missing a hit | 6 |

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

## Batch B — still no production-entry hit (6)

These stay online. They need an engine, a live service, or a credential this PR does not add.

| id | why it is not Batch A | follow-up |
| --- | --- | --- |
| plot-pro-v1 | `pipelines/tianhe/plots/render.py` requires `ZS_VIZ_PREFIX` with both `Rscript` and that env's Python before it draws anything, including PCA. The local adapter refuses kinds outside the Node SVG set and will not substitute a figure. | Install or vendor the `zs_viz` env in CI, then add a `run_task.sh` hit for one real kind (`pca` or `panel`). |
| literature-search-v1 | Happy path is live PubMed esearch/efetch (`BIOGENIUS_EXTERNAL_DBS=1`). The existing test stubs `fetch`. | Gated live smoke, or a recorded HTTP fixture the runner can replay without pretending the network succeeded. |
| database-query-v1 | UniProt / GEO / ClinVar HTTP. No offline success path. | Same as literature: live or recorded responses for the three allowlisted hosts. |
| structure-query-v1 | PDB and AlphaFold reads. Vina / DiffDock stay refused. | Live or recorded PDB/AlphaFold responses. |
| pharmacology-admet-v1 | openFDA event and label reads. Local ADMET models stay refused. | Live or recorded openFDA responses. |
| biogenius-v1 | Needs the Python gateway, token, and venv. `tests/biogenius-demo-flow.test.ts` skips when the gateway is down. | Run `npm run biogenius:gateway` in CI and assert the demo confirm completes. |

Also not a hit, and not one of the six, because the local lite path is now covered: the Tianhe STAR / featureCounts execution of `bulk-rnaseq-fastq-v1`. A follow-up can smoke `pipelines/run_rna_seq.local.sh` or the yhbatch FASTQ script where the binaries and the reference index exist.

`protein-design-v1` and `sc-foundation-v1` are outside this ledger's online set. They still refuse without GPU weights. Do not delete them to shrink the gap list.

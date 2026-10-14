# SKU input data and per-SKU parallel strategy (Tianhe)

Source for CPU numbers: the real catalog (`PIPELINES`, 68 SKUs) passed through
`effectiveThreads` for `ft_test`. Source for benchmarks: `docs/tianhe-plot-pro-validation.md`.

## Global input rules

- Python runners read **tab-delimited** tables only. TypeScript runners accept tab or comma.
- Size limits are in `src/lib/pipelines/real/budget.ts`; over-limit input is refused, not truncated.
- Method gates: each runner has `ALLOWED_METHODS` and `BLOCKED_METHODS`; a method outside the
  allowed list fails the job closed.
- Gene identifiers must match the reference the curated sets use. The offline gene sets in
  `data/genesets/` are human symbols in upper case. Mouse Entrez IDs gave 0 enrichment terms
  (see the real-data run below); mapped to upper-case symbols they gave the expected result.
- `database-query-v1` is not gated by `BIOGENIUS_EXTERNAL_DBS`; `literature-search-v1` is, and
  fails closed when the gate is off or when there are zero hits.
- `bulk-rnaseq-v1` is local only (no Tianhe script). `bulk-rnaseq-fastq-v1` has a local lite
  fallback that scores a fixed 20-gene list; it is not a real alignment.

## Input by family

| Family | SKUs (examples) | Input |
| --- | --- | --- |
| Bulk / plot | bulk-rnaseq, plot-pro, enrichment, mirna-seq | count or DE tables (gene, log2FC, padj), group design table |
| Variant / genome | wgs, wes, bacterial-genome, cancer-cnv, gwas, heritability | FASTQ pairs + reference FASTA (+ BED for WES), VCF / PLINK-style tables |
| Single cell | scrna-seq, trajectory, cell-comm, sc-annotation, sc-batch | cell x gene matrix (tab), cluster / batch labels |
| Spatial | spatial-tx, spatial-stats, spatial-domains, spatial-deconv | expression matrix + spot coordinates |
| Epigenomics | chipseq, atac-bulk, methylation, hic, chromatin-state | peak BED / narrowPeak, count matrices, contact tables |
| Proteomics / systems | proteomics, multiomics-grn, fba-metabolic | protein intensity table, multi-omics matrices, SBML-like model tables |
| Structure / DB / literature | structure-query, database-query, literature-search | accession or query string; network to NCBI / UniProt / GEO / ClinVar |
| Wet lab | lab-liquid-handler, molbio-clone, crispr-edit, enzyme-kinetics | plate maps, sequence tables, kinetics tables |
| Orchestrator | biogenius, tooluniverse-bus, st-agent, spatial-agent | free-text request; calls the BioGenius gateway |

## Per-SKU parallel strategy (applied)

Rule: one node (`-N 1`), at most 16 threads per task (`MAX_EFFICIENT_THREADS`, measured: `bwa`
efficiency 61% at 16, 29% at 32, slower at 64), scatter inside the allocation so it costs no
extra submit slots (QOS: 20 submitted, 8 running, 8 nodes).

| Catalog default -> effective | Count | SKUs |
| --- | --- | --- |
| 16 -> 16 | 8 | spatial-tx, scatac-multiome, wes, wgs, hic, perturb-seq, gwas, longread |
| 8 -> 8 | 17 | biogenius, scrna-seq, chipseq, atac-bulk, bulk-rnaseq-fastq, methylation, proteomics, multiomics-grn, cancer-cnv, infercnv, chromatin-state, ngs-analysis, spatial-deconv, sc-foundation, st-agent, spatial-agent, tme-immune |
| 4 -> 4 | 15 | bulk-rnaseq, mirna-seq, trajectory, cell-comm, structure-query, flow-cyto, protein-design, enhancer-gene, sc-annotation, sc-batch, bulk-bridge, spatial-neighbors, spatial-domains, spatial-comm, sc-cellagent |
| 2 -> 2 | 3 | pharmacology-admet, spatial-stats, tooluniverse-bus |
| 1 -> 1 | 25 | plot-agent, enrichment, plot-pro, tcr-bcr, metagenome, tumor-mut-pack, literature-search, enzyme-kinetics, bioimaging-seg, bioengineering, glycoengineering, molbio-clone, crispr-edit, tf-motif, immunology-assay, bacterial-genome, pathology-image, physiology, synbio-circuit, fba-metabolic, database-query, lab-liquid-handler, protocols-lookup, heritability, cell-free-tx |

No catalog default is above 16, so the cap does not change any default; it limits user overrides
(`input.cpus`) in `jobs.ts` and again in `buildYhbatchSpec`.

What actually scatters: only germline **HaplotypeCaller** in `wgs` and `wes` (without a capture
BED). Inside one node, `K = min(cpus / 4, 8, contigs)` while predicted efficiency is at least 60%.
Across nodes, `_node_fanout` in `analysis.py` adds helper single-node jobs, started by the leader
job, while efficiency stays at or above 75% (default 180 s = 30 s measured start-up + 150 s
busy-queue buffer per extra node; `ZS_HC_NODE_QUEUE_SEC` / `ZS_HC_NODE_COST_SEC` override),
capped at 8 nodes and by the free submit slots. Every other SKU uses its threads inside one process.

The platform decides the node count before submit. `createDraftPlan` (`jobs.ts`) calls
`planHaplotypeCalling` (`parallelism.ts`) for `wgs-v1` and `wes-v1`; it calls `planScatter` for the
in-node shard count and applies the same 75% / 180 s rule across nodes. The inputs are the assembly
size (`genomeBases` in `reference.ts`), the contig count, and the platform-wide count of active jobs
(one cluster account is shared by every user, so the 20-job submit limit is shared too). The result is
stored in the plan as `params.scatter` (`nodes`, `shardsPerNode`, `singleNodeSec`, `nodeEfficiency`,
`reason`), and `buildYhbatchSpec` forwards `nodes` as `ZS_HC_NODES`, so the plan, the bill and the node
request describe the same job. `analysis.py` keeps its own check as a safety net: it still clamps the
count to the contigs it actually finds and to the submit slots free at run time.

| Genome | Nodes chosen | Why |
| --- | --- | --- |
| human GRCh38 (3.1 Gb, 24 contigs) | 8 | efficiency stays above 75% up to the 8-node ceiling |
| 400 Mb | 5 | a sixth node would drop below 75% |
| 100 Mb | 2 | |
| 50 Mb, E. coli | 1 | 180 s per extra node is not repaid |
| any genome with 16+ jobs already active | 3 or fewer | free submit slots |
| WES with a capture BED | 1 | calling is not scattered |

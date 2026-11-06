# PSEN1 profile source-file links

Captured 2026-11-06 from the Target Atlas iframe in session `sess_c33878a2075a`, on the PSEN1 profile (`app.setViewState` route `/targets/PSEN1.html?ind=ad`).

These seven controls are plain external links (`type` `external_link_click (no postMessage)`). `request` and `response` are null. The click produced no `phylo-*` postMessage, no new tab, and no Chrome download; the browser fetched the href directly. The files are third-party public datasets and are not stored in this repo.

URLs are the `button.href` value on each entry in `app-query-capture-downloads.json`. Sizes for the six `.tsv.gz` files are that entry's `file.bytes`. `Oli_tangles.csv` is 2655424 bytes; the capture's `file.bytes` is null because that fetch ended with `file.err` `terminated`.

| File | Bytes | Source URL |
|---|---:|---|
| `aggregated_fullset.Oli_Oli.tsv.gz` | 2931850 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Oli_Oli.tsv.gz |
| `aggregated_fullset.Inh_Inh.tsv.gz` | 6315072 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Inh_Inh.tsv.gz |
| `aggregated_fullset.Mic_Immune_Mic.tsv.gz` | 2547965 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Mic_Immune_Mic.tsv.gz |
| `aggregated_fullset.Exc_Exc.tsv.gz` | 8054989 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Exc_Exc.tsv.gz |
| `aggregated_fullset.Ast_Ast.tsv.gz` | 3691061 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Ast_Ast.tsv.gz |
| `aggregated_fullset.Opc_Opc.tsv.gz` | 4782275 | https://personal.broadinstitute.org/cboix/multiregion/DEGs/AD_DEGs/aggregated_fullset.Opc_Opc.tsv.gz |
| `Oli_tangles.csv` | 2655424 | https://raw.githubusercontent.com/mathyslab7/ROSMAP_snRNAseq_PFC/main/Results/Differential_gene_expression_analysis/tangles/Oli_tangles.csv |

Link text on the six Broad files is "Mathys/Boix/Akay 2024 source file". Link text on `Oli_tangles.csv` is "Mathys lab ROSMAP 2023 source file". Both sit in section `ad-published-atlas-body`.

# Phase 1 deploy note

Phase 1 analysis SKUs run inside the Next.js process. They do not shell out to R or Python. A production host that already runs this app does not need new apt packages for these SKUs.

The four runners that already worked are unchanged:

- `plot-agent-v1` (server SVG)
- `bulk-rnaseq-v1` (server counts differential expression)
- `bulk-rnaseq-fastq-v1` (Tianhe `HPC_ADAPTER=tianhe-yh`, `yhbatch`)
- `biogenius-v1` (Python gateway)

`BIOGENIUS_ALLOW_STUB_PRODUCTION` must stay unset or `0`. SKUs without a real runner fail closed with a coming-soon error and do not write placeholder tables.

## Reference data already in the repo

These files ship with the app. No download is required for demo jobs or for customer tables that use the bundled gene symbols.

- `data/reference/gene-sets/human_curated.gmt` — curated GO-style sets (CC BY 4.0 summaries) plus pathway-style sets. This is not a KEGG or Reactome dump.
- `data/reference/ligand-receptor/pairs.tsv` — small ligand-receptor list used by `cell-comm-v1`.
- `data/demo/skus/<pipeline-id>/` — demo inputs for “使用演示数据”.

Regenerate both after editing the TypeScript sources:

```bash
npx tsx scripts/generate-phase1-demos.ts
```

Optional replacement of the gene-set library (operator-supplied GMT, tab-separated `id`, `description`, genes…):

```bash
install -d /var/lib/biogenius/ref
# Point this at a GMT you are licensed to store. Do not copy KEGG.
export BIOGENIUS_GENE_SET_GMT=/var/lib/biogenius/ref/human.gmt
export BIOGENIUS_LR_PAIRS=/var/lib/biogenius/ref/pairs.tsv
```

Restart the Next process after setting those variables.

## Tianhe status poller

SSH jobs (`adapter=tianhe-yh`) used to call `yhqueue` only when someone opened the job page. The server now polls them in the background.

In production, when `HPC_ADAPTER=tianhe-yh`, `src/instrumentation.ts` starts a poller every 60 seconds (override with `BIOGENIUS_HPC_POLL_MS`, minimum 15000). Set `BIOGENIUS_HPC_POLLER=0` to disable it, or `BIOGENIUS_HPC_POLLER=1` to force it outside production.

A cron is optional and uses the same `syncJob` path. A lock file in the temp directory keeps the cron and the in-process poller from overlapping:

```bash
# /etc/cron.d/biogenius-tianhe
* * * * * biogenius cd /opt/biogenius && /usr/bin/npx tsx scripts/poll-tianhe-jobs.ts >> /var/log/biogenius-tianhe-poll.log 2>&1
```

Each poll checks up to 20 open `tianhe-yh` jobs, oldest update first. Completion still settles through the existing freeze/settle path: pipeline price is added only when required outputs exist; a failed run does not bill the pipeline price.

## What is not installed by this change

Do not install these for Phase 1. They are the likely packages for later phases, once an inventory says the host should grow that SKU:

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends r-base python3 python3-pip
sudo Rscript -e 'install.packages(c("survival","WGCNA"), repos="https://cloud.r-project.org")'
python3 -m pip install --upgrade scanpy anndata
```

Phase 1 runners declare `kind: "node"` and do not look for those binaries. A future runner that declares `r-package` or `python-module` will fail with the missing package name instead of writing a stub table.

# nf-core/rnaseq Pipeline Guide

## Quick Start

### Input Format

**Samplesheet CSV** with the following columns:

| Column | Required | Description |
|--------|----------|-------------|
| `sample` | Yes | Sample name (alphanumeric, underscores) |
| `fastq_1` | Yes | Path to read 1 FASTQ file (.fastq.gz) |
| `fastq_2` | No | Path to read 2 FASTQ file (omit for single-end) |
| `strandedness` | Yes | Library strandedness: `auto`, `forward`, `reverse`, or `unstranded` |

**Example samplesheet (`samplesheet.csv`):**

Use `/mnt/` paths in data columns — the HPC API rewrites them to staged S3 paths automatically.

```
sample,fastq_1,fastq_2,strandedness
WT_REP1,/mnt/user-uploads/WT_REP1_R1.fastq.gz,/mnt/user-uploads/WT_REP1_R2.fastq.gz,auto
WT_REP2,/mnt/user-uploads/WT_REP2_R1.fastq.gz,/mnt/user-uploads/WT_REP2_R2.fastq.gz,auto
KO_REP1,/mnt/user-uploads/KO_REP1_R1.fastq.gz,/mnt/user-uploads/KO_REP1_R2.fastq.gz,auto
```

**Important**: Use `auto` for strandedness if unknown — the pipeline will auto-detect using Salmon. Most modern Illumina RNA-seq libraries are `reverse` (dUTP method), but `auto` is safest.

### Code Template

```python
from biomni.tool import hpc_run_pipeline

# 1. Write samplesheet to /mnt/results/ (auto-persists to S3)
# Use /mnt/ paths in fastq_1/fastq_2 — HPC API rewrites them to S3 paths
samplesheet_path = "/mnt/results/rnaseq_samplesheet.csv"
with open(samplesheet_path, "w") as f:
    f.write("sample,fastq_1,fastq_2,strandedness\n")
    f.write("WT_REP1,/mnt/user-uploads/WT_REP1_R1.fastq.gz,/mnt/user-uploads/WT_REP1_R2.fastq.gz,auto\n")
    f.write("WT_REP2,/mnt/user-uploads/WT_REP2_R1.fastq.gz,/mnt/user-uploads/WT_REP2_R2.fastq.gz,auto\n")
    f.write("KO_REP1,/mnt/user-uploads/KO_REP1_R1.fastq.gz,/mnt/user-uploads/KO_REP1_R2.fastq.gz,auto\n")

# 2. Submit pipeline — all files via /mnt/ paths
result = hpc_run_pipeline(
    pipeline_url="nf-core/rnaseq",
    revision="3.27.0",
    params={
        "input": "rnaseq_samplesheet.csv",
        "outdir": "results",
        "genome": "GRCh38",
        "aligner": "star_salmon",
    },
    input_files={
        # Samplesheet
        "rnaseq_samplesheet.csv": "/mnt/results/rnaseq_samplesheet.csv",
        # FASTQs — keys match the filenames, values are the /mnt/ paths
        "WT_REP1_R1.fastq.gz": "/mnt/user-uploads/WT_REP1_R1.fastq.gz",
        "WT_REP1_R2.fastq.gz": "/mnt/user-uploads/WT_REP1_R2.fastq.gz",
        "WT_REP2_R1.fastq.gz": "/mnt/user-uploads/WT_REP2_R1.fastq.gz",
        "WT_REP2_R2.fastq.gz": "/mnt/user-uploads/WT_REP2_R2.fastq.gz",
        "KO_REP1_R1.fastq.gz": "/mnt/user-uploads/KO_REP1_R1.fastq.gz",
        "KO_REP1_R2.fastq.gz": "/mnt/user-uploads/KO_REP1_R2.fastq.gz",
    },
    resources={"cpus": 8, "memory_gb": 64, "time_hours": 6},
)
print(f"Pipeline submitted: {result['run_id']}")
```

### Key Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `input` | string | *required* | Path to samplesheet CSV |
| `outdir` | string | *required* | Output directory (always use `"results"`) |
| `genome` | string | *required* | Bundled iGenomes reference (e.g., `GRCh38`, `GRCm38`) |
| `aligner` | string | `star_salmon` | Aligner: `star_salmon` (recommended), `star_rsem`, or `hisat2` |
| `extra_salmon_quant_args` | string | | Extra args for Salmon quantification |
| `skip_trimming` | boolean | `false` | Skip adapter trimming (if already done) |
| `skip_dupradar` | boolean | `false` | Skip dupRadar (saves time on large datasets) |

**Using custom reference instead of iGenomes genome:**

If the organism is not in iGenomes, provide FASTA and GTF directly:

```python
params={
    "input": "samplesheet.csv",
    "outdir": "results",
    "fasta": "genome.fa",
    "gtf": "annotation.gtf",
    "aligner": "star_salmon",
}
input_files={
    "samplesheet.csv": "/mnt/results/samplesheet.csv",
    "genome.fa": "/mnt/user-uploads/genome.fa",
    "annotation.gtf": "/mnt/user-uploads/annotation.gtf",
    # ... FASTQ files from /mnt/user-uploads/ or /mnt/results/pipeline-{run_id}/ ...
}
```

### Alternative Configurations

**Memory-limited (use hisat2 instead of STAR):**
```python
params={"input": "samplesheet.csv", "genome": "GRCh38", "aligner": "hisat2", "outdir": "results"}
resources={"cpus": 16, "memory_gb": 32, "time_hours": 8}
```

**Single-end reads:**
```
sample,fastq_1,strandedness
sample1,/mnt/user-uploads/sample1.fastq.gz,auto
```

### Resource Recommendations

| Scenario | CPUs | Memory | Time |
|----------|------|--------|------|
| 1-3 samples | 8 | 64 GB | 6 hours |
| 5-10 samples | 16 | 64 GB | 12 hours |
| 20-50 samples | 32 | 128 GB | 24 hours |
| 100+ samples | 48 | 192 GB | 36 hours |

**Note:** STAR-based aligners require a `memory_gb` cap of at least 64 GB. The
HPC API rejects lower caps before launching Batch because STAR exceeded 32 GB
on production GRCh38 runs. The lower-memory HISAT2 configuration can use 32 GB.

### Common Mistakes

1. **Wrong strandedness** — Using `unstranded` when the library is actually stranded leads to ~50% quantification loss. Use `auto` to let the pipeline detect it.
2. **Missing strandedness column** — The `strandedness` column is mandatory in the samplesheet. Every row must have a value.
3. **Using an unavailable genome identifier** — Human is `GRCh38`; the bundled mouse reference is `GRCm38`. `GRCm39` is not bundled in the pinned pipeline config, so stage matching FASTA and GTF files and use the custom-reference parameters instead.
4. **Not including `outdir` in params** — Always include `"outdir": "results"`.
5. **Samplesheet filenames not matching `input_files` keys** — The FASTQ filenames in the samplesheet must exactly match the keys in `input_files`.
6. **Using `hisat2` without good reason** — `star_salmon` is recommended for most use cases. It produces both genome-aligned BAMs and transcript-level quantification.

### Samplesheet Construction Example

```python
import csv

samples = [
    {"sample": "WT_REP1", "fastq_1": "/mnt/user-uploads/WT_REP1_R1.fastq.gz", "fastq_2": "/mnt/user-uploads/WT_REP1_R2.fastq.gz", "strandedness": "auto"},
    {"sample": "WT_REP2", "fastq_1": "/mnt/user-uploads/WT_REP2_R1.fastq.gz", "fastq_2": "/mnt/user-uploads/WT_REP2_R2.fastq.gz", "strandedness": "auto"},
    {"sample": "KO_REP1", "fastq_1": "/mnt/user-uploads/KO_REP1_R1.fastq.gz", "fastq_2": "/mnt/user-uploads/KO_REP1_R2.fastq.gz", "strandedness": "auto"},
]

# Write to /mnt/results/ (NOT /tmp/) — auto-persists to S3
samplesheet_path = "/mnt/results/rnaseq_samplesheet.csv"
with open(samplesheet_path, "w", newline="") as f:
    writer = csv.DictWriter(f, fieldnames=["sample", "fastq_1", "fastq_2", "strandedness"])
    writer.writeheader()
    writer.writerows(samples)
```

### Key Output Files

- `salmon.merged.gene_counts.tsv` — raw gene counts (for DESeq2 differential expression)
- `salmon.merged.gene_tpm.tsv` — normalized TPM expression values
- `multiqc_report.html` — comprehensive QC report
- BAM files in `star_salmon/` — genome-aligned reads
- `<sample>.bigWig` coverage in `star_salmon/bigwig/`; per-strand bigWigs are written only for stranded libraries

### Sample Naming Tips

Use **meaningful sample names** in the samplesheet for better PCA grouping in downstream analysis:
- Good: `TNBC_tumor_01`, `ER_positive_02`, `WT_control_01`
- Bad: `SRR1313062`, `sample1`, `S1`


## Input File Staging (applies to all pipelines)

Files referenced in the samplesheet must be staged via the `input_files` dict passed to `hpc_run_pipeline()`. The HPC API resolves `/mnt/` paths to staged S3 paths automatically.

| Source | Path format | Example | When to use |
|--------|-------------|---------|-------------|
| **User uploads** | `/mnt/user-uploads/filename` | `/mnt/user-uploads/sample_R1.fastq.gz` | Files the user uploaded to the platform |
| **Session results** | `/mnt/results/filename` | `/mnt/results/samplesheet.csv` | Files you create, or output from a previous pipeline in this session |
| **Prior pipeline output** | `/mnt/results/pipeline-{run_id}/...` | `/mnt/results/pipeline-abc123/outputs/fastq/sample.fastq.gz` | Output from a completed pipeline (auto-staged on completion) |
| **User results** | `/mnt/user-results/filename` | `/mnt/user-results/counts.tsv` | Results from any session in this project |
| **Project shared** | `/mnt/project-shared/filename` | `/mnt/project-shared/reference.fa` | Files shared across the project |

**Universal rules:**
- **ALL files** must use `/mnt/` mount paths — `/tmp/` paths are NOT supported for pipelines
- Write samplesheets and config files to `/mnt/results/` (auto-persists to S3)
- Use **`/mnt/` paths** in samplesheet data columns — the HPC API rewrites them to staged S3 paths automatically
- All data files referenced in the samplesheet must also be listed in `input_files`
- When chaining pipelines, reference prior outputs via `/mnt/results/pipeline-{run_id}/...`

## Selecting a Pipeline's Own Bundled Profiles (`profile`)

`hpc_run_pipeline(..., profile="test")` accepts an optional `profile` parameter that selects `-profile` values from the pipeline's **own** `nextflow.config` — the same as running `nextflow run <pipeline> -profile <name>` yourself.

**Rules:**
- General-purpose, not test-specific. Pipelines bundle profiles for alternate reference sets, sequencing-type variants (WES vs. WGS), and other parameter presets, not just `test`/`test_full`. Check the pipeline's own `nextflow.config` for what's available — don't assume `test` is the only one, or that a profile implies small/test data.
- Never select an execution-engine profile (`docker`, `singularity`, `conda`, etc.)
- Preflight skips required-param checks for anything you didn't pass — the profile may supply it. Anything you did pass is still validated.
- Comma-separate multiple non-engine profiles if the pipeline defines them — check its `nextflow.config` for real names rather than guessing.

### Profile inheritance on resume/resubmit
`hpc_resubmit_pipeline(run_id, ...)` also accepts `profile`. Omitting it **keeps** the original run's profile — it is not dropped by default. Pass `profile=""` to explicitly drop it, or a new value to replace it. Changing `pipeline_url`/`pipeline_files` (switching pipeline source) drops the profile automatically, since the new source may not define the same profile name. `hpc_resume_pipeline(run_id)` always retries with the original run's exact config, profile included, with no override.

### Validation/smoke-test runs
Most nf-core pipelines bundle a `test` profile (small dataset) and sometimes a larger `test_full` or other `test_*` variant. Use `profile="test"` instead of manually assembling test inputs yourself — don't hand-pick a genome key, reference file, or samplesheet independently from the pipeline's own repo.

## Error Recovery: Resume vs Resubmit

When a pipeline fails, check `hpc_get_pipeline_status(run_id)` — the response includes `suggested_action` and `can_resume` fields that tell you what to do.

### Decision tree

| Error type | `can_resume` | Action |
|-----------|-------------|--------|
| Spot reclaim / AWS infra error | `True` | `hpc_resume_pipeline(run_id)` — retries with same config |
| Out of memory (exit 137) | `False` | `hpc_resubmit_pipeline(run_id, resources={"memory_gb": 128})` |
| Wrong params / missing file | `False` | `hpc_resubmit_pipeline(run_id, params={...}, input_files={...})` — stage the correction |
| Process error (exit 1) | `False` | Check logs first: `hpc_get_pipeline_logs(run_id)`, then resubmit with fixes |

### `hpc_resume_pipeline(run_id)` — for infrastructure errors only

Retries with the **exact same** config and params. Only call it when `can_resume` is explicitly `True`. The platform supplies the original Nextflow session UUID plus its S3 cloud task cache and work directory, so completed tasks can be skipped even though the new head container has no local history.

### `hpc_resubmit_pipeline(run_id, ...)` — for param/resource fixes

Creates a **new run** with modified params, resources, inputs, or pipeline source while reusing the original Nextflow session, S3 cloud task cache, and work directory. Nextflow still skips tasks whose hashes and outputs haven't changed, so upstream steps (FASTQC, trimming, etc.) won't re-run if only a downstream process needed a fix.

```python
# Example: OOM on STAR alignment — just bump memory (other resources preserved)
result = hpc_resubmit_pipeline(
    run_id,
    resources={"memory_gb": 128},
)
# Upstream tasks (FASTQC, TRIMGALORE) are skipped via cache
```

For a corrected custom pipeline, pass a complete `pipeline_files` bundle that
includes `main.nf`. For a corrected remote pipeline, pass `pipeline_url` and a
pinned `revision`. Changing a process script invalidates that process and its
affected downstream tasks; unchanged upstream tasks remain eligible for cache hits.

If resubmission fails with `Unsupported revision`, the run started on an older
pinned revision. `hpc_resume_pipeline(run_id)` still reruns that older revision
when `can_resume` is true. To resubmit, pass the guide's current `revision` and
correct any samplesheet columns or params that the current guide documents
differently; most tasks rerun because the release changed their modules.

Resume is only available until the original pipeline staging prefix expires
(currently seven days from the first run). If `resume_available` is false, do
not retry the resume endpoint; submit a fresh corrected run.

## Credit Budgets and Billing Stops (`budget_credits`)

Pipeline compute is charged in credits every five minutes while jobs run.
`hpc_run_pipeline`, `hpc_resume_pipeline` and `hpc_resubmit_pipeline` accept an
optional `budget_credits`. Set it when the user gives a spending limit; omit it
to be limited only by the organization's credits. Resume and resubmit keep the
previous budget unless you pass a new one.

Billing cancels a run, keeping it resumable, in two cases.
`hpc_get_pipeline_status(run_id)` then reports `status: "cancelled"` and a
`stop_reason`:

| `stop_reason` | Meaning | Action |
|---|---|---|
| `budget_reached` | The run spent its `budget_credits` | Ask the user; if they agree, `hpc_resume_pipeline(run_id, budget_credits=<new budget>)` |
| `credits_exhausted` | The user ran out of credits: past their plan's daily limit with no prepaid credits left to draw on | Ask the user to add credits, then `hpc_resume_pipeline(run_id)` |

Finished tasks are reused from the cache; only tasks that were running when the
run stopped rerun.

## Submission Pre-Flight

- Fetch the selected pipeline's full guide and use its pinned `revision`.
- Do not set process containers, `docker`, `conda`, `singularity`, or registry
  settings in `nextflow_config` for nf-core pipelines, and do not pass engine or
  container-source profiles (`docker`, `conda`, `wave`, `arm64`, ...). The
  platform selects every nf-core image and rejects these overrides.
- For custom process images, use a glibc-based Linux image containing `bash` and
  `ps`/`procps`; the Wave-free S3 runtime and enabled Nextflow metrics require them.
- Build the samplesheet under `/mnt/results/` and stage every referenced input.
- Supply every required parameter from the guide. The API validates known schemas
  before reserving Batch capacity, so fix validation errors instead of retrying.
- Submit once. The platform sends a terminal callback; do not create an agent polling loop.

## Understanding Progress

`hpc_get_pipeline_status(run_id)` returns a `progress` dict with task-level counters:

```json
{
  "progress": {
    "total_tasks": 18,
    "completed_tasks": 12,
    "failed_tasks": 0,
    "current_process": "STAR_ALIGN"
  }
}
```

Each pipeline has a known DAG of processes. You can map `current_process` to the pipeline's
workflow to give the user context on what stage is running:

| Pipeline | Typical flow |
|----------|-------------|
| **rnaseq** | CAT_FASTQ → FASTQC → TRIMGALORE → STAR_ALIGN → SALMON_QUANT → MULTIQC |
| **sarek** | FASTP → BWAMEM1 → MARKDUPLICATES → BQSR → HAPLOTYPECALLER → MULTIQC |
| **fetchngs** | SRA_IDS_TO_RUNINFO → SRA_RUNINFO_TO_FTP → SRA_FASTQ_FTP → MULTIQC_MAPPINGS_CONFIG (only with `sample_mapping_fields`) |

Example agent response: "The RNA-seq pipeline has completed 12 of 18 tasks — STAR alignment
is running now. QC steps (FASTQC, trimming) are done. Salmon quantification and MultiQC
are remaining."

## Common Troubleshooting (applies to all pipelines)

### Pipeline fails with "Host EC2 (instance) terminated"
- **Cause**: AWS Spot instance reclamation or infrastructure issue. NOT a code problem.
- **Solution**: Call `hpc_resume_pipeline(run_id)` to resume from cached progress.

### Pipeline fails with "file not found" for staged files
- **Cause**: A file referenced in the samplesheet was not included in `input_files`.
- **Solution**: Every file path in the samplesheet must have a matching entry in the `input_files` dict. Fix and call `hpc_resubmit_pipeline(run_id, params={...}, input_files={...})`.

### Out of memory errors
- **Cause**: Process exceeded the memory allocated in `resources.memory_gb`.
- **Solution**: Call `hpc_resubmit_pipeline(run_id, resources={"memory_gb": 128})`. Completed upstream tasks are reused from cache.

### Pipeline submission fails with validation error
- **Cause**: Samplesheet missing required columns or required params not specified.
- **Solution**: Read the error message — it lists the missing columns or params. Re-call `hpc_search_pipelines()` to re-read the guide.

## Troubleshooting

### Pipeline fails with "strandedness not specified"
- **Solution**: Ensure every row in the samplesheet has a `strandedness` value. Use `auto` if unknown.

### Low alignment rates (<70%)
- **Possible causes**: Wrong genome, contaminated library, adapter issues.
- **Solution**: Check the genome matches the organism. Review the FastQC/MultiQC reports for adapter contamination.

### Gene counts are all zero or very low
- **Possible causes**: Wrong strandedness, mismatched GTF annotation.
- **Solution**: Use `auto` strandedness. Ensure the GTF matches the FASTA genome version.

### Out of memory errors
- **Solution**: STAR alignment is memory-intensive. Use `memory_gb: 64` or higher. Alternatively, switch to the `hisat2` aligner, which can use 32 GB.

### Pipeline fails at Salmon index step
- **Possible causes**: Custom FASTA/GTF incompatibility.
- **Solution**: Ensure transcript IDs in GTF match sequences in FASTA. Use matching versions from the same source (e.g., both from Ensembl release 110).

---

*This guide targets the pinned nf-core/rnaseq v3.27.0 revision.*

# nf-core/sarek Pipeline Guide

## Quick Start

### Input Format

**Samplesheet CSV** — format depends on input data type:

**For FASTQ input:**

| Column | Required | Description |
|--------|----------|-------------|
| `patient` | Yes | Patient/individual ID |
| `sample` | Yes | Sample ID (must be unique per patient) |
| `lane` | No | Lane identifier (for multi-lane samples) |
| `fastq_1` | Yes | Path to read 1 FASTQ file |
| `fastq_2` | Yes | Path to read 2 FASTQ file |

**Example samplesheet for germline variant calling (`samplesheet.csv`):**
```
patient,sample,lane,fastq_1,fastq_2
patient1,normal_sample,lane1,/mnt/user-uploads/normal_R1.fastq.gz,/mnt/user-uploads/normal_R2.fastq.gz
```

**Example samplesheet for somatic variant calling (tumor/normal pair):**
```
patient,sample,lane,fastq_1,fastq_2,status
patient1,normal_sample,lane1,/mnt/user-uploads/normal_R1.fastq.gz,/mnt/user-uploads/normal_R2.fastq.gz,0
patient1,tumor_sample,lane1,/mnt/user-uploads/tumor_R1.fastq.gz,/mnt/user-uploads/tumor_R2.fastq.gz,1
```

**For BAM input (starting from mapped reads):**
```
patient,sample,bam,bai
patient1,normal_sample,/mnt/user-uploads/normal.bam,/mnt/user-uploads/normal.bam.bai
```

**Important**:
- The `patient` column is REQUIRED — missing it causes "Missing required value: patient" error
- For somatic calling, tumor and normal must share the same `patient` value
- Use the `status` column (0=normal, 1=tumor) to distinguish tumor from normal samples
- Use `/mnt/` paths for data columns — the HPC API rewrites them to staged S3 paths automatically

### Code Template — Germline Variant Calling

```python
from biomni.tool import hpc_run_pipeline

# 1. Write samplesheet to /mnt/results/ — use /mnt/ paths in data columns
samplesheet_path = "/mnt/results/sarek_samplesheet.csv"
with open(samplesheet_path, "w") as f:
    f.write("patient,sample,lane,fastq_1,fastq_2\n")
    f.write("patient1,sample1,lane1,/mnt/user-uploads/sample1_R1.fastq.gz,/mnt/user-uploads/sample1_R2.fastq.gz\n")

# 2. Submit pipeline — tools parameter is REQUIRED!
result = hpc_run_pipeline(
    pipeline_url="nf-core/sarek",
    revision="3.10.0",
    params={
        "input": "sarek_samplesheet.csv",
        "genome": "GATK.GRCh38",  # Sarek iGenomes keys carry the bundle prefix
        "outdir": "results",
        "tools": "haplotypecaller",  # REQUIRED! Without this, pipeline only preprocesses
    },
    input_files={
        "sarek_samplesheet.csv": "/mnt/results/sarek_samplesheet.csv",
        "sample1_R1.fastq.gz": "/mnt/user-uploads/sample1_R1.fastq.gz",
        "sample1_R2.fastq.gz": "/mnt/user-uploads/sample1_R2.fastq.gz",
    },
    resources={"cpus": 16, "memory_gb": 64, "time_hours": 24},
)
print(f"Pipeline submitted: {result['run_id']}")
```

### Code Template — Somatic Variant Calling (Tumor/Normal)

```python
# Samplesheet with status column (0=normal, 1=tumor)
samplesheet_path = "/mnt/results/sarek_somatic_samplesheet.csv"
with open(samplesheet_path, "w") as f:
    f.write("patient,sample,lane,fastq_1,fastq_2,status\n")
    f.write("patient1,normal,lane1,/mnt/user-uploads/normal_R1.fastq.gz,/mnt/user-uploads/normal_R2.fastq.gz,0\n")
    f.write("patient1,tumor,lane1,/mnt/user-uploads/tumor_R1.fastq.gz,/mnt/user-uploads/tumor_R2.fastq.gz,1\n")

result = hpc_run_pipeline(
    pipeline_url="nf-core/sarek",
    revision="3.10.0",
    params={
        "input": "sarek_somatic_samplesheet.csv",
        "genome": "GATK.GRCh38",
        "outdir": "results",
        "tools": "mutect2,strelka",  # Somatic callers
    },
    input_files={
        "sarek_somatic_samplesheet.csv": "/mnt/results/sarek_somatic_samplesheet.csv",
        "normal_R1.fastq.gz": "/mnt/user-uploads/normal_R1.fastq.gz",
        "normal_R2.fastq.gz": "/mnt/user-uploads/normal_R2.fastq.gz",
        "tumor_R1.fastq.gz": "/mnt/user-uploads/tumor_R1.fastq.gz",
        "tumor_R2.fastq.gz": "/mnt/user-uploads/tumor_R2.fastq.gz",
    },
    resources={"cpus": 16, "memory_gb": 64, "time_hours": 48},
)
```

### Key Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `input` | string | *required* | Path to samplesheet CSV |
| `outdir` | string | *required* | Output directory (always use `"results"`) |
| `genome` | string | *required* | iGenomes reference: `GATK.GRCh38`, `GATK.GRCh37`, `GRCm38`. Sarek keys carry the bundle prefix; a bare `GRCh38` fails with "Genome not found in any config files" |
| `tools` | string | *required* | Comma-separated variant callers (see below) |
| `step` | string | `mapping` | Starting step: `mapping`, `markduplicates`, `prepare_recalibration`, `recalibrate`, `variant_calling` |
| `wes` | boolean | `false` | Set `true` for whole-exome sequencing data |
| `intervals` | string | | BED file of target intervals (required for WES) |

**Variant caller options for `tools` parameter:**

| Tool | Type | Use Case |
|------|------|----------|
| `haplotypecaller` | Germline | GATK HaplotypeCaller — standard germline calling |
| `deepvariant` | Germline | Google DeepVariant — high accuracy, ML-based |
| `freebayes` | Both | FreeBayes — germline and somatic |
| `mutect2` | Somatic | GATK Mutect2 — standard somatic calling |
| `strelka` | Both | Strelka2 — fast germline and somatic calling |
| `manta` | Structural | Structural variant calling |
| `tiddit` | Structural | Structural variant calling |
| `cnvkit` | Somatic | Copy number variant calling |
| `snpeff` | Annotation | Variant annotation (add alongside callers) |
| `vep` | Annotation | Variant annotation (add alongside callers); Ensembl VEP 116 cache by default |

Do not select `parabricks_haplotypecaller` or the `sentieon_*` tools. They need
vendor-licensed containers (NVIDIA Parabricks, Sentieon) whose use on this
platform has not been approved; Sentieon also needs a license server.

### Somatic Calling with Status Column

For somatic calling, the samplesheet needs a `status` column:

```
patient,sample,lane,fastq_1,fastq_2,status
patient1,normal,lane1,/mnt/user-uploads/normal_R1.fastq.gz,/mnt/user-uploads/normal_R2.fastq.gz,0
patient1,tumor,lane1,/mnt/user-uploads/tumor_R1.fastq.gz,/mnt/user-uploads/tumor_R2.fastq.gz,1
```

- `status=0` — Normal sample
- `status=1` — Tumor sample

### Expected Workflow Steps

When `tools` is specified (e.g., `"haplotypecaller"`), Sarek performs:
1. Input validation
2. FASTQ preprocessing (trimming, QC)
3. Read alignment (BWA-MEM to reference genome)
4. Mark duplicates (Picard MarkDuplicates)
5. Base quality recalibration (GATK BQSR)
6. Variant calling (using specified tools)
7. VCF generation
8. MultiQC report

### Resource Recommendations

| Scenario | CPUs | Memory | Time | Example |
|----------|------|--------|------|---------|
| WES, single sample | 8 | 32 GB | 6 hours | Germline exome |
| WES, tumor/normal pair | 16 | 64 GB | 12 hours | Somatic exome |
| WGS, single sample (30x) | 16 | 64 GB | 24 hours | Germline whole-genome |
| WGS, tumor/normal pair (60x) | 16 | 128 GB | 48 hours | Somatic whole-genome |

### Common Mistakes

1. **Forgetting to specify `tools`** — Without `tools`, the pipeline only does alignment and preprocessing. You must specify which variant callers to run.
2. **Wrong samplesheet format for BAM input** — When starting from BAMs, use `patient,sample,bam,bai` columns and set `step` to `variant_calling` or the appropriate step.
3. **Missing `status` column for somatic calling** — Tumor/normal pairs need the `status` column (0=normal, 1=tumor). Without it, the pipeline treats all samples as germline.
4. **Not setting `wes: true` for exome data** — WES data requires `wes: true` and `intervals` (BED file). Without these, the pipeline runs whole-genome mode and wastes resources.
5. **Mismatched patient/sample naming** — Tumor and normal from the same patient must share the same `patient` value. Different patients must have different `patient` values.
6. **Using wrong genome identifier** — Human is `GATK.GRCh38` or `GATK.GRCh37` (not `GRCh38`, `hg38`, or `hg19`). Sarek's iGenomes keys carry the reference-bundle prefix; the API rejects unknown keys before launch.

### Success Indicators

- Pipeline submission returns `run_id`
- No input validation errors in logs
- VCF files in `results/variant_calling/<tool>/`
- MultiQC report in `results/multiqc/`
- Recalibrated BAMs in `results/preprocessing/recalibrated/`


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

### Pipeline fails with "Essential container in task exited"
- **Most likely cause**: Missing `tools` parameter. Without `tools`, Sarek only preprocesses and fails when trying to proceed to variant calling.
- **Solution**: Add `"tools": "haplotypecaller"` (or other callers) to params. This is NOT a resource issue — don't increase memory before checking `tools`.

### Pipeline fails with "Missing required value: patient"
- **Solution**: Ensure the samplesheet has a `patient` column. This is required even for single-sample runs.

### Pipeline only does preprocessing (no VCF output)
- **Cause**: `tools` parameter not specified.
- **Solution**: Add `"tools": "haplotypecaller"` to params. Without it, Sarek stops after BQSR.

### No somatic variants found
- **Possible causes**: Missing `status` column, wrong patient pairing, insufficient tumor purity.
- **Solution**: Verify samplesheet has `status` column with 0/1 values and tumor/normal share the same `patient` ID.

### Out of memory during BQSR or HaplotypeCaller
- **Solution**: Check Batch/container evidence, then increase the affected process's `memory` request in `nextflow_config` and allow it through `resources.memory_gb`. The resource field is a ceiling, not a process allocation.

### Joint genotyping runs out of memory
- The platform requests 32 GB for `GATK4_GENOTYPEGVCFS`, increasing to 64/96 GB across bounded retries. The run's memory ceiling still applies; OOM at the ceiling stops retries. The pinned GATK module reserves 80% of the allocation for the JVM heap.
- Validate memory on representative intervals. If more is needed, use `hpc_resubmit_pipeline` with a process-specific override and a sufficient run ceiling. Preserve existing user config, such as BWAMEM2 overrides, in the replacement text.

### Pipeline fails at markduplicates
- **Solution**: This step is I/O intensive. Ensure sufficient disk space and memory (64 GB minimum for WGS).

---

*This guide targets the pinned nf-core/sarek v3.10.0 revision.*

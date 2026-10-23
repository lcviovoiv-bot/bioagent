# nf-core/fetchngs Pipeline Guide

## Exploring Studies Before Downloading (Sandbox)

Before downloading data with fetchngs, explore the study metadata in the sandbox to pick the right accessions. The sandbox has `GEOparse` and `Bio.Entrez` pre-installed.

### Step 1: Look up a GEO/SRA study in the sandbox

```python
# Option A: GEOparse — best for GEO series (GSE...)
import GEOparse
gse = GEOparse.get_GEO(geo="GSE147507", destdir="/tmp")
for gsm_name, gsm in gse.gsms.items():
    print(f"{gsm_name}: {gsm.metadata['title'][0]}")
    print(f"  Organism: {gsm.metadata['organism_ch1'][0]}")
    print(f"  Library: {gsm.metadata['library_strategy'][0]}")
    for relation in gsm.metadata.get('relation', []):
        if 'SRA' in relation:
            print(f"  SRA: {relation.split('=')[-1]}")

# Option B: Bio.Entrez — best for SRA/BioProject searches
from Bio import Entrez
Entrez.email = "agent@phylo.bio"
handle = Entrez.esearch(db="sra", term="GSE147507[GEO]")
results = Entrez.read(handle)
handle = Entrez.efetch(db="sra", id=results["IdList"][0], rettype="runinfo")
runinfo = handle.read()  # CSV with SRR accessions, library info, etc.
```

### Step 2: Download selected accessions via HPC

After picking the SRR/ERR accessions from the sandbox exploration, submit fetchngs on HPC (see code templates below).

### Step 3: Chain to analysis pipeline

fetchngs writes a samplesheet at `pipeline-{run_id}/outputs/samplesheet/samplesheet.csv`. Use it directly as input to downstream pipelines:

```python
rnaseq_result = hpc_run_pipeline(
    pipeline_url="nf-core/rnaseq",
    params={"input": "samplesheet.csv", "outdir": "results", "genome": "GRCh38"},
    input_files={
        "samplesheet.csv": f"/mnt/results/pipeline-{fetchngs_run_id}/outputs/samplesheet/samplesheet.csv",
    },
    resources={"cpus": 16, "memory_gb": 64, "time_hours": 12},
)
```

## Quick Start for Individual SRA Accessions

### ✅ Correct Input Format

**File Requirements:**
- **Extension**: `.csv`, `.tsv`, `.yml`, or `.yaml` (NOT `.txt`)
- **Content**: Plain text, one SRA ID per line
- **No headers**: Don't include column names like `sample,fastq_1`

**Example input file (`sra_ids.csv`):**
```
SRR9984183
```

### 🚀 Complete Code Template

```python
from biomni.tool import hpc_run_pipeline

# For a single SRA accession
def download_sra_data(sra_id, download_method="ftp"):
    # 1. Create input file with correct format
    input_file = "/mnt/results/sra_ids.csv"
    with open(input_file, "w") as f:
        f.write(f"{sra_id}\n")

    # 2. Submit pipeline
    result = hpc_run_pipeline(
        pipeline_url="nf-core/fetchngs",
        revision="1.13.0",
        params={
            "input": "sra_ids.csv",
            "download_method": download_method,
            "outdir": "results"
        },
        input_files={"sra_ids.csv": input_file},
        resources={"cpus": 4, "memory_gb": 8, "time_hours": 2}
    )

    print(f"Pipeline submitted with run_id: {result['run_id']}")
    return result

# Usage
result = download_sra_data("SRR9984183", "ftp")
```

### 📋 Download Method Options

| Method | Speed | Reliability | Data Integrity | Use Case |
|--------|-------|-------------|----------------|----------|
| **ftp** | Fast | Medium — the ENA HTTP mirror drops connections under load (`No data received.`, `Connection refused`); the platform retries each download with back-off and re-runs the process up to 5 times | ✅ Preserves original | **Recommended** default |
| **sratools** | Slower | High from AWS (NCBI mirror) | ⚠️ Read names are regenerated | Fallback when the same accessions keep failing over `ftp` |
| **aspera** | Fastest | Low here — `ascp` currently fails to authenticate against ENA from the compute network, and aspera-cli 4.20+ downloads `ascp` from IBM at runtime | ✅ Preserves original | Not recommended |
| **fastq-dl** | — | Not yet validated on this platform | — | Not recommended until validated |

### ⚙️ Resource Recommendations

| Scenario | CPUs | Memory | Time | Example |
|----------|------|--------|------|---------|
| Single small file | 2-4 | 4-8 GB | 1-2 hours | Individual SRA |
| Multiple files (5-10) | 8 | 16 GB | 4 hours | Batch download |
| Large dataset (>10) | 16 | 32 GB | 8 hours | Project-wide |

### 🔍 Validation Checklist

After pipeline completion, **ALWAYS verify**:

1. ✅ **File sizes** match expected values from metadata
2. ✅ **MD5 checksums** match ENA/NCBI records
3. ✅ **Read counts** are correct
4. ✅ **FASTQ headers** are properly formatted
5. ✅ **No missing reads** compared to manual download

### 📝 Supported ID Formats

| Database | Example IDs |
|----------|-------------|
| **SRA** | SRR11605097, SRX8171613, SRS6531847, SAMN14689442 |
| **ENA** | ERR4007730, ERX4009132, ERS4399630, SAMEA6638373 |
| **DDBJ** | DRR171822, DRX162434, DRS090921, SAMD00114846 |
| **GEO** | GSM4432381, GSE147507 |

### ❌ Common Mistakes to Avoid

1. ❌ Using `.txt` file extension (the API now rejects it before launch; use `.csv`)
2. ❌ Adding CSV headers like `sample,fastq_1`
3. ❌ Including empty lines in input file
4. ❌ Not validating output against expected checksums
5. ❌ Using insufficient resources for large files

### 🎯 Multiple SRA IDs Example

```python
# For multiple SRA accessions
sra_ids = ["SRR9984183", "SRR9984184", "SRR9984185"]

# Create input file
input_file = "/mnt/results/sra_ids.csv"
with open(input_file, "w") as f:
    for sra_id in sra_ids:
        f.write(f"{sra_id}\n")

# Submit with increased resources
result = hpc_run_pipeline(
    pipeline_url="nf-core/fetchngs",
    revision="1.13.0",
    params={
        "input": "sra_ids.csv",
        "download_method": "ftp",
        "outdir": "results"
    },
    input_files={"sra_ids.csv": input_file},
    resources={"cpus": 8, "memory_gb": 16, "time_hours": 4}
)
```

### 🏁 Success Indicators

✅ Pipeline submission returns `run_id`
✅ No input validation errors in logs
✅ Files appear in `fastq/` output directory
✅ Metadata files generated successfully
✅ Output file sizes match expected values

### 💡 Pro Tips

- **Use FTP method** for best data integrity; switch to `sratools` only if the same accessions fail repeatedly
- **Always validate** against expected checksums
- **Save pipeline-generated samplesheets** for downstream analysis
- **Test with small datasets** before large batch jobs
- **Monitor resource usage** to optimize future runs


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

### Head fails with "API rate limit exceeded"
- GitHub temporarily throttled pipeline retrieval before archive downloads started. Wait for the rate-limit window to reset, then call `hpc_resume_pipeline(run_id)` with the same settings. Changing ENA/SRA download settings does not fix this failure.

### SRA accession exceeds the prefetch size limit
- The platform sets `SRATOOLS_PREFETCH` to `--max-size 50G`. For a larger accession, inspect its size and worker scratch budget before overriding `ext.args` in `nextflow_config`.
- Pass the config file's **contents**, not its `/mnt/` path. Resubmission replaces the original user config, so include any existing overrides you still need.
- FASTQ conversion can require many times the compressed accession size. A larger download limit does not provision disk space; use FTP when suitable or arrange enough scratch before resubmitting.

### Pipeline Fails with "Could not derive file type"
- **Solution**: Use `.csv` extension instead of `.txt`

### Pipeline Fails with "Ids provided via --input not recognised"
- **Solution**: Remove CSV headers, use plain text format

### Pipeline Fails in `SRA_FASTQ_FTP` with "No data received." or "failed: Connection refused."
- **Cause**: ENA's download mirror dropped the connection; this is remote-server flakiness, not an input error.
- **Solution**: Call `hpc_resume_pipeline(run_id)` — finished downloads are cached and only the interrupted accessions re-run. If the same accessions fail again, `hpc_resubmit_pipeline(run_id, params={"download_method": "sratools"})`.

### Output data differs from expected
- **Solution**: Use `ftp` download method instead of `sratools`
- **Validation**: Compare MD5 checksums with metadata

---

*This guide targets the pinned nf-core/fetchngs v1.13.0 revision.*

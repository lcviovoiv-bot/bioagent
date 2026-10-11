# Tianhe Cluster Validation Guide — Live Testing

**Status**: ✅ **ALL CODE READY, AWAITING CLUSTER TESTING**

**Date**: 2026-10-11  
**Target Queue**: ft_test (Tianhe cluster)

---

## Overview

This guide walks through live validation of plot-pro-v1 on the actual Tianhe HPC cluster. All code changes are complete and tested locally. This document covers:

1. Pre-cluster setup and checks
2. Test job submission and monitoring
3. Output verification
4. Reproducibility validation
5. Success criteria and troubleshooting

---

## Pre-Cluster Setup

### Step 1: SSH to Tianhe Login Node

```bash
ssh tianhe-admin@<login-node>
# Or through configured host alias
ssh tianhe
```

### Step 2: Verify HPC Commands Available

```bash
# Check yhbatch, yhacct, yhqueue
which yhbatch yhacct yhqueue
# Expected: paths to all three commands

# Check mamba/conda
mamba --version
# or
conda --version

# Check R and Python
Rscript --version
python --version
# Expected: R 4.3.x, Python 3.11.x (or will be installed via env-zs_viz.yml)
```

### Step 3: Prepare Test Data

Create a minimal DEG table for testing:

```bash
mkdir -p ~/zhisheng-test/input
cat > ~/zhisheng-test/input/deg.tsv << 'EOF'
gene	log2fc	padj
BRCA1	3.2	0.001
TP53	2.8	0.002
EGFR	1.5	0.01
MYC	2.1	0.005
PTEN	-1.8	0.008
KRAS	1.2	0.02
ERBB2	2.5	0.003
PIK3CA	1.9	0.007
ESR1	-2.3	0.004
ALK	1.1	0.025
CCND1	1.4	0.015
CDK4	0.9	0.03
RB1	-2.1	0.006
TP53BP1	2.3	0.004
CDKN1A	1.6	0.012
EOF
```

### Step 4: Deploy Environment Lock File

```bash
# Copy env-zs_viz.yml to Tianhe
scp pipelines/tianhe/plots/env-zs_viz.yml tianhe:~/zhisheng-test/

# SSH to Tianhe and create environment
ssh tianhe "cd ~/zhisheng-test && mamba env create -f env-zs_viz.yml"

# Verify environment created
ssh tianhe "mamba list -p ~/miniconda3/envs/zs_viz" | head -20
```

---

## Live Cluster Validation

### Phase 1: Job Submission

#### 1a. Submit via API (Preferred)

```bash
# Get the job submission endpoint (adjust for your gateway)
GATEWAY="http://local:3000"

curl -X POST $GATEWAY/api/jobs/submit \
  -H "Content-Type: application/json" \
  -d '{
    "pipelineId": "plot-pro-v1",
    "pipelineName": "Professional Plots",
    "inputs": [
      {
        "id": "sample_deg",
        "name": "deg.tsv",
        "path": "'$(realpath ~/zhisheng-test/input/deg.tsv)'"
      }
    ],
    "params": {
      "kind": "volcano",
      "padjCutoff": 0.05,
      "log2fcCutoff": 1.5,
      "topN": 10,
      "norm": "log2"
    },
    "queue": "ft_test",
    "account": "zhisheng_test"
  }' | jq '.'

# Save the returned jobId for monitoring
# Example response: {"jobId": "batch-xxxxx-1", "externalId": "999991"}
```

#### 1b. Or Submit via yhbatch (Direct)

```bash
# If API is not available, submit directly
cd ~/zhisheng-test

yhbatch \
  -N "plot-pro-e2e-test" \
  -t 00:30:00 \
  --mem=8192 \
  --export=ALL \
  -q ft_test \
  -c 4 \
  bash -c "
    export ZS_SEED=42
    export ZS_VIZ_PREFIX=~/miniconda3/envs/zs_viz
    
    # Run the Tianhe analysis
    cd ~/zhisheng-test
    python pipelines/tianhe/analysis.py \
      --input input/deg.tsv \
      --output output \
      --kind volcano \
      --padj 0.05 \
      --abs-log2fc 1.5
  "
```

**Expected Flags Verification**:
```bash
# Check that submission used correct flags
# In the job's setup script:
# - -t 00:30:00    ← Time limit
# - --mem=8192     ← Memory limit
# - --export=ALL   ← Environment variables forwarded
```

---

### Phase 2: Status Polling & Monitoring

#### Check Job Status

```bash
# List all jobs in queue
yhqueue -u $(whoami)
# Expected: See your job with status RUNNING or COMPLETED

# Get detailed job status
CLUSTER_JID="999991"  # Replace with your actual cluster job ID
yhacct -j $CLUSTER_JID --format=JobID,State,ExitCode,Elapsed

# Expected output format:
# JobID     State       ExitCode  Elapsed
# 999991    RUNNING     0         00:02:15
# 999991    COMPLETED   0         00:05:30

# Exit code interpretation:
# - ExitCode=0   → SUCCESS
# - ExitCode!=0  → FAILED
```

#### Monitor Logs

```bash
# Check job log output
cat ~/.yhccs/jobs/999991.log | tail -50

# Expected log lines:
# [yhbatch] submitted as SLURM job 999991
# [analysis.py] loading DEG table...
# [analysis.py] generating figures...
# [render.py] volcano: ✓ 
# [render.py] heatmap: ✓
# [analysis.py] written to /scratch/zhisheng/user_id/job_id/out/
```

---

### Phase 3: Output Verification

#### Check Delivered Code

```bash
# List delivered runtime code
ls -lh out/code/tianhe/

# Expected files:
# - analysis.py        (real Tianhe analysis code)
# - run_task.sh       (reproducibility command)
# - env.sh            (environment setup)
# - reference.py      (utilities)
# - plots/            (R/Python plot templates)
# - SHA256SUMS        (checksums for all files)
# - REVISION.json     (platform metadata)

# Verify SHA256SUMS
cd out/code/tianhe/
sha256sum -c SHA256SUMS
# Expected: all OK
```

#### Check Generated Figures

```bash
# List rendered figures
ls -lh out/figures/

# Expected files:
# - volcano.pdf, volcano.svg, volcano.png
# - heatmap.pdf, heatmap.svg, heatmap.png (if input had samples)
# - other plot kinds as requested

# Verify PNG files have non-zero size
file out/figures/*.png
# Expected: "... PNG image data ..."
```

#### Check Metadata

```bash
# MANIFEST.tsv should have sha256 column
head -1 out/MANIFEST.tsv
# Expected: gene	log2fc	padj	sha256

# PROVENANCE.json should record scheduler digest
cat out/PROVENANCE.json | jq '.scheduler.submitCommandSha256'
# Expected: 64-character hex string (SHA-256)

# Check platform version
cat out/PROVENANCE.json | jq '.platform.produced_by'
# Expected: "tianhe-runtime"
```

---

### Phase 4: Reproducibility Validation

#### Run REPRODUCE.md

```bash
# The REPRODUCE.md command should recreate the original figures
cat out/code/REPRODUCE.md
# Expected: Contains bash run_task.sh command

# Example:
# bash run_task.sh <job_id> <user_id> 4 8192 02:00:00 ft_test /scratch/...

# Run it (may need to adjust paths)
cd out/code/tianhe/
bash run_task.sh 12345 user_id 4 8192 02:00:00 ft_test /scratch/zhisheng/user_id/12345

# Compare outputs
diff original_out/figures/volcano.pdf new_out/figures/volcano.pdf
# Expected: identical (or very close for stochastic operations)
```

#### Verify Seed Reproducibility

```bash
# Check that task.json was shipped with seed
cat out/code/tianhe/task.json | jq '.seed'
# Expected: 42 (or whatever seed was used)

# Run twice with same seed
export ZS_SEED=42
python pipelines/tianhe/analysis.py --input deg.tsv --output out1
python pipelines/tianhe/analysis.py --input deg.tsv --output out2

# Results should be identical
diff out1/figures/volcano.pdf out2/figures/volcano.pdf
# Expected: identical
```

---

## Test Scenarios

### Scenario 1: Volcano Plot (Differential Expression)

**Input**: DEG table with gene, log2FC, adjusted p-value  
**Command**:
```bash
curl -X POST http://local:3000/api/jobs/submit \
  -H "Content-Type: application/json" \
  -d '{
    "pipelineId": "plot-pro-v1",
    "params": {
      "kind": "volcano",
      "padjCutoff": 0.05,
      "log2fcCutoff": 1.5,
      "topN": 15
    }
  }' | jq '.jobId'
```

**Expected Output**:
- ✅ volcano.pdf (publication-ready volcano plot)
- ✅ volcano.svg (vector format for editing)
- ✅ volcano.png (high-resolution raster)
- ✅ volcano.result.tsv (labelled genes, statistics)
- ✅ volcano.provenance.json (parameters used)

---

### Scenario 2: Heatmap with Normalization Options

**Test log2 normalization**:
```bash
curl -X POST ... \
  -H "Content-Type: application/json" \
  -d '{
    "params": {
      "kind": "heatmap",
      "norm": "log2"  # NEW: normalization option
    }
  }'
```

**Test CPM normalization**:
```bash
# Same request but with:
"norm": "cpm"
```

**Test voom (edgeR) normalization**:
```bash
# Same request but with:
"norm": "voom"
```

**Expected Output**:
- ✅ heatmap.pdf, .svg, .png
- ✅ heatmap.provenance.json includes `"normalization": "log2"` (or cpm, voom)
- ✅ Different visual appearance for each normalization

---

### Scenario 3: End-to-End with Multiple Figure Types

**Combined request** (if plot-pro-v1 supports batch):
```bash
curl -X POST ... \
  -d '{
    "params": {
      "figures": [
        {"kind": "volcano", "padjCutoff": 0.05},
        {"kind": "heatmap", "norm": "log2"},
        {"kind": "heatmap", "norm": "voom"},
        {"kind": "pca"},
        {"kind": "box"}
      ]
    }
  }'
```

**Expected Output**:
- ✅ All 5 figure types rendered
- ✅ Each in PDF, SVG, PNG formats
- ✅ MANIFEST.tsv lists all files with sha256

---

## Success Criteria

### Job Submission ✅
- [ ] Job submitted with -t, --mem, --export=ALL flags
- [ ] Job ID returned from API or yhbatch
- [ ] Job appears in yhqueue output

### Job Execution ✅
- [ ] Job transitions from RUNNING → COMPLETED
- [ ] yhacct shows ExitCode=0 (success)
- [ ] Log tail shows "written to /scratch/..." message
- [ ] Execution time < 5 minutes for test data

### Output Delivery ✅
- [ ] out/code/tianhe/ contains real analysis.py (not stub)
- [ ] out/figures/ populated with PNG/PDF/SVG
- [ ] out/MANIFEST.tsv has sha256 column
- [ ] out/PROVENANCE.json.scheduler.submitCommandSha256 is present
- [ ] SHA256SUMS validates all delivered files

### Reproducibility ✅
- [ ] out/code/REPRODUCE.md command is valid
- [ ] Re-running REPRODUCE.md produces identical figures
- [ ] Seed handling in task.json works
- [ ] Two runs with same seed produce same figures

### Normalization Options ✅
- [ ] render.py accepts --norm parameter
- [ ] heatmap.R produces output for log2, cpm, voom
- [ ] Different visualizations for each norm method
- [ ] PROVENANCE.json records which was used

### No Performance Regression ✅
- [ ] Job submission < 5 seconds
- [ ] Status polling (yhacct) < 10 seconds
- [ ] Full job execution (test data) < 5 minutes
- [ ] Figure rendering < 2 minutes

---

## Troubleshooting

### Job Doesn't Submit

**Error**: "yhbatch: command not found"
- **Fix**: Ensure you're on Tianhe login node (not local)

**Error**: "Invalid queue ft_test"
- **Fix**: Check available queues with `yhqueue -h`
- **Alternative**: Use default queue or adjust queue name

**Error**: "Memory limit too low"
- **Fix**: Increase --mem from 8192 to 16384 MB

### Job Hangs in Queue

**Check status**:
```bash
yhqueue -u $(whoami) -l
# Look for RUNNING but long Elapsed time
```

**Kill if needed**:
```bash
yhbkill <job_id>
```

### Job Completes but No Output

**Check logs**:
```bash
yhacct -j <job_id>
cat ~/.yhccs/jobs/<job_id>.log | tail -100
```

**Common issues**:
- Environment not found → Check mamba env create worked
- Path not writable → Check /scratch permissions
- Python import error → Check env-zs_viz.yml packages

### Figures Not Rendering

**Check R availability**:
```bash
source ~/miniconda3/envs/zs_viz/bin/activate zs_viz
Rscript --version
Rscript -e "library(ggplot2); print('OK')"
```

**Check Python availability**:
```bash
python --version
python -c "import scipy; print('OK')"
```

### Normalization Not Working

**Check heatmap.R accepts --norm**:
```bash
head -20 pipelines/tianhe/plots/r/heatmap.R | grep "norm"
```

**Test normalization in isolation**:
```bash
Rscript pipelines/tianhe/plots/r/heatmap.R \
  --input counts.tsv \
  --out . \
  --norm cpm \
  --top-n 50
```

---

## Live Validation Checklist

Use this checklist to track progress:

```
SUBMISSION PHASE
[ ] SSH to Tianhe successful
[ ] yhbatch/yhacct/yhqueue available
[ ] Test DEG data prepared
[ ] env-zs_viz.yml deployed
[ ] Job submitted with correct flags
[ ] Job ID received

EXECUTION PHASE
[ ] Job appears in yhqueue
[ ] Job transitions to RUNNING
[ ] yhacct shows progress (Elapsed increasing)
[ ] Job completes (COMPLETED status)
[ ] ExitCode=0 (success)

VERIFICATION PHASE
[ ] out/code/tianhe/ contains real analysis.py
[ ] out/figures/ populated with plots
[ ] out/MANIFEST.tsv has sha256 column
[ ] out/PROVENANCE.json has scheduler.submitCommandSha256
[ ] SHA256SUMS validates
[ ] REPRODUCE.md is valid

REPRODUCIBILITY PHASE
[ ] Re-run REPRODUCE.md command
[ ] New figures match original
[ ] Seed in task.json verified
[ ] Multiple runs with seed produce identical results

NORMALIZATION PHASE (Optional)
[ ] Submit with --norm log2
[ ] Submit with --norm cpm
[ ] Submit with --norm voom
[ ] PROVENANCE records correct method

PERFORMANCE PHASE
[ ] Job submit < 5s
[ ] Status check < 10s
[ ] Full execution < 5min
[ ] No regressions vs baseline
```

---

## Next Steps After Validation

1. **Documentation**: 
   - Archive validation results in VALIDATION-RESULTS.md
   - Update deployment playbook with Tianhe specifics

2. **Follow-ups**:
   - Monitor production job queue for 1-2 weeks
   - Collect performance metrics
   - Address any edge cases in follow-up PR

3. **Production Rollout**:
   - Enable plot-pro-v1 for all users
   - Announce Tianhe availability
   - Set up monitoring and alerts

---

## Contact & Support

- **Tianhe HPC Issues**: Reach out to cluster ops team
- **Plot Rendering Issues**: Check with plot-engine team
- **Deployment Questions**: See DEPLOYMENT-READY.md

---

**Last Updated**: 2026-10-11  
**Status**: READY FOR LIVE TESTING ON TIANHE CLUSTER

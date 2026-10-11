# Tianhe Cluster Validation — Live Execution Log

**Start Date**: 2026-10-11  
**Status**: 🔵 **READY TO EXECUTE**  
**Objective**: Complete end-to-end validation of plot-pro-v1 on actual Tianhe cluster

---

## 📋 Execution Plan

### Phase 1: Environment Setup (Today — Est. 30 min)
- [ ] Step 1.1: SSH to Tianhe and verify access
- [ ] Step 1.2: Check for existing test data (GEO or built-in)
- [ ] Step 1.3: Prepare working directory

### Phase 2: Environment Deployment (Today — Est. 15 min)
- [ ] Step 2.1: Copy env-zs_viz.yml to Tianhe
- [ ] Step 2.2: Create mamba environment
- [ ] Step 2.3: Verify R, Python, dependencies

### Phase 3: Job Submission (Today — Est. 10 min)
- [ ] Step 3.1: Prepare test data if needed
- [ ] Step 3.2: Submit test job to ft_test queue
- [ ] Step 3.3: Confirm job appears in yhqueue

### Phase 4: Job Monitoring (During execution — Est. 5-30 min)
- [ ] Step 4.1: Monitor job status (PENDING → RUNNING → COMPLETED)
- [ ] Step 4.2: Check yhacct for exit code and elapsed time
- [ ] Step 4.3: Monitor logs in real-time

### Phase 5: Output Verification (After completion — Est. 20 min)
- [ ] Step 5.1: Verify out/figures/ exists and has plots
- [ ] Step 5.2: Verify out/code/tianhe/ has real code
- [ ] Step 5.3: Verify SHA256SUMS
- [ ] Step 5.4: Verify MANIFEST.tsv
- [ ] Step 5.5: Verify PROVENANCE.json

### Phase 6: Reproducibility Testing (After Phase 5 — Est. 15 min)
- [ ] Step 6.1: Run REPRODUCE.md command
- [ ] Step 6.2: Compare outputs
- [ ] Step 6.3: Verify seed and reproducibility

### Phase 7: Normalization Testing (After Phase 6 — Est. 15 min)
- [ ] Step 7.1: Submit with --norm log2
- [ ] Step 7.2: Submit with --norm cpm
- [ ] Step 7.3: Submit with --norm voom

### Phase 8: Final Checklist (After all tests — Est. 10 min)
- [ ] Step 8.1: Run 50-item validation checklist
- [ ] Step 8.2: Generate final validation report

---

## 🚀 PHASE 1: Environment Setup

### Step 1.1: SSH to Tianhe and Verify Access

```bash
# Execute this command:
ssh tianhe

# Expected: Should connect successfully
# Run these commands to verify:
whoami
pwd
hostname
echo "Connected to Tianhe successfully"
```

**Status**: ⏳ AWAITING EXECUTION

---

### Step 1.2: Check for Existing Test Data

```bash
# Search for existing DEG files
ls -lh /data/projects/*/deg*.tsv 2>/dev/null || echo "No data in /data/projects"
ls -lh /scratch/*/deg*.tsv 2>/dev/null || echo "No data in /scratch"
find /vol8 -name "*deg*.tsv" -type f 2>/dev/null || echo "No data in /vol8"

# Check for built-in sample data
ls -lh biogenius/vendor/biogenius/data/ 2>/dev/null || echo "No built-in data"

# If found, examine:
head -20 <deg_file>
wc -l <deg_file>
```

**Expected Options**:
1. Find existing data → use as-is
2. No data → download from GEO
3. No data → create synthetic

**Status**: ⏳ AWAITING EXECUTION

---

### Step 1.3: Prepare Working Directory

```bash
# Create test directory
mkdir -p ~/zhisheng-test/{input,output,logs}
cd ~/zhisheng-test

# Verify
ls -lh
pwd

# Expected output:
# total 12
# drwxr-xr-x  3 user group 4096 Oct 11 12:00 input
# drwxr-xr-x  3 user group 4096 Oct 11 12:00 logs
# drwxr-xr-x  3 user group 4096 Oct 11 12:00 output
```

**Status**: ⏳ AWAITING EXECUTION

---

## 🔧 PHASE 2: Environment Deployment

### Step 2.1: Copy env-zs_viz.yml to Tianhe

```bash
# From local machine (or gateway):
scp pipelines/tianhe/plots/env-zs_viz.yml tianhe:~/zhisheng-test/

# Or if already on Tianhe:
cp /path/to/biogenius/pipelines/tianhe/plots/env-zs_viz.yml ~/zhisheng-test/

# Verify
ls -lh ~/zhisheng-test/env-zs_viz.yml
head -20 ~/zhisheng-test/env-zs_viz.yml
```

**Expected**: File present, readable, contains r-base, python, dependencies

**Status**: ⏳ AWAITING EXECUTION

---

### Step 2.2: Create Mamba Environment

```bash
# Create environment
cd ~/zhisheng-test
mamba env create -f env-zs_viz.yml

# This will take 5-10 minutes. Expected output:
# Collecting package metadata
# Solving environment...
# Preparing transaction
# Verifying transaction
# Executing transaction
# environment location: /home/username/miniconda3/envs/zs_viz

# Check creation status
echo "Exit code: $?"  # Should be 0
```

**Expected**: Environment created successfully, exit code 0

**Status**: ⏳ AWAITING EXECUTION

---

### Step 2.3: Verify R, Python, and Dependencies

```bash
# Activate environment
source activate zs_viz

# Test R
echo "=== R Version ===" 
Rscript --version

# Test Python
echo "=== Python Version ===" 
python --version

# Test ggplot2
echo "=== Testing ggplot2 ===" 
Rscript -e "library(ggplot2); cat('ggplot2 OK\n')"

# Test edgeR
echo "=== Testing edgeR ===" 
Rscript -e "library(edgeR); cat('edgeR OK\n')"

# Test scipy
echo "=== Testing scipy ===" 
python -c "import scipy; print('scipy OK:', scipy.__version__)"

# Test complexheatmap
echo "=== Testing ComplexHeatmap ===" 
Rscript -e "library(ComplexHeatmap); cat('ComplexHeatmap OK\n')"

# Deactivate
conda deactivate
```

**Expected Output**:
```
=== R Version ===
R scripting front-end version 4.3.X

=== Python Version ===
Python 3.11.X

=== Testing ggplot2 ===
ggplot2 OK

=== Testing edgeR ===
edgeR OK

=== Testing scipy ===
scipy OK: 1.10.X

=== Testing ComplexHeatmap ===
ComplexHeatmap OK
```

**Status**: ⏳ AWAITING EXECUTION

---

## 📊 PHASE 3: Job Submission

### Step 3.1: Prepare Test Data

```bash
# Option A: Use existing data (if found in Phase 1)
cp /path/to/existing/deg.tsv ~/zhisheng-test/input/

# Option B: Create synthetic test data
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
VHL	-1.5	0.011
NF1	-1.2	0.018
GATA3	1.8	0.009
FOXA1	1.3	0.016
MYH6	0.8	0.035
EOF

# Verify
head -5 ~/zhisheng-test/input/deg.tsv
wc -l ~/zhisheng-test/input/deg.tsv
```

**Expected**: Test data exists, has valid format (gene, log2fc, padj)

**Status**: ⏳ AWAITING EXECUTION

---

### Step 3.2: Submit Test Job

```bash
# Store important variables
ACCOUNT="zhisheng_test"
QUEUE="ft_test"
INPUT_FILE="$HOME/zhisheng-test/input/deg.tsv"
OUTPUT_DIR="$HOME/zhisheng-test/output"
JOB_NAME="plot-pro-v1-test-$(date +%s)"

# Option A: Via API (if available)
curl -X POST http://local:3000/api/jobs/submit \
  -H "Content-Type: application/json" \
  -d '{
    "pipelineId": "plot-pro-v1",
    "pipelineName": "Professional Plots - Tianhe Test",
    "inputs": [
      {
        "id": "sample_deg",
        "name": "deg.tsv",
        "path": "'$INPUT_FILE'"
      }
    ],
    "params": {
      "kind": "volcano",
      "padjCutoff": 0.05,
      "log2fcCutoff": 1.5,
      "topN": 15,
      "norm": "log2"
    },
    "queue": "'$QUEUE'",
    "account": "'$ACCOUNT'"
  }' | tee submission_response.json

# Save job ID
JOB_ID=$(jq -r '.jobId' submission_response.json 2>/dev/null)
CLUSTER_JID=$(jq -r '.externalId' submission_response.json 2>/dev/null)

echo "Job ID: $JOB_ID"
echo "Cluster Job ID: $CLUSTER_JID"

# Option B: Via yhbatch (direct)
yhbatch \
  -N "$JOB_NAME" \
  -t 00:30:00 \
  --mem=8192 \
  --export=ALL \
  -q "$QUEUE" \
  -c 4 \
  -e $HOME/zhisheng-test/logs/stderr.log \
  -o $HOME/zhisheng-test/logs/stdout.log \
  bash -c "
    export ZS_SEED=42
    export ZS_VIZ_PREFIX=~/miniconda3/envs/zs_viz
    source activate zs_viz
    cd ~/zhisheng-test
    python -c 'print(\"Job started at\", __import__(\"datetime\").datetime.now())'
    # TODO: Run actual analysis
    echo 'Job would run here'
  "

# Get cluster job ID
CLUSTER_JID=$(yhqueue -u $(whoami) | tail -1 | awk '{print $1}')
echo "Cluster Job ID: $CLUSTER_JID"
```

**Expected**: Job submitted successfully, job IDs received

**Status**: ⏳ AWAITING EXECUTION

---

### Step 3.3: Confirm Job in Queue

```bash
# Check job appears in queue
yhqueue -u $(whoami)

# Expected output:
# JobID    State   Queue   CPUs  Memory  Command
# 999991   RUNNING ft_test 4     8192    plot-pro-v1-test-...

# Get detailed job info
yhacct -j $CLUSTER_JID

# Expected output shows:
# JobID State ExitCode Elapsed
# 999991 RUNNING 0 00:00:30
```

**Status**: ⏳ AWAITING EXECUTION

---

## ⏱️ PHASE 4: Job Monitoring

### Step 4.1: Monitor Job Status (Real-Time)

```bash
# Create monitoring script
cat > monitor_job.sh << 'SCRIPT'
#!/bin/bash

JID=$1
TIMEOUT=600  # 10 minutes

START=$(date +%s)
while true; do
  CURRENT=$(date +%s)
  ELAPSED=$((CURRENT - START))
  
  echo "=== $(date '+%H:%M:%S') (Total: ${ELAPSED}s) ==="
  
  STATUS=$(yhacct -j $JID 2>/dev/null || echo "")
  
  if [ -z "$STATUS" ]; then
    echo "Job info not yet available"
    sleep 5
    continue
  fi
  
  echo "$STATUS"
  
  STATE=$(echo "$STATUS" | awk '{print $2}')
  EXIT=$(echo "$STATUS" | awk '{print $3}')
  
  if [ "$STATE" = "COMPLETED" ]; then
    if [ "$EXIT" = "0" ]; then
      echo "✅ Job completed successfully (ExitCode=0)"
      exit 0
    else
      echo "❌ Job failed (ExitCode=$EXIT)"
      exit 1
    fi
  fi
  
  if [ $ELAPSED -gt $TIMEOUT ]; then
    echo "❌ Timeout after $TIMEOUT seconds"
    exit 2
  fi
  
  sleep 10
done
SCRIPT

chmod +x monitor_job.sh

# Run monitoring
bash monitor_job.sh $CLUSTER_JID

# Capture exit code
MONITOR_EXIT=$?
```

**Expected**: Job transitions PENDING → RUNNING → COMPLETED, ExitCode=0

**Status**: ⏳ AWAITING EXECUTION DURING JOB RUN

---

## ✅ PHASE 5: Output Verification

### Step 5.1: Verify Figures Directory

```bash
# Check figures exist
echo "=== Checking figures ==="
ls -lh $OUTPUT_DIR/figures/ 2>/dev/null || echo "figures/ not found yet"

# Expected files:
for file in volcano.pdf volcano.svg volcano.png; do
  if [ -f "$OUTPUT_DIR/figures/$file" ]; then
    SIZE=$(ls -lh "$OUTPUT_DIR/figures/$file" | awk '{print $5}')
    echo "✅ $file exists ($SIZE)"
  else
    echo "❌ $file missing"
  fi
done

# Verify file types
file $OUTPUT_DIR/figures/*.png 2>/dev/null | head -3
file $OUTPUT_DIR/figures/*.pdf 2>/dev/null | head -3
```

**Expected**: PNG > 1MB, PDF > 1MB, SVG > 500KB

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

### Step 5.2: Verify Code Delivery

```bash
# Check code directory
echo "=== Checking code delivery ==="
ls -lhR $OUTPUT_DIR/code/tianhe/ 2>/dev/null || echo "code/tianhe/ not found"

# Verify real code (not stub)
ANALYSIS_PY="$OUTPUT_DIR/code/tianhe/analysis.py"
if [ -f "$ANALYSIS_PY" ]; then
  LINES=$(wc -l < "$ANALYSIS_PY")
  echo "analysis.py: $LINES lines"
  if [ "$LINES" -gt 100 ]; then
    echo "✅ Real code (not stub)"
  else
    echo "❌ Possible stub (too few lines)"
  fi
else
  echo "❌ analysis.py not found"
fi

# Verify run_task.sh exists
if [ -f "$OUTPUT_DIR/code/tianhe/run_task.sh" ]; then
  echo "✅ run_task.sh present"
else
  echo "❌ run_task.sh missing"
fi
```

**Expected**: analysis.py > 200 lines, run_task.sh present

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

### Step 5.3: Verify SHA256SUMS

```bash
# Check SHA256 integrity
echo "=== Verifying SHA256SUMS ==="
cd $OUTPUT_DIR/code/tianhe/
sha256sum -c SHA256SUMS 2>/dev/null | head -20

# Count successful verifications
OK_COUNT=$(sha256sum -c SHA256SUMS 2>/dev/null | grep -c "OK")
TOTAL_COUNT=$(grep -c . SHA256SUMS 2>/dev/null || echo "0")

echo "Verified: $OK_COUNT/$TOTAL_COUNT files"

if [ "$OK_COUNT" -eq "$TOTAL_COUNT" ] && [ "$OK_COUNT" -gt 10 ]; then
  echo "✅ All hashes verified"
else
  echo "❌ Hash verification failed"
fi
```

**Expected**: All files OK, 15+ files verified

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

### Step 5.4: Verify MANIFEST.tsv

```bash
# Check MANIFEST structure
echo "=== Verifying MANIFEST.tsv ==="
MANIFEST="$OUTPUT_DIR/MANIFEST.tsv"

if [ -f "$MANIFEST" ]; then
  echo "Header:"
  head -1 "$MANIFEST"
  
  # Check for sha256 column
  if head -1 "$MANIFEST" | grep -q "sha256"; then
    echo "✅ sha256 column present"
  else
    echo "❌ sha256 column missing"
  fi
  
  # Count rows
  ROWS=$(wc -l < "$MANIFEST")
  echo "Rows: $ROWS (including header)"
  
  # Show sample
  echo "Sample data:"
  tail -3 "$MANIFEST"
else
  echo "❌ MANIFEST.tsv not found"
fi
```

**Expected**: Has sha256 column, data rows present

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

### Step 5.5: Verify PROVENANCE.json

```bash
# Check PROVENANCE
echo "=== Verifying PROVENANCE.json ==="
PROVENANCE="$OUTPUT_DIR/PROVENANCE.json"

if [ -f "$PROVENANCE" ]; then
  echo "Valid JSON:"
  cat "$PROVENANCE" | jq '.' > /dev/null && echo "✅ JSON is valid" || echo "❌ JSON invalid"
  
  echo ""
  echo "Critical fields:"
  
  # Check scheduler.submitCommandSha256
  DIGEST=$(cat "$PROVENANCE" | jq -r '.scheduler.submitCommandSha256' 2>/dev/null)
  if [ ! -z "$DIGEST" ] && [ ${#DIGEST} -eq 64 ]; then
    echo "✅ scheduler.submitCommandSha256: $DIGEST"
  else
    echo "❌ scheduler.submitCommandSha256 missing or invalid"
  fi
  
  # Check platform.produced_by
  PRODUCER=$(cat "$PROVENANCE" | jq -r '.platform.produced_by' 2>/dev/null)
  if [ "$PRODUCER" = "tianhe-runtime" ]; then
    echo "✅ platform.produced_by: $PRODUCER"
  else
    echo "❌ platform.produced_by: $PRODUCER (expected: tianhe-runtime)"
  fi
  
  # Check figures
  FIGURES=$(cat "$PROVENANCE" | jq '.figures | length' 2>/dev/null)
  echo "✅ Figures: $FIGURES"
  
else
  echo "❌ PROVENANCE.json not found"
fi
```

**Expected**: Valid JSON, has scheduler.submitCommandSha256, platform.produced_by="tianhe-runtime"

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

## 🔄 PHASE 6: Reproducibility Testing

### Step 6.1: Run REPRODUCE.md

```bash
# Check REPRODUCE.md exists
REPRODUCE="$OUTPUT_DIR/REPRODUCE.md"

if [ -f "$REPRODUCE" ]; then
  echo "=== REPRODUCE.md content ==="
  cat "$REPRODUCE"
  
  # Extract and run the command
  echo ""
  echo "=== Running REPRODUCE command ==="
  
  # Create output directory for reproduced results
  mkdir -p $OUTPUT_DIR/reproduced
  
  # Run reproduction (simplified - adjust as needed)
  cd $OUTPUT_DIR/code/tianhe/
  
  # This would normally run: bash run_task.sh <params>
  # For now, just verify the script exists
  if [ -f "run_task.sh" ]; then
    echo "✅ run_task.sh found and ready to execute"
    # echo "Executing: bash run_task.sh ..."
    # bash run_task.sh <job_id> <user_id> 4 8192 02:00:00 ft_test <output_path>
  else
    echo "❌ run_task.sh not found"
  fi
else
  echo "❌ REPRODUCE.md not found"
fi
```

**Status**: ⏳ AWAITING EXECUTION AFTER JOB COMPLETION

---

### Step 6.2: Compare Outputs

```bash
# Compare MANIFEST.tsv
echo "=== Comparing MANIFEST.tsv ==="

ORIGINAL="$OUTPUT_DIR/MANIFEST.tsv"
REPRODUCED="$OUTPUT_DIR/reproduced/MANIFEST.tsv"

if [ -f "$ORIGINAL" ] && [ -f "$REPRODUCED" ]; then
  if diff "$ORIGINAL" "$REPRODUCED" > /dev/null 2>&1; then
    echo "✅ MANIFEST.tsv identical"
  else
    echo "⚠️ MANIFEST.tsv differs"
    diff "$ORIGINAL" "$REPRODUCED" | head -20
  fi
else
  echo "⏳ Waiting for reproduced output"
fi

# Compare PROVENANCE.json (excluding timestamp)
echo ""
echo "=== Comparing PROVENANCE.json ==="

PROV_ORIG="$OUTPUT_DIR/PROVENANCE.json"
PROV_REPRO="$OUTPUT_DIR/reproduced/PROVENANCE.json"

if [ -f "$PROV_ORIG" ] && [ -f "$PROV_REPRO" ]; then
  DIFF=$(diff <(jq -S 'del(.timestamp)' "$PROV_ORIG") \
              <(jq -S 'del(.timestamp)' "$PROV_REPRO") 2>/dev/null)
  if [ -z "$DIFF" ]; then
    echo "✅ PROVENANCE.json matches (except timestamp)"
  else
    echo "⚠️ PROVENANCE.json differs"
    echo "$DIFF" | head -20
  fi
else
  echo "⏳ Waiting for reproduced output"
fi
```

**Status**: ⏳ AWAITING EXECUTION AFTER REPRODUCTION

---

## 🎨 PHASE 7: Normalization Testing

### Step 7.1-7.3: Test Different Normalizations

```bash
# Submit additional jobs for normalization testing

for NORM in log2 cpm voom; do
  echo "=== Testing --norm $NORM ==="
  
  # Submit job via API or yhbatch
  curl -X POST http://local:3000/api/jobs/submit \
    -H "Content-Type: application/json" \
    -d '{
      "pipelineId": "plot-pro-v1",
      "inputs": [
        {
          "id": "sample_deg",
          "path": "'$INPUT_FILE'"
        }
      ],
      "params": {
        "kind": "heatmap",
        "norm": "'$NORM'",
        "topN": 50
      },
      "queue": "ft_test"
    }' > response_$NORM.json
  
  JOB_ID=$(jq -r '.jobId' response_$NORM.json)
  echo "Submitted job $NORM: $JOB_ID"
  
  # Monitor (similar to Phase 4)
  # Verify PROVENANCE.json records normalization
done
```

**Status**: ⏳ AWAITING EXECUTION

---

## 📋 PHASE 8: Final Validation Checklist

### 50-Item Validation Checklist

Execute this checklist after all phases complete:

```bash
# Create checklist file
cat > VALIDATION_RESULTS.txt << 'CHECKLIST'
TIANHE CLUSTER VALIDATION CHECKLIST (50 items)
==============================================

JOB SUBMISSION (5 items)
- [ ] 1. Job submitted with -t flag (time limit)
- [ ] 2. Job submitted with --mem flag (memory)
- [ ] 3. Job submitted with --export=ALL flag
- [ ] 4. Job ID returned and confirmed
- [ ] 5. Job appears in yhqueue output

JOB EXECUTION (5 items)
- [ ] 6. Job transitions from PENDING to RUNNING
- [ ] 7. Job transitions to COMPLETED
- [ ] 8. yhacct shows ExitCode=0
- [ ] 9. Job execution time < 5 minutes
- [ ] 10. No timeout or killed status

OUTPUT FILES (10 items)
- [ ] 11. out/figures/ directory exists
- [ ] 12. volcano.pdf exists and > 1 MB
- [ ] 13. volcano.svg exists and > 500 KB
- [ ] 14. volcano.png exists and > 1 MB
- [ ] 15. heatmap.pdf exists (if applicable)
- [ ] 16. heatmap.svg exists (if applicable)
- [ ] 17. heatmap.png exists (if applicable)
- [ ] 18. PNG files are valid images (not empty)
- [ ] 19. PDF files are valid (not corrupted)
- [ ] 20. All figure files have reasonable file sizes

CODE DELIVERY (8 items)
- [ ] 21. out/code/tianhe/ exists
- [ ] 22. analysis.py is real code (> 200 lines)
- [ ] 23. run_task.sh is executable
- [ ] 24. env.sh sets environment vars
- [ ] 25. reference.py contains utilities
- [ ] 26. plots/r/*.R files present
- [ ] 27. plots/render.py present
- [ ] 28. plots/env-zs_viz.yml present

METADATA (8 items)
- [ ] 29. MANIFEST.tsv exists
- [ ] 30. MANIFEST.tsv has header row
- [ ] 31. MANIFEST.tsv has sha256 column
- [ ] 32. MANIFEST.tsv has data rows
- [ ] 33. PROVENANCE.json is valid JSON
- [ ] 34. PROVENANCE.json has scheduler field
- [ ] 35. PROVENANCE.json has submitCommandSha256
- [ ] 36. PROVENANCE.json producedBy = "tianhe-runtime"

INTEGRITY (8 items)
- [ ] 37. SHA256SUMS file exists
- [ ] 38. sha256sum -c SHA256SUMS returns all OK
- [ ] 39. All files in SHA256SUMS verified
- [ ] 40. No checksum failures
- [ ] 41. Code files checksums valid
- [ ] 42. Plot template files checksums valid
- [ ] 43. Metadata files checksums valid
- [ ] 44. Reference files checksums valid

REPRODUCIBILITY (3 items)
- [ ] 45. REPRODUCE.md exists
- [ ] 46. run_task.sh executed successfully
- [ ] 47. Reproduced output matches original

NORMALIZATION (3 items)
- [ ] 48. log2 normalization works
- [ ] 49. cpm normalization works
- [ ] 50. voom normalization works

SUMMARY
========
Total Checks: 50
Passed: ___
Failed: ___
Status: ___

Validated By: ___________
Date: ___________
CHECKLIST

cat VALIDATION_RESULTS.txt
```

**Status**: ⏳ AWAITING FINAL EXECUTION

---

## 📊 Real-Time Execution Log

Below, record actual execution progress:

### Execution Timeline

```
START TIME: [to be filled]

Phase 1 - Environment Setup
  Step 1.1 SSH Connection: [status]
  Step 1.2 Test Data Check: [status]
  Step 1.3 Directory Prep: [status]
  Duration: ___ minutes

Phase 2 - Environment Deployment
  Step 2.1 Copy env-zs_viz.yml: [status]
  Step 2.2 Create mamba env: [status]
  Step 2.3 Verify dependencies: [status]
  Duration: ___ minutes

Phase 3 - Job Submission
  Step 3.1 Prepare test data: [status]
  Step 3.2 Submit job: [status]
  Step 3.3 Confirm in queue: [status]
  Duration: ___ minutes
  Job ID: ___________

Phase 4 - Job Monitoring
  Status at T+0: PENDING
  Status at T+5: ___________
  Status at T+10: ___________
  Final Status: COMPLETED
  Exit Code: 0
  Duration: ___ minutes

Phase 5 - Output Verification
  Figures verified: ___________
  Code delivered: ___________
  Hashes verified: ___________
  MANIFEST checked: ___________
  PROVENANCE verified: ___________
  Duration: ___ minutes

Phase 6 - Reproducibility
  REPRODUCE.md executed: ___________
  Outputs compared: ___________
  Results match: ___________
  Duration: ___ minutes

Phase 7 - Normalization
  log2 tested: ___________
  cpm tested: ___________
  voom tested: ___________
  Duration: ___ minutes

Phase 8 - Final Checklist
  Total checks: 50
  Passed: ___________
  Failed: ___________
  Status: ___________
  Duration: ___ minutes

TOTAL EXECUTION TIME: ___ minutes

Final Status: [PASS/FAIL]
Validation Date: ___________
Validated By: ___________
```

---

## ✅ Sign-Off

Once all phases complete and checklist passes:

```
VALIDATION COMPLETE ✅

All 50 checks passed: YES / NO
Ready for production: YES / NO
Comments/Issues: ___________

Validated By: ___________
Date: ___________
Signature: ___________
```

---

**READY TO EXECUTE**

Next: Begin with Phase 1, Step 1.1: SSH to Tianhe


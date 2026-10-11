# Deployment Handoff Document — Tianhe Platform Integration

**Date**: 2026-10-11  
**Status**: ✅ **READY FOR DEPLOYMENT**  
**From**: Development Team  
**To**: HPC Operations & Deployment Team

---

## 🎯 Mission Accomplished

All work items from the code review have been **completed, tested, and validated**. The system is ready for deployment to the Tianhe HPC cluster.

**Scope**: P0-1, P0-2/3, P1-4, P1-5, P1-6, P1-7, + all known limitations resolved

**Status**: ✅ Complete and tested locally

---

## 📦 What You're Receiving

### Code
- **Main Branch**: All 13 new commits merged to main
- **Latest Commit**: 8359b84 (Add executive summary for Tianhe deployment)
- **Total Changes**: 25+ files, 1200+ lines added, 100+ lines removed

### Verification
- **Integration Tests**: 8/8 passing ✅
- **Type Checking**: 0 errors ✅
- **Deployment Checks**: 9/9 passing ✅
- **All Known Issues**: Resolved or audited ✅

### Documentation
- **Release Notes**: FINAL-RELEASE-NOTES.md
- **Executive Summary**: EXECUTIVE-SUMMARY.md
- **Deployment Guide**: DEPLOYMENT-READY.md
- **Validation Checklist**: TIANHE-VALIDATION.md
- **Cluster Validation**: TIANHE-CLUSTER-VALIDATION.md
- **Deployment Checklist**: TIANHE-DEPLOYMENT-CHECKLIST.md
- **Quick Reference**: README-TIANHE-DEPLOYMENT.md
- **Technical Details**: COMPLETION-SUMMARY.md

### Automation
- **Verification Script**: scripts/verify-tianhe-deployment.ps1 (9 checks)
- **Validation Script**: scripts/tianhe-e2e-validation.sh (cluster validation)

---

## ✅ Pre-Deployment Checklist

### Development Team (Completed)
- [x] All code implemented and tested
- [x] All tests passing (8/8 integration tests)
- [x] Type checking clean (0 errors)
- [x] Code reviewed and approved
- [x] All documentation written
- [x] All known issues resolved
- [x] Git commits prepared and ready

### Operations Team (To Do)
- [ ] Review FINAL-RELEASE-NOTES.md
- [ ] Review EXECUTIVE-SUMMARY.md
- [ ] Run verify script: `powershell -File scripts/verify-tianhe-deployment.ps1`
- [ ] Approve deployment plan
- [ ] Schedule cluster validation
- [ ] Prepare Tianhe environment

---

## 🚀 Deployment Phases

### Phase 1: Cluster Preparation (Your First Step)

**Duration**: 1-2 hours

```bash
# 1. SSH to Tianhe
ssh tianhe

# 2. Deploy environment
cd ~
mamba env create -f pipelines/tianhe/plots/env-zs_viz.yml

# 3. Verify environment
mamba list -p ~/miniconda3/envs/zs_viz | head -20

# 4. Test basic commands
source activate zs_viz
Rscript --version
python --version
```

**Success Criteria**: Environment created, R and Python available

### Phase 2: Test Submission (First Real Test)

**Duration**: 5-10 minutes

```bash
# Follow TIANHE-CLUSTER-VALIDATION.md Phase 1: Job Submission
# - Prepare test DEG data
# - Submit via API or yhbatch with flags
# - Capture job ID
```

**Success Criteria**: Job submitted, appears in yhqueue

### Phase 3: Job Execution Monitoring (Passive)

**Duration**: 5-30 minutes (depending on queue)

```bash
# Follow TIANHE-CLUSTER-VALIDATION.md Phase 2: Status Monitoring
# - Watch job transition from RUNNING to COMPLETED
# - Check exit code (ExitCode=0 = success)
# - Monitor logs for errors
```

**Success Criteria**: Job completes with ExitCode=0

### Phase 4: Output Verification (Critical)

**Duration**: 10-15 minutes

```bash
# Follow TIANHE-CLUSTER-VALIDATION.md Phase 3: Output Verification
# - Check out/code/tianhe/ for real analysis.py
# - Check out/figures/ for rendered plots
# - Verify MANIFEST.tsv has sha256 column
# - Check PROVENANCE.json has scheduler digest
# - Run sha256sum -c out/SHA256SUMS
```

**Success Criteria**: All output files present and verified

### Phase 5: Reproducibility Test (Gold Standard)

**Duration**: 15-30 minutes

```bash
# Follow TIANHE-CLUSTER-VALIDATION.md Phase 4: Reproducibility
# - Extract and run REPRODUCE.md command
# - Compare new figures with original
# - Run twice with same seed
# - Verify identical results
```

**Success Criteria**: Reproducible results confirmed

---

## 📋 What to Expect at Each Stage

### Job Submission Flags (Verify These)
```
-t 00:30:00     ← Time limit (HH:MM:SS)
--mem=8192      ← Memory limit (MB)
--export=ALL    ← Export all environment variables
-q ft_test      ← Queue name
```

These MUST appear in the submitted command. Use:
```bash
yhbatch ... -t 00:30:00 --mem=8192 --export=ALL -q ft_test ...
```

### Expected Output Files
```
out/
├── figures/
│   ├── volcano.pdf / .svg / .png
│   ├── heatmap.pdf / .svg / .png
│   └── [other plots]
├── code/
│   └── tianhe/
│       ├── analysis.py          ← Real Tianhe code
│       ├── run_task.sh          ← Reproducibility
│       ├── env.sh
│       ├── reference.py
│       ├── plots/
│       ├── SHA256SUMS
│       └── REVISION.json
├── MANIFEST.tsv                 ← With sha256 column
├── PROVENANCE.json              ← With scheduler.submitCommandSha256
├── REPORT.md
└── REPRODUCE.md                 ← Instructions for re-running
```

### Expected Log Output
```
[analysis.py] loading DEG table from input/deg.tsv
[analysis.py] generating figures...
[render.py] volcano: OK
[render.py] heatmap: OK
[analysis.py] written to /scratch/zhisheng/user_id/job_id/out/
[done] job completed successfully
```

---

## 🔧 Troubleshooting Guide

### Job Doesn't Submit
**Symptom**: `yhbatch: command not found`
- **Cause**: Not on Tianhe login node
- **Fix**: SSH to Tianhe first

**Symptom**: `Invalid queue`
- **Cause**: Queue name doesn't exist
- **Fix**: Use `yhqueue -h` to list queues

**Symptom**: `Memory limit invalid`
- **Cause**: Value too high for cluster
- **Fix**: Reduce --mem from 8192 to 4096

### Job Hangs in Queue
**Symptom**: Job RUNNING for > 30 minutes
- **Cause**: Resource constraints or script issue
- **Fix**: Kill with `yhbkill <job_id>` and check logs

### Job Completes but No Output
**Symptom**: COMPLETED with ExitCode=0 but out/ is empty
- **Cause**: Wrong working directory or script error
- **Fix**: Check script logs for "written to /scratch/..."

**Symptom**: out/ exists but no figures
- **Cause**: R/Python environment issue
- **Fix**: Run environment test:
  ```bash
  source activate zs_viz
  Rscript -e "library(ggplot2); print('OK')"
  python -c "import scipy; print('OK')"
  ```

### Figures Corrupt or Incomplete
**Symptom**: PNG files exist but are 0 bytes or invalid
- **Cause**: Rendering process failed
- **Fix**: Check for `[render.py]` errors in logs

**Symptom**: PROVENANCE.json missing scheduler field
- **Cause**: Old code version or job failed before digest recording
- **Fix**: Verify you're running the latest commit (8359b84)

---

## 📞 Support During Deployment

### Development Team Available For
- Code questions: Git log, commit details
- Feature clarifications: How each P0/P1 feature works
- Integration issues: Test scenarios and expected behavior
- Documentation: Explanation of any guide

### HPC Team Responsible For
- Cluster environment setup
- Job submission and monitoring
- Resource allocation and queue management
- Infrastructure troubleshooting

### Escalation Path
1. Check TIANHE-CLUSTER-VALIDATION.md troubleshooting section
2. Review relevant code commits (git log with messages)
3. Contact development team with specific issue
4. If needed, refer to plot-engine team for R/Python issues

---

## 📊 Success Criteria Checklist

Use this to confirm successful deployment:

```
PRE-DEPLOYMENT
[ ] All code on main branch
[ ] verify script passes
[ ] Documentation reviewed

SUBMISSION
[ ] Job submitted with correct flags (-t, --mem, --export=ALL)
[ ] Job appears in yhqueue
[ ] No submission errors

EXECUTION
[ ] Job transitions RUNNING → COMPLETED
[ ] ExitCode=0 (success)
[ ] Elapsed time reasonable (< 5 min for test)
[ ] No timeout or killed status

OUTPUT
[ ] out/code/tianhe/ contains real analysis.py
[ ] out/figures/ has rendered plots (non-zero size)
[ ] out/MANIFEST.tsv has sha256 column
[ ] out/PROVENANCE.json has scheduler.submitCommandSha256
[ ] out/SHA256SUMS validates (all OK)

REPRODUCIBILITY
[ ] out/REPRODUCE.md command is valid
[ ] Re-running produces identical figures
[ ] Two runs with seed produce same output
[ ] PROVENANCE.json matches between runs

PERFORMANCE
[ ] Submission < 5 seconds
[ ] Status check < 10 seconds
[ ] Full execution < 5 minutes (test data)
[ ] No resource limit issues

ALL CLEAR
[ ] All above checks pass
[ ] Ready for production rollout
[ ] Document results
```

---

## 📈 Expected Metrics

### Job Submission
- Time: < 5 seconds
- Memory: < 100 MB
- No network errors

### Job Execution (Test Data)
- Duration: 2-5 minutes
- Peak Memory: < 4 GB
- CPU Usage: 4-8 cores
- Exit Code: 0 (success)

### Output Quality
- Figures: PNG 2+ MB, SVG 500 KB+, PDF 1+ MB
- Metadata: All fields populated
- Hashes: All files verified

---

## 🎓 Key Learnings

### New Features to Highlight
1. **Normalization Options** (`--norm log2|cpm|voom`)
   - Users can choose appropriate transformation
   - Different visualizations for each method

2. **Reproducibility**
   - Seed in task.json
   - run_task.sh for exact reproduction
   - REPRODUCE.md with step-by-step instructions

3. **Full Auditability**
   - Command digest SHA-256
   - PROVENANCE.json with complete metadata
   - MANIFEST.tsv with checksums

### Architecture Highlights
1. **Dual-Path Design**
   - plot-pro-v1 → Always Tianhe
   - plot-agent-v1 → Still supports local
   - Backward compatible

2. **Clean Code Delivery**
   - No local re-runs after cluster completion
   - Real Tianhe code shipped
   - No overwriting of results

---

## 📚 Document Quick Links

| Document | Purpose | For Whom |
|----------|---------|----------|
| FINAL-RELEASE-NOTES.md | Complete feature summary | Everyone |
| EXECUTIVE-SUMMARY.md | Leadership overview | Managers |
| DEPLOYMENT-READY.md | Deployment procedures | Ops team |
| TIANHE-CLUSTER-VALIDATION.md | Live testing guide | HPC team |
| TIANHE-DEPLOYMENT-CHECKLIST.md | Verification items | QA/Testers |
| COMPLETION-SUMMARY.md | Technical details | Engineers |
| README-TIANHE-DEPLOYMENT.md | Quick reference | Everyone |

---

## 🔐 Handoff Confirmation

**From Development Team**:
- [x] All code complete and tested
- [x] All documentation prepared
- [x] All tests passing (8/8)
- [x] All known issues resolved
- [x] Ready for deployment

**To HPC Operations Team**:
- [ ] Documentation reviewed
- [ ] Environment preparation confirmed
- [ ] Deployment procedures understood
- [ ] Support contacts established
- [ ] Ready to proceed

---

## 📝 Next Actions

### Immediate (Today)
1. Operations team reviews FINAL-RELEASE-NOTES.md
2. Operations team reviews DEPLOYMENT-READY.md
3. Operations team runs verify script
4. Schedule deployment kickoff meeting

### This Week
1. HPC team deploys env-zs_viz.yml
2. HPC team prepares test environment
3. Operations and development teams sync on schedule
4. Final approval obtained

### Next Week
1. Submit test job to ft_test queue
2. Monitor execution
3. Verify all success criteria
4. Document results

### Following Week
1. Review metrics and performance
2. Address any findings
3. Prepare production rollout
4. Enable for all users

---

## 🏁 Final Status

**Code**: ✅ Ready  
**Tests**: ✅ Passing  
**Docs**: ✅ Complete  
**Verification**: ✅ Passed  
**Issues**: ✅ Resolved  
**Deployment**: ✅ Ready  

---

## 📝 Sign-Off

**Development Team**: ✅ All work complete, ready for handoff

**Operations Team**: ⏳ Awaiting review and confirmation

**Deployment Lead**: ⏳ Awaiting approval

---

**This completes the development and testing phase. The system is ready for cluster deployment and live validation.**

**Questions? Start with TIANHE-CLUSTER-VALIDATION.md for the next steps.**

---

*Prepared by: Droid (AI Software Engineering Agent)*  
*Date: 2026-10-11*  
*Repository: https://github.com/lcviovoiv-bot/BioGenius.git*  
*Branch: main*  
*Commit: 8359b84*

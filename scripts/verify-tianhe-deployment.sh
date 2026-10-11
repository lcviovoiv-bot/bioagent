#!/bin/bash
# Verify Tianhe deployment prerequisites are in place
# Usage: bash scripts/verify-tianhe-deployment.sh
# Exit 0: all checks pass
# Exit 1+: missing prerequisites

set -e

echo "=== Tianhe Deployment Verification ==="
echo ""

FAILED=0

# Check 1: plot-pro-v1 in catalog
echo -n "[1/9] plot-pro-v1 marked requiresTianhe... "
if grep -q 'id.*"plot-pro-v1".*requiresTianhe.*"tianhe"' src/lib/pipelines/catalog.ts; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 2: plot-pro-v1 in HEAVY_TIANHE ids
echo -n "[2/9] plot-pro-v1 in HEAVY_TIANHE list... "
if grep -q "HEAVY_TIANHE" src/lib/pipelines/real/ids.ts | grep -q "plot-pro-v1"; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 3: env-zs_viz.yml exists
echo -n "[3/9] env-zs_viz.yml created... "
if [[ -f pipelines/tianhe/plots/env-zs_viz.yml ]]; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 4: MANIFEST.tsv has sha256 column
echo -n "[4/9] analysis.py MANIFEST.tsv sha256 column... "
if grep -q 'id.*path.*kind.*bytes.*sha256' pipelines/tianhe/analysis.py; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 5: parseYhacctRows function exists
echo -n "[5/9] parseYhacctRows gateway function... "
if grep -q "export function parseYhacctRows" src/lib/hpc/gateway.ts; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 6: yhbatchCommandDigest function exists
echo -n "[6/9] yhbatchCommandDigest function... "
if grep -q "export function yhbatchCommandDigest" src/lib/hpc/tianhe.ts; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 7: Command digest in PROVENANCE
echo -n "[7/9] PROVENANCE.json scheduler field... "
if grep -q "submitCommandSha256" src/lib/hpc/jobs.ts; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 8: figureTaskParams export
echo -n "[8/9] figureTaskParams export... "
if grep -q "export.*figureTaskParams" src/lib/plan/analysis-script.ts; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

# Check 9: Integration tests
echo -n "[9/9] Tianhe integration tests... "
if [[ -f tests/tianhe-integration.test.ts ]]; then
  echo "✓"
else
  echo "✗ NOT FOUND"
  FAILED=$((FAILED + 1))
fi

echo ""
echo "=== Summary ==="
if [[ $FAILED -eq 0 ]]; then
  echo "✓ All 9 checks passed. Tianhe deployment is ready."
  exit 0
else
  echo "✗ $FAILED check(s) failed. Missing prerequisites for Tianhe deployment."
  exit 1
fi

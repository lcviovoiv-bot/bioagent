# Verify Tianhe deployment prerequisites are in place
# Usage: .\scripts\verify-tianhe-deployment.ps1

Write-Host "=== Tianhe Deployment Verification ===" -ForegroundColor Cyan
Write-Host ""

$Failed = 0

# Check 1: plot-pro-v1 in catalog
Write-Host -NoNewline "[1/9] plot-pro-v1 marked requiresTianhe... "
$content = Get-Content src/lib/pipelines/catalog.ts -Raw
if ($content -match 'requiresTianhe.*tianhe') {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 2: plot-pro-v1 in HEAVY_TIANHE ids
Write-Host -NoNewline "[2/9] plot-pro-v1 in HEAVY_TIANHE list... "
$content = Get-Content src/lib/pipelines/real/ids.ts -Raw
if ($content -match '"plot-pro-v1"' -and $content -match 'HEAVY_TIANHE') {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 3: env-zs_viz.yml exists
Write-Host -NoNewline "[3/9] env-zs_viz.yml created... "
if (Test-Path pipelines/tianhe/plots/env-zs_viz.yml) {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 4: MANIFEST.tsv has sha256 column
Write-Host -NoNewline "[4/9] MANIFEST.tsv sha256 column... "
$content = Get-Content pipelines/tianhe/analysis.py -Raw
if ($content -match 'sha256') {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 5: parseYhacctRows function
Write-Host -NoNewline "[5/9] parseYhacctRows gateway... "
$content = Get-Content src/lib/hpc/gateway.ts -Raw
if ($content -match "parseYhacctRows") {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 6: yhbatchCommandDigest function
Write-Host -NoNewline "[6/9] yhbatchCommandDigest function... "
$content = Get-Content src/lib/hpc/tianhe.ts -Raw
if ($content -match "yhbatchCommandDigest") {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 7: Command digest in PROVENANCE
Write-Host -NoNewline "[7/9] PROVENANCE scheduler field... "
$content = Get-Content src/lib/hpc/jobs.ts -Raw
if ($content -match "submitCommandSha256") {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 8: figureTaskParams export
Write-Host -NoNewline "[8/9] figureTaskParams export... "
$content = Get-Content src/lib/plan/analysis-script.ts -Raw
if ($content -match "figureTaskParams") {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

# Check 9: Integration tests
Write-Host -NoNewline "[9/9] Tianhe integration tests... "
if (Test-Path tests/tianhe-integration.test.ts) {
  Write-Host "OK" -ForegroundColor Green
} else {
  Write-Host "MISSING" -ForegroundColor Red
  $Failed += 1
}

Write-Host ""
Write-Host "=== Summary ===" -ForegroundColor Cyan
if ($Failed -eq 0) {
  Write-Host "All 9 checks passed. Tianhe deployment is ready." -ForegroundColor Green
  exit 0
} else {
  Write-Host "$Failed checks failed. Review prerequisites." -ForegroundColor Red
  exit 1
}

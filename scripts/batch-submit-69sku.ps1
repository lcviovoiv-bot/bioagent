# Tianhe 69-SKU batch: register hpc:// dataset objects per sample, draft a plan
# binding them, confirm -> queued job on the hpc-agent adapter.
# App-side MAX_RUNNING_PER_USER caps live jobs; 429 answers are retried.
$ErrorActionPreference = "Stop"
$base = "http://localhost:43127"
$jar = "$env:TEMP\th-jar.txt"
$clusterRoot = "/vol8/home/hnyy_lc/zhisheng-test/input"

Set-Content -Path "$env:TEMP\th-login.json" -Value '{"phone":"13800138000","password":"demo1234"}' -Encoding ascii
$login = curl.exe -s -c $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-login.json" "$base/api/auth/login" | ConvertFrom-Json
if (-not $login.user) { "LOGIN_FAILED"; exit 1 }
"LOGIN_OK id=$($login.user.id)"

$runDirs = Get-ChildItem "C:\Users\DELL\Desktop\biogenius-batch-data\69SKU" -Directory
"RUNS_FOUND=$($runDirs.Count)"

# Resume support: already-submitted runs are recorded one per line (run<tab>jobId).
$submittedFile = "$env:TEMP\th-submitted.txt"
$done = @{}
if (Test-Path $submittedFile) {
  foreach ($line in Get-Content $submittedFile) { $p = $line -split "`t"; if ($p.Count -eq 2) { $done[$p[0]] = $p[1] } }
}
"DONE_ALREADY=$($done.Count)"

$results = New-Object System.Collections.Generic.List[object]
foreach ($dir in $runDirs) {
  $run = $dir.Name
  if ($results | Where-Object { $_.run -eq $run }) { continue }
  if ($done.ContainsKey($run)) {
    "SKIP $run already=$($done[$run])"
    $results.Add([pscustomobject]@{ run = $run; jobId = $done[$run]; status = "submitted" })
    continue
  }

  $objIds = @()
  foreach ($pair in @(@("R1", "_R1.fastq.gz"), @("R2", "_R2.fastq.gz"))) {
    $p = "$clusterRoot/$run/$run$($pair[1])"
    Set-Content -Path "$env:TEMP\th-reg.json" -Value ("{`"path`":`"$p`",`"name`":`"$run$($pair[1])`",`"datasetName`":`"69sku-batch`"}") -Encoding ascii
    $reg = $null
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
      $reg = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-reg.json" "$base/api/datasets" | ConvertFrom-Json
      if ($reg.object) { break }
      Start-Sleep -Seconds (3 * ($attempt + 1))
    }
    if (-not $reg.object) { "REG_FAILED ${run}: $($reg.error)"; continue }
    $objIds += $reg.object.id
  }
  if ($objIds.Count -ne 2) { $results.Add([pscustomobject]@{ run = $run; jobId = ""; status = "reg_failed" }); continue }

  $objs = $objIds | ForEach-Object { "`"$_`"" }
  $params = "{`"datasetObjectIds`":[$($objs -join ',')]}"
  Set-Content -Path "$env:TEMP\th-draft.json" -Value ("{`"pipelineId`":`"bulk-rnaseq-fastq-v1`",`"params`":$params}") -Encoding ascii
  $dj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-draft.json" "$base/api/plans" | ConvertFrom-Json
  if (-not $dj.plan) { "DRAFT_FAILED ${run}: $($dj.error)"; $results.Add([pscustomobject]@{ run = $run; jobId = ""; status = "draft_failed" }); continue }

  Set-Content -Path "$env:TEMP\th-confirm.json" -Value '{"useDemoData":false}' -Encoding ascii
  $cj = $null
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $cj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-confirm.json" "$base/api/plans/$($dj.plan.id)/confirm" | ConvertFrom-Json
    if ($cj.job) { break }
    if ($cj.error -match "上限") { Start-Sleep -Seconds 15; continue }  # running cap: wait for a slot
    break
  }
  if ($cj.job) {
    "SUBMITTED $run job=$($cj.job.id) status=$($cj.job.status)"
    Add-Content -LiteralPath $submittedFile -Value "$run`t$($cj.job.id)" -Encoding ascii
    $results.Add([pscustomobject]@{ run = $run; jobId = $cj.job.id; status = $cj.job.status })
  } else {
    "CONFIRM_FAILED ${run}: $($cj.error)"
    $results.Add([pscustomobject]@{ run = $run; jobId = ""; status = "confirm_failed: $($cj.error)" })
  }
}

$results | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath "$env:TEMP\th-batch-results.json" -Encoding ascii
"BATCH_SUBMIT_COMPLETE ok=$(@($results | Where-Object { $_.jobId }).Count)/69"

# One-run share:// channel validation: submit SRR9622728 (>8MB artifacts).
$ErrorActionPreference = "Stop"
$base = "http://localhost:43127"
$jar = "$env:TEMP\th-jar.txt"
$run = "SRR9622728"
$clusterRoot = "/vol8/home/hnyy_lc/zhisheng-test/input"

Set-Content -Path "$env:TEMP\th-login.json" -Value '{"phone":"13800138000","password":"demo1234"}' -Encoding ascii
$login = curl.exe -s -c $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-login.json" "$base/api/auth/login" | ConvertFrom-Json
if (-not $login.user) { "LOGIN_FAILED"; exit 1 }

$objIds = @()
foreach ($suffix in @("_R1.fastq.gz", "_R2.fastq.gz")) {
  $p = "$clusterRoot/$run/$run$suffix"
  Set-Content -Path "$env:TEMP\th-reg.json" -Value ("{`"path`":`"$p`",`"name`":`"$run$suffix`",`"datasetName`":`"share-channel-test`"}") -Encoding ascii
  $reg = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-reg.json" "$base/api/datasets" | ConvertFrom-Json
  if (-not $reg.object) { "REG_FAILED: $($reg.error)"; exit 1 }
  $objIds += $reg.object.id
}
$objs = $objIds | ForEach-Object { "`"$_`"" }
$params = "{`"datasetObjectIds`":[$($objs -join ',')]}"
Set-Content -Path "$env:TEMP\th-draft.json" -Value ("{`"pipelineId`":`"bulk-rnaseq-fastq-v1`",`"params`":$params}") -Encoding ascii
$dj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-draft.json" "$base/api/plans" | ConvertFrom-Json
if (-not $dj.plan) { "DRAFT_FAILED: $($dj.error)"; exit 1 }
Set-Content -Path "$env:TEMP\th-confirm.json" -Value '{"useDemoData":false}' -Encoding ascii
$cj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-confirm.json" "$base/api/plans/$($dj.plan.id)/confirm" | ConvertFrom-Json
if (-not $cj.job) { "CONFIRM_FAILED: $($cj.error)"; exit 1 }
"JOB_CREATED id=$($cj.job.id) status=$($cj.job.status)"
Set-Content -LiteralPath "$env:TEMP\th-share-test-job.txt" -Value $cj.job.id -Encoding ascii

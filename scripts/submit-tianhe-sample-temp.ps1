$ErrorActionPreference = "Stop"
$base = "http://localhost:43127"
$jar = "$env:TEMP\th-jar.txt"
Remove-Item $jar -Force -ErrorAction SilentlyContinue

Set-Content -Path "$env:TEMP\th-login.json" -Value '{"phone":"13800138000","password":"demo1234"}' -Encoding ascii
Set-Content -Path "$env:TEMP\th-confirm.json" -Value '{"useDemoData":false}' -Encoding ascii

# 1. login
$login = curl.exe -s -c $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-login.json" "$base/api/auth/login" | ConvertFrom-Json
if (-not $login.user) { "LOGIN_FAILED: $login"; exit 1 }
"LOGIN_OK id=$($login.user.id)"

# 2. register the cluster-side fastq paths as dataset objects (hpc:// URIs)
$objIds = @()
foreach ($f in @("demo_R1.fastq.gz", "demo_R2.fastq.gz")) {
  $p = "/vol8/home/hnyy_lc/zhisheng-test/input/$f"
  Set-Content -Path "$env:TEMP\th-reg.json" -Value ("{`"path`":`"$p`",`"name`":`"$f`",`"datasetName`":`"tianhe-smoke`"}") -Encoding ascii
  $reg = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-reg.json" "$base/api/datasets" | ConvertFrom-Json
  if (-not $reg.object) { "REG_FAILED ${f}: $reg"; exit 1 }
  $objIds += $reg.object.id
  "REGISTERED $f uri=$($reg.object.uri) kind=$($reg.object.kind) id=$($reg.object.id)"
}

# 3. draft with datasetObjectIds bound
$objs = $objIds | ForEach-Object { "`"$_`"" }
$params = "{`"datasetObjectIds`":[$($objs -join ',')]}"
Set-Content -Path "$env:TEMP\th-draft.json" -Value ("{`"pipelineId`":`"bulk-rnaseq-fastq-v1`",`"params`":$params}") -Encoding ascii
$dj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-draft.json" "$base/api/plans" | ConvertFrom-Json
if (-not $dj.plan) { "DRAFT_FAILED: $dj"; exit 1 }
"PLAN_DRAFTED id=$($dj.plan.id) estimateFen=$($dj.plan.estimateFen)"

# 4. confirm -> queued job on the hpc-agent adapter
$cj = curl.exe -s -b $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-confirm.json" "$base/api/plans/$($dj.plan.id)/confirm" | ConvertFrom-Json
if (-not $cj.job) { "CONFIRM_FAILED: $cj"; exit 1 }
"JOB_CREATED id=$($cj.job.id) status=$($cj.job.status) adapter=$($cj.job.adapter)"

Set-Content -Path "$env:TEMP\th-jobid.txt" -Value $cj.job.id -Encoding ascii

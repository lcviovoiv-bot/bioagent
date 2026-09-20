# Aggregate status for every job recorded in the batch submitted-list.
$ErrorActionPreference = "Stop"
$base = "http://localhost:43127"
$jar = "$env:TEMP\th-jar.txt"
$submittedFile = "$env:TEMP\th-submitted.txt"
$outFile = "$env:TEMP\th-batch-status.csv"

Set-Content -Path "$env:TEMP\th-login.json" -Value '{"phone":"13800138000","password":"demo1234"}' -Encoding ascii
$login = curl.exe -s -c $jar -H "Content-Type: application/json" -d "@$env:TEMP\th-login.json" "$base/api/auth/login" | ConvertFrom-Json
if (-not $login.user) { "LOGIN_FAILED"; exit 1 }

$rows = New-Object System.Collections.Generic.List[string]
foreach ($line in (Get-Content $submittedFile)) {
  $p = $line -split "`t"
  if ($p.Count -ne 2) { continue }
  $run = $p[0]; $jobId = $p[1]
  $st = curl.exe -s -b $jar "$base/api/jobs/$jobId" | ConvertFrom-Json
  $status = $st.job.status
  $ext = $st.job.externalId
  $err = ($st.job.error -replace "`t", " ")
  $rows.Add("$run`t$jobId`t$status`t$ext`t$err")
}
$rows | Set-Content -LiteralPath $outFile -Encoding ascii

$groups = $rows | ForEach-Object { ($_ -split "`t")[2] } | Group-Object | Sort-Object Count -Descending
"TOTAL=$($rows.Count) " + (($groups | ForEach-Object { "$($_.Name)=$($_.Count)" }) -join " ")
if ($groups | Where-Object { $_.Name -eq "failed" }) {
  "FAILED_RUNS:"
  $rows | Where-Object { ($_ -split "`t")[2] -eq "failed" }
}

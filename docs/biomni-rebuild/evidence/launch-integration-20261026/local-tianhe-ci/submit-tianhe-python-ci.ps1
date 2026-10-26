param(
  [Parameter(Mandatory=$true)][string]$Archive,
  [Parameter(Mandatory=$true)][ValidatePattern('^(commit:[0-9a-fA-F]{40}|snapshot:[0-9a-fA-F]{64})$')][string]$SourceLabel,
  [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSha256,
  [ValidatePattern('^(-attempt[1-9][0-9]*)?$')][string]$RunSuffix = '',
  [string]$ReuseRemoteArchiveFrom = '',
  [string]$HostAlias = 'tianhe',
  [string]$OutputDirectory = 'E:\ResDomain\outputs\biomni-local-ci-20261026'
)
$ErrorActionPreference = 'Stop'
$ExpectedSha256 = $ExpectedSha256.ToLowerInvariant()
$actual = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $ExpectedSha256) { throw "Archive SHA-256 mismatch: expected $ExpectedSha256, got $actual" }

# The source archive hash makes each remote run directory unique, including dirty snapshots.
$remoteId = "$actual$RunSuffix"
$remoteRoot = "/vol8/home/hnyy_lc/biomni-local-ci-$remoteId"
$packageDir = Join-Path $OutputDirectory "package-$remoteId"
if (Test-Path -LiteralPath $packageDir) { throw "Local evidence directory already exists: $packageDir" }
New-Item -ItemType Directory -Path $packageDir | Out-Null
New-Item -ItemType Directory -Path (Join-Path $packageDir 'results') | Out-Null
$runner = Join-Path $OutputDirectory 'tianhe-python-ci-runner.py'
$template = Join-Path $OutputDirectory 'tianhe-python-ci-job.sh.template'
$jobScript = Join-Path $packageDir 'job.sh'
$jobText = (Get-Content -LiteralPath $template -Raw).Replace('@REMOTE_ID@', $remoteId).Replace('@ARCHIVE_SHA@', $actual).Replace('@SOURCE_LABEL@', $SourceLabel).Replace("`r`n", "`n")
[System.IO.File]::WriteAllText($jobScript, $jobText, [System.Text.UTF8Encoding]::new($false))

# BatchMode uses the configured SSH key and never prompts for a password.
$create = "mkdir -m 700 '$remoteRoot' && mkdir -m 700 '$remoteRoot/results' '$remoteRoot/source'"
& ssh -o BatchMode=yes $HostAlias $create
if ($LASTEXITCODE -ne 0) { throw "SSH failed or unique remote directory already exists: $remoteRoot" }
if ($ReuseRemoteArchiveFrom) {
  $priorRoot = "/vol8/home/hnyy_lc/biomni-local-ci-$actual"
  if ($ReuseRemoteArchiveFrom -ne $priorRoot) { throw "Refusing unexpected remote archive source: $ReuseRemoteArchiveFrom" }
  $copy = "cp --reflink=auto '$priorRoot/source.tar.gz' '$remoteRoot/source.tar.gz' && printf '%s  %s\n' '$actual' '$remoteRoot/source.tar.gz' | sha256sum -c -"
  & ssh -o BatchMode=yes $HostAlias $copy
  if ($LASTEXITCODE -ne 0) { throw 'Verified remote source archive copy failed' }
} else {
  & scp -o BatchMode=yes $Archive "${HostAlias}:${remoteRoot}/source.tar.gz"
  if ($LASTEXITCODE -ne 0) { throw 'Source archive upload failed' }
}
& scp -o BatchMode=yes $runner $jobScript "${HostAlias}:${remoteRoot}/"
if ($LASTEXITCODE -ne 0) { throw 'Runner/job upload failed' }
$verifyExtract = "printf '%s  %s\n' '$actual' '$remoteRoot/source.tar.gz' | sha256sum -c - && tar -xzf '$remoteRoot/source.tar.gz' --no-same-owner -C '$remoteRoot/source' && chmod 700 '$remoteRoot/job.sh'"
& ssh -o BatchMode=yes $HostAlias $verifyExtract
if ($LASTEXITCODE -ne 0) { throw 'Remote archive verification or extraction failed' }
$submission = (& ssh -o BatchMode=yes $HostAlias "sbatch '$remoteRoot/job.sh'" | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'sbatch failed' }
$record = [pscustomobject]@{
  source_label = $SourceLabel
  run_suffix = $RunSuffix
  archive_sha256 = $actual
  archive = (Resolve-Path -LiteralPath $Archive).Path
  remote_root = $remoteRoot
  submitted_at_utc = [DateTime]::UtcNow.ToString('o')
  slurm_response = $submission
  job_script = $jobScript
  runner = $runner
  runner_sha256 = (Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash.ToLowerInvariant()
  job_sha256 = (Get-FileHash -LiteralPath $jobScript -Algorithm SHA256).Hash.ToLowerInvariant()
}
$recordPath = Join-Path $packageDir 'submission.json'
$record | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $recordPath -Encoding utf8
Write-Output "Submitted: $submission"
Write-Output "Source label: $SourceLabel"
Write-Output "Archive SHA-256: $actual"
Write-Output "Remote directory: $remoteRoot"
Write-Output "Submission record: $recordPath"

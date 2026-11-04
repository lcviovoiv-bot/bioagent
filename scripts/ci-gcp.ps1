# CI on Windows. Runs on Windows PowerShell 5.1 and PowerShell 7+.
<#
.SYNOPSIS
    Run the BioGenius release gate on the GCP build host from Windows.

.DESCRIPTION
    Windows orchestrator for `scripts/ci-gcp-remote.sh`. It

      1. builds a manifest of the source tree and skips the upload when the
         remote stamp already matches (idempotent, no repeated 68 MB transfers),
      2. packs an excluded source tarball, scp's it to the build host and
         rsync's it into /opt/build/bg-src,
      3. lets the remote half decide whether `npm ci` is needed (sha256 stamp of
         package-lock.json), and
      4. runs the selected gate, then pulls summary.txt / failures.txt /
         results.tsv plus failing TAP logs back into outputs/ci/.

    Exit codes: 0 = gate passed, 1 = gate failed, 2 = infrastructure problem.

.PARAMETER Gate
    `curated` runs the suites listed in scripts/ci-gcp-suites.txt (missing files
    are skipped and recorded). `full` runs every tests/*.test.ts.

.PARAMETER Jobs
    Number of test files executed concurrently. 0 (default) means 1 for
    `curated` and 2 for `full` (matching --test-concurrency=2).

.PARAMETER ForceSync
    Re-upload the source even when the manifest stamp matches.

.PARAMETER SkipSync
    Do not touch the remote source tree; run against whatever is already there.

.PARAMETER WithBuild
    Also run `BIOGENIUS_RELEASE_WEBPACK=1 npm run build` before the tests.
    Turbopack cannot resolve `tw-animate-css` on Linux, so the Webpack path is
    forced.

.EXAMPLE
    pwsh scripts/ci-gcp.ps1 -Gate curated

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/ci-gcp.ps1 -Gate full
#>
[CmdletBinding()]
param(
    [ValidateSet('curated', 'full')]
    [string]$Gate = 'curated',

    [string]$HostName = '34.80.31.64',
    [string]$User = 'ubuntu',
    [string]$KeyPath = (Join-Path $HOME '.ssh\id_ed25519'),

    [string]$RemoteRoot = '/opt/build/bg-src',
    [string]$RemoteState = '/opt/build/ci-state',
    [string]$RemoteOutRoot = '/opt/build/ci-out',

    [string]$OutputDir = '',
    [int]$Jobs = 0,
    [int]$SuiteTimeoutSeconds = 900,

    [switch]$ForceSync,
    [switch]$SkipSync,
    [switch]$ForceNpmCi,
    [switch]$SkipNpmCi,
    [switch]$WithBuild
)

# Windows PowerShell 5.1 turns native stderr (scp/ssh progress) into error
# records; keep the preference permissive and fail through explicit exit-code
# checks and `throw` instead.
$ErrorActionPreference = 'Continue'
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
    $PSNativeCommandUseErrorActionPreference = $false
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$remote = "$User@$HostName"
$sshOptions = @(
    '-i', $KeyPath,
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=20',
    '-o', 'ConnectTimeout=20'
)
$scpOptions = @(
    '-i', $KeyPath,
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=20'
)

$startedAt = Get-Date
$runId = $startedAt.ToString('yyyyMMdd-HHmmss')
$runName = "$runId-$Gate"

function Write-Step([string]$Message) {
    Write-Host "[ci-gcp] $Message"
}

function Invoke-Remote {
    param([Parameter(Mandatory)][string]$Command, [switch]$AllowFailure)
    # Merge ssh's stderr into the host stream: Windows PowerShell 5.1 otherwise
    # wraps every remote log line in a red NativeCommandError record. stdout is
    # swallowed so the function returns only the exit code.
    $null = & ssh @sshOptions $remote $Command 2>&1 | ForEach-Object { Write-Host "$_" }
    $code = $LASTEXITCODE
    if ($code -ne 0 -and -not $AllowFailure) {
        throw "remote command failed (exit $code): $Command"
    }
    return $code
}

function Get-RemoteText {
    param([Parameter(Mandatory)][string]$Command)
    $output = & ssh @sshOptions $remote $Command 2>$null
    if ($LASTEXITCODE -ne 0) { return '' }
    return (($output | Out-String).Trim())
}

# Nested build/dependency directories are pruned at any depth. Top-level
# `blobs`, `docs`, `upstream`, `outputs` and `_ui_capture` are excluded simply
# by never being listed as archive roots; `docs` in particular must stay
# packaged when it lives under src/ (App Router routes depend on it).
#
# Two gates read inputs that used to be missing from the sync and therefore
# reported ENOENT instead of a real verdict: `check-public-brand.mjs` reads
# README.md, `check-reviewed-ci-coverage.mjs --strict` reads .github/workflows,
# and `check-sku-matrix.mjs` compares docs/sku-capability-matrix.md against the
# renderer. README.md and `.github` are roots below; the one `docs` file is
# listed in $sourceNestedFiles rather than pulling in the whole directory.
$skipDirectoryNames = @(
    'node_modules', '.next', '.git', 'coverage', '.turbo', '.cache', 'dist'
)
$skipFileNames = @('tsconfig.tsbuildinfo', 'next-env.d.ts', '.DS_Store', 'Thumbs.db')
# The CI runner itself is not a test input and is uploaded to ci-state
# separately; keeping it out of the source stamp means editing these scripts
# does not invalidate the remote tree and trigger another 18 MB upload.
$skipRelativePaths = @(
    'scripts/ci-gcp.ps1', 'scripts/ci-gcp-remote.sh', 'scripts/ci-gcp-suites.txt'
)
$sourceRootFiles = @('package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json', '.env.example', 'README.md')
$sourceRootDirs = @(
    'src', 'public', 'prisma', 'scripts', 'services', 'deploy', 'cli', 'control',
    'data', 'config', 'pipelines', 'integrations', 'research', 'skills', 'vendor', 'tests',
    '.github'
)
# Individual files outside the archive roots that a gate still reads. Paths are
# relative to the repo root and kept in sync with the tar argument list.
$sourceNestedFiles = @('docs/sku-capability-matrix.md')

function Get-SourceManifest {
    param([Parameter(Mandatory)][string]$Root)

    $items = [System.Collections.Generic.List[object]]::new()
    foreach ($name in $sourceRootFiles) {
        $file = Join-Path $Root $name
        if (Test-Path -LiteralPath $file -PathType Leaf) {
            $info = Get-Item -LiteralPath $file
            $items.Add([pscustomobject]@{
                    Rel    = $name
                    Length = $info.Length
                    Ticks  = $info.LastWriteTimeUtc.Ticks
                })
        }
    }

    $stack = [System.Collections.Generic.Stack[string]]::new()
    foreach ($name in $sourceRootDirs) {
        if (Test-Path -LiteralPath (Join-Path $Root $name) -PathType Container) {
            $stack.Push($name)
        }
    }
    while ($stack.Count -gt 0) {
        $rel = $stack.Pop()
        $absolute = Join-Path $Root ($rel -replace '/', [System.IO.Path]::DirectorySeparatorChar)
        foreach ($entry in Get-ChildItem -LiteralPath $absolute -Force) {
            if ($entry.PSIsContainer) {
                if ($skipDirectoryNames -contains $entry.Name) { continue }
                $stack.Push("$rel/$($entry.Name)")
                continue
            }
            if ($skipFileNames -contains $entry.Name) { continue }
            $relative = "$rel/$($entry.Name)"
            if ($skipRelativePaths -contains $relative) { continue }
            $items.Add([pscustomobject]@{
                    Rel    = $relative
                    Length = $entry.Length
                    Ticks  = $entry.LastWriteTimeUtc.Ticks
                })
        }
    }

    foreach ($relative in $sourceNestedFiles) {
        $file = Join-Path $Root ($relative -replace '/', [System.IO.Path]::DirectorySeparatorChar)
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
        $info = Get-Item -LiteralPath $file
        $items.Add([pscustomobject]@{
                Rel    = $relative
                Length = $info.Length
                Ticks  = $info.LastWriteTimeUtc.Ticks
            })
    }

    return $items
}

function Get-ManifestHash {
    param([Parameter(Mandatory)]$Items)
    $builder = [System.Text.StringBuilder]::new()
    foreach ($item in ($Items | Sort-Object Rel)) {
        [void]$builder.Append($item.Rel).Append("`t").Append($item.Length).Append("`t").Append($item.Ticks).Append("`n")
    }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($builder.ToString()))
    }
    finally {
        $sha.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function New-SourceArchive {
    param(
        [Parameter(Mandatory)][string]$Root,
        [Parameter(Mandatory)][string]$TarPath
    )
    if (Test-Path -LiteralPath $TarPath) { Remove-Item -LiteralPath $TarPath -Force }
    # Archive roots are passed as arguments instead of a `-T` file list: bsdtar
    # on Windows decodes list files with the ANSI code page and then cannot
    # resolve non-ASCII names (one of the data/*.xlsx fixtures is Chinese).
    # Excludes still match at any depth, so nested node_modules/.next stay out.
    $tarArgs = @('-czf', $TarPath, '-C', $Root)
    foreach ($name in $skipDirectoryNames) { $tarArgs += @('--exclude', $name) }
    foreach ($name in $skipFileNames) { $tarArgs += @('--exclude', $name) }
    foreach ($path in $skipRelativePaths) { $tarArgs += @('--exclude', (Split-Path $path -Leaf)) }
    $tarArgs += $sourceRootDirs
    $tarArgs += $sourceRootFiles
    foreach ($relative in $sourceNestedFiles) {
        if (Test-Path -LiteralPath (Join-Path $Root ($relative -replace '/', [System.IO.Path]::DirectorySeparatorChar))) {
            $tarArgs += $relative
        }
    }
    & tar @tarArgs
    if ($LASTEXITCODE -ne 0) { throw "tar failed (exit $LASTEXITCODE)" }
    return (Get-Item -LiteralPath $TarPath).Length
}

function Read-Summary {
    param([string]$Path)
    $summary = @{}
    if (Test-Path -LiteralPath $Path) {
        foreach ($line in Get-Content -LiteralPath $Path) {
            if ($line -match '^([^=]+)=(.*)$') {
                $summary[$Matches[1].Trim()] = $Matches[2].Trim()
            }
        }
    }
    return $summary
}

function Format-Duration([double]$Seconds) {
    $span = [TimeSpan]::FromSeconds($Seconds)
    if ($span.TotalMinutes -ge 1) {
        return '{0}m{1:00}s' -f [int][math]::Floor($span.TotalMinutes), $span.Seconds
    }
    return '{0:N1}s' -f $span.TotalSeconds
}

try {
    if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'package.json'))) {
        throw "not a BioGenius checkout: $repoRoot"
    }
    if (-not (Test-Path -LiteralPath $KeyPath)) {
        throw "SSH key not found: $KeyPath"
    }
    if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
        throw 'tar is required on Windows (bsdtar in System32)'
    }

    $resolvedJobs = if ($Jobs -gt 0) { $Jobs } elseif ($Gate -eq 'full') { 2 } else { 1 }

    $stateDir = Join-Path $repoRoot 'outputs\ci\state'
    New-Item -ItemType Directory -Force -Path $stateDir -ErrorAction Stop | Out-Null
    $localRunDir = if ($OutputDir) { $OutputDir } else { Join-Path $repoRoot "outputs\ci\$runName" }
    New-Item -ItemType Directory -Force -Path $localRunDir -ErrorAction Stop | Out-Null

    $suitesFile = Join-Path $PSScriptRoot 'ci-gcp-suites.txt'
    if (-not (Test-Path -LiteralPath $suitesFile)) { throw "missing suite list: $suitesFile" }
    $slugs = Get-Content -LiteralPath $suitesFile |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -and -not $_.StartsWith('#') }
    $missingLocal = @($slugs | Where-Object { -not (Test-Path -LiteralPath (Join-Path $repoRoot "tests\$_.test.ts")) })
    if ($Gate -eq 'curated' -and $missingLocal.Count -gt 0) {
        Write-Warning "curated suites not present locally: $($missingLocal -join ', ')"
    }
    Write-Step "gate=$Gate jobs=$resolvedJobs timeout=${SuiteTimeoutSeconds}s run=$runName"

    # ---- remote prerequisites -------------------------------------------
    $probe = Get-RemoteText 'node -v; uname -sr'
    if (-not $probe) { throw "cannot reach $remote over SSH" }
    Invoke-Remote "mkdir -p '$RemoteState' '$RemoteOutRoot'" | Out-Null
    Write-Step ("remote: " + ($probe -replace "`r?`n", ' / '))

    & scp @scpOptions (Join-Path $PSScriptRoot 'ci-gcp-remote.sh') "${remote}:$RemoteState/ci-gcp-remote.sh"
    if ($LASTEXITCODE -ne 0) { throw 'scp of ci-gcp-remote.sh failed' }
    & scp @scpOptions $suitesFile "${remote}:$RemoteState/ci-gcp-suites.txt"
    if ($LASTEXITCODE -ne 0) { throw 'scp of ci-gcp-suites.txt failed' }
    Invoke-Remote "chmod +x '$RemoteState/ci-gcp-remote.sh'" | Out-Null

    # ---- source sync (stamp gated) --------------------------------------
    $manifest = Get-SourceManifest -Root $repoRoot
    $sourceHash = Get-ManifestHash -Items $manifest
    $localStampPath = Join-Path $stateDir 'source.sha256'
    $remoteStamp = Get-RemoteText "cat '$RemoteState/source.sha256' 2>/dev/null"
    $localStamp = if (Test-Path -LiteralPath $localStampPath) { (Get-Content -LiteralPath $localStampPath -Raw).Trim() } else { '' }

    Write-Step "source manifest: $($manifest.Count) files, sha256=$($sourceHash.Substring(0, 12))"

    if ($SkipSync) {
        Write-Step 'source sync skipped (-SkipSync); using existing remote tree'
    }
    elseif (-not $ForceSync -and $remoteStamp -eq $sourceHash) {
        Write-Step 'source unchanged on remote (stamp match); skipping tarball + scp'
        Set-Content -LiteralPath $localStampPath -Value $sourceHash -NoNewline -Encoding ascii -ErrorAction Stop
    }
    else {
        $tarPath = Join-Path $stateDir 'bg-src.tar.gz'
        Write-Step "packing source tarball (local stamp $($localStamp.Substring(0, [Math]::Min(12, $localStamp.Length))))"
        $tarBytes = New-SourceArchive -Root $repoRoot -TarPath $tarPath
        Write-Step ("tarball: {0:N1} MB -> {1}" -f ($tarBytes / 1MB), $tarPath)

        & scp @scpOptions $tarPath "${remote}:$RemoteState/incoming.tar.gz"
        if ($LASTEXITCODE -ne 0) { throw 'scp of source tarball failed' }

        Write-Step 'unpacking on remote (sync + rsync --delete)'
        $syncRc = Invoke-Remote "bash '$RemoteState/ci-gcp-remote.sh' sync --archive '$RemoteState/incoming.tar.gz' --root '$RemoteRoot' --state '$RemoteState'"
        if ($syncRc -ne 0) { throw "remote sync failed (exit $syncRc)" }

        Invoke-Remote "printf '%s\n' '$sourceHash' > '$RemoteState/source.sha256'" | Out-Null
        Set-Content -LiteralPath $localStampPath -Value $sourceHash -NoNewline -Encoding ascii -ErrorAction Stop
    }

    # ---- gate ------------------------------------------------------------
    $remoteOut = "$RemoteOutRoot/$runName"
    $npmMode = if ($ForceNpmCi) { 'force' } elseif ($SkipNpmCi) { 'skip' } else { 'auto' }
    $remoteArgs = @(
        "bash '$RemoteState/ci-gcp-remote.sh' run",
        "--gate '$Gate'",
        "--out '$remoteOut'",
        "--root '$RemoteRoot'",
        "--state '$RemoteState'",
        "--suites-file '$RemoteState/ci-gcp-suites.txt'",
        "--jobs $resolvedJobs",
        "--timeout $SuiteTimeoutSeconds",
        "--npm $npmMode",
        "--run-id '$runName'"
    )
    if ($WithBuild) { $remoteArgs += '--with-build' }
    $remoteCommand = $remoteArgs -join ' '

    Write-Step "running remote gate (this can take ~20 min for -Gate full)"
    $gateRc = Invoke-Remote $remoteCommand -AllowFailure
    Write-Step "remote gate exit=$gateRc"

    # ---- collect results -------------------------------------------------
    $localArchive = Join-Path $localRunDir 'results.tar.gz'
    & scp @scpOptions "${remote}:$remoteOut/results.tar.gz" $localArchive 2>$null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $localArchive)) {
        Write-Warning 'results.tar.gz was not published; trying loose files'
        & scp @scpOptions "${remote}:$remoteOut/summary.txt" "$localRunDir\summary.txt" 2>$null
        & scp @scpOptions "${remote}:$remoteOut/failures.txt" "$localRunDir\failures.txt" 2>$null
    }
    else {
        & tar -xzf $localArchive -C $localRunDir
        if ($LASTEXITCODE -ne 0) { Write-Warning 'failed to extract results.tar.gz' }
    }

    $summary = Read-Summary -Path (Join-Path $localRunDir 'summary.txt')
    $elapsed = ((Get-Date) - $startedAt).TotalSeconds
    $status = if ($summary.ContainsKey('status')) { $summary['status'] } else { 'unknown' }

    Write-Host ''
    Write-Step "run dir: $localRunDir"
    Write-Step ("status={0} tests={1} pass={2} fail={3} suites={4}/{5} npm_ci={6} build={7} wall={8}" -f `
            $status,
            $summary['tests'],
            $summary['pass'],
            $summary['fail'],
            $summary['files_run'],
            $summary['files_selected'],
            $summary['npm_ci'],
            $summary['build'],
            (Format-Duration $elapsed))
    if ($summary.ContainsKey('wall_seconds')) {
        Write-Step ("remote wall: {0}" -f (Format-Duration ([double]$summary['wall_seconds'])))
    }
    if ([int]$summary['files_missing'] -gt 0) {
        Write-Step "missing curated suites: $($summary['files_missing']) (see missing.txt)"
    }

    $resultsPath = Join-Path $localRunDir 'results.tsv'
    if (Test-Path -LiteralPath $resultsPath) {
        Write-Host ''
        Get-Content -LiteralPath $resultsPath | ForEach-Object {
            $parts = $_ -split "`t"
            if ($parts.Count -ge 8 -and $parts[0] -ne 'file') {
                Write-Host ("  {0,-9} {1,-50} tests={2,-4} pass={3,-4} fail={4,-4} {5,6}ms" -f `
                        $parts[7], $parts[0], $parts[1], $parts[2], $parts[3], $parts[5])
            }
        }
    }

    $failuresPath = Join-Path $localRunDir 'failures.txt'
    if ((Test-Path -LiteralPath $failuresPath) -and (Get-Item -LiteralPath $failuresPath).Length -gt 0) {
        Write-Host ''
        Write-Step 'failures:'
        Get-Content -LiteralPath $failuresPath | ForEach-Object { Write-Host "  $_" }
    }

    if ($gateRc -eq 130) { throw 'remote gate was interrupted' }
    if ($gateRc -eq 255) { throw 'SSH connection to the build host dropped' }
    if ($status -eq 'fail' -or $gateRc -eq 1) {
        Write-Step 'GATE FAILED'
        exit 1
    }
    if ($status -ne 'pass' -or $gateRc -ne 0) {
        Write-Step 'GATE ERROR (infrastructure)'
        exit 2
    }
    Write-Step 'GATE PASSED'
    exit 0
}
catch {
    Write-Host "[ci-gcp] ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 2
}

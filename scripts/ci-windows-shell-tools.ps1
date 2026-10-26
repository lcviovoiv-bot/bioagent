$ErrorActionPreference = 'Stop'

if ($env:BIOGENIUS_TEST_BASH) {
    $bash = $env:BIOGENIUS_TEST_BASH
} else {
    $git = Get-Command git.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $gitDirectory = Split-Path $git.Source -Parent
    $gitRoot = Split-Path $gitDirectory -Parent
    $bash = @(
        (Join-Path $gitRoot 'bin\bash.exe'),
        (Join-Path (Split-Path $gitRoot -Parent) 'bin\bash.exe'),
        (Join-Path $env:ProgramFiles 'Git\bin\bash.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Git\bin\bash.exe')
    ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (!$bash -or !(Test-Path -LiteralPath $bash -PathType Leaf)) {
    throw 'Git Bash is required for the POSIX shell tests; configure BIOGENIUS_TEST_BASH on the runner.'
}

$sqlite = if ($env:BIOGENIUS_CI_SQLITE_BIN) {
    Join-Path $env:BIOGENIUS_CI_SQLITE_BIN 'sqlite3.exe'
} else {
    $sqliteCommand = Get-Command sqlite3.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $sqliteCommand.Source
}
if (!$sqlite -or !(Test-Path -LiteralPath $sqlite -PathType Leaf)) {
    throw 'SQLite CLI is required; install it on PATH or configure BIOGENIUS_CI_SQLITE_BIN.'
}

$env:PATH = (Split-Path $bash -Parent) + ';' + (Split-Path $sqlite -Parent) + ';' + $env:PATH
& $bash --version
if ($LASTEXITCODE -ne 0) { throw 'Git Bash version check failed' }
& $sqlite --version
if ($LASTEXITCODE -ne 0) { throw 'SQLite version check failed' }

Add-Content -LiteralPath $env:GITHUB_ENV -Value "BIOGENIUS_TEST_BASH=$bash" -Encoding utf8
Add-Content -LiteralPath $env:GITHUB_PATH -Value (Split-Path $bash -Parent) -Encoding utf8
Add-Content -LiteralPath $env:GITHUB_PATH -Value (Split-Path $sqlite -Parent) -Encoding utf8

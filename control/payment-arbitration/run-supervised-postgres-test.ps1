# Bounded host supervisor for the synthetic, network-none PostgreSQL fixture.
# It creates a unique container name and only removes the matching exact ID.
$ErrorActionPreference='Stop'
function Invoke-Bounded([string]$exe,[string[]]$arguments,[int]$timeoutMs,[hashtable]$extraEnv=@{}) {
 $info=[System.Diagnostics.ProcessStartInfo]::new()
 $info.FileName=$exe;$info.UseShellExecute=$false;$info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 foreach($key in @('DOCKER_CONTEXT','DOCKER_HOST','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')){[void]$info.Environment.Remove($key)}
 foreach($arg in $arguments){[void]$info.ArgumentList.Add($arg)}
 foreach($key in $extraEnv.Keys){$info.Environment[$key]=[string]$extraEnv[$key]}
 $p=[System.Diagnostics.Process]::new();$p.StartInfo=$info
 if(-not $p.Start()){throw 'supervisor_process_start_failed'}
 $stdout=$p.StandardOutput.ReadToEndAsync();$stderr=$p.StandardError.ReadToEndAsync()
 if(-not $p.WaitForExit($timeoutMs)) {
  try { $p.Kill($true) } catch { if(-not $p.HasExited){throw 'supervisor_process_kill_unconfirmed'} }
  if(-not $p.WaitForExit(5000)){throw 'supervisor_process_kill_unconfirmed'}
  throw 'supervisor_process_timeout'
 }
 if(-not [System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]@($stdout,$stderr),5000)){throw 'supervisor_pipe_drain_timeout'}
 return @{ code=$p.ExitCode; out=$stdout.GetAwaiter().GetResult(); err=$stderr.GetAwaiter().GetResult() }
}
$name='payment-pg-fixture-'+[Guid]::NewGuid().ToString('N')
$dir=Join-Path ([System.IO.Path]::GetTempPath()) ('payment-pg-supervisor-'+[Guid]::NewGuid().ToString('N'))
[void][System.IO.Directory]::CreateDirectory($dir)
$idFile=Join-Path $dir 'container-id.txt'
$docker=(Get-Command docker -ErrorAction Stop).Source
$endpoint='npipe:////./pipe/dockerDesktopLinuxEngine'
$initial=Invoke-Bounded $docker @('--host',$endpoint,'info','--format','{{.ID}}') 10000
$daemonId=$initial.out.Trim()
if($initial.code -ne 0 -or $daemonId -notmatch '^[0-9a-f-]{36}$'){throw 'approved_local_docker_unavailable'}
$pwsh=Join-Path $PSHOME 'pwsh.exe'
$worker=Join-Path $PSScriptRoot 'run-isolated-postgres-test.ps1'
$failure=$null
try {
 $result=Invoke-Bounded $pwsh @('-NoProfile','-NonInteractive','-File',$worker) 120000 @{ PAYMENT_TEST_CONTAINER_NAME=$name; PAYMENT_TEST_CONTAINER_ID_FILE=$idFile; PAYMENT_TEST_DOCKER_HOST=$endpoint; PAYMENT_TEST_DAEMON_ID=$daemonId }
 if($result.out){Write-Output $result.out}
 if($result.err){Write-Output "fixture_stderr:`n$($result.err)"}
 if($result.code -ne 0){throw 'fixture_worker_failed'}
} catch { $failure=$_ }
finally {
 try {
  $info=Invoke-Bounded $docker @('--host',$endpoint,'info','--format','{{.ID}}') 10000
  if($info.code -ne 0 -or $info.out.Trim() -ne $daemonId){throw 'docker_daemon_unavailable_or_changed_cleanup_unknown'}
  $lookup=Invoke-Bounded $docker @('--host',$endpoint,'inspect',$name,'--format','{{.Id}} {{.Name}}') 10000
  if($lookup.code -eq 0) {
   $parts=$lookup.out.Trim().Split(' ',[System.StringSplitOptions]::RemoveEmptyEntries)
   if($parts.Length -ne 2 -or $parts[0] -notmatch '^[0-9a-f]{64}$' -or $parts[1] -ne "/$name"){throw 'container_identity_mismatch'}
   if([System.IO.File]::Exists($idFile) -and [System.IO.File]::ReadAllText($idFile).Trim() -ne $parts[0]){throw 'container_id_mismatch'}
   $removed=Invoke-Bounded $docker @('--host',$endpoint,'rm','-f','-v',$parts[0]) 15000
   if($removed.code -ne 0){throw 'container_removal_unconfirmed'}
   $check=Invoke-Bounded $docker @('--host',$endpoint,'inspect',$parts[0]) 10000
   if($check.code -eq 0){throw 'container_still_exists'}
   if($check.err -notmatch '(?i)no such (object|container)'){throw 'container_absence_unconfirmed'}
   Write-Output 'supervisor_removed_exact_container'
  } elseif($lookup.err -match '(?i)no such (object|container)') { Write-Output 'supervisor_container_absent' }
  else { throw 'container_absence_unconfirmed' }
 } catch { $failure=$_ }
}
if($failure){throw $failure}

# Self-healing reverse tunnel: ln2:43127 -> this host's dev server :43127.
# The agent channel and share:// artifact pulls both depend on it; ssh exits on
# any drop and the loop brings it back within seconds.
while ($true) {
  Write-Output "[$(Get-Date -Format o)] tunnel up"
  ssh -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -N -R 43127:127.0.0.1:43127 csns-th
  Write-Output "[$(Get-Date -Format o)] tunnel dropped (code=$LASTEXITCODE), retrying in 5s"
  Start-Sleep -Seconds 5
}

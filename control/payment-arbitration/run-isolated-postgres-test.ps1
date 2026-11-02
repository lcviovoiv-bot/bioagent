$ErrorActionPreference='Stop'
$endpoint='npipe:////./pipe/dockerDesktopLinuxEngine'
if($env:PAYMENT_TEST_DOCKER_HOST -ne $endpoint -or $env:PAYMENT_TEST_DAEMON_ID -notmatch '^[0-9a-f-]{36}$'){throw 'supervised_docker_identity_required'}
Remove-Item Env:DOCKER_CONTEXT -ErrorAction SilentlyContinue
$dockerExe=(Get-Command docker -ErrorAction Stop).Source
$daemon=(& $dockerExe --host $endpoint info --format '{{.ID}}').Trim()
if($LASTEXITCODE -ne 0 -or $daemon -ne $env:PAYMENT_TEST_DAEMON_ID){throw 'docker_daemon_identity_mismatch'}
$name=$env:PAYMENT_TEST_CONTAINER_NAME
if(-not $name -or $name -notmatch '^payment-pg-fixture-[0-9a-f]{32}$'){throw 'supervised_container_name_required'}
$id=$null
$root=$PSScriptRoot
try {
 $body="initdb -D /tmp/pgdata -A trust -U fixture > /tmp/init.log && pg_ctl -D /tmp/pgdata -o `"-k /tmp -c listen_addresses='' -c shared_buffers=16MB -c max_connections=20 -c max_worker_processes=0`" -w start > /tmp/pg.log && sleep 300"
 $id=(& $dockerExe --host $endpoint create --pull never --name $name --network none --user 70:70 --cap-drop ALL --security-opt no-new-privileges=true --read-only --cgroupns private --ipc private --init --pids-limit 64 --memory 384m --memory-swap 384m --cpus 1 --restart no --no-healthcheck --env HOME=/tmp --tmpfs /tmp:rw,nosuid,nodev,size=192m,uid=70,gid=70 --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,noexec,size=8m,uid=70,gid=70 --entrypoint /bin/sh postgres:16-alpine -c $body).Trim()
 if($LASTEXITCODE -ne 0 -or $id -notmatch '^[0-9a-f]{64}$'){throw 'container_create_failed'}
 if(-not $env:PAYMENT_TEST_CONTAINER_ID_FILE){throw 'supervisor_id_file_required'}
 [System.IO.File]::WriteAllText($env:PAYMENT_TEST_CONTAINER_ID_FILE,$id)
 & $dockerExe --host $endpoint start $id | Out-Null
 if($LASTEXITCODE -ne 0){throw 'container_start_failed'}
 $ready=$false
 for($i=0;$i -lt 30;$i++) { & $dockerExe --host $endpoint exec $id pg_isready -h /tmp -U fixture 2>$null | Out-Null; if($LASTEXITCODE -eq 0){$ready=$true;break}; Start-Sleep -Milliseconds 500 }
 if(-not $ready){& $dockerExe --host $endpoint logs $id;throw 'postgres_not_ready'}
 foreach($file in @('fixture.sql','registry.sql','test-registry.sql','fence-audit.sql','test-race-a.sql','test-race-b.sql','test-race-verify.sql','test-same-a.sql','test-same-b.sql','test-same-verify.sql','test-import-race.sql','test-barrier-race.sql','test-barrier-verify.sql','test-v2-import-setup.sql','test-v2-import-a.sql','test-v2-import-b.sql','test-v2-import-verify.sql','test-resolution-race.sql','test-resolution-verify.sql')) {
  Get-Content -LiteralPath (Join-Path $root $file) -Raw -Encoding utf8 | & $dockerExe --host $endpoint exec -i $id /bin/sh -c "cat > /tmp/$file"
  if($LASTEXITCODE -ne 0){throw "copy_failed_$file"}
 }
 foreach($file in @('fixture.sql','registry.sql','test-registry.sql')) {
  & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f "/tmp/$file"
  if($LASTEXITCODE -ne 0){throw "sql_failed_$file"}
 }
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -ne 0){throw 'fence_audit_expected_pass_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'SET ROLE fixture_writer; BEGIN; SELECT singleton FROM public.payment_authority WHERE singleton=1 FOR SHARE; ROLLBACK'
 if($LASTEXITCODE -ne 0){throw 'fixture_authority_lock_permission_missing'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT UPDATE ON public.user_wallets TO fixture_legacy'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_expected_failure_missing'}
 Write-Output 'synthetic_legacy_write_privilege_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE UPDATE ON public.user_wallets FROM fixture_legacy'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT EXECUTE ON FUNCTION payment_arb.payment_resolve_history(text,text,text,text,text,text,text) TO fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_resolver_privilege_missing'}
 Write-Output 'synthetic_runtime_resolver_privilege_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE EXECUTE ON FUNCTION payment_arb.payment_resolve_history(text,text,text,text,text,text,text) FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT UPDATE(currency_raw) ON payment_arb.payment_history_observation TO fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_column_privilege_missing'}
 Write-Output 'synthetic_runtime_column_privilege_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE UPDATE(currency_raw) ON payment_arb.payment_history_observation FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT fixture_reviewer TO fixture_writer WITH INHERIT FALSE, SET TRUE'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_set_role_missing'}
 Write-Output 'synthetic_runtime_set_role_privilege_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE fixture_reviewer FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT fixture_reviewer TO fixture_writer WITH ADMIN TRUE, INHERIT FALSE, SET FALSE'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_admin_option_missing'}
 Write-Output 'synthetic_runtime_role_admin_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE fixture_reviewer FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 foreach($entry in @(
  @{ grant='GRANT pg_write_server_files TO fixture_writer'; revoke='REVOKE pg_write_server_files FROM fixture_writer' },
  @{ grant='GRANT SET ON PARAMETER session_replication_role TO fixture_writer'; revoke='REVOKE SET ON PARAMETER session_replication_role FROM fixture_writer' },
  @{ grant='GRANT ALTER SYSTEM ON PARAMETER session_replication_role TO fixture_writer'; revoke='REVOKE ALTER SYSTEM ON PARAMETER session_replication_role FROM fixture_writer' }
 )) {
  & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c $entry.grant
  if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
  $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
  if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_server_privilege_missing'}
  Write-Output 'synthetic_runtime_server_privilege_detected'
  & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c $entry.revoke
  if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 }
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'ALTER SCHEMA public OWNER TO fixture_writer; REVOKE CREATE ON SCHEMA public FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_owner_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_schema_owner_missing'}
 Write-Output 'synthetic_runtime_schema_owner_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'ALTER SCHEMA public OWNER TO fixture'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_owner_restore_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT UPDATE(active_writer_epoch) ON public.payment_authority TO fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_authority_privilege_missing'}
 Write-Output 'synthetic_runtime_authority_mutation_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE UPDATE(active_writer_epoch) ON public.payment_authority FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'GRANT TRIGGER ON public.payment_receipts_v2 TO fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_grant_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_trigger_privilege_missing'}
 Write-Output 'synthetic_runtime_trigger_privilege_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'REVOKE TRIGGER ON public.payment_receipts_v2 FROM fixture_writer'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_revoke_failed'}
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'ALTER TABLE public.payment_authority DROP CONSTRAINT payment_authority_singleton_check'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_constraint_failed'}
 $fenceOutput=& $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -v old_role=fixture_legacy -v runtime_role=fixture_writer -h /tmp -U fixture -d postgres -f /tmp/fence-audit.sql
 if($LASTEXITCODE -eq 0 -or ($fenceOutput -join "`n") -notmatch 'named_postgres_role_checks_failed'){throw 'fence_audit_singleton_constraint_missing'}
 Write-Output 'synthetic_authority_constraint_missing_detected'
 & $dockerExe --host $endpoint exec $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -c 'ALTER TABLE public.payment_authority ADD CONSTRAINT payment_authority_singleton_check CHECK(singleton=1)'
 if($LASTEXITCODE -ne 0){throw 'fence_audit_fixture_constraint_restore_failed'}
 $race='psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-race-a.sql >/tmp/a.log 2>&1 & a=$!; psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-race-b.sql >/tmp/b.log 2>&1 & b=$!; wait "$a"; ra=$?; wait "$b"; rb=$?; echo "race_exit_a=$ra race_exit_b=$rb"; if { [ "$ra" = 0 ] && [ "$rb" != 0 ]; } || { [ "$rb" = 0 ] && [ "$ra" != 0 ]; }; then exit 0; else cat /tmp/a.log /tmp/b.log; exit 1; fi'
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id /bin/sh -c $race
 if($LASTEXITCODE -ne 0){throw 'race_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-race-verify.sql
 if($LASTEXITCODE -ne 0){throw 'race_verify_failed'}
 $same='psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-same-a.sql >/tmp/same-a.log 2>&1 & a=$!; psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-same-b.sql >/tmp/same-b.log 2>&1 & b=$!; wait "$a"; ra=$?; wait "$b"; rb=$?; echo "same_exit_a=$ra same_exit_b=$rb"; if [ "$ra" = 0 ] && [ "$rb" = 0 ]; then exit 0; else cat /tmp/same-a.log /tmp/same-b.log; exit 1; fi'
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id /bin/sh -c $same
 if($LASTEXITCODE -ne 0){throw 'same_key_race_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-same-verify.sql
 if($LASTEXITCODE -ne 0){throw 'same_key_verify_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-v2-import-setup.sql
 if($LASTEXITCODE -ne 0){throw 'v2_import_setup_failed'}
 $v2='psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-v2-import-a.sql >/tmp/v2-a.log 2>&1 & a=$!; psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-v2-import-b.sql >/tmp/v2-b.log 2>&1 & b=$!; wait "$a"; ra=$?; wait "$b"; rb=$?; echo "v2_import_exit_a=$ra v2_import_exit_b=$rb"; if [ "$ra" = 0 ] && [ "$rb" = 0 ]; then exit 0; else cat /tmp/v2-a.log /tmp/v2-b.log; exit 1; fi'
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id /bin/sh -c $v2
 if($LASTEXITCODE -ne 0){throw 'v2_import_race_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-v2-import-verify.sql
 if($LASTEXITCODE -ne 0){throw 'v2_import_verify_failed'}
 $barrier='psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-import-race.sql >/tmp/import.log 2>&1 & a=$!; n=0; while [ ! -f /tmp/import-locked ] && [ "$n" -lt 30 ]; do sleep 0.1; n=$((n+1)); done; if [ ! -f /tmp/import-locked ]; then cat /tmp/import.log; exit 1; fi; psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-barrier-race.sql >/tmp/barrier.log 2>&1; rb=$?; wait "$a"; ra=$?; echo "import_exit=$ra barrier_exit=$rb"; if [ "$ra" = 0 ] && [ "$rb" != 0 ] && grep -q payment_history_unresolved /tmp/barrier.log; then exit 0; else cat /tmp/import.log /tmp/barrier.log; exit 1; fi'
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id /bin/sh -c $barrier
 if($LASTEXITCODE -ne 0){throw 'barrier_race_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-barrier-verify.sql
 if($LASTEXITCODE -ne 0){throw 'barrier_verify_failed'}
 $resolution='psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-resolution-race.sql >/tmp/resolution.log 2>&1 & a=$!; n=0; while [ ! -f /tmp/resolution-locked ] && [ "$n" -lt 30 ]; do sleep 0.1; n=$((n+1)); done; if [ ! -f /tmp/resolution-locked ]; then cat /tmp/resolution.log; exit 1; fi; psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-barrier-race.sql >/tmp/resolution-barrier.log 2>&1; rb=$?; wait "$a"; ra=$?; echo "resolution_exit=$ra barrier_after_resolution_exit=$rb"; if [ "$ra" = 0 ] && [ "$rb" = 0 ]; then exit 0; else cat /tmp/resolution.log /tmp/resolution-barrier.log; exit 1; fi'
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id /bin/sh -c $resolution
 if($LASTEXITCODE -ne 0){throw 'resolution_race_failed'}
 & $dockerExe --host $endpoint exec -e PGOPTIONS='-c statement_timeout=5000' $id psql -X -v ON_ERROR_STOP=1 -h /tmp -U fixture -d postgres -f /tmp/test-resolution-verify.sql
 if($LASTEXITCODE -ne 0){throw 'resolution_verify_failed'}
 Write-Output 'POSTGRES_SYNTHETIC_FIXTURE_PASS'
} finally {
 if($id -and $id -match '^[0-9a-f]{64}$') {
  & $dockerExe --host $endpoint stop --time 5 $id | Out-Null
  if($LASTEXITCODE -ne 0){ & $dockerExe --host $endpoint kill $id | Out-Null }
  $state=& $dockerExe --host $endpoint inspect $id --format '{{.State.Status}} {{.State.Running}} {{.State.Pid}}'
  Write-Output "cleanup_state=$state"
  if($state -notmatch '^exited false 0$'){throw 'container_cleanup_unconfirmed'}
  & $dockerExe --host $endpoint rm -f -v $id | Out-Null
  if($LASTEXITCODE -ne 0){throw 'container_removal_unconfirmed'}
 }
}

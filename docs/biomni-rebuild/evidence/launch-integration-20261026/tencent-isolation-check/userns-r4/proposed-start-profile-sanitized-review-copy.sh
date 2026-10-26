#!/bin/sh
set -eu
export PYTHONDONTWRITEBYTECODE=1
/usr/bin/python3 -I -B - <<'PY'
import hashlib,json,pathlib,subprocess,pwd,stat
unit='biogenius-isolation-check-c0465ef9.service'
assert hashlib.sha256(pathlib.Path('/etc/machine-id').read_text().strip().encode()).hexdigest()=='REDACTED_MACHINE_ID_DIGEST'
assert not pathlib.Path('/var/lib/biogenius-isolation-check-c0465ef9/result.json').exists()
state=pathlib.Path('/var/lib/biogenius-isolation-check-c0465ef9')
original=state/'archive-r2-c28f0b7d874f/result-r2.json'
assert original.is_file() and not original.is_symlink()
assert hashlib.sha256(original.read_bytes()).hexdigest()=='c28f0b7d874f0b272b3c393c95d2f06723f85b5188ccaa2976f4af673f7d4f5e'
r3=state/'archive-r3-4da228652ba5/result-r3.json'
assert r3.is_file() and not r3.is_symlink()
assert hashlib.sha256(r3.read_bytes()).hexdigest()=='4da228652ba551f0c45ba31080c949da432550394195954a86082e3991929ffd'
netlink=state/'archive-netlink-8b3df91ad59e/result-netlink.json'
assert netlink.is_file() and not netlink.is_symlink()
assert hashlib.sha256(netlink.read_bytes()).hexdigest()=='8b3df91ad59ecc7b0d2b657aba507bd2fcbd00076fdeea3e23c94c5b0650ab74'
profile=pathlib.Path('/etc/apparmor.d/biogenius-isocheck-c0465ef9')
info=profile.lstat()
assert profile.resolve()==profile and info.st_uid==0 and info.st_gid==0 and stat.S_IMODE(info.st_mode)==0o644
assert hashlib.sha256(profile.read_bytes()).hexdigest()=='3329c3c6274e6508da9bb0f93dff90edfe6ed54147ad9210ad429088ef65a1fd'
labels=[line for line in pathlib.Path('/sys/kernel/security/apparmor/profiles').read_text().splitlines() if line.startswith('biogenius_isocheck_c0465ef9 (')]
assert len(labels)==1
assert pathlib.Path('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').read_text().strip()=='1'
identity=pwd.getpwnam('biogenius-isocheck')
info=state.lstat()
assert stat.S_ISDIR(info.st_mode) and info.st_uid==identity.pw_uid and info.st_gid==identity.pw_gid and stat.S_IMODE(info.st_mode)==0o700
for archive in (original.parent,r3.parent,netlink.parent):
    info=archive.lstat()
    assert stat.S_ISDIR(info.st_mode) and info.st_uid==0 and info.st_gid==0 and stat.S_IMODE(info.st_mode)==0o700
assert hashlib.sha256(pathlib.Path('/opt/biogenius-isolation-check-c0465ef9/source-manifest.json').read_bytes()).hexdigest()=='f0ca4a5e78e1f34490dcce0ad58ad4ccd145a7f3e16591804cfb240139dc27e6'
assert hashlib.sha256(pathlib.Path('/etc/systemd/system/biogenius-isolation-check-c0465ef9.service').read_bytes()).hexdigest()=='1e6f92dc0978a4ed24f9163200dcf9384f6485894f160e87b901933e75c3546b'
values=dict(line.split('=',1) for line in subprocess.check_output(['systemctl','show','--all',unit],text=True).splitlines() if '=' in line)
if values.get('ActiveState')=='failed':
    subprocess.run(['systemctl','reset-failed',unit],check=True)
    values=dict(line.split('=',1) for line in subprocess.check_output(['systemctl','show','--all',unit],text=True).splitlines() if '=' in line)
required={'LoadState':'loaded','ActiveState':'inactive','User':'biogenius-isocheck','Group':'biogenius-isocheck',
          'Delegate':'yes','DelegateSubgroup':'supervisor','MemoryMax':'402653184','MemorySwapMax':'0',
          'CPUQuotaPerSecUSec':'1s','TasksMax':'64','PrivateNetwork':'yes','UnitFileState':'static',
          'NoNewPrivileges':'yes','KillMode':'control-group'}
assert all(values.get(k)==v for k,v in required.items()), 'resolved_unit_mismatch'
assert set(values.get('DelegateControllers','').split())=={'cpu','memory','pids'}
assert set(values.get('RestrictAddressFamilies','').split())=={'AF_UNIX','AF_NETLINK'}
assert values.get('FragmentPath')=='/etc/systemd/system/biogenius-isolation-check-c0465ef9.service'
assert not values.get('DropInPaths')
assert values.get('CapabilityBoundingSet')=='' and values.get('AmbientCapabilities')==''
memory={line.split(':')[0]:line.split(':')[1].strip() for line in pathlib.Path('/proc/meminfo').read_text().splitlines()}
assert int(memory['MemAvailable'].split()[0])>=786432
print('resolved_unit_and_headroom_verified',flush=True)
print('approved_start_invocation_imminent',flush=True)
completed=subprocess.run(['systemctl','start',unit],timeout=205,capture_output=True,text=True)
print(json.dumps({'startExitCode':completed.returncode}),flush=True)
print(subprocess.check_output(['systemctl','show',unit,'-p','Result','-p','ExecMainStatus','-p','ActiveState','-p','ControlGroup','-p','MemoryPeak'],text=True),flush=True)
result=pathlib.Path('/var/lib/biogenius-isolation-check-c0465ef9/result.json')
if result.is_file(): print(result.read_text(),flush=True)
else: print('probe_result_missing',flush=True)
print(subprocess.check_output(['journalctl','-u',unit,'-n','35','--no-pager','-o','cat'],text=True),flush=True)
cg=pathlib.Path('/sys/fs/cgroup/system.slice')/unit
print(json.dumps({'checkCgroupExists':cg.exists(),'remainingRunCgroups':[p.name for p in cg.glob('run-*')] if cg.exists() else [],
                  'cgroupEvents':(cg/'cgroup.events').read_text() if (cg/'cgroup.events').exists() else None}),flush=True)
print(subprocess.check_output(['systemctl','is-active','biogenius.service','biogenius-gateway.service'],text=True),flush=True)
for archive in (original.parent,r3.parent,netlink.parent):
    info=archive.lstat()
    assert stat.S_ISDIR(info.st_mode) and info.st_uid==0 and info.st_gid==0 and stat.S_IMODE(info.st_mode)==0o700
assert hashlib.sha256(original.read_bytes()).hexdigest()=='c28f0b7d874f0b272b3c393c95d2f06723f85b5188ccaa2976f4af673f7d4f5e'
assert hashlib.sha256(r3.read_bytes()).hexdigest()=='4da228652ba551f0c45ba31080c949da432550394195954a86082e3991929ffd'
assert hashlib.sha256(netlink.read_bytes()).hexdigest()=='8b3df91ad59ecc7b0d2b657aba507bd2fcbd00076fdeea3e23c94c5b0650ab74'
print('prior_archives_preserved_after_start',flush=True)
raise SystemExit(completed.returncode)
PY

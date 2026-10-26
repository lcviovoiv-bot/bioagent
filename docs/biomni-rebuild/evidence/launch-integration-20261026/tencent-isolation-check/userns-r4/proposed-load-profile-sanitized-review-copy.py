"""REQUIRES NEW APPROVAL: temporary exact-helper AppArmor exception, no start."""
import hashlib
import json
import os
from pathlib import Path
import pwd
import stat
import subprocess

NAME='biogenius-isolation-check-c0465ef9'
LABEL='biogenius_isocheck_c0465ef9'
BASE=Path('/opt')/NAME
STATE=Path('/var/lib')/NAME
STAGE=Path('/opt')/(NAME+'-userns-staging-r4')
PROFILE=Path('/etc/apparmor.d/biogenius-isocheck-c0465ef9')
PROFILES=Path('/sys/kernel/security/apparmor/profiles')
POLICY=Path('/etc/apparmor.d/unprivileged_userns')
PARSER='/usr/sbin/apparmor_parser'
HASH='3329c3c6274e6508da9bb0f93dff90edfe6ed54147ad9210ad429088ef65a1fd'
CURRENT='8b3df91ad59ecc7b0d2b657aba507bd2fcbd00076fdeea3e23c94c5b0650ab74'
PRIOR={'archive-r2-c28f0b7d874f/result-r2.json':'c28f0b7d874f0b272b3c393c95d2f06723f85b5188ccaa2976f4af673f7d4f5e',
       'archive-r3-4da228652ba5/result-r3.json':'4da228652ba551f0c45ba31080c949da432550394195954a86082e3991929ffd'}

def sha(data): return hashlib.sha256(data).hexdigest()
def private_root(path,mode=None):
    info=path.lstat()
    assert not stat.S_ISLNK(info.st_mode) and info.st_uid==0 and not info.st_mode&0o022
    if mode is not None: assert stat.S_IMODE(info.st_mode)==mode
def syncdir(path):
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try: os.fsync(fd)
    finally: os.close(fd)
def write(path,data,mode):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as stream:
        stream.write(data);stream.flush();os.fsync(stream.fileno())
def label_lines(): return [line for line in PROFILES.read_text().splitlines() if line.startswith(LABEL+' (')]

assert os.name=='posix' and os.geteuid()==0 and os.getegid()==0
assert sha(Path('/etc/machine-id').read_text().strip().encode())=='REDACTED_MACHINE_ID_DIGEST'
assert Path('/sys/module/apparmor/parameters/enabled').read_text().strip()=='Y'
assert Path('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').read_text().strip()=='1'
assert not PROFILE.exists() and not PROFILE.is_symlink() and not label_lines()
for path in (BASE,STATE,STAGE): assert path.resolve()==path
for path in [Path('/opt'),STAGE,*STAGE.rglob('*'),Path('/etc/apparmor.d')]: private_root(path)
assert {path.name for path in STAGE.iterdir()}=={'biogenius-isocheck-c0465ef9.profile'}
candidate=STAGE/'biogenius-isocheck-c0465ef9.profile'
raw=candidate.read_bytes()
assert sha(raw)==HASH
helper=BASE/'bin/bwrap'
private_root(helper,0o750)
assert sha(helper.read_bytes())=='e318903862396f96de3df57264e0158682b952fd3fb53ac23d876413e7b30f71'
assert sha((BASE/'source-manifest.json').read_bytes())=='f0ca4a5e78e1f34490dcce0ad58ad4ccd145a7f3e16591804cfb240139dc27e6'
assert sha(Path('/etc/systemd/system',NAME+'.service').read_bytes())=='1e6f92dc0978a4ed24f9163200dcf9384f6485894f160e87b901933e75c3546b'
values=dict(line.split('=',1) for line in subprocess.check_output(['systemctl','show','--all',NAME+'.service','-p','ActiveState','-p','MainPID','-p','ControlGroup'],text=True).splitlines())
assert values['ActiveState'] in {'failed','inactive'} and values['MainPID']=='0' and not values['ControlGroup']
assert not (Path('/sys/fs/cgroup/system.slice')/(NAME+'.service')).exists()
identity=pwd.getpwnam('biogenius-isocheck')
info=STATE.lstat()
assert stat.S_ISDIR(info.st_mode) and info.st_uid==identity.pw_uid and info.st_gid==identity.pw_gid and stat.S_IMODE(info.st_mode)==0o700
processes=subprocess.run(['ps','-u',str(identity.pw_uid),'-o','pid='],text=True,capture_output=True)
assert processes.returncode in (0,1) and not processes.stdout.strip() and not processes.stderr.strip()
for relative,expected in PRIOR.items():
    path=STATE/relative
    assert path.resolve()==path
    private_root(path.parent,0o700)
    assert sha(path.read_bytes())==expected
result=STATE/'result.json'
info=result.lstat()
assert stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_uid==identity.pw_uid and stat.S_IMODE(info.st_mode)==0o600
assert sha(result.read_bytes())==CURRENT
syntax=subprocess.run([PARSER,'-Q','-K',str(candidate)],text=True,capture_output=True)
assert syntax.returncode==0 and not syntax.stdout.strip() and not syntax.stderr.strip()
archive=STATE/('archive-netlink-'+CURRENT[:12])
archive.mkdir(mode=0o700)
baseline={'globalPolicySha256':sha(POLICY.read_bytes()),'usernsRestriction':'1','profileSha256':HASH,
          'resultSha256':CURRENT,'unitSha256':'1e6f92dc0978a4ed24f9163200dcf9384f6485894f160e87b901933e75c3546b'}
write(archive/'change.json',(json.dumps(baseline,sort_keys=True)+'\n').encode(),0o600)
write(archive/'private-helper-profile.original',raw,0o600)
with result.open('rb') as stream: os.fsync(stream.fileno())
os.rename(result,archive/'result-netlink.json')
syncdir(archive);syncdir(STATE)
write(PROFILE,raw,0o600)
os.chown(PROFILE,0,0,follow_symlinks=False);os.chmod(PROFILE,0o644,follow_symlinks=False)
syncdir(PROFILE.parent)
loaded=subprocess.run([PARSER,'-a','-K',str(PROFILE)],text=True,capture_output=True)
assert loaded.returncode==0 and not loaded.stdout.strip() and not loaded.stderr.strip()
assert len(label_lines())==1
assert sha(POLICY.read_bytes())==baseline['globalPolicySha256']
assert Path('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').read_text().strip()=='1'
print(json.dumps({'status':'exact_helper_profile_loaded_not_started','profileSha256':HASH,
    'netlinkResultArchived':True,'unitChanged':False,'globalPolicyChanged':False,'productionChanged':False}))

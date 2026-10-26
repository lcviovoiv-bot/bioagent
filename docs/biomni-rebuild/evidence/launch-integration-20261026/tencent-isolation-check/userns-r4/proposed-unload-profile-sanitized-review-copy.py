"""Bounded best-effort removal of only the pinned temporary AppArmor profile."""
import hashlib, json, os, stat, subprocess, sys
try:
    import pwd
except ImportError:
    pwd=None
from pathlib import Path

NAME='biogenius-isolation-check-c0465ef9'
LABEL='biogenius_isocheck_c0465ef9'
STATE=Path('/var/lib')/NAME
STAGE=Path('/opt')/(NAME+'-userns-staging-r4')
PROFILE=Path('/etc/apparmor.d/biogenius-isocheck-c0465ef9')
PROFILES=Path('/sys/kernel/security/apparmor/profiles')
POLICY=Path('/etc/apparmor.d/unprivileged_userns')
PARSER='/usr/sbin/apparmor_parser'
HASH='3329c3c6274e6508da9bb0f93dff90edfe6ed54147ad9210ad429088ef65a1fd'
MACHINE='REDACTED_MACHINE_ID_DIGEST'

def sha_bytes(data): return hashlib.sha256(data).hexdigest()
def sha_file(path): return sha_bytes(path.read_bytes())
def labels():
    return [line for line in PROFILES.read_text().splitlines()
            if line.startswith(LABEL+' (')]
def verified_source(path):
    info=path.lstat()
    if path.resolve()!=path or not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_gid!=0 or info.st_nlink!=1 or info.st_mode&0o022:
        raise RuntimeError('verified_profile_source_identity_mismatch')
    if sha_file(path)!=HASH:
        raise RuntimeError('verified_profile_source_hash_mismatch')
    return path
def state_root_problem():
    if pwd is None: return 'state_root_identity_unavailable'
    try: identity=pwd.getpwnam('biogenius-isocheck')
    except Exception: return 'state_root_identity_unavailable'
    try:
        info=STATE.lstat()
        if STATE.resolve()!=STATE or not stat.S_ISDIR(info.st_mode): return 'state_root_not_directory'
        if info.st_uid!=identity.pw_uid or info.st_gid!=identity.pw_gid or stat.S_IMODE(info.st_mode)!=0o700:
            return 'state_root_identity_mismatch'
    except Exception: return 'state_root_unreadable'
    return None

def archive_dir():
    if state_root_problem() is not None:
        raise RuntimeError('state_root_identity_mismatch')
    archive=STATE/'archive-netlink-8b3df91ad59e'
    if not archive.exists():
        archive=STATE/('cleanup-r4-'+HASH[:12])
        archive.mkdir(mode=0o700)
        os.chown(archive,0,0,follow_symlinks=False)
    info=archive.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid!=0 or info.st_gid!=0 or stat.S_IMODE(info.st_mode)!=0o700:
        raise RuntimeError('private_archive_directory_mismatch')
    return archive

def removal_outcome(return_code,label_still_loaded):
    if label_still_loaded:
        raise RuntimeError('owned_profile_label_still_loaded')
    return ['apparmor_remove_nonzero_but_label_absent'] if return_code!=0 else []

def cleanup_sequence(label_loaded,canonical_source,staged_source,canonical_entry,remove,archive,post_audit):
    """Remove exact known label first; preserve files and audit only afterward."""
    if label_loaded:
        source=canonical_source or staged_source
        if source is None:
            raise RuntimeError('loaded_profile_has_no_verified_removal_source')
        remove(source)
    archived=False
    if canonical_entry:
        archived=archive() is not False
    errors=post_audit()
    return {'profileWasLoaded':bool(label_loaded),'profileArchived':archived,'auditErrors':errors}

def main():
    if os.name!='posix' or os.geteuid()!=0 or os.getegid()!=0:
        raise RuntimeError('root_execution_required')
    if sha_bytes(Path('/etc/machine-id').read_text().strip().encode())!=MACHINE:
        raise RuntimeError('target_host_identity_mismatch')
    # A canonical file may be absent or partially written (including mode 0600).
    # Inspect its inode without following links. Never trust a mismatched file as
    # parser input; use the separately pinned staging copy if the label is loaded.
    audit_errors=[]
    canonical=None
    canonical_kind=None
    if PROFILE.exists() or PROFILE.is_symlink():
        info=PROFILE.lstat()
        if stat.S_ISLNK(info.st_mode):
            canonical_kind='symlink'
            audit_errors.append('canonical_profile_path_was_symlink')
        elif PROFILE.resolve()==PROFILE and stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_gid==0 and info.st_nlink==1 and not info.st_mode&0o022:
            canonical_kind='regular'
            if sha_file(PROFILE)==HASH:
                canonical=PROFILE
            else:
                audit_errors.append('partial_profile_file_preserved')
        else:
            audit_errors.append('canonical_profile_file_not_safe_to_move')
    staged=STAGE/'biogenius-isocheck-c0465ef9.profile'
    fallback=None
    if staged.exists() or staged.is_symlink():
        try:
            fallback=verified_source(staged)
        except Exception:
            audit_errors.append('staging_profile_source_unavailable')

    found=labels()
    if len(found)>1:
        raise RuntimeError('duplicate_owned_profile_labels')
    def remove(source):
        removed=subprocess.run([PARSER,'-R','-K',str(source)],text=True,capture_output=True,timeout=20)
        audit_errors.extend(removal_outcome(removed.returncode,bool(labels())))
    def archive():
        problem=state_root_problem()
        if problem:
            audit_errors.append(problem)
            return False
        try:
            target_dir=archive_dir()
            suffix=str(os.getpid())
            name='private-helper-profile.symlink-r4-' if canonical_kind=='symlink' else 'private-helper-profile.unloaded-r4-'
            target=target_dir/(name+suffix)
            if target.exists() or target.is_symlink():
                raise RuntimeError('profile_archive_target_already_exists')
            os.rename(PROFILE,target)
            fd=os.open(target_dir,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
            try: os.fsync(fd)
            finally: os.close(fd)
            return True
        except Exception:
            audit_errors.append('profile_archive_failed')
            return False
    def post_audit():
        errors=list(audit_errors)
        problem=state_root_problem()
        if problem: errors.append(problem)
        try:
            if labels(): errors.append('profile_label_present_after_cleanup')
        except Exception: errors.append('profile_label_read_failed_after_cleanup')
        try:
            if Path('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').read_text().strip()!='1':
                errors.append('userns_restriction_value_changed')
        except Exception: errors.append('userns_restriction_read_failed')
        try:
            archive_path=STATE/'archive-netlink-8b3df91ad59e'
            baseline=json.loads((archive_path/'change.json').read_bytes())
            if baseline.get('profileSha256')!=HASH:
                errors.append('baseline_profile_hash_mismatch')
            expected=baseline.get('globalPolicySha256')
            if not isinstance(expected,str) or sha_file(POLICY)!=expected:
                errors.append('global_policy_hash_changed_or_unverifiable')
        except Exception: errors.append('baseline_policy_hash_unavailable')
        return errors
    cleanup=cleanup_sequence(bool(found),canonical,fallback,canonical_kind is not None,remove,archive,post_audit)
    audit_errors=cleanup['auditErrors']
    archived=cleanup['profileArchived']
    result={'status':'exact_helper_profile_unloaded' if not audit_errors else 'profile_cleanup_attempted_audit_failed',
            'profileWasLoaded':bool(found),'profileArchived':archived,
            'globalPolicyChanged':('global_policy_hash_changed_or_unverifiable' in audit_errors),
            'auditErrors':audit_errors,'productionChanged':False}
    print(json.dumps(result,sort_keys=True))
    return 2 if audit_errors else 0

if __name__=='__main__':
    try: raise SystemExit(main())
    except Exception as exc:
        print(json.dumps({'status':'profile_cleanup_failed','errorType':type(exc).__name__,
                          'errorCode':str(exc)[:96]},sort_keys=True),file=sys.stderr)
        raise SystemExit(2)

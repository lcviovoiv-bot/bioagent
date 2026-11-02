#!/usr/bin/env python3
"""Linux-only Next test launcher. Never builds, schedules jobs or contacts providers."""
import argparse, ctypes, ctypes.util, errno, hashlib, json, os, platform, select, signal, stat, subprocess, sys, time
from pathlib import Path

EXPECTED_REV='9aa3ea46ac92a57071db45d3915f713db9a7d12f'
NFT_TABLE='codex_payment_it'
def fail(message): raise RuntimeError(message)
def sha_file(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for data in iter(lambda:f.read(1024*1024),b''): h.update(data)
    return h.hexdigest()
def verify_status(raw):
    # porcelain -z records have two status bytes, a space, and a pathname.
    for entry in raw.split(b'\0'):
        if not entry: continue
        if len(entry)<4 or entry[:3] not in (b'!! ',): fail('checkout has tracked changes or untracked paths')
        if entry[3:] not in (b'node_modules/',b'.next/'): fail('unexpected ignored path in checkout')
def verify_tracked_tree(root,listing):
    root=Path(root).resolve(strict=True)
    for record in listing.split(b'\0'):
        if not record: continue
        metadata,rawpath=record.split(b'\t',1);mode,kind,expected=metadata.split(b' ',2)
        if kind!=b'blob' or mode not in (b'100644',b'100755',b'120000'): fail('unsupported tracked object')
        path=root/os.fsdecode(rawpath)
        if path.is_absolute() and root not in path.parents: fail('tracked path escapes checkout')
        st=path.lstat()
        if mode==b'120000':
            if not stat.S_ISLNK(st.st_mode): fail('tracked symlink mismatch')
            resolved=path.resolve(strict=True)
            if resolved!=root and root not in resolved.parents: fail('tracked symlink escapes checkout')
            data=os.fsencode(os.readlink(path));h=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data)
        else:
            if not stat.S_ISREG(st.st_mode) or bool(st.st_mode&stat.S_IXUSR)!=(mode==b'100755'): fail('tracked file mode mismatch')
            resolved=path.resolve(strict=True)
            if root not in resolved.parents: fail('tracked path escapes checkout')
            h=hashlib.sha1();h.update(b'blob '+str(st.st_size).encode()+b'\0')
            with open(path,'rb') as file:
                for data in iter(lambda:file.read(1024*1024),b''): h.update(data)
            after=path.lstat()
            if (st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns)!=(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns): fail('tracked file changed during verification')
        if h.hexdigest().encode()!=expected: fail('tracked content does not match revision')
def tree_digest(root):
    root=Path(root).resolve(strict=True)
    if not root.is_dir(): fail('artifact tree missing')
    h=hashlib.sha256()
    def walk(directory):
        for p in sorted(directory.iterdir(),key=lambda x:os.fsencode(x.name)):
            rel=p.relative_to(root).as_posix(); s=p.lstat(); mode=stat.S_IMODE(s.st_mode)
            if stat.S_ISLNK(s.st_mode):
                resolved=p.resolve(strict=True)
                if resolved!=root and root not in resolved.parents: fail('artifact symlink escapes its tree')
                data=os.readlink(p).encode(); kind=b'L'
            elif stat.S_ISDIR(s.st_mode):
                if mode&0o222: fail('artifact tree must be read-only')
                data=b''; kind=b'D'
            elif stat.S_ISREG(s.st_mode):
                if mode&0o222: fail('artifact tree must be read-only')
                data=bytes.fromhex(sha_file(p)); kind=b'F'
            else: fail('unsupported artifact entry')
            h.update(kind+b'\0'+os.fsencode(rel)+b'\0'+str(mode).encode()+b'\0'+data+b'\0')
            if kind==b'D': walk(p)
    if stat.S_IMODE(root.stat().st_mode)&0o222: fail('artifact root must be read-only')
    walk(root); return h.hexdigest()
def run_capture(args, **kwargs):
    p=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=False,**kwargs)
    if p.returncode: fail('required local verification command failed')
    return p.stdout
def checkout_snapshot(root,node):
    root=Path(root).resolve(strict=True); node=Path(node).resolve(strict=True)
    git_env={'PATH':'/usr/bin:/bin','HOME':'/','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_OPTIONAL_LOCKS':'0','GIT_NO_REPLACE_OBJECTS':'1'}
    def git(*args): return run_capture(['/usr/bin/git','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(root),*args],timeout=60,env=git_env)
    if Path(os.fsdecode(git('rev-parse','--show-toplevel').strip())).resolve(strict=True)!=root: fail('checkout must be repository root')
    if git('rev-parse','HEAD').decode().strip()!=EXPECTED_REV: fail('checkout revision mismatch')
    verify_status(git('status','--porcelain=v1','-z','--ignored','--untracked-files=normal'))
    verify_tracked_tree(root,git('ls-tree','-r','-z','--full-tree',EXPECTED_REV))
    lock=root/'package-lock.json'; installed=root/'node_modules'/'.package-lock.json'
    if not lock.is_file() or not installed.is_file(): fail('npm lock evidence missing')
    cli=root/'node_modules'/'next'/'dist'/'bin'/'next'
    if not cli.is_file() or not (root/'.next'/'BUILD_ID').is_file(): fail('prebuilt Next artifact missing')
    return {'revision':EXPECTED_REV,'packageLockSha256':sha_file(lock),'installedLockSha256':sha_file(installed),
            'nodeSha256':sha_file(node),'dependenciesSha256':tree_digest(root/'node_modules'),'buildSha256':tree_digest(root/'.next')}
def verify_expected(actual,expected):
    if not isinstance(expected,dict) or set(expected)!=set(actual) or expected!=actual: fail('trusted build manifest mismatch')
def checked_manifest(path):
    p=Path(path).resolve(strict=True); st=p.stat()
    if st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)&0o022: fail('manifest must be owned by caller and not group/world writable')
    return json.loads(p.read_text(encoding='utf8'))
def firewall_rules():
    return '''add table inet codex_payment_it
add chain inet codex_payment_it input { type filter hook input priority -300; policy drop; }
add chain inet codex_payment_it output { type filter hook output priority -300; policy drop; }
add chain inet codex_payment_it forward { type filter hook forward priority -300; policy drop; }
add rule inet codex_payment_it input iifname "lo" accept
add rule inet codex_payment_it output oifname "lo" accept
'''
def verify_nft(doc):
    objects=doc.get('nftables') if isinstance(doc,dict) else None
    if not isinstance(objects,list): fail('firewall inspection invalid')
    chains={}; rules=[]; tables=[]
    for item in objects:
        if 'table' in item: tables.append(item['table'])
        if 'chain' in item:
            c=item['chain']; chains[c.get('name')]=c
        if 'rule' in item: rules.append(item['rule'])
    if len(tables)!=1 or tables[0].get('family')!='inet' or tables[0].get('name')!=NFT_TABLE or set(chains)!={'input','output','forward'}: fail('firewall structure mismatch')
    for name,c in chains.items():
        if c.get('family')!='inet' or c.get('table')!=NFT_TABLE or c.get('hook')!=name or c.get('policy')!='drop' or c.get('type')!='filter' or c.get('prio')!=-300: fail('firewall chain mismatch')
    if len(rules)!=2: fail('firewall rules mismatch')
    expected={'input':'iifname','output':'oifname'}; seen=set()
    for rule in rules:
        chain=rule.get('chain'); expr=rule.get('expr')
        if rule.get('family')!='inet' or rule.get('table')!=NFT_TABLE or chain not in expected or chain in seen or not isinstance(expr,list) or len(expr)!=2: fail('firewall rule mismatch')
        if expr[0]!={'match':{'op':'==','left':{'meta':{'key':expected[chain]}},'right':'lo'}} or expr[1]!={'accept':None}: fail('firewall expression mismatch')
        seen.add(chain)
    if seen!=set(expected): fail('missing loopback rule')
def listening_sockets(port):
    matches=[]
    for filename in ('/proc/net/tcp','/proc/net/tcp6'):
        for line in Path(filename).read_text().splitlines()[1:]:
            fields=line.split(); address,hexport=fields[1].split(':')
            if fields[3]=='0A' and int(hexport,16)==port:
                matches.append((filename,address,fields[9]))
    return matches
def listener_inode(port):
    matches=listening_sockets(port)
    if len(matches)!=1: fail('expected exactly one loopback listener')
    if matches[0][0].endswith('tcp6') or matches[0][1]!='0100007F': fail('listener is not IPv4 loopback only')
    return matches[0][2]
def descendants(rootpid):
    parents={}
    for entry in Path('/proc').iterdir():
        if not entry.name.isdigit(): continue
        try:
            text=(entry/'stat').read_text(); fields=text[text.rfind(')')+2:].split(); parents[int(entry.name)]=int(fields[1])
        except (OSError,ValueError,IndexError): pass
    result={rootpid}; changed=True
    while changed:
        old=len(result);result.update(pid for pid,ppid in parents.items() if ppid in result);changed=len(result)!=old
    return result
def owns_socket(pids,inode):
    for pid in pids:
        try:
            for fd in Path(f'/proc/{pid}/fd').iterdir():
                try:
                    if os.readlink(fd)==f'socket:[{inode}]': return pid
                except OSError: pass
        except OSError: pass
    return None
def process_start_ticks(pid):
    text=Path(f'/proc/{pid}/stat').read_text(); fields=text[text.rfind(')')+2:].split()
    if len(fields)<20: fail('process identity unavailable')
    return int(fields[19])
def fixture_paths(root,sqlite):
    root=Path(root).resolve(strict=True);sqlite=Path(sqlite).resolve(strict=True)
    if not root.is_dir() or not sqlite.is_file() or root not in sqlite.parents or sqlite.name!='payment_it.sqlite': fail('isolated fixture SQLite required')
    return root,sqlite
def next_environment(source,fixture_root,sqlite,go_port):
    # Do not inherit NODE_OPTIONS, proxy settings, loaders, production secrets,
    # or arbitrary application flags. Only synthetic payment values are allowed.
    result={'PATH':'/usr/bin:/bin','HOME':str(fixture_root),'TMPDIR':str(fixture_root),'NODE_ENV':'production','NEXT_TELEMETRY_DISABLED':'1',
            'DATABASE_URL':'file:'+str(sqlite),'BIOGENIUS_CONTROL_PROXY':'1','BIOAGENT_CONTROL_PAYMENT_V2':'1',
            'BIOGENIUS_CONTROL_URL':f'http://127.0.0.1:{go_port}','BIOGENIUS_PUBLIC_URL':'https://it.invalid',
            'BIOAGENT_PAYMENT_RECONCILIATION_V1':'0','LIVE_PAYMENTS':'1','PAYMENT_SANDBOX':'0'}
    names=('BIOGENIUS_CONTROL_SERVICE_TOKEN','WECHAT_PAY_APPID','WECHAT_PAY_MCHID','WECHAT_PAY_SERIAL','WECHAT_PAY_PRIVATE_KEY','WECHAT_PAY_APIV3_KEY','WECHAT_PAY_PLATFORM_SERIAL','WECHAT_PAY_PUBLIC_KEY')
    for name in names:
        value=source.get(name)
        if not value or '\x00' in value: fail('synthetic test configuration incomplete')
        result[name]=value
    if not result['WECHAT_PAY_APPID'].startswith('it_') or not result['WECHAT_PAY_MCHID'].startswith('it_') or not result['WECHAT_PAY_PLATFORM_SERIAL'].startswith('IT_'): fail('synthetic merchant and platform identity required')
    if len(result['WECHAT_PAY_APIV3_KEY'])!=32 or not result['WECHAT_PAY_APIV3_KEY'].isascii(): fail('synthetic API key must be 32 ASCII bytes')
    return result
def verified_native_arch(machine,native):
    # Linux audit tokens: AUDIT_ARCH_X86_64 and AUDIT_ARCH_AARCH64. A native
    # context must match the actual 64-bit process; compat ABIs are not added.
    expected={'x86_64':0xc000003e,'aarch64':0xc00000b7}
    if ctypes.sizeof(ctypes.c_void_p)!=8 or sys.byteorder!='little' or machine not in expected or native!=expected[machine]: fail('unsupported or mismatched native seccomp architecture')
    return native
def unix_family_rule(): return (0,7,0xffffffff,1)
def install_seccomp():
    # A descendant must not escape the network namespace by creating or joining
    # another namespace, or modify the privileged namespace manager via ptrace.
    # Fail closed if libseccomp/kernel support is unavailable.
    library=ctypes.util.find_library('seccomp')
    if not library: fail('libseccomp required')
    lib=ctypes.CDLL(library,use_errno=True)
    lib.seccomp_arch_native.argtypes=[];lib.seccomp_arch_native.restype=ctypes.c_uint32
    verified_native_arch(platform.machine(),lib.seccomp_arch_native())
    lib.seccomp_init.argtypes=[ctypes.c_uint32];lib.seccomp_init.restype=ctypes.c_void_p
    lib.seccomp_arch_exist.argtypes=[ctypes.c_void_p,ctypes.c_uint32];lib.seccomp_arch_exist.restype=ctypes.c_int
    lib.seccomp_attr_set.argtypes=[ctypes.c_void_p,ctypes.c_int,ctypes.c_uint32];lib.seccomp_attr_set.restype=ctypes.c_int
    lib.seccomp_attr_get.argtypes=[ctypes.c_void_p,ctypes.c_int,ctypes.POINTER(ctypes.c_uint32)];lib.seccomp_attr_get.restype=ctypes.c_int
    lib.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];lib.seccomp_syscall_resolve_name.restype=ctypes.c_int
    lib.seccomp_rule_add_array.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_int,ctypes.c_uint,ctypes.c_void_p];lib.seccomp_rule_add_array.restype=ctypes.c_int
    lib.seccomp_load.argtypes=[ctypes.c_void_p];lib.seccomp_load.restype=ctypes.c_int
    lib.seccomp_release.argtypes=[ctypes.c_void_p]
    class Cmp(ctypes.Structure): _fields_=[('arg',ctypes.c_uint),('op',ctypes.c_int),('datum_a',ctypes.c_uint64),('datum_b',ctypes.c_uint64)]
    ctx=lib.seccomp_init(0x7fff0000)
    if not ctx: fail('seccomp initialization failed')
    def deny(name,err=errno.EPERM,cmp=None):
        number=lib.seccomp_syscall_resolve_name(name.encode())
        if number<0: fail('required seccomp syscall unavailable')
        action=0x00050000|err
        ptr=ctypes.byref(cmp) if cmp is not None else None
        if lib.seccomp_rule_add_array(ctx,action,number,1 if cmp is not None else 0,ptr)!=0: fail('seccomp rule failed')
    try:
        # Explicitly keep the default kill action on any non-native ABI.
        badarch=ctypes.c_uint32()
        if lib.seccomp_arch_exist(ctx,0)!=0 or lib.seccomp_attr_set(ctx,2,0)!=0 or lib.seccomp_attr_get(ctx,2,ctypes.byref(badarch))!=0 or badarch.value!=0: fail('native architecture filter unavailable')
        for name in ('unshare','setns','ptrace','process_vm_writev','process_vm_readv','pidfd_getfd','bpf','io_uring_setup'): deny(name)
        deny('clone3',errno.ENOSYS)
        # Network namespaces do not isolate filesystem Unix sockets; forbid
        # new AF_UNIX sockets so a host proxy cannot be used for egress.
        # Kernel socket family is int: ignore upper 32 bits so a raw syscall
        # cannot hide AF_UNIX in a widened argument.
        deny('socket',cmp=Cmp(*unix_family_rule()))
        deny('socketpair',cmp=Cmp(*unix_family_rule()))
        for flag in (0x00020000,0x02000000,0x04000000,0x08000000,0x10000000,0x20000000,0x40000000,0x00000080): deny('clone',cmp=Cmp(0,7,flag,flag))
        libc=ctypes.CDLL(None,use_errno=True)
        if libc.prctl(38,1,0,0,0)!=0 or lib.seccomp_load(ctx)!=0: fail('seccomp load failed')
    finally: lib.seccomp_release(ctx)
def die_with_parent(expected_parent):
    libc=ctypes.CDLL(None,use_errno=True)
    if libc.prctl(1,signal.SIGKILL,0,0,0)!=0 or os.getppid()!=expected_parent: os._exit(127)
def inside(args):
    if sys.platform!='linux': fail('Linux required')
    current=os.stat('/proc/self/ns/net').st_ino
    if args.parent_netns<=0 or current==args.parent_netns: fail('independent network namespace required')
    if os.getpid()!=1: fail('independent PID namespace required')
    root=Path(args.checkout).resolve(strict=True); node=Path(args.node).resolve(strict=True)
    fixture_root,sqlite=fixture_paths(args.fixture_root,args.sqlite)
    expected=checked_manifest(args.manifest);verify_expected(checkout_snapshot(root,node),expected)
    # A private read-only mount prevents the test process from changing verified
    # code and artifacts. The host remains a trusted part of this isolation.
    run_capture(['/usr/bin/mount','--bind',str(root),str(root)],timeout=10)
    run_capture(['/usr/bin/mount','-o','remount,bind,ro',str(root)],timeout=10)
    verify_expected(checkout_snapshot(root,node),expected)
    run_capture(['/usr/sbin/ip','link','set','lo','up'],timeout=10)
    run_capture(['/usr/sbin/nft','-f','-'],input=firewall_rules().encode(),timeout=10)
    nft=json.loads(run_capture(['/usr/sbin/nft','-j','list','table','inet',NFT_TABLE],timeout=10));verify_nft(nft)
    if listening_sockets(args.port): fail('Next port already occupied')
    cli=root/'node_modules'/'next'/'dist'/'bin'/'next'
    env=next_environment(os.environ,fixture_root,sqlite,args.go_port)
    command=['/usr/bin/setpriv','--bounding-set=-all','--inh-caps=-all','--ambient-caps=-all','--no-new-privs',str(node),str(cli),'start','--hostname','127.0.0.1','--port',str(args.port)]
    child=subprocess.Popen(command,cwd=root,env=env,start_new_session=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,close_fds=True,preexec_fn=install_seccomp)
    try:
        end=time.monotonic()+30; owner=None
        while time.monotonic()<end:
            if child.poll() is not None: fail('Next process exited before readiness')
            try: owner=owns_socket(descendants(child.pid),listener_inode(args.port))
            except RuntimeError: owner=None
            if owner: break
            time.sleep(.1)
        if not owner: fail('Next listener ownership not verified')
        verify_expected(checkout_snapshot(root,node),expected)
        verify_nft(json.loads(run_capture(['/usr/sbin/nft','-j','list','table','inet',NFT_TABLE],timeout=10)))
        print(json.dumps({'ready':True,'namespacePid':os.getpid(),'netnsInode':current,'nextPid':owner,'port':args.port,'manifest':expected},sort_keys=True),flush=True)
        child.wait()
        if child.returncode: fail('Next process failed')
    finally:
        # Do not remove the firewall: other test processes may still share this
        # namespace. Kernel destroys rules when the last namespace user exits.
        try: os.killpg(child.pid,signal.SIGTERM)
        except ProcessLookupError: pass
        try: child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try: os.killpg(child.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            child.wait()
def main():
    p=argparse.ArgumentParser();p.add_argument('--checkout',required=True);p.add_argument('--node',required=True);p.add_argument('--manifest',required=True);p.add_argument('--fixture-root',required=True);p.add_argument('--sqlite',required=True);p.add_argument('--port',type=int,required=True);p.add_argument('--go-port',type=int,required=True);p.add_argument('--inside',action='store_true');p.add_argument('--parent-netns',type=int,default=0);args=p.parse_args()
    if sys.platform!='linux' or not 1024<=args.port<=65535 or not 1024<=args.go_port<=65535 or args.port==args.go_port: fail('Linux and distinct unprivileged ports are required')
    if args.inside: return inside(args)
    expected=checked_manifest(args.manifest);verify_expected(checkout_snapshot(args.checkout,args.node),expected)
    netns=os.stat('/proc/self/ns/net').st_ino
    fixture_root,sqlite=fixture_paths(args.fixture_root,args.sqlite)
    safe_env=next_environment(os.environ,fixture_root,sqlite,args.go_port)
    cmd=['/usr/bin/unshare','--user','--map-root-user','--net','--mount','--pid','--fork','--mount-proc','--kill-child=KILL','--propagation','private','/usr/bin/python3','-I',str(Path(__file__).resolve()),'--inside','--parent-netns',str(netns),'--checkout',args.checkout,'--node',args.node,'--manifest',args.manifest,'--fixture-root',args.fixture_root,'--sqlite',args.sqlite,'--port',str(args.port),'--go-port',str(args.go_port)]
    # unshare must be a new process group so termination cleans up the owned Next tree.
    parent_pid=os.getpid()
    child=subprocess.Popen(cmd,start_new_session=True,env=safe_env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,close_fds=True,preexec_fn=lambda:die_with_parent(parent_pid))
    try:
        ready,_,_=select.select([child.stdout],[],[],45)
        if not ready: fail('isolated startup timed out')
        line=child.stdout.readline()
        if not line or len(line)>65536: fail('isolated startup did not attest readiness')
        event=json.loads(line)
        if event.get('ready') is not True or event.get('namespacePid')!=1: fail('invalid namespace attestation')
        candidates=[]; next_candidates=[]
        for pid in descendants(child.pid):
            try:
                status=Path(f'/proc/{pid}/status').read_text(); nsline=next(x for x in status.splitlines() if x.startswith('NSpid:'))
                nspids=[int(x) for x in nsline.split()[1:]]
                if os.stat(f'/proc/{pid}/ns/net').st_ino==event['netnsInode']:
                    if nspids[-1]==1: candidates.append(pid)
                    if nspids[-1]==event['nextPid']: next_candidates.append(pid)
            except (OSError,StopIteration,ValueError,IndexError): pass
        if len(candidates)!=1 or len(next_candidates)!=1: fail('host process identities not verified')
        event['namespacePid']=candidates[0]
        event['nextPid']=next_candidates[0]
        event['namespaceStartTicks']=process_start_ticks(candidates[0]);event['nextStartTicks']=process_start_ticks(next_candidates[0]);event['bootId']=Path('/proc/sys/kernel/random/boot_id').read_text().strip()
        print(json.dumps(event,sort_keys=True),flush=True)
        returncode=child.wait()
    finally:
        try: os.killpg(child.pid,signal.SIGTERM)
        except ProcessLookupError: pass
        try: child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try: os.killpg(child.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            child.wait()
    if returncode: fail('isolated Next startup failed')
if __name__=='__main__':
    def stop(_signum,_frame): raise SystemExit(143)
    signal.signal(signal.SIGTERM,stop)
    try: main()
    except Exception: print('isolated Next startup refused or failed',file=sys.stderr);sys.exit(1)

#!/usr/bin/env python3
"""Capability probe: no Next, provider calls, jobs, host firewall edits or data writes."""
import argparse, ctypes, ctypes.util, errno, importlib.util, json, os, platform, socket, subprocess, sys
from pathlib import Path

def module():
    path=Path(__file__).with_name('payment-next-isolated.py')
    spec=importlib.util.spec_from_file_location('payment_next_isolated',path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def seccomp_check():
    m=module(); machine=platform.machine()
    before=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);before.close()
    pair=socket.socketpair(socket.AF_UNIX,socket.SOCK_DGRAM);pair[0].close();pair[1].close()
    lib=ctypes.CDLL(ctypes.util.find_library('seccomp'));lib.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];lib.seccomp_syscall_resolve_name.restype=ctypes.c_int
    socket_nr=lib.seccomp_syscall_resolve_name(b'socket')
    if socket_nr<0: raise RuntimeError('native socket syscall unavailable')
    libc=ctypes.CDLL(None,use_errno=True);libc.syscall.restype=ctypes.c_long
    def widened_socket():
        ctypes.set_errno(0);return libc.syscall(ctypes.c_long(socket_nr),ctypes.c_ulonglong(0x100000001),ctypes.c_long(socket.SOCK_STREAM),ctypes.c_long(0))
    descriptor=widened_socket()
    if descriptor<0: raise RuntimeError('baseline widened socket unavailable')
    os.close(descriptor)
    pair_nr=lib.seccomp_syscall_resolve_name(b'socketpair')
    if pair_nr<0: raise RuntimeError('native socketpair syscall unavailable')
    def widened_pair():
        fds=(ctypes.c_int*2)();ctypes.set_errno(0)
        result=libc.syscall(ctypes.c_long(pair_nr),ctypes.c_ulonglong(0x100000001),ctypes.c_long(socket.SOCK_DGRAM),ctypes.c_long(0),ctypes.byref(fds))
        return result,fds
    result,fds=widened_pair()
    if result!=0: raise RuntimeError('baseline widened socketpair unavailable')
    os.close(fds[0]);os.close(fds[1])
    m.install_seccomp()
    try: socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
    except OSError as e:
        if e.errno!=errno.EPERM: raise RuntimeError('unexpected socket denial')
    else: raise RuntimeError('AF_UNIX was not denied')
    if widened_socket()!=-1 or ctypes.get_errno()!=errno.EPERM: raise RuntimeError('widened AF_UNIX was not denied')
    result,_=widened_pair()
    if result!=-1 or ctypes.get_errno()!=errno.EPERM: raise RuntimeError('widened AF_UNIX socketpair was not denied')
    test=socket.socket(socket.AF_INET,socket.SOCK_STREAM);test.close()
    status=Path('/proc/self/status').read_text()
    if not any(x.split()==['Seccomp:','2'] for x in status.splitlines()) or not any(x.split()==['NoNewPrivs:','1'] for x in status.splitlines()): raise RuntimeError('kernel filter status unavailable')
    ctypes.set_errno(0)
    if libc.unshare(0x40000000)!=-1 or ctypes.get_errno()!=errno.EPERM: raise RuntimeError('unshare not denied')
    print(json.dumps({'seccompLoaded':True,'unixSocketDenied':True,'widenedUnixSocketDenied':True,'widenedUnixSocketPairDenied':True,'inetSocketCreationAllowed':True,'unshareDenied':True,'architecture':machine}),flush=True)
def inner(parent_fd):
    m=module()
    if os.getpid()!=1 or parent_fd<3 or os.fstat(parent_fd).st_ino==os.stat('/proc/self/ns/net').st_ino: raise RuntimeError('new network and PID namespaces required')
    subprocess.run(['/usr/sbin/ip','link','set','lo','up'],check=True,timeout=5,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    subprocess.run(['/usr/sbin/nft','-f','-'],input=m.firewall_rules().encode(),check=True,timeout=5,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    raw=subprocess.run(['/usr/sbin/nft','-j','list','table','inet',m.NFT_TABLE],check=True,timeout=5,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL).stdout
    m.verify_nft(json.loads(raw))
    check=subprocess.run(['/usr/bin/python3','-I',str(Path(__file__).resolve()),'--seccomp-child'],check=True,timeout=10,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    result=json.loads(check.stdout);result.update({'isolatedNetworkNamespace':True,'isolatedPidNamespace':True,'nftPolicyVerified':True,'loopbackConfigured':True,'actualProviderRequests':0,'nextStarted':False})
    print(json.dumps(result,sort_keys=True),flush=True)
def probe():
    if sys.platform!='linux': raise RuntimeError('Linux required')
    required=('/usr/bin/python3','/usr/bin/unshare','/usr/bin/mount','/usr/bin/setpriv','/usr/sbin/ip','/usr/sbin/nft')
    missing=[p for p in required if not os.path.isfile(p) or not os.access(p,os.X_OK)]
    if missing: raise RuntimeError('required tool unavailable: '+','.join(missing))
    fd=os.open('/proc/self/ns/net',os.O_RDONLY)
    try:
        cmd=['/usr/bin/unshare','--user','--map-root-user','--net','--mount','--pid','--fork','--mount-proc','--kill-child=KILL','--propagation','private','/usr/bin/python3','-I',str(Path(__file__).resolve()),'--inner','--parent-fd',str(fd)]
        env={'PATH':'/usr/bin:/bin','HOME':'/'}
        result=subprocess.run(cmd,pass_fds=(fd,),env=env,check=True,timeout=30,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        output=json.loads(result.stdout);output['requiredProgramsPresent']=True;print(json.dumps(output,sort_keys=True),flush=True)
    finally: os.close(fd)
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--inner',action='store_true');parser.add_argument('--parent-fd',type=int,default=-1);parser.add_argument('--seccomp-child',action='store_true');args=parser.parse_args()
    try:
        if args.inner: inner(args.parent_fd)
        elif args.seccomp_child: seccomp_check()
        else: probe()
    except Exception: print('isolation capability probe unavailable or failed',file=sys.stderr);sys.exit(1)

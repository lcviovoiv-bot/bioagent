#!/usr/bin/env python3
"""Bound one controlled Slurm test process. No scheduling or provider I/O."""
import ctypes,errno,json,math,os,signal,subprocess,sys,tempfile,time
from pathlib import Path

ACTIVE_SECONDS=13*60
TERM_GRACE_SECONDS=90
KILL_REAP_SECONDS=15
def set_subreaper():
    libc=ctypes.CDLL(None,use_errno=True);value=ctypes.c_int()
    if libc.prctl(36,1,0,0,0)!=0 or libc.prctl(37,ctypes.byref(value),0,0,0)!=0 or value.value!=1: raise RuntimeError('subreaper unavailable')
def die_with_parent(parent):
    libc=ctypes.CDLL(None,use_errno=True)
    if libc.prctl(1,signal.SIGTERM,0,0,0)!=0 or os.getppid()!=parent: os._exit(127)
def exited_unreaped(pid):
    return os.waitid(os.P_PID,pid,os.WEXITED|os.WNOHANG|os.WNOWAIT) is not None
def group_live(pgid):
    live=[]
    for path in Path('/proc').iterdir():
        if not path.name.isdigit(): continue
        try:
            text=(path/'stat').read_text();fields=text[text.rfind(')')+2:].split()
            if ')' not in text or len(fields)<3:raise RuntimeError('invalid proc stat')
            if int(fields[2])==pgid and fields[0]!='Z':live.append(int(path.name))
        except (FileNotFoundError,ProcessLookupError): pass
    return live
def direct_children():
    # /proc/.../children is optional (CONFIG_CHECKPOINT_RESTORE), including
    # on the target 4.19 kernel. Unreaped children retain their PID, so they
    # cannot disappear while this process scans unless this process reaps them.
    children=set(); parent=os.getpid()
    for path in Path('/proc').iterdir():
        if not path.name.isdigit():continue
        try:
            stat=(path/'stat').read_text()
        except (FileNotFoundError,ProcessLookupError):
            continue # An unrelated process exited during the scan.
        fields=stat[stat.rfind(')')+2:].split()
        if ')' not in stat or len(fields)<2:raise RuntimeError('invalid proc stat')
        if int(fields[1])==parent:children.add(int(path.name))
    return children
def signal_adopted(pid,sig):
    # Parentage anchors PID until wait; pidfd avoids signalling a reused PID.
    libc=ctypes.CDLL(None,use_errno=True);libc.syscall.restype=ctypes.c_long
    fd=libc.syscall(434,pid,0) # pidfd_open on both x86_64 and aarch64
    if fd<0:
        if ctypes.get_errno()!=errno.ENOSYS:return False
        # Only this single-threaded supervisor waits for adopted children.
        # waitid proves parentage without reaping, which pins the PID until
        # our later waitpid even if the child exits before kill().
        try:
            if exited_unreaped(pid):return True
            os.kill(pid,sig)
            return True
        except (ChildProcessError,OSError):return False
    try:
        rc=libc.syscall(424,fd,sig,0,0) # pidfd_send_signal
        return rc==0 or ctypes.get_errno()==errno.ESRCH
    finally:os.close(fd)
def signal_group(pgid,sig):
    try:os.killpg(pgid,sig);return True
    except ProcessLookupError:return True
    except OSError:return False
def record(root,job,result):
    path=root/('cny-refund-supervisor-'+job+'.json')
    fd,tmp=tempfile.mkstemp(prefix='.cny-refund-supervisor-',dir=str(root))
    try:
        with os.fdopen(fd,'w',encoding='utf8') as f:
            json.dump(result,f,sort_keys=True);f.write('\n');f.flush();os.fsync(f.fileno())
        os.link(tmp,path) # Publish complete contents without overwriting an existing receipt.
    finally:
        os.unlink(tmp)
def run(root,worker,job,active_seconds=ACTIVE_SECONDS,grace_seconds=TERM_GRACE_SECONDS,reap_seconds=KILL_REAP_SECONDS):
    try:
        return _run(root,worker,job,active_seconds,grace_seconds,reap_seconds)
    except Exception as exc:
        frames=[]; tb=exc.__traceback__
        while tb:
            frames.append('%s:%d'%(tb.tb_frame.f_code.co_name,tb.tb_lineno));tb=tb.tb_next
        location='>'.join(frames)
        print('supervisor failed: '+type(exc).__name__+' at '+location+' errno='+str(getattr(exc,'errno',None))+'; cleanup status unknown',file=sys.stderr)
        if sys.platform=='linux' and job.isdigit():
            try:
                root=root.resolve(strict=True)
                if root.is_dir():
                    record(root,job,{'jobId':job,'outcome':'supervisor_error','workerExit':None,'workerCleanupVerified':False,'forcedKill':None,'groupRemaining':None,'adoptedRemaining':None,'signalsOk':False,'errorType':type(exc).__name__,'errorLocation':location,'errorErrno':getattr(exc,'errno',None)})
            except Exception as record_exc:
                print('supervisor receipt failed: '+type(record_exc).__name__,file=sys.stderr)
        return 1
def _run(root,worker,job,active_seconds=ACTIVE_SECONDS,grace_seconds=TERM_GRACE_SECONDS,reap_seconds=KILL_REAP_SECONDS):
    if sys.platform!='linux' or not job.isdigit():raise RuntimeError('invalid environment')
    root=root.resolve(strict=True);worker=worker.resolve(strict=True)
    if worker.parent!=root/'scripts' or worker.name!='tianhe-refund-go-pg.sbatch':raise RuntimeError('invalid worker')
    pending={'signal':None}
    def note(sig,_frame):
        if pending['signal'] is None:pending['signal']=sig
    for sig in (signal.SIGTERM,signal.SIGINT,signal.SIGHUP):signal.signal(sig,note)
    set_subreaper(); started=float(os.environ['CNY_REFUND_ENTRY_MONO']); now=time.monotonic()
    if not math.isfinite(started) or not 0 <= now-started <= 1200:raise RuntimeError('invalid entry time')
    deadline=started+active_seconds
    if pending['signal'] is not None:raise RuntimeError('interrupted before worker start')
    env=dict(os.environ,CNY_REFUND_WORKER='1');parent=os.getpid()
    child=subprocess.Popen(['/bin/bash',str(worker)],cwd=root,env=env,stdin=subprocess.DEVNULL,close_fds=True,start_new_session=True,preexec_fn=lambda:die_with_parent(parent))
    reason='completed';forced=False;signals_ok=True;worker_exit=None
    try:
        while not exited_unreaped(child.pid):
            if pending['signal'] is not None or time.monotonic()>=deadline:
                reason='signal' if pending['signal'] is not None else 'deadline'
                signals_ok=signal_group(child.pid,signal.SIGCONT) and signal_group(child.pid,signal.SIGTERM)
                limit=time.monotonic()+grace_seconds
                while not exited_unreaped(child.pid) and time.monotonic()<limit:time.sleep(.2)
                if not exited_unreaped(child.pid):
                    forced=True;signals_ok=signal_group(child.pid,signal.SIGKILL) and signals_ok
                break
            time.sleep(.2)
        if reason=='completed' and time.monotonic()>=deadline:reason='deadline'
        # Keep the leader unreaped while signalling/checking its process group.
        limit=time.monotonic()+reap_seconds
        while not exited_unreaped(child.pid) and time.monotonic()<limit:time.sleep(.2)
        if not exited_unreaped(child.pid):raise RuntimeError('worker termination unconfirmed')
        leftovers=group_live(child.pid)
        if leftovers:
            forced=True;signals_ok=signal_group(child.pid,signal.SIGKILL) and signals_ok
            end=time.monotonic()+reap_seconds
            while group_live(child.pid) and time.monotonic()<end:time.sleep(.2)
        group_remaining=group_live(child.pid)
        # Any escaped descendants adopted by this subreaper are never treated
        # as clean; use pidfds only, and bounded wait rather than stale PIDs.
        adopted=set(); empty_checks=0
        end=time.monotonic()+reap_seconds
        while time.monotonic()<end:
            adopted=direct_children()-{child.pid}
            if adopted:
                empty_checks=0
                for pid in adopted:
                    try:
                        if exited_unreaped(pid):
                            os.waitpid(pid,os.WNOHANG);continue
                    except ChildProcessError:continue
                    forced=True
                    signals_ok=signal_adopted(pid,signal.SIGKILL) and signals_ok
            else:
                empty_checks+=1
                if empty_checks>=2:break
            time.sleep(.2)
        adopted=direct_children()-{child.pid}
        if empty_checks<2:signals_ok=False
        worker_exit=child.wait(timeout=1)
        receipt_path=root/('cny-refund-result-'+job+'.json');receipt=None
        try:
            if receipt_path.is_file() and not receipt_path.is_symlink() and receipt_path.stat().st_size<4096:receipt=json.loads(receipt_path.read_text(encoding='utf8'))
        except (OSError,ValueError):pass
        cleanup=bool(isinstance(receipt,dict) and receipt.get('jobId')==job and receipt.get('cleanup') is True)
        if pending['signal'] is not None:reason='signal'
        passed=bool(reason=='completed' and pending['signal'] is None and not forced and signals_ok and not group_remaining and not adopted and worker_exit==0 and cleanup and receipt.get('test')=='passed' and receipt.get('exit')==0)
        result={'jobId':job,'outcome':'passed' if passed else reason if reason!='completed' else 'failed_or_unknown','workerExit':worker_exit,'workerCleanupVerified':cleanup,'forcedKill':forced,'groupRemaining':len(group_remaining),'adoptedRemaining':len(adopted),'signalsOk':signals_ok}
        record(root,job,result)
        return 0 if passed else 1
    finally:
        # If the supervisor itself errors before a proven worker exit, signal
        # the anchored group but do not claim cleanup without its receipt.
        if worker_exit is None:
            try:
                signal_group(child.pid,signal.SIGCONT);signal_group(child.pid,signal.SIGTERM)
                end=time.monotonic()+grace_seconds
                while not exited_unreaped(child.pid) and time.monotonic()<end:time.sleep(.2)
                signal_group(child.pid,signal.SIGKILL)
                end=time.monotonic()+reap_seconds
                while not exited_unreaped(child.pid) and time.monotonic()<end:time.sleep(.2)
                end=time.monotonic()+reap_seconds
                while time.monotonic()<end:
                    adopted=direct_children()-{child.pid}
                    if not adopted:break
                    for pid in adopted:
                        try:
                            if exited_unreaped(pid):os.waitpid(pid,os.WNOHANG)
                            else:signal_adopted(pid,signal.SIGKILL)
                        except ChildProcessError:pass
                    time.sleep(.2)
            except Exception:pass

if __name__=='__main__':
    try:
        if len(sys.argv)!=3:raise RuntimeError('invalid arguments')
        sys.exit(run(Path(os.environ['SLURM_SUBMIT_DIR']),Path(sys.argv[1]),sys.argv[2]))
    except Exception:print('supervisor failed; cleanup status unknown',file=sys.stderr);sys.exit(1)

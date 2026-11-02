"""Linux container-only synthetic distinct-UID guardian IPC smoke.

No real Docker/provider calls, grants, host mounts or production authorization.
Run only inside an isolated disposable container; UID/GID changes are child-only.
"""
import json,os,select,socket,sys,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'biomni-worker'))
from a1_effect_guardian import EffectGuardian,GuardianBinding,GuardianEffectResult
from a1_guardian_ipc import GuardianServer,GuardianIPCError,call,_send,_receive
from a1_guardian_service import BoundGuardianDispatcher

GUARDIAN_UID=65534;WORKER_UID=65533;OTHER_UID=65532;SHARED_GID=65533

def main():
    if os.geteuid()!=0 or not Path('/.dockerenv').exists():raise SystemExit('container_root_fixture_required')
    root=Path('/work/guardian-uid-fixture');root.mkdir(mode=0o750);os.chmod(root,0o750);os.chown(root,GUARDIAN_UID,SHARED_GID)
    socket_path=str(root/'guardian.sock');ready_r,ready_w=os.pipe();output_r,output_w=os.pipe()
    guardian=os.fork()
    if guardian==0:
        try:
            os.close(ready_r);os.close(output_r);os.close(output_w);os.setgroups([]);os.setgid(SHARED_GID);os.setuid(GUARDIAN_UID)
            binding=GuardianBinding('run','rev','user','project','a'*64,'b'*64,'exec','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
            guardian_core=EffectGuardian(str(root/'guardian.db'),handler=lambda value:GuardianEffectResult('confirmed',{'synthetic':value}),bootstrap_authorizer=lambda b,e:e=='fixture-only')
            guardian_core.register(binding,'fixture-only')
            with GuardianServer(socket_path,WORKER_UID,BoundGuardianDispatcher(guardian_core,binding,request_validator=lambda *_:True)) as server:
                os.write(ready_w,b'1');os.close(ready_w)
                for _ in range(5):
                    try:server.serve_once(time.monotonic()+8)
                    except GuardianIPCError:pass
            os._exit(0)
        except BaseException:os._exit(1)
    os.close(ready_w)
    try:
        if not select.select([ready_r],[],[],5)[0] or os.read(ready_r,1)!=b'1':raise RuntimeError('guardian_not_ready')
        # Unauthorized uid has same group/path access but SO_PEERCRED must reject.
        bad=os.fork()
        if bad==0:
            try:
                os.close(output_r);os.close(output_w);os.setgroups([]);os.setgid(SHARED_GID);os.setuid(OTHER_UID)
                # Verify path/group permissions allow connection first; only
                # after connect is an error/EOF classified as a rejection.
                with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
                    sock.settimeout(3);sock.connect(socket_path)
                    try:
                        _send(sock,{'id':'bad','method':'status','params':{}},time.monotonic()+3)
                        _receive(sock,time.monotonic()+3)
                    except (GuardianIPCError,OSError):os._exit(0)
                os._exit(1)
            except BaseException:os._exit(2)
        _,bad_status=os.waitpid(bad,0)
        worker=os.fork()
        if worker==0:
            try:
                os.close(output_r);os.setgroups([]);os.setgid(SHARED_GID);os.setuid(WORKER_UID)
                def req(i,method,params):return call(socket_path,{'id':str(i),'method':method,'params':params},time.monotonic()+3,server_uid=GUARDIAN_UID)['result']
                a=req(1,'execute',{'operationId':'one','payload':{'fixture':1}})
                b=req(2,'execute',{'operationId':'one','payload':{'fixture':1}})
                c=req(3,'stop',{})
                d=req(4,'execute',{'operationId':'two','payload':{}})
                result={'first':a.get('status'),'replay':b.get('status'),'stop':c.get('status'),'drained':c.get('drained'),'afterStop':d.get('status')}
                os.write(output_w,json.dumps(result).encode());os._exit(0)
            except BaseException:os._exit(1)
        os.close(output_w);data=os.read(output_r,4096);_,worker_status=os.waitpid(worker,0);_,guardian_status=os.waitpid(guardian,0)
        outcome=json.loads(data.decode());outcome.update(guardianUid=GUARDIAN_UID,workerUid=WORKER_UID,otherUidRejected=os.waitstatus_to_exitcode(bad_status)==0,workerExit=os.waitstatus_to_exitcode(worker_status),guardianExit=os.waitstatus_to_exitcode(guardian_status),syntheticOnly=True,productionReady=False)
        print(json.dumps(outcome,sort_keys=True))
        return 0 if (outcome['first']=='completed' and outcome['replay']=='duplicate' and outcome['stop']=='deny_committed' and outcome['drained']=='unknown' and outcome['afterStop']=='denied' and outcome['otherUidRejected'] and outcome['workerExit']==outcome['guardianExit']==0) else 1
    finally:os.close(ready_r);os.close(output_r)

if __name__=='__main__':raise SystemExit(main())

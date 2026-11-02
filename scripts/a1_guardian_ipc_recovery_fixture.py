"""Offline disposable Linux container-only recovery and peer-isolation fixture."""
import json, os, select, socket, sys, threading, time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'biomni-worker'))
from a1_effect_guardian import EffectGuardian, GuardianBinding, GuardianEffectResult
from a1_guardian_host import GuardianHost
from a1_guardian_ipc import call, _send

G=65534; W=65533; C=65532; GROUP=65533

def main():
    if os.geteuid()!=0 or not Path('/.dockerenv').exists(): raise SystemExit('container_fixture_required')
    root=Path('/work/recovery-fixture');root.mkdir(mode=0o750);os.chmod(root,0o750);os.chown(root,G,GROUP)
    data=str(root/'data.sock');control=str(root/'control.sock'); ready_r,ready_w=os.pipe(); result_r,result_w=os.pipe()
    binding=GuardianBinding('run','rev','user','project','a'*64,'b'*64,'exec','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
    payload={'fixture':'only'}
    guardian=os.fork()
    if guardian==0:
        try:
            os.close(ready_r);os.close(result_r);os.close(result_w);os.setgroups([]);os.setgid(GROUP);os.setuid(G);os.umask(0o077)
            def handler(_):
                with (root/'effects').open('a',encoding='ascii') as f:f.write('effect\n');f.flush();os.fsync(f.fileno())
                os.chmod(root/'effects',0o640)
                return GuardianEffectResult('confirmed',{'fixture':'only'})
            core=EffectGuardian(str(root/'db'),handler=handler,bootstrap_authorizer=lambda *_:True,store_results=True,result_authorizer=lambda b,o,d,c:c=='trusted-controller')
            core.register(binding,None)
            host=GuardianHost(guardian=core,binding=binding,data_path=data,worker_uid=W,control_path=control,control_uid=C,request_validator=lambda *_:True,recovery_context_factory=lambda:'trusted-controller')
            errors=[]
            def serve(fn,count):
                for _ in range(count):
                    try:fn(time.monotonic()+12)
                    except Exception:pass # Expected peer rejection and closed client.
            td=threading.Thread(target=serve,args=(host.serve_data_once,3));tc=threading.Thread(target=serve,args=(host.serve_control_once,2))
            td.start();tc.start();os.write(ready_w,b'1');os.close(ready_w);td.join(15);tc.join(15)
            host.close();os._exit(0 if not td.is_alive() and not tc.is_alive() else 1)
        except BaseException:os._exit(2)
    os.close(ready_w)
    def fork_role(uid,fn):
        pid=os.fork()
        if pid==0:
            try:
                os.setgroups([]);os.setgid(GROUP);os.setuid(uid);os._exit(fn())
            except BaseException:os._exit(99)
        return os.waitstatus_to_exitcode(os.waitpid(pid,0)[1])
    try:
        if not select.select([ready_r],[],[],5)[0] or os.read(ready_r,1)!=b'1':raise RuntimeError('guardian_not_ready')
        def worker():
            try:
                (root/'db').read_bytes()
                return 1
            except PermissionError: pass
            req={'id':'first','method':'execute','params':{'operationId':'op','payload':payload}}
            with socket.socket(socket.AF_UNIX) as s:s.connect(data);_send(s,req,time.monotonic()+5)
            retry=call(data,req,time.monotonic()+8,server_uid=G)['result']
            denied=call(data,{'id':'worker','method':'recover_result','params':req['params']},time.monotonic()+5,server_uid=G)
            os.write(result_w,json.dumps({'duplicate':retry.get('status'),'workerDenied':denied.get('ok') is False}).encode())
            return 0 if retry.get('status')=='duplicate' and denied.get('ok') is False else 1
        w=fork_role(W,worker)
        def wrong():
            try:call(control,{'id':'wrong','method':'recover_result','params':{'operationId':'op','payload':payload}},time.monotonic()+5,server_uid=G)
            except Exception:return 0
            return 1
        bad=fork_role(W,wrong)
        def controller():
            out=call(control,{'id':'control','method':'recover_result','params':{'operationId':'op','payload':payload}},time.monotonic()+5,server_uid=G)
            count=len((root/'effects').read_text().splitlines())
            os.write(result_w,json.dumps({'controllerRecovered':out.get('result',{}).get('result')=={'fixture':'only'},'effectCount':count}).encode()+b'\n')
            return 0 if out.get('result',{}).get('result')=={'fixture':'only'} and count==1 else 1
        c=fork_role(C,controller);os.close(result_w);report=os.read(result_r,4096).decode();gs=os.waitstatus_to_exitcode(os.waitpid(guardian,0)[1])
        print(json.dumps({'workerExit':w,'wrongUidRejected':bad==0,'controllerExit':c,'guardianExit':gs,'report':report,'syntheticOnly':True,'productionReady':False},sort_keys=True))
        return 0 if w==bad==c==gs==0 else 1
    finally:os.close(ready_r);os.close(result_r)
if __name__=='__main__':raise SystemExit(main())



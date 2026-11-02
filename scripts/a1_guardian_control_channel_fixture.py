"""Container-only cross-UID test of independent data/control socket loops.
No provider, Docker control, live authority or production credentials.
"""
import json,os,select,sys,threading,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'services'/'biomni-worker'))
from a1_effect_guardian import EffectGuardian,GuardianBinding,GuardianEffectResult
from a1_guardian_ipc import GuardianIPCError,call
from a1_guardian_host import GuardianHost

G=65534;W=65533;C=65532;GROUP=65533

def main():
    if os.geteuid()!=0 or not Path('/.dockerenv').exists():raise SystemExit('container_root_fixture_required')
    root=Path('/work/guardian-control-fixture');root.mkdir(mode=0o750);os.chmod(root,0o750);os.chown(root,G,GROUP)
    data=str(root/'data.sock');control=str(root/'control.sock');ready_r,ready_w=os.pipe();entered_r,entered_w=os.pipe();out_r,out_w=os.pipe();release_r,release_w=os.pipe()
    guardian=os.fork()
    if guardian==0:
        try:
            os.close(ready_r);os.close(entered_r);os.close(out_r);os.close(out_w);os.setgroups([]);os.setgid(GROUP);os.setuid(G)
            binding=GuardianBinding('run','rev','user','project','a'*64,'b'*64,'exec','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
            def handler(value):
                os.write(entered_w,b'1')
                if not select.select([release_r],[],[],5)[0] or os.read(release_r,1)!=b'1':raise RuntimeError('release_timeout')
                return GuardianEffectResult('confirmed',{'fixture':value})
            core=EffectGuardian(str(root/'guardian.db'),handler=handler,bootstrap_authorizer=lambda b,e:e=='fixture-only');core.register(binding,'fixture-only')
            host=GuardianHost(guardian=core,binding=binding,data_path=data,worker_uid=W,control_path=control,control_uid=C,request_validator=lambda *_:True)
            errors=[]
            def data_loop():
                try:
                    for _ in range(2):host.serve_data_once(time.monotonic()+8)
                except BaseException:errors.append('data')
            def control_loop():
                try:host.serve_control_once(time.monotonic()+8)
                except BaseException:errors.append('control')
            td=threading.Thread(target=data_loop);tc=threading.Thread(target=control_loop);td.start();tc.start();os.write(ready_w,b'1');os.close(ready_w)
            td.join(10);tc.join(10);host.close();os._exit(0 if not errors and not td.is_alive() and not tc.is_alive() else 1)
        except BaseException:os._exit(1)
    os.close(ready_w);os.close(entered_w)
    try:
        if not select.select([ready_r],[],[],5)[0] or os.read(ready_r,1)!=b'1':raise RuntimeError('guardian_not_ready')
        worker=os.fork()
        if worker==0:
            try:
                os.close(out_r);os.setgroups([]);os.setgid(GROUP);os.setuid(W)
                first=call(data,{'id':'1','method':'execute','params':{'operationId':'one','payload':{'fixture':1}}},time.monotonic()+6,server_uid=G)['result']
                second=call(data,{'id':'2','method':'execute','params':{'operationId':'two','payload':{}}},time.monotonic()+6,server_uid=G)['result']
                os.write(out_w,json.dumps({'first':first.get('status'),'afterStop':second.get('status')}).encode());os._exit(0)
            except BaseException:os._exit(1)
        if not select.select([entered_r],[],[],5)[0] or os.read(entered_r,1)!=b'1':raise RuntimeError('effect_not_entered')
        controller=os.fork()
        if controller==0:
            try:
                os.close(out_r);os.setgroups([]);os.setgid(GROUP);os.setuid(C)
                result=call(control,{'id':'3','method':'stop','params':{}},time.monotonic()+4,server_uid=G)['result']
                ok=result.get('status')=='deny_committed' and result.get('local_queue_empty') is False and result.get('drained')=='unknown'
                os.write(release_w,b'1')
                os._exit(0 if ok else 1)
            except BaseException:os._exit(2)
        _,cs=os.waitpid(controller,0);os.close(out_w);payload=os.read(out_r,4096);_,ws=os.waitpid(worker,0);_,gs=os.waitpid(guardian,0)
        result=json.loads(payload.decode());result.update(controlWhileEffectActive=os.waitstatus_to_exitcode(cs)==0,workerExit=os.waitstatus_to_exitcode(ws),guardianExit=os.waitstatus_to_exitcode(gs),syntheticOnly=True,productionReady=False)
        print(json.dumps(result,sort_keys=True))
        return 0 if result['controlWhileEffectActive'] and result['first']=='completed' and result['afterStop']=='denied' and result['workerExit']==result['guardianExit']==0 else 1
    finally:os.close(ready_r);os.close(entered_r);os.close(out_r)

if __name__=='__main__':raise SystemExit(main())


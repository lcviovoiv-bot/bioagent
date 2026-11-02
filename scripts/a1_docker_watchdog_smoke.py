"""Synthetic, explicitly invoked independent watchdog process fixture.

No actual approval, lease expiry, external fencing, daemon authentication or A1
cleanup is provided. The only eligible image/script is a fixed offline Alpine
fixture owned by a fresh journal. Failed/late creates remain unknown.
"""
from __future__ import annotations
import argparse,hashlib,json,queue,re,secrets,subprocess,sys,threading,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'services'/'biomni-worker'))
import a1_docker_cleanup as cleanup
import a1_docker_policy as policy
from a1_docker_grant_binding import DockerGrantBinding
from a1_docker_offline_probe import OfflineProbe,ProbeJournal,IMAGE,IMAGE_ID
from a1_docker_watchdog import run_once

class SyntheticAuthority:
    def __init__(self,reason):self.reason=reason
    def claim_stop(self,binding):
        if self.reason not in ('cancel','expired'):raise ValueError('fixture_reason_invalid')
        # Test-only assertion; it does not constitute real fencing or approval.
        return {'binding':binding,'decision':'fenced_stop'}

class FixtureEngine:
    def __init__(self,probe,daemon,owner):self.probe,self.daemon,self.owner=probe,daemon,owner
    def fingerprint(self):
        value=self.probe._call(['info','--format','{{.ID}}'])
        return hashlib.sha256((self.probe.host+'\n'+value).encode()).hexdigest()
    def inspect_exact(self,cid):
        obj=self.probe._inspect('container',cid)
        self.probe._verify_container(obj,cid=cid,owner=self.owner,memory=128*1024*1024,pids=32,script='sleep 30')
        return {'containerId':obj['Id'],'owner':self.owner,'imageDigest':obj['Image'],'running':obj['State']['Running']}
    def stop_remove_exact(self,binding):
        if self.fingerprint()!=self.daemon or binding['daemonIdentity']!=self.daemon:return 'unknown'
        info=self.inspect_exact(binding['containerId'])
        if info['containerId']!=binding['containerId'] or info['imageDigest']!=IMAGE_ID or binding['owner']!=self.owner:return 'unknown'
        return cleanup.remove_owned_container(container_id=binding['containerId'],owner=self.owner,docker_executable=self.probe.exe,docker_config=self.probe.config,daemon_host=self.probe.host).docker_removal


def main():
    p=argparse.ArgumentParser()
    for name in ('docker-executable','docker-config','docker-host','journal','binding-db','reason'):p.add_argument('--'+name,required=True)
    p.add_argument('--actor',action='store_true');p.add_argument('--run-key');p.add_argument('--owner');p.add_argument('--daemon');args=p.parse_args()
    if args.reason not in ('cancel','expired'):raise ValueError('invalid_fixture_reason')
    journal_path=Path(args.journal);binding_path=Path(args.binding_db)
    if args.actor:
        if not all((args.run_key,args.owner,args.daemon)):raise ValueError('fixture_actor_invalid')
        probe=OfflineProbe(journal=ProbeJournal(journal_path),docker_executable=args.docker_executable,docker_config=args.docker_config,daemon_host=args.docker_host)
        result=run_once(store=DockerGrantBinding(binding_path),run_id=args.run_key,revision_id='fixture-rev',authority=SyntheticAuthority(args.reason),engine=FixtureEngine(probe,args.daemon,args.owner))
        print(json.dumps({'state':result.state,'dockerRemoval':result.docker_removal,'a1CleanupProof':result.a1_cleanup_proof}),flush=True)
        return 0 if result.state=='docker_removed' and result.a1_cleanup_proof=='unknown' else 1
    for path in (journal_path,binding_path):
        with path.open('x',encoding='utf-8'):pass
    journal=ProbeJournal(journal_path);probe=OfflineProbe(journal=journal,docker_executable=args.docker_executable,docker_config=args.docker_config,daemon_host=args.docker_host)
    key='watchdog-'+secrets.token_hex(10);owner=secrets.token_hex(32)
    budget=policy.ResourceEnvelope(160,32,128,500,250,250,1000,32,1,10)
    argv=policy.payload_create_argv(key,IMAGE,budget);name=argv[argv.index('--name')+1];journal.claim(key,owner,name)
    supervisor=[sys.executable,str(ROOT/'scripts'/'a1_docker_orphan_smoke.py'),'--child','--run-key',key,'--docker-executable',args.docker_executable,'--docker-config',args.docker_config,'--docker-host',args.docker_host,'--journal',str(journal_path)]
    proc=None;observed=False;result={'syntheticOnly':True,'reason':args.reason,'supervisorKilled':False,'runningAfterSupervisorDeath':False,'independentActorRemoved':False,'fallbackRemoved':False,'lateCreateUnresolved':True,'a1CleanupProof':'unknown','productionReady':False}
    try:
        proc=subprocess.Popen(supervisor,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        lines=queue.Queue();threading.Thread(target=lambda:lines.put(proc.stdout.readline()),daemon=True).start()
        if json.loads(lines.get(timeout=45))!={'ready':True}:raise ValueError('fixture_not_ready')
        ro,rn,cid,state=journal.get(key)
        if (ro,rn,state)!=(owner,name,'running') or not re.fullmatch(r'[a-f0-9]{64}',cid or ''):raise ValueError('journal_invalid')
        proc.kill();proc.wait(timeout=5);result['supervisorKilled']=proc.returncode!=0
        info=probe._inspect('container',cid)
        if info.get('Id')!=cid or info.get('Name')!='/'+name or info.get('Image')!=IMAGE_ID or (info.get('Config',{}).get('Labels') or {}).get(cleanup.OWNER_LABEL)!=owner:raise ValueError('identity_mismatch')
        result['runningAfterSupervisorDeath']=info.get('State',{}).get('Running') is True;observed=True
        daemon=FixtureEngine(probe,'',owner).fingerprint();image=IMAGE_ID
        manifest={'runId':key,'revisionId':'fixture-rev','userId':'fixture-user','projectId':'fixture-project','imageDigest':image};raw=json.dumps(manifest,separators=(',',':'))
        grant={'runId':key,'revisionId':'fixture-rev','userId':'fixture-user','projectId':'fixture-project','approvedContentDigest':hashlib.sha256(b'bioagent-approved-content-v1\n'+raw.encode()).hexdigest(),'manifestJson':raw,'state':'claimed','executionId':'fixture-exec','instance':'fixture-instance','startNonce':'fixture-nonce','epoch':1,'leaseUntil':1,'cancelPending':0,'terminalReason':None,'dispatchId':'f'*64}
        holder={k:grant[k] for k in ('executionId','instance','startNonce','epoch')};store=DockerGrantBinding(binding_path);store.provision();store.prepare(grant,daemon_identity=daemon,image_digest=image,owner=owner);store.bind_container(key,'fixture-rev',holder,cid,dispatch_id=grant['dispatchId'])
        actor=[sys.executable,str(Path(__file__).resolve()),'--actor','--run-key',key,'--owner',owner,'--daemon',daemon,'--reason',args.reason,'--docker-executable',args.docker_executable,'--docker-config',args.docker_config,'--docker-host',args.docker_host,'--journal',str(journal_path),'--binding-db',str(binding_path)]
        completed=subprocess.run(actor,capture_output=True,text=True,timeout=40,check=False)
        result['actorExitCode']=completed.returncode
        try:actor_result=json.loads(completed.stdout.strip())
        except ValueError:actor_result={}
        result['independentActorRemoved']=(completed.returncode==0 and actor_result=={'state':'docker_removed','dockerRemoval':'confirmed','a1CleanupProof':'unknown'})
        if result['independentActorRemoved']:journal.record(key,'removed',cid)
    except Exception as exc:result['errorType']=type(exc).__name__
    finally:
        if proc is not None and proc.poll() is None:
            try:proc.kill();proc.wait(timeout=5)
            except (OSError,subprocess.SubprocessError):result['supervisorReapUnknown']=True
        if (proc is None or proc.poll() is not None) and not result['independentActorRemoved']:
            deadline=time.monotonic()+10
            while time.monotonic()<deadline and not result['fallbackRemoved']:
                try:
                    ro,rn,rec_id,state=journal.get(key)
                    if ro!=owner or rn!=name:break
                    info=probe._inspect('container',rec_id or name);cid=info.get('Id')
                    if (not isinstance(cid,str) or not re.fullmatch(r'[a-f0-9]{64}',cid) or (rec_id is not None and rec_id!=cid)
                        or info.get('Name')!='/'+name or info.get('Image')!=IMAGE_ID or (info.get('Config',{}).get('Labels') or {}).get(cleanup.OWNER_LABEL)!=owner):break
                    journal.record(key,'cleanup_pending',cid)
                    status=cleanup.remove_owned_container(container_id=cid,owner=owner,docker_executable=args.docker_executable,docker_config=args.docker_config,daemon_host=args.docker_host)
                    result['fallbackRemoved']=status.docker_removal=='confirmed'
                    if result['fallbackRemoved']:journal.record(key,'removed' if observed else 'removed_create_unresolved',cid)
                    else:time.sleep(.2)
                except Exception:time.sleep(.2)
        result['lateCreateUnresolved']=not (observed and (result['independentActorRemoved'] or result['fallbackRemoved']))
    print(json.dumps(result,sort_keys=True))
    return 0 if result['supervisorKilled'] and result['runningAfterSupervisorDeath'] and result['independentActorRemoved'] and not result['lateCreateUnresolved'] else 1

if __name__=='__main__':raise SystemExit(main())

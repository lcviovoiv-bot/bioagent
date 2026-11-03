"""Synthetic orphan recovery fixture; not a production watchdog or lease.

Parent durably claims one synthetic identity before launch. Recovery is limited
to this exact journal name, random owner, image and full ID. Ambiguous create or
late Docker responses remain unknown and must be reconciled later by an operator.
"""
from __future__ import annotations
import argparse,json,os,queue,re,secrets,subprocess,sys,threading,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'biomni-worker'))
import a1_docker_cleanup as cleanup
import a1_docker_policy as policy
from a1_docker_offline_probe import OfflineProbe, ProbeJournal, IMAGE, IMAGE_ID


def main():
    p=argparse.ArgumentParser()
    for name in ('docker-executable','docker-config','docker-host','journal'):p.add_argument('--'+name,required=True)
    p.add_argument('--child',action='store_true');p.add_argument('--run-key');args=p.parse_args();path=Path(args.journal)
    if not args.child:
        with path.open('x',encoding='utf-8'):pass
    journal=ProbeJournal(path);engine=OfflineProbe(journal=journal,docker_executable=args.docker_executable,docker_config=args.docker_config,daemon_host=args.docker_host)
    if args.child:
        if not args.run_key:raise ValueError('missing_fixture_key')
        key=args.run_key;owner,name,cid,state=journal.get(key)
        if state!='create_pending' or cid is not None:raise ValueError('fixture_claim_invalid')
        budget=policy.ResourceEnvelope(160,32,128,500,250,250,1000,32,1,10)
        argv=policy.payload_create_argv(key,IMAGE,budget)
        if argv[argv.index('--name')+1]!=name:raise ValueError('fixture_name_invalid')
        argv[argv.index('--entrypoint')+1]='/bin/sh';argv[2:2]=['--label',f'{cleanup.OWNER_LABEL}={owner}'];argv.extend(['-c','sleep 30'])
        engine._verify_image();journal.record(key,'create_inflight');cid=engine._call(argv[1:]);journal.record(key,'created',cid)
        engine._verify_container(engine._inspect('container',cid),cid=cid,owner=owner,memory=128*1024*1024,pids=32,script='sleep 30')
        if engine._call(['start',cid])!=cid:raise RuntimeError('start_failed')
        journal.record(key,'running');print(json.dumps({'ready':True}),flush=True);time.sleep(30);return 0
    key='orphan-'+secrets.token_hex(10);owner=secrets.token_hex(32)
    budget=policy.ResourceEnvelope(160,32,128,500,250,250,1000,32,1,10)
    create_argv=policy.payload_create_argv(key,IMAGE,budget);name=create_argv[create_argv.index('--name')+1];journal.claim(key,owner,name)
    cmd=[sys.executable,str(Path(__file__).resolve()),'--child','--run-key',key,'--docker-executable',args.docker_executable,'--docker-config',args.docker_config,'--docker-host',args.docker_host,'--journal',str(path)]
    proc=None;observed=False;evidence={'syntheticOnly':True,'supervisorKilled':False,'runningAfterSupervisorDeath':False,'dockerRemovalConfirmed':False,'lateCreateUnresolved':True,'a1CleanupProof':'unknown','productionReady':False}
    try:
        proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        lines=queue.Queue();threading.Thread(target=lambda:lines.put(proc.stdout.readline()),daemon=True).start()
        line=lines.get(timeout=45)
        if json.loads(line)!={'ready':True}:raise ValueError('fixture_not_ready')
        recorded_owner,recorded_name,cid,state=journal.get(key)
        if (recorded_owner,recorded_name,state)!=(owner,name,'running') or not re.fullmatch(r'[a-f0-9]{64}',cid or ''):raise ValueError('journal_invalid')
        proc.kill();proc.wait(timeout=5);evidence['supervisorKilled']=proc.returncode!=0
        info=engine._inspect('container',cid)
        if (info.get('Id')!=cid or info.get('Name')!='/'+name or info.get('Image')!=IMAGE_ID or (info.get('Config',{}).get('Labels') or {}).get(cleanup.OWNER_LABEL)!=owner):raise ValueError('identity_mismatch')
        evidence['runningAfterSupervisorDeath']=info.get('State',{}).get('Running') is True
        observed=True
    except Exception as exc:evidence['errorType']=type(exc).__name__
    finally:
        if proc is not None and proc.poll() is None:
            try:proc.kill();proc.wait(timeout=5)
            except (OSError,subprocess.SubprocessError):evidence['supervisorReapUnknown']=True
        # Child is no longer executing before any reconciliation. If create was
        # in flight, a daemon may still create later; 10 seconds of polling is
        # merely best effort, not proof that the object cannot appear later.
        if proc is None or proc.poll() is not None:
            deadline=time.monotonic()+10  # between attempts only; each Docker CLI call has its own timeout
            while time.monotonic()<deadline and not evidence['dockerRemovalConfirmed']:
                try:
                    rec_owner,rec_name,rec_id,state=journal.get(key)
                    if rec_owner!=owner or rec_name!=name:break
                    info=engine._inspect('container',rec_id or name);actual=info.get('Id')
                    if (not isinstance(actual,str) or not re.fullmatch(r'[a-f0-9]{64}',actual)
                        or (rec_id is not None and rec_id!=actual) or info.get('Name')!='/'+name
                        or info.get('Image')!=IMAGE_ID or (info.get('Config',{}).get('Labels') or {}).get(cleanup.OWNER_LABEL)!=owner):break
                    journal.record(key,'cleanup_pending',actual)
                    result=cleanup.remove_owned_container(container_id=actual,owner=owner,docker_executable=args.docker_executable,docker_config=args.docker_config,daemon_host=args.docker_host)
                    evidence['dockerRemovalConfirmed']=result.docker_removal=='confirmed'
                    if evidence['dockerRemovalConfirmed']:
                        journal.record(key,'removed' if observed else 'removed_create_unresolved',actual)
                    else: time.sleep(.2)
                except Exception:time.sleep(.2)
        # Only a previously observed completed create+start and confirmed remove
        # permits this fixture to rule out an outstanding create operation.
        evidence['lateCreateUnresolved']=not (observed and evidence['dockerRemovalConfirmed'])
    print(json.dumps(evidence,sort_keys=True))
    return 0 if (evidence['supervisorKilled'] and evidence['runningAfterSupervisorDeath'] and evidence['dockerRemovalConfirmed'] and not evidence['lateCreateUnresolved']) else 1

if __name__=='__main__':raise SystemExit(main())

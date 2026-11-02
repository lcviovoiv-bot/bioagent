"""Exact bounded local log options; real daemon failure recorded in acceptance evidence."""
import copy,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_restricted_engine import RestrictedDockerEngine
from a1_docker_policy import ResourceEnvelope

class LoggingPolicyTests(unittest.TestCase):
    def setUp(self):
        self.cid='c'*64
        e=RestrictedDockerEngine.__new__(RestrictedDockerEngine)
        e.daemon_id='daemon';e._daemon=lambda:'daemon';e.image='candidate@sha256:'+'a'*64;e._image_id='sha256:'+'b'*64
        e.name='exact-test';e.labels={'owner':'test'};e._image_env=[]
        e.resources=ResourceEnvelope(256,64,128,1000,250,500,60000,32,16,60)
        self.obj={'Id':self.cid,'Name':'/'+e.name,'Image':e._image_id,'State':{'Running':False},'Mounts':[],
                  'Config':{'Image':e.image,'Labels':e.labels,'Entrypoint':['/opt/bioagent/bin/a1-payload'],'Cmd':None,'User':'65534:65534','Env':[],'OpenStdin':True,'Tty':False},
                  'HostConfig':{'NetworkMode':'none','ReadonlyRootfs':True,'Privileged':False,'Binds':None,'Devices':[],
                                'Tmpfs':{'/work':'rw,nosuid,nodev,noexec,size=16m,mode=0700,uid=65534,gid=65534'},
                                'PidMode':'','IpcMode':'private','CapAdd':None,'CapDrop':['ALL'],'SecurityOpt':['no-new-privileges'],
                                'Memory':128*1048576,'MemorySwap':128*1048576,'NanoCpus':500000000,'PidsLimit':32,
                                'LogConfig':{'Type':'local','Config':{'max-size':'32k','max-file':'1','compress':'false'}}}}
        e._json=lambda *args:[self.obj];self.engine=e
    def test_create_disables_compression_for_single_bounded_local_file(self):
        calls=[];self.engine._run=lambda *args:calls.append(args) or self.cid
        self.engine.create()
        self.assertEqual(len(calls),1)
        logargs=[arg for arg in calls[0] if arg.startswith('--log-')]
        self.assertEqual(logargs,['--log-driver=local','--log-opt=max-size=32k','--log-opt=max-file=1','--log-opt=compress=false'])
    def test_exact_observed_log_configuration_accepted(self):
        self.assertIs(self.engine.verify(self.cid,require_stopped=True),self.obj)
    def test_each_log_config_mutation_rejected(self):
        original=copy.deepcopy(self.obj['HostConfig']['LogConfig'])
        bad=[None,{'Type':'json-file','Config':original['Config']},{'Type':'local','Config':{}}]
        for key,value in (('max-size','64k'),('max-file','2'),('compress','true'),('extra','true')):
            bad.append({'Type':'local','Config':{**original['Config'],key:value}})
        for key in original['Config']:
            bad.append({'Type':'local','Config':{k:v for k,v in original['Config'].items() if k!=key}})
        for mutation in bad:
            with self.subTest(mutation=mutation):
                self.obj['HostConfig']['LogConfig']=mutation
                with self.assertRaises(PermissionError):self.engine.verify(self.cid)

if __name__=='__main__':unittest.main()

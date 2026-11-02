"""Exact containment/fence negative fixtures. No daemon or account access."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_guardian_restricted_engine as engine
from a1_guardian_effect_fence import EffectFence,digest
from test_a1_docker_wire_gate import projection

RES={'total_memory_mib':256,'controller_memory_mib':64,'payload_memory_mib':128,'total_cpu_millis':1000,
     'controller_cpu_millis':200,'payload_cpu_millis':500,'cumulative_cpu_millis':10000,'pids':32,'scratch_mib':16,'wall_seconds':30}

def setup_projection():
    p=projection();p['approvedContentDigest']='a'*64;p['executionCaps']={'image':'repo@sha256:'+'1'*64,'resources':dict(RES)};return p


def request(p,cfg,phase='create',cid=None):
    payload={'image':p['executionCaps']['image'],'resources':p['executionCaps']['resources'],'containerId':cid,'daemonId':cfg['daemon_id'],'ownerId':cfg['owner_id']}
    command={'guardianGeneration':p['guardianGeneration'],'storageGeneration':p['storageGeneration'],'operationId':'1'*64,
             'phase':'docker_'+phase,'payloadDigest':digest(payload),'containerId':cid,'daemonId':cfg['daemon_id']}
    return {'phase':phase,'containerId':cid,'binding':engine.holder_binding(p),'command':command}


class ContainmentTests(unittest.TestCase):
    def setUp(self):self.p=setup_projection();self.cfg={'daemon_id':'daemon','owner_id':'b'*64}

    def test_child_full_holder_phase_payload_cid_and_daemon_binding(self):
        good=request(self.p,self.cfg)
        engine.validate_phase_request(good,self.p,self.cfg,None,False)
        for field in engine.BINDING_KEYS:
            bad=copy.deepcopy(good);bad['binding'][field]=False
            with self.subTest(field=field),self.assertRaises(PermissionError):engine.validate_phase_request(bad,self.p,self.cfg,None,False)
        for field in ('phase','payloadDigest','containerId','daemonId','guardianGeneration','storageGeneration'):
            bad=copy.deepcopy(good);bad['command'][field]='tampered'
            with self.subTest(field=field),self.assertRaises(PermissionError):engine.validate_phase_request(bad,self.p,self.cfg,None,False)
        with self.assertRaises(PermissionError):engine.validate_phase_request(good,self.p,self.cfg,'c'*64,False)
        start=request(self.p,self.cfg,'start','c'*64)
        with self.assertRaises(PermissionError):engine.validate_phase_request(start,self.p,self.cfg,None,False)
        with self.assertRaises(PermissionError):engine.validate_phase_request(start,self.p,self.cfg,'c'*64,True)

    def test_read_only_fence_requires_registered_exact_create(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'db';fence=EffectFence(path,self.p['guardianGeneration'],self.p['storageGeneration']);fence.install(self.p)
            class PrivatePath:
                def __init__(self,path):self.path=path
                def is_absolute(self):return True
                def lstat(self):return SimpleNamespace(st_mode=0o100600,st_uid=123,st_nlink=1)
                def __str__(self):return str(self.path)
            with patch.object(engine,'Path',side_effect=PrivatePath),patch.object(engine.os,'geteuid',return_value=123,create=True):
                self.assertIsNone(engine._containment_fence(str(path),self.p,self.cfg))
                with self.assertRaises(PermissionError):engine._containment_fence(str(path),self.p,self.cfg,require_create=True)
                command=request(self.p,self.cfg)['command']
                local={'operationId':command['operationId'],'semanticSlot':'container:0','phase':'create','phasePayloadDigest':command['payloadDigest'],
                       'guardianGeneration':self.p['guardianGeneration'],'storageGeneration':self.p['storageGeneration'],'containerId':None,'daemonId':'daemon'}
                import time
                fence.begin_send(local,{**self.p,**local},time.monotonic()+1)
                self.assertIsNone(engine._containment_fence(str(path),self.p,self.cfg,require_create=True))
                wrong={**self.cfg,'owner_id':'x'*64}
                with self.assertRaises(PermissionError):engine._containment_fence(str(path),self.p,wrong,require_create=True)
                fence.finish(command['operationId'],{'containerId':'c'*64,'daemonId':'daemon'})
                self.assertEqual(engine._containment_fence(str(path),self.p,self.cfg,require_create=True),'c'*64)

    def helper(self,tamper=None,missing=False,known_cid=None,daemon_id='daemon'):
        p=self.p;cfg=self.cfg;cid='c'*64;calls=[];records=[];clock=[100.0]
        labels={'a1.owner':cfg['owner_id'],'a1.storage':p['storageGeneration'],'a1.guardian':p['guardianGeneration'],
                'a1.dispatch':p['dispatchId'],'a1.binding':digest(engine.holder_binding(p))}
        name='bioagent-a1-'+engine.hashlib.sha256(p['dispatchId'].encode()).hexdigest()[:32]
        obj={'Id':cid,'Name':'/'+name,'Image':'sha256:'+'2'*64,'State':{'Running':True},'Mounts':[],
             'Config':{'Image':p['executionCaps']['image'],'Labels':labels,'Entrypoint':['/opt/bioagent/bin/a1-payload'],'Cmd':[],
                'User':'65534:65534','Env':[],'OpenStdin':True,'Tty':False},
             'HostConfig':{'IpcMode':'private','NetworkMode':'none','ReadonlyRootfs':True,'Privileged':False,'Tmpfs':{'/work':'rw,nosuid,nodev,noexec,size=16m,mode=0700,uid=65534,gid=65534'},
                'CapDrop':['ALL'],'LogConfig':{'Type':'local','Config':{'max-size':'32k','max-file':'1','compress':'false'}},
                'SecurityOpt':['no-new-privileges'],'Memory':128*1048576,'MemorySwap':128*1048576,'NanoCpus':500000000,'PidsLimit':32}}
        if tamper:tamper(obj)
        class FakeWire:
            def __init__(self,*a):pass
            def info(self,*a):return {'ID':daemon_id,'OSType':'linux','CgroupVersion':'2','MemoryLimit':True,'SwapLimit':True,'CpuCfsQuota':True,'PidsLimit':True}
            def image(self,*a):raise AssertionError('containment must not depend on image availability')
            def inspect(self,target,*a):
                calls.append(('inspect',target))
                if missing:clock[0]=131;return None
                return obj
            def stop(self,target,*a):calls.append(('stop',target));obj['State']['Running']=False
            def remove(self,target,*a):calls.append(('remove',target))
        class Control:
            def settimeout(self,*a):pass
            def sendall(self,raw):calls.append(('ready',raw))
            def recv(self,*a):return b''
            def close(self):pass
        with patch.object(engine,'os',SimpleNamespace(name='posix',geteuid=lambda:123)),patch.object(engine,'validate_daemon_role_isolation'),patch.object(engine,'_containment_fence',return_value=known_cid),patch.object(engine,'_containment_record',side_effect=lambda path,identity,status,cid=None:records.append((status,cid))),patch.object(engine,'DockerWireClient',FakeWire),patch.object(engine.time,'monotonic',side_effect=lambda:clock[0]),patch.object(engine.time,'sleep'):
            engine._containment_main(Control(),cfg,p,'fixture-only')
        return calls,records

    def test_lost_create_recovers_only_exact_name_and_full_labels(self):
        calls,records=self.helper()
        self.assertTrue(next(target for action,target in calls if action=='inspect').startswith('bioagent-a1-'))
        self.assertEqual([item for item in calls if item[0] in ('stop','remove')],[('stop','c'*64),('remove','c'*64)])
        self.assertEqual(records[-1],('remove_ack_cleanup_unknown','c'*64))

    def test_cid_owner_holder_substitution_never_stops(self):
        mutations=[lambda obj:obj.update(Id='../other'),lambda obj:obj['Config']['Labels'].update({'a1.owner':'x'*64}),
                   lambda obj:obj['Config']['Labels'].update({'a1.binding':'x'*64}),lambda obj:obj.update(Name='/wrong')]
        for mutate in mutations:
            calls,records=self.helper(tamper=mutate)
            self.assertFalse(any(action in ('stop','remove') for action,_ in calls))
            self.assertEqual(records[-1][0],'containment_pending_unknown')

    def test_confirmed_cid_or_daemon_replacement_never_stops(self):
        cases=[self.helper(tamper=lambda obj:obj.update(Id='e'*64),known_cid='c'*64),
               self.helper(daemon_id='other-daemon')]
        for calls,records in cases:
            self.assertFalse(any(action in ('stop','remove') for action,_ in calls))
            self.assertEqual(records[-1][0],'containment_pending_unknown')

    def test_owned_container_policy_or_image_drift_still_stops(self):
        mutations=[lambda obj:obj['HostConfig'].update(NetworkMode='host',Memory=999),
                   lambda obj:obj.update(Image='changed-image'),lambda obj:obj['Config'].update(Image='missing-tag')]
        for mutate in mutations:
            calls,records=self.helper(tamper=mutate)
            self.assertEqual([item for item in calls if item[0] in ('stop','remove')],[('stop','c'*64),('remove','c'*64)])
            self.assertEqual(records[-1],('remove_ack_cleanup_unknown','c'*64))

    def test_404_window_is_pending_never_never_started_or_cleanup(self):
        calls,records=self.helper(missing=True)
        self.assertFalse(any(action in ('stop','remove') for action,_ in calls))
        self.assertIn(('containment_pending_404',None),records)
        self.assertEqual(records[-1],('containment_pending_window_expired',None))

if __name__=='__main__':unittest.main()

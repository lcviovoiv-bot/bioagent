import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_guardian_docker_engine import FixtureDockerEngine, FixtureEngineError, IMAGE, DIGEST, COMMAND, EXPECTED_ENV

class EngineTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.identity = SimpleNamespace(image_id=DIGEST, owner='a'*64, name='bioagent-a1-'+'b'*32)
        self.cid = 'c'*64
        self.container = {'Id':self.cid, 'Name':'/'+self.identity.name, 'Image':'sha256:'+'d'*64,
          'Config':{'Image':IMAGE,'Labels':{'a1.fixture.owner':self.identity.owner,'a1.fixture.image':DIGEST},'User':'65534:65534','Entrypoint':['/usr/local/bin/python'],'Cmd':list(COMMAND),'Env':EXPECTED_ENV,'Healthcheck':{'Test':['NONE']}},
          'HostConfig':{'NetworkMode':'none','ReadonlyRootfs':True,'Privileged':False,'Memory':134217728,'NanoCpus':500000000,'PidsLimit':32,'CapDrop':['ALL'],'CapAdd':None,'SecurityOpt':['no-new-privileges'],'Binds':None,'Devices':None},
          'Mounts':[],'State':{'Running':False}}
    def run_cli(self, args, **kw):
        self.calls.append(args)
        if args[3:5] == ['info','--format']: value = {'OperatingSystem':'Docker Desktop','OSType':'linux','ID':'local-id'}
        elif args[3:5] == ['image','inspect']: value = [{'Id':'sha256:'+'d'*64,'RepoDigests':[IMAGE],'Config':{'Volumes':None,'Env':EXPECTED_ENV}}]
        elif args[3:5] == ['container','inspect']: value = [self.container]
        elif args[3] == 'create': return SimpleNamespace(stdout=self.cid)
        else: return SimpleNamespace(stdout='')
        return SimpleNamespace(stdout=json.dumps(value))
    def test_fixed_create_verify_start_and_exact_cleanup(self):
        with patch('a1_guardian_docker_engine.Path.is_file', return_value=True), patch('a1_guardian_docker_engine.subprocess.run', side_effect=self.run_cli):
            e = FixtureDockerEngine(); self.addCleanup(e.close)
            cid = e.create(self.identity); args = self.calls[-1]
            self.assertIn('--pull',args); self.assertEqual(args[args.index('--pull')+1],'never')
            for flag in ('--network','--read-only','--user','--memory','--cpus','--pids-limit','--cap-drop','--security-opt'): self.assertIn(flag,args)
            self.assertEqual(args[-4:],[IMAGE,*COMMAND]); self.assertTrue(e.verify(self.identity,cid)); e.start(self.identity,cid)
            e.remove_owned(self.identity,cid); self.assertEqual(self.calls[-1][3:],['rm',cid])
    def test_bad_policy_and_owner_cannot_start_or_remove(self):
        with patch('a1_guardian_docker_engine.Path.is_file', return_value=True), patch('a1_guardian_docker_engine.subprocess.run', side_effect=self.run_cli):
            e = FixtureDockerEngine(); self.addCleanup(e.close)
            self.container['HostConfig']['NetworkMode'] = 'bridge'
            with self.assertRaises(FixtureEngineError): e.verify(self.identity,self.cid)
            with self.assertRaises(FixtureEngineError): e.start(self.identity,self.cid)
            self.container['Config']['Labels']['a1.fixture.owner'] = 'e'*64
            with self.assertRaises(FixtureEngineError): e.remove_owned(self.identity,self.cid)
            self.assertFalse(any(x[3] in ('start','rm','stop') for x in self.calls))

if __name__ == '__main__': unittest.main()


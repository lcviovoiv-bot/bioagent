"""Startup wiring tests; mocked platform/config is not Linux runtime acceptance."""
import os
import posixpath
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import test_rpc
rpc=test_rpc.rpc

class GatewayStartup(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='bioagent-gateway-startup-')
        self.addCleanup(self.tmp.cleanup)
        p=Path(self.tmp.name)
        self.config=rpc.Config(token='synthetic-only-token-with-more-than-32-characters',db_path=p/'rpc.sqlite3',enabled=True,sandbox_policy='systemd-restricted-v1',max_cpu_seconds=120,max_memory_mb=4096,max_tool_calls=12,execution_timeout=120,duplicate_wait=2,source_root=p,data_path=p,service_uid=1000,egress_policy='allowlisted-proxy-v1',https_proxy='http://127.0.0.1:3128')

    def test_absent_gateway_stays_unavailable(self):
        with patch.dict(os.environ,{},clear=True):
            self.assertIsNone(rpc.configured_application(self.config).authorized_gateway)

    def test_explicit_linux_gateway_is_installed(self):
        with patch.dict(os.environ,{'BIOAGENT_AUTHORIZED_GUARDIAN_SOCKET':'/run/bioagent/guardian-data.sock','BIOAGENT_AUTHORIZED_GUARDIAN_UID':'1001'},clear=True),patch.object(rpc.sys,'platform','linux'),patch.object(rpc.os,'geteuid',return_value=1000,create=True),patch.object(rpc.os.path,'normpath',side_effect=posixpath.normpath):
            app=rpc.configured_application(self.config)
            self.assertIs(type(app.authorized_gateway),rpc._authorized_dispatch_module().GuardianAuthorizedGateway)

    def test_partial_unsafe_or_same_uid_never_falls_back(self):
        for path,uid,platform in [('/run/bioagent/data.sock',None,'linux'),(None,'1001','linux'),('relative','1001','linux'),('/run/../data','1001','linux'),('/run/data','1000','linux'),('/run/data','0','linux'),('/run/data','+1001','linux'),('/run/data','1001','win32')]:
            env={k:v for k,v in [('BIOAGENT_AUTHORIZED_GUARDIAN_SOCKET',path),('BIOAGENT_AUTHORIZED_GUARDIAN_UID',uid)] if v is not None}
            with self.subTest(path=path,uid=uid,platform=platform),patch.dict(os.environ,env,clear=True),patch.object(rpc.sys,'platform',platform),patch.object(rpc.os,'geteuid',return_value=1000,create=True),patch.object(rpc.os.path,'normpath',side_effect=posixpath.normpath):
                with self.assertRaises(rpc.RpcError) as caught:rpc.configured_application(self.config)
                self.assertEqual(caught.exception.code,'authorized_gateway_configuration_invalid')

if __name__=='__main__':unittest.main()

"""Operator-role DAC rejection; mocks do not establish deployment isolation."""
import sys,stat,types,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_guardian_restricted_engine as engine

class RoleIsolationTests(unittest.TestCase):
    def setUp(self):
        self.config={'docker_socket':'/run/docker.sock','daemon_socket_uid':0,'worker_uid':1002,'daemon_forbidden_uids':[1002,1003,1004]}
        self.info=types.SimpleNamespace(st_uid=0,st_gid=999,st_mode=stat.S_IFSOCK|0o660)
        self.accounts={uid:types.SimpleNamespace(pw_name=str(uid),pw_gid=uid) for uid in (1002,1003,1004)}
        self.groups={str(uid):[uid] for uid in self.accounts}
        self.patches=[patch.dict(sys.modules,{'pwd':types.SimpleNamespace(getpwuid=lambda uid:self.accounts[uid])}),
                      patch.object(engine.os,'geteuid',return_value=1001,create=True),
                      patch.object(engine.os,'getgrouplist',side_effect=lambda name,gid:self.groups[name],create=True),
                      patch.object(engine.os,'lstat',return_value=self.info)]
        for p in self.patches:p.start();self.addCleanup(p.stop)
    def test_isolated_three_roles_allowed(self):
        self.assertIs(engine.validate_daemon_role_isolation(self.config),self.info)
    def test_each_role_primary_or_supplementary_socket_group_rejected(self):
        for uid in self.accounts:
            for primary in (True,False):
                with self.subTest(uid=uid,primary=primary):
                    self.groups[str(uid)]=[999] if primary else [uid,999]
                    self.accounts[uid].pw_gid=999 if primary else uid
                    with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation(self.config)
                    self.groups[str(uid)]=[uid];self.accounts[uid].pw_gid=uid
    def test_each_role_socket_owner_rejected(self):
        for uid in self.accounts:
            with self.subTest(uid=uid):
                self.info.st_uid=uid
                with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation({**self.config,'daemon_socket_uid':uid})
    def test_world_access_and_non_socket_are_rejected(self):
        for mode in (stat.S_IFSOCK|0o666,stat.S_IFREG|0o660):
            self.info.st_mode=mode
            with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation(self.config)
    def test_missing_role_and_unknown_os_account_rejected(self):
        with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation({**self.config,'daemon_forbidden_uids':[1002]})
        del self.accounts[1004]
        with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation(self.config)
    def test_guardian_or_root_cannot_be_untrusted_role(self):
        for uid in (0,1001):
            with self.assertRaises(PermissionError):engine.validate_daemon_role_isolation({**self.config,'daemon_forbidden_uids':[1002,1003,uid]})

if __name__=='__main__':unittest.main()

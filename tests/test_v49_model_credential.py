"""Credential ACL compatibility never grants an extra principal read access."""
import importlib.util
from pathlib import Path
import struct
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services/biomni-worker'))
spec = importlib.util.spec_from_file_location('v49_credential', ROOT / 'docs/biomni-rebuild/evidence/v49-20261026/real-model-broker.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CredentialAclTests(unittest.TestCase):
    def acl(self, entries):
        return struct.pack('<I', 2) + b''.join(struct.pack('<HHI', *entry) for entry in entries)

    def check(self, entries, uid=63386):
        raw = self.acl(entries)
        with mock.patch.object(module.os, 'geteuid', return_value=uid, create=True), mock.patch.object(module.os, 'getxattr', return_value=raw, create=True):
            return module._service_read_acl(7)

    def test_only_the_service_named_user_can_read(self):
        entries = [(1, 4, 0xffffffff), (2, 4, 63386), (4, 0, 0xffffffff), (16, 4, 0xffffffff), (32, 0, 0xffffffff)]
        self.assertTrue(self.check(entries))
        self.assertFalse(self.check(entries, uid=63952))
        self.assertFalse(self.check(entries, uid=0))
        self.assertFalse(self.check(entries + [(2, 4, 63952)]))
        self.assertFalse(self.check(entries + [(8, 4, 63952)]))
        self.assertFalse(self.check(entries + [entries[0]]))

    def test_group_other_write_and_invalid_acl_are_refused(self):
        entries = [(1, 4, 0xffffffff), (2, 4, 63386), (4, 0, 0xffffffff), (16, 4, 0xffffffff), (32, 0, 0xffffffff)]
        for index in (1, 2, 3, 4):
            changed = list(entries)
            tag, permissions, identity = changed[index]
            changed[index] = (tag, permissions | 2, identity)
            self.assertFalse(self.check(changed))
        with mock.patch.object(module.os, 'geteuid', return_value=63386, create=True), mock.patch.object(module.os, 'getxattr', return_value=b'bad', create=True):
            self.assertFalse(module._service_read_acl(7))


if __name__ == '__main__':
    unittest.main()

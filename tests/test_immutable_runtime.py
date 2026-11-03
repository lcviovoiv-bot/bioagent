import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("immutable_runtime", Path(__file__).resolve().parents[1] / "services/biomni-worker/immutable_runtime.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.source, self.runtime = base / "source", base / "runtime"
        self.source.mkdir(); self.runtime.mkdir()
        (self.source / "code.py").write_bytes(b"code")
        (self.runtime / "python").write_bytes(b"runtime")
        self.manifest = base / "manifest.json"
        self.data = {"version": 1, "trees": {
            "source": {"root": str(self.source), "files": {"code.py": hashlib.sha256(b"code").hexdigest()}},
            "runtime": {"root": str(self.runtime), "files": {"python": hashlib.sha256(b"runtime").hexdigest()}},
        }}
        # Windows test files cannot acquire Linux root ownership; test the
        # metadata policy separately and exercise inventory on real files.
        self.metadata = patch.object(module, "check_metadata")
        self.metadata.start(); self.addCleanup(self.metadata.stop)
        self.platform = patch.object(module.sys, "platform", "linux")
        self.platform.start(); self.addCleanup(self.platform.stop)

    def write(self):
        self.manifest.write_text(json.dumps(self.data), encoding="utf-8")

    def test_inventory_and_mutations(self):
        self.write()
        self.assertEqual(module.verify_snapshot(self.manifest)["source"], str(self.source))
        (self.source / "code.py").write_bytes(b"changed")
        with self.assertRaisesRegex(module.SnapshotError, "snapshot_hash_mismatch"):
            module.verify_snapshot(self.manifest)
        (self.source / "code.py").write_bytes(b"code")
        (self.source / "extra").write_bytes(b"extra")
        with self.assertRaisesRegex(module.SnapshotError, "snapshot_unlisted_file"):
            module.verify_snapshot(self.manifest)
        (self.source / "extra").unlink()
        (self.runtime / "python").unlink()
        with self.assertRaisesRegex(module.SnapshotError, "snapshot_missing_file"):
            module.verify_snapshot(self.manifest)

    def test_bad_manifest_and_unreadable_tree_fail_closed(self):
        self.manifest.write_text('{"version":1,"version":1,"trees":{}}', encoding="utf-8")
        with self.assertRaisesRegex(module.SnapshotError, "snapshot_duplicate_key"):
            module.verify_snapshot(self.manifest)

        self.write()
        def bad_walk(root, *, followlinks, onerror):
            onerror(PermissionError())
            yield
        with patch.object(module.os, "walk", bad_walk):
            with self.assertRaisesRegex(module.SnapshotError, "snapshot_walk_failed"):
                module.verify_snapshot(self.manifest)
        self.data["trees"]["source"]["files"] = {"../escape": "0" * 64}
        self.write()
        with self.assertRaisesRegex(module.SnapshotError, "snapshot_invalid_relative_path"):
            module.verify_snapshot(self.manifest)

    def test_non_linux_rejected_before_reading_manifest(self):
        with patch.object(module.sys, "platform", "win32"):
            with self.assertRaisesRegex(module.SnapshotError, "snapshot_linux_required"):
                module.verify_snapshot(self.manifest)

    def test_metadata_rejects_writable_links_and_non_root(self):
        self.metadata.stop()
        for mode, uid, links in [(stat.S_IFREG | 0o644, 0, 1), (stat.S_IFLNK | 0o444, 0, 1),
                                 (stat.S_IFREG | 0o444, 1, 1), (stat.S_IFREG | 0o444, 0, 2)]:
            with self.assertRaises(module.SnapshotError):
                module.check_metadata(SimpleNamespace(st_mode=mode, st_uid=uid, st_nlink=links), immutable=True)
        module.check_metadata(SimpleNamespace(st_mode=stat.S_IFREG | 0o444, st_uid=0, st_nlink=1), immutable=True)


class StorageTests(unittest.TestCase):
    def test_tmpfs_capacity_and_rejections(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            line = f"1 2 0:1 / {path} rw,nosuid - tmpfs tmpfs rw,size=4096k"
            info = SimpleNamespace(f_frsize=4096, f_blocks=1024, f_files=256)
            original = Path.read_text
            def read_text(p, *args, **kwargs):
                if p.name == "mountinfo":
                    return line
                return original(p, *args, **kwargs)
            with patch.object(module.sys, "platform", "linux"), patch.object(module, "checked_path"), \
                 patch.object(Path, "read_text", read_text), patch.object(module.os, "statvfs", return_value=info, create=True):
                self.assertEqual(module.verify_bounded_storage(path, max_bytes=4194304, max_inodes=256)["capacityBytes"], 4194304)
                with self.assertRaisesRegex(module.SnapshotError, "storage_limit_exceeded"):
                    module.verify_bounded_storage(path, max_bytes=4194303, max_inodes=256)
                with self.assertRaisesRegex(module.SnapshotError, "storage_limit_exceeded"):
                    module.verify_bounded_storage(path, max_bytes=4194304, max_inodes=255)
                info.f_files = 0
                with self.assertRaisesRegex(module.SnapshotError, "storage_limit_exceeded"):
                    module.verify_bounded_storage(path, max_bytes=4194304, max_inodes=256)
                info.f_files = 256
                line = line.replace("0:1 / ", "0:1 /subdir ")
                with self.assertRaisesRegex(module.SnapshotError, "storage_mount_invalid"):
                    module.verify_bounded_storage(path, max_bytes=4194304, max_inodes=256)
                line = line.replace("0:1 /subdir ", "0:1 / ")
                line = line.replace("- tmpfs", "- ext4")
                with self.assertRaisesRegex(module.SnapshotError, "storage_mount_invalid"):
                    module.verify_bounded_storage(path, max_bytes=4194304, max_inodes=256)


if __name__ == "__main__":
    unittest.main()

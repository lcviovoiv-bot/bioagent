import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
import a1_runtime_manifest as m


class RuntimeManifestTests(unittest.TestCase):
    def setUp(self):
        self.data = b"synthetic package"
        self.doc = {"schema": 1, "os": "linux", "architecture": "x86_64", "python": "3.11.9",
                    "image_sha256": "a" * 64, "source_tree_sha256": "b" * 64,
                    "artifacts": [{"name": "demo-1.whl", "sha256": hashlib.sha256(self.data).hexdigest()}]}
        self.identity = dict(architecture="x86_64", python_version="3.11.9", image_sha256="a" * 64, source_tree_sha256="b" * 64)

    def encoded(self):
        return json.dumps(self.doc).encode()

    def test_parse_strict(self):
        self.assertEqual(m.parse_manifest(self.encoded()), self.doc)
        for bad in (b'{"schema":1,"schema":1}', b'{}', b'\xff', b' ' * (m.MAX_MANIFEST_BYTES + 1)):
            with self.subTest(bad=bad[:20]), self.assertRaises(m.ManifestError):
                m.parse_manifest(bad)
        for name in ("../evil.whl", "a/b.whl", "a\\b.whl", ".", "https://evil"):
            self.doc["artifacts"][0]["name"] = name
            with self.subTest(name=name), self.assertRaises(m.ManifestError):
                m.parse_manifest(self.encoded())
        self.doc["artifacts"][0]["name"] = "ok.whl"
        self.doc["artifacts"].append(dict(self.doc["artifacts"][0]))
        with self.assertRaises(m.ManifestError):
            m.parse_manifest(self.encoded())

    def test_identity_and_platform_fail_closed(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("BIOAGENT_TEST_TMPDIR")) as tmp:
            Path(tmp, "demo-1.whl").write_bytes(self.data)
            bad = dict(self.identity, image_sha256="c" * 64)
            with self.assertRaises(m.ManifestError):
                m.verify_artifacts(self.encoded(), tmp, **bad)
            if sys.platform != "linux":
                with self.assertRaises(m.ManifestError):
                    m.verify_artifacts(self.encoded(), tmp, **self.identity)
            else:
                self.assertEqual(m.verify_artifacts(self.encoded(), tmp, **self.identity), self.doc)
                Path(tmp, "demo-1.whl").write_bytes(b"tampered")
                with self.assertRaises(m.ManifestError):
                    m.verify_artifacts(self.encoded(), tmp, **self.identity)
                Path(tmp, "demo-1.whl").unlink()
                with self.assertRaises(m.ManifestError):
                    m.verify_artifacts(self.encoded(), tmp, **self.identity)

    @unittest.skipUnless(sys.platform == "linux", "Linux descriptor semantics required")
    def test_extra_entries_and_concurrent_addition_rejected(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("BIOAGENT_TEST_TMPDIR")) as tmp:
            Path(tmp, "demo-1.whl").write_bytes(self.data)
            extra = Path(tmp, "extra.whl")
            extra.write_bytes(b"extra")
            with self.assertRaises(m.ManifestError):
                m.verify_artifacts(self.encoded(), tmp, **self.identity)
            extra.unlink()
            extra.mkdir()
            with self.assertRaises(m.ManifestError):
                m.verify_artifacts(self.encoded(), tmp, **self.identity)
            extra.rmdir()
            original_read = m.os.read
            def add_file(fd, count):
                chunk = original_read(fd, count)
                extra.write_bytes(b"extra")
                return chunk
            with mock.patch.object(m.os, "read", side_effect=add_file):
                with self.assertRaises(m.ManifestError):
                    m.verify_artifacts(self.encoded(), tmp, **self.identity)
    @unittest.skipUnless(sys.platform == "linux", "Linux descriptor semantics required")
    def test_symlink_and_hardlink_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            wheelhouse = Path(tmp, "wheelhouse")
            wheelhouse.mkdir()
            target = Path(tmp, "target")
            target.write_bytes(self.data)
            artifact = wheelhouse / "demo-1.whl"
            artifact.symlink_to(target)
            with self.assertRaises(m.ManifestError):
                m.verify_artifacts(self.encoded(), wheelhouse, **self.identity)
            artifact.unlink()
            os.link(target, artifact)
            with self.assertRaises(m.ManifestError):
                m.verify_artifacts(self.encoded(), wheelhouse, **self.identity)


if __name__ == "__main__":
    unittest.main()



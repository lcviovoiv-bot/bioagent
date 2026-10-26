from __future__ import annotations

import hashlib
import io
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from input_vault import InputVault, InputVaultError


class BoundedStream(io.BytesIO):
    def __init__(self, payload: bytes):
        super().__init__(payload)
        self.max_read = 0

    def read(self, size: int = -1) -> bytes:
        self.max_read = max(self.max_read, size)
        return super().read(size)


@unittest.skipUnless(
    os.name == "posix" and os.open in os.supports_dir_fd,
    "input vault requires POSIX directory descriptors and dir_fd-relative opens",
)
class InputVaultTests(unittest.TestCase):
    def test_same_approved_file_cannot_be_redefined_under_a_new_receipt(self):
        self.upload()
        changed = {**self.identity, 'name': 'changed.tsv'}
        with self.assertRaisesRegex(InputVaultError, 'upload_identity_conflict'):
            self.upload(changed)
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "private-vault"
        self.vault = InputVault(self.root, max_run_bytes=32, max_total_bytes=48, max_files_per_run=2)
        self.payload = b"small scientific input\n"
        self.identity = {
            "runId": str(uuid.uuid4()),
            "revision": 3,
            "inputHash": hashlib.sha256(b"frozen-input-set").hexdigest(),
            "ownerId": "owner-123",
            "projectId": "project-abc",
            "fileId": "file_001",
            "name": "counts.tsv",
            "sha256": hashlib.sha256(self.payload).hexdigest(),
            "sizeBytes": len(self.payload),
        }

    def snapshot(self, identity: dict | None = None) -> dict:
        selected = identity or self.identity
        return {key: selected[key] for key in ("runId", "revision", "inputHash", "ownerId", "projectId")} | {"inputs": [selected]}

    def upload(self, identity: dict | None = None, payload: bytes | None = None):
        identity = identity or self.identity
        payload = self.payload if payload is None else payload
        return self.vault.ingest(identity, BoundedStream(payload), len(payload))

    def test_streams_in_chunks_publishes_private_and_resolves_sealed_memfd_config_shape(self) -> None:
        stream_vault = InputVault(Path(self.temp.name) / "stream-vault", max_run_bytes=2_000_000,
                                  max_total_bytes=2_000_000, max_files_per_run=2)
        stream = BoundedStream(self.payload * 4000)
        identity = dict(self.identity)
        identity["name"] = "large.tsv"
        identity["sizeBytes"] = len(self.payload) * 4000
        identity["sha256"] = hashlib.sha256(stream.getvalue()).hexdigest()
        receipt = stream_vault.ingest(identity, stream, identity["sizeBytes"])

        resolved = stream_vault.resolve(self.snapshot(identity), [receipt])
        alias, (path, digest) = next(iter(resolved.items()))
        self.assertEqual(alias, "f_" + identity["fileId"])
        self.assertEqual(digest, identity["sha256"])
        self.assertEqual(path.read_bytes(), stream.getvalue())
        self.assertLessEqual(stream.max_read, 64 * 1024)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o400)
        stream_root = Path(self.temp.name) / "stream-vault"
        self.assertEqual(stat.S_IMODE(stream_root.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((stream_root / "objects").stat().st_mode), 0o700)
        self.assertNotEqual(path.name, identity["name"])

    def test_exact_duplicate_is_idempotent_but_conflicting_bytes_or_identity_are_rejected(self) -> None:
        first = self.upload()
        duplicate = self.upload()
        self.assertEqual(first, duplicate)
        with self.assertRaisesRegex(InputVaultError, "upload_hash_mismatch"):
            self.upload(payload=b"x" * len(self.payload))
        altered = dict(self.identity, name="other-name.tsv")
        with self.assertRaisesRegex(InputVaultError, "upload_quota_exceeded|upload_identity_conflict"):
            # Different metadata is a distinct identity and must reserve separately.
            self.vault.ingest(altered, io.BytesIO(self.payload), len(self.payload))

    def test_resolution_rejects_scope_receipt_and_object_tampering(self) -> None:
        receipt = self.upload()
        wrong_owner = self.snapshot()
        wrong_owner["ownerId"] = "other-owner"
        with self.assertRaisesRegex(InputVaultError, "snapshot_context_mismatch"):
            self.vault.resolve(wrong_owner, [receipt])
        with self.assertRaisesRegex(InputVaultError, "receipt_invalid|receipt_set_mismatch"):
            self.vault.resolve(self.snapshot(), [])

        path = next((self.root / "objects").iterdir())
        path.chmod(0o600)
        path.write_bytes(b"tampered")
        with self.assertRaisesRegex(InputVaultError, "vault_object_tampered"):
            self.vault.resolve(self.snapshot(), [receipt])

    def test_invalid_host_paths_symlink_and_hardlink_are_rejected(self) -> None:
        path_identity = dict(self.identity, name="../counts.tsv")
        with self.assertRaisesRegex(InputVaultError, "input_identity_invalid"):
            self.vault.ingest(path_identity, io.BytesIO(self.payload), len(self.payload))
        extra_identity = dict(self.identity, hostPath="C:\\private\\counts.tsv")
        with self.assertRaisesRegex(InputVaultError, "input_identity_invalid"):
            self.vault.ingest(extra_identity, io.BytesIO(self.payload), len(self.payload))

        receipt = self.upload()
        stored = next((self.root / "objects").iterdir())
        link = self.root / "outside-link"
        if hasattr(os, "symlink"):
            link.symlink_to(stored)
            with self.assertRaisesRegex(InputVaultError, "vault_object_invalid|vault_object_tampered"):
                self.vault._verify_object(link.name, len(self.payload), self.identity["sha256"])
            link.unlink()
        if hasattr(os, "link"):
            second_link = Path(self.temp.name) / "hardlink"
            os.link(stored, second_link)
            with self.assertRaisesRegex(InputVaultError, "vault_object_invalid"):
                self.vault.resolve(self.snapshot(), [receipt])

    def test_failed_and_interrupted_reservations_keep_quota_after_restart(self) -> None:
        bad = b"x" * len(self.payload)
        with self.assertRaisesRegex(InputVaultError, "upload_hash_mismatch"):
            self.vault.ingest(self.identity, io.BytesIO(bad), len(bad))
        self.vault = InputVault(self.root, max_run_bytes=32, max_total_bytes=48, max_files_per_run=2)
        with self.assertRaisesRegex(InputVaultError, "upload_incomplete_reservation"):
            self.upload()
        larger = dict(self.identity, fileId="second", sizeBytes=len(self.payload) * 2,
                      sha256=hashlib.sha256(self.payload * 2).hexdigest())
        with self.assertRaisesRegex(InputVaultError, "upload_quota_exceeded"):
            self.vault.ingest(larger, io.BytesIO(self.payload * 2), len(self.payload * 2))

    def test_declared_length_and_snapshot_limits_are_enforced(self) -> None:
        with self.assertRaisesRegex(InputVaultError, "upload_length_mismatch"):
            self.vault.ingest(self.identity, io.BytesIO(self.payload + b"x"), len(self.payload) + 1)
        receipt = self.upload()
        oversized = self.snapshot()
        oversized["inputs"] = [self.identity, dict(self.identity, fileId="duplicate")]
        with self.assertRaisesRegex(InputVaultError, "snapshot_quota_exceeded|receipt_set_mismatch"):
            self.vault.resolve(oversized, [receipt])


if __name__ == "__main__":
    unittest.main()

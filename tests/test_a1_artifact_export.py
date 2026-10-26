"""Bounded artifact export protocol tests; all payload I/O stays in temp dirs."""
from __future__ import annotations

import base64
import hashlib
import io
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import a1_sandbox_payload as payload
import a1_sandbox_session as session


class _Process:
    def __init__(self):
        self.stdin = io.BytesIO()

    @staticmethod
    def poll():
        return None


class A1ArtifactExportTests(unittest.TestCase):
    def test_payload_streams_hashable_chunks_with_fixed_mime(self):
        data = b"a" * (payload.ARTIFACT_CHUNK_BYTES + 7)
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "results.csv").write_bytes(data)
            frames = list(payload._artifact_export_frames("x", ["results.csv"], directory))
        self.assertEqual(frames[0], {"id": "x", "type": "artifact_start", "name": "results.csv", "mime": "text/csv"})
        chunks = [base64.b64decode(f["data"], validate=True) for f in frames if f["type"] == "artifact_chunk"]
        self.assertEqual(chunks, [data[:payload.ARTIFACT_CHUNK_BYTES], data[payload.ARTIFACT_CHUNK_BYTES:]])
        end = next(f for f in frames if f["type"] == "artifact_end")
        self.assertEqual((end["size"], end["sha256"]), (len(data), hashlib.sha256(data).hexdigest()))
        self.assertLessEqual(max(map(lambda f: len(f.get("data", "")), frames)), 64 * 1024)
        self.assertEqual(frames[-1], {"id": "x", "type": "artifact_done", "count": 1, "total": len(data)})

    def test_payload_rejects_traversal_absolute_directory_and_device_names(self):
        bad_names = ["../escape.txt", "/tmp/escape.txt", "sub/file.txt", r"sub\file.txt", "CON.txt", "..csv"]
        for name in bad_names:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                frames = list(payload._artifact_export_frames("x", [name], directory))
                self.assertEqual(frames[0]["type"], "artifact_error")

    def test_payload_rejects_symlink_and_hardlink(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source.txt"
            source.write_text("data")
            try:
                (root / "link.txt").symlink_to(source)
            except OSError:
                pass  # Windows without Developer Mode cannot create symlinks.
            else:
                linked = list(payload._artifact_export_frames("s", ["link.txt"], directory))
                self.assertEqual(linked[0]["type"], "artifact_error")

            (root / "hard.txt").hardlink_to(source)
            hardlinked = list(payload._artifact_export_frames("h", ["hard.txt"], directory))
            self.assertEqual(hardlinked[0]["type"], "artifact_error")

    def test_payload_enforces_count_file_and_total_limits(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("a.txt", "b.txt", "c.txt"):
                (root / name).write_bytes(b"123456")
            too_many = list(payload._artifact_export_frames("c", ["a.txt"] * 17, directory))
            self.assertEqual(too_many[0]["type"], "artifact_error")
            with mock.patch.object(payload, "ARTIFACT_MAX_FILE_BYTES", 5):
                too_large = list(payload._artifact_export_frames("f", ["a.txt"], directory))
            self.assertEqual(too_large[0]["type"], "artifact_error")
            with mock.patch.object(payload, "ARTIFACT_MAX_FILE_BYTES", 10), \
                 mock.patch.object(payload, "ARTIFACT_MAX_TOTAL_BYTES", 10):
                total = list(payload._artifact_export_frames("t", ["a.txt", "b.txt"], directory))
            self.assertEqual(total[-1]["type"], "artifact_error")

    def _fake_session(self, frames):
        target = object.__new__(session.A1SandboxSession)
        target._lock = threading.Lock()
        target._closed = False
        target._cancelled = threading.Event()
        target._process = _Process()
        target._session_deadline = time.monotonic() + 30
        target.max_output = 1_048_576
        iterator = iter(frames)
        def wait_frame(request_id, _deadline):
            frame = dict(next(iterator))
            frame["id"] = request_id
            return frame
        target._wait_frame = wait_frame
        target.terminated = 0
        target._terminate = lambda: setattr(target, "terminated", target.terminated + 1)
        return target

    @staticmethod
    def _frames(data, *, digest=None, sequence=0):
        request_id = "export-test"
        return [
            {"id": request_id, "type": "artifact_start", "name": "out.json", "mime": "application/json"},
            {"id": request_id, "type": "artifact_chunk", "name": "out.json", "sequence": sequence,
             "data": base64.b64encode(data).decode("ascii")},
            {"id": request_id, "type": "artifact_end", "name": "out.json", "size": len(data),
             "sha256": digest if digest is not None else hashlib.sha256(data).hexdigest()},
            {"id": request_id, "type": "artifact_done", "count": 1, "total": len(data)},
        ]

    def test_session_recomputes_hash_and_stages_exclusively_after_cleanup(self):
        data = b'{"ok":true}'
        target = self._fake_session(self._frames(data))
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory, 0o700)
            if hasattr(os, "geteuid"):
                result = target.export_artifacts(["out.json"], Path(directory))
                self.assertEqual(Path(result["artifacts"][0]["path"]).read_bytes(), data)
                directory_fd = os.open(directory, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                try:
                    with self.assertRaises(FileExistsError):
                        os.open("out.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory_fd)
                finally:
                    os.close(directory_fd)
            else:
                with mock.patch.object(session.A1SandboxSession, "_stage_artifacts", return_value=[]):
                    target.export_artifacts(["out.json"], Path(directory))
            self.assertEqual(target.terminated, 1)
            self.assertTrue(target._closed)

    def test_session_rejects_forged_hash_and_replayed_chunk_sequence(self):
        data = b"artifact"
        bad_cases = [self._frames(data, digest="0" * 64), self._frames(data, sequence=1)]
        for frames in bad_cases:
            with self.subTest(frames=frames), tempfile.TemporaryDirectory() as directory:
                os.chmod(directory, 0o700)
                target = self._fake_session(frames)
                with self.assertRaises(session.SessionError):
                    target.export_artifacts(["out.json"], Path(directory))
                self.assertEqual(target.terminated, 1)
                self.assertEqual(list(Path(directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main()

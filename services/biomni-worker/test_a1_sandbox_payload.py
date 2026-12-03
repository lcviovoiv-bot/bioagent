"""Unicode artifact names, with every original safety property still enforced.

The four copies of the rule (payload, session, docker frames, approval
snapshot) exist because the payload runs under ``python -I`` inside the
sandbox and cannot import the host modules. This file therefore pins the
behaviour of all four at once so they cannot drift apart silently.

The HTTP ``Content-Disposition`` header is not produced on the Python side:
``_artifact_export_frames`` only yields JSON frames, and the header is built by
``src/app/api/agent-runs/[id]/artifacts/[artifactId]/route.ts`` /
``src/lib/file-download.ts`` as ``filename="<ascii>"; filename*=UTF-8''...``
(RFC 6266). ``test_export_frames_survive_the_ascii_escaped_json_wire`` pins the
only thing Python owns there: the exact Unicode name must survive the wire.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_approval_snapshot as snapshot
import a1_docker_frames as docker_frames
import a1_sandbox_payload as payload
import a1_sandbox_session as session

UNICODE_NAMES = ["数据说明.txt", "研究汇总.csv", "结果-2026_v1.csv"]
TRAVERSAL_NAMES = ["../etc/passwd", "a/b.csv", "a\\b.csv"]
DEVICE_NAMES = ["CON.csv", "con.txt", "COM1.csv", "LPT9.pdf", "NUL.txt"]
LEADING_BAD = [".hidden.csv", "-a.csv", "_a.csv"]


class _Process:
    def __init__(self):
        self.stdin = io.BytesIO()

    @staticmethod
    def poll():
        return None


class ArtifactNameUnicodeTests(unittest.TestCase):
    # ---- acceptance -------------------------------------------------------

    def test_payload_accepts_chinese_and_mixed_names(self):
        self.assertEqual(payload._validated_artifact_names(UNICODE_NAMES), UNICODE_NAMES)

    def test_session_accepts_chinese_and_mixed_names(self):
        self.assertEqual(session._validated_artifact_names(UNICODE_NAMES), UNICODE_NAMES)

    def test_docker_frames_accepts_chinese_and_mixed_names(self):
        self.assertEqual(docker_frames._artifact_names(UNICODE_NAMES), UNICODE_NAMES)

    def test_snapshot_accepts_chinese_and_mixed_names(self):
        for name in UNICODE_NAMES:
            with self.subTest(name=name):
                self.assertTrue(snapshot._name_ok(name))

    # ---- property 2/3: traversal ------------------------------------------

    def test_traversal_names_stay_rejected_everywhere(self):
        for name in TRAVERSAL_NAMES:
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
                    payload._validated_artifact_names([name])
                with self.assertRaises(session.SessionError):
                    session._validated_artifact_names([name])
                with self.assertRaises(docker_frames.FrameError):
                    docker_frames._artifact_names([name])
                self.assertFalse(snapshot._name_ok(name))

    def test_dot_and_dotdot_stay_rejected(self):
        for name in (".", ".."):
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
                    payload._validated_artifact_names([name])
                with self.assertRaises(session.SessionError):
                    session._validated_artifact_names([name])
                self.assertFalse(snapshot._name_ok(name))

    # ---- property 6: Windows device aliases, case-insensitive -------------

    def test_device_aliases_stay_rejected(self):
        for name in DEVICE_NAMES:
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
                    payload._validated_artifact_names([name])
                with self.assertRaises(session.SessionError):
                    session._validated_artifact_names([name])
                with self.assertRaises(docker_frames.FrameError):
                    docker_frames._artifact_names([name])
                # The snapshot checks devices with a separate unchanged matcher.
                self.assertIsNotNone(snapshot._DEVICE.match(name))

    def test_device_alias_check_looks_only_at_the_first_dot_segment(self):
        # "CON.data.csv" is still a reserved device; "CONCEPT.csv" is not.
        with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
            payload._validated_artifact_names(["CON.data.csv"])
        self.assertEqual(payload._validated_artifact_names(["CONCEPT.csv"]), ["CONCEPT.csv"])

    # ---- property 4: no leading separator or dot --------------------------

    def test_leading_dot_dash_underscore_stay_rejected(self):
        for name in LEADING_BAD:
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
                    payload._validated_artifact_names([name])
                with self.assertRaises(session.SessionError):
                    session._validated_artifact_names([name])
                self.assertFalse(snapshot._name_ok(name))

    def test_non_string_and_empty_names_stay_rejected(self):
        for name in (None, 123, b"a.txt", ""):
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
                    payload._validated_artifact_names([name])
                with self.assertRaises(session.SessionError):
                    session._validated_artifact_names([name])
                self.assertFalse(snapshot._name_ok(name))

    # ---- property 5: extension whitelist ---------------------------------

    def test_unknown_extension_stays_rejected(self):
        for name in ("数据说明.exe", "数据说明", "数据说明.TXT"):
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "artifact_type_invalid"):
                    payload._validated_artifact_names([name])

    # ---- length: 128 UTF-8 bytes, not 128 code points ---------------------

    def test_length_limit_is_utf8_bytes_not_code_points(self):
        fits = "a" * 124 + ".csv"
        self.assertEqual(len(fits.encode("utf-8")), 128)
        self.assertEqual(payload._validated_artifact_names([fits]), [fits])

        # 130 bytes but only 46 code points: a code-point limit would accept it.
        wide = "数" * 42 + ".txt"
        self.assertEqual(len(wide), 46)
        self.assertEqual(len(wide.encode("utf-8")), 130)
        with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
            payload._validated_artifact_names([wide])
        with self.assertRaises(session.SessionError):
            session._validated_artifact_names([wide])

        too_long_ascii = "a" * 125 + ".csv"  # 129 bytes
        with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
            payload._validated_artifact_names([too_long_ascii])

    def test_lone_surrogate_is_rejected_not_raised(self):
        with self.assertRaisesRegex(ValueError, "artifact_name_invalid"):
            payload._validated_artifact_names(["bad\ud800.txt"])
        with self.assertRaises(session.SessionError):
            session._validated_artifact_names(["bad\ud800.txt"])
        self.assertFalse(snapshot._name_ok("bad\ud800.txt"))

    # ---- property 7: count and de-duplication ----------------------------

    def test_count_and_duplicate_limits_stay_enforced(self):
        with self.assertRaisesRegex(ValueError, "artifact_manifest_invalid"):
            payload._validated_artifact_names(["a.txt"] * 17)
        with self.assertRaisesRegex(ValueError, "artifact_manifest_invalid"):
            payload._validated_artifact_names(["数据说明.txt", "数据说明.txt"])
        with self.assertRaises(docker_frames.FrameError):
            docker_frames._artifact_names(["a.txt"] * 17)


class ArtifactExportWireTests(unittest.TestCase):
    def test_export_frames_carry_chinese_name_bytes_and_mime(self):
        data = "数据说明".encode("utf-8")
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "数据说明.txt").write_bytes(data)
            frames = list(payload._artifact_export_frames("x", ["数据说明.txt"], directory))
        self.assertEqual(frames[0], {"id": "x", "type": "artifact_start",
                                     "name": "数据说明.txt", "mime": "text/plain"})
        chunks = b"".join(base64.b64decode(f["data"], validate=True)
                          for f in frames if f["type"] == "artifact_chunk")
        self.assertEqual(chunks, data)
        end = next(f for f in frames if f["type"] == "artifact_end")
        self.assertEqual((end["name"], end["size"], end["sha256"]),
                         ("数据说明.txt", len(data), hashlib.sha256(data).hexdigest()))
        self.assertEqual(frames[-1], {"id": "x", "type": "artifact_done",
                                      "count": 1, "total": len(data)})

    def test_export_frames_survive_the_ascii_escaped_json_wire(self):
        # main() writes artifact frames with json.dumps' default ensure_ascii=True,
        # so the name travels as \uXXXX escapes; the reader must decode it back
        # to the exact same string before it reaches Content-Disposition.
        frame = {"id": "x", "type": "artifact_start", "name": "数据说明.txt", "mime": "text/plain"}
        wire = json.dumps(frame, separators=(",", ":"))
        self.assertIn("\\u6570", wire)
        self.assertEqual(json.loads(wire.encode("utf-8"))["name"], "数据说明.txt")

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

    def test_session_export_accepts_chinese_name_frames(self):
        name, data = "数据说明.txt", "内容".encode("utf-8")
        request_id = "export-test"
        frames = [
            {"id": request_id, "type": "artifact_start", "name": name, "mime": "text/plain"},
            {"id": request_id, "type": "artifact_chunk", "name": name, "sequence": 0,
             "data": base64.b64encode(data).decode("ascii")},
            {"id": request_id, "type": "artifact_end", "name": name, "size": len(data),
             "sha256": hashlib.sha256(data).hexdigest()},
            {"id": request_id, "type": "artifact_done", "count": 1, "total": len(data)},
        ]
        target = self._fake_session(frames)
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory, 0o700)
            if hasattr(os, "geteuid"):
                result = target.export_artifacts([name], Path(directory))
                staged = Path(result["artifacts"][0]["path"])
                self.assertEqual(staged.name, name)
                self.assertEqual(staged.read_bytes(), data)
            else:
                with mock.patch.object(session.A1SandboxSession, "_stage_artifacts",
                                       return_value=[{"name": name}]) as stage:
                    result = target.export_artifacts([name], Path(directory))
                self.assertEqual(stage.call_args.args[0][0]["name"], name)
                self.assertEqual(result["artifacts"][0]["name"], name)
        self.assertTrue(target._closed)


if __name__ == "__main__":
    unittest.main()

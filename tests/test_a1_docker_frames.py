import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import threading
import time
import unittest

MODULE = Path(__file__).resolve().parents[1] / "services" / "biomni-worker" / "a1_docker_frames.py"
spec = importlib.util.spec_from_file_location("a1_docker_frames", MODULE)
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)


class Fake:
    def __init__(self, reply=None):
        self.reply = reply
        self.closed = False
        self.sent = []
    def send(self, data, timeout):
        self.sent.append(json.loads(data))
    def recv(self, timeout):
        if not self.sent:
            return b'{"type":"ready"}\n'
        return self.reply(self.sent[-1])
    def close(self):
        self.closed = True


def frame(value):
    return json.dumps(value).encode() + b"\n"


class ExportFake(Fake):
    def __init__(self, files, mutate=None):
        super().__init__()
        self.files, self.mutate, self.frames = files, mutate, []
    def send(self, data, timeout):
        super().send(data, timeout)
        req = self.sent[-1]; request_id = req["id"]
        for name in req["names"]:
            data = self.files[name]
            mime = f.ARTIFACT_MIMES["." + name.rsplit(".", 1)[1]]
            self.frames.append({"id": request_id, "type": "artifact_start", "name": name, "mime": mime})
            for offset in range(0, len(data), req["chunkBytes"]):
                self.frames.append({"id": request_id, "type": "artifact_chunk", "name": name,
                                    "sequence": offset // req["chunkBytes"],
                                    "data": base64.b64encode(data[offset:offset+req["chunkBytes"]]).decode()})
            self.frames.append({"id": request_id, "type": "artifact_end", "name": name,
                                "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        self.frames.append({"id": request_id, "type": "artifact_done", "count": len(req["names"]),
                            "total": sum(len(self.files[n]) for n in req["names"])})
        if self.mutate: self.mutate(self.frames)
    def recv(self, timeout):
        if not self.sent: return b'{"type":"ready"}\n'
        return frame(self.frames.pop(0))


class Tests(unittest.TestCase):
    def test_roundtrip_and_stateful_calls(self):
        t = Fake(lambda req: frame({"id": req["id"], "ok": True, "text": "hello"}))
        c = f.A1FrameClient(t)
        c.ready(1)
        self.assertEqual(c.execute("python", "x=1", 1)["text"], "hello")
        c.execute("python", "print(x)", 1)
        self.assertNotEqual(t.sent[0]["id"], t.sent[1]["id"])
        c.close()
        self.assertTrue(t.closed)
        with self.assertRaises(f.FrameError): c.execute("python", "", 1)

    def test_bad_frames_poison(self):
        for reply in (lambda r: frame({"id":"wrong", "ok":True, "text":"x"}),
                      lambda r: b'{"id":"x","id":"y"}\n',
                      lambda r: b'x' * (f.MAX_FRAME_BYTES + 1) + b'\n',
                      lambda r: frame({"id":r["id"], "ok":1, "text":"x"}),
                      lambda r: frame({"id":r["id"], "type":"artifact_start"})):
            with self.subTest(reply=reply):
                t = Fake(reply); c = f.A1FrameClient(t); c.ready(1)
                with self.assertRaises(f.FrameError): c.execute("python", "", 1)
                self.assertTrue(t.closed)
                with self.assertRaises(f.FrameError): c.execute("python", "", 1)

    def test_transport_timeout_unknown_and_validation(self):
        def fail(_): raise TimeoutError()
        t = Fake(fail); c = f.A1FrameClient(t); c.ready(1)
        with self.assertRaises(f.FrameError) as error: c.execute("python", "", 1)
        self.assertEqual(error.exception.code, "outcome_unknown")
        self.assertTrue(t.closed)
        t = Fake(); c = f.A1FrameClient(t); c.ready(1)
        with self.assertRaises(f.FrameError): c.execute("python", "x" * (f.MAX_SOURCE_BYTES + 1), 1)
        self.assertFalse(t.closed)

    def test_serializes_concurrent_calls(self):
        def reply(req):
            time.sleep(.01)
            return frame({"id":req["id"], "ok":True, "text":req["code"]})
        t = Fake(reply); c = f.A1FrameClient(t); c.ready(1)
        results = []
        threads = [threading.Thread(target=lambda n=n: results.append(c.execute("python", str(n), 1)["text"])) for n in range(4)]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(sorted(results), ["0", "1", "2", "3"])

    def test_export_chunk_and_total_boundaries(self):
        saved = f.ARTIFACT_CHUNK_BYTES, f.ARTIFACT_MAX_FILE_BYTES, f.ARTIFACT_MAX_TOTAL_BYTES
        try:
            f.ARTIFACT_CHUNK_BYTES, f.ARTIFACT_MAX_FILE_BYTES, f.ARTIFACT_MAX_TOTAL_BYTES = 3, 4, 5
            t = ExportFake({"a.txt": b"abcd", "b.txt": b"e"}); c = f.A1FrameClient(t); c.ready(1)
            self.assertEqual([a["size"] for a in c.export_artifacts(["a.txt", "b.txt"], 1)], [4, 1])
            t = ExportFake({"a.txt": b"abcd", "b.txt": b"ef"}); c = f.A1FrameClient(t); c.ready(1)
            with self.assertRaises(f.FrameError) as error: c.export_artifacts(["a.txt", "b.txt"], 1)
            self.assertEqual(error.exception.code, "artifact_size_limit")
            def partial_then_more(frames):
                frames[1]["data"] = base64.b64encode(b"a").decode()
            t = ExportFake({"a.txt": b"abcd"}, partial_then_more); c = f.A1FrameClient(t); c.ready(1)
            with self.assertRaises(f.FrameError): c.export_artifacts(["a.txt"], 1)
            self.assertTrue(t.closed)
        finally:
            f.ARTIFACT_CHUNK_BYTES, f.ARTIFACT_MAX_FILE_BYTES, f.ARTIFACT_MAX_TOTAL_BYTES = saved

    def test_export_timeout_poison(self):
        t = ExportFake({"a.txt": b"x"}); c = f.A1FrameClient(t); c.ready(1)
        t.recv = lambda timeout: (_ for _ in ()).throw(TimeoutError())
        with self.assertRaises(f.FrameError) as error: c.export_artifacts(["a.txt"], 1)
        self.assertEqual(error.exception.code, "outcome_unknown")
        self.assertTrue(t.closed)

    def test_export_valid_multiple_and_terminal(self):
        t = ExportFake({"a.txt": b"hello", "b.csv": b""})
        c = f.A1FrameClient(t); c.ready(1)
        result = c.export_artifacts(["a.txt", "b.csv"], 1)
        self.assertEqual([a["data"] for a in result], [b"hello", b""])
        self.assertEqual(result[0]["sha256"], hashlib.sha256(b"hello").hexdigest())
        self.assertTrue(t.closed)
        with self.assertRaises(f.FrameError): c.execute("python", "", 1)

    def test_export_malicious_frames_poison(self):
        def wrong_id(frames): frames[0]["id"] = "other"
        def wrong_mime(frames): frames[0]["mime"] = "text/html"
        def wrong_order(frames): frames[1]["sequence"] = 1
        def bool_sequence(frames): frames[1]["sequence"] = False
        def bad_base64(frames): frames[1]["data"] = "!!!!"
        def bad_hash(frames): frames[2]["sha256"] = "0" * 64
        def bool_size(frames): frames[2]["size"] = True
        def wrong_count(frames): frames[3]["count"] = 2
        for mutate in (wrong_id, wrong_mime, wrong_order, bool_sequence, bad_base64, bad_hash, bool_size, wrong_count):
            with self.subTest(mutate=mutate):
                t = ExportFake({"a.txt": b"x"}, mutate); c = f.A1FrameClient(t); c.ready(1)
                with self.assertRaises(f.FrameError): c.export_artifacts(["a.txt"], 1)
                self.assertTrue(t.closed)
                with self.assertRaises(f.FrameError): c.execute("python", "", 1)

    def test_export_names_and_limits(self):
        t = ExportFake({"a.txt": b"x"}); c = f.A1FrameClient(t); c.ready(1)
        for names in ([], ["../x.txt"], ["CON.txt"], ["a.exe"], ["a.txt", "a.txt"], ["x.txt"] * 17):
            with self.subTest(names=names), self.assertRaises(f.FrameError): c.export_artifacts(names, 1)
        self.assertFalse(t.closed)
        original = f.ARTIFACT_MAX_FILE_BYTES
        try:
            f.ARTIFACT_MAX_FILE_BYTES = 1
            t = ExportFake({"a.txt": b"xx"}); c = f.A1FrameClient(t); c.ready(1)
            with self.assertRaises(f.FrameError) as error: c.export_artifacts(["a.txt"], 1)
            self.assertEqual(error.exception.code, "artifact_size_limit")
            self.assertTrue(t.closed)
        finally:
            f.ARTIFACT_MAX_FILE_BYTES = original

    def test_interrupt_after_send_poison_session(self):
        def interrupt(_):
            raise KeyboardInterrupt()
        t = Fake(interrupt); c = f.A1FrameClient(t); c.ready(1)
        with self.assertRaises(KeyboardInterrupt):
            c.execute("python", "first", 1)
        self.assertTrue(t.closed)
        with self.assertRaises(f.FrameError) as error:
            c.execute("python", "second", 1)
        self.assertEqual(error.exception.code, "session_unavailable")
        self.assertEqual(len(t.sent), 1)

    def test_lock_wait_counts_toward_timeout(self):
        entered = threading.Event()
        release = threading.Event()
        def reply(req):
            entered.set()
            if not release.wait(2):
                raise TimeoutError()
            return frame({"id": req["id"], "ok": True, "text": "done"})
        t = Fake(reply); c = f.A1FrameClient(t); c.ready(1)
        results = []
        worker = threading.Thread(target=lambda: results.append(c.execute("python", "first", 2)))
        worker.start()
        self.assertTrue(entered.wait(1))
        try:
            with self.assertRaises(f.FrameError) as error:
                c.execute("python", "second", .05)
            self.assertEqual(error.exception.code, "operation_timeout")
            self.assertEqual(len(t.sent), 1)
            self.assertFalse(t.closed)
        finally:
            release.set()
            worker.join(2)
        self.assertFalse(worker.is_alive())
        self.assertEqual(results[0]["text"], "done")
        self.assertEqual(c.execute("python", "third", 1)["text"], "done")

    def test_timeout_range(self):
        c = f.A1FrameClient(Fake())
        for timeout in (True, 0, -1, float("inf"), float("nan"), 3601, 10**1000, "1"):
            with self.subTest(timeout=timeout), self.assertRaises(f.FrameError) as error:
                c.ready(timeout)
            self.assertEqual(error.exception.code, "request_invalid")

    def test_ready_rejects_out_of_order(self):
        t = Fake(); t.recv = lambda timeout: b'{"id":"x","ok":true,"text":"x"}\n'
        c = f.A1FrameClient(t)
        with self.assertRaises(f.FrameError): c.ready(1)
        self.assertTrue(t.closed)

if __name__ == "__main__": unittest.main()

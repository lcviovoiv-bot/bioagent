r"""A5-b tests: per-conversation kernel work dirs, input isolation and Q5.

Run like the other worker python tests (no third-party dependency required):

    py -B -S services/biomni-worker/test_a1_kernel_isolation.py

Covered here (all with a fake runner, no model, no spend):

* staged `POST /v1/chat/a1/kernel/input` files land in
  ``<WORK_DIR>/conversations/<conversationId>/biomni_data/data_lake``;
* a turn's data lake holds exactly the ``inputFiles`` named in that turn's
  request — a previous turn's uploads are pruned before the runner starts;
* conversation B's runner never sees conversation A's files, and the
  ``/files``/``/file`` routes reject a missing ``conversationId``;
* chunked upload is offset-checked, digest-checked and published atomically;
* the 64 MiB per-file cap is configurable downward only and fails closed;
* Q5: the display answer is the last real ``<solution>`` block (``divergent-ux``
  vs upstream's first-match grep), with use of the A5-b shared add_data
  registration.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import quote

WORKER_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(WORKER_DIR))

import a1_kernel_adapter as adapter
import a1_kernel_contract as contract
import a1_kernel_server as server
import kernel_extensions
from test_a1_kernel_server import TOKEN, ServerFixture, read_sse

CONV_A = "conv_a"
CONV_B = "conv_b"


class RecordingRunner:
    """Fake turn runner: records the work dir view, emits one recorded turn."""

    def __init__(self):
        self.turns: list[dict] = []

    def __call__(
        self,
        query,
        *,
        history,
        on_event,
        cancel_event,
        timeout_seconds,
        conversation_id,
        input_files,
        work_dir,
        project_context="",
    ):
        data_lake = Path(work_dir) / "biomni_data" / "data_lake"
        self.turns.append(
            {
                "conversationId": conversation_id,
                "inputFiles": list(input_files),
                "workDir": work_dir,
                "projectContext": project_context,
                "dataLake": sorted(item.name for item in data_lake.iterdir()) if data_lake.is_dir() else [],
            }
        )
        on_event({"type": "think", "round": 0, "text": "recorded think"})
        on_event({"type": "solution", "round": 0, "text": "done"})
        return adapter.KernelTurnResult(
            answer="done",
            events=[],
            executions=[],
            rounds=1,
            graph_nodes=[],
            upstream_module="fake-upstream",
            system_prompt_chars=0,
            llm_trace=[],
        )


def stage(fixture, conversation_id, name, data: bytes, *, offset: int = 0, complete: bool = True, sha256=None):
    body = {
        "conversationId": conversation_id,
        "name": name,
        "sha256": sha256 if sha256 is not None else hashlib.sha256(data).hexdigest(),
        "data": base64.b64encode(data).decode("ascii"),
        "offset": offset,
        "complete": complete,
    }
    return fixture.request("POST", "/v1/chat/a1/kernel/input", body)


def run_turn(fixture, conversation_id, input_files, turn_id="turn-1"):
    connection, response = fixture.open_turn(
        {
            "conversationId": conversation_id,
            "query": "analyse the inputs",
            "inputFiles": input_files,
            "turnId": turn_id,
        }
    )
    try:
        return read_sse(response)
    finally:
        connection.close()


def get_raw(fixture, path: str) -> tuple[int, bytes]:
    """Authenticated GET returning the raw body (the file route is binary)."""
    connection = http.client.HTTPConnection("127.0.0.1", fixture.port, timeout=10)
    try:
        connection.request("GET", path, headers={"Authorization": "Bearer " + TOKEN})
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


@contextlib.contextmanager
def work_root(tmp_dir: str):
    with mock.patch.dict(os.environ, {"BIOMNI_A1_KERNEL_WORK_DIR": tmp_dir}):
        yield Path(tmp_dir)


def data_lake_for(root: Path, conversation_id: str) -> Path:
    return root / "conversations" / conversation_id / "biomni_data" / "data_lake"


class InputIsolationTest(unittest.TestCase):
    def test_rejected_turns_and_upload_do_not_mutate_leased_inputs(self):
        ready = threading.Event()

        def blocked_runner(*_args, cancel_event, **_kwargs):
            ready.set()
            if not cancel_event.wait(5):
                raise AssertionError("fixture turn did not receive cancellation")
            raise adapter.KernelCancelledError("fixture cancelled")

        fixture = ServerFixture(blocked_runner)
        fixture.runtime = server.TurnRuntime(max_active=1)
        with fixture:
            self.assertEqual(stage(fixture, CONV_A, "keep.txt", b"active bytes")[0], 200)
            self.assertEqual(stage(fixture, CONV_B, "keep.txt", b"queued bytes")[0], 200)
            url = "/v1/chat/a1/kernel/turn"
            first = {"conversationId": CONV_A, "turnId": "leased", "query": "fixture", "inputFiles": ["keep.txt"]}
            connection, response = fixture.open_turn(first, timeout=5)
            try:
                self.assertEqual(response.status, 200)
                self.assertTrue(ready.wait(3))
                for body, code, status in (
                    ({**first, "inputFiles": []}, "kernel_turn_exists", 409),
                    ({**first, "inputFiles": [], "turnId": "same-conversation"}, "kernel_conversation_busy", 409),
                    ({**first, "inputFiles": [], "turnId": "other", "conversationId": CONV_B},
                     "kernel_too_many_turns", 429),
                ):
                    self.assertEqual(fixture.request("POST", url, body), (status, {"code": code}))
                self.assertEqual(stage(fixture, CONV_A, "keep.txt", b"replacement"),
                                 (409, {"code": "kernel_conversation_busy"}))
                self.assertEqual((data_lake_for(fixture.work_root, CONV_A) / "keep.txt").read_bytes(), b"active bytes")
                self.assertEqual((data_lake_for(fixture.work_root, CONV_B) / "keep.txt").read_bytes(), b"queued bytes")
            finally:
                fixture.request("DELETE", url + "/leased")
                try:
                    events = read_sse(response)
                finally:
                    connection.close()
            self.assertTrue(any(event == "error" and data["code"] == "turn_cancelled" for event, data in events))
            self.assertEqual(stage(fixture, CONV_A, "keep.txt", b"after cancellation")[0], 200)

    def test_failed_prepare_releases_conversation_and_capacity(self):
        runner = RecordingRunner()
        fixture = ServerFixture(runner)
        fixture.runtime = server.TurnRuntime(max_active=1)
        with fixture:
            request = {"conversationId": CONV_A, "turnId": "failed", "query": "fixture", "inputFiles": []}
            with mock.patch.object(server, "prepare_conversation_workdir", side_effect=OSError("fixture")):
                status, body = fixture.request("POST", "/v1/chat/a1/kernel/turn", request)
            self.assertEqual((status, body["code"]), (500, "a1_kernel_turn_failed"))
            self.assertEqual(stage(fixture, CONV_A, "after.txt", b"after failure")[0], 200)
            self.assertIn("done", [event for event, _ in run_turn(fixture, CONV_A, ["after.txt"], "retry")])
            self.assertEqual(runner.turns[-1]["dataLake"], ["after.txt"])

    def test_staged_input_is_written_into_the_conversation_subtree(self):
        with ServerFixture(RecordingRunner()) as fixture:
            status, payload = stage(fixture, CONV_A, "a.csv", b"sample,value\nx,1\n")
            self.assertEqual(status, 200, payload)
            self.assertTrue(payload["complete"])
            target = data_lake_for(fixture.work_root, CONV_A) / "a.csv"
            self.assertEqual(target.read_bytes(), b"sample,value\nx,1\n")
            self.assertFalse((fixture.work_root / "conversations" / CONV_B).exists())
            # The legacy shared data lake is not written anymore.
            self.assertFalse((fixture.work_root / "biomni_data").exists())

    def test_turn_data_lake_holds_only_this_turns_inputs(self):
        runner = RecordingRunner()
        with ServerFixture(runner) as fixture:
            stage(fixture, CONV_A, "first.csv", b"first\n")
            frames = run_turn(fixture, CONV_A, ["first.csv"], turn_id="turn-1")
            self.assertEqual([name for name, _ in frames][-1], "done")
            self.assertEqual(runner.turns[0]["inputFiles"], ["first.csv"])
            self.assertEqual(runner.turns[0]["dataLake"], ["first.csv"])

            stage(fixture, CONV_A, "second.csv", b"second\n")
            run_turn(fixture, CONV_A, ["second.csv"], turn_id="turn-2")
            # Before turn 2 the runner only sees turn 2's input; the old upload
            # is gone from disk and can never be listed in the prompt again.
            self.assertEqual(runner.turns[1]["inputFiles"], ["second.csv"])
            self.assertEqual(runner.turns[1]["dataLake"], ["second.csv"])
            remaining = sorted(item.name for item in data_lake_for(fixture.work_root, CONV_A).iterdir())
            self.assertEqual(remaining, ["second.csv"])

    def test_project_settings_reach_the_runner(self):
        """项目设置块必须整段送到 runner（adapter 才把它追加进系统提示）。

        这一条防的是"契约收下、handler 忘传"：那条路径上模型完全看不出异常，
        只是项目设置永远不生效。
        """
        runner = RecordingRunner()
        block = "[PROJECT_SETTINGS]\ncohort: GSE1234\n[/PROJECT_SETTINGS]"
        with ServerFixture(runner) as fixture:
            connection, response = fixture.open_turn(
                {
                    "conversationId": CONV_A,
                    "query": "fixture",
                    "turnId": "project-settings",
                    "inputFiles": [],
                    "projectContext": block,
                    "projectSkills": ["bulk-rnaseq"],
                }
            )
            try:
                frames = read_sse(response)
            finally:
                connection.close()
            self.assertEqual([name for name, _ in frames][-1], "done")
            self.assertEqual(runner.turns[0]["projectContext"], block)

    def test_conversation_b_never_sees_conversation_a_inputs(self):
        runner = RecordingRunner()
        with ServerFixture(runner) as fixture:
            stage(fixture, CONV_A, "a_only.csv", b"a\n")
            run_turn(fixture, CONV_B, [], turn_id="turn-b")
            self.assertEqual(runner.turns[0]["conversationId"], CONV_B)
            self.assertEqual(runner.turns[0]["dataLake"], [])
            # A's data lake is untouched by B's turn.
            self.assertTrue((data_lake_for(fixture.work_root, CONV_A) / "a_only.csv").is_file())

    def test_empty_input_list_empties_the_data_lake(self):
        with ServerFixture(RecordingRunner()) as fixture:
            stage(fixture, CONV_A, "stale.csv", b"stale\n")
            data_lake = data_lake_for(fixture.work_root, CONV_A)
            (data_lake / ".junk.upload").write_bytes(b"partial")
            (data_lake / "subdir").mkdir()
            run_turn(fixture, CONV_A, [])
            self.assertEqual([item.name for item in data_lake.iterdir()], ["subdir"])

    def test_turn_input_files_are_validated(self):
        with ServerFixture(RecordingRunner()) as fixture:
            cases = [
                {"inputFiles": ["../escape.csv"]},
                {"inputFiles": ["a/b.csv"]},
                {"inputFiles": ["ok.csv", "ok.csv"]},
                {"inputFiles": ["ok.csv"] * (contract.MAX_INPUT_FILES + 1)},
                {"inputFiles": "ok.csv"},
                {"inputFiles": ["ok\n.csv"]},
            ]
            for extra in cases:
                with self.subTest(extra=extra):
                    status, payload = fixture.request(
                        "POST",
                        "/v1/chat/a1/kernel/turn",
                        {"conversationId": CONV_A, "query": "x", **extra},
                    )
                    self.assertEqual(status, 422)
                    self.assertEqual(payload["code"], "kernel_input_files_invalid")

    def test_conversation_id_traversal_is_rejected(self):
        with ServerFixture(RecordingRunner()) as fixture:
            for conversation_id in ("../etc", "a/b", "", "x" * 121):
                with self.subTest(conversation_id=conversation_id):
                    status, payload = stage(fixture, conversation_id, "a.csv", b"x")
                    self.assertEqual(status, 422)
                    self.assertEqual(payload["code"], "kernel_conversation_id_invalid")
            status, payload = fixture.request(
                "POST",
                "/v1/chat/a1/kernel/turn",
                {"conversationId": "../etc", "query": "x"},
            )
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_conversation_id_invalid")

    def test_input_requires_the_conversation_id(self):
        with ServerFixture(RecordingRunner()) as fixture:
            body = {
                "name": "a.csv",
                "sha256": hashlib.sha256(b"x").hexdigest(),
                "data": base64.b64encode(b"x").decode("ascii"),
            }
            status, payload = fixture.request("POST", "/v1/chat/a1/kernel/input", body)
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_conversation_id_invalid")


class InputRoutesScopeTest(unittest.TestCase):
    def test_files_route_is_scoped_by_conversation_id(self):
        with ServerFixture(RecordingRunner()) as fixture:
            stage(fixture, CONV_A, "a.csv", b"a")
            stage(fixture, CONV_B, "b.csv", b"b")
            status, scoped = fixture.request("GET", "/v1/chat/a1/kernel/files?conversationId=" + CONV_A)
            self.assertEqual(status, 200)
            paths = [entry["path"] for entry in scoped["files"]]
            self.assertIn(f"conversations/{CONV_A}/biomni_data/data_lake/a.csv", paths)
            self.assertNotIn(f"conversations/{CONV_B}/biomni_data/data_lake/b.csv", paths)

            status, unscoped = fixture.request("GET", "/v1/chat/a1/kernel/files")
            self.assertEqual(status, 422)
            self.assertEqual(unscoped["code"], "kernel_conversation_id_invalid")

            status, payload = fixture.request("GET", "/v1/chat/a1/kernel/files?conversationId=../x")
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_conversation_id_invalid")

    def test_file_download_refuses_a_foreign_conversation_path(self):
        with ServerFixture(RecordingRunner()) as fixture:
            stage(fixture, CONV_A, "a.csv", b"secret-a")
            relative = f"conversations/{CONV_A}/biomni_data/data_lake/a.csv"
            encoded = quote(relative, safe="")
            status, body = get_raw(fixture, f"/v1/chat/a1/kernel/file?path={encoded}&conversationId={CONV_B}")
            self.assertEqual(status, 404)
            self.assertEqual(json.loads(body)["code"], "kernel_file_not_found")
            status, body = get_raw(fixture, f"/v1/chat/a1/kernel/file?path={encoded}&conversationId={CONV_A}")
            self.assertEqual(status, 200)
            self.assertEqual(body, b"secret-a")
            status, body = get_raw(fixture, f"/v1/chat/a1/kernel/file?path={encoded}")
            self.assertEqual(status, 422)
            self.assertEqual(json.loads(body)["code"], "kernel_conversation_id_invalid")


class ChunkedUploadTest(unittest.TestCase):
    def test_chunks_are_offset_checked_and_published_atomically(self):
        payload = b"0123456789" * 60
        digest = hashlib.sha256(payload).hexdigest()
        chunks = [payload[:200], payload[200:]]
        with ServerFixture(RecordingRunner()) as fixture:
            data_lake = data_lake_for(fixture.work_root, CONV_A)
            status, first = stage(fixture, CONV_A, "chunked.csv", chunks[0], offset=0, complete=False, sha256=digest)
            self.assertEqual(status, 200, first)
            self.assertFalse(first["complete"])
            self.assertFalse((data_lake / "chunked.csv").exists())
            self.assertTrue((data_lake / ".chunked.csv.upload").is_file())

            status, second = stage(
                fixture, CONV_A, "chunked.csv", chunks[1], offset=len(chunks[0]), complete=True, sha256=digest
            )
            self.assertEqual(status, 200, second)
            self.assertTrue(second["complete"])
            self.assertEqual((data_lake / "chunked.csv").read_bytes(), payload)
            self.assertFalse((data_lake / ".chunked.csv.upload").exists())

    def test_offset_mismatch_is_rejected(self):
        with ServerFixture(RecordingRunner()) as fixture:
            status, payload = stage(fixture, CONV_A, "a.csv", b"abc", offset=5, complete=False)
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_input_offset_mismatch")

    def test_digest_mismatch_discards_the_upload(self):
        with ServerFixture(RecordingRunner()) as fixture:
            status, payload = stage(fixture, CONV_A, "a.csv", b"abc", sha256="0" * 64)
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_input_digest_mismatch")
            data_lake = data_lake_for(fixture.work_root, CONV_A)
            self.assertEqual([item.name for item in data_lake.iterdir()], [])

    def test_sha256_must_be_a_lowercase_hex_digest(self):
        with ServerFixture(RecordingRunner()) as fixture:
            for bad in ("not-a-digest", "A" * 64, ""):
                with self.subTest(sha256=bad):
                    status, payload = stage(fixture, CONV_A, "a.csv", b"abc", sha256=bad)
                    self.assertEqual(status, 422)
                    self.assertEqual(payload["code"], "kernel_input_sha256_invalid")

    def test_name_is_validated(self):
        with ServerFixture(RecordingRunner()) as fixture:
            for name in ("", "../a.csv", "a/b.csv", "a b.csv"):
                with self.subTest(name=name):
                    status, payload = stage(fixture, CONV_A, name, b"abc")
                    self.assertEqual(status, 422)
                    self.assertEqual(payload["code"], "kernel_input_name_invalid")

    def test_per_file_cap_is_configurable_downward_only(self):
        runner = RecordingRunner()
        with ServerFixture(runner, input_max_bytes=4) as fixture:
            status, payload = stage(fixture, CONV_A, "too-big.csv", b"12345")
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_input_too_large")
            status, ok = stage(fixture, CONV_A, "fits.csv", b"1234")
            self.assertEqual(status, 200, ok)

    def test_input_cap_env_parsing_defaults_or_clamps(self):
        base = {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN}
        config = server.KernelServerConfig.from_env({**base, "BIOMNI_A1_KERNEL_INPUT_MAX_BYTES": "4096"})
        self.assertEqual(config.input_max_bytes, 4096)
        config = server.KernelServerConfig.from_env(base)
        self.assertEqual(config.input_max_bytes, server.MAX_INPUT_BYTES)
        for bad in ("0", "-1", "nope", str(server.MAX_INPUT_BYTES + 1)):
            with self.subTest(value=bad):
                config = server.KernelServerConfig.from_env({**base, "BIOMNI_A1_KERNEL_INPUT_MAX_BYTES": bad})
                self.assertEqual(config.input_max_bytes, server.MAX_INPUT_BYTES)


class PrepareWorkdirTest(unittest.TestCase):
    def test_prunes_previous_inputs_and_partial_uploads(self):
        with tempfile.TemporaryDirectory() as tmp:
            with work_root(tmp):
                data_lake = data_lake_for(Path(tmp), CONV_A)
                data_lake.mkdir(parents=True)
                (data_lake / "old.csv").write_bytes(b"old")
                (data_lake / ".partial.upload").write_bytes(b"partial")
                (data_lake / "keep.csv").write_bytes(b"keep")
                prepared = server.prepare_conversation_workdir(CONV_A, ["keep.csv", "missing.csv"])
                self.assertEqual(prepared["inputs"], ["keep.csv"])
                self.assertEqual(prepared["missing"], ["missing.csv"])
                self.assertEqual(sorted(prepared["pruned"]), [".partial.upload", "old.csv"])
                self.assertEqual(sorted(item.name for item in data_lake.iterdir()), ["keep.csv"])

    def test_invalid_conversation_id_raises_contract_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            with work_root(tmp):
                with self.assertRaises(server.contract.KernelRequestError) as caught:
                    server.prepare_conversation_workdir("../x", [])
                self.assertEqual(str(caught.exception), "kernel_conversation_id_invalid")


class TurnInputRegistrationTest(unittest.TestCase):
    class FakeAgent:
        def __init__(self, result=True):
            self.result = result
            self.calls: list[dict] = []

        def add_data(self, data):
            self.calls.append(dict(data))
            return self.result

    def test_registers_only_existing_inputs_through_upstream_add_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            conversation = Path(tmp) / "conversations" / CONV_A
            data_lake = conversation / "biomni_data" / "data_lake"
            data_lake.mkdir(parents=True)
            (data_lake / "a.csv").write_bytes(b"a")
            agent = self.FakeAgent()
            state = adapter._register_turn_inputs(agent, str(conversation), ["a.csv", "missing.csv"])
        self.assertEqual(list(agent.calls[0]), ["a.csv"])
        self.assertIn("Input file uploaded for this turn: a.csv", agent.calls[0]["a.csv"])
        self.assertEqual(state["registered"], ["a.csv"])
        self.assertEqual(state["missing"], ["missing.csv"])

    def test_registration_failure_is_recorded_not_raised(self):
        with tempfile.TemporaryDirectory() as tmp:
            conversation = Path(tmp) / "conversations" / CONV_A
            data_lake = conversation / "biomni_data" / "data_lake"
            data_lake.mkdir(parents=True)
            (data_lake / "a.csv").write_bytes(b"a")
            state = adapter._register_turn_inputs(self.FakeAgent(result=False), str(conversation), ["a.csv"])
        self.assertEqual(state["registered"], [])
        self.assertEqual(state["error"], "kernel_turn_inputs_register_failed")

        class ExplodingAgent:
            def add_data(self, data):
                raise RuntimeError("upstream exploded")

        with tempfile.TemporaryDirectory() as tmp:
            conversation = Path(tmp) / "conversations" / CONV_A
            data_lake = conversation / "biomni_data" / "data_lake"
            data_lake.mkdir(parents=True)
            (data_lake / "a.csv").write_bytes(b"a")
            state = adapter._register_turn_inputs(ExplodingAgent(), str(conversation), ["a.csv"])
        self.assertIn("kernel_turn_inputs_register_failed", state["error"])

    def test_no_inputs_is_a_noop(self):
        self.assertIsNone(adapter._register_turn_inputs(self.FakeAgent(), "/does/not/exist", None))
        self.assertIsNone(adapter._register_turn_inputs(self.FakeAgent(), "/does/not/exist", []))


class SolutionExtractionTest(unittest.TestCase):
    """Q5 display-layer extraction: divergent-ux vs upstream's first-match grep."""

    def test_last_solution_after_the_last_think_wins(self):
        raw = "<think>plan</think><solution>first draft</solution><think>revise</think><solution>final</solution>"
        self.assertEqual(adapter._solution_text(raw), "final")

    def test_prose_mention_before_the_real_answer_is_ignored(self):
        # The user-reported leak: "标签给出最终结果 ... <solution>" appeared in
        # the answer because upstream greps the first tag occurrence.
        raw = "<think>分析</think>标签给出最终结果，并包含思考过程。<solution>，即：<solution>42</solution>"
        self.assertEqual(adapter._solution_text(raw), "42")

    def test_tag_mention_after_the_answer_does_not_override_it(self):
        raw = "<think>x</think><solution>42</solution> 说明：<solution> 是协议标签"
        self.assertEqual(adapter._solution_text(raw), "42")

    def test_mention_before_the_last_think_is_ignored(self):
        raw = "标签 <solution> 说明<think>x</think><solution>real</solution>"
        self.assertEqual(adapter._solution_text(raw), "real")

    def test_no_closing_tag_or_no_solution_returns_empty(self):
        self.assertEqual(adapter._solution_text("<think>x</think>no tags"), "")
        self.assertEqual(adapter._solution_text("<think>x</think><solution>dangling"), "")

    def test_upstream_first_match_would_have_leaked_prose(self):
        raw = "<think>x</think>结果见 <solution>：<solution>42</solution>"
        upstream_first = adapter._SOLUTION.search(raw).group(1).strip()
        self.assertEqual(adapter._solution_text(raw), "42")
        self.assertNotEqual(upstream_first, adapter._solution_text(raw))
        self.assertIn("：", upstream_first)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Exercise real ChatOpenAI -> local ledgered broker -> synthetic provider."""
from __future__ import annotations

import argparse
import asyncio
from contextlib import closing
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest

WORKER = Path.cwd() / "services" / "biomni-worker"
sys.path.insert(0, str(WORKER))

import a1_control_adapter
import ledgered_model_broker
import model_broker
import model_ledger
from model_request_journal import ModelRequestJournal


MODEL = "deepseek-chat"
RUN_ID = "sdk-http-e2e-run"
REVISION = "1"
VALIDATOR_ID = "synthetic-sdk-validator-v1"
SYNTHETIC_CAPABILITY_MIN_LENGTH = 32


def response_body() -> bytes:
    return json.dumps({
        "id": "synthetic-sdk-response",
        "object": "chat.completion",
        "created": 1,
        "model": MODEL,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": "sdk fake answer"},
                     "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 3, "total_tokens": 10},
    }, separators=(",", ":")).encode("utf-8")


class RealSdkLocalBrokerTests(unittest.TestCase):
    source_archive_sha256 = "unset"
    sdk_details: dict[str, object] = {}

    def test_chatopenai_invokes_only_local_ledgered_fake_provider_and_closes_clients(self):
        import httpx
        from langchain_openai import ChatOpenAI

        with tempfile.TemporaryDirectory(prefix="biomni-sdk-ledger-e2e-") as temp:
            root = Path(temp)
            try:
                root.chmod(0o700)
            except OSError:
                pass
            ledger = model_ledger.ModelLedger(root / "ledger.sqlite3")
            approval = model_ledger.Approval(
                RUN_ID, REVISION, "e" * 64, MODEL, "synthetic-rates-sdk-v1",
                100_000, 2, 1024, 2048, VALIDATOR_ID,
            )
            rate = model_ledger.RateCard(MODEL, "synthetic-rates-sdk-v1", 1_000_000, 2_000_000)
            capability = ledger.register_approval(approval, rate)
            self.assertGreaterEqual(len(capability), SYNTHETIC_CAPABILITY_MIN_LENGTH)

            calls: list[dict[str, object]] = []

            def fake_provider(payload: bytes, provider_key: str, timeout: int, response_limit: int) -> bytes:
                self.assertEqual(provider_key, "synthetic-provider-key-never-real-123456")
                self.assertLessEqual(len(response_body()), response_limit)
                calls.append({"payload": json.loads(payload), "timeout": timeout})
                return response_body()

            broker = model_broker.ModelBroker(model_broker.BrokerConfig(
                api_key="synthetic-provider-key-never-real-123456",
                client_token="synthetic-unused-client-token-never-real-1234567890",
                model=MODEL,
                allowed_models=frozenset({MODEL}),
                max_completion_tokens=2048,
                max_total_completion_tokens=4096,
                max_requests=4,
                max_concurrency=2,
            ), fake_provider)

            def validator(body: bytes) -> model_ledger.PromptTokenCeiling:
                return model_ledger.PromptTokenCeiling(
                    256, VALIDATOR_ID, hashlib.sha256(body).hexdigest(),
                )

            bound = ledgered_model_broker.LedgeredModelBroker(ledger, broker, approval, validator)
            server = model_broker._Server(("127.0.0.1", 0), broker, bound)
            serving = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
            serving.start()
            host, port = server.server_address
            base_url = f"http://{host}:{port}/v1"
            endpoint = base_url + "/chat/completions"

            config_path = root / "broker-client.json"
            config_path.write_text(json.dumps({"baseUrl": base_url, "token": capability, "model": MODEL}), encoding="utf-8")
            config_path.chmod(0o600)
            journal = ModelRequestJournal(root / "request-journal", RUN_ID, int(REVISION), endpoint)

            closed = {"sync": 0, "async": 0}
            original_sync_close = httpx.Client.close
            original_async_close = httpx.AsyncClient.aclose

            def tracked_sync_close(client):
                closed["sync"] += 1
                return original_sync_close(client)

            async def tracked_async_close(client):
                closed["async"] += 1
                return await original_async_close(client)

            content = None
            retries = None
            caught: BaseException | None = None
            try:
                from unittest.mock import patch
                with patch.object(httpx.Client, "close", tracked_sync_close), \
                        patch.object(httpx.AsyncClient, "aclose", tracked_async_close):
                    with a1_control_adapter.create_broker_llm(config_path, journal=journal) as llm:
                        self.assertIsInstance(llm, ChatOpenAI)
                        retries = llm.max_retries
                        result = llm.invoke("synthetic sdk prompt")
                        content = result.content
            except BaseException as error:
                caught = error
            finally:
                server.shutdown()
                server.server_close()
                serving.join(timeout=3)
            if caught is not None:
                raise caught

            journal_files = sorted((root / "request-journal").glob("*.json"))
            self.assertEqual(len(journal_files), 1)
            journal_record = json.loads(journal_files[0].read_text(encoding="utf-8"))
            with closing(sqlite3.connect(ledger.path)) as db:
                call = db.execute("SELECT request_id,status,prompt_usage,completion_usage FROM calls WHERE run_id=? AND revision=?",
                                  (RUN_ID, REVISION)).fetchone()
                approval_row = db.execute("SELECT request_count,reserved_cost,committed_cost FROM approvals WHERE run_id=? AND revision=?",
                                          (RUN_ID, REVISION)).fetchone()

            self.assertEqual(content, "sdk fake answer")
            self.assertEqual(retries, 0)
            self.assertEqual(len(calls), 1, "the fake provider must see exactly one request")
            self.assertEqual(calls[0]["payload"]["model"], MODEL)
            self.assertEqual(journal_record["runId"], RUN_ID)
            self.assertEqual(journal_record["revision"], REVISION)
            self.assertEqual(journal_record["status"], "prepared")
            self.assertEqual(call, (journal_record["requestId"], "settled", 7, 3))
            self.assertEqual(approval_row[0], 1)
            self.assertEqual(approval_row[1], 0)
            self.assertGreater(approval_row[2], 0)
            self.assertEqual(closed, {"sync": 1, "async": 1})
            journal_raw = journal_files[0].read_bytes()
            for secret_or_content in (capability.encode(), b"synthetic sdk prompt", b"sdk fake answer"):
                self.assertNotIn(secret_or_content, journal_raw)

            self.__class__.sdk_details = {
                "source_archive_sha256": self.source_archive_sha256,
                "provider_calls": len(calls),
                "ledger_status": call[1],
                "ledger_request_id_matches_journal": call[0] == journal_record["requestId"],
                "journal_record_keys": sorted(journal_record),
                "sdk_max_retries": retries,
                "sync_client_close_count": closed["sync"],
                "async_client_close_count": closed["async"],
                "base_url_host": "127.0.0.1",
                "no_external_provider_call": True,
            }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-archive-sha256", required=True)
    parser.add_argument("--results", required=True, type=Path)
    args = parser.parse_args()
    RealSdkLocalBrokerTests.source_archive_sha256 = args.source_archive_sha256
    args.results.mkdir(parents=True, exist_ok=True)
    result_stream = tempfile.SpooledTemporaryFile(mode="w+", max_size=1_000_000)
    result = unittest.TextTestRunner(stream=result_stream, verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(RealSdkLocalBrokerTests)
    )
    result_stream.seek(0)
    print(result_stream.read(), flush=True)
    record = {
        "source_archive_sha256": args.source_archive_sha256,
        "python": sys.version,
        "platform": sys.platform,
        "sdk_versions": {name: importlib.metadata.version(name) for name in
                         ("httpx", "langchain-openai", "openai", "langchain-core")},
        "tests_run": result.testsRun,
        "failures": len(result.failures),
        "errors": len(result.errors),
        "no_model_provider_used": True,
        "localhost_only": True,
        "details": RealSdkLocalBrokerTests.sdk_details,
    }
    (args.results / "sdk-ledger-e2e-receipt.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print("SDK_E2E_RECEIPT=" + json.dumps(record, sort_keys=True), flush=True)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())

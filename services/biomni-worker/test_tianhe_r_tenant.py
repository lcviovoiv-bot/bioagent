from __future__ import annotations

import json
import os
import tempfile
import unittest

import tianhe_r_session as session
from a1_chat_sessions import ChatSessions
from tianhe_r_bridge import TianheRError
from test_tianhe_r_session import FakeClock, FakeTransport


def make_config(tenant="tenant-a", **overrides):
    values = dict(walltime="00:30:00", max_lifetime_seconds=1_200,
                  idle_timeout_seconds=300, startup_timeout_seconds=2,
                  request_timeout_seconds=5, shutdown_timeout_seconds=2,
                  poll_interval_seconds=0.2, tenant_id=tenant)
    values.update(overrides)
    return session.PersistentSessionConfig(**values)


def make_session(transport, *, tenant=None, token=None, config=None, session_id="chat-1"):
    clock = FakeClock()
    return session.PersistentRSession(
        config or make_config(), session_id, tenant=tenant, token=token,
        transport=transport, clock=clock,
        wall_clock=lambda: 1_700_000_000 + clock() - 1_000, sleep=clock.sleep)


def make_adapter(transport, config, store=None):
    clock = FakeClock()
    return session.PersistentRChatExecutor(
        config, transport=transport, clock=clock,
        wall_clock=lambda: 1_700_000_000 + clock() - 1_000,
        sleep=clock.sleep, token_store=store)


class TenantDirectoryTests(unittest.TestCase):
    def test_session_dir_is_tenant_scoped(self):
        transport = FakeTransport()
        client = make_session(transport)
        self.assertEqual(client.session_dir,
                         "/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/tenant-a/chat-1")
        self.assertRegex(client.token, r"^[0-9a-f]{64}$")

    def test_staging_creates_0700_tenant_and_session_dirs(self):
        config = make_config()
        recorder = []

        def runner(command, stdin):
            recorder.append(command)
            return 0, b"Submitted batch job 7287099\n", b""

        transport = session.SshSessionTransport(config, runner)
        directory = config.remote_root + "/tenant-a/chat-1"
        transport.stage_and_submit(directory, {"run.sh": b"#!/bin/bash\n"},
                                   job_name="a1rs-deadbeef")
        command = recorder[0]
        self.assertIn("umask 077", command)
        self.assertIn("chmod 700 " + config.remote_root + "/tenant-a", command)
        self.assertIn("chmod 700 " + directory, command)
        self.assertIn("yhbatch run.sh", command)

    def test_staging_outside_the_root_is_refused(self):
        transport = session.SshSessionTransport(make_config(), lambda *_: (0, b"1", b""))
        with self.assertRaises(TianheRError):
            transport.stage_and_submit("/tmp/tenant-a/chat-1", {"run.sh": b"x"},
                                       job_name="a1rs-x")

    def test_registry_has_tenant_and_hash_but_not_the_token(self):
        transport = FakeTransport(key_by_dir=True)
        client = make_session(transport)
        client.start()
        registry = json.loads(transport.sessions[client.session_dir]["files"]["session.json"])
        self.assertEqual(registry["tenant"], "tenant-a")
        self.assertRegex(registry["tokenHash"], r"^[0-9a-f]{64}$")
        self.assertNotIn("token", registry)

    def test_invalid_tenant_is_refused(self):
        config = make_config()
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession(config, "chat-1", tenant="../escape")
        self.assertEqual(raised.exception.code, "tianhe_r_tenant_invalid")
        with self.assertRaises(TianheRError) as raised:
            session.PersistentSessionConfig.from_env(
                {"A1_TIANHE_R_SESSION_TENANT": "bad/../tenant"})
        self.assertEqual(raised.exception.code, "tianhe_r_session_config_invalid")


class SessionCapabilityTests(unittest.TestCase):
    def test_a_live_session_cannot_be_started_over(self):
        transport = FakeTransport()
        owner = make_session(transport)
        owner.start()
        intruder = make_session(transport, token="0" * 64)
        with self.assertRaises(TianheRError) as raised:
            intruder.start()
        self.assertEqual(raised.exception.code, "tianhe_r_session_exists")
        self.assertEqual(transport.job_counter, 7_280_001)

    def test_attach_with_wrong_token_is_refused(self):
        transport = FakeTransport()
        owner = make_session(transport)
        owner.start()
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach(
                "chat-1", make_config(), token="0" * 64, transport=transport)
        self.assertEqual(raised.exception.code, "tianhe_r_session_token_mismatch")

    def test_attach_into_another_tenant_sees_nothing(self):
        transport = FakeTransport(key_by_dir=True)
        owner = make_session(transport, tenant="tenant-a")
        owner.start()
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach(
                "chat-1", make_config("tenant-b"), token=owner.token,
                transport=transport)
        self.assertEqual(raised.exception.code, "tianhe_r_session_not_found")

    def test_attach_with_wrong_registry_tenant_is_refused(self):
        transport = FakeTransport(key_by_dir=True)
        owner = make_session(transport)
        owner.start()
        files = transport.sessions[owner.session_dir]["files"]
        registry = json.loads(files["session.json"])
        registry["tenant"] = "tenant-b"
        files["session.json"] = json.dumps(registry)
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach(
                "chat-1", make_config(), token=owner.token, transport=transport)
        self.assertEqual(raised.exception.code, "tianhe_r_session_tenant_mismatch")

    def test_close_with_wrong_token_does_nothing(self):
        transport = FakeTransport(key_by_dir=True)
        owner = make_session(transport)
        owner.start()
        intruder = make_session(transport, token="0" * 64)
        with self.assertRaises(TianheRError) as raised:
            intruder.close()
        self.assertEqual(raised.exception.code, "tianhe_r_session_token_mismatch")
        files = transport.sessions[owner.session_dir]["files"]
        self.assertNotIn("shutdown", files)
        self.assertEqual(transport.cleaned, [])

    def test_cancel_with_wrong_token_does_nothing(self):
        transport = FakeTransport()
        owner = make_session(transport)
        owner.start()
        intruder = make_session(transport, token="0" * 64)
        with self.assertRaises(TianheRError) as raised:
            intruder.cancel()
        self.assertEqual(raised.exception.code, "tianhe_r_session_token_mismatch")
        self.assertEqual(transport.cancelled, [])
        self.assertTrue(owner.active)


class CrossSessionExecutorTests(unittest.TestCase):
    def test_one_tenant_cannot_close_another_tenants_session(self):
        transport = FakeTransport(key_by_dir=True)
        adapter_a = make_adapter(transport, make_config("tenant-a"), store={})
        adapter_b = make_adapter(transport, make_config("tenant-b"), store={})
        adapter_a.execute("s1", "x <- 1")
        adapter_b.execute("s2", "y <- 2")
        self.assertFalse(adapter_a.close("s2"))
        files_b = transport.sessions[
            "/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/tenant-b/s2"]["files"]
        self.assertNotIn("shutdown", files_b)
        self.assertEqual(adapter_b.execute("s2", "cat(y)")["text"], "2")

    def test_same_tenant_new_adapter_cannot_hijack_a_live_session(self):
        transport = FakeTransport(key_by_dir=True)
        config = make_config("tenant-a")
        owner = make_adapter(transport, config, store={})
        owner.execute("s1", "x <- 1")
        intruder = make_adapter(transport, config, store={})
        with self.assertRaises(TianheRError) as raised:
            intruder.execute("s1", "cat(x)")
        self.assertEqual(raised.exception.code, "tianhe_r_session_exists")
        self.assertEqual(transport.cleaned, [])
        self.assertEqual(owner.execute("s1", "cat(x)")["text"], "1")

    def test_chat_sessions_close_of_unknown_id_is_a_noop(self):
        transport = FakeTransport()
        adapter = make_adapter(transport, make_config(), store={})
        sessions = ChatSessions(lambda *_: None, r_executor=adapter)
        try:
            adapter.execute("s1", "x <- 1")
            self.assertFalse(sessions.close("s2"))
            self.assertEqual(transport.cleaned, [])
        finally:
            sessions.shutdown()


class TokenStoreTests(unittest.TestCase):
    def test_file_token_store_roundtrip(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "tokens.json")
            store = session.FileTokenStore(path)
            self.assertIsNone(store.get("tenant-a/chat-1"))
            store.set("tenant-a/chat-1", "a" * 64)
            self.assertEqual(store.get("tenant-a/chat-1"), "a" * 64)
            with open(path, encoding="utf-8") as handle:
                self.assertIn("tenant-a/chat-1", json.load(handle))
            store.delete("tenant-a/chat-1")
            self.assertIsNone(store.get("tenant-a/chat-1"))

    def test_executor_can_reattach_with_a_persisted_store(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "tokens.json")
            transport = FakeTransport(key_by_dir=True)
            config = make_config("tenant-a")
            first = make_adapter(transport, config, store=session.FileTokenStore(path))
            first.execute("s1", "x <- 41")
            second = make_adapter(transport, config, store=session.FileTokenStore(path))
            self.assertEqual(second.execute("s1", "cat(x + 1)")["text"], "42")


if __name__ == "__main__":
    unittest.main(verbosity=2)

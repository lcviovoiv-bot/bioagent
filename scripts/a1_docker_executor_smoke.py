"""Exercise experimental paired executor/cancel with actual Docker fixtures.

Synthetic gate, fixed Alpine scripts, fresh private SQLite only. This is not
A1 preflight, a real approved run, a production backend or cleanup proof.
"""
from __future__ import annotations
import argparse
from contextlib import closing
import json
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import threading
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "biomni-worker"))
import a1_docker_cleanup as cleanup
from a1_docker_executor import A1DockerExecutor, ExecutorError
from a1_docker_identity import DockerIdentityStore
from a1_docker_offline_probe import OfflineProbe, ProbeJournal, IMAGE, IMAGE_ID
import a1_docker_policy as policy

_ID = re.compile(r"[a-f0-9]{64}\Z")
SCRIPTS = {"success": "exit 0", "failure": "exit 7", "cancel": "sleep 30", "lost-create": "sleep 30"}

class FixtureGate:
    def __init__(self, key, digest): self.key, self.digest = key, digest
    def validate(self, *, run_key, request_digest, image_id):
        if (run_key, request_digest, image_id) != (self.key, self.digest, IMAGE_ID):
            raise ValueError("synthetic_gate_rejected")

class FixtureEngine:
    """Trusted fixed-script demo driver, NOT the required A1 backend."""
    def __init__(self, engine, case):
        self.engine, self.case = engine, case
        self.started, self.removed = threading.Event(), set()
        self.exit_code = None
        self.lock = threading.Lock()
    def create(self, identity):
        self.engine._verify_image()
        budget = policy.ResourceEnvelope(160, 32, 128, 500, 250, 250, 1000, 32, 1, 10)
        argv = policy.payload_create_argv(identity.run_key, IMAGE, budget)
        if argv[argv.index("--name") + 1] != identity.name: raise ValueError("name_mismatch")
        argv[argv.index("--entrypoint") + 1] = "/bin/sh"
        argv[2:2] = ["--label", f"{cleanup.OWNER_LABEL}={identity.owner}"]
        argv.extend(["-c", SCRIPTS[self.case]])
        cid = self.engine._call(argv[1:])
        if not _ID.fullmatch(cid): raise ValueError("create_invalid")
        if self.case == "lost-create": raise RuntimeError("synthetic_lost_create_response")
        return cid
    def verify(self, identity, cid):
        self.engine._verify_container(self.engine._inspect("container", cid), cid=cid, owner=identity.owner,
            memory=128 * 1024 * 1024, pids=32, script=SCRIPTS[self.case])
    def start(self, identity, cid):
        if self.engine._call(["start", cid]) != cid: raise ValueError("start_invalid")
        self.started.set()
    def wait(self, identity, cid, cancelled):
        deadline = time.monotonic() + 8
        while not cancelled.is_set() and time.monotonic() < deadline:
            state = self.engine._inspect("container", cid).get("State") or {}
            if state.get("Running") is False:
                self.exit_code = state.get("ExitCode")
                return
            cancelled.wait(.05)
        if not cancelled.is_set(): raise TimeoutError("fixture_timeout")
    def stop(self, identity, cid):
        with self.lock:
            if cid in self.removed: return
            result = cleanup.remove_owned_container(container_id=cid, owner=identity.owner,
                docker_executable=self.engine.exe, docker_config=self.engine.config, daemon_host=self.engine.host)
            if result.docker_removal != "confirmed": raise RuntimeError("fixture_removal_unknown")
            self.removed.add(cid)


def main():
    p = argparse.ArgumentParser()
    for name in ("docker-executable", "docker-config", "docker-host", "journal", "rpc-db"):
        p.add_argument("--" + name, required=True)
    args = p.parse_args()
    for path in (Path(args.journal), Path(args.rpc_db)):
        with path.open("x", encoding="utf-8"): pass
    journal = ProbeJournal(Path(args.journal))
    engine = OfflineProbe(journal=journal, docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    with closing(sqlite3.connect(args.rpc_db)) as db, db:
        db.execute("CREATE TABLE rpc_run(idempotency_key TEXT PRIMARY KEY,request_digest TEXT NOT NULL,status TEXT NOT NULL)")
    store = DockerIdentityStore(Path(args.rpc_db))
    store.provision()
    evidence = {"schemaVersion": 1, "fixtureOnly": True, "realA1Executed": False,
        "a1CleanupProof": "unknown", "productionReady": False, "cases": []}
    for case in SCRIPTS:
        run = str(uuid.uuid4())
        key, digest = run + ":1", "a" * 64
        with closing(sqlite3.connect(args.rpc_db)) as db, db:
            db.execute("INSERT INTO rpc_run VALUES (?,?,'running')", (key, digest))
        driver = FixtureEngine(engine, case)
        executor = A1DockerExecutor(store=store, gate=FixtureGate(key, digest), engine=driver, image_id=IMAGE_ID)
        observed = {"case": case, "runKey": key, "outcome": "unknown", "dockerContainerRemoved": False,
                    "replayRefused": False}
        error = []
        def invoke(executor=executor, run=run, key=key, digest=digest, error=error):
            try: executor.execute(run_id=run, revision=1, idempotency_key=key, request_digest=digest)
            except ExecutorError as exc: error.append(exc.code)
        thread = threading.Thread(target=invoke, daemon=True)
        try:
            thread.start()
            if case == "cancel":
                if not driver.started.wait(6): raise RuntimeError("fixture_not_started")
                with closing(sqlite3.connect(args.rpc_db)) as db, db:
                    db.execute("UPDATE rpc_run SET status='cancel_requested' WHERE idempotency_key=?", (key,))
                try: executor.cancel(run_id=run, revision=1, idempotency_key=key, request_digest=digest)
                except ExecutorError: pass
            thread.join(timeout=12)
            if thread.is_alive(): raise RuntimeError("fixture_thread_unknown")
            # A restarted trusted coordinator sees the original identity but
            # receives no dispatch nonce. Reconcile exact ID/name/owner only.
            identity, nonce = DockerIdentityStore(Path(args.rpc_db)).prepare_for_existing_run(key, digest, IMAGE_ID)
            observed["replayRefused"] = nonce is None
            if case == "lost-create":
                info = engine._inspect("container", identity.name)
                cid = info.get("Id")
                labels = (info.get("Config") or {}).get("Labels") or {}
                if (not isinstance(cid, str) or not _ID.fullmatch(cid) or info.get("Name") != "/" + identity.name
                        or labels.get(cleanup.OWNER_LABEL) != identity.owner):
                    raise RuntimeError("fixture_recovery_identity_invalid")
                if not store.bind_created(key, cid): raise RuntimeError("fixture_late_id_not_recorded")
                driver.stop(identity, cid)
            observed["dockerContainerRemoved"] = bool(driver.removed)
            observed["started"] = driver.started.is_set()
            observed["exitCode"] = driver.exit_code
            observed["outcome"] = error[0] if error else "unexpected_success"
        except Exception as exc:
            observed["errorType"] = type(exc).__name__
        finally:
            # Do not race an in-flight create/start. If this fixed fault case
            # became ambiguous, attempt exact recorded-owner recovery only.
            if thread.is_alive():
                observed["threadStillAlive"] = True
                # Persist cancellation before asking the executor to stop; do
                # not race reconciliation against in-flight create/start.
                try:
                    with closing(sqlite3.connect(args.rpc_db)) as db, db:
                        db.execute("UPDATE rpc_run SET status='cancel_requested' WHERE idempotency_key=? AND status='running'", (key,))
                    def request_stop(executor=executor, run=run, key=key, digest=digest):
                        try: executor.cancel(run_id=run, revision=1, idempotency_key=key, request_digest=digest)
                        except Exception: pass
                    threading.Thread(target=request_stop, daemon=True).start()
                except Exception:
                    observed["cancelPersistenceUnknown"] = True
            elif not driver.removed:
                try:
                    identity, nonce = DockerIdentityStore(Path(args.rpc_db)).prepare_for_existing_run(key, digest, IMAGE_ID)
                    info = engine._inspect("container", identity.name)
                    cid = info.get("Id")
                    labels = (info.get("Config") or {}).get("Labels") or {}
                    if (nonce is None and isinstance(cid, str) and _ID.fullmatch(cid)
                            and (identity.container_id is None or identity.container_id == cid)
                            and info.get("Name") == "/" + identity.name and labels.get(cleanup.OWNER_LABEL) == identity.owner):
                        if identity.container_id is None: store.bind_created(key, cid)
                        driver.stop(identity, cid)
                        observed["dockerContainerRemoved"] = bool(driver.removed)
                except Exception:
                    pass
        evidence["cases"].append(observed)
    print(json.dumps(evidence, sort_keys=True))
    return 0 if all(c.get("outcome") == "docker_execution_unknown" and c.get("dockerContainerRemoved") is True
                    and c.get("replayRefused") is True and not c.get("threadStillAlive")
                    and ((c["case"] == "success" and c.get("started") and c.get("exitCode") == 0)
                      or (c["case"] == "failure" and c.get("started") and c.get("exitCode") == 7)
                      or (c["case"] == "cancel" and c.get("started"))
                      or (c["case"] == "lost-create" and not c.get("started"))) for c in evidence["cases"]) else 1

if __name__ == "__main__": raise SystemExit(main())

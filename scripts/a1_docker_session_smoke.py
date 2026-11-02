"""Experimental A1 adapter/session + real REPL fixture, not a production executor.

Only fixed synthetic code executes in a locally built/pinned offline test image.
The transport here is test-only; its events do not prove sandbox cleanup,
authorization, scientific runtime completeness, model usage or revocation.
"""
from __future__ import annotations
import argparse
import base64
import hashlib
import json
from pathlib import Path
import queue
import re
import secrets
import subprocess
import sys
import threading
from types import SimpleNamespace
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
import a1_docker_cleanup as cleanup
import a1_docker_frames as frames
import a1_docker_policy as policy
from a1_docker_session import A1DockerSession, SessionError
from a1_control_adapter import install_isolated_execution
from a1_docker_offline_probe import ProbeError, ProbeJournal, OfflineProbe

IMAGE_ID = "sha256:efccaba7d623ef5f0ed6ea6cc8b569ecb73d22a37d820a1911d396b051f13c85"
IMAGE = "bioagent-a1-repl-fixture@" + IMAGE_ID
PYTHON = "/usr/local/bin/python"
PAYLOAD = "/opt/bioagent/a1_sandbox_payload.py"
_HEX = re.compile(r"[a-f0-9]{64}\Z")

class FixturePipe:
    """Test-only CLI transport. Docker lifecycle remains with the caller."""
    def __init__(self, process: subprocess.Popen):
        self.process = process
        self.lines: queue.Queue[bytes] = queue.Queue(maxsize=8)
        self.closed = threading.Event()
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
    def _read(self):
        try:
            while True:
                raw = self.process.stdout.readline(frames.MAX_FRAME_BYTES + 1)
                if not raw: break
                self.lines.put(raw, timeout=1)
        except Exception:
            pass
        finally:
            try: self.lines.put_nowait(b"")
            except queue.Full: pass
    def send(self, data: bytes, timeout: float):
        if self.closed.is_set(): raise OSError("fixture_transport_closed")
        done = threading.Event()
        errors = []
        def write():
            try:
                self.process.stdin.write(data)
                self.process.stdin.flush()
            except Exception as exc: errors.append(exc)
            finally: done.set()
        threading.Thread(target=write, daemon=True).start()
        if not done.wait(timeout) or errors: raise TimeoutError("fixture_send_unknown")
    def recv(self, timeout: float) -> bytes:
        if self.closed.is_set(): raise OSError("fixture_transport_closed")
        try: return self.lines.get(timeout=timeout)
        except queue.Empty: raise TimeoutError("fixture_read_unknown") from None
    def close(self):
        # Test-only: wake a reader but leave the attach process until the
        # caller kills/removes the owned container. This is not a production
        # transport and does not guarantee an in-flight write is interrupted.
        self.closed.set()
        try: self.lines.put_nowait(b"")
        except queue.Full: pass


def main() -> int:
    parser = argparse.ArgumentParser()
    for name in ("docker-executable", "docker-config", "docker-host", "journal"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    path = Path(args.journal)
    with path.open("x", encoding="utf-8"):
        pass
    journal = ProbeJournal(path)
    engine = OfflineProbe(journal=journal, docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    run_key = "repl-" + secrets.token_hex(12)
    owner = secrets.token_hex(32)
    budget = policy.ResourceEnvelope(total_memory_mib=320, controller_memory_mib=64, payload_memory_mib=256,
        total_cpu_millis=500, controller_cpu_millis=250, payload_cpu_millis=250,
        cumulative_cpu_millis=3000, pids=32, scratch_mib=8, wall_seconds=30)
    argv = policy.payload_create_argv(run_key, IMAGE, budget)
    name = argv[argv.index("--name") + 1]
    argv[argv.index("--entrypoint") + 1] = PYTHON
    argv[2:2] = ["--label", f"{cleanup.OWNER_LABEL}={owner}", "--tmpfs", "/work:rw,nosuid,nodev,noexec,size=16m,mode=1777"]
    argv.extend(["-I", "-u", PAYLOAD])
    journal.claim(run_key, owner, name)
    cid = None
    process = None
    client = None
    session = None
    result = {"schemaVersion": 1, "fixtureImageId": IMAGE_ID, "probeKey": run_key,
        "statefulProtocolVerified": False, "restrictedChecksPassed": False, "sealedMemfdKernelProbePassed": False,
        "syntheticA1AdapterVerified": False, "sessionCloseRefusedUnverified": False,
        "artifactFramesVerified": False, "artifactPublished": False, "sealedInputPrimitivePassed": False,
        "dockerContainerRemoved": False, "a1CleanupProof": "unknown", "realA1Executed": False,
        "scientificRuntimeComplete": False, "brokerUsed": False, "productionReady": False}
    try:
        image = engine._inspect("image", IMAGE)
        config = image.get("Config") or {}
        if (image.get("Id") != IMAGE_ID or config.get("Volumes") or config.get("User") != "65534:65534"
                or config.get("Entrypoint") != [PYTHON, "-I", "-u", PAYLOAD]):
            raise ProbeError("fixture_image_invalid")
        cid = engine._call(argv[1:])
        if not _HEX.fullmatch(cid): raise ProbeError("fixture_create_invalid")
        journal.record(run_key, "created", cid)
        info = engine._inspect("container", cid)
        cfg, host = info.get("Config") or {}, info.get("HostConfig") or {}
        if (info.get("Id") != cid or info.get("Image") != IMAGE_ID
                or (cfg.get("Labels") or {}).get(cleanup.OWNER_LABEL) != owner
                or cfg.get("User") != "65534:65534" or cfg.get("Entrypoint") != [PYTHON]
                or cfg.get("Cmd") != ["-I", "-u", PAYLOAD] or host.get("NetworkMode") != "none"
                or host.get("Privileged") is not False or host.get("ReadonlyRootfs") is not True
                or host.get("Binds") or host.get("Devices") or "ALL" not in (host.get("CapDrop") or [])
                or "no-new-privileges" not in (host.get("SecurityOpt") or [])
                or host.get("Memory") != 256 * 1024 * 1024 or host.get("MemorySwap") != 256 * 1024 * 1024
                or host.get("NanoCpus") != 250_000_000 or host.get("PidsLimit") != 32
                or set((host.get("Tmpfs") or {}).keys()) != {"/tmp", "/work"}
                or any(m.get("Destination") not in {"/tmp", "/work"} for m in info.get("Mounts") or [])):
            raise ProbeError("fixture_container_config_invalid")
        journal.record(run_key, "start_pending")
        process = subprocess.Popen(engine.base + ["start", "--attach", "--interactive", cid],
            shell=False, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={})
        client = frames.A1FrameClient(FixturePipe(process))
        client.ready(10)
        journal.record(run_key, "running")
        session = A1DockerSession(client, max_calls=8, wall_seconds=30)
        def never_execute(*_args, **_kwargs):
            raise AssertionError("original callback must never run")
        # Synthetic module checks the real A1 adapter hooks; it is not Biomni A1.
        module = SimpleNamespace(run_with_timeout=never_execute,
            run_python_repl=lambda *args: never_execute(*args),
            run_r_code=lambda *args: never_execute(*args),
            run_bash_script=lambda *args: never_execute(*args))
        counter = install_isolated_execution(module, session, 8)
        one = module.run_python_repl("x=40\nprint('set')")
        two = module.run_python_repl("print(x+2)")
        result["statefulProtocolVerified"] = one == "set\n" and two == "42\n"
        code = "import os,socket\nprint(os.path.exists('/var/run/docker.sock'))\nprint(any(k in os.environ for k in ['OPENAI_API_KEY','ANTHROPIC_API_KEY','DEEPSEEK_API_KEY','BIOMNI_CUSTOM_API_KEY','BIOMNI_BROKER_CLIENT_CONFIG']))\ns=socket.socket(); s.settimeout(0.5)\ntry:\n s.connect(('192.0.2.1',443)); print('connected')\nexcept OSError:\n print('denied')\nfinally:\n s.close()"
        three = module.run_python_repl(code)
        result["restrictedChecksPassed"] = three == "False\nFalse\ndenied\n"
        # Capability probe only: this is not an approved-input transport.
        seal_code = "import os,fcntl,errno\nfd=os.memfd_create('synthetic',os.MFD_ALLOW_SEALING)\nos.write(fd,b'test')\nmask=fcntl.F_SEAL_SEAL|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_GROW|fcntl.F_SEAL_WRITE\nfcntl.fcntl(fd,fcntl.F_ADD_SEALS,mask)\nok=(fcntl.fcntl(fd,fcntl.F_GET_SEALS)&mask)==mask\ntry:\n os.lseek(fd,0,0); os.write(fd,b'x'); denied=False\nexcept OSError as e:\n denied=e.errno==errno.EPERM\nprint(ok and denied)\nos.close(fd)"
        four = module.run_python_repl(seal_code)
        result["sealedMemfdKernelProbePassed"] = four == "True\n"
        # Exercise the actual primitive on 4 synthetic bytes inside Linux.
        # This does not transport any approved user input or verify approval.
        source = (Path(__file__).resolve().parents[1] / "services" / "biomni-worker" / "a1_docker_sealed.py").read_bytes()
        encoded = base64.b64encode(source).decode("ascii")
        source_hash = hashlib.sha256(b"abcd").hexdigest()
        sealed_code = (
            "import base64,types,os,hashlib,errno\n"
            "m=types.ModuleType('bioagent_sealed_test')\n"
            + "exec(base64.b64decode('" + encoded + "'),m.__dict__)\n"
            + "f=m.seal_approved_chunks([b'ab',b'cd'],expected_size=4,expected_sha256='" + source_hash + "',max_bytes=4)\n"
            + "ok=os.read(f,4)==b'abcd'\n"
            + "try:\n os.lseek(f,0,0); os.write(f,b'x'); ok=False\nexcept OSError as e:\n ok=ok and e.errno==errno.EPERM\n"
            + "os.close(f)\n"
            + "before=len(os.listdir('/proc/self/fd'))\n"
            + "try:\n m.seal_approved_chunks([b'abcd'],expected_size=4,expected_sha256='0'*64,max_bytes=4); ok=False\nexcept m.SealedInputError:\n pass\n"
            + "ok=ok and len(os.listdir('/proc/self/fd'))==before\n"
            + "try:\n m.seal_approved_chunks([b'abcde'],expected_size=4,expected_sha256='0'*64,max_bytes=4); ok=False\nexcept m.SealedInputError:\n pass\n"
            + "ok=ok and len(os.listdir('/proc/self/fd'))==before\n"
            + "print(ok)"
        )
        five = module.run_python_repl(sealed_code)
        result["sealedInputPrimitivePassed"] = five == "True\n"
        # A harmless synthetic output is validated in memory, never published.
        module.run_python_repl("open('/work/probe.txt','wb').write(b'hello')")
        exported = session.export_artifacts(["probe.txt"], 10)
        result["artifactFramesVerified"] = (len(exported) == 1 and exported[0]["data"] == b"hello"
            and exported[0]["size"] == 5 and exported[0]["sha256"] == hashlib.sha256(b"hello").hexdigest())
        result["syntheticA1AdapterVerified"] = counter.calls_used == 6
    except Exception as exc:
        result["errorType"] = type(exc).__name__
    finally:
        # Stop/remove the exact owned container while its attach client is
        # still alive; closing stdin first races the payload exiting on EOF.
        if session:
            try: session.close()
            except SessionError as exc:
                result["sessionCloseRefusedUnverified"] = exc.code == "sandbox_cleanup_unverified"
        if cid and _HEX.fullmatch(cid):
            removed = cleanup.remove_owned_container(container_id=cid, owner=owner, docker_executable=args.docker_executable,
                docker_config=args.docker_config, daemon_host=args.docker_host)
            result["dockerContainerRemoved"] = removed.docker_removal == "confirmed"
        if client:
            try: client.close()
            except Exception: pass
        if process and process.poll() is None:
            try:
                process.terminate()
                process.wait(timeout=2)
            except Exception:
                try: process.kill()
                except Exception: pass
        try: journal.record(run_key, "unknown", cid)
        except Exception: result["journalStateUnknown"] = True
    print(json.dumps(result, sort_keys=True))
    return 0 if result["statefulProtocolVerified"] and result["restrictedChecksPassed"] and result["sealedMemfdKernelProbePassed"] and result["sealedInputPrimitivePassed"] and result["artifactFramesVerified"] and result["syntheticA1AdapterVerified"] and result["sessionCloseRefusedUnverified"] and result["dockerContainerRemoved"] else 1

if __name__ == "__main__":
    raise SystemExit(main())

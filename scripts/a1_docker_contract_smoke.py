"""Run experimental session and identity tests in a restricted local Python fixture container.

No bind mount, model, broker or network. This checks session/journal contracts but
is not a production A1 controller, transport deployment or cleanup proof.
"""
from __future__ import annotations
import argparse
import base64
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "biomni-worker"))
import a1_docker_cleanup as cleanup
import a1_docker_policy as policy
from a1_docker_offline_probe import ProbeJournal, OfflineProbe

IMAGE_ID = "sha256:efccaba7d623ef5f0ed6ea6cc8b569ecb73d22a37d820a1911d396b051f13c85"
IMAGE = "bioagent-a1-repl-fixture@" + IMAGE_ID
_HEX = re.compile(r"[a-f0-9]{64}\Z")


def main() -> int:
    parser = argparse.ArgumentParser()
    for name in ("docker-executable", "docker-config", "docker-host", "journal"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    path = Path(args.journal)
    with path.open("x", encoding="utf-8"): pass
    journal = ProbeJournal(path)
    engine = OfflineProbe(journal=journal, docker_executable=args.docker_executable,
                          docker_config=args.docker_config, daemon_host=args.docker_host)
    key = "contract-" + secrets.token_hex(10)
    owner = secrets.token_hex(32)
    budget = policy.ResourceEnvelope(192, 64, 128, 500, 250, 250, 5000, 32, 16, 30)
    argv = policy.payload_create_argv(key, IMAGE, budget)
    name = argv[argv.index("--name") + 1]
    argv[argv.index("--entrypoint") + 1] = "/usr/local/bin/python"
    argv[2:2] = ["--label", f"{cleanup.OWNER_LABEL}={owner}"]
    argv.extend(["-I", "-"])
    journal.claim(key, owner, name)
    cid = None
    result = {"schemaVersion": 1, "probeKey": key, "fixtureImageId": IMAGE_ID,
              "contractTestsPassed": False, "dockerContainerRemoved": False,
              "a1CleanupProof": "unknown", "realA1Executed": False, "productionReady": False}
    try:
        files = [
            ("services/biomni-worker/a1_docker_frames.py", ROOT / "services/biomni-worker/a1_docker_frames.py"),
            ("services/biomni-worker/a1_docker_session.py", ROOT / "services/biomni-worker/a1_docker_session.py"),
            ("services/biomni-worker/a1_docker_identity.py", ROOT / "services/biomni-worker/a1_docker_identity.py"),
            ("tests/test_a1_docker_session.py", ROOT / "tests/test_a1_docker_session.py"),
            ("tests/test_a1_docker_identity.py", ROOT / "tests/test_a1_docker_identity.py"),
        ]
        script_text = "import base64,pathlib,unittest,sys\nroot=pathlib.Path('/tmp/bioagent-tests')\n"
        for relative, source in files:
            encoded = base64.b64encode(source.read_bytes()).decode()
            script_text += f"p=root/{relative!r}; p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(base64.b64decode({encoded!r}))\n"
        script_text += "suite=unittest.defaultTestLoader.discover(str(root/'tests')); result=unittest.TextTestRunner(verbosity=1).run(suite); sys.exit(0 if result.wasSuccessful() and result.testsRun==16 else 1)\n"
        script = script_text.encode()
        image = engine._inspect("image", IMAGE)
        if image.get("Id") != IMAGE_ID or (image.get("Config") or {}).get("Volumes"):
            raise ValueError("fixture_image_invalid")
        cid = engine._call(argv[1:])
        if not _HEX.fullmatch(cid): raise ValueError("fixture_create_invalid")
        journal.record(key, "created", cid)
        info = engine._inspect("container", cid)
        cfg, host = info.get("Config") or {}, info.get("HostConfig") or {}
        if (info.get("Id") != cid or info.get("Image") != IMAGE_ID
                or (cfg.get("Labels") or {}).get(cleanup.OWNER_LABEL) != owner
                or cfg.get("User") != "65534:65534" or cfg.get("Entrypoint") != ["/usr/local/bin/python"]
                or cfg.get("Cmd") != ["-I", "-"] or host.get("NetworkMode") != "none"
                or host.get("Privileged") is not False or host.get("ReadonlyRootfs") is not True
                or host.get("Binds") or host.get("Devices") or "ALL" not in (host.get("CapDrop") or [])
                or "no-new-privileges" not in (host.get("SecurityOpt") or [])
                or host.get("Memory") != 128 * 1024 * 1024 or host.get("MemorySwap") != 128 * 1024 * 1024
                or host.get("NanoCpus") != 250_000_000 or host.get("PidsLimit") != 32
                or set((host.get("Tmpfs") or {}).keys()) != {"/tmp"}):
            raise ValueError("fixture_container_config_invalid")
        journal.record(key, "start_pending")
        process = subprocess.run(engine.base + ["start", "--attach", "--interactive", cid], input=script,
                                 shell=False, capture_output=True, timeout=30, check=False, env={})
        count = re.search(rb"Ran (\d+) tests?", process.stderr)
        skipped = re.search(rb"skipped=(\d+)", process.stderr)
        result["testsRun"] = int(count.group(1)) if count else None
        result["testsSkipped"] = int(skipped.group(1)) if skipped else 0
        result["contractTestsPassed"] = (process.returncode == 0 and b"OK" in process.stderr
            and result["testsRun"] is not None and result["testsRun"] == 16 and result["testsSkipped"] == 0)
    except Exception as exc:
        result["errorType"] = type(exc).__name__
    finally:
        if cid and _HEX.fullmatch(cid):
            removed = cleanup.remove_owned_container(container_id=cid, owner=owner,
                docker_executable=args.docker_executable, docker_config=args.docker_config, daemon_host=args.docker_host)
            result["dockerContainerRemoved"] = removed.docker_removal == "confirmed"
        try: journal.record(key, "unknown", cid)
        except Exception: result["journalStateUnknown"] = True
    print(json.dumps(result, sort_keys=True))
    return 0 if result["contractTestsPassed"] and result["dockerContainerRemoved"] else 1

if __name__ == "__main__":
    raise SystemExit(main())

"""Loopback authorized-v2 data plane for biomni-a1 preprod.

Mounts plan-bound vault bytes at /inputs inside bubblewrap and publishes only
the artifacts that sandbox actually wrote. It does not call a model broker,
does not treat a missing mount as success, and does not execute model text.

The only programs it generates are the approved allowlist operations
``copy`` and ``sha256``. A plan that declares outputs without those bindings
is refused.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import tempfile
from typing import Any, Mapping

ENV = "BIOGENIUS_A1_AUTHORIZED_DATA_PLANE"
LOOPBACK = "loopback"
PROTOCOL = "authorized-data-plane-v1"
_OPS = frozenset({"copy", "sha256"})


class AuthorizedDataPlaneError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def selection(env: Mapping[str, str] | None = None) -> str:
    """Return off, loopback, or invalid. Empty means the plane is not selected."""
    raw = (env if env is not None else os.environ).get(ENV, "").strip()
    if raw == "":
        return "off"
    if raw == LOOPBACK:
        return "loopback"
    return "invalid"


def loopback_ready(data_enabled: bool, data_path: Path, env: Mapping[str, str] | None = None) -> bool:
    if selection(env) != "loopback" or not data_enabled:
        return False
    try:
        return data_path.is_absolute() and not data_path.is_symlink()
    except OSError:
        return False


def _fail(code: str) -> None:
    raise AuthorizedDataPlaneError(code)


def _operations(params: Mapping[str, Any], file_ids: list[str], outputs: list[str]) -> list[dict[str, str]]:
    raw = params.get("dataPlane")
    if not outputs:
        if raw is not None:
            _fail("authorized_data_plane_unbound")
        return []
    if not isinstance(raw, dict) or set(raw) != {"schema", "operations"} or raw.get("schema") != 1:
        _fail("authorized_data_plane_unbound")
    operations = raw.get("operations")
    if not isinstance(operations, list) or len(operations) != len(outputs):
        _fail("authorized_data_plane_unbound")
    parsed: list[dict[str, str]] = []
    for operation, expected in zip(operations, outputs):
        if (not isinstance(operation, dict) or set(operation) != {"op", "input", "output"}
                or operation.get("op") not in _OPS or operation.get("input") not in file_ids
                or operation.get("output") != expected):
            _fail("authorized_data_plane_unbound")
        parsed.append({"op": operation["op"], "input": operation["input"], "output": expected})
    return parsed


def _program(spec: dict[str, Any]) -> str:
    payload = json.dumps(spec, sort_keys=True, separators=(",", ":"))
    return (
        "import hashlib, json, pathlib, sys\n"
        f"spec = json.loads({payload!r})\n"
        "opened = {}\n"
        "observed = []\n"
        "for item in spec['inputs']:\n"
        "    path = pathlib.Path('/inputs') / item['alias']\n"
        "    if path.is_symlink() or not path.is_file():\n"
        "        sys.exit(2)\n"
        "    data = path.read_bytes()\n"
        "    digest = hashlib.sha256(data).hexdigest()\n"
        "    if digest != item['sha256'] or len(data) != item['size']:\n"
        "        sys.exit(3)\n"
        "    opened[item['alias']] = data\n"
        "    observed.append({'path': '/inputs/' + item['alias'], 'sha256': digest, 'size': len(data)})\n"
        "for item in spec['operations']:\n"
        "    target = pathlib.Path('/work') / item['output']\n"
        "    if target.exists() or target.is_symlink():\n"
        "        sys.exit(4)\n"
        "    data = opened[item['alias']]\n"
        "    blob = data if item['op'] == 'copy' else (hashlib.sha256(data).hexdigest() + '\\n').encode('ascii')\n"
        "    target.write_bytes(blob)\n"
        "print('BIOMNI_DATA_PLANE:' + json.dumps({'inputs': observed}, separators=(',', ':')))\n"
    )


def _bwrap() -> str:
    candidate = os.environ.get("BIOMNI_SANDBOX_BWRAP", "").strip() or shutil.which("bwrap") or ""
    path = Path(candidate) if candidate else None
    if path is None or not path.is_absolute() or not path.is_file() or not os.access(path, os.X_OK):
        _fail("authorized_sandbox_unavailable")
    return str(path)


def _run(program: str, mounts: dict[str, Path], timeout: float) -> tuple[dict[str, Any], Path, tempfile.TemporaryDirectory[str]]:
    if not mounts:
        _fail("authorized_inputs_unbound")
    bwrap = _bwrap()
    python = "/usr/bin/python3"
    if not os.path.isfile(python) or not os.access(python, os.X_OK):
        _fail("authorized_sandbox_unavailable")
    work = tempfile.TemporaryDirectory(prefix="biomni-data-plane-")
    host_work = Path(work.name)
    try:
        os.chmod(host_work, 0o700)
        script = host_work / "program.py"
        script.write_text(program, encoding="utf-8")
        os.chmod(script, 0o400)
        args = [bwrap, "--die-with-parent", "--unshare-user", "--unshare-pid", "--unshare-net",
                "--unshare-ipc", "--unshare-uts", "--cap-drop", "ALL", "--clearenv",
                "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8",
                "--setenv", "PYTHONNOUSERSITE", "1", "--setenv", "PYTHONDONTWRITEBYTECODE", "1"]
        for host in ("/usr", "/bin", "/lib", "/lib64"):
            if os.path.exists(host):
                args += ["--ro-bind", host, host]
        args += ["--dir", "/inputs", "--bind", str(host_work), "/work", "--chdir", "/work"]
        for alias, source in sorted(mounts.items()):
            args += ["--ro-bind", str(source), f"/inputs/{alias}"]
        args += ["--", python, "-I", "-B", "/work/program.py"]
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
        try:
            stdout, _stderr = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.communicate(timeout=5)
            _fail("authorized_sandbox_unavailable")
        if proc.returncode != 0 or not stdout:
            _fail("authorized_inputs_unbound" if proc.returncode in (2, 3) else "authorized_sandbox_unavailable")
        marker = "BIOMNI_DATA_PLANE:"
        line = next((item for item in reversed(stdout.decode("utf-8").splitlines()) if item.startswith(marker)), "")
        if not line:
            _fail("authorized_inputs_unbound")
        observed = json.loads(line[len(marker):])
        if not isinstance(observed, dict):
            _fail("authorized_inputs_unbound")
        return observed, host_work, work
    except AuthorizedDataPlaneError:
        work.cleanup()
        raise
    except (OSError, UnicodeError, json.JSONDecodeError):
        work.cleanup()
        _fail("authorized_sandbox_unavailable")


def _read_no_follow(directory: Path, name: str) -> bytes:
    handle = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=handle)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                _fail("authorized_artifact_mismatch")
            return os.read(fd, info.st_size + 1)
        finally:
            os.close(fd)
    except AuthorizedDataPlaneError:
        raise
    except OSError:
        _fail("authorized_artifact_mismatch")
    finally:
        os.close(handle)


def dispatch_or_refuse(request: Mapping[str, Any]) -> dict[str, Any]:
    """Mount bound inputs or refuse. Never calls a broker and never invents artifacts."""
    if request.get("executionProtocol") != PROTOCOL:
        _fail("authorized_dispatch_unavailable")
    from scientific_data import ScientificDataStore, normalize_context, output_names
    from input_vault import InputVault
    from a1_sandbox_session import ARTIFACT_MIME_BY_EXT

    try:
        data_root = Path(request["dataRoot"])
        if not data_root.is_absolute() or data_root.is_symlink():
            _fail("scientific_data_store_unavailable")
        plan = request["plan"]
        params = plan.get("params") if isinstance(plan, dict) and isinstance(plan.get("params"), dict) else {}
        context = normalize_context(request["stagedInputs"], request["runId"], request["revision"], request["inputHash"], params)
        if not context["inputs"]:
            _fail("authorized_inputs_unbound")
        receipts = request["inputReceipts"]
        if not isinstance(receipts, list) or len(receipts) != len(context["inputs"]):
            _fail("scientific_input_context_required")
        stripped = []
        for receipt, identity in zip(receipts, context["inputs"]):
            if not isinstance(receipt, dict) or set(receipt) != {"fileId", "receiptId", "identityDigest"}:
                _fail("scientific_input_context_required")
            if receipt["fileId"] != identity["fileId"] or receipt["identityDigest"] != InputVault._identity_digest(identity):
                _fail("receipt_identity_mismatch")
            stripped.append({"receiptId": receipt["receiptId"], "identityDigest": receipt["identityDigest"]})
        outputs = output_names(params)
        operations = _operations(params, [item["fileId"] for item in context["inputs"]], outputs)
        store = ScientificDataStore(data_root)
        resolved = store.resolve(context, stripped)
        by_alias = {f"f_{item['fileId']}": item for item in context["inputs"]}
        if set(resolved) != set(by_alias):
            _fail("authorized_inputs_unbound")
        mounts: dict[str, Path] = {}
        inputs = []
        for alias, (path, digest) in sorted(resolved.items()):
            identity = by_alias[alias]
            if digest != identity["sha256"]:
                _fail("authorized_inputs_unbound")
            mounts[alias] = Path(path)
            inputs.append({"alias": alias, "sha256": identity["sha256"], "size": identity["sizeBytes"]})
        spec = {"inputs": inputs, "operations": [
            {"alias": f"f_{item['input']}", "op": item["op"], "output": item["output"]} for item in operations]}
        timeout = request.get("timeoutSeconds", 30)
        if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 1 <= float(timeout) <= 120:
            timeout = 30
        observed, host_work, work = _run(_program(spec), mounts, float(timeout))
        try:
            seen = observed.get("inputs")
            if not isinstance(seen, list) or len(seen) != len(inputs):
                _fail("authorized_inputs_unbound")
            expected = {f"/inputs/{item['alias']}": item for item in inputs}
            actual = {}
            for item in seen:
                if not isinstance(item, dict) or not isinstance(item.get("path"), str):
                    _fail("authorized_inputs_unbound")
                bound = expected.get(item["path"])
                if bound is None or item.get("sha256") != bound["sha256"] or item.get("size") != bound["size"]:
                    _fail("authorized_inputs_unbound")
                actual[item["path"]] = item
            if set(actual) != set(expected):
                _fail("authorized_inputs_unbound")
            export = host_work / "exports"
            export.mkdir(mode=0o700)
            os.chmod(export, 0o700)
            staged = []
            for operation in operations:
                raw = mounts[f"f_{operation['input']}"].read_bytes()
                expected_bytes = raw if operation["op"] == "copy" else (hashlib.sha256(raw).hexdigest() + "\n").encode("ascii")
                blob = _read_no_follow(host_work, operation["output"])
                if blob != expected_bytes:
                    _fail("authorized_artifact_mismatch")
                target = export / operation["output"]
                descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                try:
                    if os.write(descriptor, expected_bytes) != len(expected_bytes):
                        _fail("authorized_artifact_mismatch")
                finally:
                    os.close(descriptor)
                staged.append({"name": operation["output"], "mime": ARTIFACT_MIME_BY_EXT[Path(operation["output"]).suffix],
                               "size": len(expected_bytes), "sha256": hashlib.sha256(expected_bytes).hexdigest(),
                               "path": str(target)})
            published = store.publish(context, staged, export, outputs) if outputs else []
            text = "BIOMNI_DATA_PLANE:" + json.dumps({"inputs": seen}, separators=(",", ":"))
            return {"status": "completed", "text": text, "artifacts": published,
                    "inputsMounted": [item["path"] for item in seen]}
        finally:
            work.cleanup()
    except AuthorizedDataPlaneError:
        raise
    except Exception as error:
        code = getattr(error, "code", None)
        if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
            _fail(code)
        _fail("scientific_data_store_unavailable")

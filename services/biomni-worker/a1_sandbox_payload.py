"""Minimal A1 execution loop for use only inside a bubblewrap/cgroup session.

It deliberately accepts typed source and executes it without deserializing
objects. Every frame and output from this process is untrusted; the controller
must independently own cancellation and cgroup cleanup.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import traceback
from typing import Any

MAX_FRAME_BYTES = 1_048_576
MAX_OUTPUT_CHARS = 100_000
LANGUAGES = {"python", "bash", "r"}
sys.path.insert(0, "/upstream")


def _clean_text(value: Any) -> str:
    text = str(value)
    if len(text) > MAX_OUTPUT_CHARS:
        text = text[:MAX_OUTPUT_CHARS] + "\n[output truncated]"
    return text


def _run_python(code: str, namespace: dict[str, Any]) -> str:
    stdout, stderr = io.StringIO(), io.StringIO()
    error = ""
    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
        try:
            exec(compile(code, "<biomni-generated>", "exec"), namespace, namespace)
        except BaseException as exc:
            error = f"{type(exc).__name__}: {exc}"
    return _clean_text("".join((stdout.getvalue(), stderr.getvalue(), error)))


def _run_external(argv: list[str], code: str) -> str:
    process = None
    try:
        process = subprocess.Popen(argv + [code], cwd="/work", env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "TMPDIR": "/tmp"},
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   close_fds=True)
        # Drain to EOF to avoid pipe deadlock, but retain only a bounded prefix.
        # The parent enforces wall/CPU/cgroup limits around this whole session.
        chunks: list[bytes] = []
        kept = 0
        while True:
            block = process.stdout.read(8192)
            if not block: break
            if kept < MAX_OUTPUT_CHARS * 4:
                part = block[:MAX_OUTPUT_CHARS * 4 - kept]
                chunks.append(part); kept += len(part)
        status = process.wait()
        out = b"".join(chunks).decode("utf-8", errors="replace")
        if status:
            out += f"\n[exit status {status}]"
        return _clean_text(out)
    except OSError as exc:
        if process is not None and process.poll() is None:
            process.kill()
        return f"{type(exc).__name__}: execution unavailable"


def _request(line: bytes, namespace: dict[str, Any], rscript: str | None) -> dict[str, Any]:
    try:
        if len(line) > MAX_FRAME_BYTES:
            raise ValueError("frame_too_large")
        value = json.loads(line.decode("utf-8", errors="strict"))
        if not isinstance(value, dict) or set(value) != {"id", "language", "code"}:
            raise ValueError("invalid_frame")
        request_id, language, code = value["id"], value["language"], value["code"]
        if not isinstance(request_id, str) or not request_id or len(request_id) > 100:
            raise ValueError("invalid_id")
        if language not in LANGUAGES or not isinstance(code, str) or len(code.encode("utf-8")) > MAX_FRAME_BYTES // 2:
            raise ValueError("invalid_source")
        if language == "python":
            text = _run_python(code, namespace)
        elif language == "bash":
            text = _run_external(["/bin/bash", "--noprofile", "--norc", "-c"], code)
        elif rscript:
            text = _run_external([rscript, "--vanilla", "-e"], code)
        else:
            raise ValueError("r_runtime_unavailable")
        return {"id": request_id, "ok": True, "text": text}
    except BaseException as exc:
        # Keep diagnostics stable; never echo request contents or host paths.
        return {"id": locals().get("request_id", ""), "ok": False, "error": type(exc).__name__}


def main() -> int:
    namespace: dict[str, Any] = {"__name__": "__biomni_session__", "__builtins__": __builtins__}
    rscript = os.environ.get("BIOMNI_RSCRIPT")
    sys.__stdout__.write('{"type":"ready"}\n')
    sys.__stdout__.flush()
    while True:
        line = sys.stdin.buffer.readline(MAX_FRAME_BYTES + 1)
        if not line:
            return 0
        if len(line) > MAX_FRAME_BYTES or not line.endswith(b"\n"):
            response = {"id": "", "ok": False, "error": "frame_too_large"}
        else:
            response = _request(line[:-1], namespace, rscript)
        # This channel is generated-process-controlled data. Parent security,
        # status, cancellation and cleanup never depend on the response fields.
        try:
            sys.__stdout__.write(json.dumps(response, ensure_ascii=False, separators=(",", ":")) + "\n")
            sys.__stdout__.flush()
        except BaseException:
            return 1


if __name__ == "__main__":
    raise SystemExit(main())

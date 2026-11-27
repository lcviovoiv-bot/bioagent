"""Minimal A1 execution loop for use only inside a bubblewrap/cgroup session.

It deliberately accepts typed source and executes it without deserializing
objects. Every frame and output from this process is untrusted; the controller
must independently own cancellation and cgroup cleanup.
"""
from __future__ import annotations

import contextlib
import base64
import hashlib
import io
import json
import os
import re
import stat
import subprocess
import sys
import threading
import traceback
from typing import Any

# -I drops the script directory and PYTHONPATH; add the read-only import root
# explicitly so the mounted biomni package and offline_tools are importable.
if "/upstream" not in sys.path:
    sys.path.insert(0, "/upstream")

MAX_FRAME_BYTES = 1_048_576
MAX_OUTPUT_CHARS = 100_000
# Kept as a literal on purpose: this file runs inside the sandbox under
# ``python -I``, which drops the script directory from sys.path, so it cannot
# import a1_languages. test_a1_languages.py asserts the two sets stay equal.
# "cli" is a bash alias, not a fourth interpreter (see SHELL_ALIASES below).
LANGUAGES = frozenset({"python", "bash", "r", "cli"})
SHELL_ALIASES = frozenset({"bash", "cli"})
ARTIFACT_MAX_COUNT = 16
ARTIFACT_MAX_TOTAL_BYTES = 32 * 1024 * 1024
ARTIFACT_MAX_FILE_BYTES = 16 * 1024 * 1024
# 48 KiB raw becomes exactly 64 KiB when base64 encoded.
ARTIFACT_CHUNK_BYTES = 48 * 1024
ARTIFACT_MIME_BY_EXT = {
    ".csv": "text/csv", ".tsv": "text/tab-separated-values",
    ".json": "application/json", ".txt": "text/plain",
    ".png": "image/png", ".pdf": "application/pdf",
}
# Size budget is 128 UTF-8 *bytes*, not 128 code points. The exporter reads
# /work and the controller stages into an ext4/overlayfs directory, where
# NAME_MAX is 255 bytes; every later hop (JSON frames, RFC 5987 header, DB
# column, archive entry) is byte bounded too, so a 128-code-point CJK name
# (384 bytes) would overflow a limit the old ASCII rule could never reach.
# 128 bytes is also exactly the old budget for ASCII names, so existing ASCII
# manifests keep passing unchanged. Names are never normalised: the manifest
# must match the byte sequence the model actually wrote into /work.
ARTIFACT_MAX_NAME_BYTES = 128
# First character: a letter/digit that is neither "_" nor "." nor "-", so
# separators, dots and dash/underscore prefixes stay rejected. Later characters:
# the same set plus "." and "-". The ranges are explicit (ASCII + Han + kana +
# Hangul) rather than `\w`: `\w` also admits accented Latin, and "résult.csv"
# has two canonical encodings (NFC/NFD) of the same glyph, which the approved-
# content digest refuses as an ambiguous name. Spaces, control characters,
# quotes, path separators and combining marks stay out.
_ARTIFACT_NAME = re.compile(r"[0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af._-]*\Z")
sys.path.insert(0, "/upstream")


def _artifact_name_bytes(name: Any) -> int | None:
    """UTF-8 length, or None for non-str / unencodable (lone surrogate) input."""
    if not isinstance(name, str):
        return None
    try:
        return len(name.encode("utf-8"))
    except UnicodeEncodeError:  # hostile frame can carry a lone surrogate
        return None


def _validated_artifact_names(names: Any) -> list[str]:
    if not isinstance(names, list) or not 1 <= len(names) <= ARTIFACT_MAX_COUNT:
        raise ValueError("artifact_manifest_invalid")
    result: list[str] = []
    for name in names:
        size = _artifact_name_bytes(name)
        if (size is None or size > ARTIFACT_MAX_NAME_BYTES
                or not _ARTIFACT_NAME.fullmatch(name)
                or name in {".", ".."} or ".." in name
                or "/" in name or "\\" in name or os.path.basename(name) != name):
            raise ValueError("artifact_name_invalid")
        stem, ext = os.path.splitext(name)
        if not stem or ext not in ARTIFACT_MIME_BY_EXT:
            raise ValueError("artifact_type_invalid")
        # Reject Windows device aliases too, even though the execution host is Linux.
        if stem.split(".", 1)[0].upper() in {
            "CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)),
            *(f"LPT{i}" for i in range(1, 10)),
        }:
            raise ValueError("artifact_name_invalid")
        result.append(name)
    if len(set(result)) != len(result):
        raise ValueError("artifact_manifest_invalid")
    return result


def _artifact_export_frames(request_id: str, names: Any, work_root: str = "/work",
                            chunk_bytes: int = ARTIFACT_CHUNK_BYTES):
    """Yield bounded, untrusted frames for regular single-link files below /work.

    `work_root` is an internal test seam, never read from the external request.
    The controller independently validates every frame and digest.
    """
    try:
        safe_names = _validated_artifact_names(names)
        if (isinstance(chunk_bytes, bool) or not isinstance(chunk_bytes, int)
                or not 1 <= chunk_bytes <= ARTIFACT_CHUNK_BYTES):
            raise ValueError("artifact_chunk_size_invalid")
        root_flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
        if os.open in getattr(os, "supports_dir_fd", set()):
            root_fd = os.open(work_root, root_flags)
        else:  # Internal test seam for hosts without openat support.
            root_info = os.lstat(work_root)
            if stat.S_ISLNK(root_info.st_mode) or not stat.S_ISDIR(root_info.st_mode):
                raise OSError("invalid work root")
            root_fd = None
    except (OSError, ValueError) as exc:
        yield {"id": request_id, "type": "artifact_error", "error": type(exc).__name__}
        return
    total = 0
    try:
        if root_fd is not None and not stat.S_ISDIR(os.fstat(root_fd).st_mode):
            yield {"id": request_id, "type": "artifact_error", "error": "NotADirectoryError"}
            return
        for name in safe_names:
            flags = (os.O_RDONLY | getattr(os, "O_CLOEXEC", 0)
                     | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
            try:
                if root_fd is not None:
                    fd = os.open(name, flags, dir_fd=root_fd)
                else:  # Test seam for non-Linux hosts; production worker requires Linux.
                    candidate = os.path.join(work_root, name)
                    info = os.lstat(candidate)
                    if stat.S_ISLNK(info.st_mode):
                        raise OSError("symlink")
                    fd = os.open(candidate, flags)
            except OSError as exc:
                yield {"id": request_id, "type": "artifact_error", "error": type(exc).__name__}
                return
            try:
                before = os.fstat(fd)
                if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > ARTIFACT_MAX_FILE_BYTES:
                    yield {"id": request_id, "type": "artifact_error", "error": "artifact_file_invalid"}
                    return
                if total + before.st_size > ARTIFACT_MAX_TOTAL_BYTES:
                    yield {"id": request_id, "type": "artifact_error", "error": "artifact_total_too_large"}
                    return
                yield {"id": request_id, "type": "artifact_start", "name": name,
                       "mime": ARTIFACT_MIME_BY_EXT[os.path.splitext(name)[1]]}
                digest = hashlib.sha256()
                size = 0
                sequence = 0
                while True:
                    block = os.read(fd, chunk_bytes)
                    if not block:
                        break
                    size += len(block)
                    if size > ARTIFACT_MAX_FILE_BYTES or total + size > ARTIFACT_MAX_TOTAL_BYTES:
                        yield {"id": request_id, "type": "artifact_error", "error": "artifact_size_limit"}
                        return
                    digest.update(block)
                    yield {"id": request_id, "type": "artifact_chunk", "name": name,
                           "sequence": sequence, "data": base64.b64encode(block).decode("ascii")}
                    sequence += 1
                after = os.fstat(fd)
                signature = lambda item: (item.st_dev, item.st_ino, item.st_mode, item.st_nlink,
                                          item.st_size, item.st_mtime_ns, item.st_ctime_ns)
                if signature(before) != signature(after) or size != before.st_size:
                    yield {"id": request_id, "type": "artifact_error", "error": "artifact_changed_during_export"}
                    return
                total += size
                yield {"id": request_id, "type": "artifact_end", "name": name,
                       "size": size, "sha256": digest.hexdigest()}
            finally:
                os.close(fd)
        yield {"id": request_id, "type": "artifact_done", "count": len(safe_names), "total": total}
    finally:
        if root_fd is not None:
            os.close(root_fd)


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


def _run_external(argv: list[str], code: str, capture: dict[str, Any] | None = None, *,
                  r_runtime: bool = False, rscript: str | None = None) -> str:
    """Run one external program, optionally reporting structured diagnostics.

    ``capture`` is filled with ``exitCode`` and a bounded ``stderr`` tail so the
    caller no longer has to scrape ``[exit status N]`` out of the text. stdout
    and stderr are drained separately (a single merged pipe would let a chatty
    stderr writer block the child), then concatenated, so the visible text keeps
    the same content; only the interleaving of the two streams is lost.
    """
    process = None
    reader = None
    stderr_chunks: list[bytes] = []
    try:
        env = {"PATH": "/r-runtime/bin:/usr/bin:/bin" if r_runtime else "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "TMPDIR": "/tmp",
               "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
        if rscript:
            env['BIOMNI_RSCRIPT'] = rscript
        process = subprocess.Popen(argv + [code], cwd="/work", env=env,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   close_fds=True)
        reader = threading.Thread(target=_drain_stderr, args=(process.stderr, stderr_chunks), daemon=True)
        reader.start()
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
        reader.join(timeout=5)
        out = b"".join(chunks).decode("utf-8", errors="replace")
        stderr_text = b"".join(stderr_chunks).decode("utf-8", errors="replace")
        out += stderr_text
        if status:
            out += f"\n[exit status {status}]"
        text = _clean_text(out)
        if capture is not None:
            capture["exitCode"] = status
            # The whole response keeps the existing MAX_OUTPUT_CHARS budget, so a
            # huge stdout cannot push this structured tail past the frame limit.
            room = MAX_OUTPUT_CHARS - len(text)
            capture["stderr"] = stderr_text[-room:] if room > 0 else ""
        return text
    except OSError as exc:
        if process is not None and process.poll() is None:
            process.kill()
        return f"{type(exc).__name__}: execution unavailable"
    finally:
        if reader is not None:
            reader.join(timeout=1)


def _drain_stderr(stream: Any, sink: list[bytes]) -> None:
    """Consume stderr without blocking the child; keep only a bounded tail."""
    if stream is None:
        return
    kept = bytearray()
    try:
        while True:
            block = stream.read(8192)
            if not block:
                break
            kept += block
            if len(kept) > MAX_OUTPUT_CHARS * 4:
                del kept[:-MAX_OUTPUT_CHARS * 4]
    except (OSError, ValueError):
        pass
    finally:
        sink.append(bytes(kept))
        try:
            stream.close()
        except (OSError, ValueError):
            pass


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
        capture: dict[str, Any] = {}
        if language == "python":
            text = _run_python(code, namespace)
        elif language in SHELL_ALIASES:
            # "cli" mirrors upstream: a1.py collapses a #!CLI body to one command
            # (normalizeCliCommand) and runs it through bash. The worker receives
            # the already-collapsed body, so the same bash path is correct here.
            text = _run_external(["/bin/bash", "--noprofile", "--norc", "-c"], code, capture,
                                 r_runtime=rscript is not None, rscript=rscript)
        elif rscript:
            text = _run_external([rscript, "--vanilla", "-e"], code, capture,
                                 r_runtime=True, rscript=rscript)
        else:
            raise ValueError("r_runtime_unavailable")
        exit_code = capture.get("exitCode")
        if isinstance(exit_code, bool) or not isinstance(exit_code, int):
            exit_code = None
        return {"id": request_id, "ok": True, "text": text,
                # ``ok`` keeps its existing meaning: the request produced a
                # response frame. The program's own outcome is reported
                # separately so a non-zero exit is no longer silent.
                "status": "failed" if exit_code not in (None, 0) else "completed",
                "exitCode": exit_code, "stderr": str(capture.get("stderr", ""))}
    except BaseException as exc:
        # Keep diagnostics stable; never echo request contents or host paths.
        return {"id": locals().get("request_id", ""), "ok": False, "error": type(exc).__name__}


def main() -> int:
    namespace: dict[str, Any] = {"__name__": "__biomni_session__", "__builtins__": __builtins__}
    rscript = os.environ.get("BIOMNI_RSCRIPT")
    # A private R runtime is optional. When the bridge does not mount one, use
    # the read-only system R already visible at /usr/bin inside bwrap. If R is
    # absent too, the request stays fail-closed as r_runtime_unavailable.
    if not rscript and os.path.isfile("/usr/bin/Rscript"):
        rscript = "/usr/bin/Rscript"
    sys.__stdout__.write('{"type":"ready"}\n')
    sys.__stdout__.flush()
    while True:
        line = sys.stdin.buffer.readline(MAX_FRAME_BYTES + 1)
        if not line:
            return 0
        if len(line) > MAX_FRAME_BYTES or not line.endswith(b"\n"):
            response = {"id": "", "ok": False, "error": "frame_too_large"}
        else:
            try:
                value = json.loads(line[:-1].decode("utf-8", errors="strict"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                value = None
            if isinstance(value, dict) and value.get("action") == "export":
                request_id = value.get("id", "")
                try:
                    if (set(value) != {"id", "action", "names", "chunkBytes"}
                            or not isinstance(request_id, str) or not request_id or len(request_id) > 100):
                        raise ValueError("invalid_frame")
                    for response in _artifact_export_frames(request_id, value["names"], chunk_bytes=value["chunkBytes"]):
                        sys.__stdout__.write(json.dumps(response, separators=(",", ":")) + "\n")
                        sys.__stdout__.flush()
                except BaseException as exc:
                    response = {"id": request_id if isinstance(request_id, str) else "",
                                "type": "artifact_error", "error": type(exc).__name__}
                    sys.__stdout__.write(json.dumps(response, separators=(",", ":")) + "\n")
                    sys.__stdout__.flush()
                continue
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

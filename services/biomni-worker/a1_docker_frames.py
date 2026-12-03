"""Experimental A1 execution-frame client; no container or security lifecycle.

Transport is supplied by the trusted controller. Its recv/send must honor the
provided timeout and close must interrupt pending operations. All received data
is untrusted; a response is never evidence of authorization or process exit.
Exported bytes are untrusted and unpublished. Resource and cleanup enforcement
remain the controller's responsibility.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import re
import math
import threading
import time
import uuid
from typing import Protocol

from a1_languages import LANGUAGES

MAX_FRAME_BYTES = 1_048_576  # includes newline
MAX_SOURCE_BYTES = 512_000
ARTIFACT_MAX_COUNT = 16
ARTIFACT_MAX_FILE_BYTES = 16 * 1024 * 1024
ARTIFACT_MAX_TOTAL_BYTES = 32 * 1024 * 1024
ARTIFACT_CHUNK_BYTES = 48 * 1024
ARTIFACT_MIMES = {".csv": "text/csv", ".tsv": "text/tab-separated-values",
                  ".json": "application/json", ".txt": "text/plain",
                  ".png": "image/png", ".pdf": "application/pdf"}
# Mirror a1_sandbox_payload/session: 128 UTF-8 bytes, Unicode word chars. See
# a1_sandbox_payload.py for the byte-vs-code-point rationale (ext4 NAME_MAX,
# byte-bounded framing; 128 bytes is unchanged for ASCII names).
ARTIFACT_MAX_NAME_BYTES = 128
_NAME = re.compile(r"[0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af._-]*\Z")


def _name_bytes(name: object) -> int | None:
    if not isinstance(name, str):
        return None
    try:
        return len(name.encode("utf-8"))
    except UnicodeEncodeError:  # lone surrogate from a hostile peer
        return None


MAX_TEXT_CHARS = 100_000 + len("\n[output truncated]")


class Transport(Protocol):
    def send(self, data: bytes, timeout: float) -> None: ...
    def recv(self, timeout: float) -> bytes: ...
    def close(self) -> None: ...


class FrameError(Exception):
    """Stable failure code; uncertain transport outcomes poison the session."""
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _object_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


def _decode(raw: bytes) -> dict:
    if not isinstance(raw, bytes) or not raw.endswith(b"\n") or len(raw) > MAX_FRAME_BYTES:
        raise FrameError("frame_invalid")
    try:
        value = json.loads(raw[:-1].decode("utf-8"), object_pairs_hook=_object_pairs,
                           parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise FrameError("frame_invalid") from None
    if not isinstance(value, dict):
        raise FrameError("frame_invalid")
    return value


def _timeout(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0 or value > 3600 or not math.isfinite(value):
        raise FrameError("request_invalid")
    return float(value)


def _artifact_names(names: object) -> list[str]:
    if not isinstance(names, (list, tuple)) or not 1 <= len(names) <= ARTIFACT_MAX_COUNT:
        raise FrameError("request_invalid")
    safe = []
    devices = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)),
               *(f"LPT{i}" for i in range(1, 10))}
    for name in names:
        size = _name_bytes(name)
        if size is None or size > ARTIFACT_MAX_NAME_BYTES or not _NAME.fullmatch(name) or ".." in name:
            raise FrameError("request_invalid")
        stem, sep, ext = name.rpartition(".")
        if not sep or not stem or "." + ext not in ARTIFACT_MIMES or stem.split(".", 1)[0].upper() in devices:
            raise FrameError("request_invalid")
        safe.append(name)
    if len(set(safe)) != len(safe):
        raise FrameError("request_invalid")
    return safe


class A1FrameClient:
    """One in-flight request per session; results are untrusted protocol data."""
    def __init__(self, transport: Transport):
        self._transport = transport
        self._operation = threading.Lock()
        self._state_lock = threading.Lock()
        self._state = "new"

    def _check(self, state: str) -> None:
        with self._state_lock:
            if self._state != state:
                raise FrameError("session_unavailable")

    def _fail(self) -> None:
        with self._state_lock:
            self._state = "closed"
        try:
            self._transport.close()
        except BaseException:
            pass

    def close(self) -> None:
        # Does not wait for the operation lock: transport.close must unblock I/O.
        with self._state_lock:
            if self._state == "closed":
                return
            self._state = "closed"
        try:
            self._transport.close()
        except Exception:
            raise FrameError("close_unknown") from None

    def _receive(self, deadline: float) -> dict:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        raw = self._transport.recv(remaining)
        if time.monotonic() >= deadline:
            raise TimeoutError()
        return _decode(raw)

    def ready(self, timeout: float) -> None:
        deadline = time.monotonic() + _timeout(timeout)
        if not self._operation.acquire(timeout=max(0.0, deadline - time.monotonic())):
            raise FrameError("operation_timeout")
        try:
            self._check("new")
            if time.monotonic() >= deadline:
                raise FrameError("operation_timeout")
            try:
                if self._receive(deadline) != {"type": "ready"}:
                    raise FrameError("frame_invalid")
                with self._state_lock:
                    if self._state != "new":
                        raise FrameError("session_unavailable")
                    self._state = "ready"
            except BaseException as exc:
                self._fail()
                if not isinstance(exc, Exception):
                    raise
                if isinstance(exc, FrameError):
                    raise
                raise FrameError("outcome_unknown") from None
        finally:
            self._operation.release()

    def execute(self, language: str, code: str, timeout: float) -> dict:
        deadline = time.monotonic() + _timeout(timeout)
        if not isinstance(language, str) or language not in LANGUAGES or not isinstance(code, str):
            raise FrameError("request_invalid")
        try:
            if len(code.encode("utf-8")) > MAX_SOURCE_BYTES:
                raise FrameError("request_invalid")
            request_id = uuid.uuid4().hex
            data = json.dumps({"id": request_id, "language": language, "code": code},
                              ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        except UnicodeEncodeError:
            raise FrameError("request_invalid") from None
        if len(data) > MAX_FRAME_BYTES:
            raise FrameError("request_invalid")
        if not self._operation.acquire(timeout=max(0.0, deadline - time.monotonic())):
            raise FrameError("operation_timeout")
        try:
            self._check("ready")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise FrameError("operation_timeout")
            try:
                self._transport.send(data, remaining)
                result = self._receive(deadline)
                if result.get("id") != request_id or type(result.get("ok")) is not bool:
                    raise FrameError("frame_invalid")
                if result["ok"]:
                    # `status`/`exitCode`/`stderr` are the payload's structured
                    # execution outcome; `ok` alone still means "frame produced".
                    if (not {"id", "ok", "text"} <= set(result)
                            or set(result) - {"id", "ok", "text", "status", "exitCode", "stderr"}
                            or not isinstance(result["text"], str) or len(result["text"]) > MAX_TEXT_CHARS
                            or not isinstance(result.get("status", "completed"), str)
                            or not (result.get("exitCode") is None or type(result.get("exitCode")) is int)
                            or not isinstance(result.get("stderr", ""), str)):
                        raise FrameError("frame_invalid")
                elif set(result) != {"id", "ok", "error"} or not isinstance(result["error"], str) or len(result["error"]) > 256:
                    raise FrameError("frame_invalid")
                with self._state_lock:
                    if self._state != "ready":
                        raise FrameError("session_unavailable")
                return result
            except BaseException as exc:
                self._fail()
                if not isinstance(exc, Exception):
                    raise
                if isinstance(exc, FrameError):
                    raise
                raise FrameError("outcome_unknown") from None
        finally:
            self._operation.release()

    def export_artifacts(self, names: list[str] | tuple[str, ...], timeout: float) -> list[dict]:
        """Terminal export of untrusted bytes; does not establish cleanup or publish files."""
        deadline = time.monotonic() + _timeout(timeout)
        safe = _artifact_names(names)
        request_id = "export-" + uuid.uuid4().hex
        request = json.dumps({"id": request_id, "action": "export", "names": safe,
                              "chunkBytes": ARTIFACT_CHUNK_BYTES}, separators=(",", ":")).encode("utf-8") + b"\n"
        if len(request) > MAX_FRAME_BYTES:
            raise FrameError("request_invalid")
        if not self._operation.acquire(timeout=max(0.0, deadline - time.monotonic())):
            raise FrameError("operation_timeout")
        try:
            self._check("ready")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise FrameError("operation_timeout")
            try:
                self._transport.send(request, remaining)
                def receive():
                    value = self._receive(deadline)
                    if value.get("id") != request_id:
                        raise FrameError("frame_invalid")
                    if value.get("type") == "artifact_error":
                        if set(value) != {"id", "type", "error"} or not isinstance(value["error"], str) or len(value["error"]) > 256:
                            raise FrameError("frame_invalid")
                        raise FrameError("artifact_export_failed")
                    return value
                artifacts = []
                total = 0
                for name in safe:
                    mime = ARTIFACT_MIMES["." + name.rsplit(".", 1)[1]]
                    if receive() != {"id": request_id, "type": "artifact_start", "name": name, "mime": mime}:
                        raise FrameError("frame_invalid")
                    data = bytearray()
                    digest = hashlib.sha256()
                    sequence = 0
                    partial = False
                    while True:
                        value = receive()
                        if value.get("type") == "artifact_end":
                            size = value.get("size")
                            if type(size) is not int or value != {"id": request_id, "type": "artifact_end", "name": name,
                                                               "size": len(data), "sha256": digest.hexdigest()}:
                                raise FrameError("artifact_integrity_failed")
                            break
                        if (partial or set(value) != {"id", "type", "name", "sequence", "data"}
                                or value.get("type") != "artifact_chunk" or value.get("name") != name
                                or type(value.get("sequence")) is not int or value["sequence"] != sequence):
                            raise FrameError("frame_invalid")
                        encoded = value.get("data")
                        if not isinstance(encoded, str) or len(encoded) > 64 * 1024:
                            raise FrameError("frame_invalid")
                        try:
                            chunk = base64.b64decode(encoded.encode("ascii"), validate=True)
                        except (UnicodeEncodeError, ValueError, binascii.Error):
                            raise FrameError("frame_invalid") from None
                        if not chunk or len(chunk) > ARTIFACT_CHUNK_BYTES or base64.b64encode(chunk).decode("ascii") != encoded:
                            raise FrameError("frame_invalid")
                        if len(data) + len(chunk) > ARTIFACT_MAX_FILE_BYTES or total + len(data) + len(chunk) > ARTIFACT_MAX_TOTAL_BYTES:
                            raise FrameError("artifact_size_limit")
                        data.extend(chunk)
                        digest.update(chunk)
                        sequence += 1
                        partial = len(chunk) < ARTIFACT_CHUNK_BYTES
                    total += len(data)
                    artifacts.append({"name": name, "mime": mime, "size": len(data),
                                      "sha256": digest.hexdigest(), "data": bytes(data)})
                done = receive()
                if (type(done.get("count")) is not int or type(done.get("total")) is not int
                        or done != {"id": request_id, "type": "artifact_done", "count": len(safe), "total": total}):
                    raise FrameError("frame_invalid")
                # Closing the transport is not proof the execution environment was cleaned up.
                with self._state_lock:
                    if self._state != "ready":
                        raise FrameError("session_unavailable")
                    self._state = "closed"
                try:
                    self._transport.close()
                except Exception:
                    raise FrameError("close_unknown") from None
                return artifacts
            except BaseException as exc:
                self._fail()
                if not isinstance(exc, Exception) or isinstance(exc, FrameError):
                    raise
                raise FrameError("outcome_unknown") from None
        finally:
            self._operation.release()

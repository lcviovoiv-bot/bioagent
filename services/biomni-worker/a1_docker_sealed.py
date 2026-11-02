"""Experimental Linux-side sealed input primitive; not an approval gate.

Caller must verify signed run/revision/receipt and bind size+digest before
supplying chunks. This module neither transports inputs across Docker nor
publishes paths to generated code. Never import provider credentials here.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
from typing import Iterable

try:
    import fcntl
except ImportError:  # Fail closed on non-Linux platforms.
    fcntl = None

_MAX_CHUNK = 1024 * 1024
_MAX_INPUT = 2_000_000_000
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")

class SealedInputError(Exception):
    pass


def seal_approved_chunks(chunks: Iterable[bytes], *, expected_size: int,
                         expected_sha256: str, max_bytes: int) -> int:
    """Return a sealed memfd positioned at zero, or close it and fail.

    The caller owns and must close the returned FD. Empty chunks are invalid;
    an empty file is represented by an empty iterable. A trusted outer controller
    must enforce deadlines, admission and signed approval. The payload must not
    execute generated code before all approved snapshots have been established.
    """
    if (isinstance(expected_size, bool) or not isinstance(expected_size, int)
            or isinstance(max_bytes, bool) or not isinstance(max_bytes, int)
            or not 0 <= expected_size <= max_bytes <= _MAX_INPUT
            or not isinstance(expected_sha256, str) or not _SHA256.fullmatch(expected_sha256)):
        raise SealedInputError("sealed_input_invalid")
    constants = ("F_ADD_SEALS", "F_GET_SEALS", "F_SEAL_SEAL", "F_SEAL_SHRINK", "F_SEAL_GROW", "F_SEAL_WRITE")
    if (fcntl is None or not hasattr(os, "memfd_create") or not hasattr(os, "MFD_ALLOW_SEALING")
            or not hasattr(os, "MFD_CLOEXEC") or any(not hasattr(fcntl, name) for name in constants)):
        raise SealedInputError("sealed_input_unavailable")
    fd = -1
    try:
        fd = os.memfd_create("bioagent-approved-input", os.MFD_ALLOW_SEALING | os.MFD_CLOEXEC)
        digest = hashlib.sha256()
        size = 0
        for chunk in chunks:
            if not isinstance(chunk, bytes) or not 0 < len(chunk) <= _MAX_CHUNK:
                raise SealedInputError("sealed_input_invalid_chunk")
            size += len(chunk)
            if size > expected_size:
                raise SealedInputError("sealed_input_size_mismatch")
            digest.update(chunk)
            view = memoryview(chunk)
            while view:
                n = os.write(fd, view)
                if n <= 0: raise OSError("short write")
                view = view[n:]
        if size != expected_size or not hmac.compare_digest(digest.hexdigest(), expected_sha256):
            raise SealedInputError("sealed_input_integrity_failed")
        seals = fcntl.F_SEAL_SEAL | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_WRITE
        fcntl.fcntl(fd, fcntl.F_ADD_SEALS, seals)
        if fcntl.fcntl(fd, fcntl.F_GET_SEALS) & seals != seals or os.fstat(fd).st_size != expected_size:
            raise SealedInputError("sealed_input_unavailable")
        # Verify what was actually sealed, not just the source chunks.
        os.lseek(fd, 0, os.SEEK_SET)
        sealed_hash = hashlib.sha256()
        read_size = 0
        while True:
            block = os.read(fd, _MAX_CHUNK)
            if not block: break
            read_size += len(block)
            if read_size > expected_size: raise SealedInputError("sealed_input_integrity_failed")
            sealed_hash.update(block)
        if read_size != expected_size or not hmac.compare_digest(sealed_hash.hexdigest(), expected_sha256):
            raise SealedInputError("sealed_input_integrity_failed")
        os.lseek(fd, 0, os.SEEK_SET)
        result, fd = fd, -1
        return result
    except SealedInputError:
        raise
    except Exception:
        raise SealedInputError("sealed_input_unavailable") from None
    finally:
        if fd >= 0: os.close(fd)

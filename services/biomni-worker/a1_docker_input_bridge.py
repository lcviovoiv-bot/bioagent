"""Experimental host-only input sealing bridge; not an authorization gate.

The caller must authenticate a run-scoped approval before invoking this module.
This returns private sealed descriptors; Docker transport is not implemented.
Never pass vault paths, receipts or descriptors to untrusted code directly.
"""
from __future__ import annotations
import os
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from a1_docker_sealed import seal_approved_chunks
from scientific_data import ScientificDataStore, normalize_context


@dataclass
class SealedSnapshot:
    """Single-owner handle; do not close individual FDs or close concurrently."""
    descriptors: dict[str, int]

    def close(self) -> None:
        for fd in self.descriptors.values():
            try: os.close(fd)
            except OSError: pass
        self.descriptors.clear()


def seal_vault_snapshot(*, store: ScientificDataStore, snapshot: dict, receipts: list,
                        run_id: str, revision: int, input_hash: str, file_ids: list[str],
                        authorize: Callable[[dict], None]) -> SealedSnapshot:
    """Seal bytes from real vault receipts only after a caller's approval check.

    The approval callback is trusted and must raise for unauthorized requests;
    a no-op callback is suitable for isolated fixtures only. The caller remains
    responsible for authorization, replay prevention, aggregate quotas and
    ensuring approval is still valid at dispatch. No Docker IO occurs here.
    """
    if not isinstance(store, ScientificDataStore) or not callable(authorize):
        raise ValueError('trusted_capability_required')
    normalized = normalize_context(snapshot, run_id, revision, input_hash, {'inputFileIds': file_ids})
    authorize(normalized)
    resolved = store.resolve(normalized, receipts)
    fds: dict[str, int] = {}
    try:
        for item in normalized['inputs']:
            alias = 'f_' + item['fileId']
            path, digest = resolved[alias]
            if digest != item['sha256']:
                raise ValueError('vault_digest_mismatch')
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            raw = os.open(Path(path), flags)
            try:
                before = os.fstat(raw)
                if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size != item['sizeBytes']:
                    raise ValueError('vault_input_invalid')
                def chunks():
                    while True:
                        block = os.read(raw, 1024 * 1024)
                        if not block: break
                        yield block
                fds[alias] = seal_approved_chunks(chunks(), expected_size=item['sizeBytes'],
                    expected_sha256=digest, max_bytes=256 * 1024 * 1024)
                after = os.fstat(raw)
                if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (
                    after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                    raise ValueError('vault_input_changed')
            finally:
                os.close(raw)
        return SealedSnapshot(fds)
    except BaseException:
        SealedSnapshot(fds).close()
        raise

"""Trusted input/output custody for the separately enabled scientific RPC path.

No filesystem path is accepted from an HTTP caller. Artifact paths originate
only from the trusted controller and must remain below its private export dir.
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from typing import Any, BinaryIO
from input_vault import InputVault, InputVaultError, SNAPSHOT_FIELDS
from a1_sandbox_session import _validated_artifact_names, ARTIFACT_MIME_BY_EXT


class ScientificDataError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class LimitedBody:
    """Expose EOF at Content-Length, without reading the next HTTP request."""
    def __init__(self, stream: BinaryIO, length: int):
        self.stream, self.remaining = stream, length

    def read(self, size: int = -1) -> bytes:
        if self.remaining == 0:
            return b''
        count = self.remaining if size < 0 else min(size, self.remaining)
        result = self.stream.read(count)
        if not isinstance(result, bytes) or len(result) > count:
            raise ScientificDataError('scientific_upload_stream_invalid')
        self.remaining -= len(result)
        return result


def normalize_context(raw: Any, run_id: str, revision: int, input_hash: str, params: dict) -> dict:
    if (not isinstance(raw, dict) or set(raw) not in (SNAPSHOT_FIELDS, SNAPSHOT_FIELDS | {'schema'})
            or ('schema' in raw and raw.get('schema') != 1)):
        raise ScientificDataError('scientific_input_context_invalid')
    try:
        InputVault._validate_context(raw)
        if raw['runId'] != run_id or raw['revision'] != revision or raw['inputHash'] != input_hash:
            raise ScientificDataError('scientific_input_context_mismatch')
        entries = raw['inputs']
        if not isinstance(entries, list) or len(entries) > 12:
            raise ScientificDataError('scientific_input_context_invalid')
        context = {key: raw[key] for key in ('runId', 'revision', 'inputHash', 'ownerId', 'projectId')}
        normalized = []
        for value in entries:
            entry = InputVault._validate_identity(value)
            if any(entry[key] != context[key] for key in context):
                raise ScientificDataError('scientific_input_context_mismatch')
            normalized.append(entry)
        ids = [entry['fileId'] for entry in normalized]
        if len(set(ids)) != len(ids) or sum(entry['sizeBytes'] for entry in normalized) > 256 * 1024 * 1024:
            raise ScientificDataError('scientific_input_quota_exceeded')
        if params.get('inputFileIds', []) != ids:
            raise ScientificDataError('scientific_input_selection_mismatch')
        return {**context, 'inputs': normalized}
    except InputVaultError as error:
        raise ScientificDataError(error.code) from None


def output_names(params: dict) -> list[str]:
    names = params.get('outputFiles', [])
    if names == []:
        return []
    try:
        return _validated_artifact_names(names)
    except Exception:
        raise ScientificDataError('scientific_output_manifest_invalid') from None


class ScientificDataStore:
    def __init__(self, data_root: Path):
        self.inputs = InputVault(data_root / 'approved-inputs')
        self.outputs = InputVault(data_root / 'approved-artifacts', max_run_bytes=32 * 1024 * 1024,
                                  max_total_bytes=512 * 1024 * 1024, max_files_per_run=16)

    def upload(self, identity: dict, stream: BinaryIO, length: int) -> dict:
        try:
            return self.inputs.ingest(identity, LimitedBody(stream, length), length)
        except InputVaultError as error:
            raise ScientificDataError(error.code) from None
        except (OSError, ValueError, TypeError):
            raise ScientificDataError('scientific_upload_failed') from None

    def resolve(self, context: dict, receipts: list) -> dict:
        try:
            return self.inputs.resolve(context, receipts)
        except InputVaultError as error:
            raise ScientificDataError(error.code) from None

    def publish(self, context: dict, artifacts: list[dict], export_dir: Path, expected_names: list[str]) -> list[dict]:
        if not isinstance(artifacts, list) or [a.get('name') for a in artifacts if isinstance(a, dict)] != expected_names:
            raise ScientificDataError('scientific_output_manifest_mismatch')
        if not artifacts:
            return []
        root = export_dir.absolute()
        try:
            info = root.lstat()
            if not stat.S_ISDIR(info.st_mode) or root.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ScientificDataError('scientific_output_directory_invalid')
            directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except (OSError, AttributeError):
            raise ScientificDataError('scientific_output_directory_invalid') from None
        result, total = [], 0
        try:
            for artifact in artifacts:
                if set(artifact) != {'name', 'mime', 'size', 'sha256', 'path'}:
                    raise ScientificDataError('scientific_output_manifest_invalid')
                name, size, digest = artifact['name'], artifact['size'], artifact['sha256']
                if (name not in expected_names or Path(artifact['path']) != root / name
                        or type(size) is not int or not 0 <= size <= 16 * 1024 * 1024
                        or not isinstance(digest, str) or not re.fullmatch('[0-9a-f]{64}', digest)
                        or artifact['mime'] != ARTIFACT_MIME_BY_EXT[Path(name).suffix]):
                    raise ScientificDataError('scientific_output_manifest_invalid')
                total += size
                if total > 32 * 1024 * 1024:
                    raise ScientificDataError('scientific_output_quota_exceeded')
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                with os.fdopen(fd, 'rb') as stream:
                    before = os.fstat(stream.fileno())
                    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size != size:
                        raise ScientificDataError('scientific_output_file_invalid')
                    identity = {key: context[key] for key in ('runId', 'revision', 'inputHash', 'ownerId', 'projectId')}
                    identity.update(fileId='a_' + hashlib.sha256(name.encode()).hexdigest()[:48], name=name, sha256=digest, sizeBytes=size)
                    receipt = self.outputs.ingest(identity, stream, size)
                    after = os.fstat(stream.fileno())
                    if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                        raise ScientificDataError('scientific_output_changed')
                result.append({'name': name, 'uri': f"biomni-rpc-artifact:{receipt['receiptId']}:{receipt['identityDigest']}",
                               'sha256': digest, 'sizeBytes': size, 'mediaType': artifact['mime'], '_vaultIdentity': identity})
            return result
        except InputVaultError as error:
            raise ScientificDataError(error.code) from None
        except (OSError, ValueError, TypeError, KeyError):
            raise ScientificDataError('scientific_output_publish_failed') from None
        finally:
            os.close(directory)

    def open_artifact(self, run_id: str, revision: int, descriptor: dict, receipt_id: str, identity_digest: str):
        identity = descriptor.get('_vaultIdentity')
        if (not isinstance(identity, dict) or identity.get('runId') != run_id or identity.get('revision') != revision
                or descriptor.get('uri') != f'biomni-rpc-artifact:{receipt_id}:{identity_digest}'):
            raise ScientificDataError('scientific_artifact_scope_mismatch')
        snapshot = {key: identity[key] for key in ('runId', 'revision', 'inputHash', 'ownerId', 'projectId')}
        snapshot['inputs'] = [identity]
        try:
            resolved = self.outputs.resolve(snapshot, [{'receiptId': receipt_id, 'identityDigest': identity_digest}])
            path, _ = next(iter(resolved.values()))
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            stream = os.fdopen(fd, 'rb')
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size != descriptor['sizeBytes']:
                stream.close()
                raise ScientificDataError('scientific_artifact_changed')
            before = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            hasher = hashlib.sha256()
            while True:
                block = stream.read(64 * 1024)
                if not block:
                    break
                hasher.update(block)
            after_info = os.fstat(stream.fileno())
            after = (after_info.st_dev, after_info.st_ino, after_info.st_size, after_info.st_mtime_ns, after_info.st_ctime_ns)
            if before != after or hasher.hexdigest() != descriptor.get('sha256'):
                stream.close()
                raise ScientificDataError('scientific_artifact_changed')
            stream.seek(0)
            return stream
        except InputVaultError as error:
            raise ScientificDataError(error.code) from None
        except (OSError, ValueError, TypeError, KeyError):
            raise ScientificDataError('scientific_artifact_unavailable') from None

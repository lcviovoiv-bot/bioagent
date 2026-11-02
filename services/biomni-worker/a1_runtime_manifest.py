"""Validate a trusted operator's offline artifact manifest and package bytes.

This verifies declared content only; it does not establish dependency closure,
image provenance, or production readiness. No network access is performed.
The directory and its parent path must be trusted. Verification does not prevent
changes afterward; pip must use a private frozen snapshot and --require-hashes.
"""
import hashlib
import json
import os
import re
import stat
import sys

MAX_MANIFEST_BYTES = 1024 * 1024
MAX_ARTIFACTS = 512
MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024
MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024
_HASH = re.compile(r"[0-9a-f]{64}\Z")
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,199}\Z")
_VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+\Z")
_ARCHES = frozenset(("x86_64", "aarch64"))


class ManifestError(ValueError):
    """Manifest or artifact validation failed."""


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ManifestError("duplicate JSON key")
        result[key] = value
    return result


def _keys(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise ManifestError("unexpected or missing fields")


def _digest(value):
    if not isinstance(value, str) or not _HASH.fullmatch(value):
        raise ManifestError("invalid sha256")


def parse_manifest(data):
    """Parse bounded UTF-8 JSON bytes; reject ambiguous or unknown fields."""
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_MANIFEST_BYTES:
        raise ManifestError("invalid manifest size")
    try:
        value = json.loads(data.decode("utf-8"), object_pairs_hook=_object,
                           parse_constant=lambda _: (_ for _ in ()).throw(ManifestError("invalid constant")))
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise ManifestError("invalid manifest JSON") from exc
    _keys(value, ("schema", "os", "architecture", "python", "image_sha256", "source_tree_sha256", "artifacts"))
    if type(value["schema"]) is not int or value["schema"] != 1 or value["os"] != "linux":
        raise ManifestError("unsupported schema or OS")
    if not isinstance(value["architecture"], str) or value["architecture"] not in _ARCHES:
        raise ManifestError("unsupported architecture")
    if not isinstance(value["python"], str) or not _VERSION.fullmatch(value["python"]):
        raise ManifestError("invalid Python version")
    _digest(value["image_sha256"])
    _digest(value["source_tree_sha256"])
    artifacts = value["artifacts"]
    if not isinstance(artifacts, list) or not 1 <= len(artifacts) <= MAX_ARTIFACTS:
        raise ManifestError("invalid artifact count")
    names = set()
    for item in artifacts:
        _keys(item, ("name", "sha256"))
        name = item["name"]
        if not isinstance(name, str) or not _NAME.fullmatch(name) or name in (".", "..") or name in names:
            raise ManifestError("invalid or duplicate artifact name")
        names.add(name)
        _digest(item["sha256"])
    return value


def verify_artifacts(manifest_bytes, artifact_directory, *, architecture, python_version,
                     image_sha256, source_tree_sha256):
    """Bind manifest to independently supplied expected identities and hash files.

    The directory and identity values must come from a trusted operator. Linux
    descriptor-relative, no-follow support is mandatory; no fallback is safe.
    Returns the parsed manifest after successful content verification.
    """
    manifest = parse_manifest(manifest_bytes)
    if (manifest["architecture"], manifest["python"], manifest["image_sha256"], manifest["source_tree_sha256"]) != (architecture, python_version, image_sha256, source_tree_sha256):
        raise ManifestError("runtime identity mismatch")
    if (sys.platform != "linux" or os.name != "posix" or not hasattr(os, "O_NOFOLLOW") or not hasattr(os, "O_DIRECTORY")
            or os.open not in os.supports_dir_fd or os.listdir not in os.supports_fd):
        raise ManifestError("required safe file operations unavailable")
    flags = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    directory_fd = None
    try:
        directory_fd = os.open(artifact_directory, flags | os.O_DIRECTORY)
        expected_names = {item["name"] for item in manifest["artifacts"]}
        if set(os.listdir(directory_fd)) != expected_names:
            raise ManifestError("artifact directory entries mismatch")
        total = 0
        for item in manifest["artifacts"]:
            fd = os.open(item["name"], flags | getattr(os, "O_NONBLOCK", 0), dir_fd=directory_fd)
            try:
                before = os.fstat(fd)
                if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > MAX_ARTIFACT_BYTES:
                    raise ManifestError("invalid artifact type, link count, or size")
                total += before.st_size
                if total > MAX_TOTAL_BYTES:
                    raise ManifestError("artifact total exceeds limit")
                digest = hashlib.sha256()
                count = 0
                while True:
                    chunk = os.read(fd, 1024 * 1024)
                    if not chunk:
                        break
                    count += len(chunk)
                    if count > before.st_size or count > MAX_ARTIFACT_BYTES:
                        raise ManifestError("artifact changed during read")
                    digest.update(chunk)
                after = os.fstat(fd)
                fields = ("st_dev", "st_ino", "st_mode", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
                if count != before.st_size or any(getattr(before, key) != getattr(after, key) for key in fields) or digest.hexdigest() != item["sha256"]:
                    raise ManifestError("artifact changed or digest mismatch")
            finally:
                os.close(fd)
        if set(os.listdir(directory_fd)) != expected_names:
            raise ManifestError("artifact directory entries changed")
    except OSError as exc:
        raise ManifestError("cannot safely read artifact") from exc
    finally:
        if directory_fd is not None:
            os.close(directory_fd)
    return manifest



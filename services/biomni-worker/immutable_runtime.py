"""Read-only verification of an operator-provisioned Linux execution snapshot.

This is a prerequisite checker, NOT a sandbox or an execution authorization.
The manifest must be provisioned by root from an independently reviewed build;
never generate it from a live checkout at worker startup.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys


class SnapshotError(ValueError):
    pass


def check_metadata(info: os.stat_result, *, immutable: bool) -> None:
    if info.st_uid != 0 or info.st_mode & (0o222 if immutable else 0o022):
        raise SnapshotError("snapshot_ownership_or_mode")
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise SnapshotError("snapshot_special_file")
    if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
        raise SnapshotError("snapshot_hardlink")


def checked_path(path: Path, *, immutable: bool = True) -> None:
    if not path.is_absolute() or ".." in path.parts:
        raise SnapshotError("snapshot_absolute_path_required")
    # lstat every ancestor: resolving first would hide a substituted symlink.
    for item in reversed((path, *path.parents)):
        check_metadata(item.lstat(), immutable=immutable if item == path else False)


def _relative_file(name: str) -> PurePosixPath:
    if not isinstance(name, str):
        raise SnapshotError("snapshot_invalid_relative_path")
    value = PurePosixPath(name)
    if (not name or value.is_absolute() or ".." in value.parts or
            "\\" in name or str(value) != name or name == "."):
        raise SnapshotError("snapshot_invalid_relative_path")
    return value


def verify_snapshot(manifest_path: Path) -> dict[str, str]:
    """Verify exact file inventory, bytes and immutable tree metadata.

    Root is trusted. This does not defend against a concurrent privileged
    administrator replacing files. A worker must not run as root or possess
    capabilities that permit changing ownership/mounts/DAC permissions.
    """
    if sys.platform != "linux":
        raise SnapshotError("snapshot_linux_required")
    checked_path(manifest_path)
    def unique_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise SnapshotError("snapshot_duplicate_key")
            result[key] = value
        return result

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"), object_pairs_hook=unique_pairs)
    if not isinstance(manifest, dict) or set(manifest) != {"version", "trees"} or type(manifest["version"]) is not int or manifest["version"] != 1:
        raise SnapshotError("snapshot_manifest_schema")
    trees = manifest["trees"]
    if not isinstance(trees, dict) or set(trees) != {"source", "runtime"}:
        raise SnapshotError("snapshot_manifest_trees")
    roots: dict[str, str] = {}
    for label, tree in trees.items():
        if not isinstance(tree, dict) or set(tree) != {"root", "files"}:
            raise SnapshotError("snapshot_tree_schema")
        if not isinstance(tree["root"], str):
            raise SnapshotError("snapshot_tree_root")
        root = Path(tree["root"])
        checked_path(root)
        if not root.is_dir() or root == Path(root.anchor):
            raise SnapshotError("snapshot_tree_root")
        expected = tree["files"]
        if not isinstance(expected, dict) or not expected:
            raise SnapshotError("snapshot_empty_tree")
        for name, digest in expected.items():
            _relative_file(name)
            if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise SnapshotError("snapshot_invalid_digest")
        found = set()
        def walk_error(error):
            raise SnapshotError("snapshot_walk_failed") from error

        for base, dirs, files in os.walk(root, followlinks=False, onerror=walk_error):
            for name in dirs + files:
                item = Path(base) / name
                check_metadata(item.lstat(), immutable=True)
                if item.is_dir():
                    continue
                relative = item.relative_to(root).as_posix()
                if relative not in expected:
                    raise SnapshotError("snapshot_unlisted_file")
                digest = hashlib.sha256()
                with item.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                if digest.hexdigest() != expected[relative]:
                    raise SnapshotError("snapshot_hash_mismatch")
                found.add(relative)
        if found != set(expected):
            raise SnapshotError("snapshot_missing_file")
        roots[label] = str(root)
    source, runtime = map(Path, (roots["source"], roots["runtime"]))
    if source == runtime or source in runtime.parents or runtime in source.parents:
        raise SnapshotError("snapshot_overlapping_trees")
    return roots


def verify_bounded_storage(path: Path, *, max_bytes: int, max_inodes: int) -> dict[str, int | str]:
    """Inspect one already-mounted tmpfs; never create or provision a mount.

    This validates capacity only. The caller must separately ensure this mount
    is dedicated to the run, enforce isolation, and verify cleanup. Root and
    the kernel mount table are trusted throughout the check and execution.
    """
    if sys.platform != "linux" or not hasattr(os, "statvfs"):
        raise SnapshotError("storage_linux_required")
    if (type(max_bytes) is not int or max_bytes <= 0 or
            type(max_inodes) is not int or max_inodes <= 0):
        raise SnapshotError("storage_limit_invalid")
    path = Path(path)
    checked_path(path.parent, immutable=False)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or path == Path(path.anchor):
        raise SnapshotError("storage_mount_invalid")
    # Match the exact mountpoint and require the tmpfs filesystem root, not a
    # bind-mounted subdirectory. Decode only the kernel's mountinfo escapes.
    escapes = {"040": " ", "011": "\t", "012": "\n", "134": "\\"}
    def decode(value):
        return re.sub(r"\\(040|011|012|134)", lambda m: escapes[m.group(1)], value)
    matches = []
    for line in Path("/proc/self/mountinfo").read_text(encoding="utf-8").splitlines():
        fields = line.split()
        if "-" not in fields:
            raise SnapshotError("storage_mountinfo_invalid")
        sep = fields.index("-")
        if sep < 6 or len(fields) < sep + 4:
            raise SnapshotError("storage_mountinfo_invalid")
        if decode(fields[4]) == str(path):
            matches.append((decode(fields[3]), fields[5].split(","), fields[sep + 1]))
    if len(matches) != 1 or matches[0][0] != "/" or matches[0][2] != "tmpfs" or "rw" not in matches[0][1]:
        raise SnapshotError("storage_mount_invalid")
    space = os.statvfs(path)
    capacity = space.f_frsize * space.f_blocks
    inodes = space.f_files
    if capacity <= 0 or inodes <= 0 or capacity > max_bytes or inodes > max_inodes:
        raise SnapshotError("storage_limit_exceeded")
    return {"path": str(path), "capacityBytes": capacity, "capacityInodes": inodes}

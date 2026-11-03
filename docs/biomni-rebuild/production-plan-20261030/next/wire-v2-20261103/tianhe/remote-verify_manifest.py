#!/usr/bin/env python3
import hashlib, json, pathlib, sys
manifest_path, root_path = map(pathlib.Path, sys.argv[1:3])
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
expected = {entry["path"]: entry["sha256"] for entry in manifest["files"]}
root = root_path.resolve()
actual = {}
for path in root.rglob("*"):
    if path.is_file() and path.name not in {"manifest.json", "local-tests.log", "local-tests-v2.log"}:
        rel = path.relative_to(root).as_posix()
        actual[rel] = hashlib.sha256(path.read_bytes()).hexdigest()
missing = sorted(set(expected) - set(actual))
extra = sorted(set(actual) - set(expected))
mismatches = sorted(name for name in set(expected) & set(actual) if expected[name] != actual[name])
print(f"MANIFEST_FILES={len(expected)}")
print(f"ACTUAL_SOURCE_FILES={len(actual)}")
print(f"MISSING={len(missing)}")
print(f"EXTRA={len(extra)}")
print(f"HASH_MISMATCHES={len(mismatches)}")
if missing: print("FIRST_MISSING=" + missing[0])
if extra: print("FIRST_EXTRA=" + extra[0])
if mismatches: print("FIRST_MISMATCH=" + mismatches[0])
sys.exit(1 if missing or extra or mismatches else 0)
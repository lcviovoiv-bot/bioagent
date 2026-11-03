#!/usr/bin/env python3
"""Verify the full composed tracked manifest and exact PR overlay files."""
import hashlib, json, pathlib
root=pathlib.Path(__file__).resolve().parent
source=root/"source"
manifest=json.loads((root/"manifest.json").read_text(encoding="utf-8"))
base=pathlib.Path("/vol8/home/hnyy_lc/llm-phase2-20261030-a6eec6e3-run2")
prior=json.loads((base/"manifest.json").read_text(encoding="utf-8"))
assert manifest["main_tree_sha"] == manifest["anchor_tree_sha"] == "70d24020159c46c7aa1e1145310d451434240c6d"
assert prior["candidate_commit"] == manifest["anchor_commit"]
assert prior["base_commit"] == manifest["bootstrap_base_commit"]
assert prior["source_archive"]["sha256"] == manifest["bootstrap_source_archive_sha256"]
assert prior["overlay_archive"]["sha256"] == manifest["bootstrap_overlay_sha256"]
assert sorted(prior["overlay_paths"]) == sorted(manifest["bootstrap_overlay_paths"])
main=json.loads((root/"main-tracked-tree.json").read_text(encoding="utf-8"))
candidate=json.loads((root/"candidate-tracked-tree.json").read_text(encoding="utf-8"))
assert main["commit"] == manifest["main_commit"] and main["tree_sha"] == manifest["main_tree_sha"]
assert candidate["main_commit"] == manifest["main_commit"] and candidate["main_tree_sha"] == manifest["main_tree_sha"]
expected={entry["path"]:entry["sha"] for entry in main["entries"]}
assert len(expected) == manifest["full_main_tree_manifest"]["blob_count"] == 10473
for item in manifest["overlay_files"]:
    path=item["path"]
    data=(source/path).read_bytes()
    sha256=hashlib.sha256(data).hexdigest()
    git_blob=hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
    assert len(data)==item["bytes"] and sha256==item["sha256"], f"SHA256 mismatch: {path}"
    assert git_blob==item["blob"], f"Git blob mismatch: {path}"
    expected[path]=item["blob"]
actual={entry["path"]:entry["sha"] for entry in candidate["entries"]}
assert actual==expected, "candidate tracked manifest differs from main plus exactly the 3 overlay blobs"
added=sorted(set(actual)-set(entry["path"] for entry in main["entries"]))
assert added==["tests/dialogue-compaction-persistence.test.ts","tests/sms-consume-concurrency.test.ts"]
assert len(actual)==manifest["candidate_tracked_tree_manifest"]["blob_count"]==10475
(root/"results"/"composition.json").write_text(json.dumps({"tested_state":manifest["tested_state"],"main_commit":manifest["main_commit"],"main_tree_sha":manifest["main_tree_sha"],"main_blob_count":len(expected)-3,"candidate_blob_count":len(actual),"overlay_files":manifest["overlay_files"],"candidate_manifest_sha256":manifest["candidate_tracked_tree_manifest"]["sha256"]},indent=2)+"\n")
print("composition verified: 10,473 main blobs plus exactly 3 PR file blobs (2 added)",flush=True)
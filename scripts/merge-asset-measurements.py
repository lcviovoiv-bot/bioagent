#!/usr/bin/env python3
"""把出网主机上的实测结果并回 `data/biomni-assets/asset-manifest.json`。

为什么需要单独的合并步骤
------------------------
`data/biomni-assets/asset-manifest.json` 只有**一个** `local_path`，而资产可能分布在多台主机
（本机 D: / GCP `/opt/biomni-assets` / 天河 `/vol8`）。合并时不能让"哪台机器测的"这件事
被覆盖掉，所以规则写死在这里：

- 每条条目新增 `measured_on` + `measured_at` 两个溯源字段（不是验收判据，只用于对账）；
- `local_path` 指向**这次合并的那台主机**上的真实路径（因为那一份是本轮实测过的）；
- `artifacts[]` 按 `path` 合并：同 path 以新实测为准，旧 path 保留（不删证据）；
- `status` 仍由 `replication_scope` 与 `missing_required` 决定，不由"测了几个文件"决定 ——
  这样 nnU-Net 拿到 3 个任务包也不会被误判成"已完整"。

用法
----
    python scripts/merge-asset-measurements.py \
        --id nnunet --measurements /tmp/zenodo-measurements.json \
        --host "gcp-build (ubuntu@35.201.147.195)" --root /opt/biomni-assets \
        --url-prefix "https://zenodo.org/records/4003545/files/"

退出码：0 合并完成；1 无可合并项；2 输入错误。
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "data" / "biomni-assets" / "asset-manifest.json"


def rel_under(host_path: str, root: str) -> str:
    """把主机绝对路径转成"资产根下的相对路径"（manifest 的 artifacts.path 口径）。"""
    root = root.rstrip("/")
    if host_path.startswith(root + "/"):
        return host_path[len(root) + 1:]
    return host_path.lstrip("/")


def main(argv: list[str]) -> int:
    """命令行入口。"""
    parser = argparse.ArgumentParser(description="把实测结果并回 asset-manifest.json")
    parser.add_argument("--id", required=True, help="资产 id（如 nnunet / diffdock）")
    parser.add_argument("--measurements", required=True, help="gcp-fetch-extra-assets.py 产出的 JSON")
    parser.add_argument("--host", required=True, help="实测主机的人读标识")
    parser.add_argument("--root", required=True, help="该主机上的资产根（如 /opt/biomni-assets）")
    parser.add_argument("--url-prefix", default="", help="给新 artifact 补 url 的前缀（可选）")
    parser.add_argument("--manifest", default=str(MANIFEST_PATH))
    args = parser.parse_args(argv)

    manifest_path = Path(args.manifest)
    if not manifest_path.exists():
        sys.stderr.write(f"manifest not found: {manifest_path}\n")
        return 2
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    try:
        meas = json.loads(Path(args.measurements).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        sys.stderr.write(f"cannot read measurements: {exc}\n")
        return 2

    entry = next((e for e in manifest["entries"] if e["id"] == args.id), None)
    if entry is None:
        sys.stderr.write(f"unknown asset id: {args.id}\n")
        return 2

    files = [f for f in meas.get("files") or [] if f.get("sha256") and f.get("sizeBytes")]
    if not files:
        sys.stderr.write("measurements 里没有带 sha256 的文件，拒绝合并（存在性不是证据）\n")
        return 1

    by_path = {a["path"]: a for a in entry["artifacts"]}
    added = 0
    for item in files:
        rel = rel_under(item["path"], args.root)
        url = item.get("url") or (args.url_prefix + Path(rel).name if args.url_prefix else "")
        record = {
            "url": url,
            "path": rel,
            "size": item["sizeBytes"],
            "sha256": item["sha256"],
            "status": "verified",
            "note": f"measured on {args.host} at {(item.get('measuredAt') or '')[:19]}",
        }
        if rel in by_path:
            by_path[rel].update(record)
        else:
            entry["artifacts"].append(record)
            added += 1

    # 主 artifact = 本次实测里体积最大的那个（weights 场景它一定是权重本体）
    primary = max(files, key=lambda f: f["sizeBytes"])
    primary_rel = rel_under(primary["path"], args.root)
    entry["local_path"] = f"{args.root.rstrip('/')}/{primary_rel}"
    entry["sha256"] = primary["sha256"]
    entry["expected_size_bytes"] = sum(a.get("size") or 0 for a in entry["artifacts"])
    entry["verify_basis"] = "measured_on_host"
    entry["measured_on"] = args.host
    entry["measured_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    entry["artifact_count_measured"] = len([a for a in entry["artifacts"] if a.get("status") == "verified"])

    # status 只看"复制范围是否被满足"，不看"这次测到了几个文件"
    missing = entry.get("missing_required") or []
    if entry.get("replication_scope") == "full" and not missing:
        entry["status"] = "verified"
        entry["failure_reason"] = None
    else:
        entry["status"] = "blocked"
        entry["failure_reason"] = (" | ".join(missing)[:900] if missing
                                   else "复制范围被声明为 partial_metadata，未覆盖完整运行前提")

    tmp = manifest_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                   encoding="utf-8", newline="\n")
    tmp.replace(manifest_path)
    print(f"merged {len(files)} measurement(s) into {args.id} "
          f"(+{added} new artifact, status={entry['status']}, "
          f"primary={primary_rel} {primary['sizeBytes']} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

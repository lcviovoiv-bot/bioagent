"""把包内文件正文落到 public/skill-files/<slug>.json，供详情页按需拉取。

设计取舍：不把 21 MB 正文塞进 JS bundle。每个技能一份 JSON，用户点文件时才 fetch，
命中后缓存在内存。按技能切分（100 份）而不是按文件切分（1524 份），避免仓库里
出现上千个碎文件，同时单次请求体积仍可控。

输出格式：
  {
    "_meta": {"skill": "<slug>", "bytes": 123456, "files": 12, "skipped": ["uv.lock"]},
    "files": {"references/x.md": {"chars": 1024, "text": "..."}}
  }
"""

from __future__ import annotations

import argparse
import glob
import json
import os

SRC = "D:/Bioserver/_deepdive/capture-20261112/files"
OUT = "public/skill-files"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    if not os.path.isdir(SRC):
        raise SystemExit(f"采集目录不存在: {SRC}")

    out_dir = OUT
    if not args.dry_run:
        os.makedirs(out_dir, exist_ok=True)

    written, total_files, total_bytes, skipped_all = 0, 0, 0, 0
    for path in sorted(glob.glob(os.path.join(SRC, "*.json"))):
        slug = os.path.basename(path)[:-5]
        data = json.load(open(path, encoding="utf-8"))
        files = {}
        for item in data.get("files") or []:
            rel = item.get("path")
            text = item.get("text")
            if not rel or text is None:
                continue
            files[rel] = {"chars": len(text), "text": text}
        if not files:
            continue
        skipped = data.get("skipped") or []
        payload = {
            "_meta": {
                "skill": slug,
                "bytes": sum(len(v["text"].encode("utf-8")) for v in files.values()),
                "files": len(files),
                "skipped": skipped,
            },
            "files": files,
        }
        blob = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        written += 1
        total_files += len(files)
        total_bytes += len(blob.encode("utf-8"))
        skipped_all += len(skipped)
        if not args.dry_run:
            with open(os.path.join(out_dir, slug + ".json"), "w", encoding="utf-8") as f:
                f.write(blob)

    print(f"{'[dry-run] ' if args.dry_run else ''}技能 {written} 份 / 文件 {total_files} 个 / "
          f"{total_bytes / 1024 / 1024:.1f} MB / 跳过二进制 {skipped_all} 个")
    if not args.dry_run:
        print("输出目录:", os.path.abspath(out_dir))


if __name__ == "__main__":
    main()

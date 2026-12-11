"""抓取 biomni.phylo.bio 入口 HTML 与其引用的全部 /_next/static 资源，登记 size/sha256/Last-Modified。

用法: python evidence/scripts/fetch_site_assets.py
输出: evidence/site-2026-12-10/raw/*  +  assets.json
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time

OUT = os.path.join("evidence", "site-2026-12-10")
RAW = os.path.join(OUT, "raw")
BASE = "https://biomni.phylo.bio"
ROUTES = ["/", "/new", "/login", "/signup"]


def fetch(url: str, dest: str, tries: int = 4) -> tuple[int, dict]:
    """curl 抓取（代理不稳，带重试）。返回 (http_code, headers)。"""
    hdr = dest + ".hdr"
    for i in range(tries):
        cmd = ["curl", "-sSL", "-m", "60", "-D", hdr, "-o", dest, "-w", "%{http_code}", url]
        r = subprocess.run(cmd, capture_output=True, text=True)
        code = (r.stdout or "000").strip()
        if code not in ("000", ""):
            return int(code), parse_hdr(hdr)
        time.sleep(2 * (i + 1))
    return 0, {}


def parse_hdr(path: str) -> dict:
    d = {}
    if not os.path.exists(path):
        return d
    for line in open(path, encoding="utf-8", errors="replace"):
        if ":" in line:
            k, v = line.split(":", 1)
            d[k.strip().lower()] = v.strip()
    return d


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    os.makedirs(RAW, exist_ok=True)
    report = {"base": BASE, "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "routes": {}}

    for route in ROUTES:
        name = "route_" + (route.strip("/").replace("/", "_") or "home")
        dest = os.path.join(RAW, name + ".html")
        code, hdr = fetch(BASE + route, dest)
        size = os.path.getsize(dest) if os.path.exists(dest) else 0
        report["routes"][route] = {"http": code, "bytes": size, "last_modified": hdr.get("last-modified", "")}
        print(f"[route] {route:8} http={code} bytes={size}")

    home = os.path.join(RAW, "route_home.html")
    html = open(home, encoding="utf-8", errors="replace").read() if os.path.exists(home) else ""
    refs = sorted(set(re.findall(r'/_next/static/[A-Za-z0-9_./\-]+?\.(?:js|css)', html)))
    print(f"[refs] {len(refs)} assets referenced by home")

    assets = []
    for i, ref in enumerate(refs, 1):
        dest = os.path.join(RAW, ref.lstrip("/").replace("/", "__"))
        code, hdr = fetch(BASE + ref, dest)
        entry = {
            "url": ref,
            "http": code,
            "bytes": os.path.getsize(dest) if os.path.exists(dest) else 0,
            "sha256": sha256(dest) if os.path.exists(dest) else "",
            "last_modified": hdr.get("last-modified", ""),
            "cache": hdr.get("cache-control", ""),
            "cf": hdr.get("x-cache", "") or hdr.get("cf-cache-status", ""),
        }
        assets.append(entry)
        print(f"[{i:02d}/{len(refs)}] {code} {entry['bytes']:>8} {entry['sha256'][:12]} {ref}")

    report["assets"] = assets
    with open(os.path.join(OUT, "assets.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print("saved", os.path.join(OUT, "assets.json"))


if __name__ == "__main__":
    sys.exit(main())

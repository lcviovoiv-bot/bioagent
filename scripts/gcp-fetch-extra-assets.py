#!/usr/bin/env python3
"""在**出网主机**（GCP `gcp-build` / 本机）上取那些本机拿不到的资产，并记录实测结果。

为什么单独一个脚本（而不是塞进 `fetch-biomni-assets.py`）
----------------------------------------------------------
`fetch-biomni-assets.py` 只做"HTTP 直链下载"，而这两条 blocker 的取法不是直链：

- `nnunet`：Zenodo **裸 curl 403**，必须带浏览器 UA 才能过（`-A 'Mozilla/5.0'`）；
- `diffdock`：权重只随 docker 镜像 `rbgcsail/diffdock` 分发，要 `docker pull` + 从镜像里
  `docker cp` 出 `workdir/`，不是 URL。

把这两条特例塞进通用下载器会让"URL + sha256"这个模型变形，所以独立成脚本，
输出一份**测量清单**（JSON），由编排步骤并回 manifest。不猜：sha256 一律本机实算。

用法
----
    python scripts/gcp-fetch-extra-assets.py --list-zenodo 4003545
    python scripts/gcp-fetch-extra-assets.py --zenodo 4003545 --file Task001_BrainTumour.zip --dest /opt/biomni-assets
    python scripts/gcp-fetch-extra-assets.py --docker-image rbgcsail/diffdock:latest --dest /opt/biomni-assets
    python scripts/gcp-fetch-extra-assets.py --docker-image ... --dest ... --json-report /tmp/m.json

退出码：0 全部 успех；1 有失败；2 参数/环境错误。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BROWSER_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
CHUNK = 1 << 20
TIMEOUT = 120
MAX_RETRIES = 3


def log(msg: str) -> None:
    """进度写到 stderr，stdout 留给机器可读输出。"""
    sys.stderr.write(f"[{time.strftime('%H:%M:%S')}] {msg}\n")
    sys.stderr.flush()


def human(n: int | None) -> str:
    """字节数转人读。"""
    if n is None:
        return "unknown"
    val = float(n)
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if val < 1024.0 or unit == "TiB":
            return f"{val:.1f} {unit}" if unit != "B" else f"{int(val)} B"
        val /= 1024.0
    return f"{n} B"


def sha256_file(path: Path) -> str:
    """流式算 sha256。"""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def http_get_json(url: str) -> dict:
    """带浏览器 UA 取 JSON（Zenodo 裸 curl 403，UA 是必要条件而不是可选优化）。"""
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA,
                                               "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_download(url: str, dest: Path, expected_size: int | None) -> tuple[bool, str]:
    """带 UA 的断点续传下载；下完即校验 size。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(1, MAX_RETRIES + 1):
        have = part.stat().st_size if part.exists() else 0
        if dest.exists() and expected_size and dest.stat().st_size == expected_size:
            return True, f"already present ({human(dest.stat().st_size)})"
        headers = {"User-Agent": BROWSER_UA, "Accept": "*/*"}
        if have:
            headers["Range"] = f"bytes={have}-"
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                mode = "ab" if have and resp.status == 206 else "wb"
                if have and resp.status != 206:
                    have = 0
                written = have
                with part.open(mode) as fh:
                    while True:
                        block = resp.read(CHUNK)
                        if not block:
                            break
                        fh.write(block)
                        written += len(block)
            size = part.stat().st_size
            if expected_size and size != expected_size:
                return False, f"size mismatch: got {size}, expected {expected_size}"
            part.replace(dest)
            return True, f"downloaded {human(dest.stat().st_size)}"
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                return False, f"HTTP {exc.code}（UA/凭证门；Zenodo 用 API 直链而不是 /record 重定向）"
            log(f"    attempt {attempt}/{MAX_RETRIES}: HTTP {exc.code}")
        except Exception as exc:  # noqa: BLE001 - 网络层异常种类多，统一重试
            log(f"    attempt {attempt}/{MAX_RETRIES}: {type(exc).__name__}: {str(exc)[:100]}")
        if attempt < MAX_RETRIES:
            time.sleep(2 ** attempt)
    return False, f"gave up after {MAX_RETRIES} attempts"


def list_zenodo(record: str) -> int:
    """打印 record 的文件清单（含大小与 checksum），供人工挑要哪几个。"""
    data = http_get_json(f"https://zenodo.org/api/records/{record}")
    files = data.get("files") or []
    title = (data.get("metadata") or {}).get("title")
    print(f"record {record}: {title}")
    total = 0
    for item in files:
        size = item.get("size") or 0
        total += size
        checksum = (item.get("checksum") or "")
        print(f"  {item.get('key'):50s} {human(size):>12s}  {checksum}")
    print(f"  files={len(files)} total={human(total)}")
    return 0


def fetch_zenodo(record: str, names: list[str], dest_root: Path, out: dict) -> int:
    """下载指定文件并实算 sha256；与 API 的 md5 checksum 也做一次交叉校验。"""
    data = http_get_json(f"https://zenodo.org/api/records/{record}")
    by_key = {f["key"]: f for f in data.get("files") or []}
    failures = 0
    for name in names:
        meta = by_key.get(name)
        if not meta:
            log(f"!! {name} 不在 record {record} 的文件清单里")
            failures += 1
            continue
        url = ((meta.get("links") or {}).get("self")
               or f"https://zenodo.org/records/{record}/files/{name}")
        target = dest_root / "nnunet" / name
        ok, note = http_download(url, target, meta.get("size"))
        if not ok:
            log(f"ERR {name}: {note}")
            failures += 1
            out.setdefault("failures", []).append({"file": name, "note": note})
            continue
        digest = sha256_file(target)
        md5 = ""
        m = re.match(r"md5:([0-9a-f]{32})", meta.get("checksum") or "")
        if m:
            calc_md5 = hashlib.md5()
            with target.open("rb") as fh:
                for block in iter(lambda: fh.read(CHUNK), b""):
                    calc_md5.update(block)
            md5 = calc_md5.hexdigest()
            if md5 != m.group(1):
                log(f"ERR {name}: md5 {md5} != upstream {m.group(1)}")
                failures += 1
                continue
        log(f"OK  {name}: {human(target.stat().st_size)} sha256={digest[:16]}")
        out["files"].append({
            "zenodoRecord": record,
            "name": name,
            "path": str(target),
            "sizeBytes": target.stat().st_size,
            "sha256": digest,
            "upstreamChecksum": meta.get("checksum"),
            "upstreamMd5Matched": bool(md5),
            "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        })
    return failures


def docker_bin() -> str:
    """找 docker 可执行文件；不在就抛（调用方转成退出码 2）。"""
    path = shutil.which("docker")
    if not path:
        raise RuntimeError("docker 不在 PATH 上")
    return path


def fetch_docker_image(image: str, dest_root: Path, globs: list[str], out: dict) -> int:
    """docker pull → 从镜像文件系统里复制 workdir → 实算每个文件的 sha256。

    为什么用 `docker cp` 而不是 `skopeo copy`：权重在镜像的**文件系统层**里，
    `docker cp` 是唯一不必解 OCI tar 就能拿到**原始字节**的路子；解 tar 会引入
    "层内路径 + whiteout" 的解释权，反而更容易拿错。
    """
    docker = docker_bin()
    log(f"docker pull {image}（nice/ionice，避免抢 gcp-build runner 的 IO）")
    pull = subprocess.run(["nice", "-n", "19", "ionice", "-c3", docker, "pull", image],
                          capture_output=True, text=True)
    if pull.returncode != 0:
        log(f"ERR docker pull 失败: {pull.stderr.strip()[:300]}")
        out.setdefault("failures", []).append({"step": "docker pull", "note": pull.stderr.strip()[:300]})
        return 1
    cid = subprocess.run([docker, "create", image, "true"], capture_output=True, text=True).stdout.strip()
    if not cid:
        log("ERR docker create 没有返回容器 id")
        out.setdefault("failures", []).append({"step": "docker create"})
        return 1
    failures = 0
    try:
        listing = subprocess.run([docker, "export", cid], capture_output=True)
        if listing.returncode != 0:
            log("ERR docker export 失败")
            out.setdefault("failures", []).append({"step": "docker export"})
            return 1
        # 用 `docker cp` 按 glob 复制；先探测命中情况再决定算不算成功。
        for pattern in globs:
            work = dest_root / "diffdock" / "workdir"
            work.mkdir(parents=True, exist_ok=True)
            cp = subprocess.run(["nice", "-n", "19", docker, "cp",
                                 f"{cid}:{pattern}", str(work)],
                                capture_output=True, text=True)
            if cp.returncode != 0:
                log(f"    docker cp {pattern} 未命中：{cp.stderr.strip()[:160]}")
                continue
            log(f"    docker cp {pattern} -> {work}")
    finally:
        subprocess.run(["docker", "rm", "-f", cid], capture_output=True)
        subprocess.run([docker, "rmi", image], capture_output=True)

    target_dir = dest_root / "diffdock" / "workdir"
    files = sorted(p for p in target_dir.rglob("*") if p.is_file()) if target_dir.exists() else []
    if not files:
        log("ERR 没有从镜像里复制出任何文件")
        out.setdefault("failures", []).append({"step": "docker cp", "note": "no files matched"})
        return failures + 1
    for path in files:
        digest = sha256_file(path)
        log(f"OK  {path.relative_to(dest_root)}: {human(path.stat().st_size)} sha256={digest[:16]}")
        out["files"].append({
            "dockerImage": image,
            "path": str(path),
            "relPath": str(path.relative_to(dest_root / "diffdock")),
            "sizeBytes": path.stat().st_size,
            "sha256": digest,
            "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        })
    return failures


def main(argv: list[str]) -> int:
    """命令行入口。"""
    parser = argparse.ArgumentParser(description="取 Zenodo / docker 镜像分发的资产（带实测 sha256）")
    parser.add_argument("--list-zenodo", metavar="RECORD", help="只打印该 record 的文件清单")
    parser.add_argument("--zenodo", metavar="RECORD", help="下载该 record 的指定文件")
    parser.add_argument("--file", action="append", default=[], help="Zenodo 文件名（可重复）")
    parser.add_argument("--docker-image", help="要拉取并从中提权重的镜像（name:tag）")
    parser.add_argument("--docker-path", action="append", default=[], help="镜像内要复制的路径/glob")
    parser.add_argument("--dest", default="/opt/biomni-assets", help="资产根（默认 /opt/biomni-assets）")
    parser.add_argument("--json-report", help="把测量清单写到这个路径")
    args = parser.parse_args(argv)

    if args.list_zenodo:
        try:
            return list_zenodo(args.list_zenodo)
        except Exception as exc:  # noqa: BLE001 - 探测失败要打印原因而不是抛栈
            sys.stderr.write(f"list failed: {type(exc).__name__}: {exc}\n")
            return 2

    out: dict = {"generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                 "dest": args.dest, "host": os.uname().nodename if hasattr(os, "uname") else "unknown",
                 "files": [], "failures": []}
    dest_root = Path(args.dest)
    failures = 0

    if args.zenodo:
        failures += fetch_zenodo(args.zenodo, args.file or [], dest_root, out)
    if args.docker_image:
        try:
            failures += fetch_docker_image(
                args.docker_image, dest_root,
                args.docker_path or ["/app/workdir", "/workspace/DiffDock/workdir", "/DiffDock/workdir"],
                out)
        except RuntimeError as exc:
            sys.stderr.write(f"{exc}\n")
            return 2

    if args.json_report:
        rp = Path(args.json_report)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n",
                      encoding="utf-8", newline="\n")
        log(f"measurements -> {rp}")
    print(json.dumps({"files": len(out["files"]), "failures": failures}, ensure_ascii=False))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

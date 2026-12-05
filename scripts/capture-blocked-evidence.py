#!/usr/bin/env python3
"""为 blocked 资产采集「为什么不可达」的原始证据。

对每条被阻塞的资产发一次真实请求，把 HTTP 状态码、响应头、响应体前若干字节、
以及 DNS 解析结果原样写到 docs/biomni-assets/evidence/ 下。

证据文件是本台账"具体证据"一栏的唯一来源——不手写、不推测。

用法：
    python scripts/capture-blocked-evidence.py
"""

from __future__ import annotations

import json
import os
import socket
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
EVIDENCE_DIR = REPO_ROOT / "docs" / "biomni-assets" / "evidence"

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# (证据文件名, 人类可读的探测说明, 待探测的 URL 列表, 需要解析的域名列表)
PROBES: list[tuple[str, str, list[str], list[str]]] = [
    (
        "cellranger-403.txt",
        "Cell Ranger 需要 10x 账号 + 点击接受 EULA；无凭证时 CDN 一律 403",
        [
            "https://cf.10xgenomics.com/releases/cell-exp/cellranger-8.0.0.tar.gz",
            "https://cf.10xgenomics.com/releases/cell-exp/cellranger-7.2.0.tar.gz",
            "https://www.10xgenomics.com/support/software/cell-ranger/downloads",
        ],
        ["cf.10xgenomics.com"],
    ),
    (
        "synapse-403.txt",
        "Synapse 需要 SYNAPSE_AUTH_TOKEN；匿名访问 REST 端点返回 403",
        [
            "https://www.synapse.org/",
            "https://repo-prod.prod.sagebase.org/repo/v1/entity/syn4939648",
        ],
        ["www.synapse.org"],
    ),
    (
        "zenodo-nnunet-blocked.txt",
        "nnU-Net 预训练权重托管在 Zenodo；本机 zenodo.org 域名解析失败，直连 CERN IP 亦不可达",
        [
            "https://zenodo.org/record/4003545/files/Task001_BrainTumour.zip?download=1",
            "https://zenodo.org/api/records/4003545",
        ],
        ["zenodo.org"],
    ),
    (
        "huggingface-dns-poisoned.txt",
        "huggingface.co 在本机被 DNS 投毒（解析到 facebook IPv6 段），因此 HF 资产全部改走 hf-mirror.com",
        [
            "https://huggingface.co/arcinstitute/SE-600M/resolve/main/config.yaml",
            "https://hf-mirror.com/arcinstitute/SE-600M/resolve/main/config.yaml",
        ],
        ["huggingface.co", "hf-mirror.com"],
    ),
    (
        "dockerhub-diffdock-blocked.txt",
        "DiffDock 权重只随 docker 镜像 rbgcsail/diffdock 分发；Docker Hub 在本机不可达",
        [
            "https://auth.docker.io/token?service=registry.docker.io&scope=repository:rbgcsail/diffdock:pull",
            "https://registry-1.docker.io/v2/",
            "https://github.com/gcorso/DiffDock/releases/download/v1.1/workdir.zip",
        ],
        ["auth.docker.io", "registry-1.docker.io"],
    ),
]


def resolve(host: str) -> list[str]:
    """解析域名，返回所有 A/AAAA 记录；失败返回空表。"""
    try:
        infos = socket.getaddrinfo(host, None)
        return sorted({info[4][0] for info in infos})
    except Exception as exc:
        return [f"<resolution failed: {type(exc).__name__}: {exc}>"]


def probe(url: str) -> dict:
    """发一次真实请求，记录状态码/头/体前 400 字节。"""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))
    req = urllib.request.Request(url, headers={
        "User-Agent": BROWSER_UA,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
    })
    started = time.time()
    try:
        with opener.open(req, timeout=30) as resp:
            body = resp.read(400)
            return {
                "url": url,
                "status": resp.status,
                "elapsed_s": round(time.time() - started, 2),
                "server": resp.headers.get("Server"),
                "content_type": resp.headers.get("Content-Type"),
                "content_length": resp.headers.get("Content-Length"),
                "body_head": body.decode("utf-8", "replace"),
            }
    except urllib.error.HTTPError as exc:
        try:
            body = exc.read(400)
        except Exception:
            body = b""
        return {
            "url": url,
            "status": exc.code,
            "elapsed_s": round(time.time() - started, 2),
            "server": exc.headers.get("Server") if exc.headers else None,
            "content_type": exc.headers.get("Content-Type") if exc.headers else None,
            "content_length": exc.headers.get("Content-Length") if exc.headers else None,
            "body_head": body.decode("utf-8", "replace"),
            "http_error": str(exc.reason)[:120],
        }
    except Exception as exc:
        return {
            "url": url,
            "status": 0,
            "elapsed_s": round(time.time() - started, 2),
            "error": f"{type(exc).__name__}: {str(exc)[:160]}",
        }


def main() -> int:
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    for filename, caption, urls, hosts in PROBES:
        lines = [
            f"# 证据：{caption}",
            "",
            f"采集时间: {time.strftime('%Y-%m-%d %H:%M:%S')}",
            f"User-Agent: {BROWSER_UA}",
            "",
            "## DNS 解析",
            "",
        ]
        for host in hosts:
            lines.append(f"- `{host}` -> {resolve(host)}")
        lines.append("")
        lines.append("## HTTP 探测")
        lines.append("")
        records = []
        for url in urls:
            rec = probe(url)
            records.append(rec)
            lines.append(f"### `{url}`")
            lines.append("")
            lines.append(f"- 状态码: **{rec['status']}**")
            lines.append(f"- 耗时: {rec['elapsed_s']}s")
            if rec.get("server"):
                lines.append(f"- Server: {rec['server']}")
            if rec.get("content_type"):
                lines.append(f"- Content-Type: {rec['content_type']}")
            if rec.get("error"):
                lines.append(f"- 传输层错误: `{rec['error']}`")
            if rec.get("http_error"):
                lines.append(f"- HTTP 错误原因: `{rec['http_error']}`")
            body = (rec.get("body_head") or "").strip()
            if body:
                snippet = body[:240].replace("\n", " ")
                lines.append(f"- 响应体前 240 字符: `{snippet}`")
            lines.append("")
        out = EVIDENCE_DIR / filename
        out.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"wrote {out}")

    index = EVIDENCE_DIR / "index.json"
    index.write_text(json.dumps(
        [{"file": f, "note": c, "urls": u} for f, c, u, _ in PROBES],
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {index}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

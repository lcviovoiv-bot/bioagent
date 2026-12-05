#!/usr/bin/env python3
"""Measure a built biomni-oracle image and write the evidence JSON that `oracle.lock.json` is made from.

Why a separate script instead of inline shell: every value here comes from a `docker`
call whose output has to be *parsed*, and `docker history`'s `CreatedBy` field contains
`&&`, quotes and backslashes. Doing that inside a bash heredoc produced JSON that looked
valid but wasn't. Subprocess + `json.loads` fails loudly instead.

The three numbers that are easy to get wrong, and what this script does about them:

* ``sizeBytesInspect``   —— ``docker image inspect .Size``. DESIGN 口径, but under Docker 29 +
  containerd snapshotter it under-reports by ~4x.
* ``sizeBytesOnDisk``    —— ``docker system df -v`` 的 Size 列（含共享层）。**判体积只看这个。**
* ``pipFreezeSha256``    —— 从**镜像内**的 ``/opt/oracle/pip-freeze.txt`` 读出后 sha256，
  不是在本机 `pip freeze` 一遍（那测的是宿主，不是镜像）。**口径 = 排序后**的行用 `\\n`
  连接再加结尾 `\\n`：`pip freeze` 的输出顺序跟着 dist-info 目录遍历走，不排序就会让
  同一批包在两个宿主上算出两个哈希（实测 final 的那 117 行就是不排序的，
  sorted=`ae245342…` / fileOrder=`8dac0a7…`）。两个都记，判身份只认 sorted。

Usage:
    python3 deploy/biomni-oracle/measure-image.py --tag biomni-oracle:x --out build-evidence.json

Exit codes: 0 evidence written; 4 no pip freeze in the image (the build did not finish cleanly).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

SCHEMA = "biomni-oracle-build-evidence/v1"
_UNIT_SCALE = {"B": 1, "kB": 10**3, "MB": 10**6, "GB": 10**9, "TB": 10**12}


def docker(*args: str, check: bool = True) -> str:
    """Run one docker command and return its stdout (stripped)."""
    completed = subprocess.run(["docker", *args], capture_output=True, text=True, check=False)
    if check and completed.returncode != 0:
        raise SystemExit(f"docker {' '.join(args)} failed: {completed.stderr.strip()}")
    return completed.stdout.strip()


def to_bytes(human: str) -> int:
    """Convert a `docker` human-readable size (``4.71GB``, decimal units) to bytes."""
    match = re.fullmatch(r"([0-9.]+)\s*([A-Za-z]+)", str(human).strip())
    if not match:
        return 0
    return int(round(float(match.group(1)) * _UNIT_SCALE.get(match.group(2), 0)))


def in_image(tag: str, code: str) -> str:
    """Run a one-line python expression inside the image and return stdout."""
    return docker("run", "--rm", "--entrypoint", "python", tag, "-c", code)


def collect(tag: str, base_image: str, extras: list[str], registry_ref: str, target: str = "") -> dict[str, Any]:
    """Collect every measured field for ``tag``."""
    image_id = docker("image", "inspect", tag, "--format", "{{.Id}}")
    inspect_size = int(docker("image", "inspect", tag, "--format", "{{.Size}}") or 0)

    python_version = in_image(tag, "import platform; print(platform.python_version())")
    platform_tag = in_image(tag, "import platform; print(platform.platform())")

    # 两种归一化都算：sorted 是身份口径（顺序稳定），fileOrder 只为与上一版 lock 的
    # `8dac0a71…` 对得上，便于追溯"是不是同一个镜像换了个哈希"。
    freeze_raw = in_image(
        tag,
        "import hashlib, json, pathlib;"
        "p = pathlib.Path('/opt/oracle/pip-freeze.txt');"
        "lines = [l for l in p.read_text(encoding='utf-8').splitlines() if l.strip()] if p.is_file() else [];"
        "print(json.dumps({'sha256': hashlib.sha256(('\\n'.join(sorted(lines)) + '\\n').encode()).hexdigest() if lines else None,"
        "'sha256FileOrder': hashlib.sha256(('\\n'.join(lines) + '\\n').encode()).hexdigest() if lines else None,"
        "'count': len(lines), 'path': str(p), 'isSorted': lines == sorted(lines)}))",
    )
    freeze = json.loads(freeze_raw)

    probe_raw = in_image(
        tag,
        "import json, pathlib;"
        "p = pathlib.Path('/opt/oracle/probe.json');"
        "d = json.loads(p.read_text()) if p.is_file() else {};"
        "print(json.dumps({'pythonVersion': d.get('pythonVersion'), 'platform': d.get('platform'),"
        "'summary': d.get('summary'), 'generatedAt': d.get('generatedAt')}))",
    )
    probe = json.loads(probe_raw)

    # 真实占盘：`docker system df -v --format '{{json .Images}}'` 的 Size 列。
    # Size 是十进制的人类可读串（"1.2GB"），必须换算成 bytes 才能和预算比较。
    disk_sizes: dict[str, Any] = {"sizeBytes": 0, "sizeHuman": None, "uniqueBytes": 0}
    try:
        rows = json.loads(docker("system", "df", "-v", "--format", "{{json .Images}}") or "[]")
    except (SystemExit, json.JSONDecodeError):
        rows = []
    for row in rows:
        # 按 **image ID** 匹配，而不是按 "repo:tag" 字符串：同一镜像可以有多个 tag，
        # 而 `docker system df -v` 只列其中一行（containerd image store 下会把
        # 裸 tag 那行合并掉）。第一版按 tag 匹配，push 之后立刻测到 0 字节 —— 那是个
        # 会被读成"这个镜像不占盘"的假值。
        if row.get("ID") == image_id or f"{row.get('Repository', '')}:{row.get('Tag', '')}" == tag:
            disk_sizes = {
                "sizeBytes": to_bytes(row.get("Size", "")),
                "sizeHuman": row.get("Size"),
                "uniqueBytes": to_bytes(row.get("UniqueSize", "")),
                "sharedHuman": row.get("SharedSize"),
            }
            break

    layers: list[dict[str, Any]] = []
    for line in docker("history", "--no-trunc", "--format", "{{.Size}}|{{.CreatedBy}}", tag).splitlines():
        if not line.strip():
            continue
        size, _, created_by = line.partition("|")
        layers.append({"sizeHuman": size.strip(), "sizeBytes": to_bytes(size), "createdBy": created_by.strip()})

    repo_digest = None
    if registry_ref:
        repo_digest = docker("image", "inspect", registry_ref, "--format", "{{index .RepoDigests 0}}", check=False)
        if repo_digest:
            repo_digest = repo_digest.rsplit("@", 1)[-1] or None

    return {
        "schema": SCHEMA,
        "tag": tag,
        "targetName": target or None,
        "registryRef": registry_ref or None,
        "imageId": image_id,
        "manifestDigest": repo_digest,
        "baseImage": base_image,
        "baseImageDigest": base_image.rsplit("@", 1)[-1] if "@" in base_image else None,
        "sizeBytesInspect": inspect_size,
        "sizeBytesOnDisk": disk_sizes.get("sizeBytes", 0),
        "sizeHumanOnDisk": disk_sizes.get("sizeHuman"),
        "sizeBytesUnique": disk_sizes.get("uniqueBytes", 0),
        # 两个方向都记，避免把 "谁比谁大" 读反：Docker 29 + containerd 下
        # inspect .Size 只有真实占盘的约 1/4（env-biomni 实测 1/3.88）。
        "inspectOverDiskRatio": round(inspect_size / disk_sizes["sizeBytes"], 3) if disk_sizes.get("sizeBytes") else None,
        "diskOverInspectRatio": round(disk_sizes["sizeBytes"] / inspect_size, 3) if inspect_size else None,
        "layers": {"count": len(layers), "layers": layers},
        "environment": {
            "python": python_version,
            "platform": platform_tag,
            "install": {
                "pipFreezeSha256": freeze.get("sha256"),
                "pipFreezeSha256Definition": "sorted(pip freeze lines) + \\n，与 probe.py / env-evidence.py 同口径",
                "pipFreezeSha256FileOrder": freeze.get("sha256FileOrder"),
                "pipFreezeCount": int(freeze.get("count") or 0),
                "pipFreezePath": freeze.get("path"),
                "pipFreezeFileIsSorted": freeze.get("isSorted"),
                "extras": extras,
            },
            "probe": probe,
        },
    }


def main(argv: list[str] | None = None) -> int:
    """Parse arguments, collect measurements, write evidence, print a short summary."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--tag", required=True, help="locally built image tag (mentioning it is not identity)")
    parser.add_argument("--target", default="", help="docker build --target that produced this image (final|baseline)")
    parser.add_argument("--base-image", required=True, help="base image ref including @sha256:…")
    parser.add_argument("--registry-ref", default="", help="pushed ref (registry/repo:tag) used to read the manifest digest")
    parser.add_argument("--extras", default="", help="space separated EXTRAS that were passed to the build")
    parser.add_argument("--upstream-commit", default="400c1f366b96a35ca253e13c9b06c5076af41d65")
    parser.add_argument("--requirements-path", default="services/biomni-worker/requirements-parity-science.txt")
    parser.add_argument("--out", default="build-evidence.json")
    args = parser.parse_args(argv)

    evidence = collect(args.tag, args.base_image, [e for e in args.extras.split() if e], args.registry_ref, args.target)
    evidence["environment"]["upstreamCommit"] = args.upstream_commit
    requirements = Path(args.requirements_path)
    if requirements.is_file():
        import hashlib

        # LF 归一化后再算：Windows（core.autocrlf=true）与 Linux checkout 上同一个 blob
        # 的原始字节不同（实测 6ef1343b… vs 46c8394e…），不归一化就等于"哈希取决于你
        # 在哪台机器上跑"，那不是身份。与 scripts/check-oracle-lock.py 同口径。
        evidence["environment"]["requirements"] = {
            "path": args.requirements_path,
            "sha256": hashlib.sha256(requirements.read_bytes().replace(b"\r\n", b"\n")).hexdigest(),
            "sha256Definition": "LF 归一化后的字节（不是工作区原始字节）",
        }

    out = Path(args.out)
    out.write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "tag": evidence["tag"],
                "imageId": evidence["imageId"],
                "manifestDigest": evidence["manifestDigest"],
                "python": evidence["environment"]["python"],
                "pipFreezeCount": evidence["environment"]["install"]["pipFreezeCount"],
                "sizeBytesInspect": evidence["sizeBytesInspect"],
                "sizeBytesOnDisk": evidence["sizeBytesOnDisk"],
                "diskOverInspectRatio": evidence["diskOverInspectRatio"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    print(f"evidence -> {out}")
    return 0 if evidence["environment"]["install"]["pipFreezeSha256"] else 4


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""在**容器内**实测环境证据：逐个 `find_spec`/import 结果 + 完整 pip freeze + 解释器身份。

为什么要有这个文件（而不是"重录一遍收据看看"）
------------------------------------------------
QA 第三轮报告 §1② 的 A 类 6 条用例无法独立复验：v2 环境被清理、且仓库里**没有**
任何 committed 的 `find_spec` / `pip freeze` 产物，于是"某个包当时到底装没装"
只能靠文档转述。文档转述不是证据 —— 上一轮的结构性缺陷就是"在 runner 宿主 venv 里
录一遍、把数字写进叙述"。

本脚本的每条断言都发生在**镜像内部**：
  * `importlib.util.find_spec(name)` —— 模块能不能被定位到（不 import，不受副作用影响）；
  * `origin` / `submodule_search_locations` —— 定位到了具体哪个文件/目录（能看出是
    哪个 wheel 提供的）；
  * `importlib.metadata.version(dist)` —— 发行包版本（也可能不存在，那就如实记 null）；
  * 真实 `import` —— 定位到了 ≠ 能 import（缺 libGL、ABI 不匹配都会在这里炸）；
  * `/opt/oracle/pip-freeze.txt` 的完整内容 + sha256 —— 环境里到底装了什么。

它**不读任何文档**，也不接受"宿主上 pip freeze 一遍"的结果：那正是要修掉的做法。

三个指纹口径（都记，别混用）
----------------------------
* `pipFreeze.sha256` —— **排序后**的行用 `\\n` 连接再加结尾 `\\n` 的 sha256。
  与 `probe.py` 一致，**现在也是** `oracle.lock.json#pipFreezeSha256` 的唯一口径。
* `pipFreeze.fileOrderSha256` —— 文件原始行序的同一种归一化。`measure-image.py`
  第一版就是这个口径。实测：同一个 final 镜像，sorted 得 `ae245342…`、fileOrder 得
  `8dac0a7…`，**两者不相等**，因为 `pip freeze` 的输出顺序不保证稳定（它跟着
  dist-info 的目录遍历走）。一个"随目录顺序变"的哈希不能当环境身份，所以口径统一到
  sorted；旧值原样留在这一栏，好让上一轮的结论可追溯而不是被悄悄替换。
* `pipFreeze.fileSha256` —— 镜像内 `/opt/oracle/pip-freeze.txt` 的原始字节 sha256。

用法（在容器里）
----------------
    python /opt/oracle/env-evidence.py --out /evidence/final-findspec.json

`--labels` 缺省为本线要求的 8 个名字（matplotlib / cv2 / nibabel / skimage /
trackpy / pykalman / statsmodels / scikit-image）。注意 `skimage` 是模块名、
`scikit-image` 是发行包名：两者必须都记，否则"缺 scikit-image"会被读成"缺 skimage 模块"
（反之亦然）。所以每个 label 同时查模块与发行包，两条结果各自留证。

镜像身份从**外部**注入（`ORACLE_EVIDENCE_IMAGE_DIGEST` / `ORACLE_EVIDENCE_IMAGE_ID`）：
容器里读不到自己的 manifest digest，硬编一个就是伪造。没注入就如实记 null。

退出码：0 产出报告；2 内部错误。
"""

from __future__ import annotations

import argparse
import datetime as _datetime
import hashlib
import importlib
import importlib.util
import json
import os
import platform
import sys
from importlib import metadata as _metadata
from pathlib import Path
from typing import Any

SCHEMA = "biomni-oracle-env-evidence/v1"
ORACLE_HOME = Path(os.environ.get("ORACLE_HOME", "/opt/oracle"))

#: 本线要求逐个留证的名字。`label` 是给人看的键，`module` 是模块名，
#: `distributions` 是可能的发行包名（按优先级）。三者不一定相同 —— 这正是
#: "scikit-image 装了但 skimage 找不到"这类结论容易写反的原因。
TARGETS: tuple[dict[str, Any], ...] = (
    {"label": "matplotlib", "module": "matplotlib", "distributions": ("matplotlib",)},
    {"label": "cv2", "module": "cv2", "distributions": ("opencv-python", "opencv-python-headless")},
    {"label": "nibabel", "module": "nibabel", "distributions": ("nibabel",)},
    {"label": "skimage", "module": "skimage", "distributions": ("scikit-image",)},
    {"label": "trackpy", "module": "trackpy", "distributions": ("trackpy",)},
    {"label": "pykalman", "module": "pykalman", "distributions": ("pykalman",)},
    {"label": "statsmodels", "module": "statsmodels", "distributions": ("statsmodels",)},
    {"label": "scikit-image", "module": "skimage", "distributions": ("scikit-image",)},
)


def _utc_now() -> str:
    """RFC 3339 UTC timestamp with a `Z` suffix (second precision)."""
    return _datetime.datetime.now(_datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _self_hash() -> str | None:
    """sha256 of this script, so a reader can tell which generator produced the report."""
    try:
        return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    except OSError:
        return None


def distribution_row(names: tuple[str, ...]) -> dict[str, Any]:
    """Look up each candidate distribution name; record found/unfound without raising."""
    rows = []
    for name in names:
        try:
            rows.append({"name": name, "version": _metadata.version(name), "found": True})
        except _metadata.PackageNotFoundError:
            rows.append({"name": name, "version": None, "found": False})
        except Exception as exc:  # noqa: BLE001 - a broken dist-info is evidence, not a crash
            rows.append({"name": name, "version": None, "found": False, "error": f"{type(exc).__name__}: {exc}"[:160]})
    return {"candidates": rows, "installed": [row["name"] for row in rows if row["found"]]}


def find_spec_row(module_name: str) -> dict[str, Any]:
    """`find_spec` the module without importing it; record origin and search locations."""
    row: dict[str, Any] = {"found": False, "origin": None, "searchLocations": None, "error": None}
    try:
        spec = importlib.util.find_spec(module_name)
    except BaseException as exc:  # noqa: BLE001 - find_spec can execute a parent __init__
        row["error"] = f"{type(exc).__name__}: {exc}"[:200]
        return row
    if spec is None:
        return row
    row["found"] = True
    row["origin"] = spec.origin
    if spec.submodule_search_locations:
        row["searchLocations"] = list(spec.submodule_search_locations)
    return row


def import_row(module_name: str) -> dict[str, Any]:
    """Actually import the module; `found` and `importOk` are different facts."""
    row: dict[str, Any] = {"ok": False, "version": None, "error": None}
    try:
        module = importlib.import_module(module_name)
    except BaseException as exc:  # noqa: BLE001 - SystemExit from a broken module is real
        row["error"] = f"{type(exc).__name__}: {exc}"[:240]
        return row
    version = getattr(module, "__version__", None)
    row["version"] = version if isinstance(version, str) else None
    row["ok"] = True
    return row


def freeze_report() -> dict[str, Any]:
    """Read the image's committed freeze; report both fingerprint definitions."""
    path = ORACLE_HOME / "pip-freeze.txt"
    if not path.is_file():
        return {"path": str(path), "present": False, "count": 0, "sha256": None, "fileSha256": None, "lines": []}
    raw = path.read_bytes()
    lines = [line.strip() for line in raw.decode("utf-8").splitlines() if line.strip()]
    sorted_payload = ("\n".join(sorted(lines)) + "\n").encode("utf-8")
    file_order_payload = ("\n".join(lines) + "\n").encode("utf-8")
    return {
        "path": str(path),
        "present": True,
        "count": len(lines),
        "sha256": hashlib.sha256(sorted_payload).hexdigest(),
        "sha256Definition": "sorted(pip freeze lines) joined with \\n + trailing \\n（与 probe.py 同口径）",
        "fileOrderSha256": hashlib.sha256(file_order_payload).hexdigest(),
        "fileOrderSha256Definition": "文件原始行序的同一归一化（measure-image.py 第一版口径；顺序不稳定，只作对照）",
        "fileSha256": hashlib.sha256(raw).hexdigest(),
        "lines": lines,
    }


def build_report(labels: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Assemble the evidence report. Every field is measured in this container."""
    targets = labels or list(TARGETS)
    find_spec: dict[str, Any] = {}
    for target in targets:
        label = str(target["label"])
        module = str(target["module"])
        find_spec[label] = {
            "module": module,
            "distributions": distribution_row(tuple(target["distributions"])),
            "findSpec": find_spec_row(module),
            "import": import_row(module),
        }

    absent = [label for label, row in find_spec.items() if not row["findSpec"]["found"]]
    import_ok = [label for label, row in find_spec.items() if row["import"]["ok"]]

    return {
        "schema": SCHEMA,
        "generatedAt": _utc_now(),
        "generator": {"path": str(Path(__file__).resolve()), "sha256": _self_hash()},
        # 镜像身份**只能**由宿主注入：容器里没有 manifest digest 这个东西。
        # `id` 是宿主的 `docker image inspect --format '{{.Id}}'`。它和 digest 不一定相等
        # （本线两个 target 上恰好相等），两个都记：lock 的 `diskUsage.source` 写的是
        # "按 image ID 匹配 df 行"，没有这个字段，口径与字段就对不上。
        "image": {
            "ref": os.environ.get("ORACLE_EVIDENCE_IMAGE_REF") or None,
            "digest": os.environ.get("ORACLE_EVIDENCE_IMAGE_DIGEST") or None,
            "id": os.environ.get("ORACLE_EVIDENCE_IMAGE_ID") or None,
            "digestSource": "host: docker image inspect <ref> --format '{{index .RepoDigests 0}}'（容器内不可自证）",
            "idSource": "host: docker image inspect <ref> --format '{{.Id}}'（判身份用 digest，判 df 行用 id）",
            "targetName": os.environ.get("ORACLE_EVIDENCE_TARGET") or None,
        },
        "python": {
            "version": platform.python_version(),
            "implementation": platform.python_implementation(),
            "full": sys.version.replace("\n", " "),
            "platform": platform.platform(),
            "libc": " ".join(platform.libc_ver()),
        },
        "findSpec": find_spec,
        "summary": {
            "labels": [str(t["label"]) for t in targets],
            "moduleAbsent": absent,
            "moduleImportOk": import_ok,
            "moduleFound": [label for label in find_spec if label not in absent],
        },
        "pipFreeze": freeze_report(),
    }


def main(argv: list[str] | None = None) -> int:
    """Parse arguments, measure, print and optionally persist the report."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=None, help="write the JSON report to this path")
    parser.add_argument("--json", action="store_true", help="print the report to stdout (default)")
    args = parser.parse_args(argv)
    try:
        report = build_report()
    except Exception as exc:  # noqa: BLE001 - a crash must be a distinct exit code
        print(f"env-evidence failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2

    rendered = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True)
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(rendered + "\n", encoding="utf-8")
    if args.json or not args.out:
        print(rendered)
    summary = report["summary"]
    print(
        f"findSpec: found={len(summary['moduleFound'])}/{len(summary['labels'])} "
        f"absent={summary['moduleAbsent'] or '(none)'} "
        f"importOk={summary['moduleImportOk'] or '(none)'} "
        f"pipFreezeCount={report['pipFreeze']['count']}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""把上游整抄的 `fixed_env.yml` 切成构建期需要的两个视图。

为什么需要这个脚本（而不是在 Dockerfile 里写 heredoc）
------------------------------------------------------
`fixed_env.yml` 是**上游原样整抄**的文件，`tests/biomni-env-parity.test.ts` 逐字节校验它的
sha256，所以**不能为了"只取 conda 段"去手改它**。运行时切分是唯一既保字节又拿得到视图的办法。

第一版把这些切分写在 `RUN set -eux; python - <<'PY' … PY` 里，实测在 **classic builder**
（`DOCKER_BUILDKIT=0` 的 `docker build`）下**不成立**：builder 只把 `RUN` 的第一行交给
`/bin/sh -c`，heredoc 正文被丢掉，于是 `/bin/bash: here-document at line 1 delimited by
end-of-file` + `python -` 读到空 stdin 正常退出 0 —— 一个**静默失败**，症状要等到下一步
`micromamba install -f /tmp/conda-only.yml` 报 "YAML spec file not found" 才暴露。

抽成文件还顺带让这两个切分能被单独测：`python deploy/env-images/render-env.py selftest`。

子命令
------
    render-env.py conda-only   <fixed_env.yml> <out.yml>      # 235 条 conda pin，去掉 pip 子块
    render-env.py pip-required <fixed_env.yml> <out.txt>      # 477 条 pip 条目，已排除 2 个冲突包
    render-env.py selftest     <fixed_env.yml>                # 断言 235 / 479 / 477 三口径
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

#: 与 `scripts/check-biomni-env-counts.py` 同一份口径（DESIGN §11.3 / ACCEPTANCE L5-1）。
EXPECTED_CONDA_PKG = 235
EXPECTED_PIP_PKG = 479
EXPECTED_PIP_INSTALLED = 477  # 479 − 2 个同模块文件冲突排除

#: 同模块文件冲突对：两个不同发行包装同一顶层模块，文件级覆盖，落盘只装后者。
SAME_MODULE_CONFLICTS: dict[str, str] = {
    "opencv-python": "opencv-python-headless",
    "rdkit-pypi": "rdkit",
}

DEP_ITEM_LINE = re.compile(r"^([ ]+)-[ ]+(.+)$")


class Sectioned:
    """`dependencies:` 下按缩进分段的解析结果。"""

    def __init__(self) -> None:
        self.channels: list[str] = []
        self.conda_items: list[str] = []
        self.pip_items: list[str] = []


def split_sections(text: str) -> Sectioned:
    """按缩进把 `dependencies:` 切成 conda 段与 pip 段。

    归属规则（与 `tests/biomni-env-parity.test.ts` 的分段解析一致）：
      * `channels:` 之后、`dependencies:` 之前 → channel；
      * `dependencies:` 之后、缩进**不深于** `- pip:` 的行 → conda 段；
      * 缩进**深于** `- pip:` 的行 → pip 段。
    """
    result = Sectioned()
    in_channels = False
    in_dependencies = False
    pip_indent = -1

    for raw in text.split("\n"):
        line = raw.rstrip()
        if not line:
            continue
        if re.fullmatch(r"channels:\s*", line):
            in_channels, in_dependencies = True, False
            continue
        if re.fullmatch(r"dependencies:\s*", line):
            in_channels, in_dependencies, pip_indent = False, True, -1
            continue
        if line[0] not in (" ", "\t"):
            # 其它顶层键（name:/prefix: 等）关闭当前块，避免跨块串味。
            in_channels, in_dependencies = False, False
            continue

        item = DEP_ITEM_LINE.match(raw)
        if not item:
            continue
        indent = len(item.group(1))
        content = item.group(2).strip()

        if in_channels:
            result.channels.append(content)
            continue
        if not in_dependencies:
            continue
        if content == "pip:":
            pip_indent = indent
            continue
        if pip_indent >= 0 and indent > pip_indent:
            result.pip_items.append(content)
        else:
            result.conda_items.append(content)
    return result


def render_conda_only(src: Path, out: Path) -> None:
    """切出 conda-only 的 yml（保留 name/channels/dependencies，去掉 pip 子块）。"""
    text = src.read_text(encoding="utf-8")
    sectioned = split_sections(text)
    name = ""
    for raw in text.split("\n"):
        if raw.startswith("name:"):
            name = raw[len("name:") :].strip()
            break

    if len(sectioned.conda_items) != EXPECTED_CONDA_PKG:
        raise SystemExit(
            f"conda 段条目数 {len(sectioned.conda_items)} != {EXPECTED_CONDA_PKG}；"
            "pin 集合漂移，拒绝产出半份构建输入"
        )

    lines = [f"name: {name}"] if name else []
    lines.append("channels:")
    lines.extend(f"  - {channel}" for channel in sectioned.channels)
    lines.append("dependencies:")
    lines.extend(f"  - {entry}" for entry in sectioned.conda_items)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(
        f"conda-only: name={name!r} channels={sectioned.channels} "
        f"deps={len(sectioned.conda_items)} -> {out}"
    )


def package_name(entry: str) -> str:
    """从 pip 条目里取发行包名（`pkg[extra]==1.2` → `pkg`）。"""
    return re.split(r"[=<>!~\[; ]", entry, maxsplit=1)[0].strip().lower()


def render_pip_required(src: Path, out: Path) -> None:
    """切出必装 pip 清单，并排除与保留方冲突的同模块包。"""
    sectioned = split_sections(src.read_text(encoding="utf-8"))
    if len(sectioned.pip_items) != EXPECTED_PIP_PKG:
        raise SystemExit(
            f"pip 段条目数 {len(sectioned.pip_items)} != {EXPECTED_PIP_PKG}；pin 集合漂移"
        )

    kept: list[str] = []
    excluded: list[str] = []
    for entry in sectioned.pip_items:
        if package_name(entry) in SAME_MODULE_CONFLICTS:
            excluded.append(entry)
            continue
        kept.append(entry)

    if len(kept) != EXPECTED_PIP_INSTALLED:
        raise SystemExit(
            f"排除后 pip 条目数 {len(kept)} != {EXPECTED_PIP_INSTALLED}"
            f"（排除 {excluded}）；712 = 235 + 477 的口径被破坏"
        )

    out.write_text("\n".join(kept) + "\n", encoding="utf-8")
    print(f"pip-required: kept={len(kept)} excluded={excluded} -> {out}")


def selftest(src: Path) -> int:
    """三口径断言。返回 0 = 全 PASS。"""
    sectioned = split_sections(src.read_text(encoding="utf-8"))
    kept = [e for e in sectioned.pip_items if package_name(e) not in SAME_MODULE_CONFLICTS]
    checks = [
        ("conda 段 == 235", len(sectioned.conda_items) == EXPECTED_CONDA_PKG,
         len(sectioned.conda_items)),
        ("pip 段 == 479", len(sectioned.pip_items) == EXPECTED_PIP_PKG, len(sectioned.pip_items)),
        ("排除后 pip == 477", len(kept) == EXPECTED_PIP_INSTALLED, len(kept)),
        ("装成合计 == 712", len(sectioned.conda_items) + len(kept) == 712,
         len(sectioned.conda_items) + len(kept)),
    ]
    failed = 0
    for label, ok, actual in checks:
        print(f"[{'PASS' if ok else 'FAIL'}] {label}（实测 {actual}）")
        failed += 0 if ok else 1
    print("IS_PASS: " + ("YES" if failed == 0 else "NO"))
    return 0 if failed == 0 else 1


def write_manifest(outdir: Path) -> None:
    """在镜像内产出 `smoke` / `recordedBy` 的**真实值**（不猜、不填空）。

    这些值随后由 `scripts/build-biomni-image.sh` 用
    `docker run --entrypoint cat` 读回来填进 `image.lock.json`，所以：
      * 每个键都必须有**形状**，不是"非空对象"就算过（DESIGN §12.8 第 6 类）；
      * `cuda` 的负向断言必须"命名缺席" —— 哨兵字面量 `"cpu"`，**不许用 null**
        （null 与"这个键没填"在机器上不可区分，DESIGN §11 smoke 注释）；
      * `recordedBy` **不写 python**（DESIGN §4.4 / §4.5 明令），只记宿主事实。
    """
    import hashlib
    import json
    import os
    import platform
    import shutil
    import subprocess

    outdir.mkdir(parents=True, exist_ok=True)

    def sha256_of(path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def run_text(argv: list[str]) -> str:
        try:
            result = subprocess.run(argv, capture_output=True, text=True, timeout=120)
        except (OSError, subprocess.SubprocessError):
            return ""
        return result.stdout.strip() if result.returncode == 0 else ""

    python_version = platform.python_version()
    (outdir / "pythonVersion.txt").write_text(python_version + "\n", encoding="utf-8")

    # pipFreezeSha256 的定义（DESIGN §4.5）：**排序后**的 name==version 列表的 sha256。
    freeze = run_text([sys.executable, "-m", "pip", "freeze"])
    freeze_lines = sorted(line for line in freeze.splitlines() if line.strip())
    # 空清单要**当场失败**，不能写下去：空文件也有合法的 64 位 sha256，
    # 于是 `smoke.pipFreezeSha256` 的形状断言会 PASS 而值是垃圾 ——
    # 这正是 DESIGN §12.8「形状对但值是假的」那一类陷阱。
    if not freeze_lines:
        raise SystemExit(
            "pip freeze 返回空清单 —— 拒绝产出 smoke.json。"
            "（空清单的 sha256 也是合法 64 hex，会让形状断言假绿）"
        )
    freeze_path = outdir / "pip-freeze.txt"
    freeze_path.write_text("\n".join(freeze_lines) + "\n", encoding="utf-8")
    pip_count = len(freeze_lines)
    (outdir / "pipPackageCount.txt").write_text(f"{pip_count}\n", encoding="utf-8")

    # micromamba list --json（不是 conda list --json：micromamba 镜像里没有 conda，DESIGN §11.2）。
    micromamba_list = run_text(["micromamba", "list", "-n", "base", "--json"])
    if not micromamba_list:
        raise SystemExit(
            "micromamba list --json 返回空 —— 拒绝产出 smoke.json（同 pip 的理由）"
        )
    micromamba_path = outdir / "micromamba-list.json"
    micromamba_path.write_text(micromamba_list + "\n", encoding="utf-8")
    try:
        conda_count = len(json.loads(micromamba_list))
    except (json.JSONDecodeError, TypeError) as error:
        raise SystemExit(f"micromamba list --json 不是合法 JSON：{error}") from error
    if conda_count <= 0:
        raise SystemExit(f"condaListCount={conda_count}，环境可能是空的 —— 拒绝产出 smoke.json")

    r_version_raw = run_text(["R", "--version"])
    r_version = ""
    if r_version_raw:
        match = re.search(r"R version (\d+\.\d+\.\d+)", r_version_raw)
        r_version = match.group(1) if match else ""
    (outdir / "rVersion.txt").write_text((r_version or "") + "\n", encoding="utf-8")

    blastn_version = ""
    if shutil.which("blastn"):
        match = re.search(r"blastn:\s*(\d+\.\d+\.\d+)", run_text(["blastn", "-version"]))
        blastn_version = match.group(1) if match else ""
    (outdir / "blastn.txt").write_text((blastn_version or "") + "\n", encoding="utf-8")

    imports_ok = False
    try:
        import biopython  # noqa: F401  (import 本身就是断言)
        import numpy  # noqa: F401
        import pandas  # noqa: F401
        import scipy  # noqa: F401

        imports_ok = True
    except ImportError:
        imports_ok = False
    (outdir / "importsOk.txt").write_text(f"{imports_ok}\n", encoding="utf-8")

    smoke = {
        "pythonVersion": python_version,
        "cuda": "cpu",  # 负向断言用哨兵字面量，不用 null（见上面的 docstring）
        "blastn": blastn_version or None,
        "rVersion": r_version or None,
        "micromambaListSha256": sha256_of(micromamba_path),
        "pipFreezeSha256": sha256_of(freeze_path),
        "importsOk": imports_ok,
    }
    (outdir / "smoke.json").write_text(
        json.dumps(smoke, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # `recordedBy` 只记宿主侧。**不含 python** —— 它不是"第二个 python 字段"。
    recorded_by = {
        "host": f"{platform.system()} {platform.release()} {platform.machine()}",
        "docker": os.environ.get("BUILD_DOCKER") or None,
        "workflow_run_id": os.environ.get("BUILD_WORKFLOW_RUN_ID") or None,
    }
    (outdir / "recordedBy.json").write_text(
        json.dumps(recorded_by, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    (outdir / "counts.json").write_text(
        json.dumps(
            {"condaListCount": conda_count, "pipListCount": pip_count},
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    print(json.dumps({"smoke": smoke, "counts": {"condaListCount": conda_count, "pipListCount": pip_count}}, indent=2, ensure_ascii=False))


def check_installed(src: Path, installed_json: Path) -> int:
    """断言 `fixed_env.yml` 的 conda pin **全部装上**，并报出闭包大小。

    为什么是「包含」而不是「相等」：实测在 `gcp-build` 上求解器会给 235 条 pin 额外装
    37 条传递依赖（`_openmp_mutex` / `libgcc` / `xorg-lib*` / `cachetools` / `click` …），
    所以 `micromamba list` 是 272 而不是 235。**yml 里的 235 条一条不少**，多出来的是闭包。

    这个事实直接决定 `L5-4b`（`condaListCount + pipListCount == 712`）能不能成立：
    只有在 `micromamba create --explicit`（不求解、按 URL 装）下才可能等于 235。
    """
    import json

    sectioned = split_sections(src.read_text(encoding="utf-8"))
    pinned = {package_name(entry) for entry in sectioned.conda_items}
    installed = {item["name"] for item in json.loads(installed_json.read_text(encoding="utf-8"))}

    missing = sorted(pinned - installed)
    closure = sorted(installed - pinned)

    print(f"condaListCount={len(installed)}  (yml pin {len(pinned)} + 闭包 {len(closure)})")
    print(f"闭包: {', '.join(closure) if closure else '(无)'}")
    if missing:
        print(f"IS_PASS: NO —— yml 列出但未装：{', '.join(missing)}")
        return 1
    print(f"IS_PASS: YES —— {len(pinned)} 条 pin 全部装上；额外 {len(closure)} 条为传递依赖闭包")
    return 0


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    command = argv[1]
    if command == "conda-only" and len(argv) == 4:
        render_conda_only(Path(argv[2]), Path(argv[3]))
        return 0
    if command == "pip-required" and len(argv) == 4:
        render_pip_required(Path(argv[2]), Path(argv[3]))
        return 0
    if command == "manifest" and len(argv) == 3:
        write_manifest(Path(argv[2]))
        return 0
    if command == "check-installed" and len(argv) == 4:
        return check_installed(Path(argv[2]), Path(argv[3]))
    if command == "selftest":
        return selftest(Path(argv[2]))
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))

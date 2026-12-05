#!/usr/bin/env python3
"""biomni-env 包数口径自检（714 / 711 / 712 三口径 + SHA256SUMS 覆盖）。

为什么需要这个脚本
------------------
`fixed_env.yml` 的包数有三个**互不相同**的口径，历史上被混用成 `718±5` 那个已废窗口
（DESIGN §11.3 冲突三）：

  * **包行 714** = 235 conda + 479 pip
  * **精确 pin 711** = 235 conda（全部 `pkg=ver`）+ 476 pip（`pkg==ver`）；
    479 − 476 = 3 条**有意不锁**的 pip 条目（`aiobotocore` / `boto3` / `botocore`）
  * **装成 712** = 235 conda + 477 pip；479 − 2 个**同模块文件冲突对**的排除

⚠️ **上面三个是「声明侧」的数，不是「实测侧」的数。** 2026-12-05 在 gcp-build 上真建 B1 层后
`micromamba list -n base --json` 是 **272**：235 条 pin 全部装上（missing=0），求解器另补
**37 条传递依赖闭包**（`_openmp_mutex` / `libgcc` / `xorg-lib*` / `cachetools` / `click` …）。
集合关系是 `235 ⊂ 272`，不是 `235 == 272`。

⇒ ACCEPTANCE `L5-4b` 的 `condaListCount + pipListCount == 712` 在**求解器路径下不可达**；
   712 只在 `micromamba create --explicit`（不求解、按 URL 装）下才可能。
⇒ 实测侧的正确断言看 `deploy/env-images/render-env.py check-installed`
   （它断言「235 ⊂ installed」，这是求解器路径下唯一成立的强判据）。
   本脚本仍然有用：它保证**声明侧**自洽（改了一条 pin 之后 714/711/712 会一起漂移），
   而且实测侧的漂移必须先过这一关才好归因。
    （`opencv-python` 让位给 `opencv-python-headless`、`rdkit-pypi` 让位给 `rdkit`）

三个数必须同时成立，而且必须来自**同一份文件**。本脚本把三者的推导过程全部打印出来，
让"改了一个 pin 之后哪个数变了"一眼可见，而不是只报一个总数。

另外校验 `deploy/biomni-env/SHA256SUMS`：

  * 必须**恰好**覆盖 10 个 vendored 文件（`tests/biomni-env-parity.test.ts` 的
    `shasums.size == VENDORED_FILES.length` 断言）；
  * 每条记录的 hash 必须与磁盘上文件的实测 sha256 一致；
  * `image.lock.json` 这类**证据类**文件**不得**出现在 `SHA256SUMS` 里
    （DESIGN §10.5 红线：新增文件本身安全，把它写进 SHA256SUMS 才红）。

用法
----
    python scripts/check-biomni-env-counts.py                # 默认路径，人读输出
    python scripts/check-biomni-env-counts.py --json         # 机器读
    python scripts/check-biomni-env-counts.py --env-dir deploy/biomni-env

退出码：0 = 全部 pass；1 = 有 fail（逐条列出）。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

# --------------------------------------------------------------------------------------
# 权威口径常量（DESIGN §11.3 / ACCEPTANCE v5 · L5-1 + L5-4b）
# --------------------------------------------------------------------------------------

EXPECTED_CONDA_PKG = 235
EXPECTED_CONDA_PIN = 235
EXPECTED_PIP_PKG = 479
EXPECTED_PIP_PIN = 476
EXPECTED_PKG_TOTAL = 714  # 235 + 479
EXPECTED_PIN_TOTAL = 711  # 235 + 476
EXPECTED_INSTALLED_TOTAL = 712  # 235 + 477 = 714 - 2 个同模块冲突排除

#: pip 段里上游**有意**不钉版本的条目。给它们补 `==` 不是"整齐"，是偏离上游。
DELIBERATELY_UNPINNED: tuple[str, ...] = ("aiobotocore", "boto3", "botocore")

#: 同模块文件冲突对：两个不同发行包装同一顶层模块，文件级覆盖。
#: 落盘时每组**只装一个** —— 前者的功能由后者提供，所以装成数要减 2。
CONFLICT_PAIRS: tuple[tuple[str, str], ...] = (
    ("opencv-python", "opencv-python-headless"),
    ("rdkit-pypi", "rdkit"),
)

#: `deploy/biomni-env/` 里被逐字节整抄、必须进 SHA256SUMS 的 10 个文件。
VENDORED_FILES: tuple[str, ...] = (
    "fixed_env.yml",
    "environment.yml",
    "bio_env.yml",
    "bio_env_py310.yml",
    "r_packages.yml",
    "cli_tools_config.json",
    "setup.sh",
    "install_cli_tools.sh",
    "install_r_packages.R",
    "new_software_v008.sh",
)

#: 证据类文件：可以放同目录，但**不得**写进 SHA256SUMS。
EVIDENCE_ONLY_FILES: tuple[str, ...] = ("image.lock.json", "README.md")

#: 单条依赖的精确 pin 形态：`name` + `=`/`==` + 版本，且版本后直接是行尾。
PIN_LINE = re.compile(r"^([A-Za-z0-9_.+-]+)(==|=)([^\s=#]+)$")
#: 依赖条目行：`<缩进>- <内容>`。
DEP_ITEM_LINE = re.compile(r"^([ ]+)-[ ]+(.+)$")


@dataclass
class Pin:
    """一条精确 pin。conda 用 `=`，pip 用 `==` —— 两种语法不能混为一谈。"""

    name: str
    sep: str
    version: str

    @property
    def token(self) -> str:
        return f"{self.name}{self.sep}{self.version}"


@dataclass
class FixedEnv:
    """`fixed_env.yml` 的分段解析结果。

    **必须分段，不能全文件一把 grep**：conda 段与 pip 段用的是两种 pin 语法，而
    `channels:` 里的 channel 名和 `- pip:` 这个子块键也在同一缩进层级上。只按
    `^\\s+- ` 数行会同时把 channel 与 `pip:` 键算进 conda 段，得出"239"这种只覆盖
    conda 段的错误口径。
    """

    name: str = ""
    channels: list[str] = field(default_factory=list)
    conda_pinned: list[Pin] = field(default_factory=list)
    conda_unpinned: list[str] = field(default_factory=list)
    pip_pinned: list[Pin] = field(default_factory=list)
    pip_unpinned: list[str] = field(default_factory=list)


def parse_fixed_env(text: str) -> FixedEnv:
    """按缩进层级分段解析 `fixed_env.yml`。

    归属规则：
      * `channels:` 之后、`dependencies:` 之前 → channel；
      * `dependencies:` 之后、与 `- pip:` 同缩进的条目 → conda 段；
      * 缩进**深于** `- pip:` 的条目 → pip 段；
      * 其它顶层键关闭当前块，避免跨块串味。
    """
    result = FixedEnv()
    in_channels = False
    in_dependencies = False
    pip_item_indent = -1

    for raw in text.split("\n"):
        line = raw.rstrip()
        if not line:
            continue

        if line.startswith("name:"):
            result.name = line[len("name:") :].strip()
            in_channels = False
            in_dependencies = False
            continue
        if re.fullmatch(r"channels:\s*", line):
            in_channels = True
            in_dependencies = False
            continue
        if re.fullmatch(r"dependencies:\s*", line):
            in_channels = False
            in_dependencies = True
            continue
        # 其它顶层键：关闭所有块。
        if line[0] not in (" ", "\t"):
            in_channels = False
            in_dependencies = False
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
            pip_item_indent = indent
            continue

        pin_match = PIN_LINE.match(content)
        pinned = (
            Pin(pin_match.group(1), pin_match.group(2), pin_match.group(3))
            if pin_match
            else None
        )
        in_pip_section = pip_item_indent >= 0 and indent > pip_item_indent
        if in_pip_section:
            if pinned is not None:
                result.pip_pinned.append(pinned)
            else:
                result.pip_unpinned.append(content)
        else:
            if pinned is not None:
                result.conda_pinned.append(pinned)
            else:
                result.conda_unpinned.append(content)

    return result


def sha256_file(path: Path) -> str:
    """逐字节 sha256（不做换行归一化 —— 归一化会让"整抄"承诺失去意义）。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_shasums(path: Path) -> dict[str, str]:
    """解析 `sha256sum` 格式：`<64 hex> *<name>`（二进制模式标记 `*` 可选）。"""
    entries: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            continue
        digest, name = parts
        entries[name.lstrip("*").strip()] = digest.lower()
    return entries


@dataclass
class Check:
    """一条自检项。`ok is None` 表示"记录值、不判定"（例如口径推导出的中间量）。"""

    name: str
    ok: bool | None
    detail: str


def check_counts(env_dir: Path) -> list[Check]:
    """三口径 + 排除项自检。"""
    checks: list[Check] = []
    fixed_env = env_dir / "fixed_env.yml"
    if not fixed_env.exists():
        return [Check("fixed_env.yml 存在", False, f"缺少 {fixed_env}")]

    parsed = parse_fixed_env(fixed_env.read_text(encoding="utf-8"))

    conda_pkg = len(parsed.conda_pinned) + len(parsed.conda_unpinned)
    pip_pkg = len(parsed.pip_pinned) + len(parsed.pip_unpinned)
    pkg_total = conda_pkg + pip_pkg
    pin_total = len(parsed.conda_pinned) + len(parsed.pip_pinned)
    installed_total = pkg_total - len(CONFLICT_PAIRS)

    checks.append(
        Check(
            "conda 段包数 == 235",
            conda_pkg == EXPECTED_CONDA_PKG,
            f"实测 {conda_pkg}（pin {len(parsed.conda_pinned)} / 未 pin {len(parsed.conda_unpinned)}）",
        )
    )
    checks.append(
        Check(
            "conda 段 235 条全部精确 pin（无范围）",
            len(parsed.conda_pinned) == EXPECTED_CONDA_PIN and not parsed.conda_unpinned,
            f"实测 pin {len(parsed.conda_pinned)}，未 pin {parsed.conda_unpinned or '[]'}",
        )
    )
    checks.append(
        Check(
            "pip 段条目数 == 479",
            pip_pkg == EXPECTED_PIP_PKG,
            f"实测 {pip_pkg}",
        )
    )
    checks.append(
        Check(
            "pip 段精确 pin == 476，其余 3 条是 boto 三件套",
            len(parsed.pip_pinned) == EXPECTED_PIP_PIN
            and sorted(parsed.pip_unpinned) == sorted(DELIBERATELY_UNPINNED),
            f"实测 pin {len(parsed.pip_pinned)}，未 pin {sorted(parsed.pip_unpinned)}",
        )
    )
    checks.append(
        Check(
            "包行合计 == 714（235 + 479）",
            pkg_total == EXPECTED_PKG_TOTAL,
            f"实测 {pkg_total} = {conda_pkg} + {pip_pkg}",
        )
    )
    checks.append(
        Check(
            "精确 pin 合计 == 711（235 + 476）",
            pin_total == EXPECTED_PIN_TOTAL,
            f"实测 {pin_total} = {len(parsed.conda_pinned)} + {len(parsed.pip_pinned)}",
        )
    )
    checks.append(
        Check(
            "声明侧装成数 == 712（714 − 2；注意实测侧是 272，见模块 docstring）",
            installed_total == EXPECTED_INSTALLED_TOTAL,
            f"实测 {installed_total} = {pkg_total} − {len(CONFLICT_PAIRS)}；"
            f"排除对 {[a for a, _ in CONFLICT_PAIRS]}",
        )
    )

    # 排除项本身必须真的在上游 pip 段里 —— 否则"减 2"就是在减空气。
    pip_names = {pin.name for pin in parsed.pip_pinned} | set(parsed.pip_unpinned)
    missing_pairs = [a for a, _ in CONFLICT_PAIRS if a not in pip_names]
    checks.append(
        Check(
            "排除项都能在 pip 段找到（减 2 不是减空气）",
            not missing_pairs,
            f"缺席 {missing_pairs}" if missing_pairs else "opencv-python / rdkit-pypi 均在 pip 段",
        )
    )
    # 每个冲突对的"保留方"也必须在 pip 段，否则排除后该模块就没人提供了。
    missing_keepers = [b for _, b in CONFLICT_PAIRS if b not in pip_names]
    checks.append(
        Check(
            "冲突对的保留方都在 pip 段（排除后模块仍有提供者）",
            not missing_keepers,
            f"缺席 {missing_keepers}" if missing_keepers else "opencv-python-headless / rdkit 均在 pip 段",
        )
    )
    # 排除项与保留方不得同名 —— 同名会让"712"这个数变成永真。
    checks.append(
        Check(
            "冲突对两侧不是同一个包",
            all(a != b for a, b in CONFLICT_PAIRS),
            f"{list(CONFLICT_PAIRS)}",
        )
    )

    checks.append(Check("env 名读到", bool(parsed.name) or None, f"name: {parsed.name!r}"))
    checks.append(
        Check("channel 数读到", len(parsed.channels) > 0 or None, f"{parsed.channels}")
    )
    # 记录一个**不判定**的实测事实：声明侧 712 与实测侧 272 的差不是错误，是求解器闭包。
    # 用 ok=None（INFO）而不是 PASS/FAIL —— 它的真值取决于构建路径（solver vs --explicit），
    # 本脚本无法在不看 runner 的情况下判它。
    checks.append(
        Check(
            "实测侧 condaListCount（INFO record，不判定）",
            None,
            "2026-12-05 gcp-build 实测 272 = 235 pin + 37 传递依赖闭包；"
            "声称「装成 712」的判据在求解器路径下不成立（ACCEPTANCE L5-4b 待裁决）",
        )
    )
    return checks


def check_shasums(env_dir: Path) -> list[Check]:
    """`SHA256SUMS` 覆盖 10 个 vendored 文件、hash 与磁盘一致、不含证据类文件。"""
    checks: list[Check] = []
    shasums_path = env_dir / "SHA256SUMS"
    if not shasums_path.exists():
        return [Check("SHA256SUMS 存在", False, f"缺少 {shasums_path}")]

    recorded = parse_shasums(shasums_path)
    checks.append(
        Check(
            "SHA256SUMS 覆盖恰好 10 个 vendored 文件",
            len(recorded) == len(VENDORED_FILES),
            f"实测 {len(recorded)} 条，期望 {len(VENDORED_FILES)}",
        )
    )

    missing = [name for name in VENDORED_FILES if name not in recorded]
    checks.append(
        Check(
            "10 个 vendored 文件逐个登记",
            not missing,
            f"未登记 {missing}" if missing else "全部登记",
        )
    )

    drifted: list[str] = []
    for name in VENDORED_FILES:
        if name not in recorded:
            continue
        target = env_dir / name
        if not target.exists():
            drifted.append(f"{name}(缺失)")
            continue
        actual = sha256_file(target)
        if actual != recorded[name]:
            drifted.append(f"{name}(记 {recorded[name][:12]}… 实测 {actual[:12]}…)")
    checks.append(
        Check(
            "登记的 hash 与磁盘实测一致（零漂移）",
            not drifted,
            f"漂移 {drifted}" if drifted else "10/10 一致",
        )
    )

    leaked = [name for name in EVIDENCE_ONLY_FILES if name in recorded]
    checks.append(
        Check(
            "证据类文件未被写进 SHA256SUMS（DESIGN §10.5 红线）",
            not leaked,
            f"泄漏 {leaked}" if leaked else "image.lock.json / README.md 均未登记",
        )
    )

    extra = sorted(set(recorded) - set(VENDORED_FILES))
    checks.append(
        Check(
            "SHA256SUMS 没有多余条目",
            not extra,
            f"多余 {extra}" if extra else "无多余条目",
        )
    )
    return checks


def check_image_lock(env_dir: Path) -> list[Check]:
    """`image.lock.json` 的**形状**自检（不判定构建是否完成 —— 那是 M4/M5 的事）。

    这里只钉三件能被机器判的事实：
      * JSON 可解析；
      * `builderMode` 是枚举 `transitional | final`（不许用子串匹配，DESIGN §4.6）；
      * `environment.python` 恰为 `3.11.13`（被复刻环境口径，DESIGN §4.4 / §11.1）。
    """
    lock_path = env_dir / "image.lock.json"
    if not lock_path.exists():
        return [Check("image.lock.json 存在", False, f"缺少 {lock_path}")]

    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:  # pragma: no cover - 解析失败即 FAIL
        return [Check("image.lock.json 可解析", False, f"{error}")]

    checks: list[Check] = [Check("image.lock.json 可解析", True, "JSON ok")]
    mode = lock.get("builderMode")
    checks.append(
        Check(
            "builderMode 是枚举（transitional | final）",
            mode in ("transitional", "final"),
            f"实测 {mode!r}",
        )
    )
    python_version = (lock.get("environment") or {}).get("python")
    checks.append(
        Check(
            "environment.python 恰为 3.11.13（被复刻环境口径）",
            python_version == "3.11.13",
            f"实测 {python_version!r}",
        )
    )
    digest = lock.get("digest")
    checks.append(
        Check(
            "digest 形状（sha256:<64 lowercase hex> 或 null=未构建）",
            digest is None or bool(re.fullmatch(r"sha256:[0-9a-f]{64}", str(digest))),
            f"实测 {digest!r}",
        )
    )
    return checks


def render(checks: list[Check], as_json: bool) -> int:
    """输出并返回退出码。`ok is None` 的条目不计入 fail。"""
    failures = [check for check in checks if check.ok is False]
    if as_json:
        payload = {
            "isPass": not failures,
            "checks": [
                {"name": c.name, "ok": c.ok, "detail": c.detail} for c in checks
            ],
            "failures": [c.name for c in failures],
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0 if not failures else 1

    width = max(len(c.name) for c in checks)
    for check in checks:
        mark = "PASS" if check.ok is True else ("FAIL" if check.ok is False else "INFO")
        print(f"[{mark}] {check.name.ljust(width)}  {check.detail}")
    print()
    if failures:
        print(f"IS_PASS: NO —— {len(failures)} 条 fail：{', '.join(c.name for c in failures)}")
        return 1
    print(f"IS_PASS: YES —— {len(checks)} 条全部 pass（口径 714/711/712 自洽）")
    return 0


def main(argv: list[str] | None = None) -> int:
    default_env_dir = Path(__file__).resolve().parents[1] / "deploy" / "biomni-env"
    parser = argparse.ArgumentParser(
        description="biomni-env 包数口径（714/711/712）与 SHA256SUMS 覆盖自检",
    )
    parser.add_argument(
        "--env-dir",
        type=Path,
        default=default_env_dir,
        help=f"deploy/biomni-env 路径（默认 {default_env_dir}）",
    )
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    parser.add_argument(
        "--skip-lock",
        action="store_true",
        help="跳过 image.lock.json 形状自检（例如 lock 尚未落盘时）",
    )
    args = parser.parse_args(argv)

    env_dir: Path = args.env_dir
    checks: list[Check] = []
    checks.extend(check_counts(env_dir))
    checks.extend(check_shasums(env_dir))
    if not args.skip_lock:
        checks.extend(check_image_lock(env_dir))
    return render(checks, args.json)


if __name__ == "__main__":
    sys.exit(main())

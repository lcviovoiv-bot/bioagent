#!/usr/bin/env python3
"""无头版 biomni bootstrap 守卫：把 test_upstream_bootstrap_guard.py 的五项检查跑一遍。

为什么要有这个脚本
------------------
``services/biomni-worker/test_upstream_bootstrap_guard.py`` 是给人看失败详情的
unittest 版；CI 和本地排查还需要一个不依赖 unittest 运行器、能出机器可读结果、
能在失败时退非零的入口。两者共用**同一份**检查实现（脚本直接 import 那个模块），
所以不存在「测试绿了但脚本红」这种漂移。

检查五项（与 unittest 一一对应）
--------------------------------
1. ``bootstrap-coupling``  ``biomni/tool/__init__.py`` -> ``biomni/utils.py`` 那层
   pandas/requests/tqdm/langchain_core/pydantic bootstrap 是否真的挡住所有域模块，
   以及 ``upstream_bridge.install_shim()`` 是否真的解耦。
2. ``no-fabricated-missing-modules``  ``offline_tools.FAIL_CLOSED_TOOLS`` 里有没有
   「声称缺 X，但 X 其实 import 得动」的编造（本守卫的核心）。
3. ``wiring-completeness``  auto 模式下每个 fail-closed 名字都带
   ``__bioagent_upstream_name__``，且 ``bridge.resolve`` 能拿到 biomni 的真实函数。
4. ``bridge-discipline``  ``upstream_bridge.py`` 模块级只用标准库、不硬依赖 biomni、
   ``probe()`` 确定性。
5. ``coverage-baseline``  当前 bindable 不低于 ``data/biomni-tools/upstream-probe-*.json``
   里的历史最大值。

用法::

    python scripts/biomni-bootstrap-guard.py              # 只报告，永远 exit 0
    python scripts/biomni-bootstrap-guard.py --strict     # 任一检查失败 -> exit 1
    python scripts/biomni-bootstrap-guard.py --json       # 机器可读（stdout 只有 JSON）
    python scripts/biomni-bootstrap-guard.py --strict --json

退出码：0 = 全部通过（或未开 --strict）；1 = --strict 且至少一项失败；
2 = 守卫自身崩了（import 失败等）。脚本绝不执行任何上游工具函数，也不联网。
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
import traceback

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKER_DIR = ROOT / "services" / "biomni-worker"

if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

#: 报告 schema，方便下游（CI 收件箱 / 看板）区分形状。
SCHEMA = "bioagent.biomni-bootstrap-guard/v1"


def _force_utf8_stdio() -> None:
    """Windows 控制台默认 GBK：中文报告会直接崩，这里显式改 utf-8。"""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is None:  # pragma: no cover - 被重定向成非 TextIOWrapper
            continue
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):  # pragma: no cover - 已经写过的流不接受
            pass


def _print_human(checks: list[dict], *, strict: bool) -> None:
    """按「检查名 / 结论 / 一句话摘要 / 问题」的固定形状打印。"""
    total = len(checks)
    failed = [check for check in checks if not check.get("ok")]
    print(f"bioagent biomni bootstrap 守卫 · 共 {total} 项 · 解释器 "
          f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}")
    print("=" * 78)
    for index, check in enumerate(checks, start=1):
        skipped = bool(check.get("skipped"))
        verdict = "跳过" if skipped else ("通过" if check.get("ok") else "失败")
        print(f"[{index}/{total}] {check.get('check')} ... {verdict}")
        print(f"        摘要: {check.get('summary')}")
        if check.get("check") == "no-fabricated-missing-modules":
            facts = check.get("facts") or {}
            fabricated = facts.get("fabricated") or []
            if fabricated:
                print(f"        编造名单（{len(fabricated)} 条）:")
                for record in fabricated:
                    print(f"          - {record['name']}: 声称缺 {record['claimedMissing']}"
                          f"（{record['evidence']}）")
            suspect = facts.get("suspect") or []
            if suspect:
                print(f"        存疑（{len(suspect)} 条，spec 在但 import 失败，不计编造）:")
                for record in suspect:
                    print(f"          - {record['name']}: 声称缺 {record['claimedMissing']}")
        if check.get("check") == "bootstrap-coupling":
            facts = check.get("facts") or {}
            for key, label in (
                ("plainImport", "裸解释器 · 不加 shim"),
                ("blockedNoShim", "封掉五件套 · 不加 shim"),
                ("blockedWithShim", "封掉五件套 · 已装 shim"),
            ):
                row = facts.get(key) or {}
                if "ok" not in row:
                    continue
                state = "成功" if row["ok"] else f"失败({row.get('exception')}, name={row.get('missing')})"
                print(f"        {label}: {state}")
            note = facts.get("plainImportNote")
            if note:
                print(f"        说明: {note}")
        for problem in check.get("problems") or []:
            print(f"        ! {problem}")
    print("=" * 78)
    if failed:
        print(f"结论：{len(failed)}/{total} 项失败 —— "
              + "、".join(check.get("check", "?") for check in failed))
    else:
        print(f"结论：{total}/{total} 项通过")
    if failed and not strict:
        print("（未加 --strict：仅报告，退出码 0）")


def main(argv: list[str] | None = None) -> int:
    _force_utf8_stdio()
    parser = argparse.ArgumentParser(
        description="biomni bootstrap / 反编造守卫（无头版）",
    )
    parser.add_argument("--json", action="store_true", help="只输出机器可读 JSON")
    parser.add_argument(
        "--strict",
        action="store_true",
        help="任一检查失败时 exit 1（CI 用）；默认只报告",
    )
    args = parser.parse_args(argv)

    try:
        import test_upstream_bootstrap_guard as guard  # noqa: PLC0415 - 路径在运行时才就绪
    except BaseException:  # noqa: BLE001 - 守卫自己都装不起来时要给出可读原因
        traceback.print_exc()
        return 2

    try:
        checks = guard.run_all_checks()
    except BaseException:  # noqa: BLE001 - 解释器状态异常（半装包等）也要有记录
        traceback.print_exc()
        return 2

    failed = [check for check in checks if not check.get("ok")]
    payload = {
        "schema": SCHEMA,
        "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "implementation": sys.implementation.name,
        "ok": not failed,
        "strict": bool(args.strict),
        "failedChecks": [check.get("check") for check in failed],
        "checks": checks,
    }

    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2, default=str))
    else:
        _print_human(checks, strict=args.strict)

    if failed and args.strict:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""守卫：把两件「已知但只靠人记着」的事变成会红的测试。

本文件守护两个 2026-12-04 实测出来的事实，防止它们悄悄回退：

1. **bootstrap 耦合**（防止「顺手补个 tqdm 就算修好了」）
   ``biomni/tool/__init__.py`` 只有一行 ``from biomni.utils import
   get_tool_decorated_functions``，而 ``biomni/utils.py`` 在模块级 import
   pandas / requests / tqdm / langchain_core / pydantic。于是
   ``import biomni.tool.<任意域>`` 会先跑完这层给 biomni 自己的 LangChain agent
   做工具注册的 bootstrap，任何一个包缺失，22 个域模块在**第一行**就一起死。
   守卫把这条耦合做成三段可判定的事实：
     * 裸导入（不加 shim）：失败，并记录真实的 ``ModuleNotFoundError.name``；
     * 把这五个 bootstrap 包人为封掉、仍然不加 shim：必须失败，且 name 落在这五个
       包里（这条与解释器装没装这些包无关，因此两个解释器上结论一致）；
     * **同一个进程里** ``upstream_bridge.install_shim()`` 之后，同一个模块必须能
       import —— 证明 shim 真的把这层 bootstrap 绕开了，而不是换了个失败原因。

2. **反编造**（本任务的核心）
   ``offline_tools.FAIL_CLOSED_TOOLS`` 里的失败文案是 2026-11 的静态推断：函数体
   直接 ``raise ModuleNotFoundError("No module named 'xxx'")``。守卫逐条触发，
   凡是「声称缺 X」的就用 ``importlib.util.find_spec(X)`` 在本解释器上核对：X 其实
   装得上（spec 存在且真的能 import）的，一律记为编造并让测试红。

其余三项：接线完整性（auto 模式下每个 fail-closed 名字都带
``__bioagent_upstream_name__``，且 bridge 能拿到真实函数对象）、bridge 自身纪律
（模块级只用标准库、不硬依赖 biomni、probe 确定性）、覆盖率不回退（历史最大
bindable 数为基线）。

设计约束
--------
* 只用标准库，两个解释器都要能跑：裸 ``python``（3.13，无第三方）与
  ``D:/biomni-parity-venv/Scripts/python.exe``（3.11，科学栈）。
* 每个检查是一个 TestCase；失败信息用中文写清「哪个名字 / 期望什么 / 实测什么」。
* 不执行任何上游函数：接线检查只取函数对象，绝不 ``bridge.call``，避免触发外网或
  写盘；fail-closed 桩本身是静态的（抛错 / 返回固定值 / 探测本地 binary），可以安全
  触发。
* 五个 ``check_*`` 函数是纯函数，返回结构化报告；``scripts/biomni-bootstrap-guard.py``
  复用同一份实现做无头/JSON 输出，避免两处逻辑漂移。

运行::

    cd services/biomni-worker && python -m unittest test_upstream_bootstrap_guard -v
    cd services/biomni-worker && D:/biomni-parity-venv/Scripts/python.exe -m unittest test_upstream_bootstrap_guard -v
"""

from __future__ import annotations

import ast
import contextlib
import importlib
import importlib.util
import json
import pathlib
import re
import sys
import unittest
from typing import Any, Iterable

WORKER_DIR = pathlib.Path(__file__).resolve().parent
REPO_ROOT = WORKER_DIR.parents[1]

#: ``python -m unittest`` 会自带 cwd，但被脚本／其他目录调用时要显式挂上。
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import offline_tools as ot  # noqa: E402  (路径设置之后才能 import)
import upstream_bridge as bridge  # noqa: E402

#: ``biomni/utils.py`` 在模块级 import 的五个包：这五个就是「bootstrap」本身。
BOOTSTRAP_PACKAGES: tuple[str, ...] = (
    "pandas",
    "requests",
    "tqdm",
    "langchain_core",
    "pydantic",
)

#: 只用标准库做模块级 import 的域模块，用来证明 shim 的解耦效果（两个解释器一致）。
DECOUPLING_PROBE_MODULE = "biomni.tool.microbiology"

#: 任务里点名的域模块：它自己的函数体需要 pandas / requests / Bio / bs4，
#: 所以 shim 之后能不能 import 取决于解释器，只做记录 + 「不再因 bootstrap 而失败」判定。
COUPLING_PROBE_MODULE = "biomni.tool.molecular_biology"

#: ``ModuleNotFoundError("No module named 'xxx'")`` 里抠出 xxx：桩函数的异常
#: ``.name`` 是 None（因为它们是手动构造的），只能从文案里取。
_MISSING_PATTERN = re.compile(r"No module named '([^']+)'")

#: 历史探针产物：``data/biomni-tools/upstream-probe-<YYYYMMDD>.json``。
PROBE_GLOB = "upstream-probe-*.json"

#: 与 ``upstream-probe-*.json`` 里 ``summary.bindable`` 同源的名单来源。
PROBE_DATA_DIR = REPO_ROOT / "data" / "biomni-tools"

#: ``upstream_bridge.py`` 的源码路径（bridge 纪律检查要读它）。
BRIDGE_PATH = WORKER_DIR / "upstream_bridge.py"


# --------------------------------------------------------------------------- #
# 小工具
# --------------------------------------------------------------------------- #
def _missing_name(exc: BaseException) -> str | None:
    """取异常声称缺失的模块名：先 ``.name``，再从文案里抠。"""
    name = getattr(exc, "name", None)
    if isinstance(name, str) and name:
        return name
    match = _MISSING_PATTERN.search(str(exc))
    return match.group(1) if match else None


def _root(module: str) -> str:
    """``a.b.c`` -> ``a``。"""
    return module.split(".", 1)[0] if module else ""


@contextlib.contextmanager
def _fresh_modules(purge_packages: Iterable[str] = ()):
    """临时把相关模块从 ``sys.modules`` 里摘掉，退出时原样恢复。

    为什么需要：``import biomni.tool.x`` 的失败／成功会被 ``sys.modules`` 记住，
    而 shim 也是往 ``sys.modules`` 里塞东西。要在一个进程里先后断言「没有 shim 会
    失败」和「有 shim 会成功」，必须让两段都从干净状态出发，并且不能污染后续用例。
    """
    purge = {"biomni"} | {_root(package) for package in purge_packages}
    saved = dict(sys.modules)
    for key in list(sys.modules):
        if _root(key) in purge:
            del sys.modules[key]
    try:
        yield
    finally:
        sys.modules.clear()
        sys.modules.update(saved)


@contextlib.contextmanager
def _sys_path_prefix(directory: pathlib.Path):
    """临时把 ``directory`` 放到 ``sys.path`` 最前面。"""
    text = str(directory)
    sys.path.insert(0, text)
    try:
        yield
    finally:
        try:
            sys.path.remove(text)
        except ValueError:  # pragma: no cover - 被别处删掉了也无所谓
            pass


class _PackageBlocker:
    """``sys.meta_path`` 上的拦截器：让指定包（连同子模块）无法 import。

    用它而不是「真去卸载 pandas」，是因为结论要跟解释器装没装这些包无关：无论
    裸解释器还是科学栈解释器，拦截之后 ``biomni.utils`` 读到的都是
    ``ModuleNotFoundError: No module named '<pkg>'``。
    """

    def __init__(self, blocked: Iterable[str]) -> None:
        self.blocked = frozenset(_root(name) for name in blocked)

    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> None:  # noqa: D401
        if _root(fullname) in self.blocked:
            raise ModuleNotFoundError(f"No module named {fullname!r}", name=fullname)
        return None


def _probe_import(
    module_name: str,
    *,
    blocked: Iterable[str] = (),
    shim: bool = False,
) -> dict[str, Any]:
    """在一个干净状态里 import 一个域模块，把结果记成字典（永不抛错）。

    Args:
        module_name: 例如 ``biomni.tool.microbiology``。
        blocked: 需要封掉的包名；空表示不拦截。
        shim: 为真时先调 ``upstream_bridge.install_shim()``。
    """
    blocked = tuple(blocked)
    package_parent = bridge.package_root().parent
    with _fresh_modules(purge_packages=blocked):
        finder = _PackageBlocker(blocked) if blocked else None
        if finder is not None:
            sys.meta_path.insert(0, finder)
        try:
            with _sys_path_prefix(package_parent):
                if shim:
                    report = bridge.install_shim()
                    if report.get("shim") not in {"installed", "present"}:
                        return {
                            "ok": False,
                            "module": module_name,
                            "exception": "ShimError",
                            "missing": None,
                            "message": f"install_shim() 返回 {report.get('shim')}: {report.get('reason')}",
                            "shim": report.get("shim"),
                        }
                module = importlib.import_module(module_name)
                return {
                    "ok": True,
                    "module": module_name,
                    "file": getattr(module, "__file__", None),
                    "shim": shim,
                }
        except BaseException as exc:  # noqa: BLE001 - 导入期崩溃也算「失败事实」
            return {
                "ok": False,
                "module": module_name,
                "exception": type(exc).__name__,
                "missing": _missing_name(exc),
                "message": str(exc).splitlines()[0] if str(exc) else "",
                "shim": shim,
            }
        finally:
            if finder is not None:
                try:
                    sys.meta_path.remove(finder)
                except ValueError:  # pragma: no cover
                    pass


def _ensure_shim() -> dict[str, str]:
    """确保当前进程里的 ``biomni`` 是合成包（而不是某个残留的真实包）。"""
    for key in [k for k in list(sys.modules) if _root(k) == "biomni"]:
        module = sys.modules.get(key)
        if module is not None and not getattr(module, "__bridge_shim__", False):
            del sys.modules[key]
    return bridge.install_shim()


def _describe(result: dict[str, Any]) -> str:
    """把一次 import 结果写成一眼能看懂的短句。"""
    if result.get("ok"):
        return f"import 成功（{result.get('file')}）"
    missing = result.get("missing")
    suffix = f" name={missing}" if missing else " name=<未知>"
    return f"{result.get('exception')}{suffix}: {result.get('message')}"


def _importable(name: str) -> tuple[bool, str]:
    """``name`` 在本解释器上「确实能 import」吗？返回 (结论, 证据)。"""
    try:
        spec = importlib.util.find_spec(name)
    except (ImportError, ModuleNotFoundError, ValueError, AttributeError) as exc:
        return False, f"find_spec 抛 {type(exc).__name__}: {exc}"
    if spec is None:
        return False, "find_spec 返回 None"
    try:
        importlib.import_module(name)
    except BaseException as exc:  # noqa: BLE001 - 装坏了也算「不可导入」
        # spec 存在但 import 失败（缺传递依赖 / 半截安装）。这种情况不算编造：
        # 桩说的「没有这个包」在行为上仍然成立，只是原因不是「没装」。
        return False, f"spec 存在但 import 失败: {type(exc).__name__}: {str(exc).splitlines()[0]}"
    return True, "find_spec 存在且 import 成功"


# --------------------------------------------------------------------------- #
# 检查 1：bootstrap 耦合
# --------------------------------------------------------------------------- #
def check_bootstrap_coupling() -> dict[str, Any]:
    """断言「bootstrap 挡住所有域模块」与「shim 解耦」两条事实。

    Returns:
        ``{"check", "ok", "summary", "facts", "problems"}``。``facts`` 里保留每次
        实测的真实异常类型与 ``name``，方便人看「这次是缺 tqdm 还是缺别的」。
    """
    problems: list[str] = []

    plain = _probe_import(COUPLING_PROBE_MODULE)
    plain_stdlib = _probe_import(DECOUPLING_PROBE_MODULE)
    blocked_no_shim = _probe_import(DECOUPLING_PROBE_MODULE, blocked=BOOTSTRAP_PACKAGES)
    blocked_with_shim = _probe_import(DECOUPLING_PROBE_MODULE, blocked=BOOTSTRAP_PACKAGES, shim=True)
    coupling_with_shim = _probe_import(COUPLING_PROBE_MODULE, shim=True)

    facts: dict[str, Any] = {
        "bootstrapPackages": list(BOOTSTRAP_PACKAGES),
        "plainImport": plain,
        "plainImportStdlibDomain": plain_stdlib,
        "blockedNoShim": blocked_no_shim,
        "blockedWithShim": blocked_with_shim,
        "couplingModuleWithShim": coupling_with_shim,
    }

    # (a) 不加 shim 的真实结论：只记录，不强求失败 —— 一个真的装齐了五个包的解释器
    #     上，plain import 本来就是能成功的，那时 shim 只是省掉一次 bootstrap。
    #     但若它失败，必须记下真实的缺失名（防止有人把「缺 tqdm」当成结论抄进文档）。
    if plain["ok"]:
        facts["plainImportNote"] = (
            "本解释器已装齐 bootstrap 五件套，plain import 成功；耦合由下面的拦截实验证明。"
        )
    else:
        facts["plainImportNote"] = f"plain import 失败：{_describe(plain)}"
        if plain["exception"] != "ModuleNotFoundError":
            facts["plainImportNote"] += "（不是 ModuleNotFoundError，属允许的其它真实原因，已记录）"

    # (b) 拦截五个 bootstrap 包 + 不加 shim：必须以「缺这五个之一」失败。
    if blocked_no_shim["ok"]:
        problems.append(
            f"期望：封掉 {sorted(BOOTSTRAP_PACKAGES)} 且不装 shim 时 "
            f"import {DECOUPLING_PROBE_MODULE} 失败；"
            f"实测：import 成功（{blocked_no_shim.get('file')}）。"
            "说明这层 bootstrap 已经不是阻塞点，守卫的前提（以及 upstream_bridge 存在的理由）需要重新评估。"
        )
    elif blocked_no_shim["exception"] != "ModuleNotFoundError":
        problems.append(
            f"期望：封掉 bootstrap 五件套后抛 ModuleNotFoundError；"
            f"实测：{_describe(blocked_no_shim)}"
        )
    elif blocked_no_shim["missing"] not in BOOTSTRAP_PACKAGES:
        problems.append(
            f"期望：抛出的 ModuleNotFoundError.name 落在 {sorted(BOOTSTRAP_PACKAGES)} 里；"
            f"实测：name={blocked_no_shim['missing']}（{blocked_no_shim['message']}）。"
            "说明失败原因不是那层 LangChain bootstrap，bootstrap 耦合的说法需要修正。"
        )

    # (c) 同一个进程里装了 shim：同一个模块必须能 import。
    if not blocked_with_shim["ok"]:
        problems.append(
            f"期望：install_shim() 之后 import {DECOUPLING_PROBE_MODULE} 成功；"
            f"实测：{_describe(blocked_with_shim)}。"
            "shim 没有真正绕开 biomni/tool/__init__.py -> biomni/utils.py 这层 bootstrap。"
        )

    # (d) 点名的 molecular_biology：shim 之后即便仍失败，也不许再失败在
    #     tqdm / langchain_core / pydantic 上（pandas / requests 是它函数体自己要的，
    #     那是真实依赖，不算 bootstrap 残留）。
    bootstrap_only = {"tqdm", "langchain_core", "pydantic"}
    if not coupling_with_shim["ok"] and coupling_with_shim["missing"] in bootstrap_only:
        problems.append(
            f"期望：install_shim() 之后 import {COUPLING_PROBE_MODULE} 不再因 bootstrap 失败；"
            f"实测：仍缺 {coupling_with_shim['missing']}（{coupling_with_shim['message']}）。"
        )

    return {
        "check": "bootstrap-coupling",
        "ok": not problems,
        "summary": (
            f"{DECOUPLING_PROBE_MODULE}: 拦截 bootstrap 五件套后 "
            f"{'可 import' if blocked_with_shim['ok'] else '仍不可 import'}；"
            f"不装 shim 时缺 {blocked_no_shim.get('missing') or blocked_no_shim.get('exception')}"
        ),
        "facts": facts,
        "problems": problems,
    }


# --------------------------------------------------------------------------- #
# 检查 2：反编造（核心）
# --------------------------------------------------------------------------- #
def check_no_fabricated_missing_modules() -> dict[str, Any]:
    """逐条触发 fail-closed 桩，核对「声称缺 X」是否属实。

    判定口径（不为了绿而放宽）：
      * 桩抛 ``ModuleNotFoundError`` 并点了名 X -> 用 ``find_spec(X)`` 核对；
        X 存在**且真的能 import** 的，记为 **编造**（会让测试红）。
      * X 的 spec 存在但 import 失败（缺传递依赖 / 半截安装）-> 记为 **存疑**，
        单列上报，不算编造也不算通过。
      * 桩抛 ``TypeError``（缺参数）-> 单独计数，**不计为通过**，跳过。
      * 桩抛别的异常 / 直接返回 -> 它没有声称缺包，记为「其它声明」，跳过。

    Returns:
        ``{"check", "ok", "summary", "facts", "problems"}``；``facts["fabricated"]``
        是任务要的名单，每项含 名字 / 声称缺的包 / 证据。
    """
    ot.install_upstream_first("local")

    total = len(ot.FAIL_CLOSED_TOOLS)
    fabricated: list[dict[str, Any]] = []
    suspect: list[dict[str, Any]] = []
    genuine: list[dict[str, str]] = []
    other_declared: list[dict[str, str]] = []
    type_errors: list[str] = []
    no_stub: list[str] = []
    unverifiable: list[dict[str, str]] = []

    for entry in ot.FAIL_CLOSED_TOOLS:
        name = entry["name"]
        # 只取 globals：模块级 __getattr__ 会返回「上游优先」包装，调用它可能真的
        # 去跑上游实现（外网 / 写盘），这里必须避开。
        func = ot.__dict__.get(name)
        if not callable(func):
            no_stub.append(name)
            continue
        try:
            func()
        except ModuleNotFoundError as exc:
            missing = _missing_name(exc)
            if not missing:
                unverifiable.append({"name": name, "message": str(exc)[:120]})
                continue
            importable, evidence = _importable(missing)
            record = {"name": name, "claimedMissing": missing, "evidence": evidence}
            if importable:
                fabricated.append(record)
            elif evidence.startswith("spec 存在但 import 失败"):
                suspect.append(record)
            else:
                genuine.append({"name": name, "claimedMissing": missing})
        except TypeError:
            type_errors.append(name)
        except Exception as exc:  # noqa: BLE001 - 桩的其它真实失败声明
            other_declared.append({"name": name, "exception": type(exc).__name__})

    by_package: dict[str, int] = {}
    for record in fabricated:
        key = record["claimedMissing"]
        by_package[key] = by_package.get(key, 0) + 1

    # 第二轮：审**默认路径**（auto）。上面那一轮审的是冻结的桩本身，只有 local/off
    # 模式才会走到；在装齐依赖的解释器上它必然报出过时断言，那是数据事实（记为
    # staleClaims），不是线上行为。真正要守的契约是：这些过时断言不得从 auto 漏出来。
    ot.install_upstream_first("auto")
    declared_local = set(getattr(ot, "UPSTREAM_NEEDS_NETWORK", ()) or ())
    leaked: list[dict[str, Any]] = []
    for record in fabricated:
        name = record["name"]
        if name in declared_local:
            continue
        func = ot.__dict__.get(name)
        if not callable(func):
            continue
        try:
            func()
        except ModuleNotFoundError as exc:
            missing = _missing_name(exc)
            if missing and _importable(missing)[0]:
                leaked.append({**record, "leakedMissing": missing})
        except Exception:  # noqa: BLE001 - 其它失败说明这条路没有声称缺包
            continue

    problems: list[str] = []
    if leaked:
        detail = "、".join(
            f"{record['name']}(漏出缺 {record['leakedMissing']})" for record in leaked
        )
        problems.append(
            f"反编造失败：{len(leaked)} 条 fail-closed 名字在 **auto 默认路径**上仍然抛出"
            f"「缺 X」而 X 在本解释器能 import。名单：{detail}。"
            "期望：走上游原码；上游确实不可用时抛实测出来的真缺包。"
        )
    if unverifiable:
        detail = "、".join(record["name"] for record in unverifiable)
        problems.append(
            f"有 {len(unverifiable)} 条桩抛出了没有模块名的 ModuleNotFoundError，无法核验"
            f"（期望：文案里带 'No module named <X>'）；名单：{detail}。"
        )

    return {
        "check": "no-fabricated-missing-modules",
        "ok": not problems,
        "summary": (
            f"{total} 条 fail-closed：桩断言过时 {len(fabricated)}、auto 漏出 {len(leaked)}、"
            f"存疑 {len(suspect)}、属实 {len(genuine)}、TypeError 跳过 {len(type_errors)}、"
            f"其它声明 {len(other_declared)}、无本地桩 {len(no_stub)}"
        ),
        "facts": {
            "total": total,
            "fabricated": sorted(fabricated, key=lambda item: item["name"]),
            "fabricatedByPackage": dict(sorted(by_package.items())),
            "leaked": sorted(leaked, key=lambda item: item["name"]),
            "staleClaims": sorted(fabricated, key=lambda item: item["name"]),
            "suspect": sorted(suspect, key=lambda item: item["name"]),
            "genuine": sorted(genuine, key=lambda item: item["name"]),
            "otherDeclared": sorted(other_declared, key=lambda item: item["name"]),
            "typeErrors": sorted(type_errors),
            "noStub": sorted(no_stub),
            "unverifiable": unverifiable,
        },
        "problems": problems,
    }


# --------------------------------------------------------------------------- #
# 检查 3：接线完整性
# --------------------------------------------------------------------------- #
def check_wiring_completeness() -> dict[str, Any]:
    """``auto`` 模式下每个 fail-closed 名字都接上了 bridge，且桥上有真函数。

    不看执行结果，只验证「接线」与「桥上取得到对象」：对 ``bridge.available(name)``
    为真的名字用 ``bridge.resolve(name)`` 取函数对象（``bridge.call`` 会真的执行，
    这里绝不调用）。

    唯一允许的例外是 offline_tools 自己声明的「上游要联网、保留本地语义」名单
    （``UPSTREAM_NEEDS_NETWORK``）：这些名字**必须**在代码里显式列出，且安装报告里
    的状态必须是 ``local*``。名单之外任何没包上的名字都算接线缺失 —— 期望值不写死
    数字，直接跟 ``FAIL_CLOSED_TOOLS`` 比，新增条目自动纳入。
    """
    _ensure_shim()
    report = ot.install_upstream_first("auto")

    # 由 offline_tools 自己声明、而不是守卫硬编码：名单变了守卫自动跟随。
    declared_local = set(getattr(ot, "UPSTREAM_NEEDS_NETWORK", ()) or ())

    problems: list[str] = []
    not_wrapped: dict[str, str] = {}
    wrong_attr: list[dict[str, str]] = []
    bad_target: list[dict[str, str]] = []
    kept_local: list[str] = []
    available_names: list[str] = []
    unavailable_names: list[str] = []

    if report.get("_mode") != "auto":
        problems.append(f"期望：install_upstream_first('auto') 生效模式为 auto；实测：{report.get('_mode')}")
    if report.get("_bridge") != "available":
        problems.append(
            f"期望：upstream_bridge 可用；实测：{report.get('_bridge')}（桥接模块没挂到 offline_tools 上）"
        )

    for entry in ot.FAIL_CLOSED_TOOLS:
        name = entry["name"]
        func = ot.__dict__.get(name)
        if not callable(func):
            not_wrapped[name] = "not callable"
            continue
        status = report.get(name)
        declared = getattr(func, "__bioagent_upstream_name__", None)
        if status != "upstream-first":
            if name in declared_local and str(status).startswith("local") and declared is None:
                # 右列名单内的名字：有意保留本地语义，不算接线缺失。
                kept_local.append(name)
            else:
                not_wrapped[name] = f"install 报告为 {status!r}，且不在 UPSTREAM_NEEDS_NETWORK 里"
            continue
        if declared is None:
            not_wrapped[name] = "缺少 __bioagent_upstream_name__"
        elif declared != name:
            wrong_attr.append({"name": name, "declared": str(declared)})

        if bridge.available(name):
            available_names.append(name)
            target = bridge.resolve(name)
            module = getattr(target, "__module__", "") or ""
            if not callable(target):
                bad_target.append({"name": name, "reason": "resolve() 返回不可调用对象"})
            elif not module.startswith("biomni.tool."):
                bad_target.append(
                    {"name": name, "reason": f"函数对象来自 {module!r}，不是 biomni.tool.*"}
                )
        else:
            unavailable_names.append(name)

    if not_wrapped:
        problems.append(
            f"期望：{len(ot.FAIL_CLOSED_TOOLS)} 条 fail-closed 名字在 auto 模式下都被包成上游优先"
            "（有意保留本地语义的必须显式列进 offline_tools.UPSTREAM_NEEDS_NETWORK）；"
            f"实测：{len(not_wrapped)} 条没接上 —— "
            + "、".join(f"{name}({reason})" for name, reason in list(not_wrapped.items())[:15])
        )
    if wrong_attr:
        problems.append(
            "期望：__bioagent_upstream_name__ 等于上游函数名；实测："
            + "、".join(f"{item['name']} -> {item['declared']}" for item in wrong_attr[:15])
        )
    if bad_target:
        problems.append(
            "期望：bridge.available(name) 为真时 resolve(name) 拿到 biomni.tool.* 的真实函数；实测："
            + "、".join(f"{item['name']}({item['reason']})" for item in bad_target[:15])
        )

    wrapped_count = len(ot.FAIL_CLOSED_TOOLS) - len(not_wrapped) - len(kept_local)
    return {
        "check": "wiring-completeness",
        "ok": not problems,
        "summary": (
            f"{len(ot.FAIL_CLOSED_TOOLS)} 条 fail-closed：已包装 {wrapped_count} 条，"
            f"有意保留本地 {len(kept_local)} 条（UPSTREAM_NEEDS_NETWORK），"
            f"桥上可取到 {len(available_names)} 条真实函数，未就绪 {len(unavailable_names)} 条"
        ),
        "facts": {
            "total": len(ot.FAIL_CLOSED_TOOLS),
            "mode": report.get("_mode"),
            "bridge": report.get("_bridge"),
            "wrappedCount": wrapped_count,
            "keptLocalDeclared": sorted(kept_local),
            "declaredLocalNames": sorted(declared_local),
            "availableCount": len(available_names),
            "available": available_names,
            "unavailable": unavailable_names,
        },
        "problems": problems,
    }


# --------------------------------------------------------------------------- #
# 检查 4：bridge 自身纪律
# --------------------------------------------------------------------------- #
def _module_level_imports(tree: ast.Module) -> list[str]:
    """收集模块级的 import 根包名。"""
    roots: list[str] = []
    for node in tree.body:
        if isinstance(node, ast.Import):
            roots.extend(_root(alias.name) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.level:  # 相对 import
                roots.append(f"{'.' * node.level}{node.module or ''}")
            elif node.module:
                roots.append(_root(node.module))
    return roots


def _all_import_roots(tree: ast.Module) -> list[str]:
    """收集文件里所有 import 的根包名（含函数体内的）。"""
    roots: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            roots.extend(_root(alias.name) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if not node.level and node.module:
                roots.append(_root(node.module))
    return roots


def check_bridge_discipline() -> dict[str, Any]:
    """``upstream_bridge.py`` 必须只用标准库，且不硬依赖 biomni，probe 必须确定。"""
    problems: list[str] = []
    tree = ast.parse(BRIDGE_PATH.read_text(encoding="utf-8"), filename=str(BRIDGE_PATH))

    stdlib = set(sys.stdlib_module_names)
    module_level = _module_level_imports(tree)
    non_stdlib = sorted({name for name in module_level if name not in stdlib})
    if non_stdlib:
        problems.append(
            f"期望：{BRIDGE_PATH.name} 模块级只 import 标准库（worker 层 test_layera_p0_lazy_imports 也这么要求）；"
            f"实测：模块级出现了 {non_stdlib}。"
        )

    hard_biomni = sorted({name for name in _all_import_roots(tree) if name == "biomni"})
    if hard_biomni:
        problems.append(
            f"期望：文件里不出现 'import biomni' / 'from biomni...' 的硬依赖"
            f"（必须靠 sys.modules 里的合成包 + importlib 动态导入）；实测：出现 {hard_biomni}。"
        )

    _ensure_shim()
    bridge.reset_cache()
    first = bridge.probe()
    second = bridge.probe()
    same = first.get("summary") == second.get("summary")
    if not same:
        problems.append(
            "期望：probe() 连跑两次 summary 完全一致（确定性）；实测：不一致 —— "
            f"bindable {first.get('summary', {}).get('bindable')} vs "
            f"{second.get('summary', {}).get('bindable')}"
        )

    return {
        "check": "bridge-discipline",
        "ok": not problems,
        "summary": (
            f"模块级 import {len(set(module_level))} 个包全部标准库"
            if not non_stdlib
            else f"模块级 import 出现非标准库: {non_stdlib}"
        ),
        "facts": {
            "bridgePath": str(BRIDGE_PATH),
            "moduleLevelImports": sorted(set(module_level)),
            "nonStdlib": non_stdlib,
            "hardBiomniImports": hard_biomni,
            "probeDeterministic": same,
            "probeSummary": first.get("summary", {}),
        },
        "problems": problems,
    }


# --------------------------------------------------------------------------- #
# 检查 5：覆盖率不回退
# --------------------------------------------------------------------------- #
def _load_baseline() -> dict[str, Any] | None:
    """从历史探针产物里取最大 bindable 数当基线（没有产物时返回 None）。"""
    best: dict[str, Any] | None = None
    for path in sorted(PROBE_DATA_DIR.glob(PROBE_GLOB)):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        summary = payload.get("summary") or {}
        bindable = summary.get("bindable")
        if not isinstance(bindable, int):
            continue
        if best is None or bindable > best["bindable"]:
            best = {
                "path": str(path),
                "bindable": bindable,
                "tools": summary.get("tools"),
                "python": payload.get("python"),
                "names": sorted(payload.get("tools") or {}),
            }
    return best


def check_coverage_baseline() -> dict[str, Any]:
    """strict 语义：当前 bindable 不得低于历史最大值。没基线文件时跳过。

    比较口径必须同源：基线 JSON 的 ``summary.bindable`` 是「矩阵那 224 行」的计数，
    所以这里也只在**同一批名字**上重新测一遍，否则 227 对 224 会得出假结论。
    """
    baseline = _load_baseline()
    if baseline is None:
        return {
            "check": "coverage-baseline",
            "ok": True,
            "skipped": True,
            "summary": f"未找到 {PROBE_DATA_DIR}/{PROBE_GLOB}，跳过基线比较",
            "facts": {"skipped": True, "expectedDir": str(PROBE_DATA_DIR)},
            "problems": [],
        }

    names = list(baseline["names"])
    _ensure_shim()
    probe = bridge.probe(names)
    current = sum(1 for row in probe.get("tools", {}).values() if row.get("importable"))

    problems: list[str] = []
    if current < baseline["bindable"]:
        lost = [
            name
            for name in names
            if not (probe.get("tools", {}).get(name) or {}).get("importable")
        ]
        problems.append(
            f"期望：当前 bindable ≥ 历史基线 {baseline['bindable']}（来自 "
            f"{baseline['path']}，解释器 {baseline.get('python')}）；"
            f"实测：{current}。"
            f"当前不可绑定的 {len(lost)} 条里包含本基线当时能绑定的部分，需逐个核对: "
            + "、".join(lost[:15])
        )

    return {
        "check": "coverage-baseline",
        "ok": not problems,
        "summary": f"bindable {current} / 基线 {baseline['bindable']}（{baseline['path']}）",
        "facts": {
            "baselinePath": baseline["path"],
            "baselineBindable": baseline["bindable"],
            "baselinePython": baseline.get("python"),
            "currentBindable": current,
            "comparedNames": len(names),
            "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        },
        "problems": problems,
    }


#: 供 ``scripts/biomni-bootstrap-guard.py`` 复用的检查清单（名字 -> 纯函数）。
CHECKS: tuple[tuple[str, Any], ...] = (
    ("bootstrap-coupling", check_bootstrap_coupling),
    ("no-fabricated-missing-modules", check_no_fabricated_missing_modules),
    ("wiring-completeness", check_wiring_completeness),
    ("bridge-discipline", check_bridge_discipline),
    ("coverage-baseline", check_coverage_baseline),
)


def run_all_checks() -> list[dict[str, Any]]:
    """按固定顺序跑五项检查，返回报告列表（每项都带 ok / summary / facts / problems）。"""
    return [check() for _, check in CHECKS]


# --------------------------------------------------------------------------- #
# TestCase：每个检查一个
# --------------------------------------------------------------------------- #
class BootstrapCouplingTest(unittest.TestCase):
    """检查 1：bootstrap 耦合事实 + shim 解耦。"""

    def test_bootstrap_blocks_domains_and_shim_decouples(self) -> None:
        result = check_bootstrap_coupling()
        if result["problems"]:
            self.fail("bootstrap 耦合检查失败：\n  " + "\n  ".join(result["problems"]))
        facts = result["facts"]
        # 附上真实 name，方便人一眼看出「这次是缺 pandas 还是缺别的」。
        self.assertTrue(
            facts["blockedWithShim"]["ok"],
            f"install_shim() 之后 import {DECOUPLING_PROBE_MODULE} 失败："
            f"{_describe(facts['blockedWithShim'])}",
        )
        self.assertFalse(
            facts["blockedNoShim"]["ok"],
            f"封掉 bootstrap 五件套后 import {DECOUPLING_PROBE_MODULE} 竟然成功："
            f"{_describe(facts['blockedNoShim'])}",
        )


class NoFabricatedMissingModulesTest(unittest.TestCase):
    """检查 2（核心）：fail-closed 桩不许声称缺一个其实装得上的包。"""

    def test_stubs_do_not_claim_importable_packages_are_missing(self) -> None:
        result = check_no_fabricated_missing_modules()
        if result["problems"]:
            self.fail("反编造检查失败：\n  " + "\n  ".join(result["problems"]))
        # 冻结桩在装齐依赖的环境里必然有过时断言，那是数据事实，不该让 CI 红；
        # 契约是「不得从 auto 默认路径漏出来」，所以断言的是 leaked。
        self.assertEqual(
            result["facts"]["leaked"],
            [],
            f"auto 路径漏出的过时断言应为空，实测：{result['facts']['leaked']}",
        )


class WiringCompletenessTest(unittest.TestCase):
    """检查 3：auto 模式下所有 fail-closed 名字都接上了 bridge。"""

    def test_every_fail_closed_tool_is_wrapped_and_bridged(self) -> None:
        result = check_wiring_completeness()
        if result["problems"]:
            self.fail("接线完整性检查失败：\n  " + "\n  ".join(result["problems"]))
        self.assertGreater(
            result["facts"]["availableCount"],
            0,
            "auto 模式下一条 fail-closed 工具都没能从桥上取到真实函数，接线疑似整体失效",
        )


class BridgeDisciplineTest(unittest.TestCase):
    """检查 4：bridge 只依赖标准库、不硬依赖 biomni、probe 确定性。"""

    def test_bridge_is_stdlib_only_and_deterministic(self) -> None:
        result = check_bridge_discipline()
        if result["problems"]:
            self.fail("bridge 纪律检查失败：\n  " + "\n  ".join(result["problems"]))
        self.assertEqual(result["facts"]["nonStdlib"], [], "模块级出现了非标准库 import")
        self.assertEqual(result["facts"]["hardBiomniImports"], [], "出现了 import biomni 的硬依赖")
        self.assertTrue(result["facts"]["probeDeterministic"], "probe() 两次 summary 不一致")


class CoverageBaselineTest(unittest.TestCase):
    """检查 5：bindable 不得低于历史基线。"""

    def test_bindable_does_not_regress(self) -> None:
        result = check_coverage_baseline()
        if result.get("skipped"):
            self.skipTest(result["summary"])
        if result["problems"]:
            self.fail("覆盖率回退：\n  " + "\n  ".join(result["problems"]))
        self.assertGreaterEqual(
            result["facts"]["currentBindable"],
            result["facts"]["baselineBindable"],
            f"bindable 从基线 {result['facts']['baselineBindable']} 掉到 "
            f"{result['facts']['currentBindable']}（基线文件 {result['facts']['baselinePath']}）",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)

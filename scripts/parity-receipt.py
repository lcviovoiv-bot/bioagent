"""parity-receipt.py — 上游执行回执运行器（Phase 1 证据基建）

在**生产虚拟环境**里运行：
    /opt/biogenius/app/vendor/biogenius/.venv/bin/python scripts/parity-receipt.py --all

它做的事很单一：
  1. 读冻结的 golden 夹具 services/biomni-worker/offline_tools_vectors.json
     （provenance: 上游函数体在 pinned tree 上执行得到的 JSON 归一化返回）
  2. 从 upstream/biomni 加载**同名上游函数**
  3. 用夹具里的 args/kwargs 真实执行
  4. 把结果与冻结的 expected 逐例比对
  5. 写出回执：夹具哈希、输出哈希、环境指纹、逐例结果

回执不通过就不改状态。这是方案里 full 的唯一合法来源。

用法：
    parity-receipt.py --probe               # 只探测可导入性，产出依赖缺口表
    parity-receipt.py --tool align_sequences
    parity-receipt.py --all
    parity-receipt.py --all --out docs/biomni-parity/receipts
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import platform
import sys
import tempfile
import traceback
import types
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "services" / "biomni-worker" / "offline_tools_vectors.json"
UPSTREAM = ROOT / "upstream" / "biomni"
UPSTREAM_PKG = UPSTREAM / "biomni"
DEFAULT_OUT = ROOT / "docs" / "biomni-parity" / "receipts"

# database.py 顶层要这些库；缺的用 fail-fast 占位顶上。
STUB_CANDIDATES = [
    "Bio", "Bio.Blast", "Bio.Seq",
    "langchain_core", "langchain_core.messages",
    "langchain_core.language_models",
    "langchain_core.language_models.chat_models",
    "pandas",
    "biomni.llm",
]

TRACKED_PKGS = ["numpy", "scipy", "pandas", "matplotlib", "scikit-image", "networkx", "biopython", "requests", "beautifulsoup4", "Pillow"]


def sha256_text(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    h.update(p.read_bytes())
    return h.hexdigest()


def env_fingerprint() -> dict:
    from importlib.metadata import PackageNotFoundError, version
    pkgs = {}
    for name in TRACKED_PKGS:
        try:
            pkgs[name] = version(name)
        except PackageNotFoundError:
            pkgs[name] = None
        except Exception:
            pkgs[name] = "?"
    return {
        "python": sys.version.split()[0],
        "implementation": platform.python_implementation(),
        "platform": platform.platform(),
        "machine": platform.machine(),
        "packages": pkgs,
    }


def normalise(value):
    """把返回值规约成可 JSON 化、可跨环境比对的形态。"""
    if isinstance(value, dict):
        return {str(k): normalise(v) for k, v in value.items()}
    # namedtuple 必须先于通用 tuple 判断：夹具是按字段名存成 dict 的，
    # 压成 list 会让「结构相同、序列化不同」被误判成数值不一致。
    if isinstance(value, tuple) and hasattr(value, "_asdict"):
        return normalise(value._asdict())
    if isinstance(value, (list, tuple, set)):
        return [normalise(v) for v in value]
    if isinstance(value, Path):
        return str(value)
    # numpy 标量 / 数组
    mod = type(value).__module__
    if mod.startswith("numpy"):
        try:
            if hasattr(value, "tolist"):
                return normalise(value.tolist())
            if hasattr(value, "item"):
                return normalise(value.item())
        except Exception:
            pass
    if isinstance(value, float) and value != value:
        return "NaN"
    return value


def canon(value) -> str:
    return json.dumps(normalise(value), sort_keys=True, ensure_ascii=False, default=str)


def install_stubs(symbols: list[str]) -> None:
    """为缺失的库装 fail-fast 占位（不让 MagicMock 混进来）。"""
    sys.path.insert(0, str(ROOT / "scripts"))
    from parity_stub_failfast import install  # noqa: E402
    install(symbols)


def load_upstream_module(module_dotted: str):
    """按文件路径加载上游模块，绕过 biomni.tool.__init__ 的副作用。"""
    if str(UPSTREAM) not in sys.path:
        sys.path.insert(0, str(UPSTREAM))

    # 预注册包，避免执行 __init__ 时拉起 pandas / langchain
    for pkg_name, pkg_path in (("biomni", UPSTREAM_PKG), ("biomni.tool", UPSTREAM_PKG / "tool")):
        if pkg_name not in sys.modules:
            mod = types.ModuleType(pkg_name)
            mod.__path__ = [str(pkg_path)]
            sys.modules[pkg_name] = mod
            if "." in pkg_name:
                parent, child = pkg_name.rsplit(".", 1)
                setattr(sys.modules[parent], child, mod)

    if module_dotted in sys.modules:
        return sys.modules[module_dotted]

    rel = module_dotted.split(".")
    file_path = UPSTREAM_PKG.joinpath(*rel[1:]).with_suffix(".py")
    if not file_path.exists():
        raise FileNotFoundError(f"上游模块不存在: {file_path}")

    spec = importlib.util.spec_from_file_location(module_dotted, file_path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[module_dotted] = mod
    try:
        spec.loader.exec_module(mod)  # type: ignore[union-attr]
    except BaseException:
        # 关键：exec 失败后必须摘掉这个半成品模块。
        # 否则后续同模块的工具会拿到空壳，报出误导性的 AttributeError，
        # 把「缺 Bio 导致整模块导不进来」伪装成「上游没有这个函数」。
        sys.modules.pop(module_dotted, None)
        raise
    return mod


def resolve(vector: dict) -> tuple[str, str]:
    """从 'biomni.tool.database._format_query_results' 拆出模块与符号。"""
    dotted = vector["upstream"]
    module, symbol = dotted.rsplit(".", 1)
    return module, symbol


def probe(tools: dict[str, dict]) -> list[dict]:
    """逐个工具探测可导入性，产出依赖缺口表（不执行函数）。"""
    results = []
    for name, vec in sorted(tools.items()):
        module_dotted, symbol = resolve(vec)
        row = {"tool": name, "module": module_dotted, "symbol": symbol,
               "importable": False, "error": "", "missing_pkg": ""}
        try:
            load_upstream_module(module_dotted)
            row["importable"] = True
        except Exception as exc:  # noqa: BLE001
            msg = f"{type(exc).__name__}: {exc}"
            row["error"] = msg[:300]
            for pkg in ("numpy", "scipy", "pandas", "matplotlib", "skimage",
                        "networkx", "Bio", "langchain_core", "requests", "bs4", "PIL"):
                if pkg in msg:
                    row["missing_pkg"] = pkg
                    break
        results.append(row)
    return results


def install_frozen_clock(iso: str) -> str:
    """把 datetime.datetime 换成冻结时钟。

    上游不少工具在函数体内 `from datetime import datetime` 后调用 now()，
    直接改模块属性无效，必须替换 datetime 模块里的 datetime 类。
    """
    import datetime as _dt
    frozen = _dt.datetime.fromisoformat(iso)

    class FrozenDatetime(_dt.datetime):
        @classmethod
        def now(cls, tz=None):  # noqa: D102
            return cls.fromtimestamp(frozen.timestamp(), tz) if tz else cls.fromtimestamp(frozen.timestamp())

        @classmethod
        def utcnow(cls):  # noqa: D102
            return cls.fromtimestamp(frozen.timestamp(), _dt.timezone.utc).replace(tzinfo=None)

        @classmethod
        def today(cls):  # noqa: D102
            return cls.fromtimestamp(frozen.timestamp())

    _dt.datetime = FrozenDatetime  # type: ignore[misc]
    return frozen.isoformat()


def materialise_fixture(idx: int, fixture: dict) -> str:
    """按夹具声明在临时目录落地输入文件，返回该目录。

    夹具里 {path, content} 是上游函数读取的输入（如 fa_in/gc.csv、hp_fixture/hp.obo）。
    不落地就会得到 "Error loading ..."，把输入缺失误判成上游行为不一致。
    """
    tmp = tempfile.mkdtemp(prefix=f"parity-fx-{idx}-")
    rel = (fixture or {}).get("path") or ""
    target = Path(tmp) / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text((fixture or {}).get("content") or "", encoding="utf-8")
    return tmp


def restore_arg_types(value):
    """把 JSON 反序列化丢掉的类型还原回去（仅做无损还原），返回 (新值, 是否发生还原)。

    已证实的丢失点（见 E:/parity-plan-20261113/reports 的类型诊断）：
      - list[float] -> numpy.ndarray（上游按数组做算术，list 会 TypeError）
      - dict 的数字字符串键 -> float 键（JSON 只能存字符串键）

    发生还原的用例会逐条记入回执，便于审计。
    """
    import numpy as np

    if isinstance(value, list):
        if value and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in value):
            # 让 numpy 自行推断 dtype：整数列表保持整型，
            # 否则会被下游 isinstance/__index__ 判成浮点而报错。
            return np.asarray(value), True
        changed = False
        out = []
        for x in value:
            nx, c = restore_arg_types(x)
            changed = changed or c
            out.append(nx)
        return out, changed
    if isinstance(value, dict):
        keys_numeric = bool(value) and all(
            isinstance(k, str) and _looks_numeric(k) for k in value
        )
        changed = keys_numeric
        out = {}
        for k, v in value.items():
            nk = float(k) if (keys_numeric and _looks_numeric(k)) else k
            nv, c = restore_arg_types(v)
            changed = changed or c
            out[nk] = nv
        return out, changed
    return value, False


def _looks_numeric(s):
    try:
        float(s)
        return True
    except (TypeError, ValueError):
        return False


def run_tool(name: str, vector: dict, stub_symbols: list[str], freeze: str | None, seed: int | None,
             restore_types: bool = False, fn_override=None) -> dict:
    """Run one tool's frozen cases.

    ``fn_override`` lets the local checker run the *same* comparison against
    ``offline_tools.py`` instead of the upstream module. Keeping one runner for
    both sides is deliberate: two hand-written comparators drifted apart once
    already (expected_error, namedtuple shapes, fixture materialisation) and the
    divergence looked like a parity failure.
    """
    module_dotted, symbol = resolve(vector)
    receipt = {
        "schema": "bioagent.parity-receipt/v1",
        "tool": name,
        "upstream": vector["upstream"],
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "fixture": {"path": str(VECTORS.relative_to(ROOT)), "sha256": sha256_file(VECTORS)},
        "env": env_fingerprint(),
        "clock": None,
        "seed": seed,
        "status": "fail",
        "cases": [],
        "issues": [],
    }

    try:
        if freeze:
            receipt["clock"] = install_frozen_clock(freeze)
        if stub_symbols:
            install_stubs(stub_symbols)
        if fn_override is not None:
            fn = fn_override
        else:
            mod = load_upstream_module(module_dotted)
            fn = getattr(mod, symbol)
    except Exception as exc:  # noqa: BLE001
        receipt["status"] = "upstream_import_error"
        receipt["issues"].append(f"{type(exc).__name__}: {exc}")
        receipt["traceback"] = traceback.format_exc()[-1500:]
        return receipt

    passed = 0
    outputs = []
    for idx, case in enumerate(vector.get("cases", [])):
        args = case.get("args", [])
        kwargs = case.get("kwargs", {})
        expected = case.get("expected")
        exp_err = case.get("expected_error")
        item = {"index": idx, "ok": False}
        if exp_err:
            item["expectedError"] = exp_err
        else:
            item["expectedSha256"] = sha256_text(canon(expected))
        workdir = None
        cwd_before = os.getcwd()
        try:
            if case.get("fixture"):
                workdir = materialise_fixture(idx, case["fixture"])
                os.chdir(workdir)
            use_seed = case.get("seed", seed)
            if use_seed is not None:
                import random

                random.seed(use_seed)
                item["seed"] = use_seed
            # 先按原样调用；只有「明显失败」才做一次无损类型还原后重试。
            # 「明显失败」= 抛 TypeError，或返回以 Error 开头的字符串而夹具期望成功。
            # 不做无条件还原：那会把整数列表也变成浮点数组，
            # 触发 'numpy.float64' cannot be interpreted as an integer 之类的新错误。
            raw_failed = False
            try:
                actual = fn(*args, **kwargs)
                if (isinstance(actual, str) and actual.lstrip().startswith("Error")
                        and not str(expected).lstrip().startswith("Error")):
                    raw_failed = True
            except TypeError:
                raw_failed = True
            if raw_failed and restore_types and not exp_err:
                r_args, ch1 = restore_arg_types(args)
                r_kwargs, ch2 = restore_arg_types(kwargs)
                if ch1 or ch2:
                    args, kwargs = r_args, r_kwargs
                    item["argTypesRestored"] = "list->ndarray; numeric-str-dict-key->float"
                    receipt["issues"].append(
                        f"case{idx}: 原样调用失败，按无损规则还原参数类型后重试；vectors 需补 arg_types 标注")
                actual = fn(*args, **kwargs)
            if exp_err:
                item["actualPreview"] = canon(actual)[:200]
                receipt["issues"].append(
                    f"case{idx}: 夹具期望抛 {exp_err.get('type')}，实际正常返回"
                )
            else:
                outputs.append(normalise(actual))
                got = canon(actual)
                item["outputSha256"] = sha256_text(got)
                item["ok"] = got == canon(expected)
                if not item["ok"]:
                    item["actualPreview"] = got[:400]
                    item["expectedPreview"] = canon(expected)[:400]
                else:
                    passed += 1
        except Exception as exc:  # noqa: BLE001
            msg = f"{type(exc).__name__}: {exc}"
            if exp_err and type(exc).__name__ == exp_err.get("type"):
                needle = (exp_err.get("message") or "").strip()
                if not needle or needle in str(exc):
                    item["ok"] = True
                    item["error"] = msg[:300]
                    passed += 1
                else:
                    item["error"] = msg[:300]
                    receipt["issues"].append(
                        f"case{idx}: 抛错类型正确但消息不符: {item['error']}"
                    )
            else:
                item["error"] = msg[:300]
                receipt["issues"].append(f"case{idx}: {item['error']}")
        finally:
            if workdir is not None:
                os.chdir(cwd_before)
        receipt["cases"].append(item)

    # fail-fast 占位若被真正使用，回执作废
    try:
        from parity_stub_failfast import HITS
        if HITS:
            receipt["status"] = "stub_touched"
            receipt["issues"].append("fail-fast stub 被触发: " + ", ".join(sorted(set(HITS))))
            receipt["cases"] = receipt["cases"]
            return receipt
    except ImportError:
        pass

    total = len(receipt["cases"])
    receipt["summary"] = {"cases": total, "passed": passed, "failed": total - passed}
    receipt["outputSha256"] = sha256_text(json.dumps(outputs, sort_keys=True, ensure_ascii=False, default=str))
    if seed is not None and total and passed == total:
        case_seeded = any("seed" in c for c in receipt["cases"])
        if not case_seeded:
            receipt["issues"].append(
                "夹具未钉死随机种子：本回执仅在 seed=%d 下成立；建议在 vectors 的 case 上补 seed 字段" % seed)
    if total and passed == total:
        receipt["status"] = "pass"
    elif passed > 0:
        receipt["status"] = "partial"
    else:
        receipt["status"] = "fail"
    return receipt


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tool", action="append", default=[])
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--stub", action="append", default=[],
                    help="缺失库的 fail-fast 占位（可重复）")
    ap.add_argument("--seed", type=int, default=None,
                    help="每次调用前重设 stdlib random 种子（上游用随机数的工具需要）")
    ap.add_argument("--freeze", default=None,
                    help="冻结时钟 ISO 时间，如 2026-11-05T12:00:00（batch-3 夹具需要）")
    ap.add_argument("--restore-types", action="store_true",
                    help="原样参数抛 TypeError 时，按无损规则还原 JSON 丢失的类型后重试（逐条记入回执）")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args()

    data = json.loads(VECTORS.read_text(encoding="utf-8"))
    tools: dict[str, dict] = data["tools"]

    if args.probe:
        rows = probe(tools)
        ok = sum(1 for r in rows if r["importable"])
        print(f"probe: {len(rows)} 个工具，可导入 {ok}，受阻 {len(rows) - ok}")
        gaps: dict[str, list[str]] = {}
        for r in rows:
            if not r["importable"]:
                gaps.setdefault(r["missing_pkg"] or "unknown", []).append(r["tool"])
        for pkg, names in sorted(gaps.items(), key=lambda kv: -len(kv[1])):
            print(f"  {pkg:<16} {len(names):>3}  {', '.join(names[:6])}{' …' if len(names) > 6 else ''}")
        out = Path(args.out) / "_probe.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({"generatedAt": datetime.now(timezone.utc).isoformat(),
                                   "env": env_fingerprint(), "rows": rows}, ensure_ascii=False, indent=1),
                       encoding="utf-8")
        print(f"probe 明细 -> {out}")
        return 0

    names = sorted(tools) if args.all else args.tool
    if not names:
        ap.error("需要 --tool 或 --all")
    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)

    summary = {}
    for name in names:
        if name not in tools:
            print(f"skip {name}: 不在向量文件里")
            continue
        receipt = run_tool(name, tools[name], args.stub, args.freeze, args.seed,
                           restore_types=args.restore_types)
        (outdir / f"{name}.json").write_text(
            json.dumps(receipt, ensure_ascii=False, indent=1), encoding="utf-8")
        summary[name] = receipt["status"]
        mark = {"pass": "PASS", "partial": "PART", "fail": "FAIL",
                "upstream_import_error": "IMP!", "stub_touched": "STUB"}[receipt["status"]]
        print(f"{mark}  {name}  {receipt.get('summary', '')}")

    passed = sum(1 for v in summary.values() if v == "pass")
    print(f"\n合计 {len(summary)}：pass {passed}，其它 {len(summary) - passed}")
    (outdir / "_summary.json").write_text(
        json.dumps({"generatedAt": datetime.now(timezone.utc).isoformat(),
                    "env": env_fingerprint(), "status": summary}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    return 0 if passed == len(summary) else 1


if __name__ == "__main__":
    sys.exit(main())

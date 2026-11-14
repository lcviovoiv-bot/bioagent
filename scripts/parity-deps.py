"""parity-deps.py — 静态依赖 triage（Phase 3 产物）

不用安装任何包，靠 AST 读出每个上游工具函数**真正会用到**的第三方包：
  - 模块顶层 import
  - 目标函数体内 import（很多 biomni 工具把 numpy 写在函数里）

据此产出 needs_dep 映射，供 Phase 4 按包点名安装。

用法：
    python scripts/parity-deps.py            # 打印表
    python scripts/parity-deps.py --json f   # 落盘
"""
from __future__ import annotations

import argparse
import ast
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "services" / "biomni-worker" / "offline_tools_vectors.json"
UPSTREAM_PKG = ROOT / "upstream" / "biomni" / "biomni"

STDLIB = set(sys.stdlib_module_names) | {"__future__"}

# 第三方包名 -> pip 包名（用于点名安装）
PIP_NAME = {
    "Bio": "biopython",
    "skimage": "scikit-image",
    "PIL": "Pillow",
    "bs4": "beautifulsoup4",
    "cv2": "opencv-python",
    "sklearn": "scikit-learn",
    "yaml": "PyYAML",
    "langchain_core": "langchain-core",
}


def available(pkg: str) -> bool:
    try:
        return importlib.util.find_spec(pkg) is not None
    except (ImportError, ValueError, ModuleNotFoundError):
        return False


def top_pkg(dotted: str) -> str:
    return dotted.split(".")[0]


def collect_imports(node: ast.AST) -> set[str]:
    out: set[str] = set()
    for n in ast.walk(node):
        if isinstance(n, ast.Import):
            for a in n.names:
                out.add(top_pkg(a.name))
        elif isinstance(n, ast.ImportFrom):
            if n.level:  # 相对导入，跳过
                continue
            if n.module:
                out.add(top_pkg(n.module))
    return out


def module_level_imports(tree: ast.Module) -> set[str]:
    """只取文件顶层的 import，不进入任何函数/类体。"""
    out: set[str] = set()
    for n in tree.body:
        if isinstance(n, ast.Import):
            for a in n.names:
                out.add(top_pkg(a.name))
        elif isinstance(n, ast.ImportFrom):
            if not n.level and n.module:
                out.add(top_pkg(n.module))
    return out


def analyse(file_path: Path, symbol: str) -> dict:
    src = file_path.read_text(encoding="utf-8")
    tree = ast.parse(src)
    module_imports = module_level_imports(tree)

    fn = next((n for n in ast.walk(tree)
               if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == symbol), None)
    fn_imports = collect_imports(fn) if fn is not None else set()

    all_imports = module_imports | fn_imports
    third = sorted(p for p in all_imports if p not in STDLIB and p not in {"biomni"})
    missing = sorted(p for p in third if not available(p))

    return {
        "module_level": sorted(p for p in module_imports if p not in STDLIB and p != "biomni"),
        "function_level": sorted(p for p in fn_imports if p not in STDLIB and p != "biomni"),
        "third_party": third,
        "missing": missing,
        "found_function": fn is not None,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default="")
    ap.add_argument("--assume", default="",
                    help="假设已安装的包（逗号分隔），用于按生产环境口径计算缺口")
    args = ap.parse_args()

    assume = {x.strip() for x in args.assume.split(",") if x.strip()}
    _orig_available = available
    if assume:
        globals()["available"] = lambda pkg: pkg in assume or _orig_available(pkg)

    tools = json.loads(VECTORS.read_text(encoding="utf-8"))["tools"]
    rows = []
    for name, vec in sorted(tools.items()):
        dotted = vec["upstream"]
        module_dotted, symbol = dotted.rsplit(".", 1)
        rel = module_dotted.split(".")[1:]  # 去掉 biomni
        file_path = UPSTREAM_PKG.joinpath(*rel).with_suffix(".py")
        if not file_path.exists():
            rows.append({"tool": name, "error": f"no file {file_path}"})
            continue
        info = analyse(file_path, symbol)
        rows.append({"tool": name, "module": module_dotted, "symbol": symbol,
                     "file": str(file_path.relative_to(ROOT)), **info})

    # 按缺口聚合
    gaps: dict[str, list[str]] = {}
    clean = []
    for r in rows:
        if r.get("missing"):
            for pkg in r["missing"]:
                gaps.setdefault(pkg, []).append(r["tool"])
        else:
            clean.append(r["tool"])

    print(f"工具 {len(rows)}：依赖齐全 {len(clean)}，有缺口 {len(rows) - len(clean)}")
    print("\n缺口聚合（pip 名 / 阻塞工具数）：")
    for pkg, names in sorted(gaps.items(), key=lambda kv: -len(kv[1])):
        print(f"  {pkg:<14} {PIP_NAME.get(pkg, pkg):<18} {len(names):>3}  {', '.join(names[:5])}{' …' if len(names) > 5 else ''}")

    print(f"\n依赖齐全的工具（{len(clean)}）：")
    for n in clean:
        print(f"  {n}")

    if args.json:
        Path(args.json).write_text(json.dumps({"rows": rows, "gaps": gaps}, ensure_ascii=False, indent=1),
                                   encoding="utf-8")
        print(f"\n-> {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

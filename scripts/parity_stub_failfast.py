"""fail-fast 占位模块。

用途：让 upstream/biomni/biomni/tool/database.py 这类在模块顶层导入
Biopython / LangChain 的文件，能够在缺这些库的环境里被 import 起来，
同时保证——**任何真正使用这些库的代码路径都会立即抛 ImportError**。

绝不使用 MagicMock：MagicMock 会让 `from langchain_core.messages import HumanMessage`
得到一个可调用的假对象，自然语言路径会静默返回 mock，从而导致上游回执"通过"。
那是假的 full。

用法：
    from parity_stub_failfast import install, assert_clean
    install(["Bio", "Bio.Blast", "Bio.Seq",
             "langchain_core", "langchain_core.messages",
             "biomni.llm"])
    # ... import 目标文件、调用不碰这些库的端点 ...
    assert_clean()   # 若任何 trap 被真正使用过，这里抛异常
"""

from __future__ import annotations

import sys
import types
from typing import Iterable

# 所有被真正"使用"过的 trap 记录在这里。只要非空，回执就不成立。
HITS: list[str] = []


class Trap:
    """占位对象：一旦被调用 / 取属性 / 迭代 / 下标 / 作为基类，立即失败。"""

    __slots__ = ("_trap_name",)

    def __init__(self, name: str) -> None:
        object.__setattr__(self, "_trap_name", name)

    def _boom(self):
        HITS.append(self._trap_name)
        raise ImportError(
            f"fail-fast stub touched: {self._trap_name} — "
            "该代码路径依赖本环境未安装的库，回执不成立"
        )

    def __call__(self, *a, **k):
        self._boom()

    def __getattr__(self, item):
        self._boom()

    def __iter__(self):
        self._boom()

    def __getitem__(self, item):
        self._boom()

    def __mro_entries__(self, bases):
        self._boom()

    def __repr__(self) -> str:  # repr 必须安全，调试时不该爆炸
        return f"<fail-fast stub {object.__getattribute__(self, '_trap_name')}>"


class TrapModule(types.ModuleType):
    """占位模块：import 成功，任何属性访问得到一个 Trap。"""

    def __getattr__(self, name: str):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        trap = Trap(f"{self.__name__}.{name}")
        setattr(self, name, trap)  # 缓存，便于 assert_clean 定位
        return trap


def _make_module(dotted: str) -> TrapModule:
    mod = TrapModule(dotted)
    mod.__path__ = []  # 让它表现得像包，`import a.b` 才走得通
    mod.__package__ = dotted
    return mod


def install(names: Iterable[str]) -> None:
    """把若干 dotted 名字注册成 fail-fast 占位模块（含父包）。"""
    for name in names:
        parts = name.split(".")
        for i in range(1, len(parts) + 1):
            dotted = ".".join(parts[:i])
            if dotted not in sys.modules:
                sys.modules[dotted] = _make_module(dotted)
                # 挂到父包上，保证 `import a.b` 后 a.b 可达
                if i > 1:
                    parent = sys.modules[".".join(parts[: i - 1])]
                    setattr(parent, parts[i - 1], sys.modules[dotted])


def assert_clean() -> None:
    """确认没有任何占位库被真正使用。"""
    if HITS:
        uniq = sorted(set(HITS))
        raise AssertionError(
            "fail-fast 占位被触发了，说明该路径真的用到了缺失的库：\n  "
            + "\n  ".join(uniq)
        )


def reset() -> None:
    HITS.clear()

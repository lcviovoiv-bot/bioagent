#!/usr/bin/env python3
"""Strict parser for the Slurm/yhbatch submit banner. Gate-side, fails closed.

为什么需要第二个解析器
--------------------
仓库里已经有一个宽松的解析器：``deploy/hpc-agent/biomni_hpc_agent.py:112``
的 ``parse_yhbatch_job_id()``。它在解析不到时**返回 None**，并且会退化成
「取输出里最后一行纯数字」。这在**agent 运行时**是对的：agent 下一秒会把
``None`` 变成一条明确的 ``failed`` 状态写回控制面，用户能看到。

但把它直接拿去做**门（gate）的判据**就是错的。门要做的事是「决定这条 gate
是否首绿」，而 ``None`` 一旦被序列化进 ``GATES.json`` 就与「这个键根本没填」
合并了（ACCEPTANCE §2 规则 7：负向能力不许用 ``null`` 表达）。更糟的是
「取最后一行纯数字」这条兜底：作业脚本自己 ``echo`` 一个数字、或者
``yhqueue`` 的回显里带了个计数，都会被当成 job id —— 于是门会拿着一个**不存在
的 job id** 去轮询，轮询不到就直接判失败，或者更坏，判成某种中间态。

所以本模块的选择是：**解析不到就抛异常，绝不返回 None，绝不兜底。**
调用方（workflow 步骤）拿到非零退出码，就是「判据失效」，必须当失败处理。
这正是 ACCEPTANCE §2 规则 10「判据失效 ≠ 判据不通过」要求的形状。

可解析的输入
------------
只有两种形态被接受，其余一律抛 :class:`YhbatchIdParseError`：

1. ``Submitted batch job 12345``   —— ``sbatch`` 的标准 banner，主形态。
2. ``JOBID: 12345`` / ``job id = 12345`` —— 少数站点会改 ``sbatch`` 的包装。

第 2 种**必须**带显式的 ``JOBID``/``job id`` 标签。裸数字行一律不接受。

用法
----
::

    # 命令行：从 stdin 读提交输出，成功打印 job id（唯一一行），失败退出 2
    yhbatch smoke.sbatch | python3 scripts/parse-yhbatch-job-id.py

    # 库：失败即抛异常，调用方自己决定怎么报
    from parse_yhbatch_job_id import parse_yhbatch_job_id
    job_id = parse_yhbatch_job_id(stdout, stderr)

退出码约定
----------
* ``0`` —— 解析成功，stdout 恰好是数字 id（无换行噪声）。
* ``2`` —— 解析失败（含「出现多个不一致 id」这种歧义情形），原因写 stderr。
  刻意不用 ``1``：``1`` 在 shell 里太容易被当成「正常但空」，``2`` 与
  ``grep`` 的「错误」语义对齐（ACCEPTANCE §2 规则 10 的 grep 三态）。
"""

from __future__ import annotations

import re
import sys
from typing import Final

# ``sbatch`` 的标准 banner。大小写不敏感，``\s+`` 容忍对齐空格。
_SUBMITTED_RE: Final = re.compile(r"Submitted\s+batch\s+job\s+(\d+)", re.IGNORECASE)

# 带显式标签的广告位。必须同时出现标签，避免把裸数字行当 id。
# 只接受 ``JOBID``/``job id``/``jobid`` 三种拼写，不接受 ``job`` 单独出现。
_LABELED_RE: Final = re.compile(
    r"(?:JOBID|job\s*id)\s*[:=]?\s*(\d+)",
    re.IGNORECASE,
)

# 站点可能把 id 挂在 ``Job <12345> submitted`` 里。形态罕见但显式，故接受。
_ANGLE_RE: Final = re.compile(r"\bJob\s*<(\d+)>\s*submitted\b", re.IGNORECASE)


class YhbatchIdParseError(ValueError):
    """提交输出里没有唯一、可信的 job id。调用方必须把它当失败，不能当空值。"""


def _dedupe(values: list[str]) -> list[str]:
    """保序去重，用于把三个正则的命中合起来看是否自相矛盾。"""
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        if value not in seen:
            seen.add(value)
            out.append(value)
    return out


def parse_yhbatch_job_id(stdout: str, stderr: str = "") -> str:
    """从 ``yhbatch``/``sbatch`` 的提交输出里解析出 job id。

    Args:
        stdout: 提交命令的标准输出。
        stderr: 提交命令的标准错误。有些包装把 banner 打到 stderr。

    Returns:
        纯数字的 job id 字符串（不含 ``yh-`` 前缀，与
        ``src/lib/hpc/gateway.ts#stripYhPrefix`` 的口径一致）。

    Raises:
        YhbatchIdParseError: 没有命中任何形态，或不同形态给出互相矛盾的 id，
            或输入根本不是文本。**任何情况下都不返回 None。**
    """
    if not isinstance(stdout, str) or not isinstance(stderr, str):
        raise YhbatchIdParseError(
            "submit output must be str; got "
            f"stdout={type(stdout).__name__}, stderr={type(stderr).__name__}"
        )

    text = f"{stdout}\n{stderr}"

    if not text.strip():
        raise YhbatchIdParseError("submit output is empty; refusing to invent a job id")

    hits: list[str] = []
    hits.extend(_SUBMITTED_RE.findall(text))
    hits.extend(_ANGLE_RE.findall(text))
    hits.extend(_LABELED_RE.findall(text))

    unique = _dedupe(hits)

    if not unique:
        raise YhbatchIdParseError(
            "no 'Submitted batch job <id>' banner and no labeled JOBID in submit output: "
            f"{text.strip()[:400]!r}"
        )

    if len(unique) > 1:
        # 两个不同的 id 意味着我们对这次提交的理解是错的（重试? 多行? 别的作业?）。
        # 猜一个「看起来最像」的是不可接受的：猜对是运气，猜错是伪造证据。
        raise YhbatchIdParseError(
            f"ambiguous submit output, found {len(unique)} distinct job ids "
            f"{unique!r}; refusing to guess"
        )

    return unique[0]


def main(argv: list[str] | None = None) -> int:
    """CLI 入口：从 stdin 读提交输出，打印唯一 job id。

    Args:
        argv: 未使用的参数列表（保留以便将来加 ``--json``）。

    Returns:
        进程退出码：0 成功，2 解析失败。
    """
    del argv
    stdout = sys.stdin.read()
    try:
        job_id = parse_yhbatch_job_id(stdout)
    except YhbatchIdParseError as error:
        sys.stderr.write(f"E_YHBATCH_ID_UNPARSEABLE: {error}\n")
        return 2
    sys.stdout.write(f"{job_id}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

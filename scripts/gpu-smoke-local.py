#!/usr/bin/env python3
"""本机 MX250 的 CUDA **接口冒烟** —— 只证接口，不证算力。

这个脚本存在的前提是一句必须写在最前面的免责声明：

    **它不证明任何模型可以在本机跑。**
    MX250 2 GB 显存装不下 biomni 里最小的真实模型（ESM2-650M 权重约 1.3 GB，
    加上激活就顶到天花板；7B 级模型 fp16 需约 14 GB）。本脚本能绿，只说明
    「torch 能看见 CUDA、能下发一个 512×512 matmul 并取回结果」，即
    **驱动/运行时链路通**。任何把它引用成「本机可做模型计算」的说法都是伪造结论。

为什么单独写一个脚本而不是塞进 CI
--------------------------------
因为它跑在**开发机**上，不是跑在 runner 上。gcp-build runner 是 e2-standard-8，
没有 GPU（详见 docs/biomni-parity/TIANHE-GPU-PROBE-20261205.md §2）。把本机
MX250 的绿写进 CI 会制造"CI 有 GPU"的错觉，所以本脚本**不进** workflow，
只作人工复跑用。

三态输出（关键：不许伪造通过）
------------------------------
    SMOKE_OK:<device>:<matmul_ms>   真的在 CUDA 上算完了
    SMOKE_FAIL:<reason>             有 torch 但 CUDA 不可用 / kernel 出错 → 退出 1
    SKIP_NO_TORCH                   没装 torch → 退出 0（跳过，不是通过）

第三种为什么要退出 0 而不是 1：本脚本不是门禁判据，是取证工具。缺 torch 是
**环境未就绪**，不是**能力否定**。若在这里返回非 0，会诱使别人把"没装 torch"
写成"GPU 不可用"，两者含义完全不同（ACCEPTANCE §2 规则 10：判据失效 ≠ 判据不通过）。
但它也**绝不**打印 SMOKE_OK —— 没测过的事不许说测过。

用法::

    python3 scripts/gpu-smoke-local.py
    python3 scripts/gpu-smoke-local.py --size 1024   # 想加压就加，但别超 2 GB
"""

from __future__ import annotations

import argparse
import sys
import time
from typing import Final

# 512×512 float32 matmul ≈ 0.5 MB 输出 + 1 MB 输入，远低于 2 GB。
# 默认刻意取小：这个脚本的目的是**证明链路通**，不是压测显存。
DEFAULT_SIZE: Final = 512

# 显存硬门限：超过这个量级就不再是"冒烟"，会 OOM 并给出误导性的失败。
# MX250 实测 2048 MiB，留 512 MiB 给驱动/上下文，取 1536 MiB 作安全上限。
MAX_TENSOR_ELEMS: Final = 1536 * 1024 * 1024 // 4  # float32 = 4 bytes


def _skip(reason: str) -> int:
    """跳过：环境未就绪。不打印 SMOKE_OK。"""
    print(f"SKIP_NO_TORCH")
    print(f"# {reason}", file=sys.stderr)
    return 0


def main(argv: list[str] | None = None) -> int:
    """入口。

    Args:
        argv: 命令行参数（不含程序名）。

    Returns:
        进程退出码：0 = SMOKE_OK 或 SKIP_NO_TORCH；1 = SMOKE_FAIL。
    """
    parser = argparse.ArgumentParser(description="Local MX250 CUDA interface smoke (not a capability proof).")
    parser.add_argument("--size", type=int, default=DEFAULT_SIZE, help=f"matrix edge (default {DEFAULT_SIZE})")
    args = parser.parse_args(argv)

    n = args.size
    if n <= 0:
        print(f"SMOKE_FAIL:bad-size:{n}")
        return 1
    if n * n > MAX_TENSOR_ELEMS:
        # 显式拒绝而不是让它 OOM：OOM 的堆栈看起来像"GPU 坏了"。
        print(f"SMOKE_FAIL:size-too-large-for-2GB:{n}x{n}")
        return 1

    try:
        import torch
    except ImportError as error:
        return _skip(f"torch not installed: {error}")

    if not torch.cuda.is_available():
        # 有 torch 但看不见 CUDA —— 这是真的失败，不是跳过。
        print(f"SMOKE_FAIL:cuda-not-available:torch={torch.__version__}")
        return 1

    try:
        device = torch.device("cuda:0")
        name = torch.cuda.get_device_name(0)
        total = torch.cuda.get_device_properties(0).total_memory
        # 先按实际显存再收一次：不同机器上限不同，硬编码 2 GB 只是兜底。
        if n * n * 4 > total:
            print(f"SMOKE_FAIL:size-exceeds-device:{n}x{n} > {total} bytes")
            return 1

        a = torch.ones((n, n), dtype=torch.float32, device=device)
        b = torch.ones((n, n), dtype=torch.float32, device=device)
        torch.cuda.synchronize()
        started = time.perf_counter()
        c = a @ b
        torch.cuda.synchronize()  # 关键：不同步的话计时会漏掉真正的 kernel 时间
        elapsed_ms = (time.perf_counter() - started) * 1000.0

        # 1×1 矩阵乘全 1 的结果必为 n，用来确认 kernel 真的算对了，
        # 而不只是"没抛异常"。没校验的话 ""空跑"" 也会被当成通过。
        expected = float(n)
        got = float(c[0, 0].item())
        if abs(got - expected) > 1e-3:
            print(f"SMOKE_FAIL:wrong-result:expected={expected} got={got}")
            return 1
    except Exception as error:  # noqa: BLE001 — 任何 CUDA 侧异常都必须是显式失败
        print(f"SMOKE_FAIL:{type(error).__name__}:{error}")
        return 1

    print(f"SMOKE_OK:{name}:{elapsed_ms:.2f}ms")
    print(f"# device_total_memory_bytes={total}", file=sys.stderr)
    print(
        "# 注意：这只证明 CUDA 接口可用。MX250/2GB 不足以跑任何真实模型，"
        "不许引用为「本机可做模型计算」。",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

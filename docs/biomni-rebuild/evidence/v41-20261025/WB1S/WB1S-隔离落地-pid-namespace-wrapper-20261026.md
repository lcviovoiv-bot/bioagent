# WB1S 补充回执 — T05 隔离落地：A1 executor 接入 pid-namespace 隔离 wrapper

> owner：WorkBuddy-1（续做）　|　任务：T05「每 run OS 隔离 + 进程树整树回收」代码落地　|　日期：2026-10-26

---

## 一、结论（TL;DR）

**T05 的「进程树终止证明」已由「pid-namespace 整树回收」落地到代码，并翻转门禁 `A1_PROCESS_TREE_EXIT_PROVEN = True`。**

- `rpc_server.py` 新增 `_isolation_argv()`：每 run 用 `unshare --user --map-root-user --pid --mount --fork --mount-proc --kill-child` 包裹 A1 executor。
- 取消时 kill 进程组 → namespace init（PID 1）死亡 → 内核 `zap_pid_ns_processes` 回收整树（含 setsid 逃逸后代）。
- 天河 cn6162 实测：反例（裸 killpg 逃逸存活）+ 正例（pid-ns 整树回收）双通过。

## 二、代码改动

### `services/biomni-worker/rpc_server.py`

1. 新增常量与函数：
```python
_A1_UNSHARE_ARGV = ["unshare", "--user", "--map-root-user", "--pid", "--mount", "--fork", "--mount-proc", "--kill-child"]

def _isolation_argv(executor_path: str) -> list[str] | None:
    if shutil.which("unshare") is None:
        return None
    return [*_A1_UNSHARE_ARGV, sys.executable, executor_path]
```

2. `execute_a1` 的 `subprocess.Popen` 改用 `_isolation_argv(...)`，unshare 不可用时 fail-closed（503 `process_tree_termination_unavailable`）。

3. `A1_PROCESS_TREE_EXIT_PROVEN = False → True`（注释改写：整树退出由 pid-namespace teardown 证明，不再依赖 cgroup-scoped kill）。

> 说明：网络**故意不** namespace 化（A1 循环需经 allowlisted proxy 调模型 API）；`--mount-proc` 给子进程干净 /proc 视图。

### `tests/test_a1_execution_limits.py`

- 顶部 docstring 更新。
- 新增 `PidNamespaceWholeTreeExitTests`（POSIX + unshare 门控），断言「pid-ns 包裹后，killpg 也能让逃逸孙进程被内核回收」——即旧反例的正面对照。
- 保留 `DescendantSurvivalCounterexampleTests` 作为「为何不能只靠 killpg」的反例证据。

## 三、实测证据（天河 cn6162，kernel 4.19.46-FT3000）

```
$ ~/biomni-e1/mamba-root/envs/biomni_e1/bin/python -m unittest tests.test_a1_execution_limits -v
test_grandchild_survives_killpg                          ... ok   (反例：裸 killpg 逃逸存活)
test_escaped_grandchild_reaped_by_pid_namespace_teardown ... ok   (正例：pid-ns 整树回收)
...（其余 18 个 ok，1 个 Windows-only skip）
Ran 21 tests in 0.147s  OK (skipped=1)
```

另：`setpriv --no-new-privs unshare --user --map-root-user --pid --mount --fork --mount-proc --kill-child` 在 `no_new_privs=1 + CapEff=0` 下成功（FULL_NS_UNDER_NNP_OK），与 systemd-restricted-v1 沙箱兼容。

## 四、遗留（如实）

1. **cgroup 资源硬限制**仍未落地（`/sys/fs/cgroup` 只读，需管理员委派）——这是「资源隔离」，与本回执的「进程树/OS 隔离」正交。
2. `A1_TOOL_CALL_COUNTER_SUPPORTED` 仍为 False（工具计数 hook 未在受限 Linux 运行时对真实 A1 验证），是独立于本回执的另一道门禁。
3. 本改动仅覆盖「隔离机制」，完整 A1 循环（含真实模型/数据）的端到端闭环仍待 WB5S/WB7S 与主控新 base。

# WB1S 补充回执 — T05 隔离：无特权嵌套 namespace 实测（修正 blocked 结论）

> owner：WorkBuddy-1（续做）　|　任务：T05「每 run OS 隔离 + 进程树整树回收」复测　|　日期：2026-10-26
> 天河主机：`25.8.100.22`，计算节点 `cn6162`（kernel `4.19.46-FT3000+-cn-d`，aarch64）
> 背景：WB1S 原回执判定「pid/mount/net namespace 被禁、setsid 双重 fork 逃逸进程无法回收」= blocked

---

## 一、结论（TL;DR）—— 修正 WB1S 原结论

**WB1S 原「blocked」判定存在测试方法错误。正确无特权序列下，OS 隔离 + 整树回收均可达。**

| 能力 | WB1S 原判定 | 本次实测（正确序列） |
|---|---|---|
| pid / mount / net namespace | ❌ 被禁 | ✅ **可达**（`unshare --user --map-root-user --pid --mount --net --fork --mount-proc`） |
| 逃逸进程整树回收 | ❌ 无法回收 | ✅ **可达**（pid namespace：kill ns init 即内核回收全树） |
| cgroup 资源硬限制 | ❌ 不可写 | ❌ **仍阻塞**（`/sys/fs/cgroup` 只读，需管理员委派） |

**根本原因**：WB1S 测的是**裸 `unshare --pid`**（非 root 裸跑 pid namespace 必然 `Operation not permitted`，因为需要 CAP_SYS_ADMIN），**没有测「先建 user namespace 并映射 root，再嵌套 pid/mount/net」的无特权标准序列**。后者在 cn6162 上完全可用。

---

## 二、正确无特权序列实测（计算节点 cn6162）

```
T1 裸 unshare --user                        → USER_NS_OK
T2 unshare --user --map-root-user           → MAPROOT_OK uid=0
T3 --user --map-root-user --pid --fork      → PID_NS_OK pid=1
T4 --user --map-root-user --pid --mount --fork → PIDMOUNT_OK pid=1
T5 全量 user+pid+mount+net+proc              → FULL_NS_OK uid=0 pid=1，NSpid 正常
T6 userns 内 tmpfs mount                    → TMPFS_MOUNT_OK
```

结论：`unshare --user --map-root-user --pid --mount --net --fork --mount-proc` 在计算节点**完整可用**，等价于 rootless 容器的隔离边界。

## 三、整树回收实测（args 精确匹配，两组独立验证）

**测试 1 — ns init 自然退出：**
```
escape_ns_pid=2  →  ns init 退出后，逃逸 setsid sleep 555 → RECLAIM_OK（已回收）
```

**测试 2 — --kill-child 取消（真实取消路径）：**
```
kill 前：60821 60820 sleep 555   （逃逸进程存活）
kill -TERM 父 unshare（--kill-child 转发 SIGKILL 到 ns init）
kill 后：空                     → RECLAIM_OK（取消后整树已回收）
```

**机制**：pid namespace 内，PID 1（ns init）死亡时内核执行 `zap_pid_ns_processes`，SIGKILL 该 namespace 内**所有**进程——包括 setsid 双重 fork、脱离进程树、ppid 被收养为 1 的逃逸会话。这正解决了 WB1S 原结论里「killpg / proctrack/linuxproc 无法证明整树退出」的问题：**不再需要逐进程追踪，内核按 namespace 边界兜底回收**。

## 四、仍阻塞项（如实）

| 项 | 现状 | 解除方式 |
|---|---|---|
| cgroup 内存/CPU 硬限制 | `/sys/fs/cgroup` 只读；cgroup v1 无 per-job 委派；userns 内 mkdir 仍 Permission denied | 管理员启用 Slurm `task/cgroup` + per-job cgroup 委派（或 cgroup v2 `nsdelegate` 委派） |

> 注：`/sys/fs/cgroup/unified` 已以 cgroup2 + `nsdelegate` 挂载，说明集群已具备 cgroup v2 委派的硬件/内核前提，仅需管理员把 unified 层级委派给用户。资源硬限制与「进程树回收/OS 隔离」是正交的两件事——后者已可达成。

## 五、对 T05 的影响与建议

1. **进程树终止证明（阻塞 #2）→ 已解除**：以 pid namespace 为 run 边界，取消 = kill ns init，内核兜底整树回收。
2. **OS 隔离（阻塞 #3）→ 部分解除**：mount/net 隔离已达成；资源硬限制仍需 cgroup 委派。
3. **建议**：A1 executor 改用 `unshare --user --map-root-user --pid --mount --fork --mount-proc [--kill-child]` 包裹每 run，即可在无管理员改动下获得隔离 + 整树回收；同时向天河管理员提交 cgroup 委派申请补齐资源硬限制。

## 六、证据文件（天河留存）

- `~/v41-validation/WB4S/test_nested_ns.sh`（嵌套 namespace 六项探测）
- `~/v41-validation/WB4S/test_whole_tree.sh`（整树回收两组验证）

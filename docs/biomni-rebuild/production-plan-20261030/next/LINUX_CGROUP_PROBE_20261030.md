# Linux cgroup v2 隔离探针（2026-10-30）

## 环境

- Docker Desktop Linux VM
- Kernel：`7.0.12-linuxkit`
- cgroup：**v2**
- 镜像：`python:3.12-slim-bookworm`
- 容器参数：
  - `--network none`
  - `--memory=256m --memory-swap=256m`
  - `--pids-limit=64`
  - `--cpus=1`
  - `--read-only --tmpfs /tmp:rw,size=16m`
  - `--cap-drop=ALL`
  - `--security-opt no-new-privileges`

## 结果

```text
cgroup.controllers cpuset cpu io memory hugetlb pids rdma
memory.max 268435456
pids.max 64
cpu.max 100000 100000
network BLOCKED OSError
write /root/probe BLOCKED OSError
write /tmp/probe OK
pids BLOCKED BlockingIOError after 63
```

补充：

```text
CapEff: 0000000000000000
NoNewPrivs: 1
Seccomp: 2
```

内存上限单独验证：

```text
docker run --memory=128m --memory-swap=128m python -c "bytearray(256*1024*1024)"
exit 137 (OOM killed)
```

## 结论

在真实 Linux cgroup v2 内核上验证了：

- memory 上限生效（OOM）
- pids 上限生效（第 64 个进程被阻塞）
- network=none 生效（外连失败）
- rootfs 只读；只有 tmpfs 可写
- capabilities 为空；no-new-privs；seccomp 启用
- cgroup v2 controllers 可见

## 边界

这是**容器级**隔离探针，不是 A1 Worker 的隔离实现：

- Worker 运行在 Windows；没有把 cgroup v2 应用到 A1 子进程
- 没有验证进程树整树终止、逃逸进程、真实工具执行
- 没有与 rpc_server / sandbox_backend 集成
- 不改变 T08/T09/T19/T37 的 `not_adjudicated`
- 不证明生产 A1 可开启

证据：

- `linux-cgroup-probe.txt`
- `linux-cgroup-oom.txt`

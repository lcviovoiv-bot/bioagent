# Worker 隔离接入规划与代码差距（2026-10-30）

工作树：`E:\ResDomain\_tmp\a1-binding-v2-20261030`（main `ae612e88`）
性质：**只读审查 + 规划**。未改代码、未提交、未 push、未运行 worker/容器/测试。
本机：Windows。除特别注明外，本文所有“已证明”均指**已有证据文件或代码契约**，不是本次新产生的 Linux 实测。

---

## 0. 结论摘要

1. Worker 的隔离**不是“没写”**：`sandbox_backend.py`（bwrap + 委派 cgroup v2）与 `a1_control_runner.py`（broker 控制面 + 生成代码 session）已实现到可运行级别，且 `rpc_server.py` 有三条互斥 policy 分支。
2. 缺的是**部署面接入与 Linux 证据**：示例 systemd unit 的加固项（`ProtectControlGroups=yes`、`RestrictNamespaces=yes`）与 bwrap/cgroup 写入**直接冲突**；unit 没有 `Delegate=yes`，也没有任何 `BIOMNI_SANDBOX_*` 环境变量。也就是说：**照现有 unit 打开 sandbox policy，preflight 必失败**。
3. 容器级 cgroup v2 探针（Docker Desktop）证明的是**内核能力**：memory OOM、pids、cpu.max、net none、只读 rootfs、cap/NNP/seccomp。它**不经过** `rpc_server`/`sandbox_backend`，不能当作 Worker 已接入。
4. 文档记载的 V46 云端委托单元证据（固定工具 8 例、CPU/PID 压力、cleanup）属于 **backend 级**；`research.md` 明确“Full TS-to-authenticated-RPC-to-backend 是另一项验收”。天河侧 cgroup v2 仍不可用（`BIOAGENT_V4_LEDGER.md:79/123`），不能写“生产已隔离”。
5. 代码里还缺三处硬缺口：**无 `memory.oom.group`**、**不读 `memory.events`**（OOM 与崩溃不可区分）、**启动不清理残留 `run-*` cgroup**；控制面进程的出网只有“逻辑约束”（只给 broker client），没有内核级 allowlist。

---

## 1. Worker 实际启动 / 工具执行路径

### 1.1 进程与入口

```
systemd (biomni-worker.service)
  └─ python services/biomni-worker/rpc_server.py serve()        # rpc_server.py:1211
       ├─ Config.from_env()                                     # :148  环境变量即 policy
       ├─ preflight(config)                                     # :337  按 policy 失败关闭
       ├─ (仅 bwrap-cgroup-v2-deny-v1) verify_fixed_tool_startup # :1219-1221 启动自检
       └─ ThreadingHTTPServer(RpcApplication)                   # :1224
            └─ POST /v1/approved-runs/execute                   # execute_a1 :462
                 ├─ policy=a1-broker-cgroup-v2-v1  → a1_control_runner.execute_controlled (:492-500)
                 │     ├─ 建 run cgroup（cpu/memory/pids）       # a1_control_runner.py:194-213
                 │     ├─ 启动 a1_control_main.py（host 进程，env 清空，stdin 传参） # :430
                 │     └─ a1_control_main → A1SandboxSession      # a1_sandbox_session.py:298
                 │           └─ bwrap 子进程 = a1_sandbox_payload.py（Python REPL，无网络）
                 └─ policy=bwrap-cgroup-v2-deny-v1 → sandbox_backend.execute_reviewed (:518-520)
                       └─ bwrap 子进程 = reviewed_tool.py（仅 find_restriction_sites / pcr_simple）
```

Node 侧（`worker.ts` / `adapter.ts`）只做准入与调用：`params.execution` 决定走 in-process、固定工具沙箱、还是远端 A1；沙箱失败码集合在 `adapter.ts:50-72`，终态恢复在 `worker.ts:546-660`。Node **不创建** cgroup、不 mount、不设置网络策略——隔离完全在 Python worker 侧。

### 1.2 三条 policy（互斥，由 `BIOMNI_SANDBOX_POLICY` 选择）

| policy | 入口 | 隔离手段 | 当前状态 |
|---|---|---|---|
| `systemd-restricted-v1`（默认示例） | `execute_a1` 尾部 (:527-645) | 宿主 unit 加固 + `unshare --pid --mount` + RLIMIT + `killpg` | **永久禁用**：`A1_TOOL_CALL_COUNTER_SUPPORTED=False`、`A1_PROCESS_TREE_EXIT_PROVEN=False`（:40-44），请求直接 503 |
| `bwrap-cgroup-v2-deny-v1` | `sandbox_backend.execute_reviewed` (:402) | 委派 cgroup v2 + bwrap（user/pid/net/ipc/uts/mount）+ 只读工具白名单 | 可用；启动时跑一次固定工具自检（:182-211） |
| `a1-broker-cgroup-v2-v1` | `a1_control_runner.execute_controlled` (:355) | run cgroup（控制器+payload 聚合记账）+ bwrap 生成代码 session + 独立 broker 客户端 | 可用；需 `BIOGENIUS_A1_BROKER_ENABLED=1` 与 broker 配置 |

关键：`execute_a1` 对 policy 做**严格匹配**，policy 不在其中即 503；沙箱分支不接受 `execution=a1` 之外的形态（:470-471、:511-513），避免“配置写错就退化成宿主执行”。

### 1.3 每 run 的实际边界（代码事实）

- cgroup 叶子：`cpu.max="100000 100000"`、`memory.max`、`memory.swap.max="0"`、`pids.max`，逐项写后**读回**（`sandbox_backend.py:286-290`；控制面同款 `a1_control_runner.py:203`）。
- 进程入组：先 `cgroup.procs` 写入并读回，再打开 gate 让子进程 `exec`（`_place_then_release` :307-317；bootstrap 见 `a1_control_runner.py:423`）。**避免“先跑后限”**。
- 终止：`cgroup.kill` + 轮询 `cgroup.events:populated=0` 才删除（:256-273）；bwrap `--die-with-parent --new-session`。
- 网络：payload 侧 `--unshare-net`（`sandbox_backend.py:334`、`a1_sandbox_session.py:240`）；控制面进程**不在** netns 内。
- 文件：只读 bind `/usr /bin /lib /lib64`、runtime、source；`/tmp /work` 为 tmpfs；输入用 `--ro-bind-data`（memfd 快照，`a1_sandbox_session.py:249-254`）；产物经帧协议回传，父进程校验后以 `O_EXCL|O_NOFOLLOW`、0600 落盘（:648-699）。
- 取消：先写 durable tombstone，再 `backend.cancel/runner.cancel`；清理无法证明时返回 `execution_outcome_unknown`（`rpc_server.py:1025-1043`）。

---

## 2. 与“容器级 cgroup v2 探针”的对照

探针：`audit_20261029/LINUX_CGROUP_PROBE_20261030.md`（Docker Desktop Linux VM，kernel `7.0.12-linuxkit`，`--memory=256m --pids-limit=64 --cpus=1 --network none --read-only --tmpfs /tmp --cap-drop=ALL --security-opt no-new-privileges`）。
原始输出：`linux-cgroup-probe.txt`、`linux-cgroup-oom.txt`。

### 2.1 已证明（真实 Linux 内核）

| 能力 | 证据 | 归属 |
|---|---|---|
| memory 硬上限 + OOM kill | `--memory=128m` 分配 256MB → exit 137 | 容器运行时 |
| pids 上限 | 第 64 个进程 `BlockingIOError` / EAGAIN | 容器运行时 |
| cpu 配额 | `cpu.max 100000 100000` | 容器运行时 |
| 网络全断 | `socket` 连接 `OSError` | 容器运行时 |
| 只读 rootfs、仅 tmpfs 可写 | `/root` 写失败、`/tmp` 写成功 | 容器运行时 |
| 无能力位 / no-new-privs / seccomp | `CapEff=0`、`NoNewPrivs:1`、`Seccomp:2` | 容器运行时 |

### 2.2 已在代码/契约层证明（非内核实测）

- 三种 policy 的 fail-closed 分支、预检错误码、预算解析、输入快照绑定、产物校验、取消 tombstone：`test_rpc.py` 等在**天河**跑过（`BIOAGENT_V4_LEDGER.md:123`：290 tests / 286 pass / 4 skip，cgroup v2 仍不可用）。
- 文档记载的 **V46 云端 VM 委托单元**：固定工具 8 例、memory OOM、PID 压力（`pids.max8/peak8`）、CPU `nr_throttled=30`、每例 cgroup 清空（`docs/biomni-rebuild/research.md:63-73`）。这是 backend/控制面级证据，**本次未复核原始文件**。
- 天河侧：`/sys/fs/cgroup/unified` 存在但 root 所有、控制器为空 → `sandbox_cgroup_not_delegated`（`research.md:88`）；每 run OS 隔离未建立（ledger:79）。

### 2.3 未接入（探针 → Worker 之间的断点）

| # | 断点 | 事实 |
|---|---|---|
| G1 | **部署单元与沙箱互斥** | `biomni-worker.service.example` 有 `ProtectControlGroups=yes`（`/sys/fs/cgroup` 变只读 → 无法建子 cgroup）与 `RestrictNamespaces=yes`（bwrap 需要 user/pid/net/ipc/uts）→ 开 sandbox policy 必失败 |
| G2 | **没有委托** | unit 无 `Delegate=yes`/`DelegateSubgroup=`；没有 `BIOMNI_SANDBOX_CGROUP_ROOT`、`BIOMNI_SANDBOX_BWRAP`、`BIOMNI_SANDBOX_PYTHON`、`BIOMNI_SANDBOX_RUNTIME_ROOT` 等变量；示例只配 legacy policy |
| G3 | **容器 ≠ worker** | 探针用 Docker 运行时；worker 代码用宿主 bwrap + 宿主 `/usr /bin /lib /lib64`，**没有镜像、没有只读 rootfs、没有 seccomp profile**。两者证据不可互换 |
| G4 | **OOM 不可归因** | 代码不写 `memory.oom.group`、不读 `memory.events`/`memory.peak`，OOM 与普通崩溃同为子进程退出码，无法产出 `sandbox_memory_limit` 证据 |
| G5 | **启动不清理残留** | `serve()` 只对固定工具做一次启动自检（:1219-1221），不扫描/回收上次崩溃遗留的 `run-*` cgroup 空目录 |
| G6 | **控制面出网无内核约束** | 控制器进程不在 netns，靠“只给 broker client 配置、清空 env、固定 base_url、禁代理/重定向”的逻辑约束；broker 地址一旦被改，内核不拦 |
| G7 | **无 Linux CI 证据** | 现有 workflow 全部在 Windows/宿主上跑 mock；`test_rpc.py` 不对 cgroup 做真实断言（无 Linux-only 用例标记） |
| G8 | **broker 模式无启动门** | `serve()` 只对 `bwrap-cgroup-v2-deny-v1` 调 `preflight`（:1219-1221）；`a1-broker-cgroup-v2-v1` 的 preflight 在**每次 execute**（:787）。服务能监听却必然 503，运维无法在启动时发现配置错误 |

### 2.4 Windows 开发机无法证明（必须 Linux 主机/runner）

- cgroup v2 委托、`cgroup.subtree_control`、`cgroup.kill`、`cgroup.events:populated`；
- `memory.max/swap.max` 真实 OOM、`pids.max` EAGAIN、`cpu.max` 限流与 `cpu.stat` 记账；
- bwrap 的 user/pid/net/ipc/uts/mount namespace、`--ro-bind`、`--ro-bind-data`、`/proc` 可见性；
- cap drop、no-new-privs、seccomp、AppArmor label；
- 进程组/整树终止（`killpg` 与 `cgroup.kill` 的差异在 Windows 上不存在，无法对照）；
- 文件属主/权限（0600/0700、`O_NOFOLLOW`）与 `/proc` hidepid；
- 取消、OOM、超时在真实内核上的终态与残留。

Windows 可证明的只有：JSON/HTTP 契约、配置解析、状态机、产物 hash 校验、失败码映射、文档一致性。

---

## 3. 接入点设计

原则：**一个 run 一个 cgroup 叶子；进组先于 exec；所有限制写后读回；终态必须先证明空组再发布结果**。任何一步失败 → 503/409，**不得降级为宿主执行**。

### 3.1 cgroup v2（memory / pids / cpu）

现状：`sandbox_backend._child_cgroup`（:277-304）与 `a1_control_runner._create_leaf`（:194-213）已写 `cpu.max/memory.max/memory.swap.max/pids.max` 并读回；`preflight` 检查挂载点、控制器、`cgroup.kill`/`cgroup.events`。

接入点：
1. systemd：`Delegate=yes` + `DelegateSubgroup=worker`（systemd ≥ 252）或 `systemd-run --scope -p Delegate=yes`；`ProtectControlGroups=no`；`RestrictNamespaces=` 改为显式允许（或 `no`）；其余加固保留。
2. 目录：`BIOMNI_SANDBOX_CGROUP_ROOT=/sys/fs/cgroup/<unit>/worker`，属主为 worker 用户，mode 0755，`cgroup.subtree_control` 含 `+cpu +memory +pids`。
3. 叶子新增：`memory.oom.group=1`（整组 OOM）、`memory.high`（可选软限）、`pids.events`/`memory.events` 读回用于归因。
4. 启动自检扩展：不仅固定工具，还要 `preflight` 真实写一个临时叶子并删除，证明**运行期**可写（不仅是启动时）。
5. 崩溃残留：`serve()` 启动时扫描 `run-*`，仅当 `populated=0` 才 `rmdir`，非空则拒绝启动（fail closed）并告警。

失败关闭：任一项缺失 → `sandbox_cgroup_unavailable|not_delegated|controllers_missing|kill_unavailable`，进程退出，不监听端口。

### 3.2 网络 deny / allowlist

- **payload（生成代码）**：维持 `--unshare-net`，deny-all；loopback 在新 netns 内也为空。证据：payload 内 `connect(1.1.1.1:80)`/`connect(127.0.0.1:broker)` 均失败，且宿主 listener 不可达。
- **控制面（A1 controller）**：当前在宿主 netns。接入点三选一（建议 B）：
  - A. 保持现状 + unit `IPAddressAllow=<broker>`（粒度是整 unit，不够）。
  - B. controller 也进新 netns，broker 用 **unix socket** 暴露并 `--ro-bind` 进 netns；控制器只看到该 socket，无 IP 栈。
  - C. 用 nftables `socket cgroupv2` 匹配 controller 叶子，仅放行 broker IP:port。
- **broker**：独立 UID、loopback/unix、per-run capability；控制面只拿 client 配置，不拿 provider key（现状已如此，`a1_control_main.py:72-84`）。
- 证据要求：`ss -lntp`、nft/iptables 计数、payload 连接失败、controller 仅 broker 可达、`/proc/net/tcp` 快照。

### 3.3 只读根 / 可写 tmp

- 现状：宿主 `/usr /bin /lib /lib64` 只读 bind（不是最小镜像；部署必须保证这些树不含凭据/用户数据，README 已披露）；runtime/source 只读；`/tmp`、`/work` 为 tmpfs；输入为 memfd 只读快照；产物由父进程落盘。
- 接入点：
  1. `/work` 加 `--size`（如 256MiB），避免无界 tmpfs 吃满 `memory.max` 导致“看起来像 OOM 的磁盘写满”；
  2. 产物上限（16 个 / 单 16MiB / 总 32MiB）与 `memory.max` 的关系写入运维约束（产物在控制器内存中二次记账）；
  3. 若要求“真只读根”，只能走 OCI 镜像方案（B 方案），当前 bwrap 方案做不到“无宿主树”。

### 3.4 进程组 / 整树终止

- 现状：沙箱分支用 `cgroup.kill` + `populated=0`；legacy 分支用 `killpg` 且被 `A1_PROCESS_TREE_EXIT_PROVEN=False` 永久禁用。
- 接入点：沙箱分支的取消路径统一走 `cgroup.kill`（现状：`rpc_server.py:1028-1043` 已分派给 backend/runner）；`killpg` 仅作兜底且不得作为“已证明”依据；`sandbox_cleanup_unverified` 必须映射为 `execution_outcome_unknown`（现状已如此）。
- 证据：子进程 `setsid` 逃逸后仍被 `cgroup.kill` 回收，`populated=0`。

### 3.5 OOM / 超时 / 取消

- 现状：墙钟 deadline、`cpu.stat` 累计预算、输出溢出、取消 tombstone 均有；**OOM 无专项**。
- 接入点：
  1. 叶子写 `memory.oom.group=1`；终态前读 `memory.events`（`oom`、`oom_kill`）与 `memory.peak`；
  2. 子进程非 0 且有 `oom_kill>0` → `sandbox_memory_limit`（新错误码，加入 `worker.ts` 终态集合）；
  3. 区分 `sandbox_cpu_limit`（累计）、`sandbox_timeout`（墙钟）、`sandbox_output_limit`；
  4. 取消：tombstone 先写、后 kill；清理不证明 → unknown（现状）。
- 证据：真实 OOM 用例必须同时有 `memory.events` 原始内容 + cgroup 已删 + 父进程返回码。

### 3.6 产物导出

- 现状：payload 帧协议 → 控制器校验 base64/大小/sha256 → 终端先杀组并证明空 → 以 0600 `O_EXCL|O_NOFOLLOW` 写入 owner-only 目录 → runner `scientific_store.publish` → Node 用 receipt 身份 + 内容 sha 再校验（`a1_sandbox_session.py:600-699`、`a1_control_runner.py:490`）。
- 接入点：补“产物落盘目录与 `/work` 的 dev/ino 校验”（现状已对 destination 做）；把 32MiB 上限与控制器 `memory.max` 的下限写入部署校验；导出失败必须整体失败，不得部分发布（现状满足）。
- 证据：跨 run receipt 不可复用、内容 hash 与身份 hash 不同、清理证明先于发布。

---

## 4. 文件级改动、开关、回滚

### 4.1 文件级改动（规划，未实施）

| 文件 | 改动 | 风险 |
|---|---|---|
| `services/biomni-worker/biomni-worker.service.example` | `Delegate=yes`/`DelegateSubgroup=worker`；`ProtectControlGroups=no`；`RestrictNamespaces=` 放宽；新增 `BIOMNI_SANDBOX_*`；保留 `KillMode=control-group` | 与现有加固叙事冲突，需文档同步；systemd 版本差异 |
| `services/biomni-worker/rpc_server.py` | `serve()` 启动清理/拒绝残留 `run-*`；新增 policy 一致性校验（如 broker 模式禁止 legacy A1_ENABLED） | 启动失败面变大；需回滚开关 |
| `services/biomni-worker/sandbox_backend.py` | `memory.oom.group=1`、`memory.events/peak` 读回、`sandbox_memory_limit`；`--size` tmpfs | 老内核无 `oom.group` → 需显式拒绝而非静默 |
| `services/biomni-worker/a1_control_runner.py` | 同步上述 cgroup 设置；OOM 归因映射；控制面 netns/unix broker（若选 B） | 控制面启动复杂度上升 |
| `services/biomni-worker/a1_sandbox_session.py` | `/work` 尺寸、产物内存预算校验 | 与现有 32MiB 上限交互 |
| `services/biomni-worker/adapter.ts` / `worker.ts` | 新失败码加入终态/恢复集合；不改变审批语义 | 终态分类错会把 unknown 当 completed |
| `scripts/biomni-audit/worker-isolation-acceptance.py`（新增） | Linux-only 验收脚本，产出 JSON 证据 | 只读为主，不动产品 |
| `.github/workflows/worker-isolation.yml`（新增） | self-hosted Linux + 委托 cgroup 的 `workflow_dispatch` job | runner 供给与安全 |

### 4.2 配置开关（均为“默认关闭/失败关闭”）

| 变量 | 默认 | 作用 |
|---|---|---|
| `BIOMNI_SANDBOX_POLICY` | 空（legacy） | 选择三条 policy 之一；空即 legacy（现被硬禁用） |
| `BIOGENIUS_TOOL_SANDBOX_ENABLED` | 0 | 打开固定工具沙箱 |
| `BIOGENIUS_A1_BROKER_ENABLED` | 0 | 打开 broker 控制面 |
| `BIOGENIUS_A1_DATA_ENABLED` | 0 | 打开科学输入/产物 |
| `BIOMNI_SANDBOX_CGROUP_ROOT` / `_BWRAP` / `_PYTHON` / `_RUNTIME_ROOT` / `_MAX_PIDS` | 空 / 32 | 沙箱路径与上限 |
| `BIOMNI_EGRESS_POLICY` | 空 | 必须精确等于 `deny-all-v1` / `broker-only-v1` |
| `BIOGENIUS_REVIEWED_SANDBOX_POLICY`（Node） | 空 | 只有 `bwrap-cgroup-v2-deny-v1` 才走沙箱 |
| `BIOMNI_SANDBOX_OOM_GROUP`（新增建议） | 1 | 0 仅用于老内核回滚 |

### 4.3 回滚

- 产品侧：把 `BIOMNI_SANDBOX_POLICY` 置空 / `BIOGENIUS_*_ENABLED=0` → 请求在 preflight 503，**不执行**；无 DB 迁移、无数据变更。
- 部署侧：回退 unit 文件 + `systemctl daemon-reload`；重启后 `serve()` 不监听即视为回滚成功。
- 运行期：残留 `run-*` 只允许“空组删除”；非空组不自动清理，交人工，避免误杀。
- 证据回滚：验收脚本只写 `audit_*` 目录，不触碰生产数据。

---

## 5. 测试矩阵（Linux only）

| # | 用例 | 层级 | Windows | Linux 无委托 | Linux 有委托 |
|---|---|---|---|---|---|
| T1 | policy 缺失/错配 → 503 | RPC 单测 | ✅ | ✅ | ✅ |
| T2 | 委托根不可写 / 控制器缺失 / 无 `cgroup.kill` → 503 | preflight | mock | ✅ | ✅ |
| T3 | 写入后读回（cpu/mem/swap/pids） | backend | mock | ❌ | ✅ |
| T4 | 内存 OOM → `sandbox_memory_limit` + `memory.events` | backend | mock | ❌ | ✅ |
| T5 | pids 压力 → EAGAIN / `pids.events` | backend | mock | ❌ | ✅ |
| T6 | cpu 限流 → `nr_throttled>0`；累计预算 → `sandbox_cpu_limit` | backend | mock | ❌ | ✅ |
| T7 | 墙钟超时 → `sandbox_timeout` | backend | mock | ❌ | ✅ |
| T8 | 取消（含 pre-claim tombstone）→ cancelled + 空组 | RPC→backend | mock | ❌ | ✅ |
| T9 | 整树终止（`setsid` 子进程）→ `populated=0` | backend | ❌ | ❌ | ✅ |
| T10 | 网络：payload 连宿主/broker 均失败；controller 仅 broker | session | ❌ | ❌ | ✅ |
| T11 | 只读：`/usr` 写失败、`/work` 写成功；输入快照不可改 | session | ❌ | ❌ | ✅ |
| T12 | 产物：16 文件/16MiB/32MiB 边界；hash 不符拒绝；清理先于发布 | session→Node | mock | ❌ | ✅ |
| T13 | 崩溃残留 `run-*` → 启动拒绝/清理 | rpc_server | mock | ✅ | ✅ |
| T14 | 全链路 Node→HTTP→RPC→bwrap→产物→receipt | e2e | ❌ | ❌ | ✅（需 runner） |

“mock”= 假 cgroup 文件系统下的单元测试，只能证明分支逻辑，**不能**替代 T3–T12 的真实内核证据。

---

## 6. 三个最小可合并切片

> 顺序按“先让部署能起来，再让失败可解释，最后让证据可复现”。每片都可独立 review、独立回滚。

### S1：部署单元与预检对齐（最小，无行为变更）

- 改 `biomni-worker.service.example`：`Delegate=yes` / `DelegateSubgroup=worker` / `ProtectControlGroups=no` / `RestrictNamespaces=` 放宽，补 `BIOMNI_SANDBOX_*` 注释与示例值。
- 改 `rpc_server.py`：`serve()` 对**所有** policy 调用 `preflight`（现在只对固定工具 policy；broker 模式要等第一次请求才暴露配置错误）；启动扫描 `run-*`，空组删除、非空拒绝启动；policy 与开关一致性校验。
- 测试：`test_rpc.py` 增 mock 用例（T1/T2/T13）；新增 Linux-only `test_sandbox_linux.py`（`skipUnless` 委托根存在）覆盖 T2/T13。
- 合并标准：所有开关关闭时行为与现在**逐字节一致**；打开时若环境不满足，启动失败并给出具体错误码。
- 风险：unit 加固叙事变化需在 README/证据中同步；systemd 版本需 ≥252（否则用 `systemd-run --scope -p Delegate=yes` 包装）。

### S2：OOM 归因与内存事件（小，改动集中）

- `sandbox_backend.py` + `a1_control_runner.py`：叶子写 `memory.oom.group=1` 并读回；终态前读 `memory.events`/`memory.peak`；新增 `sandbox_memory_limit`。
- `adapter.ts`/`worker.ts`：新错误码加入终态集合与恢复分类。
- 测试：mock 文件系统单测（T4 分支）+ Linux-only 真实 OOM 用例（T4）；无委托环境 skip 并明确原因。
- 合并标准：OOM 用例必须同时具备 `memory.events` 原文、`populated=0`、错误码三件套；缺一不算通过。
- 风险：老内核（<5.0 或未开 `CONFIG_MEMCG`）无 `oom.group` → 必须 fail closed（`sandbox_cgroup_setting_unavailable`），不能静默降级。

### S3：Linux 验收 harness 与 CI job（不改产品代码）

- 新增 `scripts/biomni-audit/worker-isolation-acceptance.py`：在给定委托根下跑 T2–T12，输出 JSON（命令、退出码、原始 cgroup 文件、时间戳、host/kernel）。
- 新增 `.github/workflows/worker-isolation.yml`：`workflow_dispatch` + self-hosted Linux，矩阵 = 有/无委托；无委托必须产出“阻塞”，不得 green。
- 测试：workflow 自身用 `actionlint`/dry-run；脚本在 Windows 上直接 `unsupported` 退出（非 0 且明确原因）。
- 合并标准：报告能区分“代码分支通过”与“内核能力通过”；无委托时结论必须是 `blocked`，不是 `passed`。
- 风险：self-hosted runner 供给与隔离；不要把该 job 设为 required check，直到连续 N 次稳定。

---

## 7. 风险与所需基础设施

### 7.1 风险

1. **unit 与沙箱互斥**（最高）：不改 unit 就打开 policy 必失败；改了 unit 会削弱现有 systemd 加固，需重新做威胁建模。
2. **“宿主树只读”≠“最小镜像”**：bwrap 方案把 `/usr /bin /lib` 暴露给生成代码；只能靠“部署保证无凭据”这一运维承诺。
3. **tmpfs 无独立磁盘配额**：`/work` 写入计入 cgroup memory，写满表现为 OOM，易被误判；需 `--size` + 产物上限 + 文档。
4. **OOM 归因缺失**：现状无法证明“是内存超限而不是代码崩溃”，不能写进证据。
5. **控制面出网仅逻辑约束**：控制器进程在宿主 netns，内核不拦；要么 netns+unix socket，要么 nftables cgroup 匹配。
6. **残留 cgroup**：崩溃后 `run-*` 目录可能残留；不清理会污染下一次 preflight/统计。
7. **证据口径**：Docker 探针、V46 云端、天河测试三类证据不可互相替代；任何“已接入”表述必须带 host/kernel/commit/命令/原始输出。
8. **legacy 路径仍在代码里**：`systemd-restricted-v1` 被常量硬禁用，但代码可被将来的改动误开；建议删除或加编译期断言。

### 7.2 需要的基础设施

- Linux 主机（或 CI runner）：kernel ≥ 5.0（建议 ≥ 6.x）、systemd ≥ 252、cgroup v2 unified、`Delegate=yes` 可用；
- 非 root 专用账号（`biomni-worker`），`/sys/fs/cgroup/<unit>/worker` 可写，`/var/lib/biomni-worker` 可写，源码只读；
- 宿主安装 `bubblewrap` ≥ 0.9（user namespace 可用）；`RestrictNamespaces` 允许 user/pid/net/ipc/uts；
- 固定 Python runtime（`BIOMNI_SANDBOX_PYTHON`，路径在 runtime root 下）、Biopython 等固定依赖；
- broker（独立 UID、loopback 或 unix socket、per-run capability、固定模型与价格快照）；
- 一个可选的独立验收 VM（与生产隔离），用于 T14 全链路；
- 天河现状：普通账号无 sudo、cgroup v2 未委托 → **不能**作为验收主机（ledger:79/123）。

---

## 8. 明确不做 / 不声称

- 不声称 Worker 已接入容器运行时：代码里没有镜像、没有 `--read-only` 根、没有 seccomp profile。
- 不声称 OOM/整树终止已证明：缺 `memory.events` 与 Linux 实测。
- 不把 `test_rpc.py` 的 290 项通过当作隔离验收：它们是 mock/契约测试，天河 cgroup 仍不可用。
- 不把 Docker 探针结果写进 Worker 证据；它只证明内核能力。
- 不把 V46 云端固定工具证据外推为“任意 A1 代码已隔离”；`research.md:54` 明确全链路是另一项验收。

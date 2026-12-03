# 部署单 — A1 内核规范树对齐（2026-12-02）

> 状态：**操作手册（未执行）**。本文不含任何已发生的产线变更。
> 依据：`E:/rea-20261202/Q6-DATA-LAKE-20261202.md`、`Q7-DATA-LAKE-RECONCILE-20261202.md`、
> `README.md` §三。凡本文与上述报告冲突，以报告为准；报告没写的一律标「未验证」。
> 核验器：`scripts/a1-canonical-tree-verify.sh`（本 PR 新增，只读，无网络）。

---

## 1. 一句话现状

**代码不缺，缺的是位置。** 共享数据湖的自动接线在 `d8e74146` 已经完全写好，
真正在跑的原型树逐字节等于 HEAD；停在 11-21 的是**规范副本**，
而唯一让共享湖生效的开关只活在一个临时 unit 的 drop-in 里。
于是「规范树里 grep 不到函数」被读成了「代码没部署」。

## 2. 三棵树（取证值，2026-12-02 01:45–02:05 UTC）

| 角色 | 路径 | 大小 | sha256 | 对应提交 |
|---|---|---:|---|---|
| 仓库 HEAD | `services/biomni-worker/a1_kernel_server.py` | 69743（LF） | `fdacd237f3bc2728ae394b37ed28e6edd241f50a23f26db094f7f483dc984883` | `d8e74146`（12-01） |
| 运行树 | `/opt/biomni/a1-kernel-prototype/app/a1_kernel_server.py` | 69743 | 同上（逐字节相同） | `d8e74146` |
| 规范副本 | `/opt/biomni/app/services/biomni-worker/a1_kernel_server.py` | 60964 | `9c352cbe2dbe017fbdf8abcb4857b7050063bb146e75f6e5faddf9f7aeb95d29` | `82b1daba`（11-21） |

- 本地复核（本 PR 的 worktree，基点 `origin/main a5c4f91f`）：
  `sha256sum services/biomni-worker/a1_kernel_server.py` = `fdacd237…`，1623 行。
  也就是说 12-01 之后该文件没有再改过。
- 运行 unit：`a1-kernel-proto.service`，`User=ubuntu`，
  `ExecStart=/opt/biomni/a1-kernel-prototype/venv/bin/python /opt/biomni/a1-kernel-prototype/app/a1_kernel_server.py`，
  自 `2026-12-01 05:40:08 UTC` 起 active，监听 `127.0.0.1:18796`。
- 规范树缺的 7 个函数（`^def` 名字差集，运行树 vs 仓库为 0）：

```
_inside
_max_retries_from_env
_sandbox_config_from_env
_sandbox_session_dir
link_shared_data_lake
shared_data_lake_root
stage_skill_files
```

- 规范树同时缺的模块：`kernel_skills.py`、`a1_kernel_sandbox.py`、`a1_sandbox_egress.py`；
  `a1_sandbox_session.py` 缺共享湖只读绑定（HEAD 在 `:409-413`）。运行树只缺
  `a1_sandbox_egress.py`（bwrap 出网代理，`persistent` 执行器不用）。
- 开关：`/etc/systemd/system/a1-kernel-proto.service.d/20-shared-data-lake.conf` 一行
  `Environment="BIOMNI_A1_KERNEL_SHARED_DATA_LAKE=/opt/biomni/data-lake"`；
  `/etc/biomni-worker/*.env` 里没有这个键。
- 数据湖：`/opt/biomni/data-lake`，76 个数据文件 + 2 个清单点文件（`ls -A` = 78），
  15,050,945,988 B。

## 3. 顺序

> 原则：**先把判据跑出来，再动任何东西**。每一步都给出「怎么判 ok」。

### 步骤 0 — 留底（不改任何文件）

```bash
cd /opt/biomni/app            # 或任意含本脚本的仓库副本
bash scripts/a1-canonical-tree-verify.sh --json > /var/tmp/a1-tree-before.json
sha256sum services/biomni-worker/a1_kernel_server.py
systemctl cat a1-kernel-proto.service > /var/tmp/a1-proto-unit-before.txt
```

判据：`a1-tree-before.json` 落盘成功；后两步输出可读。
这一步就是把第 2 节的三行 sha 变成「本机此刻」的事实，出问题时可对照。

### 步骤 1 — 核验四道闸（仍不改任何东西）

```bash
bash scripts/a1-canonical-tree-verify.sh \
  --canonical /opt/biomni/app \
  --running   /opt/biomni/a1-kernel-prototype/app \
  --lake      /opt/biomni/data-lake \
  --run-as    ubuntu
```

预期（对齐前）：`tree` fail、`functions` fail、`env` fail（三个键都不在 env 文件里）、
`owner` 取决于 `--run-as` 与目录属主。全 ok 就说明已经对齐，不必往下走。

### 步骤 2 — 同步**整棵**树，不要单文件

同步粒度是 `services/biomni-worker/` 这个目录（含全部 `.py`），不是单个文件。

> **不要**把原型运行树 `rsync --delete` 到规范树：原型树是扁平 `app/`，只有运行
> 内核需要的那几个模块，**没有 `rpc_server.py`**（而 `biomni-rpc-a1` 跑的正是规范树
> 里的这份），`--delete` 会把规范树里其余的 `.py` 一并删掉。

以仓库 HEAD 为源，只增不删：

```bash
# 在含本仓库的服务主机上（工作区必须与 origin/main 同源，先 git status 确认干净）
git -C /path/to/bioagent rev-parse --short HEAD      # 记录此值为回滚点
rsync -a --exclude '__pycache__' \
  /path/to/bioagent/services/biomni-worker/ \
  /opt/biomni/app/services/biomni-worker/
```

同步后逐文件核对（应全部与仓库相同）：

```bash
for f in a1_kernel_server.py a1_sandbox_session.py a1_kernel_sandbox.py \
         kernel_skills.py a1_sandbox_payload.py a1_sandbox_egress.py; do
  sha256sum "/opt/biomni/app/services/biomni-worker/$f"
done
```

判据（同步后立刻重跑，只关心前两道闸）：

```bash
bash scripts/a1-canonical-tree-verify.sh --canonical /opt/biomni/app \
  --running /opt/biomni/a1-kernel-prototype/app --lake /opt/biomni/data-lake
# gate=tree status=ok
# gate=functions status=ok
sha256sum /opt/biomni/app/services/biomni-worker/a1_kernel_server.py   # 应为 fdacd237…
python -c 'import sys; sys.path.insert(0,"/opt/biomni/app/services/biomni-worker"); import a1_kernel_server'  # 不应 ModuleNotFoundError
```

### 步骤 3 — 把开关落到规范 env

两处都要有（同值无副作用）：

1. env 文件（长期口径）：把 `deploy/a1-kernel/a1-kernel.env.example` 里的
   `BIOMNI_A1_KERNEL_SHARED_DATA_LAKE` / `BIOMNI_SOURCE_ROOT` / `BIOMNI_SANDBOX_RSCRIPT`
   三行抄进目标 unit 的 env 文件（原型 unit 是 `/etc/biomni-worker/a1-kernel-proto.env`，
   正式 unit 是 `/etc/biomni-worker/a1-kernel.env`）。
2. drop-in（本 unit 强制）：`deploy/gcp-a1/a1-kernel-shared-data-lake.conf.example` →
   `/etc/systemd/system/<unit>.d/20-shared-data-lake.conf`。

为什么要两处、为什么是 drop-in 而不是只写 env：systemd 先应用全部 `EnvironmentFile=`，
再应用全部 `Environment=`，所以 drop-in 的 `Environment=` 一定能压过 env 文件；
反过来只写 env 文件时，unit 级任何一条 `Environment=` 都可能把开关顶掉。
详见 drop-in 文件头的注释。

判据：

```bash
bash scripts/a1-canonical-tree-verify.sh --env-file /etc/biomni-worker/a1-kernel-proto.env \
  --env-file /etc/systemd/system/a1-kernel-proto.service.d/20-shared-data-lake.conf
# gate=env status=ok
```

> 注意：env 闸按「给定文件的并集」判定。想确认三个键都在**同一个文件**里，
> 就只传那一个 `--env-file`。

### 步骤 4 — 验属主（切 unit 之前）

内核以 `User=` 建符号链接，目录属主不一致时 `os.symlink` 拿 errno 13，
而 `link_shared_data_lake` 会把它静默吞成 `linked: 0`。

```bash
bash scripts/a1-canonical-tree-verify.sh --run-as ubuntu --lake /opt/biomni/data-lake
bash scripts/a1-canonical-tree-verify.sh --run-as ubuntu --lake /opt/biomni/data-lake --write
# 第二行才真建探针；退出时应看到 probe=cleaned path=/opt/biomni/data-lake/.a1-canonical-tree-probe.<pid>
ls -A /opt/biomni/data-lake | grep a1-canonical-tree-probe   # 应为空
```

若目标 unit 的 `User=` 是 `a1-worker`，把 `--run-as` 换成 `a1-worker` 再跑一次：
`2026-12-02` 实测 `a1-worker` 在 `ubuntu:ubuntu 0755` 的目录下写会 `reason=owner_unwritable`，
此时必须先 `chown` 会话树或把 unit 统一成 `ubuntu`（两者取舍见 Q7 §三，**本文不替你选**）。

### 步骤 5 — 切 unit

```bash
systemctl daemon-reload
systemctl stop  a1-kernel-proto.service
# 启动指向规范树的 unit（正式 unit 由 deploy/a1-kernel/a1-kernel.service 安装）
systemctl start a1-kernel.service
sleep 3
systemctl --no-pager --lines=50 status a1-kernel.service
```

判据（三条一起看）：

```bash
# 1) 进程和 cgroup 落在新 unit 上
ps -eo user,args | grep a1_kernel_server | grep -v grep
# 2) 进程 environ 里真的有这两个键
tr '\0' '\n' < /proc/$(pgrep -f a1_kernel_server.py | head -1)/environ | grep -E 'SHARED_DATA_LAKE|SKILL_FILES_ROOT'
# 3) 新建一条会话后，链接数 = 78
ls -l /var/lib/biomni-kernel/conversations/<new-id>/biomni_data/data_lake | wc -l
```

第 3 条只能在切完之后做；`sharedLake.linked` 的正常值是 78（76 数据 + 2 清单）。

### 步骤 6 — 回滚点

切之前必须有下面四样，任何一样缺就先别切：

| 回滚要素 | 值 / 命令 |
|---|---|
| 旧 unit 定义 | `systemctl cat a1-kernel-proto.service`（含全部 drop-in）→ 存文件 |
| 旧 ExecStart 与树路径 | `/opt/biomni/a1-kernel-prototype/venv/bin/python …/a1-kernel-prototype/app/a1_kernel_server.py` |
| 旧版本快照 | `/opt/biomni/backups/a1-kernel-app-20261201-053939/a1_kernel_server.py`（62366 B，11-30 05:33） |
| 数据湖 | **不动**。15 GB 是全站唯一一份，盘已 183G/194G，不要删、不要重算 manifest |

回滚动作：`systemctl stop a1-kernel.service && systemctl start a1-kernel-proto.service`，
然后重跑步骤 1 的核验，`tree` 应回到 fail（规范树被切走）但 `running` 行仍是 `fdacd237…`。

## 4. 判据 ↔ reason code 对照表

四道闸的机器口径是 `gate=<name> status=ok|fail reason=<code>`，一出错先看 `reason`，
再看 `detail`（人读模式下同一行输出，JSON 模式下在 `gates[].detail`）。

| gate | reason | 含义 | 下一步 |
|---|---|---|---|
| tree | `tree_drift` | 见 detail：`canonical_kernel_missing` / `running_kernel_missing` / `repo_kernel_missing` / `canonical_sha!=repo_sha` | 分别检查路径是否存在、是否同步过整树 |
| functions | `missing_functions` | `detail=count=N names=a,b,c`，列出 HEAD 有、规范树缺的函数 | 说明仍是单文件/半棵树，回到步骤 2 同步整目录 |
| functions | `missing_functions` + `cannot_diff:kernel_file_unreadable` | 有一侧文件读不到，做不了差集 | 先修 tree 闸的缺文件 |
| env | `env_missing` | `no_env_files` = 一个文件都没给也没探测到；`see_stderr` = 逐文件缺键清单在 stderr | 按 stderr 的文件名+键名补，见步骤 3 |
| owner | `owner_unwritable` | `lake_missing` / `unknown_user` / `test_w_denied` / `probe_create_failed` | 属主或服务账号问题，见步骤 4 |
| owner | `skipped` | 没给 `--run-as`，属主闸未执行 | 切 unit 前必须给 `--run-as` 再跑 |
| owner | `unverified` | 非 root 且目标用户不同，无法 `runuser` | 用 root 或在目标机上以该用户跑 |

`owner` 闸默认只打印计划，`--write` 才建探针；建完由 `EXIT` trap 删除并打印
`probe=cleaned`。看到 `probe=cleaned` 才算这一步闭环。

## 5. 为什么不能只补 `a1_kernel_server.py`

1. 新文件在**模块级** `import kernel_skills`（`a1_kernel_server.py:54`），
   规范树没有 `kernel_skills.py` → 直接 `ModuleNotFoundError`，unit 起不来。
2. 同一份代码还依赖 `a1_kernel_sandbox.py`（`_sandbox_config_from_env` 等）与
   `a1_sandbox_session.py` 的共享湖只读绑定；只补主文件会得到
   「导入失败」或「导入成功但共享湖挂不进沙箱」两种半成品。
3. 规范树缺的是 **7 个函数跨 3 个文件**，函数差集正是 `functions` 闸要挡的东西：
   单文件补丁能让 `tree` 看起来接近，但 `functions` 仍会列出缺口。

## 6. 未验证项（不要当成事实引用）

- `/opt/biomni/app/public/skill-files` 是否存在、内容是否完整。
- `/opt/biomni/backups/…-20261201-053939/` 里除 `a1_kernel_server.py` 之外是否还有别的文件。
- 只增不删的 `rsync` 会留下 82b1daba 的旧模块；残留是否被 import（是否与新版同名冲突）**未验证**。
- 规范树内是否存在运维手写补丁（同步前需人工确认）**未验证**。
- 切到正式 unit 后 `BIOMNI_A1_KERNEL_EXECUTOR` 取 `bwrap` 时，共享湖只读挂载与
  出网代理在真机上的表现（HEAD 代码已绑定，但本机仍是 `persistent`，未启用）。
- 本文所有 `systemctl` 命令均**未执行**；本 PR 只提交脚本与文档。

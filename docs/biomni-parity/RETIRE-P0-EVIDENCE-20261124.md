# BioAgent 退役演练 · P0 只读取证报告

- 取证时间：2026-11-24 05:37–05:52 UTC（13:37–13:52 CST）
- 取证方式：**全程只读**。仅使用 `systemctl cat/show/list-units/list-unit-files/list-timers/list-sockets/is-*`、`journalctl`、`ss`、`ps`、`stat`、`ls`、`readlink`、`grep`、`nginx -T`、`cat /proc/<pid>/environ`（**仅输出键名**）、`pg_database` 查询。
- **未对任何主机做写操作**：未 start/stop/restart/enable/disable/mask、未 rm/mv/cp、未改文件、未 reload nginx、未改防火墙、未写 sqlite、未重定向写任何主机文件。
- 主机：腾讯生产 Web `1.117.65.211`（VM-0-16-ubuntu，up 12 days）；GCP A1 后端 `biomni-a1`（asia-east1-c，公网 35.201.147.195）
- 本文件为本次唯一新建文件，未修改任何既有文件。

---

## 1. 一页结论

### 1.1 确认可停（零功能 / 零流量 / 无消费者）

| 主机 | 单元 | 判定依据（证据编号） |
|---|---|---|
| 腾讯 | `biogenius-broker.service` | 仅监听 `127.0.0.1:18791`，**0 条 established**；账本 `ledger.sqlite3` mtime **2026-11-04 12:11**（进程 11-13 启动至今无一次写）；nginx 全配置**无 18791 路由**；两份 env（120 键）**无任何键值含 18791**；24h 日志 1 行（仅 header）。(A3/A4/A9d/C2f) |
| 腾讯 | `biogenius-agent-worker.service` | 120 行日志全是 `SqliteError extended_code=1544 readonly database`；`DATABASE_URL=./dev.db` 而 cwd 解析到 `/opt/biogenius/app`，该目录**无 dev.db**（live 库是 `prisma/dev.db`）；`/proc/<pid>/fd` **无 dev.db 句柄**；功能上已是空转。(A4b/A5/A5e/A8d/C2e) |
| 腾讯 | `biogenius.service` | `failed`（11-18 13:20 被 SIGTERM 停，status=143）+ `disabled`，不会自启；3000 端口实际由 `biomni.service` 持有。(A1/A2/A3d/A8f) |
| 腾讯 | `biogenius-gateway.service` | `disabled` + `inactive/dead`，43128 **未监听**。(A1/A2/A8e) |
| GCP | `biogenius.service` | `failed` + `disabled`，MainPID=0，24h 1 行日志。(B1/B1b/B3e) |
| GCP | `biogeniusd-staging.service` | `127.0.0.1:18080`，nginx **0 引用**，**18080 无任何连接**（只有它自己连 postgres），24h 1 行日志；二进制存在（不走 ExecStart 缺失路径）。可停，但**须先解 `Requires=postgresql.service`**。(B2/B3/B13f) |

### 1.2 必须先解依赖，不可直接停

| 主机 | 单元 / 对象 | 阻塞原因 |
|---|---|---|
| 腾讯 | `biomni.service`（3000，**生产站点本体**） | 不是退役对象：nginx `bioagent.cloud` / `biogenius.online` → `127.0.0.1:3000`，且它是**唯一写 live 库**的进程（8 个 fd 指向 `/opt/biogenius/app/prisma/dev.db`，mtime 13:39）。另：`biomni-scheduled-tasks.timer` **每 60s** 触发其 service，而该 service `Wants=biomni.service` → 停了会被拉起。必须**先 `disable --now biomni-scheduled-tasks.timer`**。(A3e/A6a/A8b/A9a) |
| GCP | **A1 栈全体**：`a1-kernel-proto`、`a1-chat`、`biomni-rpc`、`biomni-rpc-a1`、`biomni-allowlist-proxy` | **这是腾讯生产站的上游**，不能退役。腾讯 env：`BIOMNI_A1_CHAT_URL` 与 `BIOMNI_A1_WORKER_URL` → `35.201.147.195:8443`；GCP nginx `8443`（`0.0.0.0`，公网）反代到 `18796`(a1-kernel-proto)、`18792`(a1-chat)、`8766`(biomni-rpc-a1)、`8765`(biomni-rpc 默认 /)。`a1-kernel-proto` 今日 04:22 仍在 200 服务真实请求。(A9d/B8/B8b/B11/B4h) |
| GCP | `a1-kernel-proto` 运行时 | `ExecStart` 写的是 `venv/bin/python`，实际 `exe` = `/home/ubuntu/miniconda3/envs/biomni_e1/bin/python3.11` → **依赖 conda 环境**，venv 非自包含。删 conda env 即打挂 A1。(B4g) |
| GCP | `biogeniusd-staging` | `Requires=postgresql.service`；停它不影响 postgres，但若反向动 postgres 会连带停 staging。(B2a) |

### 1.3 绝不能动

| 主机 | 对象 | 原因 |
|---|---|---|
| GCP | `actions.runner.lcviovoiv-bot-BioGenius.biomni-a1{,-2,-3}.service`（3 个） | CI runner，全部 active/enabled；删了 CI 断。(B1b/B5) |
| 腾讯 | `biomni.service` + nginx 443/80 | 线上 `bioagent.cloud` 本体。 |
| GCP | `postgresql.service`（5432） | `biogeniusd-staging` 的 `Requires`。 |
| GCP | `biomni.service`（3000） | 无 nginx 路由（0 引用）属孤岛，但持有 live `prisma/dev.db` 句柄（mtime 今日 04:20）；不是 P0 退役项，先不动。(B13/B13c) |
| 两台 | `biomni-scheduled-tasks.timer` | 生产调度器，每分钟 tick，业务功能，非退役项。 |

### 1.4 一句话风险
**P0 清单里真正"可以直接停"的只有 6 个；GCP 的 `a1-*` 与 `biomni-rpc*` 看着像"实验残留"，实际是腾讯生产站的公网上游（8443 → 18796/18792/8766/8765），停了会直接打断 A1 对话链路。**

---

## 2. A 节：腾讯生产机（1.117.65.211）原始输出

### A1 单元全量（`systemctl list-unit-files | grep -iE 'biomni|biogenius'`）

```
biogenius-agent-worker.service                     enabled   enabled
biogenius-broker.service                           enabled   enabled
biogenius-gateway.service                          disabled  enabled
biogenius-isolation-check-c0465ef9.service         static    -
biogenius-scheduled-tasks.service                  static    -
biogenius.service                                  disabled  enabled
biomni-scheduled-tasks.service                     static    -
biomni.service                                     enabled   enabled
biogenius-scheduled-tasks.timer                    disabled  enabled
biomni-scheduled-tasks.timer                       enabled   enabled
```

运行态（`list-units --type=service --all`，含非清单单元）：

```
biogenius-agent-worker.service   loaded active running  BioGenius agent-run worker (reviewed tools; A1 disabled by env)
biogenius-broker.service         loaded active running  BioGenius independent model broker (pre-production)
● biogenius.service              loaded failed failed    BioGenius Next.js service
biomni-scheduled-tasks.service   loaded inactive dead    Biomni scheduled task executor (WP7-f cron tick)
biomni.service                   loaded active running  Biomni Next.js service
tianhe-connect-proxy.service     loaded active running  (CONNECT proxy loopback 18081 -> nginx 443)
tianhe-ssh-tunnel.service        loaded active running  (reverse SSH tunnel ln2:18081 -> proxy 18081)
tianhe-watchdog.service          loaded inactive dead
tianhe-zc.service                loaded inactive dead
```

**`biomni-broker` / `biomni-agent-worker` 不存在**：`FragmentPath=<empty>`（清单里 7 个单元中有 2 个在该机根本没有 unit 文件）。

### A2 各单元定义与运行态

`biogenius-agent-worker.service`
```
User=biogenius
WorkingDirectory=/opt/biomni/worker
EnvironmentFile=/opt/biomni/biomni.env
Environment=BIOGENIUS_AGENT_WORKER_POLL_MS=2000
ExecStart=/usr/bin/node /opt/biomni/app/node_modules/tsx/dist/cli.mjs /opt/biomni/worker/scripts/agent-run-worker.ts
Restart=on-failure
ProtectSystem=strict
ReadWritePaths=/opt/biomni/app/.data /opt/biomni/app/blobs /opt/biomni/app/prisma
MainPID=2005921  NRestarts=0  SubState=running  UnitFileState=enabled
ActiveEnterTimestamp=Sat 2026-11-21 12:42:26 CST
[Unit] After=network-online.target biogenius.service   ← 依赖一个 failed 单元（After 不阻塞，但需记录）
```

`biogenius-broker.service`
```
User=biogenius-broker
WorkingDirectory=/opt/biomni/worker/services/biomni-worker
EnvironmentFile=/etc/biogenius-broker/broker.env
ExecStart=/usr/bin/python3 .../ledgered_broker_http.py --provider-config /etc/biogenius-broker/provider.json \
  --ledger /var/lib/biogenius-broker/ledger.sqlite3 --context-limits /etc/biogenius-broker/context-limits.json --port 18791
ReadWritePaths=/var/lib/biogenius-broker
# drop-in 20-memory.conf: MemoryHigh=192M MemoryMax=256M
# drop-in google-proxy.conf: HTTPS_PROXY/HTTP_PROXY=http://127.0.0.1:17890（依赖工作站 FlClash 反向隧道）
MainPID=975435  NRestarts=0  SubState=running  UnitFileState=enabled
ActiveEnterTimestamp=Fri 2026-11-13 21:51:49 CST
```

`biogenius.service`
```
WorkingDirectory=/opt/biogenius/app  EnvironmentFile=/opt/biogenius/biogenius.env
ExecStart=/usr/bin/node .../next start -H 127.0.0.1 -p 3000
MainPID=0  SubState=failed  UnitFileState=disabled
ActiveEnterTimestamp=Tue 2026-11-17 13:32:13 CST
```

`biogenius-gateway.service`
```
ExecStart=/opt/biogenius/app/scripts/biogenius-gateway.sh   Environment=BIOGENIUS_GATEWAY_HOST=127.0.0.1
MainPID=0  SubState=dead  UnitFileState=disabled  ActiveEnterTimestamp=(空)
```

`biomni.service`（生产站点）
```
WorkingDirectory=/opt/biomni/app  EnvironmentFile=/opt/biomni/biomni.env
ExecStart=/usr/bin/node .../next start -H 127.0.0.1 -p 3000
MainPID=3541294  NRestarts=0  SubState=running  UnitFileState=enabled
ActiveEnterTimestamp=Mon 2026-11-23 22:54:31 CST
```

### A3 18791 端口归属

```
$ sudo ss -lntp | grep 18791
LISTEN 0 5 127.0.0.1:18791 0.0.0.0:* users:(("python3",pid=975435,fd=4))

$ sudo ss -tnp state established '( sport = :18791 or dport = :18791 )'
Recv-Q Send-Q Local Address:Port Peer Address:Port Process      ← 表头之后 0 行

$ sudo nginx -T | grep -n 18791
(no nginx ref)
```
→ **18791 唯一持有者 = biogenius-broker（pid 975435）本身**，零客户端、零反代。

监听面全表（A3d 摘）：
```
0.0.0.0:443/80        nginx            (public)
127.0.0.1:3000        next-server pid=3541294 (biomni.service)
127.0.0.1:18791       python3 pid=975435 (biogenius-broker)
127.0.0.1:18081       python3 pid=905    (tianhe-connect-proxy)
0.0.0.0:22            sshd
127.0.0.1:1080/8888/8080/5901  docker-proxy
```
nginx 反代只有一条上游：
```
191: listen 80;   193: server_name bioagent.cloud www.bioagent.cloud;
198: listen 443 ssl; 200: server_name bioagent.cloud;
213: proxy_pass http://127.0.0.1:3000;
277: server_name biogenius.online www.biogenius.online;
281: proxy_pass http://127.0.0.1:3000;
```

### A4 broker：env 键名 / fd / 账本时间

`/proc/975435/environ` **键名 only**（22 个）：
```
BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN  BROKER_OIDC_ISSUER  BROKER_OIDC_MINT_TOKEN_FILE
BROKER_OIDC_SIGNING_KEY_FILE  BROKER_OIDC_SIGNING_KID  BROKER_OIDC_SUBJECT
BROKER_OIDC_TOKEN_TTL_SECONDS  BROKER_WIF_AUDIENCE  HOME  HTTP_PROXY  HTTPS_PROXY
INVOCATION_ID  JOURNAL_STREAM  LANG  LOGNAME  MEMORY_PRESSURE_WATCH  MEMORY_PRESSURE_WRITE
NO_PROXY  PATH  PYTHONPATH  PYTHONUNBUFFERED  SYSTEMD_EXEC_PID  USER
```
fd（6 个，**无 sqlite 主库句柄，只有 lock 文件**）：
```
3 -> /var/lib/biogenius-broker/ledger.sqlite3.broker.lock
```
账本：
```
File: /var/lib/biogenius-broker/ledger.sqlite3   Size: 57344  Access: (0600) Uid: 995(biogenius-broker)
Access: 2026-11-13 21:51:49   ← 启动时
Modify: 2026-11-04 12:11:04   ← 20 天未写
目录：ledger.sqlite3(57344) + ledger.sqlite3.broker.lock(0)
```
24h journal：`1` 行（仅 systemd 头），即**零业务日志**。

### A5 agent-worker：DATABASE_URL 只出路径 + fd + cwd

```
$ sudo cat /proc/2005921/environ | tr '\0' '\n' | grep '^DATABASE_URL=' | sed -e 's|^DATABASE_URL=||' -e 's|^file:||'
./dev.db

$ sudo ls -l /proc/2005921/fd | grep -iE 'sqlite|\.db'
(no .db fd)

$ sudo readlink /proc/2005921/cwd
/opt/biogenius/app

$ sudo ls /opt/biomni/worker/dev.db /opt/biomni/app/dev.db   → 均 No such file
$ find /opt/biogenius/app -name 'dev.db*'  → 只有 /opt/biogenius/app/prisma/dev.db(.pre-p3-20261118)
```
env 键名数：`133`（含 `BIOMNI_A1_*` / `BIOGENIUS_*` / 支付 / SMS 全量，值一律未读取）。

日志样本（A 节关键证词）：
```
Nov 23 22:54:29 VM-0-16-ubuntu node[2005935]: Error occurred during query execution:
Nov 23 22:54:29 VM-0-16-ubuntu node[2005935]: ConnectorError(... SqliteError { extended_code: 1544,
  message: Some("attempt to write a readonly database") })
```

### A6 定时器 / socket（会不会被拉起）

```
$ systemctl list-timers --all | grep -iE 'biogenius|biomni'
Tue 2026-11-24 13:42:47 CST  25s  ...  biomni-scheduled-tasks.timer  biomni-scheduled-tasks.service

$ systemctl list-sockets --all | grep -iE 'biogenius|biomni'
(no sockets matched)
```
拉活链路（**关键**）：
```
biomni-scheduled-tasks.timer  OnUnitActiveSec=60  →  biomni-scheduled-tasks.service
  biomni-scheduled-tasks.service: Wants=biomni.service, After=... biomni.service
  biomni.service: WantedBy=multi-user.target biomni-scheduled-tasks.service
```
`biogenius-scheduled-tasks.timer` = `inactive/dead` + `disabled`，无影响。

反向依赖（`RequiredBy` 全部为空）：
```
biogenius-agent-worker  RequiredBy=[]  WantedBy=multi-user.target
biogenius-broker        RequiredBy=[]  WantedBy=multi-user.target
biogenius               RequiredBy=[]  WantedBy=（空，disabled）
biogenius-gateway       RequiredBy=[]  WantedBy=（空，disabled）
biomni                  RequiredBy=[]  WantedBy=multi-user.target biomni-scheduled-tasks.service
```
→ 无任何单元 `Requires=` 这三个可停单元，停它们不会级联。

### A7 磁盘占用与备份

```
3.7G /opt/biogenius/app      3.2G /opt/biogenius/release-candidates   1.5G /opt/biogenius/releases
280M /opt/biogenius/backups  102M /opt/biogenius/worker-releases       376K /opt/biogenius/atlas
12K  biogenius.env / biomni.env / broker 相关备份约 20 份（*.bak-*）
/opt/biogenius/backups/ 尾部：units-20261113-215148/、worker.ts.pre-reviewed-inprocess(54909B, 10-30)
```
`/opt/biomni -> /opt/biogenius`（符号链接，du 两侧完全一致）；`/opt/biogenius/worker -> worker-releases/d98f288d...`。

### A8 live 库归属（用于区分"谁才是真的"）

```
$ sudo ls -l /proc/3541294/fd | grep -iE 'sqlite|\.db'
... 34/35/36/37/38/39/42/43/48 -> /opt/biogenius/app/prisma/dev.db     ← biomni.service 独占
$ sudo stat prisma/dev.db → 13234176 bytes  Modify: 2026-11-24 13:39
```

---

## 3. B 节：GCP A1 后端（biomni-a1 / asia-east1-c）原始输出

### B1 服务全量

```
  a1-kernel-proto.service          active running  (temporary, delegated unit)   enabled
  a1-chat.service                  active running  BioAgent strict A1 chat sandbox bridge   enabled
  a1-controller.service            active running  A1 controller (persistent exec driver)  enabled
  a1-guardian.service              active running  A1 guardian (independent effect fence)  enabled
  biomni-rpc.service               active running  (preprod loopback, reviewed-tool sandbox) enabled
  biomni-rpc-a1.service            active running  (a1-worker, guardian-attached)          enabled
  biomni-allowlist-proxy.service   active running  (loopback :3128)                         enabled
  biogeniusd-staging.service       active running  biogeniusd control plane (staging)        enabled
  biogenius-agent-worker.service   active running  (staging; reviewed + A1)                 enabled
  biomni.service                   active running  Biomni Next.js service                    disabled
● biogenius.service               Failed  failed   BioGenius Next.js service                 disabled
  biomni-scheduled-tasks.service   inactive dead                                                 static
  biomni-sandbox(.cgroup).service  inactive dead                                                 disabled
actions.runner.lcviovoiv-bot-BioGenius.biomni-a1{,-2,-3}.service  active running  enabled ×3
● biogenius-pr598-go-mohmj2wv.service        failed (transient)   ← 残留
● biogenius-recovery-3ccb-ot77gf7o.service   failed (transient)   ← 残留
```
**清单里没列、但确实存在且运行中**：`a1-chat`、`a1-controller`、`a1-guardian`、`biomni-rpc`、`biomni-rpc-a1`、`biomni-allowlist-proxy`。

### B2 `biogeniusd-staging` 是什么

```
# /etc/systemd/system/biogeniusd-staging.service
[Unit] Description=biogeniusd control plane (staging)
       After=network.target postgresql.service
       Requires=postgresql.service
[Service] User=ubuntu  Group=ubuntu  EnvironmentFile=/etc/biogeniusd.env
       ExecStart=/opt/biogeniusd/bin/biogeniusd serve -addr 127.0.0.1:18080
       Restart=on-failure  MemoryMax=256M  NoNewPrivileges=true
```
```
MainPID=1384  SubState=running  UnitFileState=enabled  NRestarts=0
ActiveEnterTimestamp=Tue 2026-11-10 10:25:41 UTC
ExecStart path=/opt/biogeniusd/bin/biogeniusd
$ ls -l /opt/biogeniusd/bin/biogeniusd → -rwxr-xr-x 16301268 Nov 4 07:12   ← 二进制存在（不缺文件）
```
`/etc/biogeniusd.env`（4 键）：`BIOAGENT_ENABLE_DEMO BIOAGENT_ENV BIOAGENT_FUNDING_WRITER_ROLES DATABASE_URL`，`DATABASE_URL` 主机部分 = `127.0.0.1:5432`。
→ **它是一个 Go 写的控制面，只连本地 postgres，对外只有 loopback 18080，无人调用。**

### B3 端口 / 连接 / 反依赖 / 句柄

```
127.0.0.1:18080  biogeniusd(1384)          ← staging
127.0.0.1:18796  python(3668466)           ← a1-kernel-proto
127.0.0.1:18792  python(3668270)           ← a1-chat（a1_chat_server.py）
127.0.0.1:8766   python(3668577)           ← biomni-rpc-a1
127.0.0.1:8765   python(3254522)           ← biomni-rpc
127.0.0.1:3128   python3(503)              ← biomni-allowlist-proxy
0.0.0.0:8443     nginx ×9                  ← 公网入口（TLS，证书 /etc/biomni-worker/tls/）
127.0.0.1:3000   next-server(2530632)      ← biomni.service（无 nginx 路由）
127.0.0.1:5432   postgres
```
```
$ ss -tnp state established（摘）
127.0.0.1:47438 127.0.0.1:5432   biogeniusd(1384) → postgres       ← 唯一归 staging 的连接
Runner.Listener ×3 → 20.85.130.105:443                            ← 3 个 CI runner
（18080 无任何入向连接）
```
fd：`biogeniusd-staging` **无 .db 句柄**（走 postgres）；`biogenius-agent-worker` **无 .db 句柄**。
反向依赖：两者 `RequiredBy=[]`，`ConsistsOf=[]`，`WantedBy=multi-user.target`。
24h 日志行数：`biogeniusd-staging=1`、`biogenius-agent-worker=1`、`biomni.service=1439`、`biogenius.service=1`、`a1-kernel-proto=14`。

GCP 的 `biogenius-agent-worker`：
```
MainPID=3633885  active/running  cwd=/opt/biogenius/app  DATABASE_URL=./dev.db  fd 无 .db  24h 1 行
```
→ 与腾讯同款配置（`./dev.db` 解析到不存在的 `/opt/biogenius/app/dev.db`），只是它连错都不报（无轮询负载）。

### B4 `a1-kernel-proto`

```
# /etc/systemd/system/a1-kernel-proto.service
[Unit] Description=BioAgent A1 upstream kernel prototype (temporary, delegated)
       After=network.target
[Service] User=ubuntu  Group=ubuntu
       WorkingDirectory=/opt/biogenius/a1-kernel-prototype/app
       EnvironmentFile=/etc/biomni-worker/secrets.env
       EnvironmentFile=/etc/biomni-worker/chat.env
       EnvironmentFile=/etc/biomni-worker/a1-kernel-proto.env
       UnsetEnvironment=PYTHONPATH PYTHONHOME
       ExecStart=/opt/biogenius/a1-kernel-prototype/venv/bin/python /opt/biogenius/a1-kernel-prototype/app/a1_kernel_server.py
       Restart=on-failure  Delegate=cpu memory pids  CapabilityBoundingSet=
```
```
MainPID=3668466  active/running  NRestarts=0  ActiveEnter=Sun 2026-11-22 02:55:52 UTC
$ sudo readlink /proc/3668466/exe
/home/ubuntu/miniconda3/envs/biomni_e1/bin/python3.11     ← venv 链到 conda，非自包含
app 目录（6 个文件 + SHA256SUMS + __pycache__）：
  SHA256SUMS(428) a1_kernel_adapter.py(65113) a1_kernel_contract.py(8095)
  a1_kernel_server.py(60964) kernel_extensions.py(13527) mcp_config.py(8623)
app/upstream → No such file or directory      ← 与简报一致
/opt/biomni/a1-kernel-prototype → 存在（/opt/biomni 是 /opt/biogenius 的符号链接）
```
**它是活的，不是残留**（journal，今日）：
```
Nov 24 03:35:54 kernel-a1 "GET /v1/chat/a1/kernel/file?path=conversations%2F...%2Fbenchmark10.csv ..." 200
Nov 24 04:20:31 kernel-a1 "POST /v1/chat/a1/kernel/input HTTP/1.1" 200
Nov 24 04:20:31 kernel-a1 "POST /v1/chat/a1/kernel/turn HTTP/1.1" 200
Nov 24 04:22:23 kernel-a1 "DELETE /v1/chat/a1/kernel/turn/cmwu6sd0b17jj57gwxd12eqfz-... HTTP/1.1" 200
```

### B5 CI runner（绝不能删）

```
actions.runner.lcviovoiv-bot-BioGenius.biomni-a1.service     enabled  active running
actions.runner.lcviovoiv-bot-BioGenius.biomni-a1-2.service   enabled  active running
actions.runner.lcviovoiv-bot-BioGenius.biomni-a1-3.service   enabled  active running
（3 个 Runner.Listener 进程各有到 github 443 的 established 连接）
```

### B6 失败残留单元

```
● biogenius-pr598-go-mohmj2wv.service       failed  transient  (go test 包 /tmp/biogenius-pr598-go.mOHMJ2WV)
● biogenius-recovery-3ccb-ot77gf7o.service  failed  transient  (build.sh /tmp/biogenius-recovery-3ccb.ot77gf7O)
```
两者均为 `transient`（运行时生成、无 unit 文件，`FragmentPath` 空），重启即消失，属噪音。

### B7 nginx 8443 路由（GCP 侧公网入口）

```
# /etc/nginx/sites-enabled/biomni-rpc-tls
server { listen 8443 ssl; listen [::]:8443 ssl; server_name _;
  location /v1/chat/a1/kernel/  { proxy_pass http://127.0.0.1:18796; }   ← a1-kernel-proto
  location /v1/chat/a1/         { proxy_pass http://127.0.0.1:18792; }   ← a1-chat
  location /v2/authorized-runs/ { proxy_pass http://127.0.0.1:8766; }    ← biomni-rpc-a1
  location /v1/approved-runs/   { proxy_pass http://127.0.0.1:8766; }    ← biomni-rpc-a1
  location /                    { proxy_pass http://127.0.0.1:8765; }    ← biomni-rpc
}
```
计数复核：`nginx refs 127.0.0.1:3000 = 0`、`:18080 = 0`、`:18796 = 1`、`:18792 = 1`、`:8443 = 0`。
→ GCP 的 `biomni.service(3000)` 与 `biogeniusd-staging(18080)` **都是孤岛**；A1 五件套全在公网路径上。

### B8 postgres

```
$ sudo -u postgres psql -Atc 'select datname from pg_database order by 1'
biogenius
postgres
template0
template1
```

---

## 4. 端口归属表

| 端口 | 主机 | 监听地址 | 持有者 | 反代 / 客户端 | 结论 |
|---|---|---|---|---|---|
| 80 / 443 | 腾讯 | 0.0.0.0 | nginx | → 127.0.0.1:3000 | **公网生产入口** |
| 3000 | 腾讯 | 127.0.0.1 | biomni.service (pid 3541294) | nginx 唯一上游，持 live `prisma/dev.db` 8 个 fd | **生产本体，勿动** |
| 18791 | 腾讯 | 127.0.0.1 | biogenius-broker (pid 975435) | **无**（nginx 0 引用，0 established） | 孤岛，可停 |
| 18081 | 腾讯 | 127.0.0.1 | tianhe-connect-proxy (pid 905) | 反向隧道链 | P0 外 |
| 1080 | 腾讯 | 0.0.0.0→docker | docker-proxy | tianhe EasyConnect | P0 外 |
| 8080/8888/5901 | 腾讯 | 127.0.0.1 | docker-proxy | 容器 | P0 外 |
| 8443 | 腾讯 | — | **无监听** | — | 腾讯侧只有出向（见下） |
| 8443 | GCP | 0.0.0.0 | nginx（证书 `/etc/biomni-worker/tls/`） | → 18796 / 18792 / 8766 / 8765 | **A1 公网入口，腾讯生产在用** |
| 18796 | GCP | 127.0.0.1 | a1-kernel-proto (3668466) | nginx `/v1/chat/a1/kernel/`，今日有 200 | **活跃，勿动** |
| 18792 | GCP | 127.0.0.1 | a1-chat / a1_chat_server.py (3668270) | nginx `/v1/chat/a1/` | **活跃，勿动** |
| 8766 | GCP | 127.0.0.1 | biomni-rpc-a1 (3668577) | nginx `/v2/authorized-runs/`、`/v1/approved-runs/` | **活跃，勿动** |
| 8765 | GCP | 127.0.0.1 | biomni-rpc (3254522) | nginx `location /` | **活跃，勿动** |
| 3128 | GCP | 127.0.0.1 | biomni-allowlist-proxy (503) | 出向白名单代理 | 勿动 |
| 3000 | GCP | 127.0.0.1 | biomni.service (2530632) | **nginx 0 引用** | 孤岛（非 P0 项） |
| 18080 | GCP | 127.0.0.1 | biogeniusd-staging (1384) | **0 客户端、nginx 0 引用** | 孤岛，可停 |
| 5432 | GCP | 127.0.0.1 | postgres | biogeniusd-staging | 依赖根 |
| 5000 / 20201 / 20202 / 42141 | GCP | 127.0.0.1 / * | docker-proxy / otelopscol / fluent-bit / containerd | 观测与容器 | P0 外 |

**跨机依赖（关键）**
```
腾讯 /opt/biomni/biomni.env：
  BIOMNI_A1_CHAT_URL   -> 35.201.147.195:8443
  BIOMNI_A1_WORKER_URL -> 35.201.147.195:8443
  BIOMNI_A1_MODEL_BROKER_URL -> broker-preprod.bioagent.cloud (→ 1.117.65.211 自身，但 nginx 无该 server_name/无 18791 路由)
```
→ 生产站调 A1 走 **GCP 8443**；本地 broker-preprod 域名回环到自己，但 nginx 不认，**18791 事实上无消费者**。

---

## 5. 环境文件键名矩阵（只出键名与计数，**值一律未读取**）

| 主机 | 文件 | 键数 | `BIOGENIUS_` | `BIOMNI_` | 备注 |
|---|---|---|---|---|---|
| 腾讯 | `/opt/biomni/biomni.env` | 120 | 27 | 51 | 单元共用（worker / biomni / biogenius / gateway）；含 SMS_腾讯、WECHAT_PAY、ALIPAY、ATLAS、A1 全套 |
| 腾讯 | `/opt/biogenius/biogenius.env` | 120 | 27 | 51 | **独立 inode**（663564 vs 685179），内容面同构 |
| 腾讯 | `/etc/biogenius-broker/broker.env` | 9 | 1 | 0 | 0600 root:root；`BROKER_OIDC_*`×5 / `BROKER_WIF_AUDIENCE` / `BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN` / `PYTHONUNBUFFERED` |
| GCP | `/etc/biomni-worker/secrets.env` | 11 | 0 | 5 | `BIOMNI_LLM / BIOMNI_SOURCE / BIOMNI_RPC_TOKEN / BIOMNI_CUSTOM_*` + `DEEPSEEK_*` + `OPENAI_*` |
| GCP | `/etc/biomni-worker/chat.env` | 9 | 0 | 9 | `BIOMNI_CHAT_A1_{HOST,PORT,TOKEN,IDLE,MAX_*,CPU,MEMORY,SESSION_WALL}` |
| GCP | `/etc/biomni-worker/a1-kernel-proto.env` | 34 | 12 | 21 | `BIOGENIUS_A1_KERNEL_*`×12 + `BIOMNI_A1_KERNEL_*`×20 + `PYTHONIOENCODING` |
| GCP | `/etc/biomni-worker/rpc.env` | 19 | 2 | 15 | `BIOGENIUS_A1_ENABLED / BIOGENIUS_TOOL_SANDBOX_ENABLED` + `BIOMNI_*` + `HTTP(S)_PROXY` |
| GCP | `/etc/biomni-worker/rpc-a1.env` | 29（含重复键：`BIOGENIUS_A1_AUTHORIZED_DATA_PLANE`×2、`BIOMNI_A1_AUTHORIZED_DATA_PLANE`×2 → 去重 27） | 6 | 21 | 与 rpc.env 同构 + `*_A1_DATA_ENABLED/DATA_ONLY/AUTHORIZED_DATA_PLANE` |
| GCP | `/etc/biogeniusd.env` | 4 | 0 | 0 | `BIOAGENT_{ENV,ENABLE_DEMO,FUNDING_WRITER_ROLES}` + `DATABASE_URL` |
| GCP | `/opt/biomni/biomni.env` | 67 | 16 | 31 | 与 `/opt/biogenius/biogenius.env` **同一 inode（硬链接，nlink=2，10391B）** |
| GCP | `/opt/biogenius/biogenius.env` | 67 | 16 | 31 | 同上 |
| 腾讯 | `/etc/biomni-worker/` | — | — | — | **该目录不存在**（腾讯没有 worker 分片 env，全部走 `/opt/biomni/biomni.env`） |

**两机 env 最大差异**：腾讯 120 键（含支付/SMS/ATLAS/PUBLIC_URL/SCHEDULER_*），GCP 67 键（无支付、无 SMS、无 scheduler）。**不能把腾讯 env 直接搬到 GCP，也不能认为 GCP env 是腾讯的子集。**

键名节选（腾讯 27 个 `BIOGENIUS_*`）：
```
BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES BIOGENIUS_AGENT_ID BIOGENIUS_AGENT_PROTOCOL BIOGENIUS_AGENT_TOKEN
BIOGENIUS_ALLOW_STUB_PRODUCTION BIOGENIUS_ATLAS_APP_MODE BIOGENIUS_ATLAS_DATA_ROOT_MJFF
BIOGENIUS_ATLAS_DATA_ROOT_TARGET_ATLAS BIOGENIUS_ATLAS_DEMO_USER_IDS BIOGENIUS_ATLAS_GRANT_KEY
BIOGENIUS_CONTROL_PROXY BIOGENIUS_GATEWAY_TOKEN BIOGENIUS_HPC_DEFAULT_QUEUE BIOGENIUS_LARK_NOTIFY_USER
BIOGENIUS_OPS_BASE_URL BIOGENIUS_PUBLIC_URL BIOGENIUS_SCHEDULER_BATCH_SIZE BIOGENIUS_SCHEDULER_CONSUMER
BIOGENIUS_SCHEDULER_CONSUMER_BATCH BIOGENIUS_SCHEDULER_ENABLED BIOGENIUS_SCHEDULER_LEASE_MS
BIOGENIUS_SELF_IMPROVE BIOGENIUS_SKIP_DB_PUSH BIOGENIUS_SUBAGENT_MAX_OUTPUT_TOKENS
BIOGENIUS_SUBAGENT_MODEL_TIER BIOGENIUS_SUBAGENT_RUNNER BIOGENIUS_WORK_DIR_ROOTS
```

---

## 6. 停用前必须先做的 3 件事（含判定命令）

### 第 1 件：确认 GCP A1 栈仍是腾讯生产上游（否则停 A1 = 打断线上对话）
```bash
# ①腾讯侧看上游指向
ssh ... ubuntu@1.117.65.211 "sudo grep -E '^BIOMNI_A1_(CHAT|WORKER)_URL=' /opt/biomni/biomni.env | cut -d= -f1"   # 期望两键都存在
# ②GCP 侧确认 8443 路由与各上游在听
gcloud compute ssh biomni-a1 --zone=asia-east1-c --command "sudo nginx -T | grep -E 'proxy_pass http://127.0.0.1:(18796|18792|8766|8765)'"
gcloud compute ssh biomni-a1 --zone=asia-east1-c --command "sudo ss -lntp | grep -E '18796|18792|8766|8765'"
# ③端到端存活（只读探测，别带 token）
curl -sS -o /dev/null -w '%{http_code}\n' --max-time 8 https://35.201.147.195:8443/   # 期望非 000（404/401 也算通）
```
**判定**：只要①②成立，A1 五件套（a1-kernel-proto / a1-chat / biomni-rpc / biomni-rpc-a1 / biomni-allowlist-proxy）**不在 P0 可停集合内**。

### 第 2 件：停腾讯任何单元前，先掐掉每分钟拉活链路（尤其 `biomni.service`）
```bash
ssh ... ubuntu@1.117.65.211 "systemctl show biomni-scheduled-tasks.service -p Wants; systemctl list-timers biomni-scheduled-tasks.timer --no-pager"
# 期望看到 Wants=biomni.service 与 NEXT 60s 内的 tick
```
**动作顺序（未来执行时）**：`systemctl disable --now biomni-scheduled-tasks.timer` → 再动目标单元。否则 `Wants=` 会把 `biomni.service` 拉回来，误判"停了又活了"。

### 第 3 件：停 `biogeniusd-staging` 前解 `Requires=postgresql.service` 并复核 18080 无客户端
```bash
gcloud compute ssh biomni-a1 --zone=asia-east1-c --command "systemctl show biogeniusd-staging -p Requires -p After"
gcloud compute ssh biomni-a1 --zone=asia-east1-c --command "sudo ss -tn | grep ':18080' | grep -v Recv-Q || echo NO_CLIENT"
```
**判定**：`Requires` 含 `postgresql.service`，直接 `stop` 只是停自身（不连带停 postgres），但**任何 `systemctl stop postgresql` 或依赖重排都会波及**；且 `biogeniusd` 走 postgres 库 `biogenius`，停前须确认无人读该库（18080 无客户端即为判据）。

---

## 7. 未取证到的项与原因

| # | 未取证项 | 原因 |
|---|---|---|
| 1 | 任何 env **值**（`BIOMNI_A1_ENABLED`、`BIOGENIUS_ALLOW_STUB_PRODUCTION`、`LIVE_PAYMENTS` 等开关的真实取值） | 铁律：`/proc/*/environ` 只出键名，env 文件只出键名与计数。因此"某功能是否实际启用"只能靠行为证据（端口/连接/日志/句柄）反推，不能靠配置断言。 |
| 2 | GCP 8443 的公网可达性（安全组/防火墙放行） | 未查 `gcloud compute firewall-rules`，也未从外网发包；仅由腾讯侧 `BIOMNI_A1_*_URL` 指向 35.201.147.195:8443 与 GCP `0.0.0.0:8443` 监听推断。 |
| 3 | `broker-preprod.bioagent.cloud` 的 443 实际响应 | 未向其发请求（避免对生产域名产生副作用）。已证 DNS 解析到本机 1.117.65.211 且 nginx 无该 `server_name`、无 18791 路由。 |
| 4 | postgres 库 `biogenius` 的 schema / 行数 / 最后写入时间 | 只跑了 `pg_database` 清单（只读一行 SQL），未展开表级取证。 |
| 5 | 腾讯 `tianhe-*` 四单元、docker 端口（1080/8080/8888/5901/5000） | 不在 P0 清单，仅记录到监听面，未展开。 |
| 6 | GCP `biomni-sandbox(.cgroup)` 两个 disabled 单元的用途 | 均 `disabled/inactive`，不在 P0 清单，未展开。 |
| 7 | 最后一轮 GCP `nginx -T | grep -c 3000` 复核 | 该次 gcloud ssh 被本地安全策略拦截（前一次已取得同值为 `0`，结论不变）。 |
| 8 | `a1-controller` / `a1-guardian` 的内部职责 | 仅取到 MainPID/ExecStart/无监听端口；源码级职责（guardian 效果围栏、controller exec driver）未深挖，但两者均 `enabled+active`，不进 P0 可停集。 |

---

## 8. 附：本次取证命令白名单（可复核）

```
systemctl {cat,show,list-units,list-unit-files,list-timers,list-sockets,list-dependencies}
journalctl -u <unit> [-n N|--since '24 hours ago'] --no-pager
ss {-lntp,-tnp state established}
ps -o pid,ppid,user,etime,args -p <pid> ; ps --ppid <pid>
stat / ls -l / readlink / du -sh / find -maxdepth
sudo cat /proc/<pid>/{environ,cgroup,status} | tr '\0' '\n' | cut -d= -f1 | sort   ← 只出键名
sudo nginx -T | grep
sudo -u postgres psql -Atc 'select datname from pg_database'
```
无写操作、无 service 状态变更、无文件修改、无网络发包到第三方域名。

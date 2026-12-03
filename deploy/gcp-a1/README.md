# deploy/gcp-a1 — GCP `biomni-a1` 科学栈补齐 & Data Lake 对账

本目录解决两个已核实的问题，**只产出脚本与清单，不在本仓库里执行任何远端操作**。

| # | 问题 | 现状（2026-11-30 实测） | 本目录的做法 |
|---|------|------------------------|--------------|
| 1 | A1 kernel 的科学栈有 26 个 Python 包 / 18 个 R 包 / 10 个 CLI 在线上 `import` 就崩 | venv 314 包、R 155 包、Bioc 3.20 在位，但缺 cobra/pysam/edgeR/xcms/plink2… | 三个幂等安装脚本（先探测后安装）+ 一个只读体检脚本 |
| 2 | data lake 原本挂在天河私网，账号 2026-12-01 起停用 | **15 GB / 76 文件已经落到 `/opt/biomni/data-lake`**（最大 `BindingDB_All_202409.tsv` 6.2 GB） | 不再搬数据：只做**对账 + manifest + 探针**，缺的只是"可证明完整" |

> ⚠ **先读 [§4 磁盘现实](#4-磁盘现实最硬的约束)**。根盘只剩 **6.9 GB**，这是本轮所有动作的
> 第一约束 —— 比"少装几个包"重要得多。

---

## 1. 文件清单

| 文件 | 作用 | 性质 |
|------|------|------|
| `install-science-stack.sh` | 伞脚本：Python → R → CLI → 自检 + 磁盘预算横幅 | 写 |
| `install-python-science.sh` | 补 venv 的 26 个 Python 缺口 | 写 |
| `install-r-science.sh` | 补 18 个 R/Bioc 缺口 | 写 |
| `install-cli-tools.sh` | 装 10 个生信 CLI 到 `/opt/biomni/cli-tools/bin` | 写 |
| `verify-science-stack.sh` | 输出单个 JSON 的总体状态 | **只读** |
| `sync-data-lake.sh` | **对账 / 补 manifest / 按需传输**（默认不传） | 写（只写 manifest） |
| `data-lake-probe.sh` | 给 systemd timer 的轻量探测（原子写 JSON） | **只读** |
| `run-isolation-tests.sh` | 跑沙箱隔离/出网回归（unittest） | **只读** |

配套（本目录之外，同样属于本次对齐）：
- `services/biomni-worker/requirements-a1-kernel-science.txt` —— 三分段清单（约束 / 运行时 / 可选重型）
- `deploy/a1-kernel/healthcheck-a1-kernel.sh` —— 追加两段只读科学栈探测
- `tests/airway-freeze.test.ts` —— 修 `/tmp` 泄漏

**不在本目录内、由另一位工程师负责**：`setup-a1-cgroup.sh`、`a1-cgroup-root.service`、
`deploy/a1-kernel/` 下除 healthcheck 之外的 unit/drop-in。**PATH 注入也在那边**，见 [§6](#6-path-注入由-systemd-drop-in-负责)。

---

## 2. 三十秒上手

```bash
cd /opt/biomni/app            # 仓库根

# ① 看磁盘够不够 + 会做什么（不落盘不联网）
sudo deploy/gcp-a1/install-science-stack.sh --dry-run

# ② 真正安装（宿主 shell 里跑，不进沙箱）
sudo deploy/gcp-a1/install-science-stack.sh --verify-out /var/log/bioagent/science-stack.json

# ③ 单独重试某一项（失败不中断全局，看 SUMMARY 里的 FAILED）
sudo deploy/gcp-a1/install-python-science.sh --only pysam --force
sudo deploy/gcp-a1/install-r-science.sh --only xcms --force
sudo deploy/gcp-a1/install-cli-tools.sh --only plink2 --force

# ④ data lake：**不用搬**，只补 manifest（15G 全量 hash 约几分钟）
sudo deploy/gcp-a1/sync-data-lake.sh --manifest-only
#    想先秒级对账（不算 hash）：--manifest-only --no-hash

# ⑤ 验收
deploy/gcp-a1/verify-science-stack.sh --pretty
deploy/gcp-a1/data-lake-probe.sh              # 期望 mounted:true
deploy/gcp-a1/run-isolation-tests.sh
```

所有脚本都支持 `--help`；`--dry-run` 打印的命令**可直接复制执行**。

---

## 3. 安装脚本的共同约定

| 约定 | 实现方式 |
|------|----------|
| 幂等 | 每项**先探测后安装**：Python 用 `venv/bin/python -c "import <module>"`，R 用 `requireNamespace()`，CLI 用 `command -v` / `test -x`。已满足就打印 `SKIP`，`--force` 才重装 |
| 不破坏现有环境 | pip 一律 `--upgrade-strategy only-if-needed` + `-c <约束文件>`；约束文件把 **19 个核心包**钉死在实机版本（numpy 2.1.0 / pandas 2.3.3 / scipy 1.17.1 / scikit-learn 1.9.1 / matplotlib 3.11.2 / **langchain-core 0.3.86 / langgraph 0.3.18 / pydantic 2.14.2** / opencv-python 5.0.0.93 …）。**绝不** `pip install -U` 整体升级 |
| R 不连带升级 | 一律 `BiocManager::install(update = FALSE, ask = FALSE)`，`Ncpus = min(4, nproc)`；先 CRAN 后 Bioc；WGCNA 依赖链顺序固定 |
| 失败不中断全局 | 单项失败记 `FAILED[]`，结尾 `SUMMARY ok=N skip=N fail=N` + 非零退出码。单点重试用 `--only` |
| 空间预检 | **每一步先算账**（见 §4）。不足 `exit 4`，`--allow-low-space` 才放行 |
| 日志 | `/var/log/bioagent/<script>-<ts>.log`（`--log-dir` 可改；目录不可写则退到 `$TMPDIR/bioagent-logs`） |
| 写操作范围 | 只写 `/opt/biomni`、`/var/log/bioagent`、`/var/tmp`、`/var/lib/bioagent` |
| 网络前置 | 开头探测 `https://pypi.org/simple`（超时 5s），失败 `exit 3` |
| **不删任何东西** | 所有安装脚本只读磁盘用量、只写自己的目录。`/opt/build` 之类"可清理"路径只出现在**提示文字**里，绝不自动删 |

### 网络拓扑（重要）

**安装流量走宿主网络，不进沙箱。** 三个安装脚本都在宿主 shell 里以 root 执行，
它们访问 PyPI / CRAN / Bioconductor / GitHub / S3 时用的是**宿主机自身**的出网策略。

- 若宿主机是直连出口：什么都不用做。
- 若宿主机走白名单代理：先 `export HTTPS_PROXY=... NO_PROXY=...` 再执行；脚本的
  `curl` 与 `pip` 都认这两个变量。
- 若 kernel 侧改成了 `allowlist` 沙箱出网代理，那**只影响 kernel 跑起来的任务**，
  与这里的安装无关 —— 但这也意味着"装得上"不等于"任务跑得通"，后者要用
  `run-isolation-tests.sh` 单独验。

### 退出码

| 码 | 含义 |
|----|------|
| 0 | 全部就绪 |
| 1 | 有单项失败（看 `SUMMARY` 的 FAILED 列表） |
| 2 | 参数/配置问题（venv 不存在、缺必需参数） |
| 3 | 网络出口不可用 |
| 4 | 磁盘空间不足 |

---

## 4. 磁盘现实（最硬的约束）

2026-11-30 GCP 实测：

```
根盘 /dev/root        194G，已用 187G，可用 6.9G（97%）
/opt                   41G   （其中 /opt/biomni/app 6.3G、r-runtime 2.4G、data-lake 15G）
/tmp                   29G   （10.5 万个条目，CI runner 与历史测试残留）
/var/lib/biomni-kernel 18G   （会话目录累积；prepare_conversation_workdir 只清 data_lake，不删旧会话）
/opt/build              3.2G ┐ 构建产物，与运行无关
/opt/release-build      1.6G ┘ 人工确认后可清理
```

### 本波三步的增量预算（写死在脚本常量里）

| 步骤 | 常量 | 值 | 口径 |
|------|------|-----|------|
| Python | `NEED_BYTES` | **1.2 GiB** | 25 项 250–350 MB + scvi-tools(torch) ~0.9 GB + pip 缓存 |
| R | `NEED_BYTES` | **2.0 GiB** | 装好 250–300 MB，但 dada2/xcms(mzR) 编译临时件峰值 1–2 GB |
| CLI | `NEED_BYTES` | **0.8 GiB** | 10 个工具 150–250 MB + JRE ~200 MB + 下载缓存 |
| **合计** | — | **≈4.0 GiB** | 6.9 G 装得下，但装完只剩 ~2.9 G |

每个脚本启动时都会 `df -B1 --output=avail /opt` 与自己那条常量比：

- 够 → `磁盘预检通过: 需要 X，可用 Y`
- 不够 → 打印「需要 X / 现有 Y / 缺口 Z + 三条建议」并 **`exit 4`**
  （`--allow-low-space` 才放行）

伞脚本额外打一条预算横幅：`Python 1.3GB + R 2.0GB + CLI 819MB = 4.0GB`，并在可用空间
小于合计值时提示「分三次跑」或「先清 /opt/build 与 /opt/release-build（**需人工确认**）」。

**脚本本身不删任何东西** —— 清理是人的决定，不是安装器的副作用。

### 为什么这也是"沙箱必须给 per-session TMPDIR + 独立 tmpfs /tmp"的理由

`/tmp` 已经堆到 **29 GB / 10.5 万条目**，`/var/lib/biomni-kernel` **18 GB** 且只增不减
（会话清理只覆盖 data_lake）。这两项加起来 47 G，是根盘 97% 占用的主要来源。
所以给每个会话独立 `TMPDIR` 和 tmpfs `/tmp` 不只是**隔离/安全**需求，
更是**磁盘治理**需求：会话结束即回收，不再累积。

---

## 5. Data Lake：数据已经在了，缺的是"证明它完整"

### 现状

`/opt/biomni/data-lake` 已是 15 GB / 76 文件量级 —— **从零搬 15 GB 这件事已经做完了**。
本波要补的是三件小事：

1. `.manifest.sha256`（可校验的完整性凭据）
2. `data-lake-probe.sh` 报 `mounted:true`
3. kernel 侧真正去读它

所以 `sync-data-lake.sh` 的默认行为是 **「先核对，再决定要不要传」**：

| 情形 | 行为 |
|------|------|
| 目标已存在且 (文件数, 字节数) 与源一致 | 打印 `already-synced`，**只补 manifest**，`exit 0` |
| 目标已存在但与源不一致 | 增量 rsync（**不加 `--delete`**） |
| 目标为空 | 正常搬运 |
| `--force-sync` | 无条件重传（仍然不加 `--delete`） |
| `--verify` | 只校验：`sha256sum -c` + 计数比对 |
| `--manifest-only` | 只对现有目标生成 manifest，不传不校验 |

**安全默认**：绝不 `rsync --delete`。要删目标里多出来的文件必须显式 `--prune`。
本脚本不删除任何用户数据。

### 快速首跑：`--no-hash`

15 GB 全量 `sha256sum` 在 GCP 上约几分钟，可接受但不适合"先看看对不对"。所以：

- `--manifest-only --no-hash` → 生成 `.manifest.files.txt`（`<bytes>\t<relpath>`），秒级完成
- 此时 `data-lake-probe.sh` 的 `mounted` **仍是 false**（没有 hash 就无法证明完整，这是刻意的）
- 等有窗口时跑一次默认的 `--manifest-only`（带 hash），`mounted` 才会转 true

### 空间预检（真要再传时才触发）

```
need    = 源大小（du -sb / ssh du -sb / rclone size）
require = need * 1.15 + --min-free-after(默认 8 GiB)
```

不满足就打印**需要 / 现有 / 缺口 / 三个方案**（先腾 /opt/build、`--subset`、COS 只读挂载）
并 `exit 4`，除非 `--allow-low-space`。

### 产物（全部 `.tmp` → `mv` 原子落盘）

```
<dest>/.manifest.sha256      # `hash  ./relpath`，可直接 sha256sum -c
<dest>/.manifest.files.txt   # --no-hash 时的轻量对账表
<dest>/.manifest.meta.json   # {"files":N,"bytes":N,"source":"...","ts":"...","hashes":true}
```

### 天河背景（只在真的要再传时才相关）

源 `89.72.100.40:/vol8/home/hnyy_lc/biomni-e1/data/data_lake` 走 **o2ib 私网**，GCP 不可直连；
**`hnyy_lc` 账号自 2026-12-01 起暂停原生态用户体系**。之后只可能 `--from-dir`（已搬走的盘）
或 `--from-cos`（对象存储）。`--from-tianhe` 失败会直接打印这条提示。

### 子集清单格式

```
# 常用：转录组 + 参考基因组
rnaseq/airway/rawcounts.csv
ref/gencode.v44.annotation.gtf.gz
```

> 只有 `--from-dir` 能按名单精确估算字节数；`--from-tianhe` / `--from-cos` 模式下
> 子集预检用**全量大小作保守上界**（宁多勿少）。

---

## 6. PATH 注入由 systemd drop-in 负责

`install-cli-tools.sh` **只保证 `/opt/biomni/cli-tools/bin` 里可执行**，不改任何 unit。
让 kernel 找到这些工具，需要在 `deploy/a1-kernel/` 的 drop-in 里注入：

```
Environment=PATH=/opt/biomni/cli-tools/bin:/opt/biomni/r-runtime/bin:/usr/local/bin:/usr/bin:/bin
```

然后 `systemctl daemon-reload && systemctl restart a1-kernel.service`。
脚本结尾也会把这一行打印出来供复制。

---

## 7. 体检：`verify-science-stack.sh`

只读，输出**单个 JSON**（`--out` 可另存，`--pretty` 美化）：

```json
{"host":"biomni-a1","ts":"2026-11-30T12:00:00Z",
 "network":{"pypi":true},
 "python":{"venv":"/opt/biomni/a1-kernel-prototype/venv",
           "modules":{"pandas":"2.3.3","Bio":"1.88"},
           "__missing__":["cobra"]},
 "r":{"rscript":"/opt/biomni/r-runtime/bin/Rscript","version":"4.4.3",
      "packages":{"edgeR":"4.6.0"},"missing":["xcms"]},
 "cli":{"plink2":"/opt/biomni/cli-tools/bin/plink2","muscle":null},
 "dataLake":{"root":"/opt/biomni/data-lake","mounted":true,"files":76,"bytes":16106127360,"manifestOk":true},
 "sandbox":{"bwrap":"/usr/bin/bwrap","cgroupRoot":"/sys/fs/cgroup/system.slice/<目标 unit>/sandbox",
            "egressMode":"allowlist","egressSocket":"/run/a1-egress/proxy.sock","egressHealthy":true}}
```

### `mounted` 的语义（别用"目录存在"冒充）

`mounted = true` **当且仅当**下面四条同时成立：

1. `root` 存在
2. `<root>/.manifest.sha256` 存在
3. 抽查 `sha256sum -c` 全部通过（`--lake-sample N`，默认 5 条）
4. 实盘文件数 **等于** manifest 行数

否则 `mounted=false` 并带 `reason`：
`no_root` / `no_manifest` / `no_files` / `count_mismatch` / `sample_hash_mismatch`。

`.python.modules` 与 `.r.packages` 永远是对象（不会是 `null`），下游 jq 管道不必区分
"没装" 和 "字段不存在"。

### 周期探测

`data-lake-probe.sh` 给 systemd timer 用（建议 10 分钟一次），只读、原子写
`/var/lib/bioagent/data-lake-probe.json`，字段同上并多一个 `checkedAt`。
`mounted:false` 时 `exit 1`，journald 里能直接看到。

---

## 8. 沙箱回归

```bash
BIOMNI_SANDBOX_CGROUP_ROOT=/sys/fs/cgroup/system.slice/<目标 unit>/sandbox \
A1_KERNEL_RUN_USER=biomni \
  deploy/gcp-a1/run-isolation-tests.sh --repo /opt/biomni/app
```

前置条件（缺任何一个 → `PRECONDITION-MISSING: <item>` + `exit 2`，**不用 skip 冒充通过**）：

1. 非 root 运行（root 下权限检查会被短路，测出来的绿是假的）
2. `bwrap` 存在且可执行
3. `BIOMNI_SANDBOX_CGROUP_ROOT` 指向的目录：属主是当前 uid、group/other 不可写、
   `cgroup.subtree_control` 含 `cpu memory pids`
4. 出网用例额外需要 `/run/a1-egress/proxy.sock`（或 `BIOMNI_SANDBOX_EGRESS_SOCKET`）

---

## 9. pip 安装目标：包分散在三处

kernel venv 是 **`--system-site-packages` 叠在 conda env `biomni_e1` 上**，包分布：

| 位置 | 体积 | 典型内容 |
|------|------|----------|
| `<venv>/lib/python3.11/site-packages` | 29 MB | **新装的包落这里** |
| `/home/ubuntu/.local/lib/python3.11/site-packages` | 1.2 GB | pandas / scanpy / rdkit |
| conda env `biomni_e1` | 1.6 GB | numpy / scikit-learn |

⇒ `import` 看到的是三者**合并视图**，所以：

- **探测**用 venv 的 python（`<venv>/bin/python -c "import X"`）—— 这是对的，它能看到合并视图
- **安装**也必须用同一个 python：脚本一律 `<venv>/bin/python -m pip install …`，
  **绝不用裸 `pip` / `pip3`**（PATH 上很可能解析到 conda 或系统 pip，会写进 `~/.local`
  或 conda env，污染共享环境）。脚本启动时会把 `sys.prefix` 打出来核对

另外两个**探测名**坑：

- `biopython` 的 import 名是 **`Bio`**（`import biopython` 失败是假警报）
- `nest-asyncio2` 提供的模块名是 **`nest_asyncio`**（实机装的是 `nest-asyncio2`
  而不是 `nest-asyncio`；按 import 名探测，永远不要按分发名判断）

---

## 10. 安装体量与耗时（估算值，**未在远端实测**）

| 块 | 新增磁盘 | 耗时（4 核 / 常规出口） | 备注 |
|----|---------|----------------------|------|
| Python（25 项，不含 scvi-tools） | 250–350 MB | 3–8 min | 绝大多数是 manylinux 轮子 |
| Python **含** scvi-tools | +0.9 GB（torch CPU） | +10–25 min | 默认 index 若带 CUDA 依赖可达数 GB |
| R（18 包） | 装好 250–300 MB，编译峰值临时 1–2 GB | 60–90 min | `dada2` 与 `xcms`(mzR) 是大头 |
| CLI（10 项） | 150–250 MB（含 JRE ~200 MB） | 5–15 min | 下载为主；HOMER `-install` 另算 |
| **合计** | **~0.8–1.5 GB**（不含 CUDA） | **~1.5–2.5 h** | 建议分三次跑（`--only python` / `r` / `cli`） |

> 6.9 G 的盘装得下（合计预算 4.0 G），但装完只剩 ~2.9 G，而 `/var/lib/biomni-kernel`
> 还在继续长 —— 所以"能不能装"和"该不该一次性装完"是两个问题，见 §4。

---

## 11. 已知风险与未验证项

**未执行（诚实声明）**：本目录全部脚本只做了 `bash -n`、`--help` 冒烟、三份 `--dry-run`，
以及 `data-lake-probe.sh` / `verify-science-stack.sh` / `sync-data-lake.sh` 的本地逻辑验证
（用假 data lake 覆盖 `mounted` 的四个分支）。**远端真实安装、真实 rsync、15 GB 真实
hash 耗时、HOMER 下载源可达性均未执行**，本仓库里没有任何"实测通过"的结论。

| 风险 | 说明 |
|------|------|
| 磁盘只有 6.9 G | 最大风险。三步合计 4.0 G，装完剩 ~2.9 G；`/var/lib/biomni-kernel` 仍在增长 |
| scvi-tools → torch | 唯一会拖 CUDA 依赖的项，0.9 GB 起 |
| `pysam` / `pybedtools` 编译 | 已先补 `-dev` 包；apt 不可用时给明确提示而不是一屏 gcc 报错 |
| `dada2` / `xcms` 编译 | `options(timeout=1800)`；内存不足会失败，失败只影响该包 |
| HOMER 下载源 | `homer.ucsd.edu` 为 http，若出口只放 https 需自备镜像；`configureHomer.pl` 不吃 `--prefix`，靠 cwd 定位 |
| MAGeCK 分发 | PyPI 无官方源，按 PyPI → SourceForge → Bitbucket git 三级回退 |
| 天河连通性 | o2ib 私网，GCP 直连基本不通；**但本轮已不需要再连** |
| 15 G hash 耗时 | 全量 `sha256sum` 约几分钟，期间 IO 会拖慢同时跑的任务；用 `--no-hash` 可先跳过 |

---

## 12. 变更记录

- 新增本目录 8 个脚本 + `requirements-a1-kernel-science.txt`
- `sync-data-lake.sh`：按"数据已落盘"的现状改为**默认对账不传输**
  （`already-synced` 快路径、`--force-sync`、`--prune` 显式才删、`--no-hash`、`--manifest-only`）
- 三个安装脚本：新增 `NEED_BYTES` 常量 + `df -B1` 空间预检 + `--allow-low-space`；
  伞脚本加磁盘预算横幅
- `deploy/a1-kernel/healthcheck-a1-kernel.sh`：保留原 HTTP 四项检查，**追加** data lake
  与沙箱后端两段只读探测（`--skip-science` 可退回老行为），并修了 `trap` 会改写退出码的问题
- `tests/airway-freeze.test.ts`：11 处 `mkdtempSync(...)` 改为登记制 `tempDir()` +
  `after()` 统一清理（该文件原先全程不删，CI 上堆了 7700 项 / 2.2 GB 假数据）

## 13. A02 实测：cgroup 委派必须是「每个 unit 自己的子树」

这一节记录在 GCP `biomni-a1`（Ubuntu 22.04 / systemd 249）上用真实 bwrap 会话验证得到
的结论，**推翻了本目录早期"建一个全局根 `/sys/fs/cgroup/bioagent-a1` 给多个 unit 共用"
的设计**。现场证据：

| 尝试 | 结果 | 含义 |
|---|---|---|
| 非 root 把自身 pid 写进 `/sys/fs/cgroup/bioagent-a1/<child>/cgroup.procs` | `write rc=1`（EACCES） | 迁移进程要求"源与目标的共同祖先"上对 `cgroup.procs` 可写；ssh 会话与 `/bioagent-a1` 的共同祖先是 `/`（root 所有） |
| 在仍有进程的 unit 上写 `+memory` 到 `cgroup.subtree_control` | `EOPNOTSUPP (95)` | `memory` 是 domain controller，no-internal-process 规则直接拒绝；`cpu`/`pids` 有时能开，所以不能"开两个就算过" |
| `Delegate=cpu memory pids` 后在 unit 内建 `sandbox` 并开三控制器 | `cpu`/`pids` OK、`memory` 失败 | 同上，unit 里还有进程就永远开不上 memory |
| 产线 `biomni-rpc-a1.service` 的 `<unit>/sandbox` | 三控制器齐全、属主 `a1-worker` | **可行的形态**：与进程同源的委派子树，迁移不跨子树 |

因此：

- `BIOMNI_SANDBOX_CGROUP_ROOT` 必须是 `/sys/fs/cgroup/system.slice/<目标 unit>/sandbox`；
- provision 用 `setup-a1-cgroup.sh --unit <name>`（或 `a1-cgroup-root.service`，
  `Before=<目标 unit>`），并且**目标 unit 必须处于停止状态**——脚本会先检查并拒绝，
  不会留下半残的根；
- `sandbox_backend._cgroup_root()` 的三项校验（属主 uid / 无 group-other 写位 /
  `subtree_control` 含 `cpu memory pids`）保持 fail-closed：拿不到就
  `sandbox_cgroup_controllers_missing`，**绝不**降级成无 cgroup 的沙箱。

隔离语义本身（环境变量清空、`/opt/biomni/app` 不可见、per-session `/tmp`、
`169.254.169.254` 不可达、`#!BASH` 里 `python3` 指向带 pandas 的解释器）已在同一台
机器上用与 `KernelSandboxExecutor` 相同的 argv 起真实 bwrap 验证通过；cgroup 只影响
CPU/内存/进程数限额，不影响上述命名空间隔离。

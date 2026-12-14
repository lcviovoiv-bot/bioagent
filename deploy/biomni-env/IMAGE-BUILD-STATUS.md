# env-biomni 镜像构建状态（实测，非估算）

> 本文件是 `image.lock.json` 的**证据附件**：lock 只放机器判的字段，这里放"为什么某些字段
> 是 `null`"、"实测推翻/确认了哪条设计假设"、以及下一个人该怎么做。两者都不进
> `SHA256SUMS`（DESIGN §10.5：新增文件本身安全，写进 `SHA256SUMS` 才红）。

最后更新：2026-12-05（UTC），构建宿主 `gcp-build`（`ssh ubuntu@35.201.147.195`）。

---

## 1. 一句话结论

**B0、B1 两层已真实建成并实测；B2–B4 与最终 `env-biomni` 未建成 →
`builderMode = "transitional"`、`digest = null`。**

三个独立的阻断/风险，按严重度排：

| # | 事项 | 性质 |
|---|---|---|
| 1 | 冷构建整条链峰值 20.6 GB vs 实测空闲 17.35 GB | **硬阻断**（缺盘） |
| 2 | B0+B1 实测比估算超 1.31 倍 → 全量外推 ≈18.1 GB，**越过 18 GB 硬顶** | **风险**（体积） |
| 3 | `condaListCount` 实测 **272 ≠ 235** → `L5-4b` 的 712 等式不可达 | **口径冲突**（需裁决） |

第 2、3 条是这一轮实测**新发现的**，都不在原设计里。

---

## 2. 已实测（可以直接被引用）

| 项 | 实测值 | 取得方式 |
|---|---|---|
| 基础镜像 digest | `sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1` | `docker image inspect --format '{{index .RepoDigests 0}}'` |
| 基础镜像 python | `3.11.13` | `docker run --rm … python -V`（跑出来的，不是读文档） |
| B0 层 digest | `sha256:718a18b426bc8cc30add21a65e8d529bffbf9bbead5cd2840f9c81f451ac5ed8` | 同上（tag `biomni/env-biomni-base:b0-20261205`） |
| B0 `inspect .Size` | `165,943,150 B`（166 MB） | DESIGN §11 指定口径 |
| B0 真实占盘 | `664,000,000 B`（664 MB），独有 516.9 MB | `docker system df -v` |
| B0 层数 / 各层求和 | 22 层 / `498,059,800 B` | `docker history --no-trunc --format '{{.Size}}'` |
| **B0+B1 `inspect .Size`** | `1,215,234,329 B`（1.215 GB） | 同上（Docker 只给整镜像值，不给单层） |
| **B0+B1 真实占盘** | **`4,710,000,000 B`（4.71 GB）**，独有 4.566 GB | `docker system df -v` |
| **B1 层净增占盘** | **`4.046 GB`**（4.71 − 0.664） | 相减；估算 3.2 GB → **超 1.26 倍** |
| B1 conda 下载量 | 727 MB | micromamba solver 报告 |
| B1 构建耗时 | 526 s（solver + 下载 + 安装 + clean） | 日志时间戳 |
| **`condaListCount`** | **272**（= 235 pin + 37 传递依赖，missing 0） | `micromamba list -n base --json` |
| 宿主空闲（B0 构建时） | `17,349,083,136 B`（16.2 GiB） | `df -Pk /` 活算 |
| 宿主 docker | `29.1.3-0ubuntu3~22.04.2`，**无 buildx 插件** | `docker version` / `ls /usr/libexec/docker/cli-plugins/` |
| 包数三口径（声明侧） | 714 包行 / 711 精确 pin / 期望装成 712 | `scripts/check-biomni-env-counts.py --json` → 17 条全 PASS |

### 2.1 测量陷阱一：同一个镜像有三个大小

```
docker image inspect .Size      165,943,150 B   166 MB   ← DESIGN §11 指定口径（B0）
docker history 各层求和          498,059,800 B   498 MB
docker system df -v 合计         664,000,000 B   664 MB   ← 真实占盘（独有 516.9 MB）
```

Docker 29 + containerd snapshotter 下 `.Size` 只有真实占盘的 **1/4.00**（B0）/ **1/3.88**（B0+B1）。
体积预算判的是**盘上字节**，所以 `image.lock.json` 除 `sizeBytes`（保 DESIGN 口径）外另记了
`diskUsage`。这是对 schema 的**唯一**扩展，已申请补进 DESIGN §11。

### 2.2 测量陷阱二：估算系统性偏低 → 可能撞 18 GB 硬顶

| 层 | DESIGN §2.1 估算 | 实测（累计占盘） | 比值 |
|---|---|---|---|
| B0 | 0.30–0.45 GB | **0.664 GB** | 已越过上界 |
| B0+B1 | 0.4 + 3.2 = 3.6 GB | **4.71 GB** | **1.31×** |

按 1.31× 外推 DESIGN 的全量估算 13.8 GB → **≈18.1 GB**，正好压在 18 GB 硬顶线上。

> **这是"风险"，不是"判定"** —— 后几层的比例未必相同（B2 的 torch wheel 有大量重复数据，
> 压缩/共享效果可能更好；B3 的 R 包可能更差）。正确的做法是 **B2 一建完就复判**，不要等到
> final 才发现要拆 R1-b。若确认超顶，须启用分层方案并成文 `docs/env-images/LAYERING.md`。

### 2.3 🔴 口径冲突：`condaListCount` 实测 272，不是 235

B1 建完后 `micromamba list -n base --json` 的真实结果是 **272 条**：

```
235 条 = fixed_env.yml 里列出的全部 conda pin   ← 一条不少（missing = 0）
 37 条 = 求解器补上的传递依赖闭包：
   _openmp_mutex alsa-lib brotli cachetools click gawk keyutils ld_impl_linux-64
   libcups libgcc libgcc-ng libglvnd libgomp libnsl libopengl libopengl-devel
   libstdcxx libstdcxx-ng libuuid libxcb libxcrypt numpy pthread-stubs scipy
   xorg-libice xorg-libsm xorg-libx11 xorg-libxau xorg-libxdmcp xorg-libxext
   xorg-libxfixes xorg-libxi xorg-libxrandr xorg-libxrender xorg-libxt xorg-libxtst
   zstandard
```

集合关系是 **235 ⊂ 272**，不是 `235 == 272`。

**后果**：ACCEPTANCE `L5-4b` 的 `condaListCount + pipListCount == 712` 在**求解器路径下不可达**。
712 只在 `micromamba create --explicit`（含 URL 的精确清单、**不求解**）下才成立 ——
而 DESIGN §2.1 给 B1 写的正是 `--explicit`，所以**设计本身没说错，是我这条实现路径先说错**：
`--explicit` 需要一份含 URL 的清单，上游 `fixed_env.yml` 只给 `name=version`，必须先由一次
成功的 solve 导出。

两条出路（需 ACCEPTANCE 侧裁决，不是工程师能自己定的）：

- **(a) 两遍构建**：这次 solve 成功后 `micromamba list -n base --explicit > conda-explicit.txt`，
  放进 `deploy/biomni-env-lock/`（构建输入，不进 `SHA256SUMS`），第二遍 `micromamba create --explicit`
  就得到可复现的固定集合。此时 `condaListCount` 会等于 explicit 清单的行数（仍是 272），
  **712 这个数依然不成立** —— 所以 (a) 解决"可复现"，不解决"等于 712"。
- **(b) 改判据**：把 `L5-4b` 从"两数之和 == 712"改成
  「235 条 pin **集合包含**于 installed」+「installed 的闭包**恰等于** explicit lock」。
  这仍然能抓"版本换错/包少了"，而且抓得比窗口更准 —— 与 DESIGN §11.3 采纳集合相等的理由一致。

> **我的建议是 (b)**：(a) 让环境可复现（必须做），(b) 让判据成立（否则 M5 永远红）。
> 两件事可以并行，但 (b) 不改变任何实现。

---

## 3. 容量 preflight（DESIGN §5.2 公式，运行时 df 活算）

```
NEED_GB(单层) = ceil(1.3×U) + 2.0×C + 1.2×K + 2.0
```

| 构建目标 | U（本层） | 单层 NEED_GB | 冷链已落盘 | **冷链峰值** | 17.35 GB 空闲下 |
|---|---|---|---|---|---|
| base | 0.4 | 3.1 | 0 | 3.1 | ✅ 已建成 |
| conda | 3.2 | 8.5 | 0.4 | **8.9** | ✅ 已建成（实测峰值远低于估算） |
| pysci | 6.5 | 15.6 | 4.71（实测） | **20.3** | ❌ 缺 ≈3 |
| r | 3.2 | 8.7 | 11.2（外推） | **19.9** | ❌ 缺 ≈2.5 |
| final | 0.35 | 2.4 | 14.4（外推） | **16.8** | ⚠️ 余 0.5 |

**冷构建整条链的峰值 = 20.6 GB**（DESIGN §5.2 原文），实测空闲 **17.35 GB** → **缺口 ≥3.3 GB**；
叠上 §2.2 的"估算偏低 31%"，工程上应按 **≥8 GB 缺口** 处理。

> 这个数是**警示**不是证明（DESIGN §5.2 明写"区间能证伪，不能证真"）。它的作用是让
> "再来一次就会好"和"先加盘"这两件事分开。本脚本的 preflight 因此**默认拒绝**在
> 空闲不足时开跑，而不是跑到第 5 小时留半份层在盘上。

### 3.1 可回收量（现成、无需扩盘）

宿主上镜像只有 2 个被容器占用（`fraqed-x8-bot`、`a1-registry`）。其余与本次无关：

| 镜像 | 体积 | 备注 |
|---|---|---|
| `hummingbot/hummingbot:latest` | 5.68 GB | 与本仓库无关 |
| `biomni-tools:cpu-20261107`（退役命名空间） | 5.12 GB | 可能是 worker 镜像旧产物，**需 owner 确认后再删**；命名空间已于 2026-12-14 从仓库清除，重打时用 `bioagent/` |
| `biomni-tools:core-20261106`（退役命名空间） | 1.09 GB | 同上 |
| `tenant-runtime:v1`（退役命名空间） | 1.03 GB | 有 `127.0.0.1:5000/` 同源副本 |
| 其余（python:3.12 / a1-payload / ubuntu / python:3.11-slim） | ≈0.7 GB | 小件 |

合计 ≈**13.6 GB 名义可回收**。**本 PR 没有执行任何 prune** —— 删别的线的产物不是本线权限，
也等于用清盘假装容量够。

---

## 4. 三条可执行方案

### 方案 A（推荐）：给 PD 扩 ≥20 GB，然后冷构建整条链

```bash
gcloud compute disks resize <PD> --size=<现有+20>GB --zone=<zone>
sudo resize2fs /dev/root
df -BG --output=avail /                       # 目标 ≥ 40 GB
scripts/build-biomni-image.sh --target final --tag biomni/env-biomni:20261205-77488682-stack \
  --json --out /tmp/final-lock.json
```

- 收益：一次跑完，`builderMode` 可直接置 `final`。
- **但要先想清楚 §2.2**：盘够了不代表体积不超 18 GB。建议先跑 `--target pysci` 拿到 B2 实测，
  再决定是走 R1-a（全量）还是 R1-b（分层）。

### 方案 B：先回收 ≈13.6 GB（17.35 → ≈30 GB），再冷构建

- 风险：`biomni-tools:*` 与 `tenant-runtime` 的退役命名空间镜像可能属于其他线，**必须 owner 点头**。
- 30 GB 对 20.6 GB 峰值余 9.4 GB，够，但没有第二次机会。

### 方案 C：分层推进 + registry，只落 digest 不落 tar

宿主上已有 `a1-registry`（`127.0.0.1:5000`）：

```bash
for t in base conda pysci r final; do
  scripts/build-biomni-image.sh --target "$t" --tag "127.0.0.1:5000/biomni/env-biomni:$t"
  docker push "127.0.0.1:5000/biomni/env-biomni:$t"
  docker image rm  "127.0.0.1:5000/biomni/env-biomni:$t"
done
scripts/build-biomni-image.sh --target final \
  --cache-from 127.0.0.1:5000/biomni/env-biomni:r --tag biomni/env-biomni:20261205-77488682-stack
```

- 单层最大需求是 `pysci` 的 15.6 GB < 17.35 GB，**放得下**，但只剩 1.7 GB 余量 →
  建议先清掉 `hummingbot`（5.68 GB）。
- 代价：`buildCmd` 必须标 `single-layer`（DESIGN §10.1 / ACCEPTANCE v10 · M4 ⑧）。

---

## 5. 踩过的坑（都已在代码注释里，这里只列症状，方便下一个人认领）

这三个只在 **classic builder**（`DOCKER_BUILDKIT=0` / 无 buildx 的 `docker build`）下出现，
而且**都能通过语法检查**：

| 症状 | 真因 |
|---|---|
| `micromamba install -f /tmp/conda-only.yml` 报 `YAML spec file not found` | `RUN python - <<'PY' … PY` 的 heredoc **不成立**：builder 只把 RUN 第一行交给 `sh -c`，正文被丢掉，`python -` 读空 stdin 退出 0。→ 抽成 `render-env.py` |
| `COPY --chown=` 报 `unable to convert uid/gid chown string to host mapping: no such user:` | `ARG APP_UID` 只在 `base` stage 声明，**ARG 按 stage 生效** → 后续 stage 展开成空。→ 提到最前 + 每 stage 重新引入 |
| `--target conda` 成功但 `importsOk.txt` 缺失 | 最终冒烟写在 `USER ${APP_USER}` 之后，而 `/opt/biomni/manifest` 是 root 建的 → 降权后写不进去。→ 冒烟与 `chown -R` 挪到降权前 |
| `failed to export layer: CreateDiff … failed to commit: rename … no such file or directory` | **containerd snapshotter 抖动**，不是构建定义的错。原样重跑即通过。→ 大层构建要留重试预算，别拿第一次失败去改 Dockerfile |

---

## 6. 复现本次实测

```bash
# 任意有 docker（无需 buildx）的 Linux 主机
scripts/build-biomni-image.sh --target conda \
  --tag biomni/env-biomni-conda:b1-$(date -u +%Y%m%d) --json | tee /tmp/b1.json
docker system df -v | grep -E "biomni-conda"       # 对比 diskUsage 字段
docker run --rm --entrypoint micromamba biomni/env-biomni-conda:b1-… list -n base --json \
  > /tmp/conda-list.json
python deploy/env-images/render-env.py check-installed deploy/biomni-env/fixed_env.yml /tmp/conda-list.json
```

期望：`condaListCount=272 (yml pin 235 + 闭包 37)`、`IS_PASS: YES`、真实占盘 ≈4.7 GB。
**digest 不保证与本文件一致** —— Docker 构建默认不可复现（apt 时间戳 / solver build string 选择 /
pip 元数据），这正是 DESIGN §10.1 G-DET 要跑两遍判定的原因，`deterministic` 因此是 `null`。

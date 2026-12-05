# env-biomni 镜像构建状态（实测，非估算）

> 本文件是 `image.lock.json` 的**证据附件**：lock 只放机器判的字段，这里放"为什么某些字段
> 是 `null`"以及下一个人该怎么做。两者都不进 `SHA256SUMS`（DESIGN §10.5：新增文件本身安全，
> 写进 `SHA256SUMS` 才红）。

最后更新：2026-12-05T08:45:08Z（UTC），构建宿主 `gcp-build`（`ssh ubuntu@35.201.147.195`）。

---

## 1. 一句话结论

**B0 层已真实建成并实测；B1–B4 与最终 `env-biomni` 未建成 → `builderMode = "transitional"`、
`digest = null`。阻断原因是磁盘容量，不是代码或网络。** 补齐 ≥20 GB 空闲即可冷构建整条链。

---

## 2. 已实测（可以直接被引用）

| 项 | 实测值 | 取得方式 |
|---|---|---|
| 基础镜像 digest | `sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1` | `docker image inspect --format '{{index .RepoDigests 0}}'` |
| 基础镜像 python | `3.11.13` | `docker run --rm … python -V`（不是读文档，是跑出来的） |
| B0 层 digest | `sha256:718a18b426bc8cc30add21a65e8d529bffbf9bbead5cd2840f9c81f451ac5ed8` | 同上（tag `biomni/env-biomni-base:b0-20261205`） |
| B0 `inspect .Size` | `165,943,150 B`（166 MB） | DESIGN §11 指定口径 |
| B0 **真实占盘** | `664,000,000 B`（664 MB），其中 **独有 516.9 MB** / 共享 147.3 MB | `docker system df -v` |
| B0 层数 / 各层求和 | 22 层 / `498,059,800 B` | `docker history --no-trunc --format '{{.Size}}'` |
| 宿主空闲（构建时） | `17,349,083,136 B`（16.2 GiB） | `df -Pk /` 活算 |
| 宿主 docker | `29.1.3-0ubuntu3~22.04.2`，**无 buildx 插件** | `docker --version` / `ls /usr/libexec/docker/cli-plugins/` |
| 包数三口径 | 714 包行 / 711 精确 pin / 装成 712 | `scripts/check-biomni-env-counts.py --json` → 17 条全 PASS |

### 2.1 一个必须记下来的测量陷阱：同一个镜像有三个大小

```
docker image inspect .Size      165,943,150 B   166 MB   ← DESIGN §11 指定口径
docker history 各层求和          498,059,800 B   498 MB
docker system df -v 合计         664,000,000 B   664 MB   ← 真实占盘（独有 516.9 MB）
```

Docker 29 + containerd snapshotter 下 `.Size` 只有真实占盘的 **1/4.00**。体积预算判的是
**盘上字节**，所以 `image.lock.json` 除 `sizeBytes`（保 DESIGN 口径）外另记了 `diskUsage`。
这是对 schema 的**唯一**扩展，已申请补进 DESIGN §11（见 PR 描述）。

> 连带影响：DESIGN §2.1 给 B0 的估算是 `0.30–0.45 GB`，实测**独有占盘 0.5169 GB** —— 已经
> 越过估算上界。后续层的估算（B1 3.2 / B2 6.5 / B3 3.2 / B4 0.35 GB）同样可能偏乐观，
> 所以 §3 的缺口数只能当**下界**用。

---

## 3. 容量 preflight（DESIGN §5.2 公式，运行时 df 活算）

```
NEED_GB(单层) = ceil(1.3×U) + 2.0×C + 1.2×K + 2.0
```

| 构建目标 | U（本层） | 单层 NEED_GB | 冷链已落盘 | **冷链峰值** | 17.35 GB 空闲下 |
|---|---|---|---|---|---|
| base | 0.4 | 3.1 | 0 | 3.1 | ✅ 已建成 |
| conda | 3.2 | 8.5 | 0.4 | **8.9** | ⚠️ 勉强 |
| pysci | 6.5 | 15.6 | 3.6 | **19.2** | ❌ 缺 1.9 |
| r | 3.2 | 8.7 | 10.1 | **18.8** | ❌ 缺 1.5 |
| final | 0.35 | 2.4 | 13.3 | **15.7** | ⚠️ 余 1.7 |

**冷构建整条链的峰值 = 20.6 GB**（DESIGN §5.2 原文），实测空闲 **17.35 GB** →
**缺口 ≥ 3.3 GB**；叠上 §2.1 的"估算偏乐观"，工程上应按 **≥8 GB 缺口** 处理。

> 这个数是**警示**不是证明（DESIGN §5.2 明写"区间能证伪，不能证真"）。它的作用是：
> 让"再来一次就会好"和"先加盘"这两件事分开。本脚本的 preflight 因此**默认拒绝**在
> 空闲不足时开跑，而不是跑到第 5 小时留半份层在盘上。

### 3.1 可回收量（现成、无需扩盘）

宿主上 11 个镜像里只有 2 个被容器占用（`fraqed-x8-bot`、`a1-registry`）。其余与本次无关：

| 镜像 | 体积 | 备注 |
|---|---|---|
| `hummingbot/hummingbot:latest` | 5.68 GB | 与本仓库无关 |
| `biogenius/biomni-tools:cpu-20261107` | 5.12 GB | 可能是 worker 镜像旧产物，**需 owner 确认后再删** |
| `biogenius/biomni-tools:core-20261106` | 1.09 GB | 同上 |
| `biogenius/tenant-runtime:v1` | 1.03 GB | 有 `127.0.0.1:5000/` 同源副本 |
| 其余（python:3.12 / a1-payload / ubuntu / python:3.11-slim） | ≈0.7 GB | 小件 |

合计 ≈**13.6 GB 名义可回收**（共享层会让实际回收略少）。**本 PR 没有执行任何 prune** ——
删别的线的产物不是我的权限，也违反"不要用清盘假装容量够"。

---

## 4. 三条可执行方案（选一条再重跑 `scripts/build-biomni-image.sh`）

### 方案 A（推荐）：给 PD 扩 ≥20 GB，然后冷构建整条链

```bash
# GCP 侧
gcloud compute disks resize <PD> --size=<现有+20>GB --zone=<zone>   # 需重启或在线 resize
sudo resize2fs /dev/root
df -BG --output=avail /                       # 目标 ≥ 40 GB
# 本地侧
scripts/build-biomni-image.sh --target final --tag biomni/env-biomni:20261205-77488682-stack \
  --json --out /tmp/final-lock.json
```

- 代价：一次扩盘 + 冷构建耗时（README 记录上游 setup >10 h，本仓库分层后仍应是小时级）。
- 收益：一次跑完，`builderMode` 可直接置 `final`。
- 需要额外做：`--extras` 全量清单要与收据侧约定一致，否则 `pipFreezeSha256` 会对不上。

### 方案 B：先回收 ≈13.6 GB（17.35 → ≈30 GB），再冷构建

```bash
docker image prune -a --filter "until=720h"   # 先看再删：加 --dry-run 不可能，改用 docker images 人工核
```

- 风险：`biogenius/biomni-tools:*` 与 `tenant-runtime` 可能属于其他线，**必须 owner 点头**。
- 30 GB 对 20.6 GB 峰值余 9.4 GB，够，但没有第二次机会。

### 方案 C：分层推进 + registry，只落 digest 不落 tar

宿主上已有 `a1-registry`（`127.0.0.1:5000`），可直接用：

```bash
for t in base conda pysci r final; do
  scripts/build-biomni-image.sh --target "$t" --tag "127.0.0.1:5000/biomni/env-biomni:$t"
  docker push "127.0.0.1:5000/biomni/env-biomni:$t"
  docker image rm  "127.0.0.1:5000/biomni/env-biomni:$t"   # 释放本地层
done
# 最后单层重建（buildCmd 会标 single-layer）
scripts/build-biomni-image.sh --target final \
  --cache-from 127.0.0.1:5000/biomni/env-biomni:r --tag biomni/env-biomni:20261205-77488682-stack
```

- 单层最大需求是 `pysci` 的 15.6 GB < 17.35 GB，**放得下**，但只剩 1.7 GB 余量 →
  建议先清掉 `hummingbot`（5.68 GB）再走这条路。
- 代价：`buildCmd` 必须标 `single-layer`（DESIGN §10.1 / ACCEPTANCE v10 · M4 ⑧）；
  第一次仍需有人在前面把各层 push 过一遍，等于多一轮操作。

---

## 5. 复现本次 B0 实测

```bash
# 任意有 docker（无需 buildx）的 Linux 主机
git clone <repo> && cd <repo>
scripts/build-biomni-image.sh --target base \
  --tag biomni/env-biomni-base:b0-$(date -u +%Y%m%d) --json | tee /tmp/b0.json
docker system df -v | grep biomni-base    # 对比 diskUsage 字段
```

期望：`digest` 形如 `sha256:<64 hex>`；`sizeBytes` ≈ 1.6e8；`diskUsage.totalBytes` ≈ 6.6e8。
**digest 不保证与本文件一致** —— Docker 构建默认不可复现（apt 时间戳 / pip 元数据），
这正是 DESIGN §10.1 G-DET 要跑两遍判定的原因，本文件 `deterministic` 因此是 `null`。

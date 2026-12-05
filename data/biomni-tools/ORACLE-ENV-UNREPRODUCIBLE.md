# ORACLE 环境身份不可复现 —— 登记、边界、重建路径、清理纪律

> 状态：**已登记 / 已提供重建路径 / 历史收据的 digest 永久不可追认**
> 最后更新：2026-12-05（UTC），实测宿主 `gcp-build`（`ssh ubuntu@35.201.147.195`）
> 相关文件：`deploy/biomni-oracle/{Dockerfile,oracle.lock.json,build.sh,probe.py,measure-image.py}`、
> `data/biomni-tools/tool-oracle-receipts.json`、`.github/workflows/biomni-oracle-receipts.yml`

本文是"诚实边界"的证据文件：它存在的目的**不是**解释我们做得多好，而是把
"哪些数字现在还能验、哪些永远不能验"写死，避免下一个人把 `null` 读成"应该没事"。

---

## 1. 一句话结论

`data/biomni-tools/tool-oracle-receipts.json` 的 **146 条收据**声称在
`python 3.12.16` / `Linux-6.8.0-1070-gcp-x86_64-with-glibc2.35` /
镜像 `gcp-build/py3.12-oracle-v2` 上跑过，但那个环境的身份**只有 tag、没有 digest**，
且该 tag 已被删除、仓库里也没有任何 Dockerfile 能重建它 →
**这 146 条收据的环境身份永久不可复现，`environment.imageDigest` 一律记为 `null`。**

不是"可能有问题"，是"已经不能验"：任何人今天都无法回答"那批数字是在哪个确切环境里
产生的"。

---

## 2. 实测事实（逐条可复核）

| # | 事实 | 取得方式 |
|---|---|---|
| 1 | 收据总数为 **146 条**（`summary.tools = 146`，`summary.cases = 158`） | `python -c` 读 `data/biomni-tools/tool-oracle-receipts.json` |
| 2 | 这 146 条**共用同一个 `environment` 块**（只有 1 个 distinct 值） | 同上，逐条比对 `environment` |
| 3 | `environment` 块的字段只有 `python / platform / image / upstreamCommit / recordedAt`，**没有 `imageDigest`** | 同上 |
| 4 | `environment.image = "gcp-build/py3.12-oracle-v2"` —— 是一个**名字**，不是内容地址 | 同上 |
| 5 | 该镜像在 `gcp-build` 宿主上**不存在**（QA 实测：`docker images` 无此仓库，`docker inspect` 报 No such image） | `ssh … docker images` |
| 6 | 仓库里**没有任何文件**声明如何构建它：`biomni-oracle-receipts.yml` 只把镜像名当**输入参数**（`oracle_image`），从头到尾没有 `docker build` | `grep -n "docker build" .github/workflows/biomni-oracle-receipts.yml` → 无 |
| 7 | 收据的 `sourceHashes` 在当前树（main `2369f048`）上**仍然对得上**：`offlineToolsSha256 = 0dce9d4a…`（`git show HEAD:…/offline_tools.py` 的 blob sha256 相同），22 个上游模块哈希 0 处不匹配 | `sha256sum`（**注意**：本机 `core.autocrlf=true`，工作区文件是 CRLF，直接对工作区文件算会得到 `de39740d…` 的假不匹配；必须用 `git show HEAD:… \| sha256sum`） |
| 8 | `tool-matrix.json#summary` = `runnable 102 / validated 38 / oracleReceipts 142 / oracleReceiptsStale 0` | 读 `data/biomni-tools/tool-matrix.json` |

第 7 条很关键：**收据的"代码身份"没问题，坏的只有"环境身份"。** 这两件事不能混为一谈 ——
笼统说"收据过期了"会让人以为重跑一遍就好；实际情况是"代码对得上，但环境无法重建，
所以重跑只能在**另一个**环境里跑，得到的是**另一批**数字"。

---

## 3. 根因（三条，按为什么必须写下来的顺序）

### 3.1 tag 当身份（直接原因）

`environment.image` 记的是 `gcp-build/py3.12-oracle-v2`。tag 是**可变的**：同一个 tag
在不同时间可以指向不同字节。真正能钉住环境的只有 digest
（`python:3.12.16-slim-bookworm@sha256:44cf1793…`）。

当初的裁决写的是"image 必须可解析到 digest"。落地时 `record_oracle_receipts.py` 只把
`os.environ["B2_WORKER_IMAGE"]` 原样抄进 `environment.image`，**没有校验过它能不能解析成
digest**，于是"裁决有、执行无"。

### 3.2 那个"镜像"其实不是镜像（更根本的原因）

读 `biomni-oracle-receipts.yml` 的 `Build pinned oracle venv` 这一步：
它在**自托管 runner 的 `$RUNNER_TEMP` 里新建一个 venv**，然后在宿主上直接跑
`record_oracle_receipts.py`。也就是说：

* 收据**从未在容器里产生过**；
* `B2_WORKER_IMAGE` 只在录制器里被读了一次、当成标签写进 JSON，**没有参与任何执行**；
* 所以 `environment.image = gcp-build/py3.12-oracle-v2` 事实上的含义是
  "**某台自托管 runner 宿主的 apt 装出来的 python3.12 + 当场 `pip install` 解析出来的版本集**"。

那台宿主是可变的（apt 源在漂、pip 解析在漂、runner 镜像可以重建），
所以"记录环境"这件事**根本没有被真正执行过**。`environment.python = 3.12.16` 是能复现的
（apt pin 得住），但 `platform` 里的内核版本和 glibc 版本、以及 pip 解析出的 100+ 个
传递依赖版本，**一个都没记**。

### 3.3 清理没有纪律（最后一根稻草）

上一轮清理"自己失败的构建"时，把 `gcp-build/py3.12-oracle-v2` 连带删掉了 ——
因为它和失败构建共用同一个 `gcp-build/*` 命名空间，清理用了通配符/`prune -a` 一类的
批量操作。一个**被收据引用**的环境，就这样在没有"这个镜像还有谁在用"检查的情况下消失了。

§6 的清理纪律就是为了让这条不再发生。

---

## 4. 为什么"重建一个 3.12.16 镜像"不等于"复原那批收据"

要复原收据，需要复原的不只是 python 版本，而是**完整的包集合**。当年的
`pip freeze` 产物在 workflow 里叫 `pip-freeze.txt`，作为 artifact 上传、**保留 14 天**，
早已过期，**没有入库**。所以那 100 多个传递依赖的确切版本已经无从得知。

**这就是 `environment.imageDigest = null` 而不是"随便填一个 3.12.16 镜像的 digest"的原因**：
digest 描述的是"某个确切字节集合"，把新镜像的 digest 写进旧收据，等于伪造时间线。

### 4.1 22 个域模块的模块级第三方 import（实测 AST 扫描）

来源：对 `tool-oracle-receipts.json` 里 `summary.modulesCovered = 22` 的模块，逐个解析
`upstream/biomni/biomni/tool/<module>.py` 的顶层 `Import` / `ImportFrom`（排除 stdlib 与 `biomni`）。
这张表是 `deploy/biomni-oracle/oracle-closure.txt` 的依据 —— 也就是"新镜像该装什么"的依据。

| 频次 | 包 | 覆盖模块数 |
|---|---|---|
| 15 | numpy | 15 |
| 14 | pandas | 14 |
| 13 | scipy | 13 |
| 11 | matplotlib | 11 |
| 10 | requests | 10 |
| 8 | scikit-image（`skimage`） | 8 |
| 7 | biopython（`Bio`） | 7 |
| 7 | opencv（`cv2`） | 7 |
| 4 | scikit-learn（`sklearn`） | 4 |
| 3 | torch | 3 |
| 3 | FlowCytometryTools | 3 |
| 2 | trackpy / SimpleITK / nibabel / gseapy / langchain_core / bs4 | 各 2 |
| 1 | networkx / statsmodels / rdkit / pykalman / nilearn / pybiomart / cobra / libsbml / reportlab / transformers / scanpy / scvi / popv / harmony / accelerate / esm / cellpose / nnunet / DeepPurpose / tdc / msprime / cooler / pybedtools / pyliftover / scholarly / anthropic / arxiv / gget / googlesearch | 各 1 |

**明确不装**（不是漏了，是排除，理由见 `oracle-besteffort.txt` 尾部）：
torch 系（torch/scanpy/scvi/popv/harmony/cellpose/nnunet/esm/DeepPurpose/transformers）、
需要 apt 编译链的（cobra/python-libsbml/msprime/cooler/pybedtools）、纯网络客户端的
（scholarly/anthropic/arxiv）。装了本镜像就变成第二个 env-biomni，违背"体量应远小于
env-biomni"的前提。

---

## 5. 重建路径（可执行，已实测）

> **base digest 不是猜的**：`docker pull python:3.12.16-slim-bookworm` 后
> `docker image inspect --format '{{index .RepoDigests 0}}'` →
> `sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64`；
> 容器内 `python -V` → `Python 3.12.16`。

```bash
# 1) 容量 preflight（会在构建前自动跑；不足时退出码 3 = 报缺口而不是硬跑失败）
ssh ubuntu@35.201.147.195 'df -h /var/lib/docker'

# 2) 构建 + 实测（脚本自己 cd 到 deploy/biomni-oracle 作为构建上下文）
TARGET=final EXTRAS='simpleitk gget googlesearch-python' \
  bash deploy/biomni-oracle/build.sh

# 3) 产物：deploy/biomni-oracle/build-evidence.json（lock 的机器可读来源）
python3 scripts/check-oracle-lock.py   # 自检 lock
```

镜像的**唯一身份**记在 `deploy/biomni-oracle/oracle.lock.json`，schemaVersion 2 起**分 target**
（`targets.final` / `targets.baseline`），每份都有：`imageDigest`（可被 `docker pull <ref>@sha256:…`
解析的 manifest digest）、`diskUsage.sizeBytes`（`docker system df -v` 实测占盘，**不是**
`inspect .Size` —— 后者在 Docker 29 + containerd 下低报约 4 倍）、`pipFreeze.sha256` + `count`、
`expectedPresent` / `expectedAbsent`（与 `data/biomni-tools/oracle-env-evidence/` 的容器内
find_spec 证据互相校验）。顶层的 `image` / `environment` / `sizeBytes` 仍指向 final。

### 5.0 已实测（2026-12-05，gcp-build）

| 项 | 实测值 | 取得方式 |
|---|---|---|
| base digest | `sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64`（`python:3.12.16-slim-bookworm`） | `docker pull` → `docker image inspect --format '{{index .RepoDigests 0}}'` |
| base python | `Python 3.12.16` | 容器内 `python -V` |
| **image digest（manifest）** | **`sha256:cd0174a044910ff744b3f5c0b7bd2b7035ad33305015ce94d28638e2d75f79cd`** | `docker images --digests` + `docker push` 回执 + `docker pull 127.0.0.1:5000/biomni-oracle@sha256:cd01…` → `Status: Image is up to date` |
| `pip freeze` | **117 条**，`sha256 8dac0a719ef296c0809f05bb0c5e130a1895eda56fa954131ab532728cdefa97` | 镜像内 `/opt/oracle/pip-freeze.txt` |
| 真实占盘 | **2.57 GB**（独有 2.427 GB，与 base 共享 0.14 GB） | `docker system df -v`（按 image ID 匹配） |
| `inspect .Size` | 602,420,766 B（0.60 GB） | `docker image inspect` |
| inspect 低报倍数 | **4.27×**（2.57 / 0.60） | 上两行相除；与 env-biomni 实测的 3.88–4.00 同量级 |
| 构建耗时 | 598 s（冷构建，`nice -n 19`） | 日志时间戳 |
| probe() | `requiredOk = true`、`modulesImportable = 11/22`、缺 `FlowCytometryTools / torch / scanpy` | 镜像内 `python /opt/oracle/probe.py --strict`（rc=0） |

> 2.57 GB vs env-biomni 的 13 GB+：这正是"oracle 镜像不是产品环境"的量化证明。

### 5.0.1 🔴 `final` **不是** v2 环境的等价复刻（117 包 vs 87 包）—— 用 `baseline` 才是

`docs/biomni-parity/ORACLE-V2-20261205.md` §3 记着 v2 那次的 `pip-freeze.txt` 是 **87 行**，
且**明确没有** `scikit-image / trackpy / pykalman / statsmodels`。`--target final` 是 **117 行**，
把这几个装上了（因为实测 8/22 个域模块在模块级就 `import skimage`，不装的话 probe() 覆盖不到）。

后果必须写清楚：**用 `final` 重录收据会改变数字。** 那 23 条 fail-closed 用例的期望是
"缺 X 时按 raises 比"，X 现在装上了 → 上游会成功、mirror 仍抛错 → 从 `raises` 变成 mismatch。

**这条缺口已补**：`--target baseline` 已实现并实测（见 §5.0.2），它只装钉版段 + v2 那批 extras + rdkit，
并把 `skimage/trackpy/pykalman/statsmodels` 的缺席做成**构建期断言**（`find_spec() is None`，
不满足就构建失败）。重录请用 baseline，不要用 final；重录前仍须**单独评审** ORACLE-V2 §5 那 23 条期望值。

### 5.0.2 已实测：`--target baseline`（2026-12-05，gcp-build）

| 项 | 实测值 | 取得方式 |
|---|---|---|
| image digest（manifest） | **`sha256:eff6cc572e897c369c98bbdc760dc208a873110c18a596baff77d0fea185efce`** | `docker images --digests` + `docker pull 127.0.0.1:5000/biomni-oracle@sha256:eff6cc57…` → `Status: Image is up to date` |
| `pip freeze` | **87 条**（与 v2 同口径！），sha256 `327834f8…`（sorted；该镜像的冻结文件已排序，fileOrder 同值） | 镜像内 `/opt/oracle/pip-freeze.txt` |
| 真实占盘 | **2.49 GB**（独有 2.122 GB，与 base 共享 0.366 GB） | `docker system df -v`（按 image ID 匹配）；`inspect .Size` 只有 579,971,786 B（低报 **4.29×**） |
| 构建耗时 | 701 s（整场 session：base → core → final → full → baseline 顺序执行） | 日志时间戳 |
| 构建期负向断言 | `skimage / trackpy / pykalman / statsmodels` 的 `find_spec` **全为 None** | 构建日志 `baseline negative assertion ok: absent …` |
| probe() | 87 包，`requiredFailed = ['skimage','networkx','statsmodels','reportlab']`（这正是 final 口径下的"缺什么"） | 镜像内 `probe.json` |
| 容器内 find_spec 证据 | `data/biomni-tools/oracle-env-evidence/baseline-findspec.json` + `baseline-pip-freeze.txt` | `scripts/oracle-env-evidence.sh`（容器内执行） |

> `final` 也在同一轮重建了（Dockerfile 增加 baseline 层与 target label）：新 digest
> `sha256:ea7b0cf68a468dda49329b546e1905656dfebcad83cab85b4f286f036b117d66`，
> **包集合未变**（117 条、sorted freeze sha256 同样是 `ae245342…`）。旧 digest `cd0174a0…`
> 记在 `oracle.lock.json#targets.final.supersededImage`，镜像仍留在宿主上。
> 两个 target 的数字与出处见 `oracle.lock.json#targets`。
>
> **一条必须知道的对应关系**：`baseline` 的 digest 对应**构建时那一版** `env-evidence.py`
> （`efc75fb9…` = 提交 `e1459ae7` 的那一版），不是当前树 —— baseline 层有 `COPY env-evidence.py`。
> 用当前树重建 baseline 会得到另一个 digest。`final` 不受影响（该层刻意不 COPY 这个脚本）。
> 那个副本约 11 KB，只作便捷入口，不影响 87 个包、不影响 `probe.json` / `pipFreeze.sha256` /
> `find_spec` 证据；判环境身份仍用 digest + pipFreeze + 证据。原文记在
> `oracle.lock.json#buildContext.tooling.envEvidence.digestConsequence`。

### 5.1 重建之后，收据要**重新录**，不能"追认"

```bash
# 在镜像里跑录制器（必须用 digest 引用，不能用 tag）
# **用 baseline，不要用 final**：v2 那批数字是在 87 包环境下产生的（§5.0.1 / §5.0.2），
# final 是 117 包，重录会把 23 条 fail-closed 期望打掉。
IMG="$(python3 -c 'import json;print(json.load(open("deploy/biomni-oracle/oracle.lock.json"))["targets"]["baseline"]["imageDigest"])')"
docker run --rm \
  -v "$PWD:/workspace" -w /workspace/services/biomni-worker \
  -e B2_WORKER_IMAGE="biomni-oracle-baseline" \
  -e B2_WORKER_IMAGE_DIGEST="${IMG}" \
  "127.0.0.1:5000/biomni-oracle@${IMG}" \
  python -B record_oracle_receipts.py \
    --output /workspace/data/biomni-tools/tool-oracle-receipts.json

# 再重算矩阵（runnable / validated / stale）
node node_modules/tsx/dist/cli.mjs scripts/biomni-tool-matrix.ts
```

重录后：`environment.imageDigest` 会被写进收据（`record_oracle_receipts.py#resolve_image_digest()`
校验 `^sha256:[0-9a-f]{64}$`，格式不对直接 `SystemExit`），
`environment.python` 由容器内实测，`platform` 由容器内实测 —— 三个字段一起构成环境身份。

> ⚠️ 重录会得到**不同的数字**（runnable / validated 可能与 105/40 不同）。那不是"能力退化"，
> 是"换了一个能被验证的环境"。旧数字留在 git 历史里做对照，不做覆盖式美化。

---

## 6. 清理纪律（**硬约束**，写在这里也写进 `docs/biomni-parity/ORACLE-IMAGE-CLEANUP-20261205.md`）

1. **只许删自己创建的 tag 前缀。** 命名规范：`biomni-oracle:<yyyymmdd>-<basedigest8>`、
   `gcp-build/<purpose>-<yyyymmdd>-<yourname>`。删之前先 `docker images | grep <你的前缀>` 确认命中集合。
2. **禁止 `docker system prune -a`**（以及 `-a --volumes`、`docker image prune -a`）。
   它删的是"所有未被引用"的镜像 —— 而"未被引用"指的是**没有被容器引用**，
   **不包含**"被某个 lock/receipt 引用"。用它清理失败构建，等于随机删掉别人的证据。
3. **禁止任何通配符删除**：`docker rmi gcp-build/*`、`docker rmi $(docker images -q gcp-build)`、
   `docker image prune --filter label!=…` 之类一律不许。
4. **删镜像前必须确认它是否被引用**：`grep -r "<image 名或 digest>" deploy/*/*.lock.json data/biomni-tools/*.json`。
   命中即**不许删**，除非同一个 PR 里把引用改成新 digest 并说明。
5. **容量不足时报告缺口，不要就地"腾地方"**。缺盘是环境问题，用
   `bash deploy/biomni-oracle/build.sh` 的退出码 3 暴露它；删别人的镜像会让问题变成不可见的
   证据缺失（本文件的成因就是这个）。
6. **每次构建都要留下 `build-evidence.json` + lock**。没有 lock 的镜像一律视为临时文件，
   在 tag 上加 `tmp-` 前缀，并在同一个工作日删掉 —— 这样"临时"和"被引用"在命名上就分开了。

---

## 7. 待办（不属于本 PR，但必须有归属）

| # | 事项 | 建议归属 |
|---|---|---|
| 1 | ~~先新增 `--target baseline`（钉版段 + v2 extras + rdkit，**不含** import 闭包 = 忠实复刻 v2 的 87 包）~~ **已完成 2026-12-05**：digest `sha256:eff6cc57…`、87 包、构建期负向断言、容器内 find_spec 证据齐备（§5.0.2）。**仍待做**：评审 ORACLE-V2 §5 那 23 条期望值，然后在 baseline 里重录一次收据（§5.1），把 146 条换成带 digest 的一批 | 下一轮 oracle 线 |
| 2 | `biomni-oracle-receipts.yml` 改为**在容器里**录制（现在是在 runner 宿主 venv 里录） | 与 1 同批 |
| 3 | 镜像推到持久 registry（ghcr 或私有 registry），让 digest 在宿主之外也可解析 —— 当前 digest 的可解析性依赖宿主上的 `127.0.0.1:5000` scratch registry | 需要 registry 凭证 |
| 4 | `tool-execution-receipts.json` 的 `image` 字段有同样的问题（只有名字，没有 digest） | 待核对 |
| 5 | `deploy/biomni-env/image.lock.json` 引用的 `design/env-image/DESIGN.md` 在本树上**不存在**（§11 schema 无可核对的原文） | 文档补链 |

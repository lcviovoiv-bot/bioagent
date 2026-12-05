# biomni-oracle —— oracle 收据录制环境的可复现定义

> 一句话：**这个目录回答"那 146 条 oracle 收据是在什么环境里跑出来的，以及怎么再跑一次"。**
> 之前没有这个目录，所以那个环境只有一个 tag、且 tag 被删之后永久不可复现
> （登记见 `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md`）。

## 这个镜像是什么 / 不是什么

| | |
|---|---|
| **是** | 跑 `services/biomni-worker/record_oracle_receipts.py` 与 `upstream_bridge.probe()` 的最小充分环境：python 3.12.16 + 钉版科学栈 + 22 个域模块的 import 闭包 |
| **是** | 环境身份的载体：`oracle.lock.json` 里的 base digest / image digest / pip-freeze sha256 三者一起才叫"环境" |
| **不是** | `deploy/biomni-env` 那个 712 包、约 13 GB 的 env-biomni 复刻（那是产品运行环境，不是 oracle 环境） |
| **不是** | 产品运行镜像。它没有 GPU、没有 R、没有 CLI 工具链 |

## 文件

| 文件 | 角色 |
|---|---|
| `Dockerfile` | 两层：`--target core`（钉版 + 闭包，最小可用）/ `--target final`（+ best-effort extras + `probe()`） |
| `oracle-requirements.txt` | **钉版段**，逐条取自 `services/biomni-worker/requirements-parity-science.txt` 的 `# --- required` |
| `oracle-closure.txt` | **必装闭包**，来自 22 个域模块顶层 import 的 AST 实测（未钉版，身份由 pip-freeze 承担） |
| `oracle-besteffort.txt` | **装不上不算失败**：rdkit / trackpy / FlowCytometryTools / gseapy / nilearn 等 |
| `probe.py` | 容器内实测：python 版本、platform、每个包的 import 结果、pip-freeze 指纹 → JSON |
| `build.sh` | 容量 preflight → 构建 → scratch registry push → 调 `measure-image.py` |
| `measure-image.py` | 实测 `inspect .Size` / `docker system df -v` 真实占盘 / `docker history` 层大小 / manifest digest |
| `oracle.lock.json` | **唯一口径**：机器判定的字段全在这里，来历见 `ORACLE-ENV-UNREPRODUCIBLE.md` §5 |
| `build-evidence.json` | 构建脚本产出的原始证据（**不入库**，值已被 `build.sh` 汇总进 lock） |

## 怎么跑

```bash
# 构建 + 实测（构建上下文 = 本目录，几 KB，不拖 node_modules/upstream）
TARGET=final EXTRAS='simpleitk gget googlesearch-python' bash deploy/biomni-oracle/build.sh

# 自检（退出码非零即失败）
python3 scripts/check-oracle-lock.py

# 在镜像里核对环境身份
docker run --rm biomni-oracle@<imageDigest> python /opt/oracle/probe.py --json --strict
```

## 实测（2026-12-05，gcp-build；细节见 oracle.lock.json 与 `ORACLE-ENV-UNREPRODUCIBLE.md` §5.0）

| 项 | 值 |
|---|---|
| base digest | `sha256:44cf1793…`（`python:3.12.16-slim-bookworm`） |
| image digest | `sha256:cd0174a0…`（manifest，`docker pull 127.0.0.1:5000/biomni-oracle@sha256:cd01…` 实测可解析） |
| 包数 | **117**（`pip freeze`，sha256 `8dac0a71…`） |
| 真实占盘 | **2.57 GB**（`docker system df -v`；`inspect .Size` 只有 0.60 GB，低报 4.27×） |
| probe() | `requiredOk = true`，22 个域模块里 11 个可 import |

> ⚠️ **这个镜像不是 v2 环境的等价复刻**：v2 是 87 个包且**没有** skimage/trackpy/pykalman/statsmodels；
> 本镜像是 117 个包。所以用它重录收据**会改变数字**（23 条"期望缺包"的 fail-closed 用例会从
> raises 变成 mismatch）。要忠实复刻 v2 需要 `--target baseline`（尚未实现，见
> `ORACLE-ENV-UNREPRODUCIBLE.md` §5.0.1 与 §7 待办 1）。**先评审那 23 条期望值，再重录。**

## 三条不许妥协的纪律

1. **base 必须带 digest**：`python:3.12.16-slim-bookworm@sha256:44cf1793…`。只写 tag 的构建视为不合格。
2. **lock 里的 `sizeBytes` 必须是 `docker system df -v` 的实测占盘**，不是 `inspect .Size`
   （Docker 29 + containerd 下后者低报约 4 倍；env-biomni 实测 3.88 倍）。
3. **没建成就不许写 digest**：`image.digest: null` + `builderMode: "transitional"` + `blockers[]`
   说明原因。编造 digest 比没有 digest 更糟 —— 前者没人会再去查，后者至少刺眼。

## 和收据的关系

老收据（146 条）的 `environment.imageDigest` 是 `null`，**不是**本目录的 digest。
把它填成本目录的 digest 等于伪造时间线：这批数字不是在**这个**镜像里产生的。

要换成可复现的一批，跑 `ORACLE-ENV-UNREPRODUCIBLE.md` §5.1 的重录命令 ——
录制器会从 `B2_WORKER_IMAGE_DIGEST` 读 digest 并校验 `^sha256:[0-9a-f]{64}$`，
格式不对直接 `SystemExit`（不允许静默降级成 null）。

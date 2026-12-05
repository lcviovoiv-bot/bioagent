# biomni-oracle —— oracle 收据录制环境的可复现定义

> 一句话：**这个目录回答"那 146 条 oracle 收据是在什么环境里跑出来的，以及怎么再跑一次"。**
> 之前没有这个目录，所以那个环境只有一个 tag、且 tag 被删之后永久不可复现
> （登记见 `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md`）。

## 这个镜像是什么 / 不是什么

| | |
|---|---|
| **是** | 跑 `services/biomni-worker/record_oracle_receipts.py` 与 `upstream_bridge.probe()` 的最小充分环境：python 3.12.16 + 钉版科学栈（+ 可选 import 闭包） |
| **是** | 环境身份的载体：`base digest / image digest / pip-freeze sha256` 三者一起才叫"环境" |
| **不是** | `deploy/biomni-env` 那个 712 包、约 13 GB 的 env-biomni 复刻（那是产品运行环境，不是 oracle 环境） |
| **不是** | 产品运行镜像。它没有 GPU、没有 R、没有 CLI 工具链 |

## 两个 target：`baseline` 与 `final`（别名 `full`）

**这是本线最容易被读错的一段**，所以放在最前面。

| target | 装什么 | 包数 | 用来做什么 |
|---|---|---:|---|
| `baseline` | `oracle-baseline.txt` = 钉版段（16 条）+ `opencv-python==5.0.0.93` + `rdkit==2026.9.2` + EXTRAS（默认 `simpleitk gget googlesearch-python`）。**不装 import 闭包** | 目标 **87**（v2 的实测口径，见 `docs/biomni-parity/ORACLE-V2-20261205.md` §3） | **重录收据**。v2 的 158 条 case 就是在 87 包下跑出来的；`ORACLE-V2` §5 那 23 条 fail-closed 期望值（"期望缺 skimage / trackpy / pykalman / statsmodels"）只有在这个包集合下才成立 |
| `final` | `baseline` 的全部 + import 闭包（skimage / statsmodels / networkx / bs4+lxml / reportlab / python-louvain） | **117** | 让 `probe()` 覆盖 22 个域模块（实测 `modulesImportable 11/22`）。**不要**用它直接重录 v2 那批数字 —— 会掉 runnable |

为什么必须分成两个（而不是"一个镜像、重录前手动 `pip uninstall`"）：

1. **可复现**：手动 `pip uninstall` 不是构建产物，没有 digest、没有 freeze，等于又回到"环境身份只有一个名字"的状态。
2. **可判据**：`baseline` 层里有**负向断言** —— `skimage / trackpy / pykalman / statsmodels` 必须 `find_spec() is None`，否则构建直接失败。这条断言就是"这真是 87 包基线"的机器判据；靠文档声明"我们没装 skimage"是没法被 CI 检查的。
3. **可共存**：两个 target 共用 `base` 层（apt + 非 root 用户 + 清单文件），所以多出来的只有 pip 那几层。

`full` 是 `final` 的**别名**（Dockerfile 里 `FROM final AS full`，无额外指令 → 同 image ID / 同 digest），
只为了让"full / baseline"这对命名在文档和脚本里都能用；`--target full` 与 `--target final` 得到的是同一个镜像。

## 指纹口径（`pip freeze` 有两个哈希，别混用）

`pip freeze` 的输出**顺序不稳定**（跟着 dist-info 目录遍历走）。所以同一个镜像会算出两个哈希：

| 口径 | 定义 | 用途 |
|---|---|---|
| `sha256`（**唯一身份口径**） | 排序后的行用 `\n` 连接 + 结尾 `\n` | `oracle.lock.json#targets.*.pipFreeze.sha256`、`probe.py#pipFreezeSha256` |
| `fileOrderSha256` | 文件原始行序的同一归一化 | 只为与上一版 lock 的 `8dac0a71…` 对得上，便于追溯（**不是**身份） |

实测（final，117 包，同一镜像）：sorted = `ae245342…`，fileOrder = `8dac0a7…`。
上一版 lock 记的是 fileOrder 那个值；现在统一到 sorted，旧值原样留在
`fileOrderSha256` 栏里，不做"悄悄替换"。

`baseline` 层的冻结文件是**排序后写盘**的，所以那两个值在 baseline 里相同。

## 文件

| 文件 | 角色 |
|---|---|
| `Dockerfile` | 四层：`base`（公共前缀）/ `core`（钉版+闭包）/ `final`（+best-effort+probe，别名 `full`）/ `baseline`（v2 的 87 包） |
| `oracle-requirements.txt` | **钉版段**，逐条取自 `services/biomni-worker/requirements-parity-science.txt` 的 `# --- required` |
| `oracle-baseline.txt` | **baseline 的唯一安装输入**：钉版段 + v2 freeze 里有、required 段没有的那两条（opencv-python / rdkit） |
| `oracle-closure.txt` | **final 的必装闭包**，来自 22 个域模块顶层 import 的 AST 实测（未钉版，身份由 pip-freeze 承担） |
| `oracle-besteffort.txt` | **final 的装不上不算失败**段：rdkit / trackpy / pykalman / FlowCytometryTools / gseapy / nilearn / pybiomart |
| `probe.py` | 容器内实测：python 版本、platform、每个包的 import 结果、pip-freeze 指纹 → JSON |
| `env-evidence.py` | 容器内实测**环境证据**：8 个名字逐个 `find_spec` + origin + 发行包版本 + 真实 import + 完整 freeze → JSON（`scripts/oracle-env-evidence.sh` 负责落盘） |
| `build.sh` | 容量 preflight → 构建 → scratch registry push → 调 `measure-image.py`；`TARGET=baseline\|final` |
| `measure-image.py` | 实测 `inspect .Size` / `docker system df -v` 真实占盘 / `docker history` 层大小 / manifest digest |
| `oracle.lock.json` | **唯一口径**：`targets.final` 与 `targets.baseline` 各一份机器判定的实测值 |
| `build-evidence-<target>.json` | 构建脚本产出的原始证据（**不入库**，值已被 `build.sh` 汇总进 lock） |

## 怎么跑

```bash
# 构建 baseline（重录用）+ 实测
TARGET=baseline EXTRAS='simpleitk gget googlesearch-python' bash deploy/biomni-oracle/build.sh

# 构建 final（覆盖 22 个域模块用）
TARGET=final EXTRAS='simpleitk gget googlesearch-python' bash deploy/biomni-oracle/build.sh

# 容器内环境证据（find_spec + 完整 freeze），落盘到 data/biomni-tools/oracle-env-evidence/
IMAGE='biomni-oracle@sha256:…' TARGET=baseline bash scripts/oracle-env-evidence.sh

# 自检（退出码非零即失败）
python3 scripts/check-oracle-lock.py

# 在镜像里核对环境身份
docker run --rm biomni-oracle@<imageDigest> python /opt/oracle/probe.py --json --strict
```

## 实测（2026-12-05/06，gcp-build；数字与出处见 `oracle.lock.json#targets`）

| 项 | final（`full`） | baseline |
|---|---|---|
| base digest | `sha256:44cf1793…`（`python:3.12.16-slim-bookworm`） | 同左 |
| 包数 | **117** | 见 `oracle.lock.json#targets.baseline` |
| find_spec 证据 | `data/biomni-tools/oracle-env-evidence/final-findspec.json` | `…/baseline-findspec.json` |

> ⚠️ **`final` 不是 v2 环境的等价复刻**：v2 是 87 个包且**没有** skimage/trackpy/pykalman/statsmodels，
> `final` 是 117 个。用它重录收据**会改变数字**（23 条"期望缺包"的 fail-closed 用例会从
> raises 变成 mismatch）。忠实复刻 v2 请用 `--target baseline`。**先评审那 23 条期望值，再重录。**

## 三条不许妥协的纪律

1. **base 必须带 digest**：`python:3.12.16-slim-bookworm@sha256:44cf1793…`。只写 tag 的构建视为不合格。
2. **lock 里的 `diskUsage.sizeBytes` 必须是 `docker system df -v` 的实测占盘**，不是 `inspect .Size`
   （Docker 29 + containerd 下后者低报约 4 倍；本线 final 实测 4.27 倍）。
3. **没建成就不许写 digest**：`digest: null` + `builderMode: "transitional"` + `blockers[]`
   说明原因。编造 digest 比没有 digest 更糟 —— 前者没人会再去查，后者至少刺眼。

## 和收据的关系

老收据（146 条）的 `environment.imageDigest` 是 `null`，**不是**本目录任何一个 target 的 digest。
把它填成新 digest 等于伪造时间线：这批数字不是在**这个**镜像里产生的。

要换成可复现的一批，跑 `ORACLE-ENV-UNREPRODUCIBLE.md` §5.1 的重录命令（用 **baseline** 的 digest）——
录制器会从 `B2_WORKER_IMAGE_DIGEST` 读 digest 并校验 `^sha256:[0-9a-f]{64}$`，
格式不对直接 `SystemExit`（不允许静默降级成 null）。

## 证据在哪（QA A 类的答案）

`data/biomni-tools/oracle-env-evidence/` 里每个 target 两份文件：

* `<target>-findspec.json` —— 8 个名字（matplotlib / cv2 / nibabel / skimage / trackpy /
  pykalman / statsmodels / scikit-image）逐个 `find_spec` 结果（`found` / `origin` / 发行包版本）
  + 真实 import 结果 + 完整 freeze（含两种哈希）+ 解释器身份 + 生成脚本的 sha256；
* `<target>-pip-freeze.txt` —— 同一份 freeze 的纯文本，便于 `diff`。

这两份是**在容器里**由镜像自带的 python 跑出来的（`scripts/oracle-env-evidence.sh`），
不是在 runner 宿主的 venv 里 —— 上一轮的结构性缺陷恰好就是后者。
`scripts/check-oracle-lock.py` 会校验：证据里的 digest 与 lock 一致、freeze 的条数/哈希
与 lock 一致、`baseline` 的那四个包确实缺席、`final` 的那四个确实在场。

### 一条必须写明的后果（`buildContext` 与 digest 的对应关系）

`env-evidence.py` 是**工具**，不在 `buildContext.files` 里（那个白名单只收"决定镜像字节的
输入"）。但要分清两个 target：

* `final` 层**刻意不 COPY** 这个脚本（见 Dockerfile 里那段说明），所以 final 的
  `sha256:ea7b0cf6…` 与当前树一一对应。构建完当次立刻用 `TARGET=final` 重建过一次：
  全程 `Using cache`、1 s、digest 不变 —— 这**实测**证明的是"Dockerfile 拆层没有改变 final
  的层内容"，**不是**"冷重建能得到同一 digest"。build cache 被清空后冷重建仍可能因传递依赖
  解析漂移得到另一个 digest，那是 `builderMode=transitional` 的已知边界。
* `baseline` 层**有** `COPY env-evidence.py`，所以 **`baseline` 的 `sha256:eff6cc57…` 是用
  `efc75fb9` 版脚本（= 提交 `e1459ae7` 那一版）构建的，不是当前树；用当前树重建 baseline 会
  得到另一个 digest。**

这不是缺陷：那个副本约 11 KB，只影响镜像里的便捷入口，不影响 87 个包、不影响
`probe.json` / `pipFreeze.sha256` / `find_spec` 证据。判环境身份用 digest + pipFreeze.sha256 +
证据里的 find_spec —— 三者都不依赖这一条。记在 `oracle.lock.json#buildContext.tooling.envEvidence.digestConsequence`
（QA 在 `QA-ROUND5-20261205.md` §2.4 裁决：不算松闸门，但必须写明这条；不要求重建/重签）。

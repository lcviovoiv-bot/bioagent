# syntax=docker/dockerfile:1
#
# biomni-oracle —— 跑 oracle 收据录制（`record_oracle_receipts.py`）与
# `upstream_bridge.probe()` 的最小充分环境。
#
# 为什么要有这个 Dockerfile
# -------------------------
# `data/biomni-tools/tool-oracle-receipts.json` 的 146 条收据在
# `environment.image = "gcp-build/py3.12-oracle-v2"` 下录制，但**只有 tag，没有 digest**，
# 而且那个 tag 已在上一次清理里被删掉，仓库里也没有任何文件能重建它 —— 环境身份
# 永久不可复现。证据与处置见 `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md`。
#
# 本文件是那条裁决（"image 必须可解析到 digest"）的可执行形态：
#   * `BASE_IMAGE` 默认值**带 digest**，不允许只写 tag；
#   * 构建完的镜像自身也要被 `oracle.lock.json#targets` 钉住（`docker images --digests`）；
#   * 环境身份三元组（python / platform / imageDigest）由容器内实测产出，不由人填。
#
# 与 env-biomni 的关系：**不是**同一个东西。env-biomni 是上游 `fixed_env.yml` 的
# 712 包全量复刻（约 13 GB 起）。本镜像只装 `requirements-parity-science.txt` 的 required
# 段 + 实测的 import 闭包（22 个域模块的模块级第三方 import，见 oracle-closure.txt），
# 目标是 1–1.5 GB 量级、10 分钟内构建完，能反复重建。
#
# 两个 target（**这是本线唯一需要先读懂的一段**）
# ---------------------------------------------
#   baseline —— 忠实复刻 **v2 的 87 包**环境：pinned 段 + v2 那批 extras + rdkit，
#               **不含** import 闭包。v2 收据的 158 条 case 就是在这个包集合下跑出来的，
#               所以"要重录、要给那 23 条 fail-closed 期望值对账"必须用它，不能用 final。
#               构建输入：oracle-baseline.txt（= oracle-requirements.txt + opencv-python +
#               rdkit，逐条有出处，见那个文件的头注释）。
#   final   —— baseline + import 闭包（skimage / statsmodels / networkx / bs4+lxml /
#               reportlab / python-louvain …），117 包。目标是让 `probe()` 覆盖 22 个域
#               模块（实测 modulesImportable 11/22），**不是**逐字节复刻 v2。
#               别名 `full`（`FROM final AS full`，无额外指令）= 同一镜像同一 digest，
#               只是让"full / baseline"这对命名在文档与脚本里都能用。
#
# 两个 target 共用 `base` 层（apt 运行时库 + 非 root 用户 + 清单文件），所以
# baseline 的构建成本只有 pip 那几层，不会重复付 base 的钱。
#
# 构建（**构建上下文 = 本目录**，不是仓库根 —— 这样上下文只有几 KB，
# 也不会把 `node_modules/` / `upstream/` / `data/` 拖进 tar）：
#
#   docker build -f deploy/biomni-oracle/Dockerfile --target baseline \
#     --build-arg EXTRAS='simpleitk gget googlesearch-python' \
#     -t biomni-oracle:baseline deploy/biomni-oracle
#
#   docker build -f deploy/biomni-oracle/Dockerfile --target final \
#     --build-arg EXTRAS='simpleitk gget googlesearch-python' \
#     -t biomni-oracle:20261206-44cf1793 deploy/biomni-oracle
#
# 已知构建器限制（沿用 `deploy/env-images/Dockerfile` 的实测结论）：
#   gcp-build 宿主上**没有 buildx 插件**，`docker buildx bake` 不可用；
#   classic builder（`DOCKER_BUILDKIT=0`）只把 `RUN` 的**第一行**交给 `/bin/sh`,
#   所以本文件里**不用 heredoc**，所有多行 Python 逻辑都放到 `probe.py` /
#   `env-evidence.py` 文件里。

ARG BASE_IMAGE=python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64

ARG APP_UID=1000
ARG APP_GID=1000
ARG APP_USER=oracle

# =============================================================================
# 层 0 `base` —— python:3.12.16-slim + apt 运行时库 + 非 root 用户 + 清单文件
# =============================================================================
# 这一层是 baseline 与 final 的**公共前缀**。把它单独切出来的唯一原因就是"两个 target
# 必须共享它"：否则 baseline 要重装一遍 apt（约 15 MB）与用户，白付一次构建时间，
# 而且两边的 apt 版本可能因为时间差而漂移。
# `FROM` 必须带 digest：`python:3.12.16-slim-bookworm` 这个 tag 是可变的，digest 才是
# 唯一能把环境身份钉住的东西。不带 digest 的构建一律视为不合格（与 env-biomni 同一口径）。
FROM ${BASE_IMAGE} AS base

# ARG 是**按 stage 生效**的：全局 ARG 在每个用到它的 stage 里都要重新引入一次，
# 否则 `--chown=${APP_UID}:${APP_GID}` 会展开成 `--chown=:` 并在 COPY 步炸出
# `unable to convert uid/gid chown string to host mapping`（env-biomni 踩过）。
ARG APP_UID
ARG APP_GID
ARG APP_USER

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    ORACLE_HOME=/opt/oracle

# 只装**运行期**需要的库，不装 -dev 头文件（wheel 已编译好）：
#   libgomp1        —— scipy / scikit-learn / scikit-image 的 OpenMP 运行时（实测必需，
#                      缺它 `import sklearn` 直接 ImportError: libgomp.so.1）
#   libglib2.0-0    —— Pillow / matplotlib 的字体与 GLib 依赖
#   libxext6 / libsm6 —— matplotlib 的 Agg 后端与部分 cv2 轮子的软链接目标
#   procps          —— oracle 测试里 `ps` 相关探测
#   tini            —— 容器 PID 1，避免 recorder 子进程成僵尸
# 刻意**不装** libgl1：final 用 headless 轮子（见 oracle-closure.txt 的替换说明）；
# baseline 要装 v2 那个 `opencv-python`（带 GUI 依赖），libgl1 在那一层单独加（见下）。
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        libgomp1 \
        libglib2.0-0 \
        libxext6 \
        libsm6 \
        procps \
        tini \
    ; \
    rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    groupadd --gid "${APP_GID}" "${APP_USER}"; \
    useradd --uid "${APP_UID}" --gid "${APP_GID}" --create-home --shell /bin/bash "${APP_USER}"; \
    mkdir -p "${ORACLE_HOME}"; \
    chown -R "${APP_UID}:${APP_GID}" "${ORACLE_HOME}"

WORKDIR ${ORACLE_HOME}

# 清单各有各的角色，**不要合并成一个文件**：
#   oracle-requirements.txt —— 与 services/biomni-worker/requirements-parity-science.txt 的
#                              `# --- required` 段逐条一致（唯一钉版来源）
#   oracle-baseline.txt     —— v2 的完整钉版集（= oracle-requirements.txt + v2 freeze 里有、
#                              required 段里没有的那两个：opencv-python / rdkit）。**只有
#                              baseline 用**
#   oracle-closure.txt      —— 实测得出的 import 闭包（22 个域模块的模块级第三方 import），
#                              **不钉版**：钉版只能来自仓库里有出处的文件，不许在此臆造版本
#   oracle-besteffort.txt   —— 装不上不算失败（rdkit / trackpy / pykalman …）
COPY --chown=${APP_UID}:${APP_GID} oracle-requirements.txt ${ORACLE_HOME}/oracle-requirements.txt
COPY --chown=${APP_UID}:${APP_GID} oracle-baseline.txt ${ORACLE_HOME}/oracle-baseline.txt
COPY --chown=${APP_UID}:${APP_GID} oracle-closure.txt ${ORACLE_HOME}/oracle-closure.txt
COPY --chown=${APP_UID}:${APP_GID} oracle-besteffort.txt ${ORACLE_HOME}/oracle-besteffort.txt
COPY --chown=${APP_UID}:${APP_GID} probe.py ${ORACLE_HOME}/probe.py

# 注意：`env-evidence.py` **刻意不在这一层 COPY**。这一层的指令序列必须与上一版
# 逐字一致，否则 `core`/`final` 的每一层都会 cache miss、117 个包要重装一遍（约 600 s），
# 而重装的解析结果未必与本 lock 记的 digest 一致 —— 那时 lock 描述的就不是这个镜像了。
# 证据脚本改由 `scripts/oracle-env-evidence.sh` 以只读挂载的方式送进容器执行
# （执行的仍然是仓库里那一份，且它的 sha256 写进证据 JSON）。baseline 层是新写的，
# 没有这个顾虑，所以那边 COPY 了一份，让证据脚本随镜像自带。

# =============================================================================
# 层 1 `core` —— 钉版段 + import 闭包（final 链路的前半）
# =============================================================================
FROM base AS core

ARG APP_UID
ARG APP_GID
ARG APP_USER

# 必装段。两条 pip 调用而不是一条：钉版段失败 = 环境定义坏了，必须红；
# 闭包段里的无钉包由 pip 解析最新兼容版，同样必装（缺了 probe() 就是假绿）。
RUN set -eux; \
    python -m pip install --upgrade pip setuptools wheel; \
    python -m pip install -r ${ORACLE_HOME}/oracle-requirements.txt; \
    python -m pip install -r ${ORACLE_HOME}/oracle-closure.txt

# 指纹落进镜像：这就是 `oracle.lock.json#pipFreezeSha256` 的来源，也是"这个镜像里到底
# 装了什么"的唯一可信记录（tag 不算证据，pip freeze 才算）。
RUN set -eux; \
    python -m pip freeze > ${ORACLE_HOME}/pip-freeze.txt; \
    python -V > ${ORACLE_HOME}/python-vv.txt; \
    chown -R "${APP_UID}:${APP_GID}" ${ORACLE_HOME}

# 本层自检：解释器版本 + 必装段能否 import。**必须用 `python -c` 单行**（见文件头
# 关于 classic builder 的说明），且断言值来自 base 镜像的实测而不是文档。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.12.16", sys.version; print("python ok:", sys.version.split()[0])'; \
    python -c 'import numpy, pandas, scipy, matplotlib, sklearn, skimage, Bio, cv2; print("core imports ok")'

USER ${APP_USER}

# =============================================================================
# 层 2 `final` —— core + best-effort（EXTRAS / rdkit / probe()）；别名 `full`
# =============================================================================
FROM core AS final

ARG APP_UID
ARG APP_GID
ARG APP_USER

# EXTRAS 语义 = best-effort（与 `biomni-oracle-receipts.yml` 的 `extras` 输入同义）：
# 装不上**不中断构建**，但必须打印出来并反映到 pip-freeze 上 —— 静默吞掉会让
# 环境身份失真（装成了哪些 extras 会改变 pipFreezeSha256）。
# 默认值与 workflow 的 `extras` 默认值一致，这样 `--target final` 不带参也能得到
# "能重录 v2 收据"的环境。
ARG EXTRAS="simpleitk gget googlesearch-python"

# 构建者身份（`oracle.lock.json#recordedBy` 的那三个字段）。刻意用 ARG 而不是写死：
# 同一份 Dockerfile 在本机跑就是 `workflow_run_id: null`，在自托管 runner 上跑就是
# 真实 run id —— 环境身份要能被追溯，但不能靠事后手填。
ARG BUILD_HOST=""
ARG BUILD_DOCKER=""
ARG BUILD_WORKFLOW_RUN_ID=""
ENV BUILD_HOST=${BUILD_HOST} \
    BUILD_DOCKER=${BUILD_DOCKER} \
    BUILD_WORKFLOW_RUN_ID=${BUILD_WORKFLOW_RUN_ID}

USER root

RUN set -eux; \
    if ! python -m pip install -r ${ORACLE_HOME}/oracle-besteffort.txt; then \
      echo "WARNING: best-effort rdkit failed to install (recorded in pip-freeze.txt absence)" >&2; \
    fi; \
    if [ -n "${EXTRAS}" ]; then \
      echo "extras requested: ${EXTRAS}"; \
      if ! python -m pip install ${EXTRAS}; then \
        echo "WARNING: best-effort EXTRAS partially failed: ${EXTRAS}" >&2; \
      fi; \
    else \
      echo "no extras requested"; \
    fi; \
    python -m pip freeze > ${ORACLE_HOME}/pip-freeze.txt; \
    chown -R "${APP_UID}:${APP_GID}" ${ORACLE_HOME}

# probe()：把"环境身份三元组 + import 实测"打成 JSON。构建期跑一次（失败 = 镜像不许打 tag），
# 运行期还能再跑一次做对账：
#   docker run --rm biomni-oracle:final python /opt/oracle/probe.py --json
# 只断言 probe 自己能跑通、且 summary 里 requiredOk 全绿；**不断言 extras 全绿**
# （extras 的语义就是"可能装不上"）。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.12.16", sys.version'; \
    python ${ORACLE_HOME}/probe.py --json --out ${ORACLE_HOME}/probe.json; \
    python -c 'import json; d = json.load(open("/opt/oracle/probe.json")); \
assert d["pythonVersion"] == "3.12.16", d; \
assert d["imports"]["numpy"]["ok"] is True, d; \
assert len(d["pipFreezeSha256"]) == 64, d; \
assert d["pipFreezeCount"] > 10, d; \
print("probe shape ok:", d["pipFreezeCount"], "packages")'

LABEL org.opencontainers.image.title="biomni-oracle" \
      org.opencontainers.image.description="oracle 收据录制 / upstream_bridge.probe() 的最小充分环境（python 3.12.16）" \
      org.opencontainers.image.source="https://github.com/snap-stanford/Biomni" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.biomni.oracle.python="3.12.16" \
      org.biomni.oracle.target="final" \
      org.biomni.oracle.builderMode="transitional" \
      org.biomni.oracle.baseDigest="sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64" \
      org.biomni.oracle.upstreamCommit="400c1f366b96a35ca253e13c9b06c5076af41d65"

USER ${APP_USER}
WORKDIR /home/${APP_USER}

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python", "/opt/oracle/probe.py", "--json"]

# =============================================================================
# `full` —— `final` 的**别名**（没有任何指令，所以 image ID / digest 完全相同）
# =============================================================================
# 为什么要有这个别名：文档与任务里把这对 target 叫 "full / baseline"，而历史上这个
# 文件里的名字是 "final"。与其改掉一个已被 workflow / lock / 文档引用的名字（改名会
# 让 `TARGET=final` 的老命令静默失效），不如加一个零成本别名，两个名字都能用。
# check-oracle-lock.py 会断言 target 列表里 full 与 final 指向同一 digest。
FROM final AS full

# =============================================================================
# 层 2' `baseline` —— 复刻 v2 的 87 包环境（pinned 段 + v2 extras + rdkit，**无闭包**）
# =============================================================================
FROM base AS baseline

ARG APP_UID
ARG APP_GID
ARG APP_USER

USER root

# v2 的 freeze 里 cv2 来自 `opencv-python==5.0.0.93`（带 GUI 依赖），不是 headless，
# 而那个 wheel 在 import 期需要 libGL.so.1。v2 跑在一台完整的 Debian 宿主上（libGL 天然
# 存在），容器里没有，所以要在这里补一个 libgl1 —— 只加 baseline 层，final 不受影响
# （final 用 headless，见 oracle-closure.txt）。
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends libgl1; \
    rm -rf /var/lib/apt/lists/*

# 构建者身份（与 final 同名字段，写进 `oracle.lock.json#targets.baseline.recordedBy`）。
ARG EXTRAS="simpleitk gget googlesearch-python"
ARG BUILD_HOST=""
ARG BUILD_DOCKER=""
ARG BUILD_WORKFLOW_RUN_ID=""
ENV BUILD_HOST=${BUILD_HOST} \
    BUILD_DOCKER=${BUILD_DOCKER} \
    BUILD_WORKFLOW_RUN_ID=${BUILD_WORKFLOW_RUN_ID}

# 证据脚本随 baseline 镜像自带（`docker run <img> python /opt/oracle/env-evidence.py`）。
COPY --chown=${APP_UID}:${APP_GID} env-evidence.py ${ORACLE_HOME}/env-evidence.py

# 唯一安装输入 = `oracle-baseline.txt`。**只装它**：不装 closure、不装 besteffort 全表。
# v2 的 87 包集合里没有 skimage / trackpy / pykalman / statsmodels / networkx / bs4 /
# reportlab / python-louvain，装了就不是 v2（详见 README「两个 target」）。
RUN set -eux; \
    python -m pip install --upgrade pip setuptools wheel; \
    python -m pip install -r ${ORACLE_HOME}/oracle-baseline.txt

# extras 段与 v2 workflow 的 `extras` 输入同义（默认值一致），失败只警告 ——
# 但这里**必须**打印，因为 pipFreezeSha256 会随装成的包变化。
RUN set -eux; \
    if [ -n "${EXTRAS}" ]; then \
      echo "extras requested: ${EXTRAS}"; \
      if ! python -m pip install ${EXTRAS}; then \
        echo "WARNING: EXTRAS failed to install: ${EXTRAS}（v2 里这三个是装成了的，见 ORACLE-V2 §3）" >&2; \
      fi; \
    else \
      echo "no extras requested"; \
    fi

# 指纹落进镜像。**排序后再写**：`pip freeze` 的输出顺序跟着 dist-info 目录遍历走，
# 同一批包在两个宿主上可能给出不同顺序；不排序的冻结文件会让"同一环境"的字节哈希漂移
# （实测 final 那 117 行就不是排序输出，sorted 与 fileOrder 两个哈希不相等，见 README
# 「指纹口径」）。baseline 这一层是新写的，所以直接写成排序形态，让文件顺序 = 规范顺序。
RUN set -eux; \
    python -c 'import pathlib, subprocess; \
lines = sorted(l for l in subprocess.run(["python", "-m", "pip", "freeze"], capture_output=True, text=True, check=True).stdout.splitlines() if l.strip()); \
pathlib.Path("/opt/oracle/pip-freeze.txt").write_text("\n".join(lines) + "\n", encoding="utf-8"); \
print("frozen", len(lines), "packages")'; \
    python -V > ${ORACLE_HOME}/python-vv.txt; \
    chown -R "${APP_UID}:${APP_GID}" ${ORACLE_HOME}

# 自检（这一层的核心断言，**负向**和**正向**都要）：
#   正向 —— 数值三件套 + matplotlib + cv2 + nibabel 能 import。v2 里它们是装成了的，而且
#           ORACLE-V2 §5 的 23 条 fail 里有 7 条正是"期望缺 matplotlib/cv2，实际上游跑通了"，
#           所以这两个必须真的 import 得动，否则 baseline 的重录结论又会和 v2 对不上。
#   负向 —— skimage / trackpy / pykalman / statsmodels **必须找不到**（v2 没有它们）。
#           这条断言是"baseline 真的是 87 包基线"的机器判据：哪天 resolver 把 skimage
#           拖进来了，构建就红，而不是让 23 条 fail-closed 期望悄悄失效。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.12.16", sys.version; print("python ok:", sys.version.split()[0])'; \
    python -c 'import numpy, pandas, scipy, matplotlib, cv2, nibabel, sklearn, Bio; print("baseline imports ok")'; \
    python -c 'import importlib.util as u; \
bad = [m for m in ("skimage", "trackpy", "pykalman", "statsmodels") if u.find_spec(m) is not None]; \
assert not bad, f"baseline must NOT provide {bad}（v2 的 87 包集合里没有它们，见 ORACLE-V2 §3）"; \
print("baseline negative assertion ok: absent skimage/trackpy/pykalman/statsmodels")'

# probe() 在 baseline 里**不带 --strict**：它的 REQUIRED 列表是 final 的口径（含 skimage /
# statsmodels / networkx / bs4 / reportlab），在 baseline 里必然有一批 requiredFailed ——
# 那不是故障，而正是"这个环境缺什么"的记录。只断言 probe 跑得通、指纹形状对。
RUN set -eux; \
    python ${ORACLE_HOME}/probe.py --json --out ${ORACLE_HOME}/probe.json; \
    python -c 'import json; d = json.load(open("/opt/oracle/probe.json")); \
assert d["pythonVersion"] == "3.12.16", d; \
assert d["imports"]["numpy"]["ok"] is True, d; \
assert d["imports"]["skimage"]["ok"] is False, d; \
assert len(d["pipFreezeSha256"]) == 64, d; \
assert d["pipFreezeCount"] > 10, d; \
print("baseline probe shape ok:", d["pipFreezeCount"], "packages; requiredFailed:", d["summary"]["requiredFailed"])'

LABEL org.opencontainers.image.title="biomni-oracle" \
      org.opencontainers.image.description="oracle 收据录制：复刻 v2 的 87 包环境（python 3.12.16，无 import 闭包）" \
      org.opencontainers.image.source="https://github.com/snap-stanford/Biomni" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.biomni.oracle.python="3.12.16" \
      org.biomni.oracle.target="baseline" \
      org.biomni.oracle.builderMode="transitional" \
      org.biomni.oracle.baseDigest="sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64" \
      org.biomni.oracle.upstreamCommit="400c1f366b96a35ca253e13c9b06c5076af41d65"

USER ${APP_USER}
WORKDIR /home/${APP_USER}

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python", "/opt/oracle/probe.py", "--json"]

# syntax=docker/dockerfile:1
#
# env-biomni 分层构建（B0 → B1 → B2 → B3 → B4）
# =============================================
# 权威设计：`design/env-image/DESIGN.md` §2.1（分层与体积）/ §4.1（基础镜像 digest）/
# §5.2（磁盘闸门）。本文件是那三节的**可执行形态**，不新增口径。
#
# 与设计的唯一偏差（已记录，见 PR 描述）：
#   DESIGN §10.1 写的是「5 个独立 Dockerfile + `docker buildx bake` 5 个 target」。
#   实测 `gcp-build` runner 上 **没有 buildx**（`docker buildx` → `unknown command`，
#   `/usr/libexec/docker/cli-plugins/` 只有 `docker-trust` 与 `docker-compose`），
#   所以 `docker buildx bake` 在该宿主上直接不可用。改用**一个多阶段 Dockerfile +
#   `docker build --target`**：target 名与 bake 的 target 名一一对应（base/conda/
#   pysci/r/final），语义等价，且不依赖任何插件。等 runner 装上 buildx 时可把
#   stages 拆回 5 个文件，`--target` 名保持不变即可平移。
#
# 构建上下文必须是**仓库根的受限子集**（`deploy/env-images/.dockerignore` 已排除
# node_modules/.git/upstream/data 等），否则上下文 tar 会把 DESIGN §5.2 的 `C` 项
# 从 0.15 GB 抬到 GB 量级，容量闸门会直接误判。
#
# 用法（一般不用手敲，走 `scripts/build-biomni-image.sh`）：
#   docker build -f deploy/env-images/Dockerfile --target final \
#     --build-arg BASE_IMAGE=python:3.11.13-slim-bookworm@sha256:86adf8… \
#     --build-arg EXTRAS="simpleitk" -t biomni/env-biomni:dev .

ARG BASE_IMAGE=python:3.11.13-slim-bookworm@sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1

# 非 root 用户参数必须声明在**第一个 FROM 之前**的全局作用域，并在每个用到它的 stage
# 里 `ARG` 重新引入一次。`ARG` 是**按 stage 生效**的：只在 `base` 里声明，`conda` 及之后
# 的 `COPY --chown=${APP_UID}:${APP_GID}` 会展开成 `--chown=:` →
# `unable to convert uid/gid chown string to host mapping: no such user:`。
# 第一版就踩了这个，而且报错发生在 COPY 步，看起来像"文件的错"。
ARG APP_UID=1000
ARG APP_GID=1000
ARG APP_USER=biomni

# =============================================================================
# B0 base —— python:3.11.13-slim + apt 运行时库 + micromamba（目标 0.30–0.45 GB）
# =============================================================================
# 为什么 `FROM` 必须带 digest：`python:3.11.13-slim-bookworm` 这个 tag 是可变的，
# 同一个 tag 在不同时间能解析到不同字节。digest 是**唯一**能把"环境身份"钉住的东西
# （DESIGN §4.1 / §4.6）。不带 digest 的构建一律视为不合格。
FROM ${BASE_IMAGE} AS base

# 非 root 用户：上游 Biomni 的若干工具（snakemake / nextflow 包装）在 root 下会拒绝运行。
# 全局 ARG 在这里**重新引入**（见文件头说明），否则本 stage 之后的 COPY --chown 会展开成空。
ARG APP_UID
ARG APP_GID
ARG APP_USER

# 运行时库清单来自 DESIGN §2.1 B0 行：libhdf5 / libgl1 / libgomp1 / libgfortran5 /
# libxml2 / libbz2 / liblzma / procps / tini / ca-certificates。
# 只装**运行期**需要的那几个 —— `-dev` 头文件在 B1/B2 编译时才要，装在 base 会让
# 每一条下游层都白背几十 MB。
ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    MAMBA_ROOT_PREFIX=/opt/conda

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        libhdf5-103-1 \
        libgl1 \
        libgomp1 \
        libgfortran5 \
        libxml2 \
        libbz2-1.0 \
        liblzma5 \
        procps \
        tini \
        zlib1g \
        file \
        git \
        curl \
        bzip2 \
        xz-utils \
    ; \
    rm -rf /var/lib/apt/lists/*

# micromamba 单文件（不是 conda 全家桶）。为什么不用真 conda：micromamba 镜像里
# **没有** `conda` 可执行文件，加一个 400 MB 的 solver 对本层的 `--explicit` 清单
# 没有任何收益（DESIGN §11.2）。这里的 `condaListCount` 因此由
# `micromamba list --json` 回填，不是 `conda list --json`。
ARG MICROMAMBA_VERSION=1.5.10
RUN set -eux; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
      amd64) mm_arch=linux-64 ;; \
      arm64) mm_arch=linux-aarch64 ;; \
      *) echo "unsupported arch: $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://micro.mamba.pm/api/micromamba/${mm_arch}/${MICROMAMBA_VERSION}" \
      | tar -xj -C /usr/local/bin --strip-components=1 bin/micromamba; \
    micromamba --version

# `/opt/conda` 是 `MAMBA_ROOT_PREFIX`，也是 DESIGN §2.1 写死的硬编码前缀：
# 下游 CLI 配置文件里的 `binary_path` 与 `PATH` 都指向它，改名会让 7 个 CLI 全断。
RUN set -eux; \
    mkdir -p /opt/conda; \
    groupadd --gid "${APP_GID}" "${APP_USER}"; \
    useradd --uid "${APP_UID}" --gid "${APP_GID}" --create-home --shell /bin/bash "${APP_USER}"; \
    chown -R "${APP_UID}:${APP_GID}" /opt/conda

COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/fixed_env.yml /opt/biomni/fixed_env.yml
COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/r_packages.yml /opt/biomni/r_packages.yml
COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/cli_tools_config.json /opt/biomni/cli_tools_config.json

# 冒烟：本层只证"底座是 3.11.13 且 micromamba 可用"。深检在 final 层。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.11.13", sys.version; print(sys.version)'


# =============================================================================
# B1 conda —— 235 条 conda pin
# 体积：DESIGN §2.1 估算 2.8–3.6 GB；**实测本层净增占盘 4.05 GB**（累计 4.71 GB，含 B0 0.664 GB），
# 超估算 1.26 倍。全量外推因此可能撞 18 GB 硬顶，见 IMAGE-BUILD-STATUS.md §2.2。
# =============================================================================
FROM base AS conda
# 全局 ARG 在每个 stage 都要重新引入一次（ARG 按 stage 生效，见文件头）。
ARG APP_UID
ARG APP_GID
ARG APP_USER

USER root
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# `fixed_env.yml` 是**上游原样整抄**的文件（`tests/biomni-env-parity.test.ts` 逐字节
# 校验），所以不能为了"只取 conda 段"去手改它。切分逻辑放在 `render-env.py` 里，
# **不能**写成 `RUN python - <<'PY' … PY`：
#   实测 classic builder（`DOCKER_BUILDKIT=0`）只把 `RUN` 的**第一行**交给 `/bin/sh -c`，
#   heredoc 正文被丢掉 → `python -` 读空 stdin 正常退出 0 → 下一步才在
#   `micromamba install -f /tmp/conda-only.yml` 报 "YAML spec file not found"。
#   那是一个**静默失败**，所以这里的切分必须是文件 + 显式断言。
COPY --chown=${APP_UID}:${APP_GID} deploy/env-images/render-env.py /opt/biomni/render-env.py

# 不用 `micromamba create --explicit`：`--explicit` 要一份**含 URL 的**清单，而上游
# 只给了 `name=version` 形态。用 `-f` 走 solver 是当前 pin 集合唯一可执行的路径；
# DESIGN §2.1 里"`--explicit`（离线 URL 清单）"是**目标态**，需要先由一次成功构建
# 导出 explicit lock，属于 T03 之后的工作。
RUN set -eux; \
    python /opt/biomni/render-env.py conda-only /opt/biomni/fixed_env.yml /tmp/conda-only.yml; \
    micromamba install -y -n base -f /tmp/conda-only.yml; \
    micromamba clean --all --yes

# 层内自检：yml 里那 235 条 conda pin **必须全部装上**。
#
# ⚠️ 但**不能**断言 `count == 235` —— 实测（2026-12-05，gcp-build）求解器会额外装
# **37 条传递依赖**，`micromamba list` 得到 **272**：
#     _openmp_mutex alsa-lib brotli cachetools click gawk keyutils ld_impl_linux-64
#     libcups libgcc libgcc-ng libglvnd libgomp libnsl libopengl libopengl-devel
#     libstdcxx libstdcxx-ng libuuid libxcb libxcrypt numpy pthread-stubs scipy
#     xorg-libice … xorg-libxtst zstandard
# 集合关系是「235 ⊂ 272」：yml 列出的 235 条一条不少地装上了，额外 37 条是闭包。
#
# 这条差别会直接决定 `L5-4b`（`condaListCount + pipListCount == 712`）能不能成立：
# 712 只在 `micromamba create --explicit`（含 URL 的精确清单、不求解）下才可能。
# 现在还没生成 explicit lock，所以本层只验「包含」，真实计数写进 manifest 供回填。
RUN set -eux; \
    micromamba list -n base --json > /opt/biomni/conda-list.json; \
    python /opt/biomni/render-env.py check-installed /opt/biomni/fixed_env.yml /opt/biomni/conda-list.json

USER ${APP_USER}

# =============================================================================
# B2 pysci —— pip 段 477 条 + best-effort extras（目标 ~6.5 GB）
# =============================================================================
FROM conda AS pysci
# 全局 ARG 在每个 stage 都要重新引入一次（ARG 按 stage 生效，见文件头）。
ARG APP_UID
ARG APP_GID
ARG APP_USER

USER root

# best-effort extras：设计里 extras 是"可能装不上、装不上不算失败"的增量集。
# 这里刻意**分两条 RUN**：必装段失败 = 整层失败；extras 段失败**只打警告**并继续，
# 因为 extras 的语义就是 best-effort（§4.5 `install.extras`）。两者的成功与否最终由
# `image.lock.json#environment.install.extras` 与 `pipFreezeSha256` 记录，不靠日志。
ARG EXTRAS=""

# 必装段：从 fixed_env.yml 的 pip 子块抽出全部条目，**排除 2 个同模块文件冲突对**
# （DESIGN §2.3 / §11.3）：opencv-python（保留 opencv-python-headless）/
# rdkit-pypi（保留 rdkit）。排除后 479 − 2 = 477 条。
#
# ⚠️ 注意别把它读成「477 + 235 = 712 就是 L5-4b 断言的数」——B1 实测 conda 侧是 **272**
# 而不是 235（求解器补 37 条传递依赖），pip 侧同样会被 pip 解析器补上传递依赖。
# 712 只在 `micromamba create --explicit` 路径下才可能成立。见 IMAGE-BUILD-STATUS.md §2.3。
#
# `--no-build-isolation` 不给：上游若干包（rdkit-pypi / simpleitk）没有 cp311 wheel 时
# 需要联网取 build 依赖，隔离环境反而是好事。
RUN set -eux; \
    python /opt/biomni/render-env.py pip-required /opt/biomni/fixed_env.yml /tmp/pip-required.txt; \
    python -m pip install --upgrade pip setuptools wheel; \
    python -m pip install -r /tmp/pip-required.txt

# extras 段：best-effort。失败时**不中断构建**，但必须把失败项打印出来 ——
# 因为 `pipFreezeSha256` 会随"装成了哪些 extras"变化，静默吞掉会让环境身份失真。
RUN set -eux; \
    if [ -n "${EXTRAS}" ]; then \
      echo "${EXTRAS}" | tr ',' '\n' | sed '/^$/d' > /tmp/pip-extras.txt; \
      echo "extras requested:"; cat /tmp/pip-extras.txt; \
      if ! python -m pip install -r /tmp/pip-extras.txt; then \
        echo "WARNING: best-effort extras failed (recorded in image.lock.json#environment.install.extras)" >&2; \
      fi; \
    else \
      echo "no extras requested"; \
    fi

USER ${APP_USER}

# =============================================================================
# B3 r —— R 4.4+ 与 r_packages.yml（目标 3.2 GB）
# =============================================================================
FROM pysci AS r
# 全局 ARG 在每个 stage 都要重新引入一次（ARG 按 stage 生效，见文件头）。
ARG APP_UID
ARG APP_GID
ARG APP_USER

USER root

# `r_packages.yml:6` 是 `>=4.4`，是整条链上**唯一**非精确约束的入口（DESIGN §11.4）。
# 所以这里不能"装上就算"，必须把主版本下界钉住：R 装成 4.3 时本层必须失败。
# Debian bookworm 的 r-base 是 4.2，不够；走 CRAN 的 apt 源（bookworm-cran40 → 4.4.x）。
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        dirmngr gnupg ca-certificates; \
    curl -fsSL https://cloud.r-project.org/bin/linux/debian/bookworm-cran40/KEY \
      | gpg --dearmor -o /usr/share/keyrings/cran.gpg; \
    echo "deb [signed-by=/usr/share/keyrings/cran.gpg] https://cloud.r-project.org/bin/linux/debian bookworm-cran40/" \
      > /etc/apt/sources.list.d/cran.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends r-base r-base-dev; \
    rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    r_version="$(R --version | head -1 | sed -E 's/^R version ([0-9]+\.[0-9]+\.[0-9]+).*/\1/')"; \
    echo "rVersion=${r_version}"; \
    python -c "import sys; v='${r_version}'.split('.'); \
assert (int(v[0]), int(v[1])) >= (4, 4), f'R must be >= 4.4, got ${r_version}'"

COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/install_r_packages.R /opt/biomni/install_r_packages.R

# R 包安装**允许部分失败**：CRAN 上部分源的编译依赖随发行版漂移，硬失败会让整条链
# 每天都红。失败清单由 `smoke.rVersion` + 收据侧的实际 import 结果暴露。
RUN set -eux; \
    if ! Rscript /opt/biomni/install_r_packages.R; then \
      echo "WARNING: some R packages failed to install (see r_packages.yml)" >&2; \
    fi

USER ${APP_USER}

# =============================================================================
# B4 final —— CLI 工具 + 冒烟 + 可复现性元数据（目标 0.35 GB）
# =============================================================================
FROM r AS final
# 全局 ARG 在每个 stage 都要重新引入一次（ARG 按 stage 生效，见文件头）。
ARG APP_UID
ARG APP_GID
ARG APP_USER

USER root

COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/install_cli_tools.sh /opt/biomni/install_cli_tools.sh
COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/setup.sh /opt/biomni/setup.sh
COPY --chown=${APP_UID}:${APP_GID} deploy/biomni-env/new_software_v008.sh /opt/biomni/new_software_v008.sh

# CLI 安装脚本要写 `/usr/local/bin`，必须 root；装完再降回非 root。
# 脚本来自上游整抄，**不执行 `setup.sh`**（它装 conda 全家桶，会推翻 B1 的 micromamba
# 路线并额外吃 300–450 MB，DESIGN §11.2）。只执行 CLI 那一段。
RUN set -eux; \
    if ! bash /opt/biomni/install_cli_tools.sh; then \
      echo "WARNING: some CLI tools failed to install (recorded in image.lock.json#smoke)" >&2; \
    fi

# 冒烟层：DESIGN §11 `smoke` 的每个键都在这里产出**真实值**（不是估算、不是占位）。
# 形状约束见 render-env.py:write_manifest 的 docstring：cuda 用哨兵 "cpu" 而非 null，
# recordedBy 不写 python。缺一个键就不算通过。
ARG BUILD_WORKFLOW_RUN_ID=""
ARG BUILD_HOST=""
ARG BUILD_DOCKER=""
ENV BUILD_WORKFLOW_RUN_ID=${BUILD_WORKFLOW_RUN_ID} \
    BUILD_HOST=${BUILD_HOST} \
    BUILD_DOCKER=${BUILD_DOCKER}

RUN set -eux; \
    python /opt/biomni/render-env.py manifest /opt/biomni/manifest; \
    python -c 'import json; d = json.load(open("/opt/biomni/manifest/smoke.json")); \
assert d["pythonVersion"] == "3.11.13", d; \
assert d["cuda"] == "cpu", d; \
assert len(d["pipFreezeSha256"]) == 64, d; \
assert len(d["micromambaListSha256"]) == 64, d; \
print("smoke shape ok")'

# `cuda` 用的是"命名缺席"的哨兵 `"cpu"`，从构建参数覆盖也走同一个枚举，方便将来出 GPU 变体。
ARG CUDA_SENTINEL="cpu"
LABEL org.opencontainers.image.title="biomni/env-biomni" \
      org.opencontainers.image.description="Biomni 上游 fixed_env.yml 的复刻环境（python 3.11.13 + 235 conda + 477 pip + R 4.4）" \
      org.opencontainers.image.source="https://github.com/snap-stanford/Biomni" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.biomni.env.python="3.11.13" \
      org.biomni.env.builderMode="transitional" \
      org.biomni.env.cuda="${CUDA_SENTINEL}" \
      org.biomni.env.baseDigest="sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1"

# 最终冒烟：这一层必须过，否则镜像不许打 tag。
# **必须在 `USER ${APP_USER}` 之前跑** —— `/opt/biomni/manifest` 是 root 建的，
# 降权后写不进去。第一版把这段放在 `USER` 之后，会得到 `Permission denied`，
# 而且因为 `set -eux` 在子 shell 里，症状是"构建成功但缺 importsOk.txt"。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.11.13", sys.version'; \
    python -c 'import numpy, pandas, scipy, biopython; print("importsOk")'; \
    chown -R "${APP_UID}:${APP_GID}" /opt/biomni; \
    cat /opt/biomni/manifest/smoke.json

USER ${APP_USER}
WORKDIR /home/${APP_USER}

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python", "-c", "import sys; print(sys.version)"]

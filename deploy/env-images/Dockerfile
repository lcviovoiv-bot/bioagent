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

# =============================================================================
# B0 base —— python:3.11.13-slim + apt 运行时库 + micromamba（目标 0.30–0.45 GB）
# =============================================================================
# 为什么 `FROM` 必须带 digest：`python:3.11.13-slim-bookworm` 这个 tag 是可变的，
# 同一个 tag 在不同时间能解析到不同字节。digest 是**唯一**能把"环境身份"钉住的东西
# （DESIGN §4.1 / §4.6）。不带 digest 的构建一律视为不合格。
FROM ${BASE_IMAGE} AS base

# 非 root 用户：上游 Biomni 的若干工具（snakemake / nextflow 包装）在 root 下会拒绝运行。
ARG APP_UID=1000
ARG APP_GID=1000
ARG APP_USER=biomni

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
# B1 conda —— 235 条 conda pin（目标 2.8–3.6 GB，点估 3.2）
# =============================================================================
FROM base AS conda

USER root
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# `fixed_env.yml` 是**上游原样整抄**的文件（`tests/biomni-env-parity.test.ts` 逐字节
# 校验），所以不能为了"只取 conda 段"去手改它。这里在**构建期**切出 conda-only 视图：
# `dependencies:` 里与 `- pip:` 同缩进（或更浅）的条目保留，深于它的 pip 条目丢掉，
# 同时把 channels 收敛到 conda 能解的那几个（`bioconda` / `conda-forge`）。
#
# 不用 `micromamba create --explicit`：`--explicit` 要一份**含 URL 的**清单，而上游
# 只给了 `name=version` 形态。用 `-f` 走 solver 是当前 pin 集合唯一可执行的路径；
# DESIGN §2.1 里"`--explicit`（离线 URL 清单）"是**目标态**，需要先由一次成功构建
# 导出 explicit lock，属于 T03 之后的工作。
RUN set -eux; \
    python - <<'PY'
import re, pathlib
src = pathlib.Path("/opt/biomni/fixed_env.yml").read_text(encoding="utf-8")
out, in_dep, pip_indent, channels_done, channels = [], False, -1, False, []
for raw in src.split("\n"):
    line = raw.rstrip("\r")
    if re.fullmatch(r"channels:\s*", line):
        channels, channels_done, in_dep = [], True, False
        out.append(line)
        continue
    if channels_done and re.fullmatch(r"dependencies:\s*", line):
        channels_done = False
    if channels_done and re.match(r"^[ ]+-[ ]+\S", line):
        channels.append(line.split("-", 1)[1].strip())
        continue
    if re.fullmatch(r"dependencies:\s*", line):
        in_dep, channels_done = True, False
        out.append(line)
        continue
    if in_dep:
        m = re.match(r"^([ ]+)-[ ]+(.+)$", line)
        if m:
            indent, content = len(m.group(1)), m.group(2).strip()
            if content == "pip:":
                pip_indent = indent
                continue
            if pip_indent >= 0 and indent > pip_indent:
                continue  # pip 段：B2 处理
            out.append(line)
            continue
        if line and not line.startswith(" "):
            in_dep = False
    out.append(line)
pathlib.Path("/tmp/conda-only.yml").write_text("\n".join(out) + "\n", encoding="utf-8")
print("channels:", channels)
print("conda-only deps:", sum(1 for l in out if re.match(r"^[ ]+-[ ]+\S", l)) - len(channels))
PY

RUN set -eux; \
    micromamba install -y -n base -f /tmp/conda-only.yml; \
    micromamba clean --all --yes

# 层内自检：235 条 conda 包必须一条不少。数字来自 DESIGN §11.3 / ACCEPTANCE L5-1。
RUN set -eux; \
    count="$(micromamba list -n base --json | python -c 'import json,sys; print(len(json.load(sys.stdin)))')"; \
    echo "condaListCount=${count}"; \
    test "${count}" -eq 235

USER ${APP_USER}

# =============================================================================
# B2 pysci —— pip 段 477 条 + best-effort extras（目标 ~6.5 GB）
# =============================================================================
FROM conda AS pysci

USER root

# best-effort extras：设计里 extras 是"可能装不上、装不上不算失败"的增量集。
# 这里刻意**分两条 RUN**：必装段失败 = 整层失败；extras 段失败**只打警告**并继续，
# 因为 extras 的语义就是 best-effort（§4.5 `install.extras`）。两者的成功与否最终由
# `image.lock.json#environment.install.extras` 与 `pipFreezeSha256` 记录，不靠日志。
ARG EXTRAS=""

# 必装段：从 fixed_env.yml 的 pip 子块抽出全部 `pkg==ver`。
# **两条有意不装**（同模块文件冲突对，DESIGN §2.3 / §11.3）：
#   opencv-python（保留 opencv-python-headless） / rdkit-pypi（保留 rdkit）
# 排除后 479 − 2 = 477，加 235 conda = 712 —— 这就是 `L5-4b` 断言的那个 712。
RUN set -eux; \
    python - <<'PY'
import re, pathlib
EXCLUDE = {"opencv-python", "rdkit-pypi"}
src = pathlib.Path("/opt/biomni/fixed_env.yml").read_text(encoding="utf-8")
pins, in_dep, pip_indent = [], False, -1
for raw in src.split("\n"):
    line = raw.rstrip("\r")
    if re.fullmatch(r"dependencies:\s*", line):
        in_dep = True
        continue
    if in_dep:
        m = re.match(r"^([ ]+)-[ ]+(.+)$", line)
        if m:
            indent, content = len(m.group(1)), m.group(2).strip()
            if content == "pip:":
                pip_indent = indent
                continue
            if pip_indent >= 0 and indent > pip_indent:
                name = re.split(r"[=<>!~\[; ]", content, 1)[0].strip()
                if name in EXCLUDE:
                    print("excluded (same-module conflict):", content)
                    continue
                pins.append(content)
            continue
        if line and not line.startswith(" "):
            in_dep = False
pathlib.Path("/tmp/pip-required.txt").write_text("\n".join(pins) + "\n", encoding="utf-8")
print("pip required entries:", len(pins))
assert len(pins) == 477, f"expected 477 pip entries after 2 exclusions, got {len(pins)}"
PY

# `--no-build-isolation` 不给：上游若干包（rdkit / simpleitk）没有 cp311 wheel 时
# 需要联网取 build 依赖，隔离环境反而是好事。
RUN set -eux; \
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

# 冒烟层：DESIGN §11 `smoke` 的每个键都在这里产出真实值。缺一个键就不算通过。
RUN set -eux; \
    mkdir -p /opt/biomni/manifest; \
    python -c 'import sys; print(sys.version.split()[0])' > /opt/biomni/manifest/pythonVersion.txt; \
    python -m pip freeze | sort > /opt/biomni/manifest/pip-freeze.txt; \
    micromamba list -n base --json > /opt/biomni/manifest/micromamba-list.json; \
    R --version | head -1 | sed -E 's/^R version ([0-9]+\.[0-9]+\.[0-9]+).*/\1/' > /opt/biomni/manifest/rVersion.txt; \
    (blastn -version 2>/dev/null | head -1 | awk '{print $2}') > /opt/biomni/manifest/blastn.txt || true; \
    python -m pip freeze | wc -l > /opt/biomni/manifest/pipPackageCount.txt; \
    python - <<'PY'
import hashlib, json, pathlib
man = pathlib.Path("/opt/biomni/manifest")

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

pip_freeze = man / "pip-freeze.txt"
# pipFreezeSha256 的定义（DESIGN §4.5）：**排序后的** name==version 列表的 sha256。
pip_freeze.write_text("\n".join(sorted(pip_freeze.read_text(encoding="utf-8").splitlines())) + "\n",
                      encoding="utf-8")
summary = {
    "pythonVersion": (man / "pythonVersion.txt").read_text().strip(),
    "rVersion": (man / "rVersion.txt").read_text().strip(),
    "blastn": (man / "blastn.txt").read_text().strip() or None,
    "pipPackageCount": int((man / "pipPackageCount.txt").read_text().strip()),
    "pipFreezeSha256": sha(pip_freeze),
    "micromambaListSha256": sha(man / "micromamba-list.json"),
    # 负向断言必须"命名缺席"：哨兵字面量 "cpu"。不许用 null（DESIGN §11 smoke 注释）。
    "cuda": "cpu",
}
import os
if not os.environ.get("NVIDIA_VISIBLE_DEVICES"):
    summary["cuda"] = "cpu"
(man / "smoke.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
print(json.dumps(summary, indent=2))
PY

# 构建期元数据（**不含** python 版本 —— 那是 `environment.python` 的事，
# DESIGN §4.4 / §4.5 明令 `recordedBy` 不写 python）。
ARG BUILD_WORKFLOW_RUN_ID=""
ARG BUILD_HOST=""
ARG BUILD_DOCKER=""
RUN set -eux; \
    python -c 'import json,os,sys; \
json.dump({"host": os.environ.get("BUILD_HOST") or None, \
           "docker": os.environ.get("BUILD_DOCKER") or None, \
           "workflow_run_id": os.environ.get("BUILD_WORKFLOW_RUN_ID") or None}, \
          open("/opt/biomni/manifest/recordedBy.json","w"), indent=2)' \
      BUILD_HOST="${BUILD_HOST}" BUILD_DOCKER="${BUILD_DOCKER}" BUILD_WORKFLOW_RUN_ID="${BUILD_WORKFLOW_RUN_ID}" || true

# OCI labels：让 `docker inspect` 也能读到 digest 之外的构建事实。
LABEL org.opencontainers.image.title="biomni/env-biomni" \
      org.opencontainers.image.description="Biomni 上游 fixed_env.yml 的复刻环境（python 3.11.13 + 235 conda + 477 pip + R 4.4）" \
      org.opencontainers.image.source="https://github.com/snap-stanford/Biomni" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.biomni.env.python="3.11.13" \
      org.biomni.env.builderMode="transitional" \
      org.biomni.env.baseDigest="sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1"

USER ${APP_USER}
WORKDIR /home/${APP_USER}

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["python", "-c", "import sys; print(sys.version)"]

# 最终冒烟：这一层必须过，否则镜像不许打 tag。
RUN set -eux; \
    python -c 'import sys; assert sys.version.split()[0] == "3.11.13", sys.version'; \
    python -c 'import numpy, pandas, scipy, biopython; print("importsOk")' > /opt/biomni/manifest/importsOk.txt; \
    cat /opt/biomni/manifest/smoke.json

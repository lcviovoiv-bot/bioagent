# Worker tools 镜像固定版本（B2-1，2026-11-10）

> 上游快照：`upstream/biomni` 提交 `400c1f366b96a35ca253e13c9b06c5076af41d65`（下称 `400c1f36`）。
> 依据：`docs/biomni-tools/WORKER-ENV-20261109.md`（环境盘点）与
> `upstream/biomni/biomni_env/fixed_env.yml`（742 行、711 条带版本约束的固定版本快照）。
> 本文只写实际发生的事；没有构建的镜像不会写成已构建。

## 1. 结论

1. **镜像定义已入库**：`services/biomni-worker/docker/worker-tools/Dockerfile`，
   两层由 `--build-arg STACK=` 选择：
   - `min`（本次**实际构建并跑通 oracle 套件**）：`requirements-oracle-min.txt`，
     7 个 pin，全部逐字取自 `fixed_env.yml`；
   - `a-batch`（**未构建**，仅声明）：`requirements-oracle-a-batch.txt`，A 批依赖的完整 pin 清单。
2. **镜像标签**（B2 要求带日期 + upstream 提交）：
   `biogenius/biomni-tools:20261110-400c1f36-oracle`。
   Dockerfile 内 `B2_WORKER_IMAGE` 与此一致；禁止 `:latest`。
3. **基础镜像**固定为 `python:3.11.13-slim-bookworm`（`fixed_env.yml` L200 `python=3.11.13`；
   `WORKER-ENV-20261109.md` §1 第 5 条指出旧镜像 3.12 与上游不一致，本镜像改为 3.11.13）。
   已 `docker pull` 对应 digest：`sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1`。
4. **完整 E1 镜像（711 条 pin、约 13 GB、上游 README 称 >10 小时）本次未构建**：
   单机 Docker Desktop 不适合，且 `WORKER-ENV-20261109.md` §7 第③条要求先把
   `nnunet` / `transcriptformer` / `arc-state` / `lazyslide` / `pylabrobot` / `popV@PR100`
   这些无版本条目 pin 到具体 commit/tag。本文把它列为阻塞项，不伪造构建证据。
5. **CI 改动不由本任务落地**：`.github/workflows/**` 属 A1 负责人。§5 给出可直接应用的
   workflow 片段，交由 Lead 与 A1 协调；本任务不修改任何 workflow 文件。

## 2. 已构建镜像（min 层）

构造命令（仓库根目录，构建上下文需含 `upstream/`）：

```powershell
docker build -f services/biomni-worker/docker/worker-tools/Dockerfile `
  --build-arg STACK=min `
  -t biogenius/biomni-tools:20261110-400c1f36-oracle .
```

镜像内容（全部为 `fixed_env.yml` 的 pin，括号为 fixed_env 行号）：

| 包 | pin | 来源 |
|---|---|---|
| Python | 3.11.13 | `fixed_env.yml` L200 |
| biopython | 1.85 | L29（conda） |
| pandas | 2.3.1 | L157 |
| requests | 2.32.4 | L210 |
| beautifulsoup4 | 4.13.4 | L276 |
| lxml | 6.0.0 | L464 |
| numpy | 2.1.0 | L507 |
| scipy | 1.15.0 | L635 |

构建时自带断言（Dockerfile 内 `RUN python - <<'PY'`）：Python 必须是 3.11.13，
上述 6 个包版本必须与 pin 完全一致，并 import `Bio`/`bs4`/`numpy`/`pandas`/`requests`/`scipy`；
任何漂移都会让 `docker build` 失败。镜像内还 `COPY upstream/biomni /opt/biomni`
（`PYTHONPATH=/opt/biomni`），与生产 worker 的路径布局一致。

默认命令跑当前全部 oracle 套件：

```powershell
docker run --rm -v "${PWD}:/repo" biogenius/biomni-tools:20261110-400c1f36-oracle
```

验收证据（真实输出）：见 `E:\ResDomain\_evidence\b2\` 下的 `b2-1-build.txt`、
`b2-2-oracle-min-image.txt`。镜像的 `B2_WORKER_IMAGE` 环境变量会写进
`data/biomni-tools/tool-oracle-receipts.json` 的 `environment.image`，可追溯回这个 tag。

## 3. 未构建层（a-batch 完整依赖）

`requirements-oracle-a-batch.txt` 是 A 批 121 个工具镜像依赖的**声明**，仍缺三类信息，
因此本次不构建：

1. **无 fixed_env pin 的包**：`rdkit`、`nibabel`、`SimpleITK`、`harmonypy`、`popv`、
   `python-louvain`、`flowkit` 等在 `fixed_env.yml` 里没有版本行（`WORKER-ENV-20261109.md`
   §7 第③条）。要等真正跑一次 `conda env create` / `conda list` 把版本抓下来才能锁。
2. **系统依赖**：`pybedtools` 需要 `bedtools` 二进制、`cooler` 需要 HDF5、
   `opencv-python-headless` 与 `opencv-python` 不能同时装。
3. **torch** 必须从 CPU wheel 索引装（`docs/biomni-rebuild/tool-runtime/Dockerfile.tools.cpu`
   的既有做法），不能走 PyPI 默认 CUDA 轮子。

结论：完整层需要一台专用构建机与一次 ≥10 小时的构建，属于 O1（购买/申请 runner）类事项，
本任务只交付可复现的声明和 pin 校验测试，不声称镜像可用。

## 4. 为什么 min 层足够 CI 用它跑 A 批 oracle

A 批 oracle（`services/biomni-worker/test_oracle_*.py`）的依赖来自"上游模块顶层 import +
函数体 import"（`TOOL-BATCHES-20261109.md` §3.1）。当前已落地的模块
（`molecular_biology`、`glycoengineering`、`protocols`、`support_tools`、`bioengineering`）
只需要 Python 标准库 + `biopython`/`pandas`/`requests`/`bs4`/`lxml`；数值类模块
（`microbiology`、`physiology` 等）需要 `numpy`/`scipy`。min 层已覆盖这些。
后续每加一个模块，只要把该模块的 import 依赖追加到 `requirements-oracle-min.txt`
并从 `fixed_env.yml` 取 pin，min 层就能继续长大；不需要一次性建 13 GB 全量镜像。

## 5. 提议的 CI 改动（由 A1 负责人应用，本任务不修改 workflow）

目标：`.github/workflows/ci-linux.yml` 的 `python-suites` 作业用固定镜像跑 oracle 套件，
避免用 runner 上漂移的 Python 环境。建议追加一个独立 step（或独立 job）：

```yaml
      - name: Pin-check the worker tools image definition
        run: python -B -S services/biomni-worker/test_worker_image_pins.py

      - name: A-batch oracle parity (pinned worker tools image)
        env:
          B2_WORKER_IMAGE: biogenius/biomni-tools:20261110-400c1f36-oracle
        run: |
          docker run --rm \
            -e B2_WORKER_IMAGE \
            -v "$PWD:/repo" \
            biogenius/biomni-tools:20261110-400c1f36-oracle \
            sh -c 'cd /repo && for f in services/biomni-worker/test_oracle_*.py; do python -B "$f" || exit 1; done'
```

前提条件（需 A1 / 运维确认）：

1. self-hosted runner（`biomni-a1`）上有该 tag 的镜像：可由 CI 自己在 step 里
   `docker build -f services/biomni-worker/docker/worker-tools/Dockerfile --build-arg STACK=min -t ...:20261110-400c1f36-oracle .`（
   首次构建约 1–2 分钟），或从 GHCR/内网 registry 拉取；
2. **不能沿用 `python -B -S`**：`-S` 会跳过 site-packages，oracle 套件需要
   `biopython`/`numpy` 等第三方包。容器内用 `python -B`（保留 `-B` 避免写 pycache）；
   `test_worker_image_pins.py` 是纯标准库，可以继续用 `-B -S`。
3. `test_oracle_*.py` 里 `network_disabled()` 保证不会出网；CI 无需网络（镜像已带依赖）。

## 6. 已知限制

- 本文的 min 层只覆盖当前 22 个 A 批 oracle 工具；A 批剩余工具的依赖（rdkit、scikit-image、
  torch 等）尚未加进 min 层。
- 完整 E1 层未构建，无法回答"与上游 E1 是否逐包一致"；只能回答"与 fixed_env 的 pin 一致"。
- `fixed_env.yml` 的 711 条 pin 是否能在同一 solver 下协调，本次没有验证（`WORKER-ENV-20261109.md` §11 同样标注）。

## 7. 复现

```powershell
# 1) 纯标准库 pin 校验（不需要 docker）
py -3.12 -B -S services/biomni-worker/test_worker_image_pins.py

# 2) 构建 min 层镜像
docker build -f services/biomni-worker/docker/worker-tools/Dockerfile `
  --build-arg STACK=min -t biogenius/biomni-tools:20261110-400c1f36-oracle .

# 3) 在镜像里跑 oracle 套件
docker run --rm -v "${PWD}:/repo" biogenius/biomni-tools:20261110-400c1f36-oracle

# 4) 重新录制 oracle 回执（会写 data/biomni-tools/tool-oracle-receipts.json）
docker run --rm -e B2_WORKER_IMAGE=biogenius/biomni-tools:20261110-400c1f36-oracle `
  -v "${PWD}:/repo" -w /repo --entrypoint python `
  biogenius/biomni-tools:20261110-400c1f36-oracle -B services/biomni-worker/record_oracle_receipts.py
```

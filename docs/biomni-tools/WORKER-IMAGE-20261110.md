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
   `biomni/biomni-tools:20261110-400c1f36-oracle`。
   Dockerfile 内 `B2_WORKER_IMAGE` 与此一致；禁止 `:latest`。
3. **基础镜像**固定为 `python:3.11.13-slim-bookworm`（`fixed_env.yml` L200 `python=3.11.13`；
   `WORKER-ENV-20261109.md` §1 第 5 条指出旧镜像 3.12 与上游不一致，本镜像改为 3.11.13）。
   已 `docker pull` 对应 digest：`sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1`。
4. **完整 E1 镜像（711 条 pin、约 13 GB、上游 README 称 >10 小时）本次未构建**：
   单机 Docker Desktop 不适合，且 `WORKER-ENV-20261109.md` §7 第③条要求先把
   `nnunet` / `transcriptformer` / `arc-state` / `lazyslide` / `pylabrobot` / `popV@PR100`
   这些无版本条目 pin 到具体 commit/tag。本文把它列为阻塞项，不伪造构建证据。
5. **CI 改动已由 B2 定性任务落地**（2026-11-10）：`.github/workflows/ci-linux.yml` 的
   `python-suites` 现在安装 `requirements-oracle-min.txt` 的 pin 并逐个执行
   `test_oracle_*.py`；最终片段见 §5，失败定性见 §11。此前"workflow 由 A1 单独落地"
   的约定不再适用。

## 2. 已构建镜像（min 层）

构造命令（仓库根目录，构建上下文需含 `upstream/`）：

```powershell
docker build -f services/biomni-worker/docker/worker-tools/Dockerfile `
  --build-arg STACK=min `
  -t biomni/biomni-tools:20261110-400c1f36-oracle .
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

**刻意不装**：matplotlib、statsmodels、scikit-learn、scikit-image、opencv、rdkit、torch。
`offline_tools.py` 里有若干条目是这些包的 **exact fail-closed** 桩（文档字符串写明
"statsmodels is absent from the A1 runtime"、"matplotlib is absent …"）。如果 oracle
镜像装了它们，上游函数会成功而 mirror 继续抛错，oracle 就变成"真实结果 vs 错误文本"，
无法比较。因此 oracle 镜像对齐 **A1 运行时**，不是完整 E1。等这些 mirror 升级为真实实现后，
再把对应包加进本文件并重录回执。

构建时自带断言（Dockerfile 内 `RUN python - <<'PY'`）：Python 必须是 3.11.13，
上述 6 个包版本必须与 pin 完全一致，并 import `Bio`/`bs4`/`numpy`/`pandas`/`requests`/`scipy`；
任何漂移都会让 `docker build` 失败。镜像内还 `COPY upstream/biomni /opt/biomni`
（`PYTHONPATH=/opt/biomni`），与生产 worker 的路径布局一致。

默认命令跑当前全部 oracle 套件：

```powershell
docker run --rm -v "${PWD}:/repo" biomni/biomni-tools:20261110-400c1f36-oracle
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

## 5. CI 改动（已落地于 `.github/workflows/ci-linux.yml`）

`python-suites` 作业在最后追加了以下两步（先跑完原有 stdlib 套件，避免新装的包影响它们）：

```yaml
      - name: Worker tools image pins (stdlib only)
        run: python -B -S services/biomni-worker/test_worker_image_pins.py

      - name: A-batch oracle parity (pinned worker-tools dependencies)
        run: |
          set -euo pipefail
          # Mirror the worker image's PYTHONPATH=/opt/biomni so upstream modules
          # that import ``biomni.*`` resolve against the vendored snapshot.
          export PYTHONPATH="$PWD/upstream/biomni${PYTHONPATH:+:$PYTHONPATH}"
          python -m pip install --disable-pip-version-check --no-input \
            -r services/biomni-worker/docker/worker-tools/requirements-oracle-min.txt
          for suite in services/biomni-worker/test_oracle_*.py; do
            echo "== ${suite}"
            python -B "${suite}"
          done
```

为什么不是 `docker run`：runner 上不保证已有该 tag 的镜像，而 `docker build` 需要构建
上下文和额外时间。直接安装 `requirements-oracle-min.txt` 的 7 个 pin，会在 runner 的
Python 3.12 上复现同一套依赖版本（Linux wheel 全部可用）。镜像仍是固定版本交付物，
CI 与镜像共用同一份 pin 文件，因此不会漂移；`test_worker_image_pins.py` 逐条校验这些
pin 与 `fixed_env.yml` 一致。

前提与注意事项：

1. **不能沿用 `python -B -S`**：`-S` 会跳过 site-packages，oracle 套件需要
   `biopython`/`numpy`/`pandas`/`scipy`。`-B` 保留（避免写 pycache）。
2. `test_worker_image_pins.py` 是纯标准库，可以继续用 `-B -S`。
3. `test_oracle_*.py` 里的 `network_disabled()` 保证用例不出网；安装依赖本身需要 PyPI。
4. 依赖必须是 pin：2026-11-10 实测，手工装 numpy 2.5.4 / pandas 2.3.3 会让 pandas 在
   `frozen_datetime` 上下文中导入时栈溢出（§11）。

## 6. 已知限制

- 本文的 min 层只覆盖当前已落地的 A 批 oracle 工具（分子生物学/糖工程/protocols/support/CRISPR
  + 生化/微生物/合成生物学；数值层需要 numpy/scipy/pandas/matplotlib/statsmodels/sklearn）；
  A 批剩余工具的依赖（rdkit、libsbml、msprime、cooler、pybedtools、pyliftover 等）尚未加进 min 层。
- 完整 E1 层未构建，无法回答"与上游 E1 是否逐包一致"；只能回答"与 fixed_env 的 pin 一致"。
- `fixed_env.yml` 的 711 条 pin 是否能在同一 solver 下协调，本次没有验证（`WORKER-ENV-20261109.md` §11 同样标注）。

## 8. A 批 mirror 已知差异（oracle 不能标 validated 的原因）

oracle 断言"同输入下上游函数与 `offline_tools.py` 输出一致"。以下 8 个已镜像 A 批工具在
当前镜像里存在**真实差异**，因此不进 oracle 套件（或只做结构一致性），也不计入 validated：

| 工具 | 差异 | 处理 |
|---|---|---|
| `biochemistry.analyze_itc_binding_thermodynamics` | mirror 输出文档结构与拟合结果都不同（非 numpy curve_fit 路径） | 待修 mirror；不计入 |
| `biochemistry.analyze_protein_conservation` | 上游在无 `muscle` 时走 Biopython 回退并打印回退日志，mirror 直接输出"完成"文本 | 待修 mirror；不计入 |
| `microbiology.enumerate_bacterial_cfu_by_serial_dilution` | 上游 `np.random.seed(42)` + Poisson，标准库 mirror 无法复现随机流 | 仅 structural parity（数字掩码）；runnable，不 validated |
| `microbiology.count_bacterial_colonies` | 上游需 cv2（真实计数），mirror 是 fail-closed 文本 | 加 cv2 前不比较；不计入 |
| `microbiology.optimize_anaerobic_digestion_process` | matplotlib 3D + `differential_evolution`，重且随机；mirror 是 matplotlib 缺失的 fail-closed 桩 | 待 mirror 评审；不计入 |
| `pharmacology.analyze_xenograft_tumor_growth_inhibition` | 上游要 matplotlib/statsmodels，mirror 是统计包缺失的 fail-closed 桩 | 待 mirror 实现；不计入 |
| `immunology.estimate_cell_cycle_phase_durations` | 优化器路径不同：参数估计与对比文本措辞都不同 | 待修 mirror；不计入 |
| `immunology.track_immune_cells_under_flow` | 需要 trackpy；mirror 是 fail-closed 桩 | 待 mirror 实现；不计入 |
| `systems_biology.compare_protein_structures` | RMSD 数值不同（0.2357 vs 0.7638 Å），Kabsch 实现与 Bio.PDB 不一致 | 待修 mirror；不计入 |
| `pharmacology.analyze_radiolabeled_antibody_biodistribution` | 生物指数拟合参数与 mirror 不同 | 待修 mirror；不计入 |
| `physiology.analyze_hemodynamic_data` / `analyze_endolysosomal_calcium_dynamics` | SBP/DBP 与众数/基线统计口径不同（mirror 与上游实现不同） | 待修 mirror；不计入 |

这些条目在 `TOOL-BATCHES-20261109.md` 仍属 A 批（可离线），但"可离线"不等于"已对齐"；
matrices 里保持 `runnable=false / validated=false`，直到 mirror 修好并重录回执。

## 9. 复现

```powershell
# 1) 纯标准库 pin 校验（不需要 docker）
py -3.12 -B -S services/biomni-worker/test_worker_image_pins.py

# 2) 构建 min 层镜像
docker build -f services/biomni-worker/docker/worker-tools/Dockerfile `
  --build-arg STACK=min -t biomni/biomni-tools:20261110-400c1f36-oracle .

# 3) 在镜像里跑 oracle 套件
docker run --rm -v "${PWD}:/repo" biomni/biomni-tools:20261110-400c1f36-oracle

# 4) 重新录制 oracle 回执（会写 data/biomni-tools/tool-oracle-receipts.json）
docker run --rm -e B2_WORKER_IMAGE=biomni/biomni-tools:20261110-400c1f36-oracle `
  -v "${PWD}:/repo" -w /repo --entrypoint python `
  biomni/biomni-tools:20261110-400c1f36-oracle -B services/biomni-worker/record_oracle_receipts.py
```

## 10. B2-5：C 批 44 个 fail-closed 契约（已落地）

`services/biomni-worker/test_biomni_c_batch_fail_closed.py`（纯标准库，`python -B -S` 可跑）：

- 断言 C 批恰好 **44** 个工具，且每个都有 fail-closed 入口或被文档标记为 registry-only
  （`a1_proposal.propose_official_biomni_research`、`data_lake.describe_biomni_data_lake_file`）；
- 断言每个 C 批可调用入口都登记在 `FAIL_CLOSED_TOOLS` 且 `matrix_coverage="fail-closed"`
  （永远不会被矩阵算成 runnable）；
- 本次补齐了此前缺失的 **10 个** C 批入口（`offline_tools.py` 末尾 `C_BATCH_FAIL_CLOSED_MIRRORS`）：
  - 7 个抛与上游完全相同的异常：GATK/Samtools/MACS2/AutoSite 缺二进制、
    `tdc`/`matplotlib`/`esm` 缺包；
  - 3 个返回与上游相同的"工具不可用"确定性日志文本：CNVkit 未安装、DDInter 数据湖缺失、
    DiffDock 的 PDB 不存在；
- 断言文档里写的依赖在运行时确实缺失（`importlib.util.find_spec` / `shutil.which`）；
- 断言没有任何 C 批入口返回编造的科学结果（除上述 3 条固定错误文本外只能抛错）。

A 批里"依赖缺失、只能 fail-closed"的 12 个工具由
`services/biomni-worker/test_oracle_dependency_fail_closed.py` 覆盖：两侧抛同样的
`ModuleNotFoundError`（cv2/skimage/matplotlib/nibabel）。回执里这类工具
`executed=false`、`executionEvidence="fail_closed_error"` → **runnable 但绝不 validated**。

> 2026-11-25 起 rdkit 不在这一组：A1 运行时（`biomni_e1`，由 `fixed_env.yml` 构建）本身就有
> `rdkit==2025.3.5`，所以该工具在 A1 侧是真执行。见 §12。

## 11. B2：5 个 oracle 套件失败定性（2026-11-10）

结论：`test_oracle_immunology.py`、`microbiology`、`pathology`、`pharmacology`、
`physiology` 这 5 个"仍红"的套件**都不是上游输出不一致**，也没有修改 `upstream/`。
失败分两类，且都能用固定依赖消除：

| 套件 | 失败用例 | 定性 | 直接错误 |
|---|---|---|---|
| `immunology` | 1/1 | 依赖版本漂移 | 未 pin 的 numpy 2.5.4 / pandas 2.3.3 下，upstream 在 `frozen_datetime` 内 `import pandas` 触发栈溢出（Windows `0xC00000FD`） |
| `pathology` | 1/1 | 依赖版本漂移 | 同上（upstream 函数体内 `import pandas`） |
| `microbiology` | 3/6 | 缺依赖 | `biofilm-biomass`、`glv-dynamics`、`population-dynamics` 的 upstream 函数体 `import scipy` → `ModuleNotFoundError: No module named 'scipy'` |
| `pharmacology` | 1/4 | 缺依赖 | `alpha-dosimetry` 同上 |
| `physiology` | 3/4 | 缺依赖 | `abr-p1-metrics`、`thyroid-pharmacokinetics`、`cosinor` 同上 |

旁证：`data/biomni-tools/tool-oracle-receipts.json` 是在固定镜像（Linux、Python 3.11.13）
里记录的，67 个 case / 0 failed，覆盖 immunology（2）、microbiology（8）、pathology（5）、
pharmacology（5）、physiology（6）。这些用例在 pin 环境下本来就是绿的；"仍红"来自本机
手工安装的未固定依赖。

复现与验证：

**Windows 本机（Python 3.12.10）**

1. **缺 scipy 单独可复现**：先导入 pandas（绕开下面的版本问题），microbiology /
   pharmacology / physiology 的 7 个用例就在 upstream 函数体 `import scipy` 处报
   `ModuleNotFoundError: No module named 'scipy'`；immunology / pathology 通过。
2. **版本漂移单独可复现**：手工装 numpy 2.5.4 / pandas 2.3.3（不是
   `requirements-oracle-min.txt` 的 pin）时，5 个套件都在 `frozen_datetime` 内
   upstream `import pandas` 时栈溢出（Windows `0xC00000FD`）；换回 pin 后消失。
3. **按 pin 全绿**：安装 numpy 2.1.0 / pandas 2.3.1 / scipy 1.15.0 /
   biopython 1.85 等 7 个 pin 后，13 个 `test_oracle_*.py` 全部通过（共 93 tests），
   包括上述 5 个套件。
4. **没有新增 `divergent` 条目**：§8 的已知 mirror 差异仍然不在这 5 个套件的 case
   列表里，状态不变。

**GCP Linux（`biomni-a1`，Docker `python:3.12-slim-bookworm`，2026-11-10）**

5. 用与 `ci-linux` 相同的 Python 3.12 和同一组 pin 执行全部套件：
   `test_worker_image_pins.py` 7 tests 通过，13 个 oracle 套件 93 tests 全部通过。
6. 首次运行发现 `protocols` 的 4 个用例报 `ModuleNotFoundError: No module named
   'biomni'`：worker 镜像里有 `PYTHONPATH=/opt/biomni`，而 CI 片段漏了这个环境。
   补上 `PYTHONPATH=$PWD/upstream/biomni` 后通过；该修复已写进 §5 的最终片段。

因此这 5 个套件按"可绿"处理，`ci-linux` 的 `python-suites` 现在安装这份 pin 并执行
全部 13 个套件（§5）。以后若要改这些 pin，必须同时更新
`requirements-oracle-min.txt` 与本文件；`test_worker_image_pins.py` 会拦住与
`fixed_env.yml` 不一致的改动。

> `PARAM-PARITY-20261110.md` §6 记录同一结论（0 条新增参数/输出差异）。

## 12. chem 层：rdkit 进 oracle 镜像（2026-11-25）

### 12.1 为什么这次允许装 rdkit

§1 与 `requirements-oracle-min.txt` 旧注释的论据是「A1 运行时没有 rdkit，装了会造成
真结果比错误文本」。这个论据对**当前部署的 A1 运行时**不成立：

- A1 沙箱（bwrap 路径）把 `BIOMNI_SANDBOX_RUNTIME_ROOT` 只读挂到 `/runtime`，
  部署值是 conda env `biomni_e1`（`docs/biomni-parity/OFFLINE-TOOLS-LINUX-ACCEPTANCE-20261105.md` §1 的实测配置）；
- 该 env 由上游 `upstream/biomni/biomni_env/fixed_env.yml` 构建，文件
  **L608 明确钉了 `rdkit==2025.3.5`**（L609 另有历史遗留 `rdkit-pypi==2022.9.5`）；
- 上游 `biomni/tool/pharmacology.py:1541` 在函数体内 `from rdkit import Chem`，因此
  在 A1 运行时上 `calculate_physicochemical_properties` 返回真实结果。

也就是说：**是 oracle 镜像缺 rdkit 造成了错配，方向与旧注释相反**。修法是两边装同一个
pin，而不是两边都不装。

### 12.2 两条安装路径（这是本条的判断依据）

| 路径 | 依赖从哪来 | rdkit 现状 | 结论 |
|---|---|---|---|
| A1 沙箱（生产，bwrap） | `/runtime` ← `BIOMNI_SANDBOX_RUNTIME_ROOT`（`biomni_e1`，由 `fixed_env.yml` 构建） | `rdkit==2025.3.5`（L608）**在** | 与 chem 层同 pin，行为一致 |
| oracle/worker-tools 镜像 | `requirements-oracle-${STACK}.txt` | `min` **无**，`chem` 新增 `rdkit==2025.3.5` | `STACK=chem` 与 A1 沙箱一致 |
| P4' 租户容器（实验） | `BIOMNI_A1_TENANT_IMAGE` 指定的镜像；仓库内 `docker/{production,authorized,repl}/Dockerfile` 是 digest 钉死的裸 python，不装任何第三方包 | **无 rdkit** | 该路径仍 fail-closed，见 §12.6 |

`a1_container_runtime.py` 只负责渲染 `docker run` 向量（`--network none`、只读根、
单一只读数据湖挂载），镜像内容由运维侧镜像决定；`a1_docker_executor.py` 是实验性生命周期
驱动器，不涉及依赖安装。所以「A1 运行时到底从哪装」的答案是：**沙箱路径来自
`BIOMNI_SANDBOX_RUNTIME_ROOT` 指向的 conda env；oracle 镜像来自 `STACK` 选的 requirements 文件。**

### 12.3 同 pin 怎么保证

- 新文件 `services/biomni-worker/docker/worker-tools/requirements-oracle-chem.txt`
  = `requirements-oracle-min.txt` 的 7 个 pin + `rdkit==2025.3.5`（逐字取自
  `fixed_env.yml` L608）。**不新增任何其它包**。
- `test_worker_image_pins.py::test_chem_layer_is_min_plus_the_pinned_rdkit`
  断言：chem 相对 min 只多 `rdkit`、其余 pin 完全不变、且 `rdkit` 版本等于
  `fixed_env.yml` 的 pin。
- Dockerfile 构建断言（`RUN python - <<'PY'`）在 `BIOMNI_WORKER_STACK=chem` 时额外
  校验 `importlib.metadata.version("rdkit") == "2025.3.5"` 且
  `Chem.MolFromSmiles("CCO")` 可用；任何漂移直接让 `docker build` 失败。
- 镜像 tag 用 `IMAGE_LAYER` 拼接（默认 `oracle`，历史行为不变）。chem 构建必须显式
  `--build-arg IMAGE_LAYER=chem`，否则构建脚本主动报错，防止 chem 镜像被记成 oracle tag。

### 12.4 构建与回滚

```text
# 构建（仓库根目录，上下文需含 upstream/）
docker build -f services/biomni-worker/docker/worker-tools/Dockerfile \
  --build-arg STACK=chem --build-arg IMAGE_LAYER=chem \
  -t biomni/biomni-tools:20261125-400c1f36-chem .

# 跑 oracle：chem 层会额外执行 test_chem_rdkit_oracle.py（真实 rdkit 结果比对 + CSV 字节比对）
docker run --rm -v "$PWD:/repo" biomni/biomni-tools:20261125-400c1f36-chem

# 录回执时必须显式指定 chem tag，避免回执声称来自 oracle 镜像
docker run --rm -e B2_WORKER_IMAGE=biomni/biomni-tools:20261125-400c1f36-chem \
  -v "$PWD:/repo" -w /repo --entrypoint python \
  biomni/biomni-tools:20261125-400c1f36-chem -B services/biomni-worker/record_oracle_receipts.py
```

回滚：镜像层面 `STACK=min` 的 tag 未变，回退到原来的 `...-oracle` 镜像即可；代码层面把
`calculate_physicochemical_properties` 恢复成 `raise ModuleNotFoundError` 并将该条移回
`_EXTRA_FAIL_CLOSED`（同时把两条测试里的 12/122/53 计数改回去）。**不要**只回滚镜像而保留
真实实现：那会重新变成「镜像抛错 vs A1 真结果」。

### 12.5 本次验证到什么程度

已在本机（Windows，Python 3.13，**无 rdkit**）跑过：

- `python -B -S services/biomni-worker/test_worker_image_pins.py` → 9 tests OK；
- `python -B services/biomni-worker/test_offline_tools.py` → 111 tests OK；
- `python -B services/biomni-worker/test_oracle_dependency_fail_closed.py` →
  12 条用例里 10 条绿；`anaerobic-matplotlib` 与 `cellcycle-skimage` 红，原因是本机
  **没有 scipy**，上游先抛 `No module named 'scipy'` 而镜像抛 `matplotlib/skimage`
  （文档 §11 已定性的环境问题，与本次改动无关）。

**未验证**：`docker build --build-arg STACK=chem` 没有真正执行（本机未拉
`python:3.11.13-slim-bookworm`、未下载 rdkit wheel），所以
`test_chem_rdkit_oracle.py` 也**没有在 rdkit 环境里跑过**。这条必须在构建机/CI 上补跑后才能
说 chem 层可用。

### 12.6 未做项（明确）

- **P4' 租户容器路径未同步 rdkit**：`docker/{production,authorized,repl}/Dockerfile` 是
  digest 钉死、「不下载依赖」的可评审候选，本轮没有改它们，因此容器路径下该函数仍
  fail-closed。要做成一致，需要在容器路径引入一个装 `rdkit==2025.3.5` 的 runtime 层，并
  重新做镜像 digest 评审——属于镜像评审事项，不能只改代码。
- **回执未重录**：`data/biomni-tools/tool-oracle-receipts.json` 与
  `data/biomni-tools/tool-matrix.json` 仍是 `parityModes=["raises"] / executed=false`。
  必须在 chem 镜像里跑 §12.4 的录制命令后才会翻转，禁止手工改。

## 13. 2026-11-30 更新：构建参数跟随 vendored 源码

上文 §1–§12 是 **2026-11-10 的历史记录**，其中的 `20261110-400c1f36-oracle`
标签对应当时实际构建的镜像，不回改。

2026-11-29 的源码对齐（`docs/biomni-parity/INCREMENT-20261129.md`）已把
`upstream/biomni` 与 `UPSTREAM.lock.json` 推进到 `77488682`，但
`docker/worker-tools/Dockerfile` 的 `ARG UPSTREAM_COMMIT` 仍停在 `400c1f36`，
镜像标签会记录错误的源码版本。本次修正：

- `ARG UPSTREAM_COMMIT=77488682d7f687486742a19f5177a1ea37cfb698`；
- `ARG IMAGE_DATE=20261130`；
- 新标签 **`biomni/biomni-tools:20261130-77488682-oracle`**（`test_worker_image_pins.py` 同步）；
- Dockerfile 内保留一行注释记录旧基线 `400c1f36`，便于回溯。

**未做**：没有真正构建 `20261130-77488682-oracle` 镜像（本机不具备构建条件），
该标签目前只是**定义**；`data/biomni-tools/tool-oracle-receipts.json` 里的
`20261110-400c1f36-oracle` 回执仍是已发生的真实记录，未改动。

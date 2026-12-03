# rdkit 进 A1 运行沙箱：对齐记录（S2，2026-11-25）

> 范围：`pharmacology.calculate_physicochemical_properties` 这一条上游唯一使用 rdkit 的
> A 批工具。**未 build 镜像、未重录回执**，下文逐条标注。
> 关联文档：`docs/biomni-tools/WORKER-IMAGE-20261110.md` §12（构建/回滚细节）。

## 1. 结论

1. 「A1 运行时没有 rdkit」这个前提**是错的**。A1 沙箱把
   `BIOMNI_SANDBOX_RUNTIME_ROOT` 只读挂到 `/runtime`，部署值是 conda env `biomni_e1`，
   该 env 由上游 `fixed_env.yml` 构建，而后者 **L608 钉了 `rdkit==2025.3.5`**。
   因此上游函数在 A1 上真执行，mirror 的 fail-closed 桩造成了「真实结果 vs 错误文本」。
2. 修法是**两边装同一个 pin**：新增 `STACK=chem` 层（min + `rdkit==2025.3.5`），
   mirror 改为上游函数体的逐字搬运（函数内 import rdkit）。
3. P4' 租户容器路径（`BIOMNI_A1_TENANT_IMAGE`）仍是 digest 钉死的裸 python，
   **本条未覆盖**，见 §4。

## 2. 缺口账（按团队约定，不写共用账本，由 lead 并账）

| 缺口 ID | 原判定 | 新判定 | 依据 |
|---|---|---|---|
| `pharmacology.calculate_physicochemical_properties` 离线镜像 | fail-closed（`raise ModuleNotFoundError("No module named 'rdkit'")`），`matrix_coverage=fail-closed`，回执 `parityModes=["raises"] / executed=false / validated=false` | 真实镜像（上游函数体逐字搬运，函数内 `from rdkit import Chem`），`parity=mirrored / matrix_coverage=full`；有 rdkit 时真执行，无 rdkit 时抛同一 `ModuleNotFoundError` | `fixed_env.yml` L608 `rdkit==2025.3.5`；`upstream/biomni/biomni/tool/pharmacology.py:1541` 函数内 import；A1 运行时来自 `BIOMNI_SANDBOX_RUNTIME_ROOT`（`OFFLINE-TOOLS-LINUX-ACCEPTANCE-20261105.md` §1） |
| oracle 镜像依赖口径 | 「rdkit 不装，因为 A1 没有」 | 「`min` 仍不装；新增 `chem` 层装 `rdkit==2025.3.5`，与 A1 conda env 同 pin」 | 同上；`requirements-oracle-chem.txt` |
| `requirements-oracle-a-batch.txt` 注释 | 「rdkit 在 fixed_env 里没有版本行」 | 已更正：L608 有 pin（L609 另有历史 `rdkit-pypi==2022.9.5`） | 该文件 L11-16 已改 |
| 依赖 fail-closed 契约用例数 | 13 条（含 rdkit） | 12 条（rdkit 移出，改由 `test_chem_rdkit_oracle.py` 正向覆盖） | `test_oracle_dependency_fail_closed.py` 头部注释与 `WORKER-IMAGE` §10 |

## 3. 改动文件清单

| 文件 | 改动 |
|---|---|
| `services/biomni-worker/docker/worker-tools/requirements-oracle-chem.txt` | 新增：min 的 7 个 pin + `rdkit==2025.3.5`，含为何允许的论证 |
| `services/biomni-worker/docker/worker-tools/Dockerfile` | `STACK=chem` 可用；`BIOMNI_WORKER_STACK`/`IMAGE_LAYER` 两个构建参数；chem 时构建断言额外校验 rdkit 版本与可用性；`STACK=chem` 必须配 `IMAGE_LAYER=chem`，否则构建失败（防止 chem 镜像记成 oracle tag）；CMD 在 chem 层追加 `test_chem_rdkit_oracle.py` |
| `services/biomni-worker/docker/worker-tools/requirements-oracle-min.txt` | 头部注释改为「rdkit 在 chem 层」，说明 A1 运行时确有 rdkit |
| `services/biomni-worker/docker/worker-tools/requirements-oracle-a-batch.txt` | 更正「rdkit 无 fixed_env pin」的错误说法 |
| `services/biomni-worker/offline_tools.py` | `calculate_physicochemical_properties` 改为上游函数体逐字实现；从 `_EXTRA_FAIL_CLOSED` 移入 `OFFLINE_TOOLS`；模块 docstring 说明唯一允许的函数级第三方 import |
| `services/biomni-worker/oracle_support.py` | 比较前把 `b2-oracle-<random>` 临时目录名收敛为 `b2-oracle-<case>`（两侧各跑一个临时目录，否则回显绝对路径的工具必然“不同”） |
| `services/biomni-worker/test_chem_rdkit_oracle.py` | 新增：chem 层专用。断言 rdkit 版本 = pin、两条 exact parity（含非法 SMILES 的错误串）、CSV 产物字节一致 |
| `services/biomni-worker/test_oracle_dependency_fail_closed.py` | 移除 rdkit 用例（13→12），头部说明改指向 chem 套件 |
| `services/biomni-worker/test_offline_tools.py` | 计数 123→122 / 52→53；`function_import` 去掉 rdkit；AST 断言允许 `rdkit` 但仅限函数级；新增「有 rdkit 时必须真执行」用例 |
| `services/biomni-worker/test_worker_image_pins.py` | 新增 chem 层校验（只多 rdkit、pin 与 fixed_env 一致、tag 守卫、CMD 含 chem 套件）；tag 断言改为 `${IMAGE_LAYER}` 形式 |
| `docs/biomni-tools/WORKER-IMAGE-20261110.md` | 新增 §12（两条安装路径、同 pin、构建/回滚、验证边界、未做项）；§10 的 13→12 |

## 4. 未做 / 未验证（必须如实计入）

1. **镜像未构建**：没有执行 `docker build --build-arg STACK=chem`，也没有拉
   `python:3.11.13-slim-bookworm` 或下载 `rdkit==2025.3.5` wheel。
   因此 `test_chem_rdkit_oracle.py` **没有在真实 rdkit 环境跑过**。当前只能说「定义正确、pin 一致、代码路径可静态核对」。
2. **回执/矩阵未重录**：`data/biomni-tools/tool-oracle-receipts.json`、
   `data/biomni-tools/tool-matrix.json` 保持原样。预计翻转（在 chem 镜像录完后）：
   - 条目 `pharmacology.calculate_physicochemical_properties`：
     `oracleReceipt.parityModes` `["raises"]`→`["exact"]`；
     `oracleReceipt.executed` `false`→`true`；
     `oracleReceipt.executionEvidence` `fail_closed_error`→`executed_result`；
     `oracleReceipt.cases` `1`→`2`；
     `oracleReceipt.testFiles` → `["services/biomni-worker/test_chem_rdkit_oracle.py"]`；
     `validated` `false`→`true`（`runnable` 本来就是 `true`）。
   - `summary.validated` +1；`summary.oracleReceipts` 不变（该工具原本就有回执）。
   - `summary.runnable` 不变（该条原本 runnable=true）。
   **不手工改**：该文件是生成物，改动必须来自 `record_oracle_receipts.py` 的真实运行。
3. **P4' 租户容器路径**：`docker/{production,authorized,repl}/Dockerfile` 未加 rdkit，
   该路径下函数仍 fail-closed。要一致需新做一个装同 pin 的 runtime 层并重新做 digest 评审。
4. **上游别名覆盖**：本轮只处理 `pharmacology` 一个模块；`fixed_env.yml` 里的
   `rdkit-pypi==2022.9.5` 是历史包名，未安装（`rdkit` 包已提供同名 import，且 2025.3.5 是
   L608 的正选）。若部署 env 实际装的是 `rdkit-pypi`，需再核一次版本。

## 5. 本地能跑到的检查

| 命令 | 结果 |
|---|---|
| `python -B -S services/biomni-worker/test_worker_image_pins.py` | 9 tests OK |
| `python -B services/biomni-worker/test_offline_tools.py` | 111 tests OK |
| `python -B services/biomni-worker/test_oracle_dependency_fail_closed.py` | 12 用例中 10 通过；`anaerobic-matplotlib`、`cellcycle-skimage` 因本机缺 scipy 而红（上游先抛 `No module named 'scipy'`，属 `WORKER-IMAGE` §11 已定性的环境差异） |
| `python -B services/biomni-worker/test_oracle_pharmacology.py` | 4 用例 skip（本机无 pandas），无失败 |
| `npm run check:catalog-drift` / `check:parity` | 未跑（需 Node 依赖与完整仓库状态；见下方说明） |

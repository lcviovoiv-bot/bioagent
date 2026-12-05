# v2 收据 23 条 fail 的逐条定性（2026-12-06）

> 输入：`docs/biomni-parity/ORACLE-V2-20261205.md` §5（23 条未知值清单）、
> `data/biomni-tools/tool-oracle-receipts.json`（v2 基线：105 runnable / 40 validated /
> 18 skipped / 23 failed）。
> 产出：判决逻辑改成实测（`services/biomni-worker/oracle_support.py`
> `check_fail_closed`），23 条按「断言口径错」与「环境/输入真缺」两类分开，后者不靠改断言蒙过去。

## 1. 判决口径（为什么写死的包名一定会错）

一条 `raises` 用例真正断言的是：**这台解释器缺某个依赖，所以工具必须 fail-closed，
且两侧错误逐字节一致**。但「缺哪个包」是解释器的属性，不是常量：

| 解释器 | 装了 | 缺 |
|---|---|---|
| 2026-11 那台 Windows venv（断言字面量的来源，已删） | 缺 `matplotlib` / `cv2` / `skimage` | — |
| v2 录制的 Linux 镜像（`gcp-build/py3.12-oracle-v2`） | `matplotlib==3.11.2`、`opencv-python==5.0.0.93`、`nibabel==5.5.0`、`scikit-learn==1.9.1`、`rdkit==2026.9.2` | `scikit-image`、`trackpy`、`pykalman`、`statsmodels`、`scanpy`、`torch` |

于是同一份代码在同一批用例上，Linux 镜像报的缺包名是 `trackpy` / `pykalman` / `skimage` /
`statsmodels`，而断言里写的是 `matplotlib` / `cv2` / `nibabel`——**契约成立，字面量过期**。

判决现在是三态（`check_fail_closed`，判决理由写进收据的 `detail` 与 `premise` 字段）：

| premise | 触发条件 | 是否算 pass | 是否可 validated |
|---|---|---|---|
| `dependency_absent` | 上游抛 `ModuleNotFoundError`，且消息里的包**在本机真的 import 不到**（`importlib.util.find_spec` 实测，并用 `upstream_bridge.status()["missing"]` 交叉核对） | 是（缺包名可与字面量不同） | 否（parity 仍是 `raises`） |
| `premise_void` | 声明的依赖在本机都装得上，上游真的跑出结果 | 是（能力升级，runnable 证据） | 仅当用例声明 `revived_parity` 且两侧输出逐字节相同 |
| `unknown` / 其它 | 异常类型不对、消息里的包其实装得上、依赖闸门之后才失败 | 否（照旧 fail，理由写清） | 否 |

`None` 的处理：`upstream_bridge.status()` 的 `missing` 为 `None` 有两种来源——模块能 import，
或者这个函数名在 AST 注册表里 **unmapped**（如 `create_registration_visualization`）。两者都表示
「没测到」，判决走 `unknown` 分支**从严**，绝不把 `None` 当空集合放行。

## 2. 23 条逐条对照表

| # | 收据 case | 测试位置 | v2 报的失败 | 类别 | 实测事实 | 处理 |
|---:|---|---|---|---|---|---|
| 1 | `biochemistry-protease-kinetics-matplotlib-fail-closed` | `test_oracle_biochemistry.py:100` | upstream succeeded | B 断言口径错（前提失效） | 镜像有 matplotlib，工具真跑出日志 | `premise_void` → pass（runnable） |
| 2 | `bioengineering-cell-migration-matplotlib-fail-closed` | `test_oracle_bioengineering.py:84` | 缺 `trackpy` ≠ `matplotlib` | A 断言口径错（名字过期） | 镜像缺 `trackpy`，确实缺包 | `dependency_absent` → pass |
| 3 | `bioengineering-drug-release-matplotlib-fail-closed` | `test_oracle_bioengineering.py:93` | upstream succeeded | B | 同上 | `premise_void` → pass |
| 4 | `bioengineering-neural-trajectories-matplotlib-fail-closed` | `test_oracle_bioengineering.py:111` | 缺 `pykalman` ≠ `matplotlib` | A | 镜像缺 `pykalman` | `dependency_absent` → pass |
| 5 | `biophysics-cell-morphology-cv2-fail-closed` | `test_oracle_biophysics.py:21` | 缺 `skimage` ≠ `cv2` | A | 镜像有 cv2、缺 skimage | `dependency_absent` → pass |
| 6 | `biophysics-tissue-deformation-cv2-fail-closed` | `test_oracle_biophysics.py:30` | upstream succeeded | B | cv2 已装 | `premise_void` → pass |
| 7 | `cancer-biology-nmf-sklearn-fail-closed` | `test_oracle_cancer_biology.py:30` | upstream succeeded | B | sklearn 已装 | `premise_void` → pass |
| 8 | `dependency-microbiology-colonies-cv2` | `test_oracle_dependency_fail_closed.py:54` | 两侧都跑通 | B | cv2 已装；两侧输出逐字节相同 | `premise_void` + `revived_parity=exact` → **validated** |
| 9 | `dependency-pathology-aortic-cv2` | `test_oracle_dependency_fail_closed.py:72` | 两侧都跑通 | B | 同上 | 同上 → **validated** |
| 10 | `dependency-pathology-rhod2-cv2` | `test_oracle_dependency_fail_closed.py:99` | `AttributeError: 'NoneType' ... astype` | C 真缺（输入） | cv2 装了；读图返回 None，崩在 `astype` | 保持 fail（缺图像 fixture，且上游在依赖闸门之后崩） |
| 11 | `dependency-cell-biology-motility-cv2` | `test_oracle_dependency_fail_closed.py:117` | `FileNotFoundError: './frames'` | C 真缺（输入） | 帧目录不存在 | 保持 fail |
| 12 | `dependency-physiology-adc-nibabel` | `test_oracle_dependency_fail_closed.py:135` | `FileNotFoundError: 'dwi.nii.gz'` | C 真缺（输入） | nibabel 装了，NIfTI 文件不存在 | 保持 fail |
| 13 | `dependency-physiology-ciliary-cv2` | `test_oracle_dependency_fail_closed.py:144` | 两侧都跑通 | B | cv2 已装、两侧一致 | `revived_parity=exact` → **validated** |
| 14 | `dependency-microbiology-anaerobic-matplotlib` | `test_oracle_dependency_fail_closed.py:153` | 两侧都跑通 | B | matplotlib + scipy 已装、两侧一致 | `revived_parity=exact` → **validated** |
| 15 | `immunology-bacterial-growth-matplotlib-fail-closed` | `test_oracle_immunology.py:90` | upstream succeeded | B | matplotlib 已装 | `premise_void` → pass |
| 16 | `pharmacology-physicochemical-rdkit-fail-closed` | `test_oracle_pharmacology.py:132` | upstream succeeded | B | rdkit 已装（镜像 `2026.9.2`） | `premise_void` → pass |
| 17 | `pharmacology-xenograft-matplotlib-fail-closed` | `test_oracle_pharmacology.py:141` | 缺 `statsmodels` ≠ `matplotlib` | A | 镜像缺 `statsmodels` | `dependency_absent` → pass |
| 18 | `pharmacology-pixel-distribution-cv2-fail-closed` | `test_oracle_pharmacology.py:157` | `FileNotFoundError: blot.png` | C 真缺（输入） | cv2 装了，读不到 `blot.png` | 保持 fail |
| 19 | `pharmacology-find-roi-cv2-fail-closed` | `test_oracle_pharmacology.py:166` | `FileNotFoundError: blot.png` | C 真缺（输入） | 同上 | 保持 fail |
| 20 | `physiology-protein-colocalization-matplotlib-fail-closed` | `test_oracle_physiology.py:111` | 缺 `skimage` ≠ `matplotlib` | A | 镜像缺 skimage | `dependency_absent` → pass |
| 21 | `physiology-reconstruct-3d-face-nibabel-fail-closed` | `test_oracle_physiology.py:120` | 缺 `skimage` ≠ `nibabel` | A | 镜像有 nibabel、缺 skimage | `dependency_absent` → pass |
| 22 | `synthetic-biology-growth-rate-matplotlib-fail-closed` | `test_oracle_synthetic_biology.py:115` | upstream succeeded | B | matplotlib 已装 | `premise_void` → pass |
| 23 | `synthetic-biology-bifurcation-matplotlib-fail-closed` | `test_oracle_synthetic_biology.py:124` | `AttributeError: 'list' object has no attribute 'shape'` | C 真缺（输入） | 上游要求的矩形状输入与此用例的 list-of-list 不符 | 保持 fail |

汇总：**A 类（缺包名过期）6 条、B 类（前提失效）11 条、C 类（环境/输入真缺，保持 fail）6 条**，
合计 23。A、B 共 17 条从 fail 变成 pass（runnable），其中 4 条（#8/#9/#13/#14）因两侧真实输出
逐字节相同升级为 validated；C 6 条不动断言、不动数字，记入
`data/biomni-tools/tool-runtime-blockers.json` 的 `oracleV2Reclass20261206` 段。

## 3. 为什么 C 类不去改断言

C 类的失败不是契约问题，而是**用例没有输入**（`blot.png` / `frames/` / `dwi.nii.gz`）或
**用例给的入参形状与上游签名不符**（`'list' object has no attribute 'shape'`）。把
`expected_exception_type` 从 `ModuleNotFoundError` 改成 `FileNotFoundError` / `AttributeError`
可以让计数变好看，但等于宣布「读不到文件」是这个工具的失败契约——那是把断言放宽成
「随便抛什么都行」。所以这几条留红，并在 blockers 里写清缺什么：补 fixture 后它们会自然转绿。

## 4. 数字（before / after，全部来自实跑产物）

### 4.1 收据（`data/biomni-tools/tool-oracle-receipts.json`）

重录环境与 v2 完全一致：`Linux-6.8.0-1070-gcp-x86_64-with-glibc2.35`、`CPython 3.12.16`、
镜像 `gcp-build/py3.12-oracle-v2`、上游 commit `400c1f36`。run `47503600504`。

| 字段 | v2 基线（run 47483089093） | 本次（run 47503600504） |
|---|---:|---:|
| `cases` | 158 | 158 |
| `tools` | 146 | 146 |
| `runnable` | 105 | **140** |
| `validated` | 40 | **44** |
| `skipped` | 18 | **0** |
| `failed` | 23 | **6** |
| `modulesCovered` | 22 | 22 |
| `extensionSuites` | 2 | 3 |
| `extensionTestsRun` | 21 | 39 |

`skipped 18 → 0` 不是把 skip 藏起来：那 18 条原本因为「模块 import 时缺 torch / scanpy」被记为
skip，而 skip 的语义是「无法判定」。按新判决它们属于 `dependency_absent`：上游确实因为缺一个
**真的不在本机**的包而 fail-closed，契约成立，因此计 pass（runnable）。这 18 条没有一条
因此变成 validated。

`failed 23 → 6` 的 6 条就是上表 C 类；每条都带实测理由，没有被静默丢弃。

### 4.2 矩阵（`data/biomni-tools/tool-matrix.json`，255 条注册工具）

在 LF 工作树上重算（`node node_modules/tsx/dist/cli.mjs scripts/biomni-tool-matrix.ts`）。

| 字段 | v2 基线 | 本次 |
|---|---:|---:|
| `runnable` | 102 | **136** |
| `runnableUnknown` | 5 | 5 |
| `validated` | 38 | **42**（本轮原记录；§5 与 §5.3 已更正为 **27**） |
| `oracleReceipts` | 142 | 142 |
| `oracleReceiptsStale` | 0 | **0** |
| `oracleModulesCovered` | 20 | **22** |
| `workerRoutable` | 107 | **141** |
| `workerBlocked` | 148 | **114** |
| `workerRoutedUnblocked` | 86 | **120** |
| `testReferenced` | 11 | 11 |

逐工具的差集（脚本比对 before/after 两份矩阵，不手数）：

* `runnable` 增 34 条 / 减 **0** 条；
* `validated` 增 4 条 / 减 **0** 条 —— `microbiology.count_bacterial_colonies`、
  `microbiology.optimize_anaerobic_digestion_process`、
  `pathology.analyze_aortic_diameter_and_geometry`、`physiology.analyze_ciliary_beat_frequency`，
  即 `revived_parity=exact` 两侧真实输出逐字节相同的 4 条；
* `oracleReceiptsStale` 保持 0：只改判决与用例，没有动 `offline_tools.py` 与上游模块，
  录制时的 `sourceHashes` 与工作树仍逐字节一致。

`validated` 上升的 4 条都满足矩阵口径的全部条件（fresh receipt、`status=pass`、
`parityModes` 含 `exact`、非 `matrix_coverage=partial`），没有一条是靠放宽口径点亮的。

---

## 5. Round 3 更正（2026-12-06）：B 类里 4 条 `revived_parity` 的 validated 不成立

> 上面 §4 记录的 `validated 42`（收据 44）中，有 4 条被 QA Round 3
> （`qa-reports/QA-ROUND3-20261205.md` §1①）实证推翻，现予撤回。§4 是当时的状态快照，
> 以本节为准。

被撤回的 4 条（§2 表 #8/#9/#13/#14）：`microbiology.count_bacterial_colonies`、
`microbiology.optimize_anaerobic_digestion_process`、`pathology.analyze_aortic_diameter_and_geometry`、
`physiology.analyze_ciliary_beat_frequency`。

两条独立的、都成立的理由：

1. **同义反复**：这 4 个名字在 `offline_tools.FAIL_CLOSED_TOOLS` 里，`install_upstream_first`
   （默认 auto）把它们换成 `bridge.call(name)` 直通包装 —— mirror 就是上游函数本身。
   `run_case` 拿上游和它的直通包装比，逐字节相同是构造上的必然，**不构成独立验证**。
   即使有人再把 `revived_parity` 加回去，`run_case` 现在也只对独立 mirror 才允许升级
   （`oracle_support.mirror_is_independent`）。
2. **缺输入的同一句错误串**：前 3 条读的是不存在的 `plate.png` / `img.png` / `video.avi`，
   工具没跑真实功能，两侧都返回同一句「读不到文件」的错误串 —— 与 C 类同类。

**改动**：删除这 4 条的 `revived_parity`（`test_oracle_dependency_fail_closed.py`）。
它们回到 **runnable 不 validated**（调用不抛异常，所以 runnable 仍为真）。

### 5.1 数字（before → after，脚本重算，不手改）

| 指标 | before | after | 来源 |
|---|---:|---:|---|
| 收据 `validated` | 44 | **40** | `tool-oracle-receipts.json`，`recompute_legacy_receipts.py` |
| 收据 `runnable` | 140 | 140 | 同上 |
| 矩阵 `validated` | 42 | **38** | `scripts/biomni-tool-matrix.ts` |
| 矩阵 `runnable` | 136 | 136 | 同上（`runnable=调用不抛异常`，这 4 条仍为真） |
| 矩阵 `oracleReceiptsStale` | 0 | 0 | 同上 |
| 矩阵 `oracleModulesCovered` | 22 | 22 | 同上 |
| 矩阵 `workerRoutable` | 141 | 141 | 同上 |
| 矩阵 `workerBlocked` | 114 | 114 | 同上 |
| 收据 C 类 `stillFailing` | 6 | **10** | `tool-runtime-blockers.json#oracleV2Reclass20261206.counts` |

口径说明：`runnable=调用不抛异常`，这 4 条返回错误串但未抛异常，runnable 保持真；
`validated` 改为机器可判谓词（见 `scripts/biomni-tool-matrix.ts` 的 `definitions.validated`
与 `oracle_support.validated_evidence`），三条错误串 + 直通桥均不满足；`failed 6→10`
指 C 类 `stillFailing`，不是收据 `summary.failed`（那仍是 6，因为这 4 条 status 仍是 pass）。

### 5.3 Round 4 追加撤回（11 条直通 / 错误串，validated 38 → 27）

QA Round 4 证明上一版只撤了 `premise_void && exact` 这一类，还漏了「镜像根本不是独立实现
却记成 `exact`」的 11 条：10 个名字在 `offline_tools.py` 里**没有本地 def**，只能落到模块
`__getattr__`（:7183-7205）→ `_bridge_first(name, None)` → `bridge.call(name)`；第 11 个
`microbiology.predict_rna_secondary_structure` 在 `FAIL_CLOSED_TOOLS` 里且镜像只
`return "ERROR: ViennaRNA …"`。

判据改成**从代码判定**（`oracle_support.mirror_independence`）：① `FAIL_CLOSED_TOOLS`
（被 `install_upstream_first` 换成桥）→ 不独立；② 无顶层 `def`（走 `__getattr__`）→ 不独立；
③ 全部 `return` 都是错误串 → 不独立；否则独立。**不用 `hasattr`**——`__getattr__` 让它对
上游专有名字恒真，直通与真镜像在 `hasattr` 下无法区分。不独立时 `run_case` 把 `parity`
从 `exact` 改记 `passthrough`（`runnable` 保持真），矩阵对 `passthrough` 用例再加一道
防线，任何 `passthrough` 用例直接 `validated=false`。

| 指标 | Round 3 后 | Round 4 后 | 来源 |
|---|---:|---:|---|
| 收据 `validated` | 40 | **29** | `tool-oracle-receipts.json`（`retiredPassthrough=11`、`retiredTautologies=4`） |
| 矩阵 `validated` | 38 | **27** | `scripts/biomni-tool-matrix.ts` |
| 矩阵 `runnable` | 136 | 136 | 直通用例调用确实不抛异常，仍为 runnable |
| 矩阵 `oracleReceiptsStale` / `oracleModulesCovered` / `workerRoutable` / `workerBlocked` | 0 / 22 / 141 / 114 | 0 / 22 / 141 / 114 | 撤回不改变这些指标 |

被撤的 11 条：`biochemistry.analyze_enzyme_kinetics_assay`、`bioengineering.simulate_whole_cell_ode_model`、
`cell_biology.perform_facs_cell_sorting`、`immunology.analyze_ebv_antibody_titers`、
`microbiology.model_bacterial_growth_dynamics`、`microbiology.predict_rna_secondary_structure`、
`synthetic_biology.analyze_barcode_sequencing_data`、`synthetic_biology.simulate_gene_circuit_with_growth_feedback`、
`systems_biology.model_protein_dimerization_network`、`systems_biology.simulate_protein_signaling_network`、
`systems_biology.simulate_renin_angiotensin_system_dynamics`（逐条见收据 `retiredTools`）。

### 5.2 未完成项（诚实记录）

**`outputSha256` 回填需要 GCP oracle 镜像重录**：QA §3.1 已确认录制镜像
`gcp-build/py3.12-oracle-v2` 被清理，本地解释器是 dep-bare（连 numpy 都没有），无法复现
GCP 的依赖判定。因此 committed 收据仍是 schema-v2 GCP 数据、无 `outputSha256`；录制器
（`record_oracle_receipts.py`）已升级为 schema v3 落 `outputSha256/outputBytes/mirrorIndependent/outputValid`
并在重录时用严格谓词判定。在此之前，保留下来的 **27/29** 条标记 `verifiable=false`（grandfathered），
重录后才转 true（由 oracle 线承接）。

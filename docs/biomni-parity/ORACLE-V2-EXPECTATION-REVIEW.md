# ORACLE-V2 §5 的 23 条期望值逐条评审（2026-12-06）

> 输入：`ORACLE-V2-20261205.md` §5 的 23 条 fail（v2 基线 run `47483089093`，收据
> `recordedAt=2026-12-05T05:19:33+00:00`，105 runnable / 40 validated / 23 failed）。
> 目的：在重录之前先把「期望值写错」与「工具/输入真坏」分开。**不评审直接重录，只会把
> 这 23 条原样再 fail 一次**。
> 结论先给：**17 条是断言口径错（契约仍成立），6 条是环境/输入真缺（保留红）**。
> A 类 6 条、B 类 11 条、C 类 6 条，合计 23。

## 1. 判定口径：期望描述的是「缺包时的行为」，不是「历史上那次的行为」

一条 `raises` 用例真正断言的是：

> 这台解释器缺某个依赖 → 该工具必须 fail-closed，且两侧（pinned upstream 与
> `offline_tools.py` 镜像）抛出的错误逐字节一致。

但「缺哪个包」是**解释器的属性**，不是常量。2026-11 写断言时那台 Windows venv 缺
`matplotlib` / `cv2` / `skimage`；v2 录制与本次重录的 Linux 镜像恰好相反：

| 包 | v2 / baseline 镜像（`sha256:eff6cc57…`） | 2026-11 Windows venv（已删） |
|---|---|---|
| matplotlib / cv2 / nibabel / scikit-learn / rdkit / scipy / pandas / numpy | **有**（实测 `importlib.util.find_spec` 为 True） | 前三个缺 |
| scikit-image(skimage) / trackpy / pykalman / statsmodels | **缺** | skimage 缺 |
| torch / scanpy | **缺** | 缺 |

所以同一份代码、同一批用例，在 Linux 镜像上报的缺包名是 `trackpy` / `pykalman` /
`skimage` / `statsmodels`，而断言字面量写的是 `matplotlib` / `cv2` / `nibabel`：
**契约成立、字面量过期**。判定因此改成三态实测（`oracle_support.check_fail_closed`）：
`dependency_absent`（消息里的包真的 import 不到）/ `premise_void`（声明的包都装得上、
上游真的跑出结果）/ `unknown`（其余，照旧 fail）。`None`（测不到）走 `unknown`，从严。

## 2. 23 条逐条评审表

「契约」列 = 这条是否属于 fail-closed 契约（缺依赖必须抛错）。「旧期望」= 用例里
写死的 `expected_exception_type` + `expected_error_contains`/`note`（2026-11 的实测值）。

| # | 用例（tool） | 旧期望 | 实测现状（v2 收据 detail） | 新期望 | 依据 | 契约 |
|---:|---|---|---|---|---|---|
| 1 | `biochemistry-protease-kinetics-matplotlib-fail-closed`（`analyze_protease_kinetics`） | `ModuleNotFoundError`，含 `matplotlib` | `expected fail-closed exception, but upstream succeeded` | 前提失效：镜像有 matplotlib，工具应正常执行 → runnable；不再要求抛错 | baseline 实测 matplotlib=True，工具真跑出日志 | 否（B 前提失效） |
| 2 | `bioengineering-cell-migration-matplotlib-fail-closed`（`analyze_cell_migration_metrics`） | `ModuleNotFoundError`，含 `matplotlib` | `error "No module named 'trackpy'" missing expected substring 'matplotlib'` | 缺包仍是事实，名字应为 `trackpy`；判据改为「消息里的包在本机 import 不到」 | baseline 实测 trackpy=False、matplotlib=True | 是（A 名字过期） |
| 3 | `bioengineering-drug-release-matplotlib-fail-closed`（`analyze_in_vitro_drug_release_kinetics`） | `ModuleNotFoundError`，含 `matplotlib` | 上游 succeeded | 前提失效 → runnable，不要求抛错 | matplotlib 已装 | 否（B） |
| 4 | `bioengineering-neural-trajectories-matplotlib-fail-closed`（`decode_behavior_from_neural_trajectories`） | `ModuleNotFoundError`，含 `matplotlib` | 缺 `pykalman` ≠ `matplotlib` | 缺包仍是事实，名字应为 `pykalman` | baseline 实测 pykalman=False | 是（A） |
| 5 | `biophysics-cell-morphology-cv2-fail-closed`（`analyze_cell_morphology_and_cytoskeleton`） | `ModuleNotFoundError`，含 `cv2` | 缺 `skimage` ≠ `cv2` | 缺包仍是事实，名字应为 `skimage` | baseline 实测 skimage=False、cv2=True | 是（A） |
| 6 | `biophysics-tissue-deformation-cv2-fail-closed`（`analyze_tissue_deformation_flow`） | `ModuleNotFoundError`，含 `cv2` | 上游 succeeded | 前提失效 → runnable | cv2 已装 | 否（B） |
| 7 | `cancer-biology-nmf-sklearn-fail-closed`（`perform_gene_expression_nmf_analysis`） | `ModuleNotFoundError`，含 `sklearn` | 上游 succeeded | 前提失效 → runnable | sklearn 已装 | 否（B） |
| 8 | `dependency-microbiology-colonies-cv2`（`count_bacterial_colonies`） | 两侧都抛 `ModuleNotFoundError`（note `cv2 absent`） | 两侧都跑通（`upstream_ok=True mirror_ok=True`） | 两侧都执行 → 只证明 runnable；不得升 validated（该名字在 `FAIL_CLOSED_TOOLS`，镜像就是 `bridge.call` 直通，exact 是同义反复） | triage §5：mirror 非独立；且读的是不存在的 `plate.png` | 否（B，且不得 validated） |
| 9 | `dependency-pathology-aortic-cv2`（`analyze_aortic_diameter_and_geometry`） | 同上（note `cv2 absent`） | 两侧都跑通 | 同上：runnable only | 同上；`img.png` 不存在 | 否（B） |
| 10 | `dependency-pathology-rhod2-cv2`（`analyze_intracellular_calcium_with_rhod2`） | 两侧都抛 `ModuleNotFoundError`（note `cv2 absent`） | `AttributeError: 'NoneType' object has no attribute 'astype'` | 保留红：cv2 装了，崩在缺输入图像之后的 `.astype`；修法是补 fixture，不是改期望 | cv2=True；读不到 `bg.png`/`ctl.png`/`s.png` | 否（C 输入真缺） |
| 11 | `dependency-cell-biology-motility-cv2`（`quantify_and_cluster_cell_motility`） | 同上（note `cv2 absent`） | `FileNotFoundError: './frames'` | 保留红：缺 `frames/` fixture | 帧目录不存在 | 否（C） |
| 12 | `dependency-physiology-adc-nibabel`（`calculate_brain_adc_map`） | 同上（note `nibabel absent`） | `FileNotFoundError: 'dwi.nii.gz'` | 保留红：nibabel 装了，缺 NIfTI fixture | nibabel=True，`dwi.nii.gz` 不存在 | 否（C） |
| 13 | `dependency-physiology-ciliary-cv2`（`analyze_ciliary_beat_frequency`） | 同上（note `cv2 absent`） | 两侧都跑通 | runnable only；不得 validated | 直通镜像 + `video.avi` 不存在 | 否（B） |
| 14 | `dependency-microbiology-anaerobic-matplotlib`（`optimize_anaerobic_digestion_process`） | 同上（note `matplotlib/differential_evolution absent`） | 两侧都跑通 | runnable only；不得 validated（直通 + 未设种子的 `differential_evolution`） | triage §5 第 4 条 | 否（B） |
| 15 | `immunology-bacterial-growth-matplotlib-fail-closed`（`analyze_bacterial_growth_curve`） | `ModuleNotFoundError`，含 `matplotlib` | 上游 succeeded | 前提失效 → runnable | matplotlib 已装 | 否（B） |
| 16 | `pharmacology-physicochemical-rdkit-fail-closed`（`calculate_physicochemical_properties`） | `ModuleNotFoundError`，含 `rdkit` | 上游 succeeded | 前提失效 → runnable | rdkit 2026.9.2 已装 | 否（B） |
| 17 | `pharmacology-xenograft-matplotlib-fail-closed`（`analyze_xenograft_tumor_growth_inhibition`） | `ModuleNotFoundError`，含 `matplotlib` | 缺 `statsmodels` ≠ `matplotlib` | 缺包仍是事实，名字应为 `statsmodels` | baseline 实测 statsmodels=False | 是（A） |
| 18 | `pharmacology-pixel-distribution-cv2-fail-closed`（`analyze_pixel_distribution`） | `ModuleNotFoundError`，含 `cv2` | `FileNotFoundError: Image not found at blot.png` | 保留红：cv2 装了，缺 `blot.png` | cv2=True | 否（C） |
| 19 | `pharmacology-find-roi-cv2-fail-closed`（`find_roi_from_image`） | `ModuleNotFoundError`，含 `cv2` | `FileNotFoundError: Unable to load image at 'blot.png'` | 保留红：同上 | cv2=True | 否（C） |
| 20 | `physiology-protein-colocalization-matplotlib-fail-closed`（`analyze_protein_colocalization`） | `ModuleNotFoundError`，含 `matplotlib` | 缺 `skimage` ≠ `matplotlib` | 缺包仍是事实，名字应为 `skimage` | skimage=False | 是（A） |
| 21 | `physiology-reconstruct-3d-face-nibabel-fail-closed`（`reconstruct_3d_face_from_mri`） | `ModuleNotFoundError`，含 `nibabel` | 缺 `skimage` ≠ `nibabel` | 缺包仍是事实，名字应为 `skimage` | nibabel=True、skimage=False | 是（A） |
| 22 | `synthetic-biology-growth-rate-matplotlib-fail-closed`（`analyze_bacterial_growth_rate`） | `ModuleNotFoundError`，含 `matplotlib` | 上游 succeeded | 前提失效 → runnable | matplotlib 已装 | 否（B） |
| 23 | `synthetic-biology-bifurcation-matplotlib-fail-closed`（`analyze_bifurcation_diagram`） | `ModuleNotFoundError`，含 `matplotlib` | `AttributeError: 'list' object has no attribute 'shape'` | 保留红：用例入参（list-of-list）与上游要求的矩形状不符；修法是改用例入参/fixture | 上游签名要求 `.shape` | 否（C 入参不符） |

## 3. 为什么 6 条 C 类不改期望

C 类（#10/#11/#12/#18/#19/#23）的失败不是契约问题，而是**用例没有输入**或**入参与签名
不符**。把 `expected_exception_type` 从 `ModuleNotFoundError` 改成
`FileNotFoundError`/`AttributeError` 能让 failed 从 6 变 0，但等于宣布「读不到文件」
是这个工具的失败契约——这是把断言放宽成「随便抛什么都行」。因此这 6 条**保留红**，
在 `data/biomni-tools/tool-runtime-blockers.json#oracleV2Reclass20261206` 记明缺什么；
补上 `plate.png` / `frames/` / `dwi.nii.gz` / `blot.png` 与正确的矩阵入参后，它们会自然转绿。

## 4. 落地状态（谁在执行这些期望）

| 类别 | 条数 | 代码落点 | 现状 |
|---|---:|---|---|
| A 名字过期 | 6 | `oracle_support.check_fail_closed` 的 `dependency_absent` 分支：只要求「消息里的包 `find_spec` 为 None」，并与 `upstream_bridge.status()["missing"]` 交叉核对 | 已通过；契约未放宽（缺包必须是**真的**缺） |
| B 前提失效 | 11 | `premise_void` 分支：声明的包都可得且上游执行 → 计 runnable，**parity 保持 `raises`，永不 validated** | 已通过；其中 4 条曾误升 validated，已在 #836 撤回 |
| C 输入/入参真缺 | 6 | 不改断言 | 保留 fail（reason 写进收据 `detail`） |

不变量：`raises` 用例只有在**上游与镜像两侧都真的执行且逐字节相同**、且镜像被代码判定为
独立实现时才允许升级 `exact`（`mirror_is_independent`）。字面量只作为「2026-11 的历史前提」
保留在用例里，判决一律看实测——这是把「期望」从常量改成谓词，不是放宽。

## 5. 复算

```bash
# 合同测试（不需要第三方依赖）
python -B services/biomni-worker/test_oracle_assertion_contract.py
# 期望值的三态判决（44 条，含 A/B/C 与 None 从严的回归）
```

23 条的判决与计数由 `record_oracle_receipts.py` 重录时逐条写入收据 `cases[].premise` 与
`cases[].detail`；重录结果见 `ORACLE-RECEIPTS-REPLAY-20261206.md`。

# oracle 收据在镜像内重录：27 条 grandfather 变成 37 条可复算（2026-12-06）

> 取代 `ORACLE-V2-FAILCLOSED-TRIAGE-20261206.md` §5.2 的「`outputSha256` 回填需要 GCP
> oracle 镜像重录」这一未完成项。上一轮的收据是在 **runner 宿主 venv** 里录的
> （`imageDigest=null`、无 `outputSha256`），所以 27 条 `validated` 只能 grandfather；
> 本次把录制搬进 **pinned 镜像内部**，每条 `validated` 都落 `outputSha256` + `imageDigest`。
>
> 前置：23 条期望值的逐条评审见 `ORACLE-V2-EXPECTATION-REVIEW.md`（先评审、后重录）。

## 1. 录制环境（可复算的锚点）

| 项 | 值 |
|---|---|
| 镜像 | `biomni-oracle:baseline-20261205-44cf1793` |
| digest | `sha256:eff6cc572e897c369c98bbdc760dc208a873110c18a596baff77d0fea185efce` |
| 解释器 | CPython 3.12.16（`Linux-6.8.0-1070-gcp-x86_64-with-glibc2.36`） |
| 包 | 容器内 `pip freeze` 87 条（复刻 v2 口径），`expectedAbsent=[skimage, scikit-image, trackpy, pykalman, statsmodels]` 构建期负向断言已过 |
| 网络 | `docker run --network none`（用例本身也不许联网） |
| 资源 | `nice -n 15`、`--cpuset-cpus 4-7`、`--cpus 4`（同机 `census.py` 占 0-1，未触碰） |
| 全量耗时 | **26 秒**（158 例；2026-12-05T13:10:02Z → 13:10:28Z） |
| 上游 | `400c1f366b96a35ca253e13c9b06c5076af41d65`（未变） |

## 2. 怎么跑（从仓库直接调用）

```bash
# 全量（默认写 data/biomni-tools/tool-oracle-receipts.json）
scripts/record-oracle-receipts-container.sh \
  --image sha256:eff6cc572e897c369c98bbdc760dc208a873110c18a596baff77d0fea185efce \
  --label biomni-oracle:baseline-20261205-44cf1793 \
  --out data/biomni-tools/tool-oracle-receipts.json --cpuset 4-7

# 小样本（先验证链路）
scripts/record-oracle-receipts-container.sh --image sha256:eff6cc57… \
  --tests test_oracle_biochemistry.py --out out/sample.json

# 回填后重算谓词（幂等）
python -B services/biomni-worker/recompute_legacy_receipts.py \
  --receipts data/biomni-tools/tool-oracle-receipts.json
```

脚本强制要求 `sha256:` digest（tag 会漂移，漂移后 `outputSha256` 就不可复算），并把 digest
写进 `environment.imageDigest`、每条 `cases[].imageDigest` 与每条 `receipts[].imageDigest`。
录制**必须**发生在容器内：`record_oracle_receipts.py` 的 `--image-digest` 由外层脚本传入，
宿主 venv 路径无法生成该字段。

## 3. 实测数字

### 3.1 收据（`data/biomni-tools/tool-oracle-receipts.json`）

| 字段 | 重录前（#836 HEAD，grandfather） | 本次（容器内 schema v3） |
|---|---:|---:|
| `cases` | 158 | 158 |
| `tools` | 146 | 146 |
| `runnable` | 140 | 140 |
| `validated` | 29 | **37** = `validatedMirrorParity` **27** + `validatedUpstreamDirect` **10** |
| **`validatedVerifiable`** | **0** | **37** |
| `failed` | 6 | 6 |
| `skipped` | 0 | 0 |
| `outputSha256` 非空 case | 0 | **74** |
| `outputValid=true` case | 0 | **66** |
| `extensionTestsRun` | 39 | 65（+26 条断言合同测试） |
| `oracleReceiptsStale`（矩阵） | 0 | **0** |

158 例按来源：`mirror` 66 / `upstream` 75 / `mocked` 17。按 `parity`：`raises` 70 /
`exact`（仅 mirror）47 / **`null`（仅 upstream，无 mirror 可比）20** / `mocked` 17 /
`structural` 2 / `subset` 1 / `passthrough` 1。

`parity`、`assertion`、`validationKind` 三件字段的分工（本次新加，防止字段名说谎）：

| 字段 | 取值 | 含义 |
|---|---|---|
| `parity` | `exact` / `raises` / `structural` / `subset` / `mocked` / `passthrough` / **`null`** | 两侧比较的强度。`null` 只出现在 upstream-direct：**没有 mirror 可比**，不是「相等的另一种写法」 |
| `assertion` | `deterministic` / `fail-closed` / `mocked-http` | 该用例断言的是「确定性产物的形状/性质」还是「缺包必抛」 |
| `assertionMode` | `exact` / `structural` / `subset` / `raises` | 确定性断言的强度；只有 `exact` 计入 validated，`structural`/`subset` 仅 runnable |
| `validationKind` | `mirror-parity` / `upstream-direct` / `null` | 该条证据属于「独立实现对等」还是「上游直跑」；未 validated 时为 null |

因此摘要里不再出现被误读的单一 `parity exact` 计数，而是
`parityExactBySource = {mirror-parity: 47, upstream-direct: 20}`（后者是 20 条
deterministic 执行，其中 10 条通过 validated 谓词），并显式给出
`caseSourceCounts`、`assertionCounts`。

### 3.2 矩阵（`data/biomni-tools/tool-matrix.json`，LF 工作树上重算）

| 字段 | 重录前 | 本次 |
|---|---:|---:|
| `validated` | 27 | **37**（27 `mirror-parity` + 10 `upstream-direct`） |
| `validatedVerifiable` | 0 | **37** |
| `runnable` | 136 | 136 |
| `runnableUnknown` | 5 | 5 |
| `oracleReceiptsStale` | 0 | **0** |
| `oracleReceipts` / `oracleModulesCovered` | 142 / 22 | 142 / 22 |

### 3.3 37 = 27 条 grandfather 转正 + 10 条被误撤的 upstream 直通恢复

按 `validationKind` 分组，37 条验证条目的构成是 **27 条 `mirror-parity` + 10 条
`upstream-direct`**；后者在收据与矩阵里都是独立字段/键，绝不并成一个「37 条独立核验」：

* **27 条 `mirror`**：就是 #836 保留的那 27 条矩阵 `validated`，一条不少（矩阵差集
  `lost = 0`）。它们现在每条都有 `outputSha256`（64 位小写 hex）、`outputValid=true`、
  `mirrorIndependent=true`、`imageDigest=eff6cc57…`，可直接从 digest 重放出同一串字节。
* **10 条 `upstream`**：`biochemistry.analyze_enzyme_kinetics_assay`、
  `bioengineering.simulate_whole_cell_ode_model`、`cell_biology.perform_facs_cell_sorting`、
  `immunology.analyze_ebv_antibody_titers`、`microbiology.model_bacterial_growth_dynamics`、
  `synthetic_biology.analyze_barcode_sequencing_data`、
  `synthetic_biology.simulate_gene_circuit_with_growth_feedback`、
  `systems_biology.model_protein_dimerization_network`、
  `systems_biology.simulate_protein_signaling_network`、
  `systems_biology.simulate_renin_angiotensin_system_dynamics`。
  它们的唯一用例在 `UPSTREAM_CASES`（直接用 pinned upstream 执行 + 确定性断言），**根本没有
  mirror 参与比较**。`recompute_legacy_receipts.py` 的 class 2 却按「函数名在
  `offline_tools.py` 里没有本地 def」判成 bridge 直通——对 upstream-direct 用例是范畴错误
  （无 mirror 可直通），属误撤。本次给案卷加了 `caseSource`（`mirror`/`upstream`/`mocked`），
  独立性只对 `mirror` 用例生效；upstream 用例仍必须过 `outputSha256` + shape gate，
  且 `parity=null` + `assertion=deterministic`（不再借 `exact` 这个名字）。
  18 条 `assertionMode=exact` 的 upstream 用例里，6 条因 mirror `matrix_coverage=partial`、
  2 条无产物（support_tools）不进 validated；`structural` 的 2 条只算 runnable。
  **这不是放宽**：它们比 mirror parity 更强——执行的是上游本体，不是与自己的包装比。

### 3.4 被重录判下来（不再 validated）的 2 条

`support_tools.clear_captured_plots`（返回 `None`，无产物）、`support_tools.get_captured_plots`
（返回 `[]`，0 行）——都不满足「有产物」形状闸。两者不在注册表 255 条内，因此矩阵
`validated` 不减；收据从 29 → 37 的净变化是 `-2 + 10`。这是「grandfather 的 29 里有 2 条
本来就无产物」的如实记录，不是能力退化。

### 3.5 仍 fail 的 6 条（与评审 C 类一一对应）

| case | 实测 | 缺什么 |
|---|---|---|
| `dependency-pathology-rhod2-cv2` | `AttributeError: 'NoneType' … astype` | `bg.png` / `ctl.png` / `s.png` |
| `dependency-cell-biology-motility-cv2` | `FileNotFoundError: './frames'` | `frames/` |
| `dependency-physiology-adc-nibabel` | `FileNotFoundError: 'dwi.nii.gz'` | NIfTI fixture |
| `pharmacology-pixel-distribution-cv2-fail-closed` | `FileNotFoundError: blot.png` | `blot.png` |
| `pharmacology-find-roi-cv2-fail-closed` | `FileNotFoundError: blot.png` | `blot.png` |
| `synthetic-biology-bifurcation-matplotlib-fail-closed` | `AttributeError: 'list' object has no attribute 'shape'` | 入参形状与签名不符 |

## 4. 顺带修掉一个 shape gate 假阴性

`output_is_valid` 的 `ERROR_OUTPUT_SIGNATURES` 里有裸 `" not found"`，把
`bioengineering.perform_crispr_cas9_genome_editing` 的真实研究日志
（`… Guide 1: Found at position 4 (PAM: Not found)`，1086 bytes）判成错误串。已删掉该裸签名
（已知缺输入错误串都以 `Error:` 开头或命中更具体的短语），并加回归测试
`ErrorSignatureScopeTests`。若保留旧签名，这条会从 validated 掉下来——那是假阴性，不是诚实。

## 5. 剩下的不可复现 / 不可验证项（诚实清单）

1. **6 条 C 类**：缺 fixture / 入参不符，重录后仍 fail（见 §3.5）。
2. **17 条 `mocked` 用例**：只有离线 HTTP 合同证据，按定义永不 validated。
3. **1 条 `passthrough`**（`microbiology.predict_rna_secondary_structure`）：镜像只返回
   `ERROR: ViennaRNA …`，不是产物。
4. **`raises` 70 条**：只证明「缺包时 fail-closed」，不产生产物，永不 validated。
5. **环境边界**：本次是 **baseline 镜像**（87 包，缺 trackpy/pykalman/skimage/statsmodels）。
   在 final 镜像（117 包）上重跑，`dependency_absent` 的一组会变成 `premise_void`，
   `validatedVerifiable` 可能进一步变化；本文件只对 `eff6cc57…` 这个 digest 负责。
6. **未覆盖的上游函数**：146 条工具收据对上 255 条注册工具（142 条进矩阵），差额是
   extension suites / 非注册表工具，与本次重录无关。
7. **`upstream-direct` 的 10 条不是 parity 证据**：它们证明「pinned upstream 能跑出这个
   产物」，不证明「我们的实现与上游一致」——这些工具本来就没有本地实现。下游引用
   `validated` 时必须同时读 `validationKind`。

## 6. 复算命令（任一台有 docker 的机器）

```bash
git checkout <本次 PR>
scripts/record-oracle-receipts-container.sh \
  --image sha256:eff6cc572e897c369c98bbdc760dc208a873110c18a596baff77d0fea185efce \
  --label biomni-oracle:baseline-20261205-44cf1793 \
  --out data/biomni-tools/tool-oracle-receipts.json
python -B services/biomni-worker/recompute_legacy_receipts.py \
  --receipts data/biomni-tools/tool-oracle-receipts.json
node node_modules/tsx/dist/cli.mjs scripts/biomni-tool-matrix.ts
```

断言：`summary.validatedVerifiable == 37`、`validatedMirrorParity == 27`、
`validatedUpstreamDirect == 10`、`oracleReceiptsStale == 0`、每条 validated 收据的
`outputSha256` 为 64 位小写 hex 且 `imageDigest == sha256:eff6cc57…`；
每条 `validationKind=upstream-direct` 的 case 必须 `parity=null`。

# 化学 S1/S2 实施方案（2026-11-25，未落地）

范围：把化学能力从「技能有正文、UI 无渲染、工具跑不了」推进到**能看见、能跑一条**。
S1/S2 都刻意不碰 GPU —— 66 个 `hpcToolId` 属 CH-4，要先改 fail-closed 契约，不在本方案。

---

## S1：表格/网格内分子渲染

### 上游行为（照抄清单，来源 `chunks/9114`）

1. 视图三态：`2D table` / `2D grid` / `3D structure`（3D 缺数据时给 `unavailable3dReason`）。
2. `Structures` 控件：主列单选（`structureField`）+ 附加多选（`structureColumns`）；未指定时按内容嗅探。
3. 渲染走 Indigo WASM：`get_mol(smiles) → is_valid / get_num_atoms / set_new_coords / get_svg_with_highlights({width,height})`，结果按 `${w}x${h}:${smiles}` 缓存。
4. SDF 文件直接读成表：`Name` + props 成列，列数上限 100，溢出给 `omittedColumnCount`；行截断文案 `Showing first N rows. Download file to see all data.`
5. 单元格编辑：`Edit molecule {row+1} in '{col}'` → 两个动作 `Save changes` / `Add as new molecule`；侧栏 `Keep values`（未勾选值不写入）。

### 我方落地路径

| 步 | 文件 | 内容 |
|---|---|---|
| 1 | `src/lib/chem/structure-columns.ts`（新） | 纯函数：`detectStructureColumns(columns, rows)`。判据优先级：列名（`smiles`/`canonical_smiles`/`molblock`/`structure`/`scaffold`/`^r\d+$`）→ 值形态（SMILES 字符集 + 含环闭合/原子，长度 ≤256）。返回 `{primary, extras}`，不做化学解析 |
| 2 | `src/lib/chem/render.ts`（新） | `renderStructureSvg(smiles, {w,h})`：懒加载渲染器，LRU 缓存 key 同上游；失败返回 `null` 由单元格退化为文本（**不允许静默空网格**） |
| 3 | 表格组件 | 视图切换 + `Structures` 下拉 + 单元格按列类型渲染；`data-testid` 用 `structure-columns`/`cell-structure` |
| 4 | 测试 | `tests/chem-structure-columns.test.ts`：只测嗅探与降级（不依赖 WASM）；渲染用注入的 fake renderer |

渲染器选型（需要拍板，二选一）：

- **Ketcher + Indigo standalone**（与上游同款）：懒加载包 ~4.0 MB（1.52 + 2.13 + 0.39，上游实测），API 一致、可直接抄行为；代价是首屏无影响、打开含结构表时一次 4 MB。
- **轻量 smiles-drawer / rdkit-js**：~200 KB 级，画得出来但 Markush/R-group 与高亮不支持，后续 CH-2 编辑器仍要换回 Ketcher。

建议：**S1 用 Ketcher 的 standalone Indigo（只取渲染部分）**，避免两次迁移。

### 验收

- 打开一个含 `smiles` 列的 CSV/SDF：单元格出结构图，不是字符串；滚动 200 行不重算（缓存命中）。
- 列名不匹配但内容是 SMILES：仍能识别，且 `Structures` 下拉可见、可改。
- 无渲染器/解析失败：退回文本 + 一行原因，不出现空白单元格。

---

## S2：rdkit 进 A1 运行沙箱

### 现状（关键事实）

- `services/biomni-worker/docker/worker-tools/requirements-oracle-a-batch.txt:42` **已钉 `rdkit==2025.3.5`**。
- 但 `requirements-oracle-min.txt` 顶部注释明确写：**故意不装 rdkit/torch/sklearn 等**，因为 A1 运行时要与 oracle 镜像区分——「装了会让上游函数成功、镜像抛错，等于拿真结果比错误文本」。
- 所以 S2 不是「加个依赖」，是**改 oracle 语义**：`offline_tools.py` 里那些写着「statsmodels/matplotlib 缺席」的 fail-closed 桩要逐条改判。

### 落地步骤

1. 在 `offline_tools.py` 里挑 3 个**只依赖 rdkit** 的上游函数做真实镜像（建议先 `r_group_decomposition` 链路上的：`sanitize_smiles` / `compute_descriptors` / `scaffold_split`——以 `data/biomni-tools/tool-matrix.json` 的实际函数名为准）。
2. 沙箱镜像加 `rdkit` 层（不要塞进 oracle-min，另开 stack），并在 `docs/biomni-tools/WORKER-IMAGE-*.md` 记录为什么这次允许。
3. `tool-matrix.json` 里对应条目 `runnable/validated` 由 false 翻 true，**同时更新 summary 计数**（该文件是生成物，手工同步计数是既有约定）。
4. 新增测试：同一 SMILES 的 rdkit 输出与上游固定向量比对（沿用 `test_offline_tools.py` 的 oracle vector 风格）。
5. 门禁：`check:parity`、`check-reviewed-ci-coverage.mjs --strict`（新增测试要进 `REVIEWED_TESTS`）。

### 为什么先做这个

22 条化学技能正文已经在了；`r-group-decomposition` 的正文描述的是「SMILES/SDF → 骨架 → R 基团 → SAR」。
只要 rdkit 能跑，这条技能就从「说得对」变成「跑得出」，且不需要 GPU、不需要改对外契约。**投入产出比最高的一步。**

---

## 不做

- `openfold3` / `openfe-plan|run` / `reinvent4` / `chemprop` / `gromacs` / `openmm`（CH-4）：要 GPU 预算 + 契约改写，接进来但跑不动等于又造一次「说了跑不了」。
- 3D structure 视图（CH-3）：依赖 3D 渲染库与坐标文件，排在 S1 之后。

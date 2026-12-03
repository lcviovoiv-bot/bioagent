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
| 2 | `src/lib/chem/render.ts`（新） | `renderStructureSvg(smiles, {w,h})`：懒加载渲染器，LRU 缓存 key 同上游；失败返回 `null` 由单元格退化为文本（**不允许静默空网格**）。**含 `*` 的值一律不出图**（上游 `canRender` 判据：`value && (template===null || !value.includes("*"))`）——`*` 是 Markush 连接点，画出来是悬空键，会误导 |
| 3 | 表格组件 | 视图切换 + `Structures` 下拉 + 单元格按列类型渲染；`data-testid` 用 `structure-columns`/`cell-structure` |
| 4 | 测试 | `tests/chem-structure-columns.test.ts`：只测嗅探与降级（不依赖 WASM）；渲染用注入的 fake renderer |

### 渲染器选型（已定稿 2026-11-25）

**采用 Ketcher + Indigo standalone，与上游同款。**

| 项 | 值 |
|---|---|
| 渲染器 | Ketcher `3.18.0`（Apache-2.0），只用其 Indigo standalone 渲染面 |
| 上游实测体积 | 3 个懒加载 chunk：1.52 MB + 2.13 MB + 0.39 MB ≈ 4.0 MB |
| 加载策略 | **动态 import，仅在表格出现结构列时触发**；首屏零成本 |
| 调用链 | `get_mol(smiles) → is_valid / get_num_atoms / set_new_coords → get_svg_with_highlights({width,height})` |
| 缓存键 | `${width}x${height}:${smiles}`（与上游一致，保证滚动不重算） |

落选方案（记录以便回溯）：

- 轻量 `smiles-drawer` / `rdkit-js`：约 200 KB，画得出平面结构，但 **Markush / R-group 与高亮不支持**，
  CH-2 的单元格结构编辑器最终仍要换回 Ketcher —— 等于两次迁移，且两次行为不一致。

代价与接受理由：含结构表首次打开多一次 ~4 MB 下载；换来 **API 与行为可直接对照上游**，
且 CH-2/CH-3 不需要二次迁移。Ketcher 只取渲染入口，不引入其编辑态依赖，避免把 4 MB 全量塞进主包。

### 验收

- 打开一个含 `smiles` 列的 CSV/SDF：单元格出结构图，不是字符串；滚动 200 行不重算（缓存命中）。
- 列名不匹配但内容是 SMILES：仍能识别，且 `Structures` 下拉可见、可改。
- 无渲染器/解析失败：退回文本 + 一行原因，不出现空白单元格。
- **含 `*` 的值（如 `*c1ccccc1`）必须显示原文，不出图**（对照上游 `canRender`）。
- **表格视图截断、grid 视图按 100/页翻页**，两者文案不同（`Showing first N rows…` vs `Molecules a–b of N · Page i of j`），不要合成一套。

---

## S2：rdkit 进 A1 运行沙箱

### 裁决（2026-11-25 定）：判据改为「对齐上游行为」

`requirements-oracle-min.txt` 顶部注释的原始逻辑是：

> 故意不装 rdkit/torch/sklearn —— 装了会让上游函数成功、镜像抛错，等于拿真结果比错误文本。

这个逻辑成立有**一个隐含前提**：我们的 A1 运行时也不装 rdkit，于是「两边都缺」是一致状态。
一旦判定要跟上游对齐（上游装了 rdkit、化学技能要真能跑），前提就消失 ——
此时正确解不是维持两头都缺，而是**两头都补齐**。

> ⚠️ 执行约束：rdkit 必须**同时**加到 oracle 层与 A1 运行时层。只给 oracle 装，就精确复现了注释里
> 担心的「真结果 vs 错误文本」错配 —— 那是比不装更坏的中间态。两层同批上线，不允许分批。

### 现状（关键事实）

- `services/biomni-worker/docker/worker-tools/requirements-oracle-a-batch.txt:42` **已钉 `rdkit==2025.3.5`**（可直接复用该 pin，不另行选版本）。
- `requirements-oracle-min.txt` 顶部注释明确「故意不装 rdkit」——该注释在两层都补装后需**同步改写成新理由**，否则下一个人会照着旧注释回滚。

### 落地步骤

1. 在 `offline_tools.py` 里挑 3 个**只依赖 rdkit** 的上游函数做真实镜像（建议先 `r_group_decomposition` 链路上的：`sanitize_smiles` / `compute_descriptors` / `scaffold_split`——以 `data/biomni-tools/tool-matrix.json` 的实际函数名为准）。
2. **两层同批**加 `rdkit==2025.3.5`：`requirements-oracle-min.txt` 与 A1 运行时镜像各自的依赖清单，
   使用同一 pin；同一提交内改 `requirements-oracle-min.txt` 的顶部注释（把「故意不装」改为
   「已按 S2 裁决补齐，与运行时同 pin」），并在 `docs/biomni-tools/WORKER-IMAGE-*.md` 记录变更理由与日期。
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

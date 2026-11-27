# 验收记录 · 20261127（分子往返 / 整目录上传与统计 / 课堂任务项目归属 / Swarm 四项）

> 基线：`origin/main = 17806d66`，工作树分支 `wave/acceptance-20261127`。
> 本文件只记录**真跑出来的输出**。没有输出的一律标「未验证 / 只能线上」，不写「应该可以」。

## 0. 复现

```bash
# 单个文件
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 <file>

# 本轮五条一起
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/acceptance-molecule-roundtrip.test.ts \
  tests/acceptance-directory-upload-stats.test.ts \
  tests/acceptance-project-scope.test.ts \
  tests/swarm-select.test.ts \
  tests/swarm-pump.test.ts
# → # tests 74 / # pass 74 / # fail 0

node node_modules/typescript/bin/tsc --noEmit   # → 0 错
node scripts/check-reviewed-ci-coverage.mjs     # → STRUCTURE PASS，pr-verified 8（含本轮 3 条）
```

环境事实（先钉住，避免上一轮遗留的错误结论）：

| 事实 | 证据 |
|---|---|
| `@rdkit/rdkit@2026.9.2`、`ketcher-core/react/standalone@3.18.0` **都已安装**，是 `dependencies` | `node -e` 读 `package.json` + `node_modules` 目录存在 |
| 上一会话留下的 `tests/acceptance-molecule-roundtrip.test.ts` 结论**错误**（称四个包不存在） | 该文件已被整体重写；新文件断言 RDKit `version() = 2026.09.2` |
| Ketcher 编辑器在 Node 下不可用 | `StandaloneStructServiceProvider.createStructService()` 同步抛 `ReferenceError: Worker is not defined`（测试内断言） |
| 产品默认 `locateFile` 在 Node 下指向不存在的文件 | `new URL("@rdkit/rdkit/RDKit_minimal.wasm", import.meta.url)` → `file:///…/.probe/…`，`existsSync = false`（测试内断言）；测试改用 `createRequire(...).resolve()` 注入真实 WASM 路径 |

## 1. 结论表

| # | 验收项 | 结论 | 证据（测试名 + 关键断言值） | 卡点 |
|---|---|---|---|---|
| 1 | 分子往返 `CCO → 保存 → 重开 → CCN → 再保存 → 重开` | **本地通过（转换+存储）；UI 段只能线上** | `CCO 往返：保存 → 重新打开` / `改成 CCN 再保存`：`openMolfile(saveAsMolfile("CCO")) === "CCO"`，`…("CCN") === "CCN"`，原子序列 `["C","C","O"]` / `["C","C","N"]`，CCO molblock 在写 CCN 前后逐字节相同 | 见 §3-A：产品存的是 `.smi`，没有「存 molfile」也没有「附件回编辑器」 |
| 2 | 整目录上传 `研究汇总/` + 回显 + 统计复算 | **本地通过** | `整目录上传：子目录结构随文件一起到达服务端`：落库名 `研究汇总/studies.csv`、`研究汇总/数据说明.txt`；`回显原始数据并独立复算`：`["A/2/1","B/4/1"]`，MD `3.00`，95% CI `1.614–4.386`（未取整 `1.614096–4.385904`） | 无（目录上传已落地） |
| 3 | 课堂任务落到所选项目 | **本地通过** | `带 projectId 新建会话`：`conversation.projectId === P2`，P2 列表可见 / P1 不可见；`未指定项目`：落到最早创建的 `P1`；`别人的 projectId`：404 且不建空会话；已有会话再带 projectId：400 | 无 |
| 4-1 | Swarm：空分数不崩、无胜者 | **本地通过** | `验收：所有成员都没报 score 时不崩、不随机挑人、不重复下一轮`：`reason="no_candidates"`、`bestMemberId=null`、`candidates=0`、`unscored=3`、`decideRepeat → no_selection` | 无（原有用例已覆盖大半，本轮补了「空分数 → 不重复」端到端） |
| 4-2 | `agents_exhausted` 是最后一道闸 | **本地通过** | `验收：agents_exhausted 是最后一道闸`：名额满 + 节点失败 → `round_failed`；名额满 + 无胜者 → `no_selection`；名额满 + 预算尽 → `budget_exhausted`；名额满 + 轮数尽 → `rounds_exhausted`；只有前四者都不触发才 `agents_exhausted` | 无 |
| 4-3 | 断线恢复：重连不重复派发、不丢成员 | **本地通过** | `验收：轮询中断后重连续传`：派发 3 个 → 中断 → 重连后成员数仍 3、id 集合不变、每个模型调用恰好一次（`fit#0/#1/#2`）、每人恰好一条答案、`resumed.steps` 无第二次 `dispatch` | 无 |
| 4-4 | 报告引用的成员结果来自 `payload.source="swarm_member"` | **本地通过** | `验收：汇总报告引用…`：每个成员恰好一条 assistant 消息且 `payload.source="swarm_member"`、`payload.memberId` 对得上；报告正文含消息里的 `ALPHA-RESULT`/`BETA-RESULT` 与 `TP53`、节点 `gene、pathway`；写一条 `source="synthesis_note"` 的诱饵后 `listAllMembers` 仍返回原答案 | 无 |

## 2. 逐条证据（关键数值）

### 验收 1 — 分子往返

- `RDKit 在 Node 下可用`：`version() = 2026.09.2`，`get_mol("CCO")` 有效、3 个原子。
- 保存路径与 `MoleculeDialog.tsx:39-53` 对齐：`get_mol(molfile, '{"removeHs":true}') → is_valid() / get_num_atoms() → has_coords()/set_new_coords() → get_smiles()`。
- molfile 由同一 WASM 的 `get_molblock()` 生成（V2000，断言第 4 行含 `V2000`），等价于 Ketcher `getMolfile("v2000")` 的产物形状。
- 往返：`CCO → molfile → "CCO"`；`CCN → molfile → "CCN"`；保存→打开→再保存→再打开仍不漂移。
- 附件：真实 `POST /api/files` 上传 `.smi`、`GET /api/files/[...path]` 读回；两个附件 `id`/`relPath` 不同，CCO 读回仍是 `CCO\n`。

### 验收 2 — 整目录上传 + 统计

- 上传链路：`uploadFiles()`（`src/lib/uploads/client.ts:232`）→ `File.webkitRelativePath` 写入 `relativePath`（`client.ts:71`）→ `POST /api/files`（`src/app/api/files/route.ts:50` 接收）→ `saveDirectUpload`（`src/lib/uploads/session.ts:455`）。
- 目录选择控件确实设了 `webkitdirectory`（`src/components/workbench/ComposerAddMenu.tsx:132`），`FilesView` 传 `projectId/folderId`（`src/components/workbench/biomni/FilesView.tsx:232`）。
- 表结构（由目标值反推并验证可证伪）：`study,md,se`，两行 `A,2,1`、`B,4,1`。
  - 逆方差固定效应：权重 `1/se² = 1,1` → 合并 MD `= 3.00`；`SE = 1/√2`；`z = 1.9599639845` → CI `1.614096–4.385904`，取三位即 `1.614–4.386`。
  - 证伪：把 B 的 `se` 改成 2，MD 与 CI 都不再等于上述值（测试内断言）。
- 同名文件两个子目录：`研究汇总/a/notes.txt` 与 `研究汇总/b/notes.txt` 内容相同，仍产生两行、不同 `id`、不同 `relPath`、相同 `sha256`，各自读回正确。

### 验收 3 — 项目归属

- 新建：`POST /api/chat {query, projectId:P2}` → `prisma.conversation.projectId === P2`；`GET /api/conversations?projectId=P2` 含该会话，`?projectId=P1` 不含。
- 默认：不带 `projectId` → `projectId === P1`（`ensureProject` 按 `createdAt asc` 取最早，`src/lib/hpc/jobs.ts:177-180`）。
- 越权：别的用户的项目 → `404 {error:"project_not_found"}`，会话计数不变。
- 已有会话：再发消息仍为 P2；带 `projectId` → `400 {error:"invalid projectId"}`（`src/app/api/chat/route.ts:85-87`）。

### 验收 4 — Swarm

- 闸门顺序（`src/lib/agent/swarm/select.ts:356-411`）：预算 → 轮数 → 节点失败 → 无胜者 → `repeat_if` 缺失/不可解析/指标不匹配/不成立 → 名额。本轮测试把「失败/无胜者 排在名额之前」补成了显式断言。
- 断线：pump 是「读状态 → 决策 → 写」的短步进，重连只带 `swarmId/userId`；`maxSteps=1` 三次调用模拟中断后续传。
- 报告来源：`store.listAllMembers` 经 `loadMemberSessionResults`（`src/lib/agent/swarm/prisma-store.ts:149-155`）只认 `readMemberSessionResult` 里 `payload.source === "swarm_member"` 的消息（`src/lib/agent/swarm/member-session.ts:133`）；诱饵消息被忽略。

## 3. 报告声称「已完成」但实际没落地的部分

### A. 「保存为 molfile」不成立 —— 实际保存的是 `.smi`

- `src/components/workbench/MoleculeDialog.tsx:52-53`：
  ```ts
  const name = "molecule-" + crypto.randomUUID().slice(0, 8) + ".smi";
  const file = new File([smiles + "\n"], name, { type: "chemical/x-daylight-smiles" });
  ```
  编辑器把结构转成 **SMILES**，附件是 `.smi`；molfile 只是中间量。
- `.mol` 也不在上传白名单：`POST /api/files` 上传 `.mol` 返回 `400 首期扩展名受限`（测试内断言）。
- 因此「CCO → 保存为 molfile → 重新打开附件能还原」这个**原始判据在实现里不存在**。本轮验的是它的等价核心（RDKit 的 molfile↔SMILES 往返 + `.smi` 字节往返），并在此明确标注差异。

### B. 「重新打开附件能还原（回到编辑器）」没有实现路径

- 全仓库 `.smi` 只出现在 `MoleculeDialog.tsx:52`（另有 skills 文案），**没有任何**「从附件读回 SMILES 再打开 MoleculeDialog」的入口；`FilesView` 预览没有 `.smi` 分支。
- 所以浏览器里「点开附件看到 CCO 结构」这一段**未实现、未验证**。本轮只证明了存储与转换正确。

### C. 统计不是产品能力，只是验收脚本的独立复算

- `src/` 下没有逆方差/固定效应/合并效应量模块（全仓搜 `inverse-variance|fixed-effect|meta-analysis|逆方差` 无产品实现）。
- 因此「MD=3.00、95% CI 1.614–4.386」是**测试独立复算**的结果，不是产品按钮算出来的。若报告把它写成「平台已支持 meta 分析」，那是过度声明。

## 4. 只能线上 / 浏览器验证的部分（本轮无本地证据）

| 项 | 为什么本地不行 |
|---|---|
| Ketcher `getMolfile("v2000")` 的真实输出形状 | `ketcher-standalone` 需要 `Worker`，Node 下同步抛 `ReferenceError`；`MoleculeDialog` 是 `"use client"` 且 `import "ketcher-react/dist/index.css"`，Node 不可导入 |
| 画布上画 CCO → 点添加 → 再点开附件看到结构 | 依赖上面的编辑器与浏览器渲染；且 §3-B 的读回入口根本不存在 |
| 真实文件选择器的 `webkitRelativePath` | 本测试用 `Object.defineProperty` 复刻浏览器的属性值；属性名与语义来自规范，但「真实 picker 一定填这个字段」只能在浏览器里确认 |
| 线上 RDKit WASM 的 `locateFile` 重写 | 本地用 `createRequire` 注入路径；Next 打包对 `@rdkit/rdkit/RDKit_minimal.wasm` 的重写只能线上构建验证 |

## 5. 本轮是否发现产品 bug

- **没有发现会在正常路径上出错的产品 bug**；`tsc --noEmit` 0 错，五条测试 74/74 通过。
- 发现的是**声明与实现不一致**（§3-A/B）和**能力边界**（§3-C、§4），已按 `file:line` 记录，按要求未修改产品代码。

## 6. 改动清单（仅测试 / 登记 / 文档）

- 重写：`tests/acceptance-molecule-roundtrip.test.ts`
- 新增：`tests/acceptance-directory-upload-stats.test.ts`
- 新增：`tests/acceptance-project-scope.test.ts`
- 追加用例：`tests/swarm-select.test.ts`（+2）、`tests/swarm-pump.test.ts`（+2）
- 登记：`.github/workflows/ci.yml`（1 个 PR 步骤）、`scripts/check-reviewed-ci-coverage.mjs`（3 条 `merged`）
- 本文件：`docs/biomni-parity/ACCEPTANCE-20261127.md`

产品代码未改；未执行 `git add/commit/merge/push`。

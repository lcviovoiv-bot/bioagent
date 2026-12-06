# Biomni vs BioAgent：同一 airway 任务的差距归因（2026-12-06）

> 对比对象
> - Biomni Lab：`proj_8c9b116ac5` / `sess_e3609b1f1276`（Data Analysis Review，5m19s，约 35 步）
> - BioAgent：`cmxb8e9v60pvs12dq1bgfm7ob`（同一 airway 数据集、同一 DESeq2 分析目标）
> - 代码准据：`D:/bioagent-fix/repo`（main=b6d7ef75）

## 一、结论先说

差距**不在分析算法**，在**交付物收集与站点展示契约**。

BioAgent 的分析链比 Biomni 首版更严谨（Biomni 首版取错系数，产出 266 个假差异基因后自查重跑）。真正的差距是：

| # | 差距 | 性质 | 代码根因 |
|---|---|---|---|
| 1 | 结果面板只显示 8 个文件，且全是图；12 个表格被标「未生成」 | **P0 缺陷** | `kernel-artifacts.ts:25` 单一上限 8 + `:171` 图片优先 + `:272` 全局截断 + `:327` 误标逻辑 |
| 2 | 登录后落到 `/new`，回不到原任务深链 | **P0 缺陷** | `BiomniShell.tsx:364`、`FilesView.tsx:168` 跳登录不带 `next` |
| 3 | 侧栏显示「还没有任务」，历史任务不可见 | **P0 缺陷（前端）** | 待定：`ProjectTasksView.tsx` `filtered` / `tasks.ts` awaiting 判定 |
| 4 | `dds_object.rds`（9.9MB）永远不收 | **P1 缺陷** | `ARTIFACT_EXTENSIONS` 缺 `.rds` |
| 5 | 缺计划审核卡（Approved 卡）、缺 6 项待办清单、缺 trace 折叠 | **P2 展示差异** | 产品层未实现对应区块 |
| 6 | KEGG down 27 vs Biomni 25 | **非缺陷** | KEGG 在线库版本/时间差异 |

## 二、分析结果对比（数值级）

| 指标 | Biomni（修正后） | BioAgent | 判定 |
|---|---|---|---|
| 设计式 | `~ celltype + group` | `~ celltype + group` | 一致 |
| 系数取值 | 首版 `resultsNames(dds)[2]`（错）→ 修为按名取 | 一开始就按名匹配 `group_treated_vs_control` | **BioAgent 更稳** |
| 基因过滤 | rowSums≥10，22369/63677 | rowSums≥10，22369/64102 | 全量基数略差（63677 vs 64102），过滤后一致 |
| 显著 DE（交付口径） | 823（454↑/369↓） | 823（454↑/369↓） | **完全一致** |
| padj<0.05 不限 FC | Biomni 报告写 1018（口径混用） | 4000（run_info 明确三分口径） | **BioAgent 更准确** |
| MLE 口径交叉核对 | 未单列 | 1018，且 `lfc_used_for_calling=shrunk` 落盘 | BioAgent 可审计 |
| 科学门控 | 人工自查 Y 染色体基因后重跑 | `science_gates.R` 强制 4/4 marker + Y 基因 0，失败即 stop | **BioAgent 制度化** |
| GO up / down | 报告 119/369（不可复算）；实文件 38/338 | 38/338（`wc -l` 可验） | BioAgent 数字可复算 |
| KEGG up / down | 3 / 25 | 3 / 27 | 库版本差异，非缺陷 |
| 交付文件 | 32 个，全部可见 | 磁盘 30 个，面板只见 8 个 | **差距 1 的表现** |

Top 基因两侧高度一致（ALOX15B、ZBTB16、STEAP4、ANGPTL7 上调；MCHR1、CYP24A1、VCAM1 下调；FKBP5/DUSP1/TSC22D3 强阳性、SGK1 padj<0.05 但 shrunk LFC=0.52<1），说明**生物学结论等价**。

## 三、代码级归因（根因 1）

`src/lib/agent/biomni/kernel-artifacts.ts`

```ts
const MAX_ARTIFACTS_PER_TURN = 8;                    // L25 单一上限
function rank(entry) { return isImage(entry) ? 0 : 1; } // L171 图片优先
entries.sort((a,b) => rank(a)-rank(b) || b.mtimeMs-a.mtimeMs);
for (const entry of entries.slice(0, MAX_ARTIFACTS_PER_TURN)) // L272 截断
```

一次 run 产出 = 1 张 `de_summary.png` + 8 张 dotplot + 12 个表格/日志 + 4 组主图 → 排序后前 8 名全是图
→ 表格全部落选 → `formatKernelResultSection`（L327）把回复里提到但未注册的名字追加 `（未生成）`
→ **磁盘上真实存在、且模型已经报出的文件被平台标成"未生成"**，这是最伤信任的一环。

修复方向：分类配额（plots / outputs 各自独立上限）+ 类内 mtime 倒序 + `.rds` 入白名单 + 「存在但跳过」名单回传给格式化函数，禁止误标。

## 四、代码级归因（根因 2）

```ts
if (meRes.status === 401) { router.replace("/login"); return; }  // BiomniShell.tsx:364
```

`login-panel.tsx` 本来支持 `?next=` 且带 `safeNextPath()` 同源校验，只是调用方没传 → 深链丢失、登录后落 `/new`。
修复：抽 `loginHrefWithNext()`（复用 safeNextPath 口径），三处调用点共用；signOut 保持不带 next。

## 五、代码级归因（根因 3）

真实浏览器实测：
- `GET /api/conversations` → 200，完整返回含 `cmxb8e9v60pvs12dq1bgfm7ob` 的历史任务
- `GET /workbench/t/cmxb8e9v60pvs12dq1bgfm7ob` → 正常渲染任务内容
- 同页侧栏 → 「等待输入 0」「还没有任务。」

**数据没丢，是侧栏没渲染。** 因此先前怀疑的「`upsertPrismaUserByPhone` 身份脱钩导致历史不可见」被证伪（至少不是本次现象的原因），不应做写库式身份合并。

## 六、修复清单（对应并行任务）

| 任务 | 内容 | 优先级 | 验收 |
|---|---|---|---|
| T1 | 分类配额 + `.rds` 白名单 + 「未生成」判定修正 | P0 | 30 个产物全部注册；表格不再出现 `（未生成）` |
| T2 | 401 深链回跳（`loginHrefWithNext`） | P0 | `/workbench/t/<id>` → `/login?next=...` → 登录后回原任务 |
| T3 | 侧栏历史可见性（先诊断后修） | P0 | 侧栏列出历史任务，不再空白 |
| T4 | 展示层补齐（计划审核卡 / 待办清单 / trace 折叠） | P2 | 与 Biomni 页面区块对齐 |

## 七、一句话给决策者

> BioAgent 的"科学"部分已经跑赢 Biomni，输在"把结果交给用户"的最后 100 米：
> 一个写死的 `8` 让 30 个交付物只剩 8 张图，还把 12 张真表标成"未生成"。

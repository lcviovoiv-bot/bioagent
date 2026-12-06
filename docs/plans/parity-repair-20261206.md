# BioAgent「结果与站点展示对齐」修复方案（parity-repair-20261206）

- 仓库：`D:/bioagent-fix/repo`（Next.js 15 + React + Prisma/SQLite + TypeScript），`main = b6d7ef75`
- 范围：只修「本轮结果收集 / 登录深链 / 历史任务可见性」三条链路
- 硬约束：最小变更；不动 `upstream/`、`deploy/`、`prisma/schema.prisma`；不破坏 `npm test`
- 技术选型：**0 新增依赖、0 新路由、0 数据库迁移**。只用仓库已有的 Node `node:test` 测试夹具（`tests/result-dock-files.test.ts` 的临时库模式）与既有 i18n 机制。

## 0. 修订记录（文档 ↔ 代码一致性）

| 版本 | 日期 | 改动 | 原因 |
|---|---|---|---|
| v1 | 2026-12-06 | 初版方案（`maxOutputs 20 / maxPlots 10 / maxTotal 28`；`unregistered` 两类原因） | 立项评审 |
| v2 | 2026-12-06 | ① §2.1.1 配额冻结为 **`maxTotal 40 / maxPlots 24 / maxOutputs 40`**（`maxPriority 12`、`minPlots 4` 不变）；② §2.1.2 补全 `unregistered[].reason` **6 项词表**并说明 `registered-earlier` 的用途；③ §2.1.1 / §2.1.2 明确 `minPlots` 的边界；④ §2.1.3–§2.1.4 对齐「正文只取 `reason !== "registered-earlier"`」；⑤ §4 T1 判据去掉 23/28；⑥ §8 回填实测验收 | v1 的 20/10/28 在真实 run 上只能收 23 个（丢 7 张图），与「对齐 Biomni 面板 32 个文件全量可见」的产品目标冲突；另一并消除文档与工程实现的词表/边界差异 |
| v3 | 2026-12-06 | ① §0/§2.1.1/§2.1.2/§4 四处把 `minPlots` 从「**声明式下界**（40 表时可零图）」改为按实现描述（本轮有图时表最多吃 `maxTotal - minPlots = 36`，剩余名额强制留给图；本轮无图时 `plotFloor = 0` 不生效）；② §2.1.1 增补 `plotFloor / outputCap` 计算式（算法第 2 步上限由 `maxOutputs` 改为 `outputCap`）；③ §2.1.1 `maxOutputs`/`maxTotal` 行的极端数字改为 **36 表 + 4 图**（有图）/ **40 表 + 0 图**（无图）；④ §4 T1 判据 2 改为这两个场景并删掉反向指导 | **第三次裁定以实现为准**：`src/lib/agent/biomni/artifact-quota.ts` 的 `plotFloor` 在 `plots.length > 0` 时生效。v2 的「声明式下界/可零图」照抄会让人写出**必然红**的断言（40 表 + 17 图实际是 36 表 + 4 图），文档必须与代码对齐而不是反之 |
| **v4（当前）** | 2026-12-06 | ① 措辞校准：`minPlots` 的定性从「硬保障」改为「**名额预留（硬预留）**」，并在 §2.1.1 显式写「它约束的是**表的上限**、不是**图的下限**；图实际数量 = `min(候选图数, maxPlots 余量, 总量余量)`」，`maxTotal` 行同步删掉「图至少 4 张」；② §2.1.1 常量块后补一段注释：**刻意不用 `as const`**（与实现逐字一致），并说明数值冻结由 QA `deepEqual` 负责 | 「硬保障」容易被读成「图必须凑够 4 张」，会让下一个人写出方向相反的断言；`as const` 只在冻结文本里出现，文档与实现都已是显式类型注解，补注释是为了防止有人拿冻结文本回头改代码 |

> 阅读顺序建议：先看 §2.0 目标与 §2.1.1 冻结数值，再看 §4 任务判据与 §8 验收结论；§1 根因表保留初版复核证据（含根因 3 的机理修正说明）。

---

## 1. 根因复核表

| # | 结论 | 证据（file:line） | 备注 |
|---|------|------------------|------|
| 1 本轮结果只收 8 个且被图片挤满 → 表格全丢并被谎报「未生成」 | **CONFIRM** | `src/lib/agent/biomni/kernel-artifacts.ts:25` `MAX_ARTIFACTS_PER_TURN = 8`；`:171-173` `rank()` 图片=0/非图=1；`:270` `entries.sort(rank, mtime)`；`:272` `entries.slice(0, MAX_ARTIFACTS_PER_TURN)` 全局单池截断；`:339-345` `missing = mentioned - actual - excluded` → `（未生成）`；调用方 `src/lib/agent/engine.ts:826`、`:853-863` | 一次 run 30 个文件（13 表/日志/rds + 17 图）→ 排序后前 8 个全是图，13 个表格一个都不会被 `registerArtifact`，随后 `formatKernelResultSection` 把模型提到的表判成「未生成」。两处都成立，且互相放大：**少收 → 谎报**。 |
| 2 401 跳登录丢 next 深链 → 登录后落 `/new` | **CONFIRM** | `src/components/workbench/biomni/BiomniShell.tsx:364` `router.replace("/login")`（`meRes.status === 401` 分支）；`src/components/workbench/biomni/FilesView.tsx:168-170` 同；对照正确实现 `BiomniShell.tsx:938`（signOut，不得改）；登录端已支持 next：`src/components/auth/login-panel.tsx:25-30` `safeNextPath()`、`:178-180` / `:285-288`；`src/app/login/password/page.tsx:13-18`（第三份重复实现）、`:52-54` | 调用方不传 next，登录端拿到 `null` → `router.replace("/new")`。同一个 `safeNextPath` 在仓库里被复制了 **3 份**（login-panel ×1 被 2 处调用、password 页 ×1），说明缺一个共享模块。 |
| 3 新登录后历史任务「查不到」 | **CONFIRM（但机理与最初怀疑不同：不是持久化丢失，也不是身份脱钩）** | 见 §2.3 两条独立机理 M1/M2 | 后端口径本身是好的：`src/lib/workbench/tasks.ts:204` `done = answered && !stillRunning`（历史任务必然 `done:true`）；`BiomniShell.tsx:216` `doneCollapsed` 默认 `true`；`BiomniShell.tsx:1265-1268` 「等待输入」空态文案 = `sidebar.noTasks`。 |
| 3-M1 侧栏「看起来没有任务」 | **CONFIRM** | `BiomniShell.tsx:216` `const [doneCollapsed, setDoneCollapsed] = useState(capturedDoneCollapsed ?? true)`；`:612-613` `awaitingTasks/doneTasks` 二分；`:1265-1271` `ungroupedAwaiting.length === 0 → t("sidebar.noTasks")`；`:1274-1296` 已完成区默认 `!doneCollapsed === false` → **不渲染任何行**，只剩一条 `h-px` 分隔线 + 12px 折叠箭头 | 全新登录后所有历史任务都是 `done:true` → 「等待输入」计数 0 → 打印「还没有任务，开始一次分析就会出现在这里。」，而任务其实全在折叠的分隔线后面。**UI 在说谎**。 |
| 3-M2 项目任务页空态 | **CONFIRM（条件性）** | `src/components/workbench/biomni/ProjectTasksView.tsx:69` `setTasks((data.tasks \|\| []).filter((task) => task.projectId === projectId))`；服务端有意带回 `projectId = null` 的本人快速任务：`src/lib/workbench/tasks.ts:266-275`（注释明写「硬过滤会让这些会话从侧栏永久消失」） | 服务端故意多给的行，被客户端二次过滤丢掉 → `filtered.length === 0` → 「还没有任务。」。另：`:70-75` 把任何异常都变成 `setTasks([])`，而 `:132` 的错误提示与 `:138` 的空态**同时**显示，读起来就是「没数据」。 |
| 3-身份 `upsertPrismaUserByPhone` 脱钩 | **REFUTE（本次无需改动）** | `src/lib/control/session-user.ts:19-34`（同 phone 既有 Prisma 用户直接复用）、`:66-87` `requireLinkedUser`（本机会话优先）；实测 `/api/conversations` 200 且含 `cmxb8e9v60pvs12dq1bgfm7ob`；**补充实测**：在临时 sqlite 夹具上直接跑 `listWorkbenchTasksForViewer`，不带 `projectId` 与带 `projectId` 两种查询都返回该快速任务、且都是 `done: true`（见 §8 T3-2） | 若真脱钩，`/api/conversations`、`/api/projects/{id}`、`/workbench/t/[id]` 会同时拿不到数据；实测三者都正常 → 身份链没断，**持久化丢失也被同一实验证伪**。不要动写库逻辑（破坏面大、收益为 0）。遗留隐患另立 P2 待办，见 §7。 |
| 4 `.rds` 不在白名单 | **CONFIRM** | `kernel-artifacts.ts:26-29` `ARTIFACT_EXTENSIONS` 无 `.rds`；`:130-150` `mimeFor()` 无 `.rds` 分支；`:301` `MENTIONED_FILE_RE` 扩展名列表同样无 `rds` | 9.9MB < `MAX_ARTIFACT_BYTES = 25MB`（`:24`）→ 加白名单即可收；同时要补 mime 与「点名识别」正则，否则模型提到 `dds_object.rds` 时连检测都检测不到。 |

> 复核结论：4 个根因全部成立，无一条需要推翻。唯一需要修正的是根因 3 的**机理**（原怀疑「后端丢失/身份脱钩」→ 实际是「前端折叠 + 前端二次过滤」）。

---

## 2. 修复方案（最小改动）

### 2.0 总体目标（验收口径）

1. 一轮真实 run 的 **13 个表格/日志/数据文件（含 `.rds`）+ 17 张图全部登记**：`maxOutputs 40 / maxPlots 24 / maxTotal 40` 下，30 个候选**一个不丢**（对齐 Biomni 面板的 32 个文件可见）；只有内核工作目录失控时才由 `maxTotal` 兜底裁剪。
2. 结果区文案**只以「已登记 ∪ 磁盘存在」为事实基准**：磁盘上存在的文件永远不标「未生成」；被配额截掉的明确标「已生成，本轮未纳入结果区」。
3. 401 → 登录 → **回到原深链**（含 query）。
4. 全新登录后，侧栏与项目任务页不再出现「没有任务」的假象。

---

### 2.1 结果收集：分类配额 + 点名保留位 + 未登记回传

#### 2.1.1 新增纯函数模块 `src/lib/agent/biomni/artifact-quota.ts`

把「选哪些文件」从「下载/落库」里剥出来，**纯函数、无 fs/网络**，这样配额规则可以被单测穷举（现有 `result-dock-files.test.ts` 用的是真 HTTP 假内核，跑配额组合太重）。

```ts
/** 一个候选结果文件（内核工作目录里本轮新增/改写的文件）。 */
export type ArtifactCandidate = {
  /** 内核侧的绝对/相对路径，仅用于分类与日志；不落库、不出现在用户可见文案里。 */
  path: string;
  size: number;
  mtimeMs: number;
};

export type ArtifactQuotaLimits = {
  /** 单轮登记总数上限（兜底）。 */
  maxTotal: number;
  /** 图（plot）类上限。 */
  maxPlots: number;
  /** 表/日志/数据（output）类上限。 */
  maxOutputs: number;
  /** 「模型在回复里点名」的保留位数。 */
  maxPriority: number;
  /** 图位预留（硬预留）：本轮候选里**有图**时生效，表格类最多吃到 `maxTotal - minPlots`。 */
  minPlots: number;
};

export const ARTIFACT_QUOTA_LIMITS: ArtifactQuotaLimits = {
  maxTotal: 40,
  maxPlots: 24,
  maxOutputs: 40,
  maxPriority: 12,
  minPlots: 4,
};
/**
 * 刻意**不加 `as const`**（与实现逐字一致）。理由：`as const` 会把 5 个数值收窄成
 * 字面量类型，「配额表是可配置项 / 可被 `Partial<ArtifactQuotaLimits>` 覆盖」这件事
 * 在类型上反而更僵；数值冻结由 QA 的 `deepEqual` 五个值负责，不靠类型字面量。
 * 若后续有人拿「冻结文本写了 as const」来改这一行，先读这段。
 */

/**
 * 纯函数内部的落选原因：只用于日志/测试断言的粒度区分，
 * 对外结构 `KernelUnregisteredArtifact` 里统一呈现为 "exists-not-registered"。
 */
export type ArtifactSkipReason = "quota" | "priority-dropped";

export type ArtifactSelection = {
  selected: ArtifactCandidate[];
  skipped: Array<ArtifactCandidate & { reason: ArtifactSkipReason }>;
};

export function isPlotPath(path: string): boolean;   // 复用 IMAGE_EXTENSIONS 口径
export function selectArtifactsForTurn(input: {
  candidates: readonly ArtifactCandidate[];
  /** 模型回复里点名的文件名（小写），按出现顺序。 */
  priorityNames?: readonly string[];
  limits?: Partial<ArtifactQuotaLimits>;
}): ArtifactSelection;
```

**配额数值与理由（回答「分类配额、类内排序、总量兜底」）**

> ⚠️ **本档为修订后的冻结值（决策记录，2026-12-06 二次评审）**：初版按「控制库体积」推的是 `maxOutputs 20 / maxPlots 10 / maxTotal 28`，在本次真实 run 上只能落 `13 表 + 10 图 = 23`，**会丢掉 7 张图**；而 Biomni 同任务面板显示 32 个文件，用户诉求是「结果全量可见」。30 个候选 ≤ `maxTotal 40`、17 张图 ≤ `maxPlots 24`，这一档必须全收，极端 run 才由 `maxTotal` 兜底。**取舍方向从「省空间」改为「对齐上游面板」**，理由是一次 run 的产物体积（最坏 ~100MB 量级，见 `MAX_ARTIFACT_TOTAL_BYTES = 96MB`）远小于「用户看不到自己刚跑出来的图」这一损失。

| 项 | 值 | 理由 |
|---|---|---|
| `maxOutputs` | **40** | 实测一轮 13 个（`de_calls/de_summary/deseq2_results/deseq2_results_shrunk/normalized_counts/vst_counts/significant_up/significant_down/GO_BP_up/GO_BP_down/KEGG_up/KEGG_down/run_info`）+ `dds_object.rds`。取到 40 是因为**表格是科研结果的主体，任何一张表被截断都等于结果缺失**；但**本轮有图时实际表上限被 `minPlots` 压到 36**（见下一行 `minPlots`），即「表多的时候让 4 个位置给图」而不是「表让位给所有图」。旧的 `rank()` 把图排前面正好相反。 |
| `maxPlots` | **24** | 实测 17 个图文件，成对出现 PNG + SVG（`dotplot_GO.png/.svg`、`pca`、`ma_plot`、`volcano`、`dispersion`、`de_summary`）。24 吃得下 17 张 + 余量，对齐 Biomni 面板的「32 个文件全量可见」；不再靠「只留每类一张」来省空间。 |
| `maxTotal` | **40** | 唯一硬兜底。真实 run（13 outputs + 17 plots = 30）**全部通过**；极端 run 才被裁：**有图时**表最多吃到 `maxTotal - minPlots = 36`，**并为图预留 4 个名额**（图实际进几张 = `min(候选图数, maxPlots 余量, 总量余量)`，可能少于 4 —— 预留的是「位置」，不是「必须凑够 4 张」，如 45 表 + 10 图 → 36 表 + 4 图，40 表 + 17 图 → 同样 36 表 + 4 图）；**无图时**表才吃满 40（50 表 + 0 图 → 40 表 + 0 图）。兜底只防「内核工作目录失控（几百个中间文件）」，不参与日常取舍。 |
| `maxPriority` | **12** | 模型点名的文件最多保留 12 个，防止模型在回复里罗列全部文件名把配额吃光。此值未随本次修订调整：它限的是「回复噪声」，与体积无关。 |
| `minPlots` | **4** | **名额预留（硬预留），不是「图要凑够 N 张」的配额**：只要本轮候选里**确实有图**，就先替图占住 `minPlots` 个位置 —— 表格类因此最多吃到 `maxTotal - minPlots = 36`，剩余名额强制留给图（`plotFloor = plots.length > 0 ? min(minPlots, maxPlots) : 0`）。**它约束的是「表的上限」，不是「图的下限」**：图实际数量仍由 `min(候选图数, maxPlots 余量, 总量余量)` 决定。效果：`40 表 + 17 图`、`45 表 + 10 图` 都是 **36 表 + 4 图**；本轮**没有图**时 `plotFloor = 0`，预留不生效（`50 表 + 0 图 → 40 表`）；正常 run（13 表 + 17 图）两类上限都没触，30 个全收。设计意图：图是用户第一眼要找的东西，也是本次缺陷里最先被挤掉的受害者，所以宁可少收 4 张表也不许结果区「一张图都没有」。写断言请用这三个场景（36+4 / 36+4 / 40+0），**不要**写「至少 4 张图」（那是把预留读成下限），也不要写「40 表 0 图」（有图时那是不成立的）。 |

**类内排序（确定性，三键全序）**

```ts
entries.sort((a, b) => b.mtimeMs - a.mtimeMs || b.size - a.size || a.path.localeCompare(b.path));
```
- 只用 `mtimeMs` 不够：内核批量写文件时 mtime 同毫秒是常态，`Array.prototype.sort` 稳定但在**不同候选集**上顺序会漂移，导致「同样的 run 两次收到不同子集」。补 `size` 与 `path` 让结果唯一。
- 不走 V8 的隐式字符串排序（`localeCompare` 在 CI 与线上 ICU 一致；这里只用于纯 ASCII basename，风险可忽略）。

**「模型点名的文件」是否额外保留位？—— 是，且不占类别配额之外**（回答必答问题）
1. 先取 `priority`：`candidates` 中 basename（小写）∈ `priorityNames` 的条目，按 `priorityNames` 出现顺序取前 `maxPriority` 个，直接进 `selected`（各自计入 plot/output 分类计数）。
2. 补表：**上限是 `outputCap`，不是 `maxOutputs`** —— 先算图位下界再算表容量（类内 mtime 倒序）：
   ```ts
   const plotFloor = plots.length > 0 ? Math.min(limits.minPlots, limits.maxPlots) : 0;
   const outputCap = Math.max(0, Math.min(limits.maxOutputs, limits.maxTotal - plotFloor));
   // 步骤 2 补表时以 outputCap 为上限；步骤 3 补图以 plotRoom = min(maxPlots 余量, maxTotal 余量) 为上限
   ```
3. 补图：`plotRoom = min(max(0, maxPlots - 已选图数), max(0, maxTotal - selected.length))`。上一步已替图留出 `plotFloor` 个位置，所以「只剩表、一张图都没有」不会再发生；硬约束图数量的仍然是 `maxPlots` 与总量余量。
4. 落选者进 `skipped`，`reason = "quota"`（被点名但超出 `maxPriority` 的记 `"priority-dropped"`，便于日志区分）。落选条目在 `KernelUnregisteredArtifact` 里统一呈现为 `"exists-not-registered"` —— 对外只有一套词表（见 §2.1.2），避免纯函数内部粒度泄漏到用户可见结构。

点名匹配只做 **basename 精确匹配（不忽略扩展名、不做模糊匹配）**：模型写 `results/deseq2_results.csv` 时 `basename` 能命中；写 `deseq2_results` 则不命中——宁可不保留，也不要模糊匹配把 `GO_BP_up.csv` 和 `GO_BP_down.csv` 混淆。

#### 2.1.2 改 `src/lib/agent/biomni/kernel-artifacts.ts`

```ts
// 常量：白名单 + 配额
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;         // 不变
/** 单轮下载总字节预算：内核一次性写几十个文件时，避免把 blob 与带宽打满。
 *  冻结配额（≤40 文件）下这是最后一道闸，先于它生效的是分类/总数配额。 */
const MAX_ARTIFACT_TOTAL_BYTES = 96 * 1024 * 1024;
const ARTIFACT_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".pdf",
  ".csv", ".tsv", ".json", ".md", ".txt", ".html", ".xlsx", ".zip",
  ".rds",                                            // 新增（P0）
]);
const MENTIONED_FILE_RE = /...\.(?:png|jpe?g|svg|webp|gif|pdf|csv|tsv|json|md|txt|html|xlsx|zip|rds))(?![\/\p{L}\p{N}])/giu;

// mimeFor(): 新增 case ".rds": return "application/octet-stream";

/** 本轮存在、但没进结果区的文件。词表 6 项，冻结实现（工程侧已按此落地）。 */
export type KernelUnregisteredArtifact = {
  name: string;
  /**
   * - "exists-not-registered"：磁盘上有，但本轮没登记（通用兜底，含配额截断）。
   * - "too-large"：超过 `MAX_ARTIFACT_BYTES`（25MB），不进结果区。
   * - "unsupported"：扩展名不在 `ARTIFACT_EXTENSIONS` 里，不登记（如 `.ipynb`、`.h5ad`）。
   * - "download-failed"：内核 `/kernel/file` 取字节失败（超时/非 2xx/空体）。
   * - "register-failed"：`registerPublishedFile` 落库或写 blob 失败。
   * - "registered-earlier"：磁盘上有，且本会话更早的某一轮**已经登记过**（本轮未改写）。
   *   **只用于压制「未生成」，不进正文**（engine 侧已按 `reason !== "registered-earlier"`
   *   过滤后再传给 `formatKernelResultSection`）——否则同一份文件会在每一轮结果区里重复出行。
   */
  reason:
    | "exists-not-registered"
    | "too-large"
    | "unsupported"
    | "download-failed"
    | "register-failed"
    | "registered-earlier";
};

export type KernelTurnCollection = {
  artifacts: KernelArtifact[];
  unregistered: KernelUnregisteredArtifact[];
};

export async function collectKernelTurnArtifactsDetailed(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  before: KernelArtifactSnapshot | null;
  inputNames?: string[];
  /** 模型在回复里点名的文件名（已去重、保持出现顺序），用于配额保留位。 */
  priorityNames?: string[];
}): Promise<KernelTurnCollection>;

/** 兼容壳：签名与返回值形状不变（`tests/result-dock-files.test.ts` 断言 `.length`）。 */
export async function collectKernelTurnArtifacts(input: {
  userId: string;
  projectId: string;
  conversationId: string;
  before: KernelArtifactSnapshot | null;
  inputNames?: string[];
  priorityNames?: string[];
}): Promise<KernelArtifact[]>;
```

`collectKernelTurnArtifactsDetailed` 关键分支（保持「采集永不抛」的既有契约）：

```
1. before 为空 / 内核未配置 → { artifacts: [], unregistered: [] }
2. after = snapshotKernelWorkdir(); after 为空 → 同上（内核不可达）
3. 单遍扫 after：
   a. !conversationScoped(path) → 跳过（会话隔离，不变）
   b. basename 或 path ∈ inputNames → 跳过（本轮暂存输入，不变）
   c. 路径任一段以 "." 开头或 === "__pycache__" → 记为 scratch，**不收录**（连 unregistered 都不进）
   d. size <= 0 / 不含扩展名 → 视为 scratch
4. 分类：
   eligible   = 白名单扩展名 && size <= MAX_ARTIFACT_BYTES && isCandidate(before)
   present    = 其余 → 记因：扩展名不在白名单 ⇒ "unsupported"；size > 25MB ⇒ "too-large"；
                本轮未改写且本会话已登记过 ⇒ "registered-earlier"
5. selection = selectArtifactsForTurn({ candidates: eligible, priorityNames })
6. 顺序下载（保持串行，最小改动），累计字节数；超过 MAX_ARTIFACT_TOTAL_BYTES 后
   剩余 eligible 记为 "exists-not-registered"（原因进日志）
7. 单个文件失败 → 继续下一个（不中断整轮）：取字节失败 ⇒ "download-failed"；
   落库/写 blob 失败 ⇒ "register-failed"
8. unregistered = present（"unsupported" / "too-large" / "registered-earlier"）
   + selection.skipped（"exists-not-registered"）+ 第 6 步超预算 + 第 7 步失败项
9. 返回 { artifacts, unregistered }（artifacts 顺序 = 下载顺序）
```

- 步骤 8 里判定「registered-earlier」的成本：`prisma.projectFile.findMany({ where: { projectId, relPath: { in: [...] } }, select: { relPath: true } })` 一次查询；查不到就按 `exists-not-registered` 处理（保守：宁可多标一次「已生成，未纳入结果区」，也不要漏标「未生成」把存在说成不存在）。**如果实测发现这次查询拖慢一轮**（基线：`/api/conversations` P95 < 300ms 量级），允许退化为「凡 present 一律 `exists-not-registered`」，因为下游只对「模型点名」的条目出行，噪声有界。
- 边界：两个目录下同名文件 → `publishedRelPath` 相同 → 后写覆盖前写（既有行为，`registerPublishedFile` 幂等）；本次不引入改名策略，但选中的集合里做 **basename 去重（保留 mtime 最新）**，避免同一 relPath 被下载两次。

#### 2.1.3 改 `formatKernelResultSection`：「未生成」改为「已登记 ∪ 已存在」为准

```ts
export function formatKernelResultSection(input: {
  reply: string;
  artifacts: Array<Pick<KernelArtifact, "name">>;
  inputNames?: string[];
  knownInputNames?: string[];
  /** 磁盘上确实存在、但本轮没进结果区的文件（由 collectKernelTurnArtifactsDetailed 提供）。 */
  unregisteredNames?: string[];
  /** 磁盘上确实存在的其他文件（含更早轮已登记的），只用于抑制「未生成」。 */
  existingNames?: string[];
}): string;
```

判定表（**这是「不再谎报」的唯一事实来源**）：

| 模型提到的名字 | 判定 | 输出行 |
|---|---|---|
| ∈ `artifacts` | 已登记 | `- name` |
| ∈ `unregisteredNames` | 已生成·未登记（`exists-not-registered` / `too-large` / `unsupported` / `download-failed` / `register-failed` 五类共用同一标记） | `- name（已生成，本轮未纳入结果区）` |
| ∈ `existingNames` | 已存在（含 `registered-earlier`） | 不输出（既不列也不标未生成） |
| ∈ `inputNames` / `knownInputNames` | 输入 | 不输出 |
| 其余 | 未生成 | `- name（未生成）` |

- **两个入参的口径分工（工程实现的口径，别混）**：`unregisteredNames` = `unregistered.filter(r => r.reason !== "registered-earlier").map(r => r.name)`（engine 侧过滤，正文只对「本轮真的没进结果区」的文件出行）；`existingNames` = `unregistered.map(r => r.name)` **不过滤** —— 早前轮已登记的文件必须留在「已存在」集合里，否则同一张图会在第二轮被判成「未生成」。
- 细分原因（`too-large` / `unsupported` / `download-failed` / `register-failed`）**只进日志与该结构体**，不进正文文案：五套文案会各自漂移，而用户只需要知道「它生成了但没有可下载的条目」。
- 排序：已登记 → 已生成未登记 → 未生成。`unregisteredNames` 只对「模型点名」的条目出行，且上限 12 条（超出部分不进正文，只进日志），避免把整轮 30+ 文件清单砸给用户。
- 文案边界：`（未生成）` 保持原样（既有测试 `tests/a5-kernel-chat-quality.test.ts:576` 是精确串）；新增 `（已生成，本轮未纳入结果区）` 只在确有未登记文件时出现 → 老断言不受影响。
- 空值边界：`artifacts` 与三类提及都为空 → 返回 `""`（不变）。

#### 2.1.4 改 `src/lib/agent/engine.ts`（接线，4 处小改）

```ts
// 1) 把 redact 提前（纯函数，无副作用），使「点名」在收集之前可用
let platformReply = redactA1Reply(strictTurn.reply);
const mentionedNames = mentionedFileNames(platformReply);   // 新增 import

// 2) 收集改用 Detailed
let turnCollection: KernelTurnCollection = { artifacts: [], unregistered: [] };
if (a1Transport === "kernel" && kernelSnapshot) {
  turnCollection = await collectKernelTurnArtifactsDetailed({
    userId: input.userId,
    projectId: project.id,
    conversationId: conv.id,
    before: kernelSnapshot,
    inputNames: stagedInputs,
    priorityNames: mentionedNames,
  }).catch(() => ({ artifacts: [], unregistered: [] }));
  kernelArtifacts = turnCollection.artifacts;     // 下游 1218 / 1326 两处 SSE/持久化不动
}

// 3) 结果区带上「已存在」事实
platformReply = appendKernelResultSection(platformReply, formatKernelResultSection({
  reply: platformReply,
  artifacts: kernelArtifacts,
  inputNames: stagedInputs,
  knownInputNames: inventory.files.filter((f) => f.kind !== "output" && f.kind !== "plot").map((f) => f.name),
  unregisteredNames: turnCollection.unregistered
    .filter((u) => u.reason !== "registered-earlier").map((u) => u.name),
  existingNames: turnCollection.unregistered.map((u) => u.name),   // 不过滤：registered-earlier 也要压制「未生成」
}));
```

- 兼容性：`kernelArtifacts` 的类型与用途（`:1218`、`:1326` 的 SSE 与 message payload）完全不变；`collectKernelTurnArtifacts` 老函数保留（`tests/result-dock-files.test.ts:289/304` 直接调用它）。
- `catch(() => [])` 改为 `catch(() => ({ artifacts: [], unregistered: [] }))`，语义仍是「采集失败不缺这一轮」。
- 边界：`mentionedNames` 在 `platformReply` 被 `A1_NATIVE_TOOL_CALL_MESSAGE` 覆盖（`:846-849`）时可能失配——那一路本来就没有可信结果，允许点名保留位为空。

#### 2.1.5 采集调用时序（改后）

```mermaid
sequenceDiagram
  participant E as engine.ts
  participant K as kernel-artifacts.ts
  participant Q as artifact-quota.ts
  participant KERNEL as A1 kernel
  participant DB as prisma(ProjectFile)

  E->>E: platformReply = redactA1Reply(strictTurn.reply)
  E->>E: mentionedNames = mentionedFileNames(platformReply)
  E->>K: collectKernelTurnArtifactsDetailed({before, inputNames, priorityNames})
  K->>KERNEL: GET /v1/chat/a1/kernel/files?conversationId
  KERNEL-->>K: files[] (after 快照)
  K->>K: 分区：eligible(present + isCandidate) / present(其余)
  K->>Q: selectArtifactsForTurn({candidates: eligible, priorityNames})
  Q-->>K: { selected(≤40, 表≤40/图≤24/点名≤12), skipped(reason: "exists-not-registered") }
  loop selected（串行，累计 ≤96MB）
    K->>KERNEL: GET /v1/chat/a1/kernel/file?path
    KERNEL-->>K: bytes
    K->>DB: registerPublishedFile(relPath, bytes)  // 幂等
  end
  K-->>E: { artifacts[], unregistered[] }
  E->>E: formatKernelResultSection({artifacts, unregisteredNames, existingNames})
  E->>E: appendKernelResultSection → 持久化 + SSE
```

---

### 2.2 登录深链：共享 `next` 构造 + 401 回跳

#### 2.2.1 新增 `src/lib/auth/next-path.ts`（纯函数，无 "use client"）

```ts
/** next 只允许站内绝对路径；够用就行，不做规范化/解码（避免二次解码绕过）。 */
const NEXT_MAX_LENGTH = 512;

/** 门户/内部/API 路径不构成回跳目标。 */
const UNSAFE_PREFIXES = ["//", "/\\", "/login", "/api/", "/logout"];

/**
 * 校验一个 next 候选值。
 * 返回 null 表示「不可用」，调用方回落到默认落地页。
 * 与 login-panel 原实现同口径（`startsWith("/")` 且排除 `//` `/\`），
 * 额外排除登录页自身（防 `/login?next=/login?next=...` 死循环）与 API 路径。
 */
export function safeNextPath(raw: string | null | undefined): string | null;

/** 构造登录地址：`/login?next=<encoded>`；next 不可用时不带参数。 */
export function loginHref(next?: string | null): string;

/** 当前页深链（pathname + search + hash）；SSR 或非法值返回 null。 */
export function currentPathNext(): string | null;

/**
 * 401 分支唯一出口：`/login?next=<当前页>`。
 * 必须是客户端事件/effect 内调用（依赖 window）。
 */
export function currentLoginHref(): string;
```

- SSR 注意：`currentPathNext()` 内部首行 `typeof window === "undefined"` 直接返回 `null`；`next-path.ts` 不 import 任何 DOM 类型、不加 `"use client"`，因此既能在 client component 里用，也能被将来的服务端 `redirect()` 复用（例如 `src/app/projects/new/page.tsx:16` 那种硬编码 next 的位置）。
- 安全边界：`next` 只喂给 `router.replace` / `redirect`，**服务端不读取、不写 cookie** → 无 open redirect；`loginHref` 用 `encodeURIComponent`，`+`/`#`/中文 query 原样保留。
- 不做 `decodeURIComponent`：`%2F%2Fevil.com` 解码后是 `//evil.com`，任何一次「先解码再校验」的误用都会把口子重新打开。

#### 2.2.2 调用点（4 处 + 3 处重复实现清理）

| 位置 | 改动 |
|---|---|
| `BiomniShell.tsx:363-366` | `router.replace(currentLoginHref())` |
| `FilesView.tsx:167-170` | 同上（`import { currentLoginHref } from "@/lib/auth/next-path"`） |
| `login-panel.tsx:25-30` | 删除本地 `safeNextPath`，改 `import { safeNextPath } from "@/lib/auth/next-path"` |
| `login-panel.tsx:178-180`、`:285-288` | 逻辑不变（`safeNextPath() → router.replace(next) ?? "/new"`） |
| `src/app/login/password/page.tsx:13-18` | 删除本地副本，改为 import |
| `BiomniShell.tsx:938` | **不改**（signOut 跳裸 `/login` 是对的） |

- 边界：深链带 `?projectId=` 时一并带回（`currentPathNext()` 拼 `search`，回跳后项目上下文不丢）。
- 边界：抓取回放页（`capturedTasks`）在 `load()` 最前面就 return（`BiomniShell.tsx:350-356`），不会走 401 分支 → 回放像素不受影响。

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as BiomniShell
  participant L as /login
  participant N as next-path.ts

  U->>S: 打开 /workbench/t/<id>?projectId=p1（会话已过期）
  S->>S: GET /api/auth/me → 401
  S->>N: currentLoginHref()
  N-->>S: "/login?next=%2Fworkbench%2Ft%2F%3Cid%3E%3FprojectId%3Dp1"
  S->>L: router.replace(...)
  U->>L: 手机号 + 验证码
  L->>N: safeNextPath()
  N-->>L: "/workbench/t/<id>?projectId=p1"
  L->>S: router.replace(深链)  // 回到原任务，而不是 /new
```

---

### 2.3 历史任务可见性：两处前端最小修法

#### 2.3.1 M1 —— 侧栏「已完成」默认折叠 + 空态文案（`BiomniShell.tsx`）

```ts
// 新增：只在「没有任何等待输入的任务、却有历史任务」时自动展开一次已完成区。
// 抓取回放（capturedTasks）不参与：像素门依赖 doneCollapsed 的默认值。
const [doneAutoExpanded, setDoneAutoExpanded] = useState(false);
useEffect(() => {
  if (capturedTasks || !sidebarReady || doneAutoExpanded) return;
  if (doneTasks.length === 0 || ungroupedAwaiting.length > 0) return;
  setDoneCollapsed(false);
  setDoneAutoExpanded(true);        // 只自动展开一次：之后尊重用户手动收起
}, [capturedTasks, sidebarReady, doneAutoExpanded, doneTasks.length, ungroupedAwaiting.length]);
```

空态文案分流（`:1265-1268`）：

```tsx
) : ungroupedAwaiting.length === 0 ? (
  <p className="px-3 py-2 text-xs text-muted-foreground">
    {doneTasks.length > 0
      ? t("sidebar.noAwaitingHistory", { count: doneTasks.length })
      : t("sidebar.noTasks")}
  </p>
) : (
```

- 新增 i18n 键（`src/lib/i18n/messages.ts` 的 `zh` 与 `en` 两处都要加，`t(key, vars)` 支持 `{count}`，见 `src/lib/i18n/index.tsx:60-74`）：
  - zh `"sidebar.noAwaitingHistory"`: `"没有等待你输入的任务；下方有 {count} 个已完成任务。"`
  - en `"sidebar.noAwaitingHistory"`: `"Nothing is waiting for your input — {count} completed task(s) below."`
- 为什么不直接把 `doneCollapsed` 默认改 `false`：`BiomniShell` 的默认值是**归档语义**的一部分（`:610-611` 有像素门注释，`capturedDoneCollapsed` 被回放页传值，`src/app/workbench/t/[id]/page.tsx:114`），改默认值会把「答完的任务不再占据等待输入」这条已交付行为退回去。自动展开只影响「本来就空」的场景。
- 为什么不删 `sidebar.noTasks`：它在「真的一个新任务都没有」时仍然正确。

#### 2.3.2 M2 —— 项目任务页空态（`ProjectTasksView.tsx`）

```ts
// 服务端已按 projectId 过滤，且有意带回「本人但未归属项目」的快速任务
// （src/lib/workbench/tasks.ts:266-275）。客户端不再二次过滤：
// 这里曾用 `task.projectId === projectId` 把这些行悄悄丢掉，于是页面显示
// 「还没有任务。」，而任务明明就在库里、在侧栏里、也能用深链打开。
setTasks(data.tasks || []);
```

```tsx
{!loading && !error && filtered.length === 0 ? <div ...>还没有任务。</div> : null}
```

- 第二处（`!error`）解决「错误提示 + 空态同时出现」的误读：加载失败时只报错，不再声称没有任务。
- 若产品坚持「项目页只显示本项目任务」，等价的显式写法是 `filter((t) => !t.projectId || t.projectId === projectId)`；效果与本改法一致（服务端只会返回这两类行），但保留 filter 会让下一个人更难看出「它必须放行 projectId 为空的行」。

---

## 3. 文件清单

| # | 相对路径 | 一句话改动 |
|---|---|---|
| 1 | `src/lib/agent/biomni/artifact-quota.ts` | **新增**：纯函数配额选择器（分类上限 / 点名保留位 / 确定性排序 / skipped 原因） |
| 2 | `src/lib/agent/biomni/kernel-artifacts.ts` | 加 `.rds` 白名单与 mime、改分类配额、新增 `collectKernelTurnArtifactsDetailed` 回传未登记、`formatKernelResultSection` 改「已登记∪已存在」判定 |
| 3 | `src/lib/agent/engine.ts` | 提前 `redactA1Reply` 取点名名单、改用 Detailed 收集、结果区传 `unregisteredNames/existingNames` |
| 4 | `src/lib/auth/next-path.ts` | **新增**：`safeNextPath` / `loginHref` / `currentPathNext` / `currentLoginHref` 共享实现（SSR 安全） |
| 5 | `src/components/workbench/biomni/BiomniShell.tsx` | 401 改 `currentLoginHref()`；「等待输入」为空且有历史时自动展开一次已完成区 + 空态文案分流（`:938` signOut 不动） |
| 6 | `src/components/workbench/biomni/FilesView.tsx` | 401 改 `currentLoginHref()` |
| 7 | `src/components/auth/login-panel.tsx` | 删本地 `safeNextPath`，改用共享模块（行为不变） |
| 8 | `src/app/login/password/page.tsx` | 删本地 `safeNextPath` 副本，改用共享模块 |
| 9 | `src/lib/i18n/messages.ts` | 新增 `sidebar.noAwaitingHistory`（zh + en 各一条） |
| 10 | `src/components/workbench/biomni/ProjectTasksView.tsx` | 去掉 `projectId` 二次过滤；错误态不再同时显示「还没有任务。」 |
| 11 | `tests/kernel-artifact-quota.test.ts` | **新增**：配额矩阵（13 表 + 17 图 → 30 全收 / 40 表时图让位 / 点名保留位 / 排序确定性 / skipped 原因） |
| 12 | `tests/next-path.test.ts` | **新增**：`safeNextPath` 拒绝矩阵、`loginHref` 编码、href 幂等 |
| 13 | `tests/a5-kernel-chat-quality.test.ts` | 补「已生成未登记」与「existing 抑制未生成」两条 Q6 断言（已有断言不改） |
| 14 | `tests/result-dock-files.test.ts` | 补一条端到端：30 个文件（含 `.rds`）→ 表格全部出现在 `/api/projects?conversationId=` 列表 |
| 15 | `tests/sidebar-history-visibility.test.ts` | **新增**：源码契约（`doneTasks`/空态分流/`ProjectTasksView` 不再二次过滤） |
| 16 | `docs/plans/parity-repair-20261206.md` | 本文件：方案 + 验收结果回填（§8） |

> 明确**不改**：`upstream/`、`deploy/`、`prisma/schema.prisma`、`src/lib/workbench/tasks.ts`（服务端口径已正确）、`src/lib/control/session-user.ts`、`BiomniShell.tsx:938`。

---

## 4. 任务列表（按依赖排序）

### T1（P0）本轮结果收集与结果区真实性
- **源文件**：`src/lib/agent/biomni/artifact-quota.ts`(新)、`src/lib/agent/biomni/kernel-artifacts.ts`、`src/lib/agent/engine.ts`、`tests/kernel-artifact-quota.test.ts`(新)、`tests/a5-kernel-chat-quality.test.ts`
- **依赖**：无
- **验收判据**：
  1. 30 文件合成候选（13 表/日志 + `.rds` + 17 图）→ **30 个全部登记**（图 17 ≤ 24、表 13 ≤ 40、总 30 ≤ 40）；`.rds` 命中 `mime = application/octet-stream`。
  2. 极端 run 两条（`minPlots` **名额预留**生效/不生效的边界）：`40 张表 + 17 图 = 57 候选` → 登记 40 个 = **36 表 + 4 图**；`50 张表 + 0 图 = 50 候选` → **40 表 + 0 图**（无图时 `plotFloor = 0`，预留不生效）。**不许**断言「40 表 0 图」（有图时那是不成立的），也**不许**断言「至少 4 张图」（那是把预留读成下限）。
  3. 模型点名但被配额截掉的表 → 结果区出现 `（已生成，本轮未纳入结果区）`，**且不出现** `（未生成）`；`registered-earlier` 的文件不出行。
  4. 磁盘不存在的点名文件仍标 `（未生成）`（`tests/a5-kernel-chat-quality.test.ts:576/644` 断言不变更）。
  5. `collectKernelTurnArtifacts` 仍返回 `KernelArtifact[]`（`tests/result-dock-files.test.ts:289/304` 不改一行）。
  6. `npm test -- tests/kernel-artifact-quota.test.ts`、`a5-kernel-chat-quality`、`result-dock-files` 全绿。

### T2（P0）登录深链回跳
- **源文件**：`src/lib/auth/next-path.ts`(新)、`src/components/auth/login-panel.tsx`、`src/app/login/password/page.tsx`、`src/components/workbench/biomni/BiomniShell.tsx`、`src/components/workbench/biomni/FilesView.tsx`、`tests/next-path.test.ts`(新)
- **依赖**：无
- **验收判据**：
  1. `safeNextPath` 放行 `/workbench/t/x?projectId=p1`、`/files?projectId=p1#top`；拒绝 `https://evil`、`//evil.com`、`/\evil.com`、`/login?next=/x`、`/api/conversations`、空串、>512 字符。
  2. 在 `/workbench/t/<id>?projectId=p1` 触发 401 → 地址为 `/login?next=%2Fworkbench%2Ft%2F...`；完成登录后落到原深链（手工验证一次；`grep -n 'router.replace("/login")' src` 只剩 signOut 一处）。
  3. `next-path.ts` 在 `typeof window === "undefined"` 下返回 `null`，不抛错（单测直接以 Node 环境跑）。
  4. `npm run lint` 无新增告警；全仓 `safeNextPath` 定义只剩 1 处。

### T3（P0）历史任务可见性
- **源文件**：`src/components/workbench/biomni/BiomniShell.tsx`、`src/lib/i18n/messages.ts`、`src/components/workbench/biomni/ProjectTasksView.tsx`、`tests/sidebar-history-visibility.test.ts`(新)
- **依赖**：T2（同一文件 `BiomniShell.tsx`，避免并发改同一处 401 分支；逻辑上无耦合）
- **验收判据**：
  1. 全新登录 + 全部为 `done:true` 历史 → 「等待输入」显示「没有等待你输入的任务；下方有 N 个已完成任务。」且已完成区**默认展开**、行可点进 `/workbench/t/<id>`。
  2. 存在 `awaiting` 任务时行为与现状逐像素一致（`done` 仍默认折叠）；抓取回放（`capturedTasks`）不自动展开。
  3. 用户手动收起完成后，不再被自动展开（`doneAutoExpanded` 只触发一次）。
  4. `/projects/<id>/tasks` 在接口 200、任务 `projectId` 为空时**不再**显示「还没有任务。」；接口失败时只显示错误，不显示空态。
  5. `tests/ui-w0-shell.test.tsx`、`tests/project-sharing-ui.test.ts`、`tests/workbench-tasks.test.ts` 全绿。

### T4（P1）回归面收口与验收回填
- **源文件**：`tests/result-dock-files.test.ts`、`tests/ui-w0-shell.test.tsx`、`docs/plans/parity-repair-20261206.md`
- **依赖**：T1、T2、T3
- **验收判据**：
  1. `npm test` 全绿（记录耗时与失败为 0）。
  2. 端到端用例：假内核一次返回 30 个文件（含 9.9MB `.rds`）→ `/api/projects?conversationId=` 列出全部 13 个表格类 + `dds_object.rds`。
  3. 侧栏渲染契约（若要改 `.tsx` 渲染测试，注意 `npm test` 只匹配 `tests/*.test.ts`，`.test.tsx` 不进该命令——渲染断言请写进 `tests/ui-w0-shell.test.tsx` 或用源码契约式的 `.test.ts`）。
  4. §8 验收表逐条填「实测结论 + 时间 + 环境」，未通过项写明阻塞原因，不得留空。

---

## 5. 共享约定

- **命名**：新类型 `ArtifactCandidate` / `ArtifactQuotaLimits` / `ArtifactSkipReason` / `ArtifactSelection` / `KernelTurnCollection` / `KernelUnregisteredArtifact`；选择器入口 `selectArtifactsForTurn`；详情采集 `collectKernelTurnArtifactsDetailed`。不要用 `Artifact2`、`CollectResult` 这类泛名。
- **错误兜底**：采集链路**永不抛**（`kernel-artifacts.ts` 头注释的既有契约）。新增的 DB 查询（「registered-earlier」判定）也必须 `catch` → 降级为 `exists-not-registered`。前端 401 分支 `return` 前不要 `setState`（现在就是对的，别顺手加）。
- **日志**：沿用 `console.warn("[kernel-artifacts] ...")` 前缀风格（对照 `[workbench-tasks]`、`[api/conversations]`）。**日志只打 basename**，不打内核绝对路径（`redactA1EventPaths`/`redactA1Reply` 的既有口径）。
- **中文文案**：用户可见、需要双语的一律进 `messages.ts`（zh + en 同键同改）；平台拼进回答的标记串（`（未生成）`、`（已生成，本轮未纳入结果区）`、`【本轮结果文件（平台实际收集）】`）留在 `kernel-artifacts.ts`——这是既有做法（英文回答也用中文标记），不要顺手 i18n 化，会把既有断言打碎。
- **注释风格**：本仓库大量**中文块注释解释「为什么」**（尤其 `kernel-artifacts.ts`、`tasks.ts`、`ProjectTasksView.tsx`）。新增分支必须写清：为什么这样选、代价是什么、改动前是什么现象。例：`// 曾经的 rank() 让图片排在表格前面，8 个名额全被图吃掉 → 这里改成表优先`。
- **测试**：用 `.test.ts` 扩展名才能进 `npm test`；需要临时库的照抄 `tests/result-dock-files.test.ts` 的 `before()`（`prisma db push` 到 `mkdtemp` 目录），**不要**连仓库 `dev.db`。
- **提交**：一个任务一个 commit，message 用 `fix(biomni): ...` / `fix(workbench): ...` / `fix(auth): ...`（对照现有 `fix(biomni):` 风格）。

---

## 6. 回归风险与测试面

| 测试文件 | 影响 | 处理 |
|---|---|---|
| `tests/a5-kernel-chat-quality.test.ts` | **直接命中**：Q6 精确串断言（`:576`）、`（未生成）` 断言（`:644`）、「不标输入未生成」（`:588`/`:674`） | 保持既有断言不动；新增断言写在同文件新 `it()`。假内核从不把 `airway_ma_plot.png` 写进 `files`，故 `:644` 仍成立 |
| `tests/result-dock-files.test.ts` | **直接命中**：`collectKernelTurnArtifacts` 返回数组、`.length === 1`、blob 修复 | 兼容壳保证零改动；只新增一条 30 文件端到端用例 |
| `tests/kernel-artifact-quota.test.ts`（新） | — | 纯函数矩阵，无 DB/HTTP |
| `tests/artifact-name.test.ts` | 不相关（`src/lib/agent/runtime/artifact-name.ts` 是**另一个**文件名契约） | 不动；但注意别把 `kernel-artifacts.ts:152` 的 `artifactName()` 与它混淆 |
| `tests/artifact-preview.test.ts` / `artifact-publish.test.ts` / `result-dock-archive-path.test.ts` | 受 `kind`/`mime` 影响：`.rds` 走 `registerPublishedFile` 的 `kind = "output"`（非图片扩展名） | 预期通过；若无 `mime` 兜底断言需补 `application/octet-stream` |
| `tests/ui-w0-shell.test.tsx` | 侧栏渲染契约（`project-sidebar-awaiting-section`、任务行 testid） | 夹具 `TASK.done=false` → 不触发自动展开，预期不变；T4 补一条 `done:true` 场景 |
| `tests/project-sharing-ui.test.ts` | 断言 `ProjectTasksView` 含 `/projects/${...}/settings`、`projectId !== "captured"` | 只删一行 filter，不影响 |
| `tests/workbench-tasks.test.ts`、`tests/member-task-visibility.test.ts` | 服务端 `tasks.ts` 不改 → 零影响 | 不动 |
| `tests/conversations/*`、`tests/task-project-sharing.test.ts` | `/api/conversations` 契约不改 | 不动 |
| `npm run lint` / `tsc` | 新文件 2 个、新增导出若干 | 保持 `import type` 与既有 `type` 导入风格（`kernel-artifacts.ts:32-43` 就是 `type` 内联导出风格） |

---

## 7. 待明确事项

1. **`.rds` 之外还要不要收**：`.h5ad` / `.h5` / `.parquet` / `.npy` / `.gz` / `.bgz` / `.tar`。建议本次只加 `.rds`（有实测证据、9.9MB），其余按需单独立项；`.pkl`/`.joblib` **建议永不收**（反序列化风险，且当前也没有预览器）。
2. **单轮下载代价**：冻结配额下一轮最多 40 个文件串行、最坏 96MB（本次实测 run 是 30 个）。内核 `/v1/chat/a1/kernel/file` 是否支持并发/Range？若一轮耗时明显上升（基线未知），T1 之后可否加「并发 3」的限流池——需要内核侧确认不会被限流。
3. **项目任务页是否应列出「未归属项目」的快速任务**：本方案按「服务端已决定 = 客户端不推翻」处理（与侧栏口径一致）。若产品要求项目页严格只显示本项目任务，则应在**服务端** `tasks.ts` 分组、或给「快速任务」一个真实项目行，而不是回到客户端过滤。
4. **点名匹配精度**：当前 basename 精确匹配（不忽略扩展名）。模型常写 `输出/deseq2_results`（无扩展名）或 `results/deseq2_results.csv`（后者可命中）。是否需要「去扩展名 + 唯一前缀」的二级匹配？建议先看线上回复样本再定。
5. **「已生成，本轮未纳入结果区」是否需要「补收」入口**：本轮只做文案诚实，不做补收按钮（要新增 API 与幂等边界，超出本次范围）。
6. **身份链遗留隐患（P2，不在本次修）**：`upsertPrismaUserByPhone`（`src/lib/control/session-user.ts:19-34`）用 `findFirst({ where: { phone } })` 且无 `orderBy`，若历史上同一手机号存在两行 User（例如早期 `go_<phone>` 与注册创建行），命中哪一行不确定 → 会出现「明明登录成功却看不到自己的任务」。本次实测未触发，建议单独立项加 `orderBy: { createdAt: "asc" }` + 唯一约束评估。
7. **`MAX_ARTIFACTS_PER_TURN` 这个名字**：改后语义变为「兜底总数」，建议重命名为 `MAX_ARTIFACTS_TOTAL`。仓库内无外部引用（只有本文件），但这是常量名出现在 `docs/` 之外的检索面——T1 里顺手改，并在提交信息注明。

---

## 8. 验收记录（T4 回填，2026-12-06）

环境：本地仓库 `D:/bioagent-fix/repo`（`main` 基线 `b6d7ef75` + 本次改动），Node `node:test` + 临时 sqlite 夹具（`tests/result-dock-files.test.ts` 的 `mkdtemp` 模式）。

| 判据 | 环境 | 结论 | 备注 |
|---|---|---|---|
| T1-1 30 文件 → 30 全登记（含 `.rds`）/ 图 ≤24 / 总 ≤40 | 本地 | **通过** | `kernel-artifact-quota` 47 用例中 C1 组 24 条全绿 |
| T1-2 极端 run 边界（`minPlots` 名额预留） | 本地 | **通过** | `40 表 + 17 图 → 36 表 + 4 图`、`45 表 + 10 图 → 36 表 + 4 图`、`50 表 + 0 图 → 40 表 + 0 图`；实现见 `artifact-quota.ts:191-197`（`plotFloor / outputCap`） |
| T1-3 点名被截断 → `（已生成，本轮未纳入结果区）` | 本地 | **通过** | 同上 |
| T1-4 点名不存在 → `（未生成）` 不变 | 本地 | **通过** | `a5-kernel-chat-quality` 既有精确串断言（`:576`/`:644`/`:674`）未改仍绿 |
| T1-5 老签名兼容壳 | 本地 | **通过** | `tests/result-dock-files.test.ts` **一行未改**仍通过（`collectKernelTurnArtifacts` 仍返回 `KernelArtifact[]`，blob 修复路径未受影响） |
| T2-1 `safeNextPath` 拒绝矩阵 / href 编码 | 本地 | **通过** | `tests/next-path.test.ts` 14 条全绿 |
| T2-2 401 → 登录 → 回原深链（含 query） | 本地（源码口径） | **通过** | 全仓 `router.replace("/login")` 只剩 `BiomniShell.tsx:938`（signOut）一处；`function safeNextPath(` 全仓只剩 1 处定义（`src/lib/auth/next-path.ts`） |
| T3-1 全新登录 → 历史任务可见（侧栏展开 + 文案） | 本地 | **通过** | `tests/sidebar-history-visibility.test.ts` 9 条全绿 |
| T3-2 机理判定（M1 / M2，持久化与身份合并证伪） | 本地临时 sqlite | **通过** | 实跑 `listWorkbenchTasksForViewer`：**不带 `projectId` 与带 `projectId` 两种查询都返回该快速任务**，且两条都是 `done: true` → 数据在、接口在，问题在展示层（M1 折叠 + 空态文案覆盖、M2 `ProjectTasksView` 二次硬过滤）。**持久化丢失与身份合并（`upsertPrismaUserByPhone` 脱钩）均被证伪**，本次未改任何写库逻辑 |
| T3-4 `/projects/<id>/tasks` 不再空态 | 本地（源码口径） | **通过** | 二次过滤已删、空态加 `!error` 守卫 |
| T4-1 `npx tsc --noEmit` | 本地 | **通过** | 0 error |
| T4-2 `eslint` | 本地 | **通过** | 与基线逐条一致，0 新增 |
| T4-3 `npm test` 全量 | 本地 | **部分回填** | 相关子集已回填：`kernel-artifact-quota` 24 / `next-path` 14 / `sidebar-history-visibility` 9 / `result-dock-files`（未改）全绿；**全量 `npm test` 的最终结论由 QA 在 T4 收口时补一行** |

> 结论：4 个 P0 根因全部有实测证据闭环；根因 3 的「数据丢失 / 身份脱钩」假设被实测推翻，文档 §1 与 §2.3 已同步为「展示层机理」，与代码实现一致。

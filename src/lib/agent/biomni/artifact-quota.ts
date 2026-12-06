/**
 * 本轮结果文件的**配额选择器**：纯函数、无 fs / 无网络 / 无 prisma。
 *
 * 为什么把它从 `kernel-artifacts.ts` 里剥出来：配额规则是这次修复的核心判断
 * （「哪些文件进结果区」），但在此之前它和「下载 + 落库」缠在一起，只能用真
 * HTTP 假内核才能验一次，配额组合根本没法穷举。剥出来以后，规则可以被单测
 * 逐个打穿（分类上限、点名保留位、确定性排序、落选原因）。
 *
 * 缺陷背景（实测）：一轮真实执行产出 30 个文件（13 个表格/数据 + 17 张图），
 * 旧的单一「每轮 8 条」上限 + 「图排前面」排序 → 8 张图把名额吃满，13 张表
 * 一个都没登记；随后结果区又只认「本轮登记到的」，把模型提到的表格判成
 * 「（未生成）」—— 少收与谎报互相放大。所以配额必须**按类分开**：表格是交付
 * 主体，图是过程证据，图再多也不许挤掉表。
 */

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
  /** 配额挤压时给图留的最小名额，避免结果区只剩表、没有任何图。 */
  minPlots: number;
};

/**
 * 配额数值（**冻结基线**：改动必须同步改契约与用例）。
 *
 * | 项 | 值 | 理由 |
 * |---|---|---|
 * | `maxOutputs` | 40 | 交付主体（表格/数据/日志）先吃名额。实测一轮 13 个
 * |   （de_calls、de_summary、deseq2_*、normalized/vst counts、significant_up/down、
 * |   GO_BP_up/down、KEGG_up/down、run_info），40 留足余量给 `dds_object.rds`、
 * |   `gsea_*.csv`、逐对比表这类后加产物 —— 极端 run 不该先砍表。 |
 * | `maxPlots` | 24 | 实测 17 个图（同图常成对 PNG+SVG）。24 覆盖多面板分析
 * |   （分组数 × 检查项），同时把「同一张图的十几个版本」挡住。 |
 * | `maxTotal` | 40 | 硬兜底：真实 run（13 交付 + 17 图 = 30）必须**全量**收下，
 * |   不被任何分类上限牺牲；只有极端 run 才靠总量截断，且先砍图不砍表。 |
 * | `maxPriority` | 12 | 模型点名的文件最多保留 12 个，防止它在回复里罗列全部
 * |   产物名把配额吃光。 |
 * | `minPlots` | 4 | 「结果区不能一张图都没有」的**硬保障**：本轮确实有图时，
 * |   表格类最多吃到 `maxTotal - minPlots`，剩余名额强制留给图。没有图时不受
 * |   这条约束（所以「50 张表 → 恰好 40」仍然成立）。 |
 */
export const ARTIFACT_QUOTA_LIMITS: ArtifactQuotaLimits = {
  maxTotal: 40,
  maxPlots: 24,
  maxOutputs: 40,
  maxPriority: 12,
  minPlots: 4,
};

/** 为什么这个文件没进结果区。 */
export type ArtifactSkipReason =
  /** 被分类配额 / 总量兜底截掉。 */
  | "quota"
  /** 模型点名了它，但超出点名保留位（`maxPriority`），日志要能区分。 */
  | "priority-dropped";

export type ArtifactSelection = {
  selected: ArtifactCandidate[];
  skipped: Array<ArtifactCandidate & { reason: ArtifactSkipReason }>;
};

/**
 * 图类扩展名：内核采集侧「图 / 非图」分类的**唯一**口径（`kernel-artifacts`
 * 的 `isImageArtifact` 也从这里取）。
 *
 * 与 `src/lib/files-publish.ts` 的 `IMAGE_EXTENSIONS` 必须**同值**：那边决定
 * 落库时的 `kind`（plot/output），这边决定配额分类。两侧不同值就会出现「按图
 * 计数、按表展示」的分裂。`files-publish` 是通用模块，不反向依赖本文件，所以
 * 这里的耦合靠注释与测试保持，改一处必须同步另一处。
 */
export const PLOT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif",
]);

/** 这个路径是不是一张图（plot），否则按 output（表/数据/日志）计。 */
export function isPlotPath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  return PLOT_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

/** 候选项的 basename（小写），点名匹配与去重都用它。 */
function baseKey(path: string): string {
  const tail = path.split("/").filter(Boolean).pop() || path;
  return tail.toLowerCase();
}

/**
 * 类内确定性排序：mtime 倒序 → size 倒序 → path 升序。
 *
 * 只按 mtime 不够：内核批量写文件时同毫秒是常态，`Array.prototype.sort` 虽然
 * 稳定，但它只在**同一份候选集**上稳定 —— 候选集因快照差异而顺序不同，同一个
 * run 两次就可能收到不同子集。补上 size 与 path 让结果唯一。
 */
function compareRecency(a: ArtifactCandidate, b: ArtifactCandidate): number {
  return b.mtimeMs - a.mtimeMs || b.size - a.size || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/**
 * 选本轮要登记的结果文件。
 *
 * 顺序（**这是「表格不被图挤掉」的唯一实现**）：
 *   1. 点名保留位：`priorityNames` 里出现过的候选项，按点名顺序取前 `maxPriority` 个直接入选；
 *   2. 再补表格类（output）到 `maxOutputs`（类内 mtime 倒序）；
 *   3. 再用剩余名额补图到 `maxPlots`（同时受 `maxTotal` 兜底）；
 *   4. 落选者全部进 `skipped` 并给出原因，绝不静默消失。
 *
 * `priorityNames` 匹配只做 basename 精确匹配（大小写不敏感，不忽略扩展名、
 * 不做模糊匹配）：模型写 `results/deseq2_results.csv` 时 basename 能命中，写
 * `deseq2_results` 则不命中 —— 宁可不保留，也不要把 `GO_BP_up.csv` 当成
 * `GO_BP_down.csv`。
 */
export function selectArtifactsForTurn(input: {
  candidates: readonly ArtifactCandidate[];
  /** 模型回复里点名的文件名，按出现顺序。 */
  priorityNames?: readonly string[];
  limits?: Partial<ArtifactQuotaLimits>;
}): ArtifactSelection {
  const limits: ArtifactQuotaLimits = { ...ARTIFACT_QUOTA_LIMITS, ...(input.limits ?? {}) };
  /**
   * basename 去重（保留 mtime 最新 / size 最大 / path 最小那一份）。
   *
   * 两个目录下同名文件会落到同一个 `publishedRelPath`（`registerPublishedFile`
   * 幂等，后写覆盖前写），选中集合里留着两份只会把同一份文件下载两遍。
   * 被去重掉的那份按 `quota` 记账，保证「候选 = 入选 ∪ 落选」这条恒等式不破。
   */
  const byName = new Map<string, ArtifactCandidate>();
  const duplicates: ArtifactCandidate[] = [];
  for (const candidate of input.candidates) {
    const key = baseKey(candidate.path);
    const current = byName.get(key);
    if (!current) {
      byName.set(key, candidate);
      continue;
    }
    if (compareRecency(candidate, current) < 0) {
      byName.set(key, candidate);
      duplicates.push(current);
    } else {
      duplicates.push(candidate);
    }
  }
  const unique = [...byName.values()];
  const plots = unique.filter((entry) => isPlotPath(entry.path)).sort(compareRecency);
  const outputs = unique.filter((entry) => !isPlotPath(entry.path)).sort(compareRecency);

  /** 点名顺序：模型正文里先出现的先保留（用户最先读到的那个最不容易被截掉）。 */
  const priorityOrder = [...new Set((input.priorityNames ?? []).filter(Boolean).map((name) => name.toLowerCase()))];
  const priorityWanted = new Set(priorityOrder);
  const rank = new Map(priorityOrder.map((name, index) => [name, index]));

  const selected: ArtifactCandidate[] = [];
  const skipped: Array<ArtifactCandidate & { reason: ArtifactSkipReason }> = [];
  const taken = new Set<string>();
  const take = (entry: ArtifactCandidate): void => {
    selected.push(entry);
    taken.add(entry.path);
  };

  // 1) 点名保留位：不占类别配额之外的名额，但各自计入所属分类。
  const named = unique
    .filter((entry) => priorityWanted.has(baseKey(entry.path)))
    .sort((a, b) => (rank.get(baseKey(a.path)) ?? 0) - (rank.get(baseKey(b.path)) ?? 0));
  for (const entry of named.slice(0, Math.max(0, limits.maxPriority))) take(entry);

  const countPlots = () => selected.filter((entry) => isPlotPath(entry.path)).length;
  const countOutputs = () => selected.filter((entry) => !isPlotPath(entry.path)).length;

  /**
   * 2) 表格/数据类补到 `maxOutputs`：交付主体先吃名额（旧实现正好相反）。
   *
   * 唯一的例外是**给图留底**：本轮确实有图时，表格类最多吃到
   * `maxTotal - minPlots`，剩下的名额必须留给图 —— 表再多也不许把结果区砍成
   * 「只有表、一张图都没有」（图是用户第一眼要找的东西，也是这次缺陷里最先
   * 被挤掉的受害者）。没有图时不受这条约束，所以「50 张表 → 恰好 40」仍然成立。
   *
   * **这是显式取舍，不是 bug**：`minPlots` 不是「图必须凑够 N 张」的配额，而是
   * 「有图时至少留 N 个位置」的下界保护。因此「45 张表 + 10 张图」会得到 36 表 + 4 图
   * （总量 40），看起来像「表被图挤掉 4 个」，但顺序是先收表、再按保留下界让位 ——
   * 若有人拿「为什么不是 40 表」来报缺陷，先读这段再动手。改动这条规则必须同时
   * 改 `ARTIFACT_QUOTA_LIMITS` 注释表与 `tests/kernel-artifact-quota.test.ts`。
   */
  const plotFloor = plots.length > 0 ? Math.min(limits.minPlots, limits.maxPlots) : 0;
  const outputCap = Math.max(0, Math.min(limits.maxOutputs, limits.maxTotal - plotFloor));
  for (const entry of outputs) {
    if (countOutputs() >= outputCap) break;
    if (taken.has(entry.path)) continue;
    take(entry);
  }

  /**
   * 3) 图类补到 `maxPlots`，同时受 `maxTotal` 兜底。
   *
   * 图的实际名额 = `min(maxPlots 余量, 总量余量)`。上一步已经替图留出
   * `minPlots` 个位置，所以「结果区只剩表」不会再发生；真正硬约束图数量的是
   * `maxPlots` 与总量余量。冻结值下（30 个产物：13 交付 + 17 图）两类都在各自的
   * 上限内，全部收下、不触 `maxTotal` —— 这正是本次校准的目标，而不是收到 23 个。
   */
  const plotRoom = Math.min(
    Math.max(0, limits.maxPlots - countPlots()),
    Math.max(0, limits.maxTotal - selected.length),
  );
  let plotTaken = 0;
  for (const entry of plots) {
    if (plotTaken >= plotRoom) break;
    if (taken.has(entry.path)) continue;
    take(entry);
    plotTaken += 1;
  }

  // 4) 落选者记账：被点名却超出保留位的记 priority-dropped，其余记 quota。
  for (const entry of duplicates) skipped.push({ ...entry, reason: "quota" });
  for (const entry of unique) {
    if (taken.has(entry.path)) continue;
    const reason: ArtifactSkipReason = priorityWanted.has(baseKey(entry.path)) ? "priority-dropped" : "quota";
    skipped.push({ ...entry, reason });
  }

  return { selected, skipped };
}

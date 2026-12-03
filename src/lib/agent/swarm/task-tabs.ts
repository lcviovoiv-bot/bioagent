/**
 * 右栏任务面板的 tab 账本（对齐 INV-02 §1 E1-11 / §4 第 7 条）。
 *
 * 上游事实：
 *   - tab 类型全集 `plan | notes | started-tasks | file-preview | trace-detail |
 *     report | webpage | app | pipeline-progress`，swarm 追加一种 `swarm-file`；
 *   - `findExistingTab(sid, type, key)` 对 `swarm-file` 的去重键是
 *     `contentProps.swarmFile.key`（其余类型各有自己的键）；
 *   - 单任务上限 20 个 tab；持久化在 `sessionStorage["phylo-task-tabs"]`。
 *
 * 两处刻意设计：
 *
 * 1. **超限不静默丢弃**。上游 `createTab` 在上限处"淘汰最旧的非固定 tab"，
 *    但没说明被淘汰的是谁、如果全是固定 tab 会怎样。这里把结果显式返回：
 *    `{ ok: true, evicted }` 表示加进去了、顺手淘汰了谁；`{ ok: false, code }`
 *    表示没加进去（全固定 / 目标 tab 自身不合法），由调用方决定要不要提示用户。
 *    一个静默失败的"打开文件"按钮会让用户以为点击没生效。
 * 2. **swarm-file 的去重键必须有 key**。没有 key 的 swarm-file tab 无法去重，
 *    同一次点击会开出 N 个 tab，直接吃掉 20 的上限——所以先做参数校验再动账本。
 */

/** E1-11 的 tab 类型全集，顺序与上游一致，`swarm-file` 追加在末尾。 */
export const TASK_TAB_TYPES = [
  "plan",
  "notes",
  "started-tasks",
  "file-preview",
  "trace-detail",
  "report",
  "webpage",
  "app",
  "pipeline-progress",
  "swarm-file",
] as const;

export type TaskTabType = (typeof TASK_TAB_TYPES)[number];

/** 单任务 tab 上限（E1-11）。 */
export const MAX_TABS_PER_TASK = 20;

/** 持久化键（E1-11，逐字对齐）。 */
export const TASK_TABS_STORAGE_KEY = "phylo-task-tabs";

export interface SwarmFileTabContent {
  /** 共享工作区里的相对 key；也是去重键（E1-11）。 */
  key: string;
  /** 展示名（文件名）。 */
  name?: string;
  /** 下载 URL（签名 URL，见 `workspace.ts`），拿到时才有。 */
  url?: string;
}

export interface TaskTabContentProps {
  swarmFile?: SwarmFileTabContent | null;
  [key: string]: unknown;
}

export interface TaskTab {
  /** tab 的唯一 id。同一任务内唯一即可（类型 + key 决定）。 */
  id: string;
  type: TaskTabType;
  /** 固定 tab 不参与淘汰（用户手动钉住的面板）。 */
  pinned?: boolean;
  contentProps: TaskTabContentProps;
}

/** 未知字符串是否是一个合法 tab 类型；用于反序列化时过滤脏数据。 */
export function isTaskTabType(value: unknown): value is TaskTabType {
  return typeof value === "string" && (TASK_TAB_TYPES as readonly string[]).includes(value);
}

/**
 * 去重键。`swarm-file` 用 `contentProps.swarmFile.key`，其余类型用 `contentProps.key`
 * ——上游其余类型的键名各不同（`file-preview` 是 `fileId` 等），但本仓库只用到
 * 「一个类型内按 key 去重」，所以用不冲突的收敛写法：显式给的类型优先，其余回落。
 */
export function tabDedupeKey(tab: Pick<TaskTab, "type" | "contentProps">): string | null {
  const props = tab.contentProps ?? {};
  if (tab.type === "swarm-file") {
    const file = props.swarmFile;
    const key = file && typeof file.key === "string" ? file.key : "";
    return key.length > 0 ? key : null;
  }
  const generic = props.key;
  if (typeof generic === "string" && generic.length > 0) return generic;
  if (typeof props.fileId === "string" && props.fileId.length > 0) return props.fileId;
  return null;
}

/**
 * 找到已存在的同一个 tab（E1-11 的 `findExistingTab`）。
 *
 * 类型必须先相同再比 key：`file-preview` 与 `swarm-file` 可能指向同一个 key 但
 * 是不同的面板，跨类型复用会把「文件预览」变成「工作区文件」的另一个入口。
 */
export function findExistingTab(tabs: readonly TaskTab[], type: TaskTabType, key: string): TaskTab | null {
  if (!key) return null;
  for (const tab of tabs) {
    if (tab.type !== type) continue;
    if (tabDedupeKey(tab) === key) return tab;
  }
  return null;
}

export type OpenTabResult =
  | { ok: true; tabs: TaskTab[]; tab: TaskTab; added: true; evicted: TaskTab | null }
  | { ok: true; tabs: TaskTab[]; tab: TaskTab; added: false; evicted: null }
  | { ok: false; code: "missing_dedupe_key" | "tab_limit_all_pinned"; tabs: TaskTab[] };

/**
 * 打开一个 tab。已存在则原样返回（`added: false`），不再追加——幂等，否则点两次
 * "查看文件"就会有两个一样的面板。
 *
 * 上限处淘汰「最旧的非固定 tab」。`tabs` 视为**旧 → 新**（新加的在末尾），
 * 所以淘汰第一个非固定的即可；如果全是固定 tab 就返回 `tab_limit_all_pinned`，
 * 由调用方决定是提示还是放弃——绝不偷偷关掉用户钉住的面板。
 */
export function openTab(tabs: readonly TaskTab[], next: Omit<TaskTab, "id"> & { id?: string }): OpenTabResult {
  const key = tabDedupeKey(next as Pick<TaskTab, "type" | "contentProps">);
  if (!key) {
    return { ok: false, code: "missing_dedupe_key", tabs: [...tabs] };
  }
  const existing = findExistingTab(tabs, next.type, key);
  if (existing) {
    return { ok: true, tabs: [...tabs], tab: existing, added: false, evicted: null };
  }

  const tab: TaskTab = {
    id: next.id ?? `${next.type}:${key}`,
    type: next.type,
    pinned: next.pinned === true,
    contentProps: next.contentProps ?? {},
  };

  if (tabs.length < MAX_TABS_PER_TASK) {
    return { ok: true, tabs: [...tabs, tab], tab, added: true, evicted: null };
  }

  const evictIndex = tabs.findIndex((candidate) => candidate.pinned !== true);
  if (evictIndex < 0) {
    return { ok: false, code: "tab_limit_all_pinned", tabs: [...tabs] };
  }
  const evicted = tabs[evictIndex];
  const kept = tabs.filter((_, index) => index !== evictIndex);
  return { ok: true, tabs: [...kept, tab], tab, added: true, evicted };
}

/** 关闭一个 tab（按 id）。未知 id 是无操作，返回原账本的新数组。 */
export function closeTab(tabs: readonly TaskTab[], id: string): TaskTab[] {
  return tabs.filter((tab) => tab.id !== id);
}

/* ---------------------------------------------------------------- *
 * sessionStorage 读写（SSR 安全）
 * ---------------------------------------------------------------- */

/** 最小存储接口，测试可以注入 Map 或内存对象。 */
export interface TaskTabsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** SSR / 隐私模式 / 配额满时返回 null 而不是抛：读不到就是"没有存过的 tab"。 */
function defaultStorage(): TaskTabsStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** 反序列化：形状不对的条目直接丢掉，绝不让半份数据进渲染（`readSwarmList` 同款纪律）。 */
export function parseStoredTabs(raw: unknown): TaskTab[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: TaskTab[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Partial<TaskTab>;
    if (typeof candidate.id !== "string" || !candidate.id) continue;
    if (!isTaskTabType(candidate.type)) continue;
    const props = candidate.contentProps;
    // 只在确实钉住时才物化 `pinned`：读回的形状必须与写进去的一致，否则
    // 「读 → 写 → 读」会多出一个 `pinned: false`，让上层拿 deepEqual 比对时永远不等。
    const tab: TaskTab = {
      id: candidate.id,
      type: candidate.type,
      contentProps: props && typeof props === "object" ? (props as TaskTabContentProps) : {},
    };
    if (candidate.pinned === true) tab.pinned = true;
    out.push(tab);
    if (out.length >= MAX_TABS_PER_TASK) break;
  }
  return out;
}

/**
 * 按任务分区读写：`{ "<taskId>": TaskTab[] }`。
 *
 * 上游的 `"phylo-task-tabs"` 是一个跨任务的大对象（侧栏切换任务时靠它恢复）。
 * 只存当前任务的数组会让切回去的任务丢掉面板，所以这里保留分任务结构。
 */
export function readStoredTabs(taskId: string, storage: TaskTabsStorage | null = defaultStorage()): TaskTab[] {
  if (!storage || !taskId) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(TASK_TABS_STORAGE_KEY);
  } catch {
    return [];
  }
  const byTask = parseTabMap(raw);
  return parseStoredTabs(JSON.stringify(byTask[taskId] ?? []));
}

export function writeStoredTabs(
  taskId: string,
  tabs: readonly TaskTab[],
  storage: TaskTabsStorage | null = defaultStorage(),
): boolean {
  if (!storage || !taskId) return false;
  let byTask: Record<string, unknown> = {};
  try {
    byTask = parseTabMap(storage.getItem(TASK_TABS_STORAGE_KEY));
  } catch {
    byTask = {};
  }
  byTask[taskId] = tabs.slice(0, MAX_TABS_PER_TASK);
  try {
    storage.setItem(TASK_TABS_STORAGE_KEY, JSON.stringify(byTask));
    return true;
  } catch {
    // 配额满 / 隐私模式：面板状态是**便利**，不是数据，写不进去不该让界面报错。
    return false;
  }
}

/** 整个存储值解析成分任务对象；任何异常形状都退回空对象。 */
export function parseTabMap(raw: string | null): Record<string, unknown> {
  if (typeof raw !== "string" || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

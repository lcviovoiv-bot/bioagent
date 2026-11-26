/**
 * 表格内分子结构的渲染契约（CH-1 前半截）。
 *
 * 上游用 Ketcher 做**结构编辑器**、用 RDKit（`@rdkit/rdkit`）把 SMILES 画成
 * SVG。这里只定义注入点与降级行为：
 *
 *   - 有渲染器：`renderStructureSvg` 返回 SVG 字符串，按 `${w}x${h}:${smiles}`
 *     做 LRU 缓存（与上游同 key 形状）；
 *   - 没有渲染器：返回 `{ svg: null, reason: "no_renderer" }`，单元格必须
 *     退化为原文文本 —— **不允许出现空白单元格**；
 *   - 渲染器抛错或返回空串：`{ svg: null, reason: "invalid" }`，同样退化。
 *
 * 接入 RDKit 时，在客户端初始化完成后调用一次：
 *
 *   setStructureRenderer((smiles, { width, height }) => {
 *     const mol = rdkit.get_mol(smiles);
 *     if (!mol) return null;
 *     try {
 *       if (!mol.is_valid()) return null;
 *       if (mol.has_coords() !== 2) mol.set_new_coords();
 *       return mol.get_svg_with_highlights(JSON.stringify({ width, height }));
 *     } finally {
 *       mol.delete();
 *     }
 *   });
 *
 * 同步签名是刻意的：RDKit 的 `get_mol` / `get_svg_with_highlights` 是同步
 * WASM 调用，不要把 Promise 泄进表格渲染路径。渲染器就绪后通过
 * `subscribeStructureRenderer` 通知已挂载的表格重渲一次。
 */

export type StructureRenderer = (
  smiles: string,
  opts: { width: number; height: number },
) => string | null;

export type StructureRenderFailureReason = "no_renderer" | "invalid" | "unsupported";

export type StructureRenderResult =
  | { svg: string }
  | { svg: null; reason: StructureRenderFailureReason };

/** 渲染结果缓存容量；与上游的滚动体验对齐（滚动 200 行不重算）。 */
export const STRUCTURE_RENDER_CACHE_LIMIT = 500;

type CacheEntry = string | null;

const cache = new Map<string, CacheEntry>();
let renderer: StructureRenderer | null = null;

function cacheKey(smiles: string, opts: { width: number; height: number }): string {
  return `${opts.width}x${opts.height}:${smiles}`;
}

type RendererChangeListener = () => void;

const rendererListeners = new Set<RendererChangeListener>();

/** 注入渲染器；传 null 清空（测试与关闭能力时使用）。注入会清空缓存并通知订阅者。 */
export function setStructureRenderer(fn: StructureRenderer | null): void {
  renderer = fn;
  cache.clear();
  for (const listener of rendererListeners) listener();
}

/** 当前是否已接入渲染器。 */
export function hasStructureRenderer(): boolean {
  return renderer !== null;
}

/**
 * 订阅「渲染器被注入/清空」。配合 `useSyncExternalStore`：
 * 初始化是异步的，表格首帧只能显示原文；就绪后必须重渲一次，否则用户
 * 要刷新页面才能看到结构图。
 */
export function subscribeStructureRenderer(listener: RendererChangeListener): () => void {
  rendererListeners.add(listener);
  return () => {
    rendererListeners.delete(listener);
  };
}

/** 渲染器状态快照（稳定布尔值，供 `useSyncExternalStore` 比对）。 */
export function getStructureRendererSnapshot(): boolean {
  return renderer !== null;
}

/** 服务端/水合快照：服务端进程从未注入渲染器，固定返回 false。 */
export function getStructureRendererServerSnapshot(): boolean {
  return false;
}

/** 清空 LRU 缓存（切文件 / 换尺寸时可选）。 */
export function clearStructureRenderCache(): void {
  cache.clear();
}

function remember(key: string, value: CacheEntry): void {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > STRUCTURE_RENDER_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/**
 * 渲染一个结构。同步函数：上游 RDKit 的 `get_svg_with_highlights` 也是同步的，
 * 懒加载应在注入渲染器那一侧完成，不要把 Promise 泄进表格渲染路径。
 */
export function renderStructureSvg(
  smiles: string,
  opts: { width: number; height: number },
): StructureRenderResult {
  const source = typeof smiles === "string" ? smiles.trim() : "";
  if (!source) return { svg: null, reason: "invalid" };

  // `*` 是 Markush/R 基与聚合物的连接点。它不是坏数据，只是本渲染器刻意
  // 不画的合法特征，所以单独给 `unsupported`，不能报成 `invalid` 让用户
  // 以为源数据损坏。放在渲染器判定之前，保证任何未来渲染器口径一致。
  if (source.includes("*")) return { svg: null, reason: "unsupported" };

  // 没有渲染器时不进缓存：后续注入渲染器应立刻生效。
  if (!renderer) return { svg: null, reason: "no_renderer" };

  const key = cacheKey(source, opts);
  if (cache.has(key)) {
    const hit = cache.get(key) ?? null;
    return hit == null ? { svg: null, reason: "invalid" } : { svg: hit };
  }

  let rendered: string | null = null;
  try {
    const value = renderer(source, opts);
    rendered = typeof value === "string" && value.trim().length > 0 ? value : null;
  } catch {
    // 渲染器抛错 = 这个结构画不出来，交给单元格退化为文本；
    // 不能把异常继续抛到 React 渲染树里。
    rendered = null;
  }

  remember(key, rendered);
  return rendered == null ? { svg: null, reason: "invalid" } : { svg: rendered };
}

export type StructureCellView =
  | { kind: "svg"; svg: string }
  | { kind: "text"; text: string; reason: "empty" | StructureRenderFailureReason };

/**
 * 单元格契约：给定原始值，返回「画图」或「文本 + 原因」。
 *
 * 组件只消费这个结果，不自己判断渲染器状态，避免出现「有渲染器但单元格空白」。
 */
export function resolveStructureCell(
  value: string | number | null | undefined,
  opts: { width: number; height: number },
): StructureCellView {
  const text = value == null ? "" : String(value).trim();
  if (!text) return { kind: "text", text: "", reason: "empty" };

  const result = renderStructureSvg(text, opts);
  if (result.svg !== null) return { kind: "svg", svg: result.svg };
  return { kind: "text", text, reason: result.reason };
}

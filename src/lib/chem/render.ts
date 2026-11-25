/**
 * 表格内分子结构的渲染契约（CH-1 前半截）。
 *
 * 本轮**不引入任何渲染器依赖**（上游用 Ketcher / Indigo WASM，约 4 MB，
 * 本机无法安装）。这里只定义注入点与降级行为：
 *
 *   - 有渲染器：`renderStructureSvg` 返回 SVG 字符串，按 `${w}x${h}:${smiles}`
 *     做 LRU 缓存（与上游同 key 形状）；
 *   - 没有渲染器：返回 `{ svg: null, reason: "no_renderer" }`，单元格必须
 *     退化为原文文本 —— **不允许出现空白单元格**；
 *   - 渲染器抛错或返回空串：`{ svg: null, reason: "invalid" }`，同样退化。
 *
 * 后续接入 Indigo / Ketcher 时，只需在客户端调用一次：
 *
 *   setStructureRenderer((smiles, { width, height }) => indigo.getSvg(smiles, { width, height }));
 */

export type StructureRenderer = (
  smiles: string,
  opts: { width: number; height: number },
) => string | null;

export type StructureRenderFailureReason = "no_renderer" | "invalid";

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

/** 注入渲染器；传 null 清空（测试与关闭能力时使用）。注入会清空缓存。 */
export function setStructureRenderer(fn: StructureRenderer | null): void {
  renderer = fn;
  cache.clear();
}

/** 当前是否已接入渲染器。 */
export function hasStructureRenderer(): boolean {
  return renderer !== null;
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
 * 渲染一个结构。同步函数：上游 Indigo 的 `get_svg_with_highlights` 也是同步的，
 * 懒加载应在注入渲染器那一侧完成，不要把 Promise 泄进表格渲染路径。
 */
export function renderStructureSvg(
  smiles: string,
  opts: { width: number; height: number },
): StructureRenderResult {
  const source = typeof smiles === "string" ? smiles.trim() : "";
  if (!source) return { svg: null, reason: "invalid" };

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

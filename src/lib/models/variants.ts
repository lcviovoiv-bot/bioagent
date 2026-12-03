/**
 * 变体解析与下架重定向（INV-06 §1.6 / §1.7 / §4.5）。
 *
 * 上游删模型不删 id：`ea={…}` 是一张"已下架 → 替代"的重定向表，历史会话里的
 * 老 id 靠它继续打开。直接 404/400 的实现会让老会话永远打不开，所以本模块
 * **先重定向、再判定**。
 *
 * 证据边界：`ea` 有 5 条，公开 bundle 只展开了 `fireworks/glm-5p2 →
 * fireworks/glm-5p3` 这一对，其余 4 对没有可引用的字面量。因此这里只收录
 * 有证据的那一条，其余通过 `BIOMNI_MODEL_REDIRECTS`（JSON）由运维补，绝不
 * 凭空编造映射。
 */

import { findModel, formatModelId, MODEL_CATALOG, parseModelId, type ModelEntry } from "./catalog";

/**
 * 有证据的下架重定向（`ea` 的一个已展开条目）。
 * 键是历史 id，值是当前目录里的 id。
 */
export const MODEL_REDIRECTS: Readonly<Record<string, string>> = {
  "fireworks/glm-5p2": "fireworks/glm-5p3",
};

/** 重定向链的最大长度：防御配置里出现 A→B→A 或超长链。 */
const MAX_REDIRECT_HOPS = 5;

function envRedirects(env: NodeJS.ProcessEnv): Record<string, string> {
  const raw = env.BIOMNI_MODEL_REDIRECTS?.trim();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [from, to] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof to === "string" && to.trim()) out[from] = to.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function redirectTable(env: NodeJS.ProcessEnv): Record<string, string> {
  return { ...MODEL_REDIRECTS, ...envRedirects(env) };
}

export type ModelResolution =
  | { ok: true; entry: ModelEntry; id: string; redirectedFrom: string | null }
  | { ok: false; error: "unknown_model" | "redirect_loop" };

/**
 * 解析一个模型 id：命中目录就用它；未命中则沿重定向表走，直到命中目录或用尽
 * 跳数。返回 `redirectedFrom` 让调用方知道"这是老 id，已映射"。
 */
export function resolveModelId(id: string, env: NodeJS.ProcessEnv = process.env): ModelResolution {
  const normalized = id.trim();
  if (!normalized) return { ok: false, error: "unknown_model" };

  const direct = findModel(normalized);
  if (direct) return { ok: true, entry: direct, id: normalized, redirectedFrom: null };

  const table = redirectTable(env);
  const seen = new Set<string>([normalized]);
  let current = normalized;
  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop += 1) {
    const next = table[current];
    if (!next) return { ok: false, error: "unknown_model" };
    if (seen.has(next)) return { ok: false, error: "redirect_loop" };
    seen.add(next);
    const entry = findModel(next);
    if (entry) return { ok: true, entry, id: next, redirectedFrom: normalized };
    current = next;
  }
  return { ok: false, error: "redirect_loop" };
}

/** 一个 id 是否可用于建模（目录命中或被重定向到目录命中）。 */
export function isKnownModelId(id: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveModelId(id, env).ok;
}

/**
 * 生成某条目录项的"同 provider / 同 effort / 同 fast_mode"的展示串。
 * 只做规范化：`formatModelId(parseModelId(id))` 与上游语法等价。
 */
export function canonicalModelId(id: string): string {
  const parsed = parseModelId(id);
  return formatModelId(parsed);
}

/** 目录里出现过的全部 effort 取值（用于校验 `effort` 维度）。 */
export const MODEL_EFFORTS = Array.from(
  new Set(
    MODEL_CATALOG.map((entry) => entry.effort).filter((effort): effort is Exclude<ModelEntry["effort"], null> => effort !== null),
  ),
);

/** 按 provider 分组（选择器分组渲染用）。 */
export function modelsByProvider(): Record<string, ModelEntry[]> {
  const grouped: Record<string, ModelEntry[]> = {};
  for (const entry of MODEL_CATALOG) {
    (grouped[entry.provider] ??= []).push(entry);
  }
  return grouped;
}

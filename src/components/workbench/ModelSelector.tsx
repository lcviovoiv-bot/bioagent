"use client";

/**
 * 模型档位选择器（对齐 INV-06 §1.4 / §4.4 / §4.7）。
 *
 * 三条硬约束，每条都对应上游一个具体实现，不是设计偏好：
 *
 * 1. **三态渲染**：`showModelSelector` 是 `null | true | false`，只有严格 `true`
 *    才渲染（上游 `eN(){ return !0===features.showModelSelector }`）。`null`
 *    表示"未配置"，此时选择器隐藏、模型由服务端 `default_profile` 决定
 *    —— 硬编码回 `standard` 会丢掉这个语义。
 * 2. **剔除 fast**：服务端可以返回 `fast`，但前端 `ec=new Set(["fast"])` 把它
 *    从列表里去掉（历史兼容档，实际由 standard 内的 fast 变体承担）。
 * 3. **服务端优先、3 档兜底**：`GET /api/agent/model-profiles` 有 `profiles`
 *    就用它，否则用 `SELECTOR_FALLBACK_PROFILES`（standard/fast/premium）。
 *
 * 选择结果持久化在 `localStorage["phylo-model-profile"]`（与上游同键），
 * 调用方通过 `onProfileChange` 把值送进会话创建请求的 `model_profile` 字段。
 */

import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  MODEL_PROFILE_LABELS,
  profilesForSelector,
  shouldRenderModelSelector,
  type ModelProfileId,
  type ModelProfileOption,
} from "@/lib/models";

export const MODEL_PROFILE_STORAGE_KEY = "phylo-model-profile";

export type ModelSelectorProps = {
  /**
   * 编译期 `features.showModelSelector` 原样传入：`null` = 未配置（隐藏）、
   * `true` = 显示、`false` = 强制隐藏。
   */
  showModelSelector: boolean | null;
  /** 受控值；不传则组件自己从 localStorage 恢复。 */
  value?: ModelProfileId | null;
  onProfileChange?: (profile: ModelProfileId) => void;
  /** 服务端返回的档位列表；不传则组件自行请求。 */
  profiles?: ModelProfileOption[];
  disabled?: boolean;
  className?: string;
};

export function loadStoredProfile(): ModelProfileId | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(MODEL_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    // 只接受选择器里真实存在的档位；历史残留值（如 "max"）不自动改写选择器状态。
    return profilesForSelector(null).some((option) => option.profile_id === raw) ? (raw as ModelProfileId) : null;
  } catch {
    return null;
  }
}

export function storeProfile(profile: ModelProfileId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MODEL_PROFILE_STORAGE_KEY, profile);
  } catch {
    /* 隐私模式下 localStorage 可能不可写；选择仍然对本轮有效 */
  }
}

/** 拉一次档位列表；失败就用 3 档兜底，绝不让选择器因为网络抖动消失。 */
export function useModelProfiles(provided?: ModelProfileOption[]): ModelProfileOption[] {
  const [fetched, setFetched] = useState<ModelProfileOption[] | null>(null);

  useEffect(() => {
    if (provided && provided.length > 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/agent/model-profiles", { headers: { accept: "application/json" } });
        if (!response.ok) return;
        const body: unknown = await response.json();
        const rows =
          body && typeof body === "object" && Array.isArray((body as { profiles?: unknown }).profiles)
            ? ((body as { profiles: ModelProfileOption[] }).profiles ?? [])
            : [];
        if (!cancelled && rows.length > 0) setFetched(rows);
      } catch {
        /* 兜底列表已经够用 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [provided]);

  return useMemo(() => profilesForSelector(provided ?? fetched), [provided, fetched]);
}

export function ModelSelector({
  showModelSelector,
  value,
  onProfileChange,
  profiles,
  disabled = false,
  className,
}: ModelSelectorProps) {
  const options = useModelProfiles(profiles);
  const [internal, setInternal] = useState<ModelProfileId | null>(null);

  useEffect(() => {
    if (value !== undefined) return;
    setInternal(loadStoredProfile());
  }, [value]);

  const selected = value ?? internal ?? options[0]?.profile_id ?? "standard";

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const next = event.target.value as ModelProfileId;
      setInternal(next);
      storeProfile(next);
      onProfileChange?.(next);
    },
    [onProfileChange],
  );

  // 三态：null / false 都不渲染，只有 true 才渲染。
  if (!shouldRenderModelSelector(showModelSelector)) return null;

  return (
    <label className={className ?? "inline-flex items-center text-sm"}>
      <span className="sr-only">Model</span>
      <select
        data-testid="model-selector"
        className="h-8 cursor-pointer rounded-lg border border-transparent bg-transparent px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:border-border focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        value={selected}
        disabled={disabled || options.length === 0}
        onChange={handleChange}
      >
        {options.map((option) => (
          <option key={option.profile_id} value={option.profile_id}>
            {option.label || MODEL_PROFILE_LABELS[option.profile_id]}
          </option>
        ))}
      </select>
    </label>
  );
}

export default ModelSelector;

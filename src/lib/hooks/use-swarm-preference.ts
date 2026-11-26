"use client";

import { useSyncExternalStore } from "react";
import { readSwarmPreference } from "@/lib/agent/swarm/pref";

/**
 * 集群偏好的订阅点。
 *
 * cookie 没有 change 事件：同一标签页里靠这个自定义事件通知订阅者，跨标签页靠
 * 下次读取。抽成 hook 是为了让**开关**和**任务页的流程卡**订阅同一份状态——
 * 两边各写一份 `useSyncExternalStore` 迟早会出现「开关亮了、卡片还说未开启」。
 */
export const SWARM_PREF_EVENT = "bioagent-swarm-pref-change";

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(SWARM_PREF_EVENT, onChange);
  return () => window.removeEventListener(SWARM_PREF_EVENT, onChange);
}

/** SSR 一律按关闭渲染，挂载后由 useSyncExternalStore 切到真实 cookie 值。 */
function serverSnapshot(): boolean {
  return false;
}

export function useSwarmPreference(): boolean {
  return useSyncExternalStore(subscribe, readSwarmPreference, serverSnapshot);
}

/** 写入偏好并通知同标签页订阅者（跨标签页由下次读取兜底）。 */
export function notifySwarmPreferenceChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SWARM_PREF_EVENT));
}

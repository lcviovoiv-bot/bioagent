"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PANEL_VISIBILITY,
  isDefaultVisibility,
  readPanelVisibility,
  writePanelVisibility,
  type PanelVisibility,
  type PrefStorage,
} from "@/lib/workbench/layout-prefs";
import type { LayoutPanelKey } from "@/components/workbench/biomni/overlays";

/**
 * 布局分区显隐 + 持久化（`notes-layout-persist`）。
 *
 * 首帧必须与 SSR 一致，所以初始值恒为默认全开，真实偏好在 effect 里补读 ——
 * 采用与 `useDragWidth` / `useDragSplitPercent` 相同的一拍延迟，避免 hydration
 * 不匹配。SSR 阶段（无 window）直接跳过读写。
 */
export type PanelVisibilityApi = {
  visible: PanelVisibility;
  /** 该分区当前是否显示。 */
  isVisible: (key: LayoutPanelKey) => boolean;
  toggle: (key: LayoutPanelKey) => void;
  setVisible: (key: LayoutPanelKey, on: boolean) => void;
  /** 一键回到「四个全开」。 */
  reset: () => void;
  /** 已回到默认（用于菜单里置灰复位项）。 */
  atDefault: boolean;
};

function browserStorage(): PrefStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function usePanelVisibility(storageKeySlot?: PrefStorage | null): PanelVisibilityApi {
  // 显式传入 storage 时（测试）直接用它；否则用浏览器 localStorage。
  const storage = useMemo(
    () => (storageKeySlot === undefined ? browserStorage() : storageKeySlot),
    [storageKeySlot],
  );
  const [visible, setState] = useState<PanelVisibility>({ ...DEFAULT_PANEL_VISIBILITY });

  useEffect(() => {
    setState(readPanelVisibility(storage));
  }, [storage]);

  const persist = useCallback(
    (next: PanelVisibility) => {
      setState(next);
      writePanelVisibility(storage, next);
    },
    [storage],
  );

  const toggle = useCallback(
    (key: LayoutPanelKey) => {
      setState((current) => {
        const next = { ...current, [key]: !current[key] };
        writePanelVisibility(storage, next);
        return next;
      });
    },
    [storage],
  );

  const setVisible = useCallback(
    (key: LayoutPanelKey, on: boolean) => {
      setState((current) => {
        if (current[key] === on) return current;
        const next = { ...current, [key]: on };
        writePanelVisibility(storage, next);
        return next;
      });
    },
    [storage],
  );

  const reset = useCallback(() => persist({ ...DEFAULT_PANEL_VISIBILITY }), [persist]);

  const isVisible = useCallback((key: LayoutPanelKey) => visible[key] !== false, [visible]);

  return {
    visible,
    isVisible,
    toggle,
    setVisible,
    reset,
    atDefault: isDefaultVisibility(visible),
  };
}

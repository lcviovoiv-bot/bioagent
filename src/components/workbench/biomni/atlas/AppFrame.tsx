"use client";

import { useEffect, useRef, useState } from "react";
import type { AppId } from "./app-meta";
import { AppPanelChrome } from "./AppPanelChrome";

/**
 * Captured app surface for the task page (site-click-tour 011–013): the app tab,
 * breadcrumb and the upstream bundle in a same-origin iframe. The parent-side
 * bridge answers the bundle's phylo-app handshake (app.query / app.getFileUrl /
 * app.setViewState) from the archived query snapshots in public/bioagent-apps.
 */

import { attachAppBridge } from "./app-bridge";
import { applyFrameLocalization } from "./localize-frame";
import { disposeAtlasCapture, installAtlasCaptureLabels } from "./capture-labels";
import { useI18n } from "@/lib/i18n";

export function AppFrame({
  appId,
  tabTitle,
  initialBreadcrumb = "index",
  onClose,
}: {
  appId: AppId;
  tabTitle: string;
  initialBreadcrumb?: string;
  onClose?: () => void;
}) {
  const [breadcrumb, setBreadcrumb] = useState(initialBreadcrumb);
  const [loading, setLoading] = useState(true);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const { locale } = useI18n();

  // 语言切换后重新套用一次复刻页的本地化（切换不重载 iframe）。
  useEffect(() => {
    applyFrameLocalization(iframeRef.current, locale);
    // 采集状态标记的文案跟着语言变；索引已缓存，这次调用只重写已有标记。
    if (appId === "target-atlas") installAtlasCaptureLabels(iframeRef.current, locale);
  }, [locale, appId]);

  useEffect(() => {
    setBreadcrumb(initialBreadcrumb);
    setLoading(true);
    if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
    // The captured app can stay blank when its query snapshot has no matching row;
    // stop the spinner once the bundle has had time to paint rather than spinning forever.
    fallbackTimer.current = setTimeout(() => setLoading(false), 15000);
    return () => {
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
    };
  }, [appId, initialBreadcrumb]);

  useEffect(() => {
    const frame = iframeRef.current;
    const cleanup = attachAppBridge(
      appId,
      {
        onReady: () => setLoading(false),
        onPageTitle: (title) => setBreadcrumb(title),
      },
      frame,
    );
    // Attach the bridge before the bundle boots so its first app.query is answered.
    setFrameSrc(`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/index.html`);
    return () => {
      cleanup();
      // 标注层的观察器与点击守卫只服务当前 document，面板卸载时一并拆掉。
      disposeAtlasCapture(frame?.contentDocument ?? null);
    };
  }, [appId]);

  return (
    <AppPanelChrome tabTitle={tabTitle} breadcrumb={breadcrumb} onClose={onClose}>
      <div className="relative h-full w-full bg-white">
        <iframe
          ref={iframeRef}
          title={tabTitle}
          src={frameSrc ?? undefined}
          data-app-src={`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/index.html`}
          className="h-full w-full border-0 bg-white"
          // Captured 013 shows the bundle document title ("Target Atlas") in the
          // breadcrumb before the first app-state carries the dashboard title.
          onLoad={() => {
            const bundleTitle = iframeRef.current?.contentDocument?.title?.trim();
            if (bundleTitle) setBreadcrumb((current) => (current === initialBreadcrumb ? bundleTitle : current));
            applyFrameLocalization(iframeRef.current, locale);
            // 表格行由 bundle 渲染：等它的文档就绪后再按索引标注「未采集」。
            if (appId === "target-atlas") installAtlasCaptureLabels(iframeRef.current, locale);
          }}
        />
        {loading ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-[18px] bg-[#F9FAFB] text-[20px] text-[#5C6470]">
            <span
              aria-hidden="true"
              className="h-6 w-6 animate-spin rounded-full border-[2.5px] border-[#E3E8EF] border-t-[#4176E6]"
            />
            <span>{locale === "en" ? "Loading app..." : "正在加载应用…"}</span>
          </div>
        ) : null}
      </div>
    </AppPanelChrome>
  );
}

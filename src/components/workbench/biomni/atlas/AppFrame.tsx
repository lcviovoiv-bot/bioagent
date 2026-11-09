"use client";

import { useCallback, useState } from "react";
import { APP_META, type AppId } from "./app-meta";
import { AppPanelChrome } from "./AppPanelChrome";
import { appBundleHref, useAppBridge } from "./use-app-bridge";

/**
 * Inline app panel inside a task session (BiomniWorkbench).
 *
 * site-click-tour 011–012 show the breadcrumb as the literal string the caller
 * passes (`"index"`) while the iframe is still loading. Shot 013 replaces that
 * with the iframe document title (`app-state.pageTitle`, "Target Atlas").
 * `APP_META[appId].breadcrumb` is only the fallback when the caller passes an
 * empty label; the dedicated app route keeps using that longer label itself.
 */
export function AppFrame({
  appId,
  tabTitle,
  initialBreadcrumb,
  onClose,
}: {
  appId: AppId;
  tabTitle: string;
  initialBreadcrumb: string;
  onClose: () => void;
}) {
  const fallback = APP_META[appId].breadcrumb;
  const start = initialBreadcrumb.trim() ? initialBreadcrumb : fallback;
  const frameKey = `${appId}\0${start}`;
  const [report, setReport] = useState<{ key: string; title: string } | null>(null);

  const onPageTitle = useCallback((pageTitle: string) => {
    const next = pageTitle.trim();
    if (next) setReport({ key: frameKey, title: next });
  }, [frameKey]);
  useAppBridge(appId, { onPageTitle });

  const breadcrumb = report?.key === frameKey ? report.title : start;

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <AppPanelChrome tabTitle={tabTitle} breadcrumb={breadcrumb} onClose={onClose}>
        <iframe
          title={tabTitle}
          src={appBundleHref(appId)}
          className="h-full w-full border-0 bg-white"
        />
      </AppPanelChrome>
    </div>
  );
}

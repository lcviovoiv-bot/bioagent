"use client";

/**
 * A08 — 更新日志铃铛（本地红点 + 跨设备回执）
 *
 * 判定与上游逐字一致：`latest.changelog_id` 不在 `localStorage["dismissed-changelogs"]`
 * 里 → 亮红点（上游是自动弹窗）。写回时 `slice(-50)`，只留最近 50 条。
 *
 * 我方额外做一件事：把已读回执同步到服务端（`POST /api/changelogs/read`），
 * 于是换设备/清缓存后不会"全部重新弹"。服务端不可用时静默降级为纯本地，
 * 不影响红点正确性——本地始终是第一事实。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isUnread,
  mergeDismissed,
  readDismissed,
  rememberDismissed,
  writeDismissed,
  type StorageLike,
} from "@/app/api/changelogs/_lib/dismissed";

type Changelog = {
  changelog_id: string;
  title: string;
  summary: string;
  content: string;
  published_at: string;
  tags: string[];
};

function safeStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function OrgChangelogBell() {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [latest, setLatest] = useState<Changelog | null>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setDismissed(readDismissed(safeStorage()));
    let cancelled = false;
    void (async () => {
      try {
        const [latestResponse, receiptResponse] = await Promise.all([
          fetch("/api/changelogs/latest", { credentials: "same-origin" }),
          fetch("/api/changelogs/read", { credentials: "same-origin" }),
        ]);
        const latestBody = (await latestResponse.json().catch(() => null)) as Changelog | null;
        const receipt = (await receiptResponse.json().catch(() => ({}))) as { dismissed_ids?: string[] };
        if (cancelled) return;
        setLatest(latestBody ?? null);
        if (Array.isArray(receipt.dismissed_ids) && receipt.dismissed_ids.length > 0) {
          // 服务端回执并入本地（本地优先，且仍受 50 条上限约束）。
          setDismissed(writeDismissed(safeStorage(), mergeDismissed(readDismissed(safeStorage()), receipt.dismissed_ids)));
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const unread = useMemo(() => ready && isUnread(latest?.changelog_id, dismissed), [dismissed, latest?.changelog_id, ready]);

  const dismissLatest = useCallback(() => {
    if (!latest) return;
    const next = writeDismissed(safeStorage(), rememberDismissed(dismissed, latest.changelog_id));
    setDismissed(next);
    setOpen(false);
    // 回执失败不影响本地已读；下一次打开会再试。
    void fetch("/api/changelogs/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ changelog_id: latest.changelog_id, local_ids: next }),
    }).catch(() => undefined);
  }, [dismissed, latest]);

  return (
    <div className="relative inline-block" data-testid="org-changelog-bell">
      <button
        type="button"
        aria-label={unread ? "有新的更新日志" : "更新日志"}
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
      >
        <span aria-hidden="true">📣</span>
        {unread && (
          <span
            data-testid="org-changelog-dot"
            className="absolute right-1 top-1 h-2 w-2 rounded-full bg-destructive"
          />
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-80 rounded-md border bg-background p-3 shadow-lg">
          {latest ? (
            <>
              <p className="text-xs font-semibold">{latest.title}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{latest.summary}</p>
              <p className="mt-2 whitespace-pre-wrap text-[11px] leading-5">{latest.content}</p>
              <div className="mt-3 flex justify-end gap-2">
                <a className="text-[11px] underline" href="/changelog" onClick={dismissLatest}>
                  查看全部
                </a>
                <button type="button" className="rounded border px-2 py-0.5 text-[11px]" onClick={dismissLatest}>
                  知道了
                </button>
              </div>
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">暂无更新</p>
          )}
        </div>
      )}
    </div>
  );
}

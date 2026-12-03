"use client";

/**
 * 条款页底部的「我已阅读并同意」入口。
 *
 * 只做一件事：把用户对**当前版本**的同意落到 `POST /api/users/me/tos`，
 * 并把「已同意哪一版、什么时候」显示回页面。不新造全屏拦截层——站点没有
 * 既有的首次进入弹条款交互，强行加一层拦截会把注册/浏览流程卡住，那是产品
 * 决策，不在本批范围。
 *
 * 未登录（401）时整块不渲染：匿名访客没有可记录的主体，也没有账号可绑定。
 */

import { useCallback, useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";

type TosState = {
  currentVersion: string;
  acceptedVersion: string | null;
  acceptedAt: string | null;
  needsAcceptance: boolean;
};

/** ISO 时间戳 → 本地 `YYYY-MM-DD`。合规展示关心「哪一天」，不显示时分秒。 */
function localDate(iso: string | null): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${at.getFullYear()}-${month}-${day}`;
}

export function TosAcceptance() {
  const { t } = useI18n();
  const [state, setState] = useState<TosState | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/users/me/tos", { headers: authHeaders(), cache: "no-store" });
        // 401 / 503 都不展示：没登录就没有记录主体，读不到就不假装有记录。
        if (!alive || !res.ok) return;
        const data = (await res.json()) as TosState;
        if (!alive) return;
        setState(data);
        setVisible(true);
      } catch {
        /* 网络失败：保持整块隐藏，不占版面 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const accept = useCallback(async () => {
    if (!state || busy) return;
    setBusy(true);
    setError("");
    try {
      // 显式带版本：服务端只接受当前版本，旧版缓存会得到 400，而不是被静默记成新版。
      const res = await fetch("/api/users/me/tos", {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ version: state.currentVersion }),
      });
      if (!res.ok) {
        setError(t("legal.tosAcceptFailed"));
        return;
      }
      setState((await res.json()) as TosState);
    } catch {
      setError(t("legal.tosAcceptFailed"));
    } finally {
      setBusy(false);
    }
  }, [busy, state, t]);

  if (!visible || !state) return null;

  return (
    <section
      aria-label={t("legal.tosTitle")}
      data-tos-acceptance
      className="rounded-xl border border-border bg-muted/30 p-4"
    >
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
        {t("legal.tosTitle")}
      </p>
      {state.needsAcceptance ? (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            v{state.currentVersion}
          </p>
          <button
            type="button"
            onClick={accept}
            disabled={busy}
            data-tos-accept-button
            className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t("legal.tosAccepting") : t("legal.tosAccept")}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground" data-tos-accepted>
          {t("legal.tosAccepted", {
            date: localDate(state.acceptedAt),
            version: state.acceptedVersion ?? state.currentVersion,
          })}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

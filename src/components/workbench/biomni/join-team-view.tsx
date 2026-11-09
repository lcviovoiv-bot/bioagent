"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Users } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { T } from "@/lib/i18n";

type Lookup = {
  organization: { id: string; name: string };
  role: string;
  expiresAt: string;
  phoneMatches: boolean;
};

const MESSAGES: Record<string, string> = {
  invitation_not_found: "邀请不存在或已被撤销，请向团队管理员重新索取链接。",
  invitation_used: "该邀请已被使用。",
  invitation_expired: "该邀请已过期，请联系团队管理员重新邀请。",
  invitation_forbidden: "当前登录账号不是被邀请的手机号，请切换账号后重试。",
  already_member: "当前账号已经是该团队成员。",
  invalid_invitation: "邀请链接不完整或格式不正确。",
  invitations_unavailable: "邀请服务暂不可用，请稍后重试。",
};

function roleLabel(role: string) {
  return role === "owner" ? "组织管理员" : "成员";
}

/**
 * Invitation landing page: shows the organization and offered role, then
 * accepts only when the signed-in account's phone matches the invitation.
 * Deliberately rendered without the workbench shell so an unauthenticated
 * visitor sees the login prompt instead of an automatic redirect loop.
 */
export function JoinTeamView() {
  const token = useSearchParams()?.get("token") ?? "";
  const [status, setStatus] = useState<"loading" | "ready" | "blocked" | "done">("loading");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [message, setMessage] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/organizations/invitations/lookup", {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
          signal: controller.signal,
        });
        const body = (await response.json().catch(() => null)) as (Lookup & { error?: string }) | null;
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setStatus("blocked");
          setNeedsLogin(true);
          setMessage("请先登录，再重新打开这条邀请链接。");
          return;
        }
        if (!response.ok || !body || typeof body !== "object") {
          setStatus("blocked");
          setMessage(MESSAGES[body?.error ?? ""] ?? "无法读取这条邀请，请稍后重试。");
          return;
        }
        if (!body.phoneMatches) {
          setStatus("blocked");
          setLookup(body);
          setMessage(`这条邀请是发给另一个手机号的，请用被邀请的手机号登录后再打开。`);
          return;
        }
        setLookup(body);
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) {
          setStatus("blocked");
          setMessage("无法读取这条邀请，请稍后重试。");
        }
      }
    })();
    return () => controller.abort();
  }, [token]);

  async function accept() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/organizations/invitations/accept", {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = (await response.json().catch(() => null)) as
        | { organization?: { name?: string }; role?: string; error?: string }
        | null;
      if (!response.ok) {
        setMessage(MESSAGES[body?.error ?? ""] ?? "接受邀请失败，请稍后重试。");
        return;
      }
      setLookup((current) =>
        current ? { ...current, organization: { id: current.organization.id, name: body?.organization?.name ?? current.organization.name } } : current,
      );
      setStatus("done");
    } catch {
      setMessage("接受邀请失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  const viewStatus = token ? status : "blocked";
  const viewMessage = token ? message : "链接缺少邀请码，请向团队管理员重新索取邀请链接。";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Users className="h-4 w-4" />
          <span className="text-sm"><T>{"团队邀请"}</T></span>
        </div>

        {viewStatus === "loading" && <p role="status" className="mt-4 text-sm text-muted-foreground"><T>{"正在读取邀请…"}</T></p>}

        {viewStatus === "ready" && lookup && (
          <div className="mt-4 space-y-4">
            <div>
              <h1 className="text-xl font-semibold"><T>{"加入「"}</T>{lookup.organization.name}」</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                <T>{"受邀角色："}</T>{roleLabel(lookup.role)} <T>{"· 邀请有效期至"}</T>{new Date(lookup.expiresAt).toLocaleString("zh-CN")}
              </p>
            </div>
            <p className="text-xs text-muted-foreground"><T>{"接受后你会获得该团队的协作与共享权限，可随时由管理员调整或撤销。"}</T></p>
            {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void accept()}
                className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {busy ? "加入中…" : "接受邀请"}
              </button>
              <Link href="/workbench/settings/team" className="rounded-md border px-4 py-2 text-sm"><T>{"稍后再说"}</T></Link>
            </div>
          </div>
        )}

        {viewStatus === "done" && (
          <div className="mt-4 space-y-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-primary" />
              <h1 className="text-xl font-semibold"><T>{"已加入"}</T>{lookup ? `「${lookup.organization.name}」` : "团队"}</h1>
            </div>
            <p className="text-sm text-muted-foreground"><T>{"你现在可以在团队设置中查看成员与共享资源。"}</T></p>
            <Link href="/workbench/settings/team" className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><T>{"进入团队设置"}</T></Link>
          </div>
        )}

        {viewStatus === "blocked" && (
          <div className="mt-4 space-y-3">
            <h1 className="text-lg font-semibold"><T>{"无法接受邀请"}</T></h1>
            <p role="alert" className="text-sm text-muted-foreground">{viewMessage}</p>
            {needsLogin && (
              <Link href="/login" className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><T>{"去登录"}</T></Link>
            )}
            <p className="text-xs text-muted-foreground"><T>{"登录后请从原消息中重新打开邀请链接。"}</T></p>
          </div>
        )}
      </div>
    </div>
  );
}

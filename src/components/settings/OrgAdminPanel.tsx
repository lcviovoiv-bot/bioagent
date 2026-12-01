"use client";

/**
 * A08 — 组织成员管理面板（上游写面的可视化层）
 *
 * 三条与后端一一对应的 UI 规则：
 *  1. **最后一名管理员**：按钮禁用只是 UX，真正的拦截在服务端事务里；
 *     前端必须把 409 `last_admin` 映射成可读文案，而不是静默失败。
 *  2. **idp_managed**：写操作整体隐藏并给出解释，同时保留"只读列表"。
 *  3. 迁移期两套路径并存：这里走兼容面 `/api/users/{uid}/organizations/{org}/<verb>`，
 *     与旧 `/api/organizations/{org}/members` 并存互不破坏。
 */
import { useCallback, useEffect, useMemo, useState } from "react";

type Member = { userId: string; role: "owner" | "member" | string; status: "active" | "revoked" | string };
type Overview = {
  organization: {
    id: string;
    name: string;
    slug: string;
    status: string;
    my_role: "admin" | "member";
    member_count: number;
    is_owner: boolean;
  };
};
type Invitation = { id: string; inviteePhone?: string; invitee_phone?: string; role: string; status: string; expiresAt?: string; expires_at?: string };
type PendingMine = { id: string; organization_name: string; role: string; expires_at: string };

const ERROR_TEXT: Record<string, string> = {
  last_admin: "不能移除或降级最后一名管理员，请先指定新的管理员",
  admins_only: "只有组织管理员可以执行该操作",
  protected_membership: "不能修改主所有者或你自己的成员关系",
  idp_managed: "该成员由 IdP/SCIM 托管，请在你的身份提供方修改",
  membership_unchanged: "成员状态没有变化",
  membership_changed: "成员信息已被其他人修改，请刷新后重试",
  forbidden: "无权操作该成员",
};

async function call<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T | { error?: string } }> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => ({}))) as T | { error?: string };
  return { ok: response.ok, status: response.status, data };
}

export function OrgAdminPanel({ organizationId }: { organizationId: string }) {
  const [overview, setOverview] = useState<Overview["organization"] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [mine, setMine] = useState<PendingMine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [invitePhone, setInvitePhone] = useState("");

  const isAdmin = overview?.my_role === "admin";
  // 管理模式由服务端在写操作时裁决；这里只用它决定是否展示"托管说明"，
  // 真正的 403 由每次写请求返回（前端不做授权判断）。
  const [idpManaged, setIdpManaged] = useState(false);

  const reload = useCallback(async () => {
    const [orgResponse, memberResponse, inviteResponse, mineResponse] = await Promise.all([
      call<Overview>(`/api/organizations/${organizationId}`),
      call<{ members: Member[] }>(`/api/organizations/${organizationId}/members?take=100`),
      call<{ invitations: Invitation[] }>(`/api/organizations/${organizationId}/invitations`),
      call<{ invitations: PendingMine[] }>(`/api/organizations/invitations`),
    ]);
    if (orgResponse.ok && "organization" in orgResponse.data) setOverview(orgResponse.data.organization);
    if (memberResponse.ok && "members" in memberResponse.data) setMembers(memberResponse.data.members);
    if (inviteResponse.ok && "invitations" in inviteResponse.data) setInvitations(inviteResponse.data.invitations);
    if (mineResponse.ok && "invitations" in mineResponse.data) setMine(mineResponse.data.invitations);
  }, [organizationId]);

  useEffect(() => { void reload(); }, [reload]);

  const activeAdmins = useMemo(
    () => members.filter((member) => member.role === "owner" && member.status === "active").length,
    [members],
  );

  const mutate = useCallback(async (key: string, url: string, init: RequestInit) => {
    setBusy(key);
    setError(null);
    const result = await call<{ member?: Member }>(url, init);
    setBusy(null);
    if (!result.ok) {
      const code = (result.data as { error?: string }).error ?? "unavailable";
      setIdpManaged(code === "idp_managed");
      setError(ERROR_TEXT[code] ?? "操作失败，请稍后重试");
      return false;
    }
    await reload();
    return true;
  }, [reload]);

  const base = `/api/users`;
  const verb = (userId: string, suffix: string) => `${base}/${encodeURIComponent(userId)}/organizations/${organizationId}${suffix}`;

  return (
    <section className="space-y-4" data-testid="org-admin-panel">
      <header className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">组织成员</h2>
          <p className="text-xs text-muted-foreground">
            {overview ? `${overview.name} · ${overview.member_count} 名成员 · ${activeAdmins} 名管理员` : "加载中…"}
          </p>
        </div>
      </header>

      {idpManaged && (
        <p data-testid="org-idp-notice" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          你的企业使用 IdP/SCIM 托管成员关系：角色、部门与停用请在你的身份提供方修改，此处仅可查看。
        </p>
      )}
      {error && (
        <p data-testid="org-admin-error" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}

      <ul className="divide-y rounded-md border">
        {members.map((member) => {
          const isLastAdmin = member.role === "owner" && member.status === "active" && activeAdmins <= 1;
          const protectedMember = idpManaged || !isAdmin || isLastAdmin;
          return (
            <li key={member.userId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 truncate font-mono">{member.userId}</span>
              <span className={`rounded px-1.5 py-0.5 ${member.role === "owner" ? "bg-primary/15 text-primary" : "bg-muted"}`}>
                {member.role === "owner" ? "管理员" : "成员"}
              </span>
              <span className={member.status === "active" ? "text-emerald-600" : "text-muted-foreground"}>
                {member.status === "active" ? "已激活" : "已停用"}
              </span>
              <button
                type="button"
                className="rounded border px-2 py-0.5 disabled:opacity-40"
                disabled={protectedMember || busy === `role-${member.userId}`}
                title={isLastAdmin ? "最后一名管理员不可降级" : undefined}
                onClick={() => void mutate(`role-${member.userId}`, verb(member.userId, "/role"), {
                  method: "PATCH",
                  body: JSON.stringify({ role: member.role === "owner" ? "member" : "owner" }),
                })}
              >
                {member.role === "owner" ? "降为成员" : "设为管理员"}
              </button>
              <button
                type="button"
                className="rounded border px-2 py-0.5 disabled:opacity-40"
                disabled={protectedMember || busy === `status-${member.userId}`}
                onClick={() => void mutate(`status-${member.userId}`, verb(member.userId, member.status === "active" ? "/deactivate" : "/reactivate"), { method: "POST" })}
              >
                {member.status === "active" ? "停用" : "恢复"}
              </button>
              <button
                type="button"
                className="rounded border px-2 py-0.5 text-destructive disabled:opacity-40"
                disabled={protectedMember || busy === `remove-${member.userId}`}
                onClick={() => void mutate(`remove-${member.userId}`, verb(member.userId, ""), { method: "DELETE" })}
              >
                移除
              </button>
            </li>
          );
        })}
      </ul>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">待处理邀请</h3>
        {invitations.length === 0 && <p className="text-xs text-muted-foreground">暂无待处理邀请</p>}
        <ul className="space-y-1">
          {invitations.map((invitation) => (
            <li key={invitation.id} className="flex items-center gap-2 text-xs">
              <span className="font-mono">{invitation.inviteePhone ?? invitation.invitee_phone ?? invitation.id}</span>
              <span className="text-muted-foreground">{invitation.status}</span>
            </li>
          ))}
        </ul>
        {isAdmin && !idpManaged && (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const phone = invitePhone.trim();
              if (!phone) return;
              void mutate("invite", `/api/organizations/${organizationId}/invitations`, {
                method: "POST",
                body: JSON.stringify({ inviteePhone: phone, role: "member" }),
              }).then((ok) => { if (ok) setInvitePhone(""); });
            }}
          >
            <input
              className="h-8 flex-1 rounded border px-2 text-xs"
              placeholder="手机号"
              value={invitePhone}
              onChange={(event) => setInvitePhone(event.target.value)}
            />
            <button type="submit" className="h-8 rounded border px-3 text-xs disabled:opacity-40" disabled={busy === "invite"}>
              发送邀请
            </button>
          </form>
        )}
      </div>

      <div className="space-y-1">
        <h3 className="text-xs font-semibold">我收到的邀请</h3>
        {mine.length === 0 && <p className="text-xs text-muted-foreground">没有待接受的邀请</p>}
        <ul className="space-y-1">
          {mine.map((invitation) => (
            <li key={invitation.id} className="text-xs">
              {invitation.organization_name} · {invitation.role === "owner" ? "管理员" : "成员"} ·{" "}
              {new Date(invitation.expires_at).toLocaleDateString("zh-CN")} 前有效
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

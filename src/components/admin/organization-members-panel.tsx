"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

type Member = { userId: string; role: string; status: string };
const message = (status: number) => status === 401 ? "请先登录组织用户账户。" : status === 403 ? "当前用户没有此组织的成员管理权限，或目标成员受保护。" : status === 409 ? "成员状态已改变或受组织所有者约束，请刷新后重试。" : "成员服务暂不可用，请稍后重试。";

/** Uses organization-user authentication, never the platform ops session. */
export function OrganizationMembersPanel({ organizationId }: { organizationId: string }) {
  return <OrganizationMemberManager key={organizationId} organizationId={organizationId} />;
}

function OrganizationMemberManager({ organizationId }: { organizationId: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Member | null>(null);
  const [role, setRole] = useState("member");
  const [status, setStatus] = useState("active");
  const [reason, setReason] = useState("");
  const [skip, setSkip] = useState(0);
  const [total, setTotal] = useState(0);
  function refresh(nextSkip = skip) {
    setLoading(true); setError(""); setMembers([]); setSelected(null);
    setSkip(nextSkip); setRevision((r) => r + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/organizations/${encodeURIComponent(organizationId)}/members?take=25&skip=${skip}`, { headers: authHeaders(), cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(message(response.status));
        const body: unknown = await response.json();
        if (!body || typeof body !== "object" || !("members" in body) || !Array.isArray(body.members) || !("total" in body) || typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0 ||
          !body.members.every((m: unknown) => !!m && typeof m === "object" && "userId" in m && typeof m.userId === "string" && "role" in m && typeof m.role === "string" && "status" in m && typeof m.status === "string")) throw new Error("成员响应格式异常。");
        if (!controller.signal.aborted) { setMembers(body.members); setTotal(body.total); }
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "成员读取失败。"); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [organizationId, revision, skip]);

  async function save() {
    if (!selected || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/organizations/${encodeURIComponent(organizationId)}/members`, { method: "PATCH", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ targetUserId: selected.userId, expectedRole: selected.role, expectedStatus: selected.status, role, status, reason }) });
      if (!response.ok) throw new Error(message(response.status));
      setReason(""); refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "成员更新失败。"); }
    finally { setSaving(false); }
  }

  return <section aria-label="组织成员管理" className="space-y-4 rounded-xl border border-border p-4">
    <h2 className="font-semibold">组织成员管理</h2>
    <p className="text-sm text-muted-foreground">使用组织用户身份管理成员。组织主所有者及当前操作者受保护；成员需要先用本人手机号接受邀请才能加入。</p>
    <OrganizationInvitationsPanel organizationId={organizationId} />
    <div className="border-t border-border/40" />
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <button disabled={loading || saving} onClick={() => refresh()} className="rounded border px-3 py-1 text-sm">刷新</button>
    {loading ? <p role="status">加载成员中…</p> : !error && members.length === 0 ? <p>没有可显示的成员。</p> : <ul className="space-y-2">{members.map((member) => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
      <span>{member.userId} · {member.role === "owner" ? "组织管理员" : member.role === "member" ? "成员" : "未知角色"} · {member.status === "active" ? "有效" : member.status === "revoked" ? "已撤销" : member.status}</span>
      <button disabled={saving || !["owner", "member"].includes(member.role) || !["active", "revoked"].includes(member.status)} onClick={() => { setSelected(member); setRole(member.role); setStatus(member.status); setReason(""); }} className="rounded border px-2 py-1">修改权限</button>
    </li>)}</ul>}
    {!loading && !error && <div className="flex items-center gap-3 text-sm"><button disabled={saving || skip === 0} onClick={() => refresh(Math.max(0, skip - 25))}>上一页</button><span>共 {total} 位成员</span><button disabled={saving || skip + 25 >= total} onClick={() => refresh(skip + 25)}>下一页</button></div>}
    {selected && <form className="space-y-3 rounded border p-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm">修改 {selected.userId}</p>
      <label className="block text-sm">角色 <select value={role} disabled={saving} onChange={(e) => setRole(e.target.value)}><option value="member">成员</option><option value="owner">组织管理员</option></select></label>
      <label className="block text-sm">状态 <select value={status} disabled={saving} onChange={(e) => setStatus(e.target.value)}><option value="active">有效</option><option value="revoked">撤销访问</option></select></label>
      <label className="block text-sm">变更原因（至少8字，勿填写秘密）<textarea value={reason} disabled={saving} minLength={8} maxLength={500} required onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded border bg-background p-2" /></label>
      <button disabled={saving || reason.trim().length < 8 || role === selected.role && status === selected.status} className="rounded border px-3 py-1">{saving ? "保存中…" : "保存变更"}</button>
    </form>}
  </section>;
}

type Invitation = { id: string; inviteePhone: string; role: string; status: string; expiresAt: string | null };

const INVITE_ERRORS: Record<string, string> = {
  invalid_phone: "请填写大陆 11 位手机号。",
  invalid_invitation: "请求格式不正确。",
  member_exists: "该手机号已是本团队成员。",
  invitation_exists: "该手机号已有待接受的邀请。",
  too_many_invitations: "待接受的邀请已达上限（20 条），请先撤销部分邀请。",
  invitation_not_found: "邀请不存在或已被撤销。",
  invitation_not_pending: "该邀请已不是待接受状态。",
  forbidden: "只有组织管理员可以管理邀请。",
  audit_unavailable: "审计服务暂不可用，操作未生效。",
  invitations_unavailable: "邀请服务暂不可用，请稍后重试。",
};

function inviteMessage(status: number, code: string) {
  if (status === 401) return "请先登录组织用户账户。";
  return INVITE_ERRORS[code] ?? "邀请操作失败，请重试。";
}

/**
 * Invite by account phone. The API returns the plaintext link exactly once, so
 * this panel shows it after creation and never stores it.
 */
function OrganizationInvitationsPanel({ organizationId }: { organizationId: string }) {
  const [items, setItems] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"member" | "owner">("member");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/organizations/${encodeURIComponent(organizationId)}/invitations?status=pending&take=50`,
          { headers: authHeaders(), cache: "no-store", signal: controller.signal },
        );
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const code = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "";
          throw new Error(inviteMessage(response.status, code));
        }
        if (!body || typeof body !== "object" || !("invitations" in body) || !Array.isArray(body.invitations) ||
          !body.invitations.every((item: unknown) => !!item && typeof item === "object" && "id" in item && typeof item.id === "string" &&
            "inviteePhone" in item && typeof item.inviteePhone === "string" && "role" in item && typeof item.role === "string" &&
            "status" in item && typeof item.status === "string")) {
          throw new Error("邀请响应格式异常。");
        }
        if (!controller.signal.aborted) {
          setItems(body.invitations as Invitation[]);
          setError("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "邀请读取失败。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [organizationId, revision]);

  async function invite() {
    if (busy) return;
    setBusy(true);
    setError("");
    setLink("");
    setCopied(false);
    try {
      const response = await fetch(`/api/organizations/${encodeURIComponent(organizationId)}/invitations`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ inviteePhone: phone, role }),
      });
      const body = (await response.json().catch(() => null)) as { invitePath?: unknown; error?: unknown } | null;
      if (!response.ok) {
        throw new Error(inviteMessage(response.status, typeof body?.error === "string" ? body.error : ""));
      }
      if (typeof body?.invitePath !== "string") throw new Error("邀请响应格式异常。");
      setLink(new URL(body.invitePath, window.location.origin).toString());
      setPhone("");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "邀请创建失败。");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/organizations/${encodeURIComponent(organizationId)}/invitations/${encodeURIComponent(id)}`,
        { method: "DELETE", headers: authHeaders() },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(inviteMessage(response.status, typeof body?.error === "string" ? body.error : ""));
      }
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "撤销失败。");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("复制失败，请手动选中链接复制。");
    }
  }

  return <div className="space-y-3 rounded border border-border/60 p-3">
    <h3 className="text-sm font-semibold">邀请成员</h3>
    <p className="text-xs text-muted-foreground">按成员手机号生成一次性邀请链接；对方需用该手机号登录后接受，链接 7 天内有效。</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-sm">手机号
        <input
          value={phone}
          onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 11))}
          inputMode="tel"
          autoComplete="off"
          placeholder="13800000000"
          aria-label="被邀请人手机号"
          className="mt-1 block w-44 rounded border bg-background px-2 py-1"
        />
      </label>
      <label className="text-sm">角色
        <select value={role} onChange={(event) => setRole(event.target.value === "owner" ? "owner" : "member")} aria-label="邀请角色" className="mt-1 block rounded border bg-background px-2 py-1">
          <option value="member">成员</option>
          <option value="owner">组织管理员</option>
        </select>
      </label>
      <button type="button" disabled={busy || !/^1\d{10}$/.test(phone)} onClick={() => void invite()} className="rounded border px-3 py-1 text-sm disabled:opacity-50">
        {busy ? "处理中…" : "生成邀请链接"}
      </button>
    </div>
    {link && <div className="space-y-1 rounded bg-muted/40 p-2">
      <p className="text-xs text-muted-foreground">链接仅显示一次，请直接发给被邀请人：</p>
      <div className="flex items-center gap-2">
        <input readOnly value={link} aria-label="邀请链接" className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-xs" onFocus={(event) => event.currentTarget.select()} />
        <button type="button" onClick={() => void copy()} className="rounded border px-2 py-1 text-xs">{copied ? "已复制" : "复制"}</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p role="status" className="text-xs text-muted-foreground">加载邀请中…</p> : items.length === 0 ? <p className="text-xs text-muted-foreground">暂无待接受的邀请。</p> : <ul className="space-y-1">
      {items.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{item.inviteePhone} · {item.role === "owner" ? "组织管理员" : "成员"} · {item.expiresAt ? `${new Date(item.expiresAt).toLocaleDateString("zh-CN")} 过期` : "待接受"}</span>
        <button type="button" disabled={busy} onClick={() => void revoke(item.id)} className="rounded border px-2 py-0.5 text-xs disabled:opacity-50">撤销</button>
      </li>)}
    </ul>}
  </div>;
}


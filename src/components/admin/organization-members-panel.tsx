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
    <p className="text-sm text-muted-foreground">使用组织用户身份管理已有成员。组织主所有者及当前操作者受保护；新增成员邀请尚未开放。</p>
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

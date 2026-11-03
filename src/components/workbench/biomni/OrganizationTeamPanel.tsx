"use client";

import { useEffect, useState } from "react";
import { OrganizationMembersPanel } from "@/components/admin/organization-members-panel";
import { authHeaders } from "@/lib/client-auth";
import { SettingsCard } from "./SettingsLayout";

type Organization = { id: string; name: string; role: "org-admin" | "member" };
type Listing = { organizations: Organization[]; total: number };
function isListing(value: unknown): value is Listing {
  if (!value || typeof value !== "object" || !("organizations" in value) || !Array.isArray(value.organizations) || !("total" in value) || !Number.isSafeInteger(value.total) || Number(value.total) < 0) return false;
  return value.organizations.every((org: unknown) => !!org && typeof org === "object" && "id" in org && typeof org.id === "string" && "name" in org && typeof org.name === "string" && "role" in org && (org.role === "org-admin" || org.role === "member"));
}

export function OrganizationTeamPanel() {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [skip, setSkip] = useState(0);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const selected = data?.organizations.find((org) => org.id === selectedId);
  function refresh(nextSkip = skip) {
    setData(null); setError(""); setSelectedId(""); setSkip(nextSkip); setRevision((n) => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/organizations?take=25&skip=${skip}`, { headers: authHeaders(), cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 401 ? "请先登录组织用户账户。" : response.status === 403 ? "当前账户没有组织访问权限。" : "组织服务暂不可用，请重试。");
        const body: unknown = await response.json();
        if (!isListing(body)) throw new Error("组织响应格式异常，请重试。");
        if (!controller.signal.aborted) { setData(body); setSelectedId(body.organizations[0]?.id ?? ""); }
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "组织读取失败。"); }
    })();
    return () => controller.abort();
  }, [skip, revision]);

  return <div className="space-y-6">
    <SettingsCard title="团队" description="查看当前加入的组织，并管理你有权限管理的成员。">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !data ? <p role="status">加载组织中…</p> : data.organizations.length === 0 ? <p>当前没有可访问的组织。</p> : <label className="block text-sm">当前组织
        <select aria-label="当前组织" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} className="mt-2 block w-full rounded border bg-background p-2">{data.organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.role === "org-admin" ? "组织管理员" : "成员"}</option>)}</select>
      </label>}
      <div className="mt-4 flex gap-4 text-sm">
        <button type="button" onClick={() => refresh()} className="rounded border px-3 py-1">刷新组织</button>
        {data && <><button type="button" disabled={skip === 0} onClick={() => refresh(Math.max(0, skip - 25))}>上一页组织</button><span>共 {data.total} 个组织</span><button type="button" disabled={skip + 25 >= data.total} onClick={() => refresh(skip + 25)}>下一页组织</button></>}
      </div>
    </SettingsCard>
    {selected?.role === "org-admin" && <OrganizationMembersPanel organizationId={selected.id} />}
    {selected?.role === "member" && <p role="status" className="text-sm text-muted-foreground">你是此组织的成员。成员权限管理仅向组织管理员开放。</p>}
  </div>;
}

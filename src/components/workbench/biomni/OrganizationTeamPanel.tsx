"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Plus } from "lucide-react";
import { OrganizationMembersPanel } from "@/components/admin/organization-members-panel";
import { OrgAdminPanel } from "@/components/settings/OrgAdminPanel";
import { authHeaders } from "@/lib/client-auth";
import { SettingsCard } from "./SettingsLayout";
import { outlineBtnCls, primaryBtnCls } from "./settings-ui";
import { T } from "@/lib/i18n";

type Organization = { id: string; name: string; role: "org-admin" | "member" };
type Listing = { organizations: Organization[]; total: number };

function isListing(value: unknown): value is Listing {
  if (!value || typeof value !== "object" || !("organizations" in value) || !Array.isArray(value.organizations) || !("total" in value) || !Number.isSafeInteger(value.total) || Number(value.total) < 0) return false;
  return value.organizations.every((org: unknown) => !!org && typeof org === "object" && "id" in org && typeof org.id === "string" && "name" in org && typeof org.name === "string" && "role" in org && (org.role === "org-admin" || org.role === "member"));
}

export function OrganizationTeamPanel() {
  const createdId = useSearchParams()?.get("created") ?? "";
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  const [skip, setSkip] = useState(0);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [activeStatus, setActiveStatus] = useState("");
  const selected = data?.organizations.find((org) => org.id === selectedId);

  // WP7-j: selecting an organization also makes it the active one. The server
  // verifies membership and stores the id in an httpOnly cookie.
  async function makeActive(nextId: string) {
    if (!nextId) return;
    setActiveStatus("正在设为当前团队…");
    try {
      const response = await fetch("/api/organizations/active", {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ organizationId: nextId }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setActiveStatus("已设为当前团队");
    } catch {
      setActiveStatus("设为当前团队失败，请重试");
    }
  }

  function refresh(nextSkip = skip) {
    setData(null);
    setError("");
    setSkip(nextSkip);
    setRevision((current) => current + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/organizations?take=25&skip=${skip}`, { headers: authHeaders(), cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 401 ? "请先登录组织用户账户。" : response.status === 403 ? "当前账户没有组织访问权限。" : "组织服务暂不可用，请重试。");
        const body: unknown = await response.json();
        if (!isListing(body)) throw new Error("组织响应格式异常，请重试。");
        if (!controller.signal.aborted) {
          setData(body);
          setSelectedId((current) => {
            if (current && body.organizations.some((org) => org.id === current)) return current;
            if (createdId && body.organizations.some((org) => org.id === createdId)) return createdId;
            return body.organizations[0]?.id ?? "";
          });
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "组织读取失败。");
      }
    })();
    return () => controller.abort();
  }, [skip, revision, createdId]);

  // Summary is the authoritative server-side view of the selected organization
  // (name/slug + RBAC role); the list is only discovery.
  const [summary, setSummary] = useState<{ id: string; slug: string; role: string } | null>(null);
  const [summaryError, setSummaryError] = useState<{ id: string; message: string } | null>(null);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/organizations/${encodeURIComponent(selectedId)}/summary`, {
          headers: authHeaders(),
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("summary_unavailable");
        const body = (await response.json()) as {
          organization?: { slug?: unknown };
          membership?: { role?: unknown };
        };
        if (typeof body.organization?.slug !== "string" || typeof body.membership?.role !== "string") {
          throw new Error("summary_invalid");
        }
        if (!controller.signal.aborted) {
          setSummary({ id: selectedId, slug: body.organization.slug, role: body.membership.role });
          setSummaryError(null);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSummary(null);
          setSummaryError({ id: selectedId, message: "组织摘要暂不可用。" });
        }
      }
    })();
    return () => controller.abort();
  }, [selectedId]);
  const activeSummary = summary && summary.id === selectedId ? summary : null;
  const activeSummaryError = summaryError && summaryError.id === selectedId ? summaryError.message : "";

  return <div className="space-y-6">
    <SettingsCard title="团队" description="创建团队与同事协作，获得优先访问权限。">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="space-y-4">
        <Link href="/workbench/settings/team/new" className={primaryBtnCls}>
          <Plus className="h-4 w-4" />
          <T>{"创建团队"}</T><ArrowRight className="h-4 w-4" />
        </Link>

        {!data ? (
          !error && <p role="status" className="text-sm text-muted-foreground"><T>{"加载组织中…"}</T></p>
        ) : data.organizations.length === 0 ? (
          <p className="text-sm text-muted-foreground"><T>{"当前没有可访问的组织。"}</T></p>
        ) : (
          <>
            <label className="block text-sm"><T>{"当前组织"}</T><select aria-label="当前组织" value={selectedId} onChange={(event) => { setSelectedId(event.target.value); void makeActive(event.target.value); }} className="mt-2 block w-full rounded border bg-background p-2">
                {data.organizations.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.role === "org-admin" ? "组织管理员" : "成员"}</option>)}
              </select>
            </label>
            {activeStatus ? <p role="status" className="text-xs text-muted-foreground">{activeStatus}</p> : null}
            {activeSummaryError ? (
              <p role="status" className="text-xs text-muted-foreground">{activeSummaryError}</p>
            ) : activeSummary ? (
              <p role="status" className="text-xs text-muted-foreground">
                <T>{"组织标识"}</T>{activeSummary.slug} <T>{"· 服务端角色"}</T>{activeSummary.role === "org-admin" ? "组织管理员" : "成员"}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <button type="button" onClick={() => refresh()} className={outlineBtnCls}><T>{"刷新组织"}</T></button>
              <button type="button" disabled={skip === 0} onClick={() => refresh(Math.max(0, skip - 25))} className={outlineBtnCls + (skip === 0 ? " cursor-not-allowed opacity-60" : "")}><T>{"上一页组织"}</T></button>
              <span className="text-muted-foreground"><T>{"共"}</T>{data.total} <T>{"个组织"}</T></span>
              <button type="button" disabled={skip + 25 >= data.total} onClick={() => refresh(skip + 25)} className={outlineBtnCls + (skip + 25 >= data.total ? " cursor-not-allowed opacity-60" : "")}><T>{"下一页组织"}</T></button>
            </div>
          </>
        )}
      </div>
    </SettingsCard>
    {selected?.role === "org-admin" && <OrganizationMembersPanel organizationId={selected.id} />}
    {selected ? (
      <SettingsCard
        title="组织成员与邀请"
        description="管理组织成员角色、待处理邀请与收到的组织邀请。"
      >
        <OrgAdminPanel organizationId={selected.id} />
      </SettingsCard>
    ) : null}
    {selected?.role === "member" && <p role="status" className="text-sm text-muted-foreground"><T>{"你是此组织的成员。成员权限管理仅向组织管理员开放。"}</T></p>}
  </div>;
}

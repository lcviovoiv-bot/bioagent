"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Database, FileText, Info, LoaderCircle, RefreshCw, ShieldCheck, X } from "lucide-react";
import { ADMIN_SESSION_EXPIRED_EVENT } from "@/lib/admin/client";
import { cn } from "@/lib/utils";

/**
 * WB-ADMIN-04R — reference-library admin console.
 *
 * Read-only view over the existing `/api/ops/references` list and the pinned
 * version/manifest detail endpoint. The detail response is the 8-field safe
 * projection from the governance API (`manifestSha256`, `resourceId`, `version`,
 * `family`, `validation.state`, `license.status`, `fileCount`, `totalBytes`);
 * the UI never reads a host filesystem path, a `source.uri`, an `ownerScope`, or
 * a raw license term. A resource with no pinned version/hash is shown honestly
 * as `unverified` — no fake "install"/"verified" action and no fabricated detail.
 */

type ReferenceResource = {
  id: string;
  family: string;
  usageClues: string[];
  usageClueCount?: number;
  status: "unverified";
  versions: [];
  availability: "unverified";
  registryRootConfigured?: boolean;
  /** Pinned version + manifest hash, present only once a real registry row has them. */
  version?: string;
  manifestSha256?: string;
};

type ReferenceProjection = {
  manifestSha256: string;
  resourceId: string;
  version: string;
  family: string;
  validation: { state: string };
  license: { status: "approved" | "restricted" | "unverified" };
  fileCount: number;
  totalBytes: number;
};

type ReferenceDetail = {
  manifest: ReferenceProjection;
  admin: string;
};

const STATUS_NAMES: Record<string, string> = {
  unverified: "未核验",
  metadata_verified: "元数据已核验",
  checksum_verified: "校验和已核验",
  tool_validated: "工具已验证",
  available: "可用",
  blocked: "受阻",
  deprecated: "已弃用",
};

const LICENSE_STATUS_NAMES: Record<string, string> = {
  approved: "已批准",
  restricted: "受限",
  unverified: "未核验",
};

const SHA256 = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** List guard: every element must be a usable resource row with string usage clues. */
export function isResourceList(body: unknown): body is { resources: ReferenceResource[] } {
  if (!isRecord(body)) return false;
  if (!Array.isArray(body.resources)) return false;
  for (const item of body.resources) {
    if (!isRecord(item)) return false;
    if (typeof item.id !== "string" || item.id.length === 0) return false;
    if (typeof item.family !== "string") return false;
    if (!Array.isArray(item.usageClues) || !item.usageClues.every((clue) => typeof clue === "string")) return false;
    if (!Array.isArray(item.versions)) return false;
    // Status/availability are rendered through a whitelist; an unknown or
    // non-string value must fail closed rather than render "[object Object]".
    if (item.status !== undefined && typeof item.status !== "string") return false;
    if (item.availability !== undefined && typeof item.availability !== "string") return false;
    // Detail-required fields, when present, must be well-formed strings.
    if (item.version !== undefined && (typeof item.version !== "string" || item.version.length === 0)) return false;
    if (item.manifestSha256 !== undefined && typeof item.manifestSha256 !== "string") return false;
  }
  return true;
}

/** Detail guard: the 8-field safe projection only, never the raw manifest. */
export function isReferenceDetail(body: unknown): body is ReferenceDetail {
  if (!isRecord(body)) return false;
  if (typeof body.admin !== "string") return false;
  if (!isRecord(body.manifest)) return false;
  const m = body.manifest;
  if (typeof m.manifestSha256 !== "string" || !SHA256.test(m.manifestSha256)) return false;
  if (typeof m.resourceId !== "string" || m.resourceId.length === 0) return false;
  if (typeof m.version !== "string" || m.version.length === 0) return false;
  if (typeof m.family !== "string" || m.family.length === 0) return false;
  if (typeof m.fileCount !== "number" || !Number.isInteger(m.fileCount) || m.fileCount < 0) return false;
  if (typeof m.totalBytes !== "number" || !Number.isFinite(m.totalBytes) || m.totalBytes < 0) return false;
  if (!isRecord(m.validation) || typeof m.validation.state !== "string") return false;
  if (!isRecord(m.license)) return false;
  const licenseStatus = m.license.status;
  if (licenseStatus !== "approved" && licenseStatus !== "restricted" && licenseStatus !== "unverified") return false;
  return true;
}

/** Render the whitelisted license status without leaking raw terms or source URIs. */
function LicenseStatus({ status }: { status: string | undefined }) {
  const name = LICENSE_STATUS_NAMES[status ?? ""] ?? status ?? "未知";
  const tone = status === "approved" ? "text-primary" : status === "restricted" ? "text-destructive" : "text-muted-foreground";
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-medium bg-muted", tone)}><span className="h-1 w-1 rounded-full bg-current" />{name}</span>;
}

export function ReferenceConsole() {
  const [resources, setResources] = useState<ReferenceResource[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [authStatus, setAuthStatus] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReferenceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [revision, setRevision] = useState(0);
  const authGeneration = useRef(0);
  const detailGeneration = useRef(0);

  const onUnauthorized = useCallback((status: number) => {
    authGeneration.current += 1;
    setResources(null);
    setSelectedId(null);
    setDetail(null);
    setAuthStatus(status);
    window.dispatchEvent(new Event(ADMIN_SESSION_EXPIRED_EVENT));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const generation = authGeneration.current;
    setLoading(true);
    setError("");
    setResources(null);
    setSelectedId(null);
    setDetail(null);
    void fetch("/api/ops/references", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (controller.signal.aborted || generation !== authGeneration.current) return;
      if (response.status === 401 || response.status === 403) { onUnauthorized(response.status); return; }
      if (!response.ok) throw new Error("参考库数据暂时不可用，请重试。");
      const body: unknown = await response.json();
      if (!isResourceList(body)) throw new Error("后台返回了无法识别的参考库数据，未将其渲染为可用列表。");
      if (!controller.signal.aborted && generation === authGeneration.current) {
        setAuthStatus(0);
        setResources(body.resources);
      }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "参考库数据暂时不可用。");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision, onUnauthorized]);

  // Real detail fetch: only when the resource carries an explicit pinned version
  // and manifest hash. Otherwise the honest unverified state is shown — the UI
  // never invents a version or calls the detail endpoint with fabricated inputs.
  useEffect(() => {
    if (!selectedId) { setDetail(null); setDetailError(""); return; }
    const generation = ++detailGeneration.current;
    setDetailLoading(true);
    setDetailError("");
    setDetail(null);
    const resource = resources?.find((entry) => entry.id === selectedId);
    if (!resource) {
      setDetailLoading(false);
      setDetailError("该资源不在已登记清单中，无法展示详情。");
      return;
    }
    const version = typeof resource.version === "string" ? resource.version : "";
    const manifestSha256 = typeof resource.manifestSha256 === "string" ? resource.manifestSha256 : "";
    if (!version || !manifestSha256) {
      setDetailLoading(false);
      setDetailError("该资源尚无固定版本与 manifest 校验记录，来源与内容均未核验。");
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({ version, manifestSha256 });
    void fetch(`/api/ops/references/${encodeURIComponent(resource.id)}?${params}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (controller.signal.aborted || generation !== detailGeneration.current) return;
      if (response.status === 401 || response.status === 403) { onUnauthorized(response.status); return; }
      if (!response.ok) throw new Error("参考库详情暂时不可用，请重试。");
      const body: unknown = await response.json();
      if (!isReferenceDetail(body)) throw new Error("详情返回了无法识别的数据，未将其渲染为可用内容。");
      if (!controller.signal.aborted && generation === detailGeneration.current) setDetail(body);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted && generation === detailGeneration.current) setDetailError(cause instanceof Error ? cause.message : "参考库详情暂时不可用。");
    }).finally(() => {
      if (!controller.signal.aborted && generation === detailGeneration.current) setDetailLoading(false);
    });
    return () => controller.abort();
  }, [selectedId, resources, onUnauthorized]);

  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  return <div className="w-full">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-[10px] font-medium uppercase tracking-[0.15em] text-muted-foreground">Administration / Reference Library</p>
        <h1 className="mt-2 text-[26px] font-semibold tracking-tight">参考库管理</h1>
        <p className="mt-2 max-w-2xl text-xs leading-6 text-muted-foreground">查看已登记的参考数据资源及其固定版本、manifest 校验与来源核验状态。所有资源当前均为未核验，不展示主机路径、来源地址或归属范围。</p>
      </div>
      <div className="flex items-center gap-2 pt-1">
        <button onClick={refresh} disabled={loading} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"><RefreshCw size={13} className={loading ? "animate-spin" : ""} />刷新</button>
      </div>
    </div>

    {authStatus > 0 ? <div role="alert" className="mt-6 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-xs text-destructive">需要平台管理员权限，请重新登录。</div> : <>
      {error && <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-xs text-destructive">{error}<button onClick={refresh} className="underline">重新加载</button></div>}
      {loading && <div role="status" aria-label="正在加载参考库数据" className="mt-8 h-72 animate-pulse rounded-xl border border-border bg-muted/40" />}

      {resources && !loading && <>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />已登记 {resources.length} 项资源 · 来源均未核验</span>
          <span className="flex items-center gap-1.5"><ShieldCheck size={11} />仅展示脱敏字段，不返回主机路径、来源 URI 或归属范围</span>
        </div>

        <section className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div><h2 className="text-sm font-semibold">参考数据资源</h2><p className="mt-1 text-[10px] text-muted-foreground">共 {resources.length} 项 · 固定版本与 manifest 校验均待核验</p></div>
          </div>
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[10px] font-medium text-muted-foreground"><tr><th className="whitespace-nowrap px-5 py-3 font-medium">资源</th><th className="whitespace-nowrap px-5 py-3 font-medium">类别</th><th className="whitespace-nowrap px-5 py-3 font-medium">使用线索</th><th className="whitespace-nowrap px-5 py-3 font-medium">核验状态</th><th className="px-5 py-3 text-right font-medium">操作</th></tr></thead>
            <tbody>{resources.map((resource) => <tr key={resource.id} className="border-b border-border/70 last:border-0 hover:bg-muted/20">
              <td className="max-w-[200px] px-5 py-3.5"><span className="block truncate font-medium">{resource.id}</span></td>
              <td className="px-5 py-3.5 text-muted-foreground">{resource.family}</td>
              <td className="max-w-[280px] px-5 py-3.5"><span className="block truncate text-muted-foreground" title={resource.usageClues.join(", ")}>{resource.usageClues.length ? resource.usageClues.join(", ") : "—"}</span></td>
              <td className="px-5 py-3.5"><span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-muted px-2 py-1 text-[10px] font-medium text-muted-foreground"><span className="h-1 w-1 rounded-full bg-current" />{STATUS_NAMES[resource.status] ?? resource.status}</span></td>
              <td className="px-5 py-3.5 text-right"><button onClick={() => setSelectedId((current) => current === resource.id ? null : resource.id)} className="whitespace-nowrap text-[11px] text-primary hover:underline">查看详情</button></td>
            </tr>)}</tbody>
          </table></div>
          {resources.length === 0 && <div className="flex flex-col items-center gap-2 px-5 py-12 text-muted-foreground"><Database size={22} strokeWidth={1.3} /><p className="mt-1 text-xs">暂无已登记资源</p></div>}
        </section>

        {selectedId && <section aria-label="资源详情" className="mt-5 rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold">资源详情：{selectedId}</h2><button aria-label="关闭详情" onClick={() => setSelectedId(null)} className="rounded p-1 text-muted-foreground hover:bg-muted"><X size={16} /></button></div>
          {detailLoading && <div className="h-24 animate-pulse rounded-lg bg-muted/40" />}
          {detailError && <div role="note" className="flex items-start gap-2 rounded-lg border border-border bg-card/60 px-4 py-3 text-[11px] leading-5 text-muted-foreground"><Info size={14} className="mt-0.5 shrink-0" />{detailError}</div>}
          {detail && <DetailView detail={detail} />}
        </section>}
      </>}
    </>}

    <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground"><span className="inline-flex items-center gap-1.5"><FileText size={11} />数据来源：/api/ops/references（列表）与固定版本 manifest 详情</span><span>BioAgent · 平台管理</span></div>
  </div>;
}

/** Detail pane: only the whitelisted 8-field projection, never raw manifest fields. */
export function DetailView({ detail }: { detail: ReferenceDetail }) {
  const { manifest } = detail;
  return <div className="space-y-4">
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
      <div><dt className="text-[10px] text-muted-foreground">版本</dt><dd className="mt-1.5 break-all text-xs font-medium">{manifest.version}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">资源标识</dt><dd className="mt-1.5 break-all text-xs">{manifest.resourceId}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">类别</dt><dd className="mt-1.5 text-xs">{manifest.family}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">许可状态</dt><dd className="mt-1.5"><LicenseStatus status={manifest.license.status} /></dd></div>
      <div><dt className="text-[10px] text-muted-foreground">核验状态</dt><dd className="mt-1.5"><span className="text-xs">{STATUS_NAMES[manifest.validation.state] ?? manifest.validation.state}</span></dd></div>
      <div><dt className="text-[10px] text-muted-foreground">文件数量</dt><dd className="mt-1.5 text-xs tabular-nums">{manifest.fileCount}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">总字节数</dt><dd className="mt-1.5 text-xs tabular-nums">{manifest.totalBytes}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">manifest SHA256</dt><dd className="mt-1.5 break-all font-mono text-[10px] leading-5 text-muted-foreground">{manifest.manifestSha256}</dd></div>
    </dl>
    <p className="text-[10px] text-muted-foreground">详情仅展示脱敏字段；来源地址、归属范围与主机路径不回传。</p>
  </div>;
}

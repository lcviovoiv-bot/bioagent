"use client";

import { useEffect, useMemo, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { atlasApp } from "@/lib/atlas/catalog";
import { defaultWeights, publishedAtlas, scoreAtlas, type AtlasWeights, type ScoredTarget } from "@/lib/atlas/scoring";
import type { AtlasDimension } from "@/lib/atlas/evidence-contract";
import type { AtlasPayload } from "@/lib/atlas/serve";
import { AppChatColumn } from "./atlas/AppChatColumn";
import { AppPanelChrome } from "./atlas/AppPanelChrome";
import { APP_META, isAppId, type AppId } from "./atlas/app-meta";
import { T } from "@/lib/i18n";

export type AtlasLoad =
  | { status: "available"; payload: AtlasPayload }
  | { status: "unavailable"; message: string };

/** Never surfaces an unvalidated payload; the server decides availability. */
export function loadAtlasData(appId: string, signal: AbortSignal): Promise<AtlasLoad> {
  return fetch(`/api/atlas/${encodeURIComponent(appId)}`, { headers: authHeaders(), cache: "no-store", signal })
    .then(async (res): Promise<AtlasLoad> => {
      if (res.status === 401) return { status: "unavailable", message: "请先登录以查看此应用。" };
      if (res.status === 403) return { status: "unavailable", message: "您没有权限查看此应用。" };
      if (res.status === 404) return { status: "unavailable", message: "未找到此应用。" };
      if (!res.ok) return { status: "unavailable", message: "服务暂不可用，请稍后重试。" };
      const body: unknown = await res.json();
      if (!body || typeof body !== "object") return { status: "unavailable", message: "数据状态未知。" };
      const record = body as Record<string, unknown>;
      if (record.status === "available" && isPayload(record)) return { status: "available", payload: record as unknown as AtlasPayload };
      const reason = typeof record.reason === "string" && record.reason.trim() ? record.reason : "应用暂不可用。";
      return { status: "unavailable", message: reason };
    })
    .catch(() => ({ status: "unavailable", message: "服务暂不可用，请稍后重试。" }));
}

function isPayload(value: Record<string, unknown>): boolean {
  return typeof value.appId === "string" && Array.isArray(value.targets) && Array.isArray(value.dimensions) &&
    !!value.dataset && typeof value.dataset === "object" && !!value.methodology && typeof value.methodology === "object" &&
    Array.isArray(value.evidence) && !!value.provenance && typeof value.provenance === "object";
}

/**
 * 1:1 reconstruction of a captured Biomni app page: the workbench chat column on the
 * left (Quick Tasks / Untitled Session + welcome copy + composer) and the app panel on
 * the right (tab strip, breadcrumb, captured app surface). The licensed-data dashboard
 * below stays available for app ids that are not part of the capture set.
 */
const appQueryCache = new Map<AppId, Promise<Array<{ sql: string; data: unknown }>>>();

function loadAppQueryData(appId: AppId) {
  let pending = appQueryCache.get(appId);
  if (!pending) {
    pending = fetch(`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/app-query-data.json`, {
      cache: "force-cache",
    })
      .then((response) => (response.ok ? response.json() : []))
      .catch(() => []);
    appQueryCache.set(appId, pending);
  }
  return pending;
}

function replyToApp(source: MessageEventSource | null, message: unknown) {
  if (!source || typeof (source as Window).postMessage !== "function") return;
  (source as Window).postMessage(message, "*");
}

export function AtlasAppPage({ appId }: { appId: AppId }) {
  const meta = APP_META[appId];
  const [breadcrumb, setBreadcrumb] = useState(meta.breadcrumb);

  // The captured app bundles are the only faithful implementation of the app surface:
  // keep the parent-side bridge active in every environment so the iframe can answer
  // its app.query / app.getFileUrl handshake during local verification as well.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = event.data as {
        type?: string;
        requestId?: string;
        operation?: string;
        payload?: { sql?: string; path?: string };
        protocolVersion?: number;
        frameSessionId?: string;
      } | null;
      if (!message || typeof message !== "object") return;
      if (message.type === "phylo-app-command" && message.operation === "app.setViewState") {
        replyToApp(event.source, {
          type: "phylo-app-command-result",
          protocolVersion: message.protocolVersion ?? 1,
          frameSessionId: message.frameSessionId,
          requestId: message.requestId,
          ok: true,
        });
        return;
      }
      if (message.type !== "phylo-app-request") return;
      if (message.operation === "app.getFileUrl") {
        const name = String(message.payload?.path || "").split("/").pop() || "";
        replyToApp(event.source, {
          type: "phylo-app-response",
          requestId: message.requestId,
          ok: Boolean(name),
          data: name ? `/bioagent-apps/atlas/fonts/${encodeURIComponent(name)}` : undefined,
          error: name ? undefined : "missing path",
        });
        return;
      }
      if (message.operation === "app.query") {
        void loadAppQueryData(appId).then((rows) => {
          const sql = String(message.payload?.sql || "");
          const hit =
            rows.find((row) => row.sql === sql) ||
            rows.find((row) => sql.includes("jsonb_build_object('targets'") && row.sql.includes("jsonb_build_object('targets'")) ||
            rows.find((row) => sql.includes("target_profiles") && row.sql.includes("target_profiles")) ||
            rows.find((row) => sql.includes("dashboard_profile_parameter") && row.sql.includes("dashboard_profile_parameter")) ||
            rows.find((row) => sql.includes("exact_match") && row.sql.includes("exact_match"));
          replyToApp(event.source, {
            type: "phylo-app-response",
            requestId: message.requestId,
            ok: Boolean(hit),
            data: hit?.data,
            error: hit ? undefined : "query snapshot not captured",
          });
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [appId]);

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background">
      {/* The captured app page keeps the 320px project sidebar: chat is a fixed
          537px column and the app panel takes the remaining width. */}
      <div className="flex h-full min-h-0 min-w-0 flex-col" style={{ flex: "0 0 537px", width: 537 }}>
        <AppChatColumn welcome={meta.welcome} bullets={meta.bullets} hint={meta.hint} />
      </div>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <AppPanelChrome tabTitle={meta.tabTitle} breadcrumb={breadcrumb}>
          <iframe
            title={meta.tabTitle}
            src={`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/index.html`}
            className="h-full w-full border-0 bg-white"
          />
        </AppPanelChrome>
      </div>
    </div>
  );
}

export function AtlasView({ appId }: { appId: string }) {
  if (isAppId(appId)) return <AtlasAppPage appId={appId} />;
  return <AtlasRequest key={appId} appId={appId} />;
}

/** A response is only applied to the application that asked for it. */
export function selectLoad(state: { appId: string; load: AtlasLoad } | null, appId: string): AtlasLoad | null {
  return state && state.appId === appId ? state.load : null;
}

function AtlasRequest({ appId }: { appId: string }) {
  const [state, setState] = useState<{ appId: string; load: AtlasLoad } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadAtlasData(appId, controller.signal).then((load) => {
      if (!controller.signal.aborted) setState({ appId, load });
    });
    return () => controller.abort();
  }, [appId]);
  const current = selectLoad(state, appId);
  const name = atlasApp(appId)?.name ?? "靶点图谱";
  if (!current) return <div className="mx-auto max-w-3xl space-y-4 p-8"><h1 className="text-2xl font-bold">{name}</h1><p role="status" className="text-muted-foreground"><T>{"正在校验数据来源与授权…"}</T></p></div>;
  if (current.status === "unavailable") return <div className="mx-auto max-w-3xl space-y-4 p-8"><h1 className="text-2xl font-bold">{name}</h1><p role="status" className="text-muted-foreground">{current.message}</p></div>;
  return <AtlasDashboard payload={current.payload} />;
}

const pct = (value: number | null) => (value === null ? "—" : (value * 100).toFixed(0));
const fixed = (value: number | null) => (value === null ? "—" : value.toFixed(2));
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}`;

/** Heat fill for a decoded column value; transparent means "not assessed". */
function heat(value: number | null): { backgroundColor?: string; color?: string } {
  if (value === null) return {};
  return { backgroundColor: `rgba(13, 105, 74, ${(0.08 + 0.7 * value).toFixed(3)})`, color: value > 0.58 ? "#ffffff" : undefined };
}

export function AtlasDashboard({ payload }: { payload: AtlasPayload }) {
  const [weights, setWeights] = useState<AtlasWeights>(() => defaultWeights(payload.dimensions));
  const [selected, setSelected] = useState<string | null>(null);
  const [onlyScored, setOnlyScored] = useState(false);
  const [showColumnValues, setShowColumnValues] = useState(false);

  const publishedOnly = payload.methodology.valueSource === "published_only";
  const decoded = payload.methodology.valueSource === "colormap_decoded";
  const decodeInfo = decoded ? payload.methodology.decode ?? null : null;
  const targets = useMemo<ScoredTarget[]>(() => {
    const rows = payload.targets.map((target) => ({ id: target.id, label: target.label, proteinClass: target.proteinClass ?? undefined, values: target.values, publishedScore: target.publishedScore, missing: target.missing, evidenceIds: [] }));
    return publishedOnly
      ? publishedAtlas(rows, payload.dimensions as AtlasDimension[])
      : scoreAtlas(rows, payload.dimensions as AtlasDimension[], weights, payload.methodology.missingPolicy as "exclude_missing" | "zero_fill");
  }, [payload, weights, publishedOnly]);

  const dirty = JSON.stringify(defaultWeights(payload.dimensions)) !== JSON.stringify(weights);
  const rows = onlyScored ? targets.filter((target) => target.score !== null) : targets;
  const active = targets.find((target) => target.id === selected) ?? null;
  const evidenceFor = (targetId: string) => payload.evidence.filter((item) => item.targetId === targetId);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold">{payload.name}</h1>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${payload.mode === "demo" ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>
            {payload.mode === "demo" ? "演示数据" : "已授权数据"}
          </span>
          <span className="text-sm text-muted-foreground">{payload.targets.length} <T>{"个靶点 · 方法"}</T>{payload.methodology.version}</span>
        </div>
        {payload.notices.map((notice) => <p key={notice} role="note" className="text-sm text-amber-700">{notice}</p>)}
      </header>

      <section aria-labelledby="atlas-source" className="rounded-lg border p-4 text-sm">
        <h2 id="atlas-source" className="mb-2 font-semibold"><T>{"数据来源与许可"}</T></h2>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <Row term="来源" value={`${payload.dataset.sourceId} · ${payload.dataset.version}`} />
          <Row term="权利方" value={payload.dataset.rightsHolder} />
          <Row term="许可" value={payload.dataset.licenseRef} />
          <Row term="范围" value={payload.dataset.scope} />
          <Row term="用途" value={payload.dataset.use} />
          <Row term="授权有效期至" value={payload.authorization.expiresAt} />
        </dl>
        <p className="mt-2 text-muted-foreground">{payload.dataset.attribution}</p>
      </section>

      <section aria-labelledby="atlas-method" className="rounded-lg border p-4 text-sm">
        <h2 id="atlas-method" className="mb-2 font-semibold"><T>{"评分方法"}</T></h2>
        <p className="text-muted-foreground">
          {payload.methodology.name} <T>{"· 加权平均 · 缺失列"}</T>{payload.methodology.missingPolicy === "exclude_missing" ? "不计入分母" : "按 0 计入"} <T>{"· 方法摘要"}</T><code className="text-xs">{payload.methodology.methodDigest.slice(0, 16)}</code>
        </p>
        {publishedOnly && (
          <p className="mt-1 text-xs text-amber-700"><T>{"分数为参考产品已发布值，本系统未按列重算；权重滑块在此数据集上只作展示。"}</T></p>
        )}
        {decodeInfo && (
          <p className="mt-1 text-xs text-amber-700">
            <T>{"逐列值为抓证热图色阶的反解结果（推断值，不是发布数值）：调色板"}</T>{decodeInfo.paletteColours} <T>{"色，以"}</T>{decodeInfo.fit.rows} <T>{"行发布总分为约束拟合， 残差 RMSE"}</T>{decodeInfo.fit.rmse.toFixed(3)}<T>{"、最大偏差"}</T>{decodeInfo.fit.maxAbs.toFixed(3)}<T>{"。总分按这些列重算，发布总分与偏差并列给出。"}</T></p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{payload.methodology.denominator}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {payload.dimensions.map((dimension) => (
            <label key={dimension.id} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate" title={dimension.label}>{dimension.label}</span>
              <input
                aria-label={`${dimension.label} weight`}
                disabled={publishedOnly}
                type="range" min={0} max={2} step={0.05}
                value={weights[dimension.id] ?? dimension.weight}
                onChange={(event) => setWeights((previous) => ({ ...previous, [dimension.id]: Number(event.target.value) }))}
                className="w-24"
              />
              <span className="w-8 text-right tabular-nums">{(weights[dimension.id] ?? dimension.weight).toFixed(2)}</span>
            </label>
          ))}
        </div>
        {dirty && (
          <p className="mt-2 flex items-center gap-3 text-xs text-amber-700">
            <T>{"当前为临时权重，不是已发布方法；已发布分数以方法摘要为准。"}</T><button type="button" className="underline" onClick={() => setWeights(defaultWeights(payload.dimensions))}><T>{"恢复方法权重"}</T></button>
          </p>
        )}
      </section>

      <section aria-labelledby="atlas-targets" className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 id="atlas-targets" className="font-semibold"><T>{"靶点排序"}</T></h2>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={onlyScored} onChange={(event) => setOnlyScored(event.target.checked)} />
            <T>{"仅显示可评分靶点"}</T></label>
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2"><T>{"靶点"}</T></th>
                <th className="px-3 py-2"><T>{"类别"}</T></th>
                <th className="px-3 py-2 text-right"><T>{"加权均值"}</T></th>
                {decoded && <th className="px-3 py-2 text-right"><T>{"发布值"}</T></th>}
                {decoded && <th className="px-3 py-2 text-right"><T>{"偏差"}</T></th>}
                <th className="px-3 py-2 text-right"><T>{"覆盖"}</T></th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 200).map((target) => (
                <tr key={target.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setSelected(target.id)}>
                  <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{target.rank ?? "—"}</td>
                  <td className="px-3 py-1.5 font-medium">{target.label}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{target.proteinClass ?? "—"}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{fixed(target.score)}</td>
                  {decoded && <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{fixed(target.publishedScore ?? null)}</td>}
                  {decoded && (
                    <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                      {target.score === null || target.publishedScore === undefined ? "—" : signed(target.score - target.publishedScore)}
                    </td>
                  )}
                  <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{target.covered}/{target.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground"><T>{"显示前 200 行；点击任一行查看该靶点的结构化证据。"}</T></p>
      </section>

      {decoded && (
        <section aria-labelledby="atlas-columns" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="atlas-columns" className="font-semibold"><T>{"逐列热图"}</T></h2>
              <p className="text-xs text-muted-foreground">{payload.dimensions.length} <T>{"个维度 · 颜色按列值深浅编码，与参考页面一致"}</T></p>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={showColumnValues} onChange={(event) => setShowColumnValues(event.target.checked)} />
              <T>{"在格内显示数值"}</T></label>
          </div>
          <div className="max-h-[70vh] overflow-auto rounded-lg border">
            <table className="text-xs">
              <thead className="sticky top-0 z-20 bg-muted text-left">
                <tr>
                  <th className="sticky left-0 z-30 bg-muted px-2 py-2"><T>{"靶点"}</T></th>
                  {payload.dimensions.map((dimension) => (
                    <th key={dimension.id} className="whitespace-nowrap px-1 py-2 text-center font-normal">
                      <span title={`${dimension.label} · 权重 ${(weights[dimension.id] ?? dimension.weight).toFixed(2)}`}>{dimension.label}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 200).map((target) => (
                  <tr key={target.id} className="border-t">
                    <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-background px-2 py-1 text-left font-medium">{target.label}</th>
                    {payload.dimensions.map((dimension) => {
                      const value = target.values[dimension.id] ?? null;
                      return (
                        <td key={dimension.id} className="px-1 py-1 text-center tabular-nums" style={heat(value)}
                          title={`${target.label} · ${dimension.label} · ${value === null ? "未覆盖" : value.toFixed(3)}`}>
                          {showColumnValues ? (value === null ? "—" : value.toFixed(2)) : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>{"格内数值为反解推断值，单格误差大于行级残差；用于看列间强弱与排序，不宜作逐格精确比较。"}</T></p>
        </section>
      )}

      {active && (
        <section aria-labelledby="atlas-evidence" className="space-y-3 rounded-lg border p-4">
          <div className="flex items-baseline justify-between">
            <h2 id="atlas-evidence" className="font-semibold">{active.label} <T>{"· 证据"}</T></h2>
            <button type="button" className="text-xs underline" onClick={() => setSelected(null)}><T>{"关闭"}</T></button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {payload.dimensions.map((dimension) => (
              <div key={dimension.id} className="rounded border p-2 text-xs">
                <div className="truncate font-medium" title={dimension.label}>{dimension.label}</div>
                <div className="tabular-nums text-muted-foreground">
                  {publishedOnly
                    ? ((payload.targets.find((target) => target.id === active.id)?.missing ?? []).includes(dimension.id) ? "未覆盖" : "已展示 · 数值未归档")
                    : (active.values[dimension.id] === null ? "缺失" : `${decoded ? "≈" : ""}${pct(active.values[dimension.id])}`)}
                  {" · 权重 "}{(weights[dimension.id] ?? dimension.weight).toFixed(2)}
                </div>
              </div>
            ))}
          </div>
          {evidenceFor(active.id).length === 0 ? <p className="text-sm text-muted-foreground"><T>{"该靶点暂无绑定证据条目。"}</T></p> : (
            <ul className="space-y-3">
              {evidenceFor(active.id).map((item) => (
                <li key={item.id} className="rounded border p-3 text-sm">
                  <p>{item.assertion}</p>
                  {item.confidence && <p className="mt-1 text-xs text-muted-foreground"><T>{"置信度："}</T>{item.confidence}</p>}
                  {item.citations.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {item.citations.map((citation) => (
                        <li key={citation.id}>{citation.sourceId} · {citation.version} · {citation.locator}</li>
                      ))}
                    </ul>
                  )}
                  {item.gaps.length > 0 && <p className="mt-1 text-xs text-amber-700"><T>{"缺口："}</T>{item.gaps.join("；")}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <footer className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
        <p><T>{"授权编号"}</T>{payload.authorization.grantId} <T>{"· 签发"}</T>{payload.authorization.issuedAt} <T>{"· 用途"}</T>{payload.authorization.purpose}</p>
        <p><T>{"数据摘要"}</T>{payload.provenance.datasetSha256.slice(0, 16)} <T>{"· 授权摘要"}</T>{payload.provenance.grantSha256.slice(0, 16)} <T>{"· 方法摘要"}</T>{payload.provenance.methodDigest.slice(0, 16)}</p>
      </footer>
    </div>
  );
}

function Row({ term, value }: { term: string; value: string }) {
  return <div className="flex gap-2"><dt className="text-muted-foreground">{term}</dt><dd className="min-w-0 truncate" title={value}>{value}</dd></div>;
}

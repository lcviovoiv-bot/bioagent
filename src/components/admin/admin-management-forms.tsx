"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

type ConfigNamespace = "flags" | "model-routing" | "skills" | "capabilities";
type ConfigRow = {
  namespace: string;
  key: string;
  value: unknown;
  version: number;
  updatedAt: string;
  updatedByAdminId?: string;
  redacted?: boolean;
};
type Feedback = { kind: "success" | "error" | "notice"; text: string } | null;

const inputClass =
  "mt-1 block min-h-9 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";
const primaryButtonClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

function Message({ value }: { value: Feedback }) {
  if (!value) return null;
  const styles = {
    success: "border-primary/25 bg-primary/5 text-foreground",
    error: "border-destructive/30 bg-destructive/5 text-destructive",
    notice: "border-border bg-muted/60 text-muted-foreground",
  };
  return <p role={value.kind === "error" ? "alert" : "status"} aria-live="polite" className={`rounded-lg border px-3 py-2 text-sm ${styles[value.kind]}`}>{value.text}</p>;
}

function apiMessage(code: unknown, fallback: string): string {
  const messages: Record<string, string> = {
    config_store_unavailable: "配置服务暂时不可用，请稍后刷新重试。",
    unsupported_namespace: "此配置分组当前不可用。",
    invalid_key: "键名格式无效，请使用字母、数字、点、下划线、斜杠或连字符。",
    reason_required: "请填写至少 8 个字符的变更理由。",
    expected_version_required: "版本信息无效，请刷新配置后重试。",
    config_contains_secret_or_exceeds_limits: "此配置包含敏感字段或超出允许范围。",
    config_too_large: "配置内容过大，请缩小后再保存。",
    idempotency_key_conflict: "版本已被其他操作修改。刷新后确认当前值，再重新编辑。",
    concurrent_config_update_retry: "检测到并发更新，请刷新版本后重试。",
    config_publish_failed: "配置没有发布。刷新页面检查当前版本后再试。",
    organizations_unavailable: "组织数据暂时不可用，请稍后刷新重试。",
    invalid_organization_identity: "组织名称或 slug 格式无效。",
    owner_user_required: "请输入有效的 BioAgent 用户 ID。",
    organization_owner_not_found: "没有找到这个用户 ID，请检查后再试。",
    invalid_daily_limit: "额度必须是非负整数；不设每日上限请选择“不限”。",
    invalid_resource_limits: "并发数、CPU 和内存上限均须为正整数。",
    invalid_timezone: "无法识别这个时区。",
    organization_slug_conflict: "这个 slug 已被使用，请换一个。",
    organization_create_failed: "组织没有创建。刷新组织列表确认后再试。",
  };
  return typeof code === "string" && messages[code] ? messages[code] : fallback;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({})) as Promise<Record<string, unknown>>;
}

export function ConfigurationPanel({ namespace, onSaved, onUnauthorized }: { namespace: ConfigNamespace; onSaved: () => void; onUnauthorized: (status: number) => void }) {
  const panelId = useId();
  const [configs, setConfigs] = useState<ConfigRow[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [key, setKey] = useState("");
  const [json, setJson] = useState("{\n  \n}");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [reauthRequired, setReauthRequired] = useState(false);
  const [pendingRetry, setPendingRetry] = useState(false);
  const requestRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const selectedConfig = useMemo(() => configs.find((config) => config.key === selectedKey), [configs, selectedKey]);
  const expectedVersion = selectedConfig?.version ?? 0;

  const clearPrivateState = useCallback(() => {
    setConfigs([]);
    setSelectedKey("");
    setKey("");
    setJson("{\n  \n}");
    setReason("");
    setPendingRetry(false);
    requestRef.current = null;
  }, []);

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/ops/biomni/config?namespace=${encodeURIComponent(namespace)}`, { cache: "no-store" });
      const body = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        onUnauthorized(response.status);
        clearPrivateState();
        setReauthRequired(true);
        setFeedback({ kind: "error", text: "管理员会话已失效或权限不足，请重新登录。" });
        return;
      }
      if (!response.ok) throw new Error(apiMessage(body.error, "无法读取此配置分组。"));
      const rows = Array.isArray(body.configs) ? body.configs as ConfigRow[] : [];
      setConfigs(rows);
      setReauthRequired(false);
      setSelectedKey("");
      setKey("");
      setJson("{\n  \n}");
      setReason("");
      requestRef.current = null;
      setPendingRetry(false);
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "配置暂时无法读取。" });
    } finally {
      setLoading(false);
    }
  }, [clearPrivateState, namespace, onUnauthorized]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A namespace change must discard the previous protected editor state.
    clearPrivateState();
    setReauthRequired(false);
    void loadConfigs();
  }, [clearPrivateState, loadConfigs]);

  function selectExisting(nextKey: string) {
    setFeedback(null);
    setSelectedKey(nextKey);
    setKey(nextKey);
    const row = configs.find((config) => config.key === nextKey);
    setJson(row && !row.redacted ? JSON.stringify(row.value, null, 2) : "{\n  \n}");
    setReason("");
    requestRef.current = null;
  }

  function startNewConfig() {
    setFeedback(null);
    setSelectedKey("");
    setKey("");
    setJson("{\n  \n}");
    setReason("");
    requestRef.current = null;
  }

  async function publish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(key)) {
      setFeedback({ kind: "error", text: "键名格式无效，请先修正。" });
      return;
    }
    if (reason.trim().length < 8 || reason.length > 500) {
      setFeedback({ kind: "error", text: "变更理由需为 8–500 个字符。" });
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(json) as unknown;
    } catch {
      setFeedback({ kind: "error", text: "JSON 格式无效，请修正后再发布。" });
      return;
    }

    const body = { namespace, key, value, reason, expectedVersion };
    const fingerprint = JSON.stringify(body);
    if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) {
      requestRef.current = { fingerprint, id: crypto.randomUUID() };
    }
    setSaving(true);
    try {
      const response = await fetch("/api/ops/biomni/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, requestId: requestRef.current.id }),
      });
      const result = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        onUnauthorized(response.status);
        clearPrivateState();
        setReauthRequired(true);
        setFeedback({ kind: "error", text: "管理员会话已失效或权限不足，请重新登录。" });
        return;
      }
      if (!response.ok) {
        if (response.status >= 500) {
          setPendingRetry(true);
          setFeedback({ kind: "error", text: "服务端没有确认保存结果。保持内容不变后重试会复用同一请求编号。" });
          return;
        }
        requestRef.current = null;
        setPendingRetry(false);
        setFeedback({ kind: "error", text: apiMessage(result.error, "配置没有发布，请检查后重试。") });
        return;
      }
      requestRef.current = null;
      setPendingRetry(false);
      const version = Number(result.version);
      toast.success(`配置已保存为 v${Number.isSafeInteger(version) ? version : "新版本"}`, { description: "配置库中的变更不会自动启用运行时模型或 provider。" });
      await loadConfigs();
      onSaved();
    } catch {
      setPendingRetry(true);
      setFeedback({ kind: "error", text: "没有收到发布结果。请保持内容不变后重试，系统会复用同一请求编号。" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={`configuration-panel-title-${panelId}`} className="mt-6 rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary"><ShieldAlert aria-hidden="true" className="h-4 w-4" /></span>
            <h2 id={`configuration-panel-title-${panelId}`} className="text-sm font-semibold text-foreground">版本化配置</h2>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{namespace} · 通过版本比较和审计记录写入配置库。配置写入不会切换模型、加载 provider 或部署变更。</p>
        </div>
        <button type="button" onClick={() => void loadConfigs()} disabled={loading || saving || reauthRequired || pendingRetry} className={secondaryButtonClass}>
          {loading ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}刷新
        </button>
      </div>

      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[0.82fr_1.18fr]">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">当前键</h3>
            <span className="text-xs tabular-nums text-muted-foreground">{loading ? "…" : `${configs.length} 项`}</span>
          </div>
          <div className="mt-2 max-h-64 divide-y divide-border overflow-auto rounded-lg border border-border">
            {configs.length === 0 && !loading ? <p className="px-3 py-4 text-xs text-muted-foreground">此分组暂无已保存的配置。</p> : configs.map((config) => {
              const active = config.key === selectedKey;
              return <button key={config.key} type="button" onClick={() => selectExisting(config.key)} disabled={saving || pendingRetry || reauthRequired} className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${active ? "bg-primary/8 text-foreground" : "bg-card text-foreground hover:bg-muted/70"}`}>
                <span className="min-w-0"><span className="block truncate font-mono text-xs">{config.key}</span><span className="mt-0.5 block text-[11px] text-muted-foreground">v{config.version} · {new Date(config.updatedAt).toLocaleString()}</span></span>
                {config.redacted ? <span className="shrink-0 rounded-md bg-muted px-1.5 py-1 text-[10px] text-muted-foreground">值已隐藏</span> : active ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" /> : null}
              </button>;
            })}
          </div>
          <button type="button" onClick={startNewConfig} disabled={saving || pendingRetry || reauthRequired} className={`${secondaryButtonClass} mt-3 w-full`}><Plus aria-hidden="true" className="h-4 w-4" />新建配置键</button>
        </div>

        <form onSubmit={publish} className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{selectedConfig ? "编辑配置" : "新增配置"}</h3>
            {selectedConfig && <span className="rounded-md border border-border px-2 py-1 font-mono text-[11px] text-muted-foreground">v{expectedVersion}</span>}
          </div>
          <label className="block text-xs font-medium text-foreground">配置键
            <input value={key} onChange={(event) => { setKey(event.target.value); requestRef.current = null; setFeedback(null); }} disabled={saving || pendingRetry || reauthRequired} readOnly={Boolean(selectedConfig)} required maxLength={120} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{0,119}" placeholder="例如：standard-profile-model" className={inputClass} />
          </label>
          <label className="block text-xs font-medium text-foreground">JSON 值
            <textarea value={json} onChange={(event) => { setJson(event.target.value); requestRef.current = null; setFeedback(null); }} disabled={saving || pendingRetry || reauthRequired || Boolean(selectedConfig?.redacted)} required rows={8} maxLength={16_000} spellCheck={false} className={`${inputClass} min-h-40 resize-y font-mono text-xs leading-relaxed`} aria-describedby={`config-safety-note-${panelId}`} />
          </label>
          <p id={`config-safety-note-${panelId}`} className="text-[11px] leading-relaxed text-muted-foreground">{selectedConfig?.redacted ? "该配置值已隐藏，无法通过此表单编辑。" : "请勿在配置中填写密钥或凭据。"}</p>
          <label className="block text-xs font-medium text-foreground">变更理由
            <textarea value={reason} onChange={(event) => { setReason(event.target.value); requestRef.current = null; }} disabled={saving || pendingRetry || reauthRequired} required minLength={8} maxLength={500} rows={2} placeholder="说明这次配置变更的用途（8–500 字）" className={inputClass} />
          </label>
          <Message value={feedback} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <span className="text-[11px] text-muted-foreground">写入会生成审计记录，并校验当前版本。</span>
            <button type="submit" disabled={saving || loading || reauthRequired || Boolean(selectedConfig?.redacted)} className={primaryButtonClass}>{saving ? <><LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />正在保存</> : pendingRetry ? "重试同一请求" : "保存新版本"}</button>
          </div>
        </form>
      </div>
    </section>
  );
}

type DuplicateCheck = { result: "none" | "found" | "error" | "inconclusive"; slug: string } | null;

const initialOrganization = {
  name: "", slug: "", ownerUserId: "", timezone: "Asia/Shanghai", dailyLimitFen: "", unlimited: true,
  maxConcurrent: "2", maxCpuCores: "8", maxMemoryMb: "32768", reason: "",
};

export function OrganizationCreatePanel({ onSaved, onUnauthorized }: { onSaved: () => void; onUnauthorized: (status: number) => void }) {
  const [form, setForm] = useState(initialOrganization);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  const [duplicateCheck, setDuplicateCheck] = useState<DuplicateCheck>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [reauthRequired, setReauthRequired] = useState(false);

  function change<K extends keyof typeof initialOrganization>(field: K, value: (typeof initialOrganization)[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setFeedback(null);
    setDuplicateCheck(null);
  }

  function clearProtectedState() {
    setForm(initialOrganization);
    setUnknownOutcome(false);
    setDuplicateCheck(null);
  }

  async function verifyUnknownOutcome() {
    const slug = form.slug.trim().toLowerCase();
    if (!slug) return;
    setChecking(true);
    setFeedback(null);
    try {
      const pageSize = 100;
      const maxRowsToVerify = 1_000;
      let skip = 0;
      let total = 0;
      let exists = false;
      do {
        const response = await fetch(`/api/ops/biomni/organizations?q=${encodeURIComponent(slug)}&take=${pageSize}&skip=${skip}`, { cache: "no-store" });
        const body = await readJson(response);
        if (response.status === 401 || response.status === 403) {
          onUnauthorized(response.status);
          clearProtectedState();
          setReauthRequired(true);
          setFeedback({ kind: "error", text: "管理员会话已失效或权限不足，请重新登录。" });
          return;
        }
        if (!response.ok || !Array.isArray(body.organizations) || !Number.isSafeInteger(body.total)) throw new Error("无法核实组织是否已经创建。请稍后刷新组织列表再检查。");
        total = Number(body.total);
        exists ||= body.organizations.some((row) => Boolean(row && typeof row === "object" && "slug" in row && row.slug === slug));
        skip += body.organizations.length;
        if (exists || skip >= total) break;
        if (skip >= maxRowsToVerify || body.organizations.length === 0) {
          setDuplicateCheck({ result: "inconclusive", slug });
          setFeedback({ kind: "error", text: "查询结果超过安全核验范围，无法确认是否已创建。请让管理员刷新完整组织列表后核对。" });
          return;
        }
      } while (skip < total);
      setDuplicateCheck({ result: exists ? "found" : "none", slug });
      setFeedback(exists
        ? { kind: "notice", text: "已找到使用此 slug 的组织，无法据此判断是否由上次请求创建。请刷新组织列表核对。" }
        : { kind: "notice", text: "已检查完查询结果，未找到此 slug。确认列表刷新后，可以手动再次提交。" });
    } catch (error) {
      setDuplicateCheck({ result: "error", slug });
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "无法确认创建状态。" });
    } finally {
      setChecking(false);
    }
  }

  async function createOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    const slug = form.slug.trim().toLowerCase();
    const allowedToRetry = !unknownOutcome || (duplicateCheck?.slug === slug && duplicateCheck.result === "none");
    if (!allowedToRetry) {
      setFeedback({ kind: "error", text: "请先核实上次提交的结果。确认列表中没有此 slug 后，才能重新创建。" });
      return;
    }
    const dailyLimitFen = form.unlimited ? null : Number(form.dailyLimitFen);
    const numericLimits = [form.maxConcurrent, form.maxCpuCores, form.maxMemoryMb].map(Number);
    if (!Number.isSafeInteger(dailyLimitFen) && dailyLimitFen !== null || dailyLimitFen !== null && dailyLimitFen < 0) {
      setFeedback({ kind: "error", text: "每日额度需为非负整数分；选择“不限”表示 API 中的 null。" });
      return;
    }
    if (!numericLimits.every((value) => Number.isSafeInteger(value) && value > 0)) {
      setFeedback({ kind: "error", text: "并发数、CPU 和内存上限都须为正整数。" });
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/ops/biomni/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(), slug, ownerUserId: form.ownerUserId.trim(), timezone: form.timezone.trim(), dailyLimitFen,
          maxConcurrent: numericLimits[0], maxCpuCores: numericLimits[1], maxMemoryMb: numericLimits[2], reason: form.reason.trim(),
        }),
      });
      const body = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        onUnauthorized(response.status);
        clearProtectedState();
        setReauthRequired(true);
        setFeedback({ kind: "error", text: "管理员会话已失效或权限不足，请重新登录。" });
        return;
      }
      if (response.status >= 500) {
        setUnknownOutcome(true);
        setDuplicateCheck(null);
        setFeedback({ kind: "error", text: "服务端没有确认创建结果。组织接口不支持幂等重放；先核实 slug 是否已存在，再决定是否重试。" });
        return;
      }
      if (!response.ok) {
        setUnknownOutcome(false);
        setDuplicateCheck(null);
        setFeedback({ kind: "error", text: apiMessage(body.error, "组织没有创建，请检查填写项后重试。") });
        return;
      }
      setUnknownOutcome(false);
      setDuplicateCheck(null);
      toast.success(`组织“${form.name.trim()}”已创建`, { description: "所有者成员、额度配置和审计记录已写入。" });
      setForm(initialOrganization);
      setExpanded(false);
      onSaved();
    } catch {
      setUnknownOutcome(true);
      setDuplicateCheck(null);
      setFeedback({ kind: "error", text: "没有收到创建结果。组织创建请求不支持幂等重放；先核实 slug 是否已存在，再决定是否重试。" });
    } finally {
      setSaving(false);
    }
  }

  const blockedByUnknown = unknownOutcome && !(duplicateCheck?.result === "none" && duplicateCheck.slug === form.slug.trim().toLowerCase());
  return (
    <section className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-muted/40 sm:px-5">
        <span className="min-w-0"><span className="block text-sm font-semibold text-foreground">新建组织</span><span className="mt-1 block text-xs text-muted-foreground">通过现有事务接口创建组织、所有者成员、额度与管理员审计。</span></span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && <form onSubmit={createOrganization} className="space-y-4 border-t border-border p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label className="text-xs font-medium text-foreground">组织名称<input value={form.name} onChange={(e) => change("name", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required maxLength={120} className={inputClass} autoComplete="off" /></label>
          <label className="text-xs font-medium text-foreground">组织 slug<input value={form.slug} onChange={(e) => change("slug", e.target.value.toLowerCase().replace(/\s+/g, "-"))} disabled={saving || reauthRequired || blockedByUnknown} required maxLength={62} pattern="[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?" className={inputClass} autoCapitalize="none" autoComplete="off" /><span className="mt-1 block font-mono text-[10px] text-muted-foreground">小写字母、数字和连字符</span></label>
          <label className="text-xs font-medium text-foreground">所有者用户 ID<input value={form.ownerUserId} onChange={(e) => change("ownerUserId", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required maxLength={128} className={inputClass} autoComplete="off" /><span className="mt-1 block text-[10px] text-muted-foreground">使用 BioAgent 用户 ID；不接受手机号或邮箱。</span></label>
          <label className="text-xs font-medium text-foreground">时区<input value={form.timezone} onChange={(e) => change("timezone", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required maxLength={80} className={inputClass} /></label>
          <fieldset className="min-w-0 sm:col-span-2 xl:col-span-2">
            <legend className="text-xs font-medium text-foreground">每日额度</legend>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <label className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs text-foreground"><input type="radio" name="org-daily-limit" checked={form.unlimited} onChange={() => change("unlimited", true)} disabled={saving || reauthRequired || blockedByUnknown} />不限（null）</label>
              <label className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs text-foreground"><input type="radio" name="org-daily-limit" checked={!form.unlimited} onChange={() => change("unlimited", false)} disabled={saving || reauthRequired || blockedByUnknown} />设置上限</label>
              {!form.unlimited && <label className="min-w-36 flex-1 text-xs text-muted-foreground"><span className="sr-only">额度，单位分</span><input inputMode="numeric" type="number" min="0" step="1" value={form.dailyLimitFen} onChange={(e) => change("dailyLimitFen", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required={!form.unlimited} placeholder="额度（分）" className={`${inputClass} mt-0`} /><span className="mt-1 block text-[10px]">单位为人民币分。0 表示额度为零。</span></label>}
            </div>
          </fieldset>
          <label className="text-xs font-medium text-foreground">最大并发任务<input inputMode="numeric" type="number" min="1" step="1" value={form.maxConcurrent} onChange={(e) => change("maxConcurrent", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required className={inputClass} /></label>
          <label className="text-xs font-medium text-foreground">每任务 CPU 核数上限<input inputMode="numeric" type="number" min="1" step="1" value={form.maxCpuCores} onChange={(e) => change("maxCpuCores", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required className={inputClass} /></label>
          <label className="text-xs font-medium text-foreground">每任务内存上限（MB）<input inputMode="numeric" type="number" min="1" step="1" value={form.maxMemoryMb} onChange={(e) => change("maxMemoryMb", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} required className={inputClass} /></label>
        </div>
        <label className="block text-xs font-medium text-foreground">创建理由<textarea value={form.reason} onChange={(e) => change("reason", e.target.value)} disabled={saving || reauthRequired || blockedByUnknown} minLength={8} maxLength={500} required rows={2} className={inputClass} placeholder="说明组织创建及额度设置的用途（8–500 字）" /></label>
        <Message value={feedback} />
        {unknownOutcome && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3"><p className="max-w-xl text-xs leading-relaxed text-muted-foreground">检查上次创建是否成功。只有服务端列表确认不存在同 slug 组织后，才可再次提交。</p><button type="button" onClick={() => void verifyUnknownOutcome()} disabled={checking || saving || reauthRequired} className={secondaryButtonClass}>{checking ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}检查“{form.slug || "当前 slug"}”</button></div>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"><span className="text-[11px] text-muted-foreground">提交后将创建真实组织记录，并写入平台审计。</span><button type="submit" disabled={saving || checking || reauthRequired || blockedByUnknown || !form.reason.trim() || form.reason.trim().length < 8} className={primaryButtonClass}>{saving ? <><LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />正在创建</> : "创建组织"}</button></div>
      </form>}
    </section>
  );
}

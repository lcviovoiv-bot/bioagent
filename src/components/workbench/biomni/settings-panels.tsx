"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Cloud,
  Database,
  Eye,
  EyeOff,
  Plus,
  Rocket,
  Tag,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/client-auth";
import { useI18n, T } from "@/lib/i18n";
import { LOCALES } from "@/lib/i18n/messages";
import { ProUpgradeDialog } from "@/components/workbench/biomni/pro-upgrade-dialog";
import { SettingsCard, SettingsSwitch, Segmented } from "@/components/workbench/biomni/SettingsLayout";
import { ConnectorsMcpPanel } from "@/components/settings/ConnectorsMcpPanel";
import { OrgPreferencesPanel } from "@/components/settings/OrgPreferencesPanel";
import { OrgPrivacyPanel } from "@/components/settings/OrgPrivacyPanel";
import { DEFAULT_RESEARCH_AREA, RESEARCH_AREAS, RESEARCH_AREA_LABELS } from "@/lib/settings/research-areas";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/* ---------------------------------------------------------------- *
 * 个人资料 /settings/profile
 * ---------------------------------------------------------------- */

type ProfileView = {
  firstName: string;
  lastName: string;
  organization: string;
  jobTitle: string;
  scholarUrl: string;
  websiteUrl: string;
  orcid: string;
  researchAreas: string[];
  phone: string;
  email: string;
  avatar: string;
};

const SETTINGS_ERROR_TEXT: Record<string, string> = {
  unauthenticated: "请先登录后再修改设置。",
  settings_unavailable: "设置服务暂不可用，请稍后重试。",
  settings_secret_unavailable:
    "服务器未配置集成密钥托管（BIOMNI_SETTINGS_SECRET），暂时无法保存或测试 API 密钥。",
  user_not_found: "当前账户不存在，请重新登录。",
  invalid_profile: "资料格式无效，请检查网址、ORCID 与研究领域。",
  invalid_privacy: "隐私设置格式无效。",
  invalid_connector: "连接器信息无效，请检查名称、地址与授权方式。",
  invalid_connector_state: "连接器状态无效。",
  connector_exists: "已有同名连接器。",
  connector_not_found: "连接器不存在或已被删除。",
  builtin_connector: "内置连接器不能删除。",
  connector_oauth_required: "这个连接器还没有凭据，请先授权或保存令牌。",
  connector_probe_unsupported: "云存储连接器暂不支持服务端连通性探测。",
  connector_probe_failed: "服务端没有确认这个连接可用。",
  connector_auth_mode: "只有「令牌授权」的自定义连接器可以直接保存令牌。",
  invalid_credential: "令牌格式无效（需 8–4096 个字符）。",
  invalid_integration: "API 密钥格式无效（需 8–512 个字符）。",
  unknown_integration: "未知的集成。",
  integration_not_configured: "请先保存 API 密钥。",
  credential_unreadable: "已保存的密钥无法解密，请重新保存。",
  cross_origin_forbidden: "跨站请求已被拒绝。",
};

function settingsErrorText(code: string): string {
  return SETTINGS_ERROR_TEXT[code] ?? `请求失败（${code}）。`;
}

/**
 * Reasons the connector probe reports (`POST .../probe`). Kept next to the
 * settings error table because both end up in the same alert line; the
 * distinction that matters to a user is "fix your credential" vs "their server
 * is down" vs "we could not even try".
 */
const PROBE_REASON_TEXT: Record<string, string> = {
  connector_oauth_required: "这个连接器还没有凭据，请先授权或保存令牌。",
  connector_probe_unsupported: "云存储连接器暂不支持服务端连通性探测。",
  mcp_unauthorized: "对方拒绝了凭据（HTTP 401/403），请重新授权。",
  mcp_unreachable: "连不上对方服务器，请检查地址与网络。",
  mcp_timeout: "连接对方服务器超时（8 秒）。",
  mcp_url_rejected: "服务器地址没有通过安全策略。",
  mcp_bad_response: "对方返回了无法解析的响应。",
  mcp_rpc_error: "对方在 JSON-RPC 层返回了错误。",
};

function probeReasonText(reason: string): string {
  return PROBE_REASON_TEXT[reason] ?? `服务端未能确认这个连接（${reason}）。`;
}

async function responseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? settingsErrorText(body.error) : `请求失败（HTTP ${response.status}）。`;
  } catch {
    return `请求失败（HTTP ${response.status}）。`;
  }
}

function mutationHeaders(): HeadersInit {
  return { ...authHeaders(), "Content-Type": "application/json" };
}

export function ProfilePanel() {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [emailEditing, setEmailEditing] = useState(false);
  const [org, setOrg] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [scholar, setScholar] = useState("");
  const [website, setWebsite] = useState("");
  const [orcid, setOrcid] = useState("");
  const [areas, setAreas] = useState<string[]>([DEFAULT_RESEARCH_AREA]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [profileRes, meRes] = await Promise.all([
          fetch("/api/settings/profile", { headers: authHeaders(), cache: "no-store" }),
          fetch("/api/auth/me", { headers: authHeaders(), cache: "no-store" }),
        ]);
        if (!profileRes.ok) throw new Error(await responseError(profileRes));
        const profile = (await profileRes.json()) as ProfileView;
        if (!alive) return;
        setFirst(profile.firstName);
        setLast(profile.lastName);
        setOrg(profile.organization);
        setJobTitle(profile.jobTitle);
        setScholar(profile.scholarUrl);
        setWebsite(profile.websiteUrl);
        setOrcid(profile.orcid);
        setAreas(profile.researchAreas);
        setEmail(profile.email || "");
        if (meRes.ok) {
          const me = (await meRes.json()) as { user?: { phone?: unknown } };
          const phone = typeof me.user?.phone === "string" ? me.user.phone : "";
          if (!profile.email && phone) setEmail(phone);
        }
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught.message : "个人资料加载失败。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function save() {
    setSaving(true);
    setSaved("");
    setError("");
    try {
      const response = await fetch("/api/settings/profile", {
        method: "PUT",
        headers: mutationHeaders(),
        body: JSON.stringify({
          firstName: first,
          lastName: last,
          organization: org,
          jobTitle,
          scholarUrl: scholar,
          websiteUrl: website,
          orcid,
          researchAreas: areas,
          email,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const profile = (await response.json()) as ProfileView;
      setFirst(profile.firstName);
      setLast(profile.lastName);
      setOrg(profile.organization);
      setJobTitle(profile.jobTitle);
      setScholar(profile.scholarUrl);
      setWebsite(profile.websiteUrl);
      setOrcid(profile.orcid);
      setAreas(profile.researchAreas);
      setEmail(profile.email || "");
      setEmailEditing(false);
      setSaved("已保存到服务器。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }

  const initials = (first.trim().slice(0, 2) || "CL").toUpperCase();

  return (
    <SettingsCard title="个人资料" description="更新您的个人信息和研究详情。">
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground"><T>{"加载个人资料…"}</T></p>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-4">
            <div className="group relative">
              <span className="relative flex h-16 w-16 shrink-0 overflow-hidden rounded-full">
                <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-pink-300 via-purple-300 to-orange-300 text-lg font-medium text-foreground">
                  {initials}
                </span>
              </span>
              <button
                type="button"
                aria-label="上传头像"
                disabled
                title="头像上传尚未接入"
                className="absolute inset-0 flex cursor-not-allowed items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100"
              >
                <CameraIcon />
              </button>
              <input type="file" accept="image/*" className="hidden" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium"><T>{"个人头像"}</T></p>
              <p className="text-xs text-muted-foreground"><T>{"头像上传尚未接入，当前显示姓名首字。"}</T></p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="名" htmlFor="settings-firstName">
              <input id="settings-firstName" value={first} onChange={(e) => setFirst(e.target.value)} className={inputCls} />
            </Field>
            <Field label="姓" htmlFor="settings-lastName">
              <input id="settings-lastName" value={last} onChange={(e) => setLast(e.target.value)} className={inputCls} />
            </Field>
          </div>

          <div className="space-y-3 border-y border-border/30 py-4">
            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                <label className={labelCls} htmlFor="settings-email"><T>{"账户邮箱"}</T></label>
                {emailEditing ? (
                  <input
                    id="settings-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className={inputCls}
                  />
                ) : (
                  <p className="truncate text-sm font-medium">{email || "—"}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEmailEditing((value) => !value)}
                className={outlineBtnCls}
              >
                {emailEditing ? "取消" : "更改邮箱"}
              </button>
            </div>
          </div>

          <Field label="所属机构" htmlFor="settings-company">
            <input
              id="settings-company"
              value={org}
              onChange={(e) => setOrg(e.target.value)}
              placeholder="您的大学、公司或组织"
              className={inputCls}
            />
          </Field>

          <Field label="职位" htmlFor="settings-jobTitle">
            <input
              id="settings-jobTitle"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="例如：博士生、研究员、教授"
              className={inputCls}
            />
          </Field>

          <div className="space-y-2">
            <label className={labelCls}><T>{"研究链接"}</T></label>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-normal text-muted-foreground">Google Scholar</label>
                <input
                  value={scholar}
                  onChange={(e) => setScholar(e.target.value)}
                  placeholder="Scholar 个人资料 URL"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-normal text-muted-foreground"><T>{"实验室或个人网站"}</T></label>
                <input
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="网站 URL"
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <Field label="ORCID iD" htmlFor="settings-orcidId">
            <input
              id="settings-orcidId"
              value={orcid}
              onChange={(e) => setOrcid(e.target.value)}
              placeholder="例如 0000-0002-1825-0097"
              className={inputCls}
            />
          </Field>

          <div className="space-y-3">
            <label className={labelCls}><T>{"研究领域"}</T></label>
            <p className="text-xs text-muted-foreground"><T>{"展示为中文标签，保存时使用与参考产品一致的英文键。"}</T></p>
            <div className="flex flex-wrap gap-2">
              {RESEARCH_AREAS.map((area) => {
                const on = areas.includes(area);
                return (
                  <button
                    key={area}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setAreas((prev) => (on ? prev.filter((value) => value !== area) : [...prev, area]))}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-all",
                      on
                        ? "border-transparent bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    {on && <Check className="h-3.5 w-3.5" />}
                    {RESEARCH_AREA_LABELS[area]}
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

          <div className="flex items-center gap-3 border-t border-border/30 pt-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className={cn(primaryBtnCls, "disabled:cursor-not-allowed disabled:opacity-60")}
            >
              {saving ? "保存中…" : "保存"}
            </button>
            {saved && <span role="status" className="text-xs text-muted-foreground">{saved}</span>}
          </div>
        </div>
      )}
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- *
 * 个性化 /settings/personalization
 * ---------------------------------------------------------------- */

export function PersonalizationPanel() {
  const { locale, setLocale, t } = useI18n();
  const [lang, setLang] = useState<"python" | "r" | "any">("any");
  const [imgFormat, setImgFormat] = useState<"png" | "svg" | "any">("any");
  const [theme, setTheme] = useState<"classic" | "modern">("classic");
  const [instructions, setInstructions] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [reuseLast, setReuseLast] = useState(false);
  const [autoReview, setAutoReview] = useState(true);
  const [subAgents, setSubAgents] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  // 读回：刷新后必须还是用户改过的值（原先控件只有本地 state，一刷新全复位）。
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/settings/personalization", { headers: authHeaders(), cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as Partial<{
          codeLang: "python" | "r" | "any";
          imageFormat: "png" | "svg" | "any";
          theme: "classic" | "modern";
          instructions: string[];
          reuseLast: boolean;
          autoReview: boolean;
          subAgents: boolean;
        }>;
        if (!alive) return;
        if (data.codeLang) setLang(data.codeLang);
        if (data.imageFormat) setImgFormat(data.imageFormat);
        if (data.theme) setTheme(data.theme);
        if (Array.isArray(data.instructions)) setInstructions(data.instructions);
        if (typeof data.reuseLast === "boolean") setReuseLast(data.reuseLast);
        if (typeof data.autoReview === "boolean") setAutoReview(data.autoReview);
        if (typeof data.subAgents === "boolean") setSubAgents(data.subAgents);
      } catch {
        if (alive) setSaveError("读取个性化设置失败，当前显示的是默认值。");
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const payload = useMemo(
    () => ({ codeLang: lang, imageFormat: imgFormat, theme, instructions, reuseLast, autoReview, subAgents }),
    [lang, imgFormat, theme, instructions, reuseLast, autoReview, subAgents],
  );

  // 防抖保存：整对象一次 PUT，多改几项不会互相覆盖，也不会每敲一个字打一次库。
  // `loaded` 之前不保存，否则默认值会在读回完成前把服务端已有设置冲掉。
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSaving(true);
        try {
          const res = await fetch("/api/settings/personalization", {
            method: "PUT",
            headers: { ...authHeaders(), "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error(String(res.status));
          setSaveError("");
        } catch {
          setSaveError("保存失败：改动只在本次页面有效，刷新后会丢失。");
        } finally {
          setSaving(false);
        }
      })();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [loaded, payload]);

  return (
    <div className="space-y-6">
      <SettingsCard title={t("settings.personalizationTitle")}>
      <p className="mb-3 text-xs text-muted-foreground">
        {locale === "en"
          ? "These preferences apply only to newly created tasks; running and finished conversations keep their own settings."
          : "这些偏好只对新建任务生效；正在运行或已完成的对话保持原有设置。"}
      </p>
      {saveError ? (
        <p
          role="alert"
          className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {saveError}
        </p>
      ) : saving ? (
        <p className="mb-3 text-xs text-muted-foreground" aria-live="polite">
          {locale === "en" ? "Saving…" : "保存中…"}
        </p>
      ) : null}
      <div className="space-y-5">
        <div className="space-y-2">
          <label className={labelSmCls}>{t("settings.preferredLanguage")}</label>
          <Segmented
            value={lang}
            onChange={setLang}
            options={[
              { value: "python", label: "Python" },
              { value: "r", label: "R" },
              { value: "any", label: "Any" },
            ]}
          />
        </div>

        <div className="space-y-2">
          <label className={labelSmCls}>{t("settings.imageFormat")}</label>
          <Segmented
            value={imgFormat}
            onChange={setImgFormat}
            options={[
              { value: "png", label: "PNG" },
              { value: "svg", label: "SVG" },
              { value: "any", label: "Any" },
            ]}
          />
        </div>

        <div className="space-y-2">
          <label className={labelSmCls}>{t("settings.theme")}</label>
          <p className="text-xs text-muted-foreground">{t("settings.themeHint")}</p>
          <Segmented
            value={theme}
            onChange={setTheme}
            options={[
              {
                value: "classic",
                label: t("settings.themeClassic"),
                hint: t("settings.themeClassicHint"),
              },
              {
                value: "modern",
                label: t("settings.themeModern"),
                hint: t("settings.themeModernHint"),
              },
            ]}
          />
        </div>

        <div className="space-y-2 border-t border-border/30 pt-2">
          <label className={labelSmCls}>{t("settings.uiLanguage")}</label>
          <p className="text-sm text-muted-foreground">{t("settings.uiLanguageHint")}</p>
          <div className="flex items-center gap-3">
            <GlobeIcon />
            <div className="relative">
              <select
                value={locale}
                onChange={(e) => setLocale(e.target.value === "en" ? "en" : "zh")}
                aria-label={t("settings.uiLanguage")}
                className="flex h-10 items-center justify-between rounded-md border border-input bg-background px-3 py-2 pr-8 text-sm outline-none"
              >
                {LOCALES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
              <ChevronIcon />
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t border-border/30 pt-2">
          <label className={labelSmCls}>{t("settings.customInstructions")}</label>
          <p className="text-xs text-muted-foreground">
            {t("settings.customInstructionsHint")}
          </p>
          <div className="space-y-3">
            <div className="space-y-2">
              {instructions.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  {t("settings.noInstructions")}
                </p>
              ) : (
                instructions.map((instruction, i) => (
                  <div key={`${instruction}-${i}`} className="flex items-center gap-2 rounded-md border px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm">{instruction}</span>
                    <button
                      type="button"
                      aria-label={t("common.delete")}
                      onClick={() => setInstructions((prev) => prev.filter((_, j) => j !== i))}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-start gap-2 border-t pt-2">
              <span className="mt-2 text-sm text-muted-foreground">•</span>
              <div className="min-w-0 flex-1">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && draft.trim()) {
                      setInstructions((prev) => [...prev, draft.trim()]);
                      setDraft("");
                    }
                  }}
                  placeholder={t("settings.addEntry")}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <button
                type="button"
                aria-label={t("settings.addEntryButton")}
                title={t("settings.addEntryButton")}
                onClick={() => {
                  if (draft.trim()) {
                    setInstructions((prev) => [...prev, draft.trim()]);
                    setDraft("");
                  }
                }}
                className={iconBtnCls}
              >
                <Plus className="h-4 w-4" />
              </button>
              <button type="button" title={t("settings.expandInput")} className={iconBtnCls}>
                <ChevronDownIcon />
              </button>
            </div>
          </div>
        </div>

        <SwitchRow
          title={t("settings.usePrevious")}
          desc={t("settings.usePreviousHint")}
          checked={reuseLast}
          onChange={setReuseLast}
        />
        <SwitchRow
          title={t("settings.autoReview")}
          badge={t("settings.experimental")}
          desc={t("settings.autoReviewHint")}
          checked={autoReview}
          onChange={setAutoReview}
        />
        <SwitchRow
          title={t("settings.subagents")}
          badge={t("settings.experimental")}
          desc={t("settings.subagentsHint")}
          checked={subAgents}
          onChange={setSubAgents}
        />
      </div>
    </SettingsCard>

    <SettingsCard
      title="偏好与通知"
      description="头像、外观主题、通知渠道与账户邮箱管理。"
    >
      <OrgPreferencesPanel />
    </SettingsCard>
    </div>
  );
}

/* ---------------------------------------------------------------- *
 * 连接器 /settings/connectors
 * ---------------------------------------------------------------- */

type ConnectorState = { key: string; enabled: boolean; connected: boolean; accountLabel: string };
type CustomConnectorView = ConnectorState & {
  id: string;
  name: string;
  serverUrl: string;
  authMode: "oauth" | "token";
  description: string;
  custom: true;
};
type ConnectorsView = {
  cloudStores: Array<{ key: string; name: string; connected: boolean }>;
  mcpServers: Array<{
    key: string;
    name: string;
    description: string;
    enabled: boolean;
    connected: boolean;
    accountLabel: string;
  }>;
  customConnectors: CustomConnectorView[];
};

export function ConnectorsPanel({
  enterpriseExternalIntegrations = false,
}: {
  /** B6-6: render the enterprise integration entry only when the switch is on. */
  enterpriseExternalIntegrations?: boolean;
}) {
  const { locale } = useI18n();
  const [view, setView] = useState<ConnectorsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/settings/connectors", { headers: authHeaders(), cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response));
      setView((await response.json()) as ConnectorsView);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "连接器加载失败。");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function patchConnector(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setError("");
    try {
      const response = await fetch(`/api/settings/connectors/${encodeURIComponent(key)}`, {
        method: "PATCH",
        headers: mutationHeaders(),
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const message = await responseError(response);
        // A refused connect only says "probe failed"; ask once more for the
        // named reason so the panel can say *why* instead of "unknown error".
        if (body.connected === true) throw new Error(await probeErrorText(key, message));
        throw new Error(message);
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "连接器更新失败。");
    } finally {
      setBusy("");
    }
  }

  /** Last resort only: the PATCH already recorded the failure. */
  async function probeErrorText(key: string, fallback: string): Promise<string> {
    try {
      const response = await fetch(`/api/settings/connectors/${encodeURIComponent(key)}/probe`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!response.ok) return fallback;
      const body = (await response.json()) as { ok?: boolean; reason?: string };
      if (body.ok || typeof body.reason !== "string") return fallback;
      return probeReasonText(body.reason);
    } catch {
      return fallback;
    }
  }

  async function removeCustom(connector: CustomConnectorView) {
    if (typeof window !== "undefined" && !window.confirm(`删除连接器「${connector.name}」？`)) return;
    setBusy(connector.key);
    setError("");
    try {
      const response = await fetch(`/api/settings/connectors/${encodeURIComponent(connector.key)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error(await responseError(response));
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "连接器删除失败。");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <SettingsCard
        title={locale === "en" ? "Connected Cloud Storage" : "已连接的云存储"}
        description={locale === "en" ? "Connect your cloud storage accounts to import files directly without downloading them first." : "连接你的云存储账号，直接导入文件，不用先下载到本地。"}
        icon={<Cloud className="h-5 w-5" />}
      >
        {loading ? (
          <p role="status" className="text-sm text-muted-foreground"><T>{"加载连接器…"}</T></p>
        ) : (
          <div className="space-y-3">
            {(view?.cloudStores ?? []).map((store) => (
              <div key={store.key} className="flex items-center justify-between rounded-lg border px-3 py-2">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium">{store.name}</span>
                  <span className="text-xs text-muted-foreground">{store.connected ? "Connected" : "Not connected"}</span>
                </div>
                <button
                  type="button"
                  disabled={busy === store.key}
                  onClick={() => void patchConnector(store.key, store.connected ? { connected: false } : { connected: true })}
                  className={cn(outlineBtnCls, "disabled:cursor-not-allowed disabled:opacity-60")}
                >
                  {busy === store.key ? "Connecting…" : store.connected ? "Disconnect" : "Connect"}
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      <SettingsCard
        title={locale === "en" ? "MCP Connectors" : "MCP 连接器"}
        description={locale === "en" ? "Enable the MCP servers your organization can use, then connect your account so the agent can use their tools on your behalf during a session." : "启用组织允许的 MCP 服务，再连接你的账号，智能体就能在会话中替你调用这些工具。"}
      >
        {loading ? (
          <p role="status" className="text-sm text-muted-foreground"><T>{"加载连接器…"}</T></p>
        ) : (
          <div className="space-y-4">
            {(view?.mcpServers ?? []).map((server) => (
              <div key={server.key} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">{server.name}</p>
                    <p className="text-xs text-muted-foreground">{server.description}</p>
                    {server.connected || server.enabled ? (
                      <p className="text-xs text-muted-foreground">
                        {server.connected
                          ? `Connected${server.accountLabel ? ` (${server.accountLabel})` : ""}`
                          : "Enabled, account not connected"}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <SettingsSwitch
                      label={locale === "en" ? `Enable ${server.name}` : `启用 ${server.name}`}
                      checked={server.enabled}
                      onChange={(value) => void patchConnector(server.key, { enabled: value })}
                    />
                    {server.enabled && (
                      <button
                        type="button"
                        disabled={busy === server.key}
                        onClick={() => void patchConnector(server.key, { connected: !server.connected })}
                        className={cn(outlineBtnCls, "px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60")}
                      >
                        {server.connected ? "Disconnect" : "Connect account"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {(view?.customConnectors ?? []).length > 0 && (
              <div className="space-y-3 border-t border-border/30 pt-3">
                <p className="text-sm font-medium"><T>{"自定义连接器"}</T></p>
                {view?.customConnectors.map((connector) => (
                  <div key={connector.key} className="rounded-md border p-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium">{connector.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{connector.serverUrl}</p>
                        {connector.description && <p className="text-xs text-muted-foreground">{connector.description}</p>}
                        <p className="text-xs text-muted-foreground">
                          {connector.authMode === "token" ? "令牌授权" : "OAuth"} ·{" "}
                          {connector.connected ? "Connected" : connector.enabled ? "Enabled" : "Not enabled"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <SettingsSwitch
                          label={locale === "en" ? `Enable ${connector.name}` : `启用 ${connector.name}`}
                          checked={connector.enabled}
                          onChange={(value) => void patchConnector(connector.key, { enabled: value })}
                        />
                        <button
                          type="button"
                          disabled={busy === connector.key}
                          onClick={() => void removeCustom(connector)}
                          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-60"
                          aria-label={`删除 ${connector.name}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <button type="button" onClick={() => setDialogOpen(true)} className={outlineBtnCls}>
                <Plus className="mr-2 h-4 w-4" />
                Add custom connector
              </button>
            </div>
          </div>
        )}
      </SettingsCard>

      <ConnectorsMcpPanel enabled />

      {enterpriseExternalIntegrations && (
        <SettingsCard
          title={locale === "en" ? "Enterprise External Integrations" : "企业外部集成"}
          description={locale === "en" ? "This deployment exposes the enterprise integration entry. Connections are provisioned by your administrator; self-service setup is not included in this build." : "本次部署开放了企业集成入口。连接由管理员统一开通，当前版本不包含自助配置。"}
          icon={<Database className="h-5 w-5" />}
        >
          <div
            data-testid="enterprise-external-integrations"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2"
          >
            <div className="space-y-0.5">
              <p className="text-sm font-medium">{locale === "en" ? "Enterprise integrations" : "企业集成"}</p>
              <p className="text-xs text-muted-foreground">Not configured · managed by your administrator</p>
            </div>
            <Link href="/settings?section=integrations" className={cn(outlineBtnCls, "px-2.5 py-1 text-xs")}>
              Manage external integrations
            </Link>
          </div>
        </SettingsCard>
      )}

      <CustomConnectorDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={() => {
          setDialogOpen(false);
          void load();
        }}
      />
    </div>
  );
}

function CustomConnectorDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [authMode, setAuthMode] = useState<"oauth" | "token">("oauth");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function create() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/settings/connectors", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ name, serverUrl, authMode, description }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setName("");
      setServerUrl("");
      setAuthMode("oauth");
      setDescription("");
      onCreated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "连接器创建失败。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle><T>{"添加自定义连接器"}</T></DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="名称" htmlFor="connector-name">
            <input
              id="connector-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：实验室 MCP"
              className={inputCls}
            />
          </Field>
          <Field label="服务器地址" htmlFor="connector-url">
            <input
              id="connector-url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://example.com/mcp"
              className={inputCls}
            />
          </Field>
          <Field label="授权方式" htmlFor="connector-auth">
            <select
              id="connector-auth"
              value={authMode}
              onChange={(e) => setAuthMode(e.target.value === "token" ? "token" : "oauth")}
              className={inputCls}
            >
              <option value="oauth">OAuth</option>
              <option value="token"><T>{"访问令牌"}</T></option>
            </select>
          </Field>
          <Field label="说明" htmlFor="connector-description">
            <input
              id="connector-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="可选"
              className={inputCls}
            />
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => onOpenChange(false)} className={outlineBtnCls}>
              <T>{"取消"}</T></button>
            <button
              type="button"
              onClick={() => void create()}
              disabled={saving || !name.trim() || !serverUrl.trim()}
              className={cn(primaryBtnCls, "disabled:cursor-not-allowed disabled:opacity-60")}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- *
 * 外部集成 /settings/integrations
 * ---------------------------------------------------------------- */

type IntegrationStatus = "unconfigured" | "saved" | "verified" | "failed";
type IntegrationView = {
  key: string;
  name: string;
  description: string;
  configured: boolean;
  keyHint: string;
  status: IntegrationStatus;
  testedAt: string | null;
};

const INTEGRATION_STATUS_TEXT: Record<IntegrationStatus, string> = {
  unconfigured: "未配置",
  saved: "已保存，未测试",
  verified: "已通过测试",
  failed: "测试未通过",
};

export function IntegrationsPanel() {
  const { locale } = useI18n();
  const [integrations, setIntegrations] = useState<IntegrationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch("/api/settings/integrations", { headers: authHeaders(), cache: "no-store" });
        if (!response.ok) throw new Error(await responseError(response));
        const body = (await response.json()) as { integrations: IntegrationView[] };
        if (alive) setIntegrations(body.integrations);
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught.message : "外部集成加载失败。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function replaceIntegration(next: IntegrationView) {
    setIntegrations((prev) => prev.map((entry) => (entry.key === next.key ? next : entry)));
  }

  async function save(integration: IntegrationView) {
    const apiKey = drafts[integration.key]?.trim() ?? "";
    if (!apiKey) {
      setNotes((prev) => ({ ...prev, [integration.key]: "请先输入 API 密钥。" }));
      return;
    }
    setBusy(integration.key);
    setNotes((prev) => ({ ...prev, [integration.key]: "" }));
    try {
      const response = await fetch("/api/settings/integrations", {
        method: "PUT",
        headers: mutationHeaders(),
        body: JSON.stringify({ key: integration.key, apiKey }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const next = (await response.json()) as IntegrationView;
      replaceIntegration(next);
      setDrafts((prev) => ({ ...prev, [integration.key]: "" }));
      setNotes((prev) => ({ ...prev, [integration.key]: "已加密保存。" }));
    } catch (caught) {
      setNotes((prev) => ({ ...prev, [integration.key]: caught instanceof Error ? caught.message : "保存失败。" }));
    } finally {
      setBusy("");
    }
  }

  async function test(integration: IntegrationView) {
    setBusy(integration.key);
    setNotes((prev) => ({ ...prev, [integration.key]: "测试中…" }));
    try {
      const response = await fetch(`/api/settings/integrations/${encodeURIComponent(integration.key)}/test`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = (await response.json()) as { ok: boolean; message: string; mode: "live" | "format" };
      setIntegrations((prev) =>
        prev.map((entry) =>
          entry.key === integration.key
            ? { ...entry, status: result.ok ? "verified" : "failed", testedAt: new Date().toISOString() }
            : entry,
        ),
      );
      setNotes((prev) => ({ ...prev, [integration.key]: result.message }));
    } catch (caught) {
      setNotes((prev) => ({ ...prev, [integration.key]: caught instanceof Error ? caught.message : "测试失败。" }));
    } finally {
      setBusy("");
    }
  }

  async function remove(integration: IntegrationView) {
    setBusy(integration.key);
    setNotes((prev) => ({ ...prev, [integration.key]: "" }));
    try {
      const response = await fetch(`/api/settings/integrations/${encodeURIComponent(integration.key)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setIntegrations((prev) =>
        prev.map((entry) =>
          entry.key === integration.key
            ? { ...entry, configured: false, keyHint: "", status: "unconfigured", testedAt: null }
            : entry,
        ),
      );
      setNotes((prev) => ({ ...prev, [integration.key]: "已清除保存的密钥。" }));
    } catch (caught) {
      setNotes((prev) => ({ ...prev, [integration.key]: caught instanceof Error ? caught.message : "清除失败。" }));
    } finally {
      setBusy("");
    }
  }

  return (
    <SettingsCard
      title="外部集成"
      description="通过提供API密钥连接外部数据源。配置后，AI代理将能够在分析会话期间访问这些数据源。"
      icon={<Database className="h-5 w-5" />}
    >
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground"><T>{"加载外部集成…"}</T></p>
      ) : (
        <div className="space-y-6">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {integrations.map((integration) => (
            <div key={integration.key} className="space-y-3 border-b border-border/30 pb-4 last:border-b-0 last:pb-0">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{integration.name}</p>
                  {integration.configured && integration.keyHint ? (
                    <span className="text-xs text-muted-foreground"><T>{"尾号"}</T>{integration.keyHint}</span>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">{integration.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={visible[integration.key] ? "text" : "password"}
                    value={drafts[integration.key] ?? ""}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [integration.key]: e.target.value }))}
                    placeholder={integration.configured ? "输入新密钥以替换已保存的密钥" : "输入API密钥"}
                    aria-label={`${integration.name} API 密钥`}
                    autoComplete="off"
                    className={inputCls}
                  />
                  <button
                    type="button"
                    aria-label={locale === "en" ? (visible[integration.key] ? `Hide ${integration.name} API key` : `Show ${integration.name} API key`) : `${visible[integration.key] ? "隐藏" : "显示"} ${integration.name} API 密钥`}
                    onClick={() => setVisible((prev) => ({ ...prev, [integration.key]: !prev[integration.key] }))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {visible[integration.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busy === integration.key}
                  onClick={() => void save(integration)}
                  className="inline-flex h-[38px] items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <T>{"保存"}</T></button>
                {integration.configured && (
                  <button
                    type="button"
                    disabled={busy === integration.key}
                    onClick={() => void remove(integration)}
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-60"
                    aria-label={`清除 ${integration.name} API 密钥`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              {notes[integration.key] && (
                <p role="status" className="text-xs text-muted-foreground">{notes[integration.key]}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- *
 * 隐私 /settings/privacy
 * ---------------------------------------------------------------- */

export function PrivacyPanel() {
  const [optIn, setOptIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await fetch("/api/settings/privacy", { headers: authHeaders(), cache: "no-store" });
        if (!response.ok) throw new Error(await responseError(response));
        const body = (await response.json()) as { improveExperience: boolean };
        if (alive) setOptIn(body.improveExperience);
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught.message : "隐私设置加载失败。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function update(next: boolean) {
    const previous = optIn;
    setOptIn(next);
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/settings/privacy", {
        method: "PUT",
        headers: mutationHeaders(),
        body: JSON.stringify({ improveExperience: next }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const body = (await response.json()) as { improveExperience: boolean };
      setOptIn(body.improveExperience);
    } catch (caught) {
      setOptIn(previous);
      setError(caught instanceof Error ? caught.message : "隐私设置保存失败。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <SettingsCard title="隐私">
        <div className="space-y-3">
          <SwitchRow
            title="帮助改善智生云算"
            desc="允许使用您的任务会话来训练和改进智生云算（BioAgent）AI 模型。"
            checked={optIn}
            onChange={(value) => void update(value)}
            bordered={false}
          />
          {loading && <p role="status" className="text-xs text-muted-foreground"><T>{"加载隐私设置…"}</T></p>}
          {saving && <p role="status" className="text-xs text-muted-foreground"><T>{"保存中…"}</T></p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {/* 说清作用范围：用户会合理地以为这个开关会影响团队/组织里的其他成员。 */}
          <p className="text-xs text-muted-foreground">
            <T>{"该设置仅适用于此个人工作区中新建的任务；已共享到团队或组织的内容不受影响。"}</T>
          </p>
        </div>
      </SettingsCard>

      <SettingsCard
        title="数据导出与账户隐私"
        description="导出您的 BioAgent（智生云算）个人数据副本，或按 7 天冷静期自助申请账户注销。"
      >
        <OrgPrivacyPanel />
      </SettingsCard>
    </div>
  );
}

type ProStatusView = {
  plan: "free" | "pro";
  active: boolean;
  subscription: { cycle: "monthly" | "annual"; endsAt: string } | null;
  limits: { dailyUsagePoints: number; pendingQueueCapacity: number; concurrentSessionLimit: number };
  usage: { points: number; limitPoints: number; percent: number; resetsAt: string };
};

/* ---------------------------------------------------------------- *
 * 用量与账单 /settings
 * ---------------------------------------------------------------- */

export function BillingPanel({ walletFen }: { walletFen?: number }) {
  const router = useRouter();
  const [fen, setFen] = useState<number | undefined>(walletFen);
  const { locale } = useI18n();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [couponOpen, setCouponOpen] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [billing, setBilling] = useState<{ name: string; email: string } | null>(null);
  const [pro, setPro] = useState<ProStatusView | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/pro/subscription", { headers: authHeaders(), cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as ProStatusView;
        if (alive) setPro(data);
      } catch {
        /* 订阅状态缺失时保留免费版展示 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (typeof walletFen === "number") return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        setFen(data?.wallet?.availableFen);
        const name = data?.profile?.name ?? data?.user?.name ?? data?.user?.orgName ?? data?.user?.contactName ?? data?.user?.nickname;
        const email = data?.profile?.email ?? data?.user?.email ?? data?.user?.phone;
        if (name || email) setBilling({ name: name ?? "", email: email ?? "" });
      } catch {
        /* 余额缺失时只隐藏该行 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [walletFen]);

  const balance = typeof fen === "number" ? (fen / 100).toFixed(0) : null;

  const [resetText, setResetText] = useState("");
  useEffect(() => {
    const updateReset = () => {
      const shanghai = new Date(Date.now() + 8 * 60 * 60 * 1000);
      const minutes = shanghai.getUTCHours() * 60 + shanghai.getUTCMinutes();
      const left = 24 * 60 - minutes;
      setResetText(`${Math.floor(left / 60)}h ${left % 60}m后重置`);
    };
    updateReset();
    const timer = window.setInterval(updateReset, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <>
      <SettingsCard
        title="用量与账单"
        description=""
        headExtra={
          <button
            type="button"
            onClick={() => setUpgradeOpen(true)}
            className={cn(primaryBtnCls, "px-3 py-1.5 text-sm")}
          >
            <Rocket className="mr-1 h-3.5 w-3.5" />
            <T>{pro?.plan === "pro" ? "管理 Pro 订阅" : "升级到 Pro · ¥100/月"}</T></button>
        }
      >
        <div className="space-y-4">
          <div className="inline text-sm text-muted-foreground">
            <T>{"免费访问包含每日使用限额。超出限额后响应可能变慢，使用量过高时将暂停至次日。"}</T><a
              href="/pricing"
              className="ml-1 inline font-medium text-muted-foreground underline decoration-muted-foreground/60 underline-offset-4 transition-colors hover:text-foreground"
            >
              <T>{"查看价格。"}</T></a>
          </div>

          <div className="space-y-4">
            <div className="text-sm">
              <div className="flex justify-between py-2">
                <span className="text-muted-foreground"><T>{"计划"}</T></span>
                <span className="font-medium">{pro?.plan === "pro" ? "Pro" : <T>{"免费"}</T>}</span>
              </div>
              {pro?.subscription ? (
                <div className="flex justify-between py-2">
                  <span className="text-muted-foreground">{locale === "en" ? "Renews / expires" : "有效期至"}</span>
                  <span className="font-medium tabular-nums">
                    {new Date(pro.subscription.endsAt).toLocaleDateString(locale === "en" ? "en-US" : "zh-CN")}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="space-y-2 pt-4">
              <div className="border-t border-border/30 pt-4" />
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground"><T>{"每日用量"}</T></span>
                <span className="font-medium tabular-nums">
                  {pro ? `${pro.usage.percent}%` : "0%"}
                  {pro ? (
                    <span className="ml-1 font-normal text-muted-foreground">
                      {pro.usage.points}/{pro.usage.limitPoints}
                    </span>
                  ) : null}
                </span>
              </div>
              <div role="progressbar" className="relative h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full flex-1 bg-primary transition-all"
                  style={{ width: `${Math.max(pro?.usage.percent ?? 0, 2)}%` }}
                />
              </div>
              <p className="text-sm text-muted-foreground">{resetText}</p>
            </div>
          </div>

          {/* Billing details — 照抓取页 settings__billing：姓名/邮箱 + 更新按钮 + 发票说明 */}
          <div className="text-sm">
            <div className="flex items-center justify-between gap-6 py-2">
              <div className="min-w-0">
                <p className="text-muted-foreground">{locale === "en" ? "Billing details" : "账单信息"}</p>
                <div className="mt-0.5">
                  <p className="font-medium">{billing?.name || "—"}</p>
                  <p className="text-muted-foreground">{billing?.email || "—"}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.push("/settings?section=profile")}
                className="shrink-0 rounded-md border border-border/60 px-2.5 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
              >{locale === "en" ? "Update billing details" : "更新账单信息"}</button>
            </div>
            <p className="text-xs text-muted-foreground/70">
              {locale === "en" ? "Changes apply to invoices issued from now on. Invoices already issued keep the details they were created with and cannot be reissued." : "修改只对之后开具的发票生效；已开具的发票沿用当时的信息，不能重开。"}
            </p>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setCouponOpen((v) => !v)}
              className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              <Tag className="h-3.5 w-3.5" />
              Have a coupon code?
            </button>
            {couponOpen && (
              <div className="mt-3 flex gap-2">
                <input
                  value={coupon}
                  onChange={(e) => setCoupon(e.target.value)}
                  placeholder="输入优惠码"
                  aria-label="优惠码"
                  className={cn(inputCls, "h-9 flex-1")}
                />
                <button
                  type="button"
                  disabled={!coupon.trim()}
                  className={cn(primaryBtnCls, "px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-60")}
                >
                  <T>{"应用"}</T></button>
              </div>
            )}
          </div>
        </div>
      </SettingsCard>

      <ProUpgradeDialog
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        activeUntil={pro?.subscription?.endsAt ?? null}
        entryPoint="settings"
      />
    </>
  );
}

/* ---------------------------------------------------------------- *
 * 通用片段
 * ---------------------------------------------------------------- */

const inputCls =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const labelCls = "text-sm font-medium leading-none";
const labelSmCls = "text-sm font-medium";
const primaryBtnCls =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]";
const outlineBtnCls =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-input bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground";
const iconBtnCls =
  "inline-flex items-center justify-center rounded-md border border-input bg-background p-2 text-muted-foreground transition-colors hover:bg-accent";

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <label className={labelCls} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  badge,
  bordered = true,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  badge?: string;
  bordered?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between space-x-4",
        bordered && "border-t border-border/30 pt-2",
      )}
    >
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{title}</p>
          {badge && (
            <div className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {badge}
            </div>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{desc}</p>
      </div>
      <SettingsSwitch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

function CameraIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5 text-white"
      aria-hidden="true"
    >
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
      <circle cx="12" cy="13" r="3" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4 flex-shrink-0 text-muted-foreground"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

"use client";

import { useEffect, useState } from "react";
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
import { useI18n } from "@/lib/i18n";
import { LOCALES } from "@/lib/i18n/messages";
import { PRO_FREE_DAILY_USAGE_POINT_RATIO, SUBSCRIPTION_POLICY, formatCnyFen, formatDailyUsagePoints } from "@/lib/billing/subscription-policy";
import { SettingsCard, SettingsSwitch, Segmented } from "@/components/workbench/biomni/SettingsLayout";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/* ---------------------------------------------------------------- *
 * 个人资料 /settings/profile
 * ---------------------------------------------------------------- */

const RESEARCH_AREAS = [
  "基因组学",
  "转录组学",
  "蛋白质组学",
  "结构生物学",
  "药物发现",
  "CRISPR / 基因编辑",
  "人类遗传学",
  "免疫学",
  "神经科学",
  "代谢组学",
  "单细胞",
  "临床研究",
  "生物信息学",
  "其他",
];

export function ProfilePanel() {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [scholar, setScholar] = useState("");
  const [website, setWebsite] = useState("");
  const [orcid, setOrcid] = useState("");
  const [areas, setAreas] = useState<string[]>(["基因组学"]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        const nick: string = data?.user?.nickname ?? "";
        // 昵称按「完整称呼」处理：名=完整昵称，姓留空，避免中文昵称被拆成单字。
        setFirst(nick.trim() || "C");
        setLast("");
        setOrg(data?.user?.orgName ?? "");
        setJobTitle(data?.user?.department ?? "");
        const phone: string = data?.user?.phone ?? "";
        setEmail(phone ? `${phone}（手机号登录）` : "未绑定邮箱");
      } catch {
        /* 未登录时保持空态 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const initials = (first.trim().slice(0, 2) || "CL").toUpperCase();

  return (
    <SettingsCard title="个人资料" description="更新您的个人信息和研究详情。">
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
              className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100"
            >
              <CameraIcon />
            </button>
            <input type="file" accept="image/*" className="hidden" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">个人头像</p>
            <p className="text-xs text-muted-foreground">
              点击上传（PNG、JPG、WebP、GIF — 最大 5 MB）
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label="名" htmlFor="settings-firstName">
            <input
              id="settings-firstName"
              value={first}
              onChange={(e) => setFirst(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="姓" htmlFor="settings-lastName">
            <input
              id="settings-lastName"
              value={last}
              onChange={(e) => setLast(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <div className="space-y-3 border-y border-border/30 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <label className={labelCls}>账户邮箱</label>
              <p className="truncate text-sm font-medium">{email || "—"}</p>
            </div>
            <button type="button" className={outlineBtnCls}>
              更改邮箱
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
          <label className={labelCls}>研究链接</label>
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
              <label className="text-xs font-normal text-muted-foreground">实验室或个人网站</label>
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
          <label className={labelCls}>研究领域</label>
          <div className="flex flex-wrap gap-2">
            {RESEARCH_AREAS.map((a) => {
              const on = areas.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() =>
                    setAreas((prev) => (on ? prev.filter((x) => x !== a) : [...prev, a]))
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-all",
                    on
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted",
                  )}
                >
                  {on && <Check className="h-3.5 w-3.5" />}
                  {a}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-border/30 pt-2">
          <button type="button" onClick={() => setSaved(true)} className={primaryBtnCls}>
            保存
          </button>
          {saved && <span className="text-xs text-muted-foreground">本地已保存（后端暂无资料接口）</span>}
        </div>
      </div>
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

  return (
    <SettingsCard title={t("settings.personalizationTitle")}>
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
              <button type="button" title={t("settings.expandInput")} className={iconBtnCls}>
                <ChevronDownIcon />
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (draft.trim()) {
                setInstructions((prev) => [...prev, draft.trim()]);
                setDraft("");
              }
            }}
            className={outlineBtnCls}
          >
            <Plus className="h-4 w-4" />
            {t("settings.addEntryButton")}
          </button>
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
  );
}

/* ---------------------------------------------------------------- *
 * 团队 /settings/team
 * ---------------------------------------------------------------- */

export function TeamPanel() {
  return (
    <SettingsCard title="团队" description="创建团队与同事协作，获得优先访问权限。">
      <div>
        <button type="button" className={primaryBtnCls}>
          <Plus className="h-4 w-4" />
          创建团队
        </button>
      </div>
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- *
 * 连接器 /settings/connectors
 * ---------------------------------------------------------------- */

const CLOUD_STORES = ["Google Drive", "Dropbox", "Box"];

const MCP_SERVERS = [
  { name: "GitHub", desc: "GitHub 托管的 MCP 服务器（仓库、议题、拉取请求、操作）。" },
  { name: "Linear", desc: "Linear 托管的 MCP 服务器（议题、项目、评论、周期）。" },
];

export function ConnectorsPanel() {
  const [mcp, setMcp] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-6">
      <SettingsCard
        title="已连接云存储"
        description="连接您的云存储账户，无需先下载即可直接导入文件。"
        icon={<Cloud className="h-5 w-5" />}
      >
        <div className="space-y-3">
          {CLOUD_STORES.map((s) => (
            <div key={s} className="flex items-center justify-between rounded-lg border px-3 py-2">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium">{s}</span>
                <span className="text-xs text-muted-foreground">未连接</span>
              </div>
              <button type="button" className={outlineBtnCls}>
                连接
              </button>
            </div>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard
        title="MCP 连接器"
        description="启用您组织可用的 MCP 服务器，然后连接您的账户，让代理能够以您的名义使用它们的工具。"
      >
        <div className="space-y-4">
          {MCP_SERVERS.map((s) => (
            <div key={s.name} className="rounded-md border p-3 opacity-70">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground">{s.desc}</p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <SettingsSwitch
                      label={`启用 ${s.name}`}
                      checked={Boolean(mcp[s.name])}
                      onChange={(v) => setMcp((prev) => ({ ...prev, [s.name]: v }))}
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
          <div>
            <button type="button" className={outlineBtnCls}>
              <Plus className="mr-2 h-4 w-4" />
              添加自定义连接器
            </button>
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}

/* ---------------------------------------------------------------- *
 * 外部集成 /settings/integrations
 * ---------------------------------------------------------------- */

const INTEGRATIONS = [
  { name: "Adaptyv", desc: "Adaptyv Bio Foundry API，用于蛋白质表征实验。" },
  {
    name: "Boltz",
    desc: "Boltz Compute API，用于运行 Boltz 结构预测与建模工作流。",
  },
  {
    name: "NVIDIA NIM",
    desc: "NVIDIA API 密钥（build.nvidia.com），用于任意 NVIDIA 托管的 NIM 模型——覆盖生物、基因组学、化学及通用 LLM（如 Evo 2、OpenFold3、AlphaFold2、RFdiffusion，以及智生云算（BioAgent）未原生托管的模型）。",
  },
  {
    name: "DISGENET",
    desc: "基因-疾病关联数据库，提供变异-疾病映射与证据评分。",
  },
  {
    name: "OncoKB",
    desc: "精准肿瘤学知识库，用于注释突变、拷贝数变异、融合及临床可操作性。",
  },
  {
    name: "Synapse",
    desc: "Sage Bionetworks 数据仓库，用于共享和获取生物医学数据集。",
  },
  {
    name: "Genomic Intelligence",
    desc: "托管的 DNA 序列模型，用于启动子、剪接、增强子、染色质、表达及基因结构预测。",
  },
];

export function IntegrationsPanel() {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});

  return (
    <SettingsCard
      title="外部集成"
      description="通过提供API密钥连接外部数据源。配置后，AI代理将能够在分析会话期间访问这些数据源。"
      icon={<Database className="h-5 w-5" />}
    >
      <div className="space-y-6">
        {INTEGRATIONS.map((it) => (
          <div key={it.name} className="space-y-3 border-b border-border/30 pb-4 last:border-b-0 last:pb-0">
            <div className="space-y-0.5">
              <p className="text-sm font-medium">{it.name}</p>
              <p className="text-sm text-muted-foreground">{it.desc}</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={visible[it.name] ? "text" : "password"}
                  value={keys[it.name] ?? ""}
                  onChange={(e) => setKeys((prev) => ({ ...prev, [it.name]: e.target.value }))}
                  placeholder="输入API密钥"
                  className={inputCls}
                />
                <button
                  type="button"
                  aria-label={`Show ${it.name} API key`}
                  onClick={() => setVisible((prev) => ({ ...prev, [it.name]: !prev[it.name] }))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {visible[it.name] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button type="button" className={outlineBtnCls}>
                保存
              </button>
            </div>
          </div>
        ))}
      </div>
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- *
 * 隐私 /settings/privacy
 * ---------------------------------------------------------------- */

export function PrivacyPanel() {
  const [optIn, setOptIn] = useState(false);
  return (
    <SettingsCard title="隐私">
      <SwitchRow
        title="帮助改善智生云算"
        desc="允许使用您的任务会话来训练和改进智生云算（BioAgent）AI 模型。"
        checked={optIn}
        onChange={setOptIn}
        bordered={false}
      />
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- *
 * 用量与账单 /settings
 * ---------------------------------------------------------------- */

export function BillingPanel({ walletFen }: { walletFen?: number }) {
  const [fen, setFen] = useState<number | undefined>(walletFen);
  const { locale } = useI18n();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [couponOpen, setCouponOpen] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [billing, setBilling] = useState<{ name: string; email: string } | null>(null);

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
        const name = data?.profile?.name ?? data?.user?.name;
        const email = data?.profile?.email ?? data?.user?.email;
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
            {locale === "en" ? `Pro · ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen)}/month (not yet available)` : `Pro · ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen)}/月（尚未开放）`}
          </button>
        }
      >
        <div className="space-y-4">
          <div className="inline text-sm text-muted-foreground">
            {locale === "en"
              ? `Proposed defaults: Free has ${SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints} subscription usage points per day, ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} concurrent session, and a ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity}-task queue; Pro has ${SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints} points (${PRO_FREE_DAILY_USAGE_POINT_RATIO}x), ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} concurrent sessions, and a ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity}-task queue. LLM and compute share the allowance; it resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}. Five subscription points represent 1 fen-equivalent of usage; they are not wallet credits. Prepaid is separate and is not charged automatically when daily usage runs out. Enforcement and usage data are not connected yet.`
              : `拟议初始值：Free 每日 ${formatDailyUsagePoints(SUBSCRIPTION_POLICY.plans.free.dailyUsagePoints)}、最多 ${SUBSCRIPTION_POLICY.plans.free.concurrentSessionLimit} 个并发会话和 ${SUBSCRIPTION_POLICY.plans.free.pendingQueueCapacity} 个排队任务；Pro 每日 ${formatDailyUsagePoints(SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints)}（${PRO_FREE_DAILY_USAGE_POINT_RATIO} 倍）、最多 ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} 个并发会话和 ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} 个排队任务。LLM 与算力共用额度，每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置。每 1 分等值用量计 5 个订阅积分；订阅积分不是钱包积分。预付余额独立，日额度用完不会自动扣款。额度、队列和用量数据尚未接入。`}
            <a
              href="/pricing"
              className="ml-1 inline font-medium text-muted-foreground underline decoration-muted-foreground/60 underline-offset-4 transition-colors hover:text-foreground"
            >
              查看价格。
            </a>
          </div>

          <div className="space-y-4">
            <div className="text-sm">
              <div className="flex justify-between py-2">
                <span className="text-muted-foreground">计划</span>
                <span className="font-medium">免费</span>
              </div>
              {balance !== null && (
                <div className="flex justify-between py-2">
                  <span className="text-muted-foreground">预付余额（账户钱包）</span>
                  <span className="font-medium tabular-nums">¥{balance}</span>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-4">
              <div className="border-t border-border/30 pt-4" />
              <p className="text-sm text-muted-foreground">{locale === "en" ? "Subscription usage and queue status are not available yet." : "当前服务未提供可核验的订阅日用量或队列状态。"}</p>
              <a href="/wallet" className="inline-flex text-sm font-medium text-primary underline underline-offset-4 hover:text-foreground">管理预付额度与充值 →</a>
            </div>
          </div>

          {billing && (
            <div className="border-t border-border/30 pt-4">
              <div className="text-sm">
                <div className="flex items-center justify-between gap-6 py-2">
                  <div className="min-w-0">
                    <p className="text-muted-foreground">账单信息</p>
                    <div className="mt-0.5">
                      {billing.name && <p className="font-medium">{billing.name}</p>}
                      {billing.email && <p className="text-muted-foreground">{billing.email}</p>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="shrink-0 rounded-md border border-border/60 px-2.5 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
                  >
                    更新账单信息
                  </button>
                </div>
                <p className="text-xs text-muted-foreground/70">
                  更改将应用于之后开具的发票。已开具的发票保留开票时的信息，无法重新开具。
                </p>
              </div>
            </div>
          )}

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setCouponOpen((v) => !v)}
              className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              <Tag className="h-3.5 w-3.5" />
              有优惠码吗？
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
                  className={cn(
                    primaryBtnCls,
                    "px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-60",
                  )}
                >
                  应用
                </button>
              </div>
            )}
          </div>
        </div>
      </SettingsCard>

      <UpgradeDialog open={upgradeOpen} onOpenChange={setUpgradeOpen} />
    </>
  );
}

/* ---------------------------------------------------------------- *
 * Pro 订阅说明
 * ---------------------------------------------------------------- */

function UpgradeDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { locale } = useI18n();
  const en = locale === "en";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{en ? "Pro subscription is not yet available" : "Pro 订阅尚未开放"}</DialogTitle>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">{en ? "Pro subscription purchase is not yet available. The values below are proposed defaults and are not enforced." : "Pro 订阅目前尚未开放购买。以下为拟议默认值，尚未执行。"}</p>
        <div className="rounded-lg border border-border/60 p-4">
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-sm font-medium">{en ? "Monthly" : "月付"}</span>
            <span className="text-xl font-semibold tabular-nums">{formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.monthlyPriceFen)}<span className="ml-1 text-sm font-normal text-muted-foreground">{en ? "/month" : "/月"}</span></span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{en ? `Academic price: ${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen)}/month for eligible researchers.` : `符合条件的学术用户：${formatCnyFen(SUBSCRIPTION_POLICY.plans.pro.academicMonthlyPriceFen)}/月。`}</p>
          <p className="mt-2 text-sm text-muted-foreground">{en
            ? `Daily allowance ${SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints} subscription usage points (${PRO_FREE_DAILY_USAGE_POINT_RATIO}x Free); up to ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} queued tasks and ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} concurrent sessions. Five points equal one fen-equivalent of usage. Resets at ${SUBSCRIPTION_POLICY.resetAt} ${SUBSCRIPTION_POLICY.resetTimeZone}. These points are not wallet credits.`
            : `每日额度 ${formatDailyUsagePoints(SUBSCRIPTION_POLICY.plans.pro.dailyUsagePoints)}（Free 的 ${PRO_FREE_DAILY_USAGE_POINT_RATIO} 倍）；最多 ${SUBSCRIPTION_POLICY.plans.pro.pendingQueueCapacity} 个排队任务和 ${SUBSCRIPTION_POLICY.plans.pro.concurrentSessionLimit} 个并发会话。每 1 分等值用量计 5 个订阅积分。每天 ${SUBSCRIPTION_POLICY.resetAt}（${SUBSCRIPTION_POLICY.resetTimeZone}）重置；订阅积分不是钱包积分。`}</p>
        </div>

        <ul className="space-y-2 text-sm">
          {(en
            ? ["LLM and compute share the daily budget.", "If the pending queue is full, new tasks wait until the next daily reset."]
            : ["LLM 与算力共用每日预算。", "排队名额满后，新任务等到次日重置。"]
          ).map((perk) => (
            <li key={perk} className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span className="text-muted-foreground">{perk}</span>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className={cn(outlineBtnCls, "px-3 py-1.5 text-sm")}
          >
            {en ? "Close" : "关闭"}
          </button>
          <button type="button" disabled className={cn(primaryBtnCls, "px-3 py-1.5 text-sm cursor-not-allowed opacity-60")}>
            {en ? "Subscription unavailable" : "订阅尚未开放"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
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

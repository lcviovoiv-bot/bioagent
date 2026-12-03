"use client";

/**
 * A08 — 偏好 / 头像 / 邮箱 / 同意 面板
 *
 * 本面板**不自造端点**：除头像与合规同意外，一律走 PR #669 已实现的契约。
 *
 *  | 区块 | 端点 | 归属 |
 *  | --- | --- | --- |
 *  | 展示偏好（主题/语言/时区/自动模式/通知渠道） | `GET|PATCH /api/users/me/preferences` | #669 |
 *  | 邮箱变更（token 链接双确认） | `POST /api/users/me/email/change-request`、`/change-confirm` | #669 |
 *  | 头像上传裁剪 | `POST|DELETE /api/users/me/avatar` | 本卡 |
 *  | 体验改进同意（improveExperience + 细粒度 scope） | `GET|PATCH /api/account/privacy/consent` | 本卡 |
 *
 * `notifications_enabled` 不做成独立字段：它是 #669 `notifications{inApp,email,product}`
 * 三渠道的**主开关**，映射规则在 `@/app/api/users/_lib/preference-extensions`——
 * 关 → 三渠道全关；开 → inApp/product 开、email 保留用户原选择。
 *
 * `swarm_mode_tried` 也不出现在这里：它是行为标记（试用过集群后由入口写一次，不可回退），
 * 不是用户可以拨的开关。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { channelsForMasterSwitch, masterSwitchFromChannels, type NotificationChannels } from "@/app/api/users/_lib/preference-extensions";

type Preferences = {
  locale: string;
  timezone: string;
  theme: "light" | "dark" | "system";
  autoMode: boolean;
  defaultOrgId: string;
  notifications: NotificationChannels;
  version: number;
};
type Consent = { improveExperience: boolean; scopes: { conversation: boolean; feedback: boolean }; updated_at: string };
type EmailChange = { state: "idle" | "pending" | "done"; email_masked?: string; expires_at?: string; token?: string };

const AVATAR_SIZE = 256;
const THEME_LABEL: Record<Preferences["theme"], string> = { light: "浅色", dark: "深色", system: "跟随系统" };

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  return { ok: response.ok, status: response.status, data };
}

/** 把用户选的图裁成 `size × size` 正方形（居中裁剪），返回 data URL 与 crop 参数。 */
export async function cropToSquare(file: File, size = AVATAR_SIZE): Promise<{ dataUrl: string; crop: { x: number; y: number; size: number; source_width: number; source_height: number } }> {
  const bitmap = await createImageBitmap(file);
  const sourceWidth = bitmap.width;
  const sourceHeight = bitmap.height;
  const edge = Math.min(sourceWidth, sourceHeight);
  const offsetX = Math.floor((sourceWidth - edge) / 2);
  const offsetY = Math.floor((sourceHeight - edge) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas_unavailable");
  context.drawImage(bitmap, offsetX, offsetY, edge, edge, 0, 0, size, size);
  bitmap.close?.();
  return {
    dataUrl: canvas.toDataURL("image/png"),
    crop: { x: offsetX, y: offsetY, size, source_width: sourceWidth, source_height: sourceHeight },
  };
}

export function OrgPreferencesPanel({ initialAvatar }: { initialAvatar?: string }) {
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [consent, setConsent] = useState<Consent | null>(null);
  const [avatar, setAvatar] = useState(initialAvatar ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [emailState, setEmailState] = useState<EmailChange>({ state: "idle" });
  const [emailTarget, setEmailTarget] = useState("");
  const [emailToken, setEmailToken] = useState("");

  const load = useCallback(async () => {
    const [preferenceResponse, consentResponse] = await Promise.all([
      jsonFetch<Preferences>("/api/users/me/preferences"),
      jsonFetch<{ consent: Consent }>("/api/account/privacy/consent"),
    ]);
    if (preferenceResponse.ok) setPreferences(preferenceResponse.data as unknown as Preferences);
    if (consentResponse.ok) setConsent(consentResponse.data.consent);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const patchPreferences = useCallback(async (body: Record<string, unknown>) => {
    setError(null);
    setMessage(null);
    const result = await jsonFetch<Preferences>("/api/users/me/preferences", {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    if (!result.ok) {
      setError(result.data.error ?? "更新失败");
      return;
    }
    setPreferences(result.data as unknown as Preferences);
    setMessage("已保存");
  }, []);

  const setNotifications = useCallback(
    (next: NotificationChannels) => void patchPreferences({ notifications: next }),
    [patchPreferences],
  );

  const patchConsent = useCallback(async (body: Record<string, unknown>) => {
    setError(null);
    setMessage(null);
    const result = await jsonFetch<{ consent: Consent; purged: number }>("/api/account/privacy/consent", {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    if (!result.ok) {
      setError(result.data.error ?? "更新失败");
      return;
    }
    setConsent(result.data.consent);
    setMessage(result.data.purged > 0 ? `已关闭，并清空 ${result.data.purged} 条待上报数据` : "已保存");
  }, []);

  const uploadAvatar = useCallback(async (file: File) => {
    setError(null);
    try {
      const { dataUrl, crop } = await cropToSquare(file);
      const result = await jsonFetch<{ avatar: string }>("/api/users/me/avatar", {
        method: "POST",
        body: JSON.stringify({ data_url: dataUrl, crop }),
      });
      if (!result.ok) throw new Error(result.data.error ?? "avatar_failed");
      setAvatar(result.data.avatar);
      setMessage("头像已更新");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "头像上传失败");
    }
  }, []);

  const channels = preferences?.notifications ?? { inApp: true, email: false, product: true };
  const masterOn = masterSwitchFromChannels(channels);

  return (
    <section className="space-y-6" data-testid="org-preferences-panel">
      {message && <p className="text-xs text-emerald-600">{message}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">头像</h3>
        <div className="flex items-center gap-3">
          {avatar ? (
            <img src={avatar} alt="当前头像" className="h-12 w-12 rounded-full object-cover" />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-xs">无</span>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadAvatar(file);
            }}
          />
          <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => fileRef.current?.click()}>
            上传并裁剪
          </button>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs text-destructive"
            onClick={() => {
              void jsonFetch("/api/users/me/avatar", { method: "DELETE" }).then(() => setAvatar(""));
            }}
          >
            清除
          </button>
        </div>
        <p className="text-[11px] text-muted-foreground">自动居中裁成 256×256 正方形；服务端会按裁剪参数重新校验尺寸与格式。</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">外观</h3>
        <label className="flex items-center gap-2 text-xs">
          主题
          <select
            className="h-8 rounded border px-2 text-xs"
            value={preferences?.theme ?? "system"}
            onChange={(event) => void patchPreferences({ theme: event.target.value })}
          >
            {(Object.keys(THEME_LABEL) as Preferences["theme"][]).map((theme) => (
              <option key={theme} value={theme}>{THEME_LABEL[theme]}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={preferences?.autoMode ?? false}
            onChange={(event) => void patchPreferences({ autoMode: event.target.checked })}
          />
          Auto 模式（自主执行，不逐步确认）
        </label>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">通知</h3>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={masterOn}
            onChange={(event) => setNotifications(channelsForMasterSwitch(event.target.checked, channels))}
          />
          接收站内通知（任务完成、邀请、额度提醒）
        </label>
        {masterOn && (
          <div className="ml-5 space-y-1">
            {([["inApp", "站内"], ["email", "邮件"], ["product", "产品动态"]] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={channels[key]}
                  onChange={(event) => setNotifications({ ...channels, [key]: event.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">数据用于改进产品</h3>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={consent?.improveExperience ?? false}
            onChange={(event) => void patchConsent({ improveExperience: event.target.checked })}
          />
          允许使用我的对话与反馈改进模型质量
        </label>
        <p className="text-[11px] text-muted-foreground">
          关闭后立即停止采集，并清空尚未上报的缓冲；邮箱、手机号等标识在采集前会被脱敏。
          {consent ? ` 当前范围：对话 ${consent.scopes.conversation ? "开" : "关"} / 反馈 ${consent.scopes.feedback ? "开" : "关"}` : ""}
        </p>
      </div>

      <div className="space-y-2" data-testid="org-email-change">
        <h3 className="text-xs font-semibold">邮箱</h3>
        {emailState.state === "pending" ? (
          <div className="space-y-1 rounded border p-2 text-xs">
            <p>
              已向 {emailState.email_masked} 发出确认邮件，{emailState.expires_at ? new Date(emailState.expires_at).toLocaleTimeString("zh-CN") : ""} 前有效。
            </p>
            <div className="flex gap-2">
              <input
                className="h-8 flex-1 rounded border px-2"
                placeholder="邮件里的确认 token"
                value={emailToken}
                onChange={(event) => setEmailToken(event.target.value)}
              />
              <button
                type="button"
                className="rounded border px-2"
                onClick={() => {
                  void jsonFetch("/api/users/me/email/change-confirm", {
                    method: "POST",
                    body: JSON.stringify({ token: emailToken.trim() }),
                  }).then((result) => {
                    if (!result.ok) setError(result.data.error ?? "确认失败");
                    else {
                      setMessage("邮箱已更新");
                      setEmailState({ state: "done" });
                    }
                  });
                }}
              >
                确认
              </button>
            </div>
            {emailState.token && (
              <p className="text-[11px] text-muted-foreground">
                未配置邮件通道，本次 token：<code>{emailState.token}</code>
              </p>
            )}
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void jsonFetch<{ newEmail: string; expiresAt: string; verification: { delivered: boolean; token?: string } }>(
                "/api/users/me/email/change-request",
                { method: "POST", body: JSON.stringify({ email: emailTarget }) },
              ).then((result) => {
                if (!result.ok) {
                  setError(result.data.error === "email_transport_not_configured" ? "当前未配置邮件通道，请联系管理员" : result.data.error ?? "发送失败");
                  return;
                }
                setEmailState({
                  state: "pending",
                  email_masked: result.data.newEmail,
                  expires_at: result.data.expiresAt,
                  token: result.data.verification.token,
                });
                if (result.data.verification.token) setEmailToken(result.data.verification.token);
              });
            }}
          >
            <input
              className="h-8 flex-1 rounded border px-2 text-xs"
              placeholder="新邮箱地址"
              value={emailTarget}
              onChange={(event) => setEmailTarget(event.target.value)}
            />
            <button type="submit" className="h-8 rounded border px-3 text-xs">发送确认邮件</button>
          </form>
        )}
      </div>
    </section>
  );
}

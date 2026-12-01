/**
 * provider 适配层：OAuth 授权 URL、Picker 配置、以及导入时的「取字节」。
 *
 * 设计要点：**未配置就如实不可用**（503 `provider_not_configured`），绝不
 * 返回一个假的授权链接——上游 `enableCloudStorage=true` 时按钮可点，点下去
 * 拿不到 `auth_url` 是明确的错误，而不是沉默失败。
 */
import { createHmac, timingSafeEqual } from "crypto";

import { publicApiBase, uploadSecret } from "@/lib/object-store";

import type { CloudProviderId } from "./types";

type OAuthConfig = {
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  extraAuthParams?: Record<string, string>;
};

function env(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

export function oauthConfig(provider: CloudProviderId): OAuthConfig | null {
  if (provider === "google_drive") {
    const clientId = env("BIOMNI_CLOUD_GOOGLE_CLIENT_ID", "GOOGLE_DRIVE_CLIENT_ID");
    const clientSecret = env("BIOMNI_CLOUD_GOOGLE_CLIENT_SECRET", "GOOGLE_DRIVE_CLIENT_SECRET");
    if (!clientId || !clientSecret) return null;
    return {
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      clientId,
      clientSecret,
      scope: "https://www.googleapis.com/auth/drive.readonly",
      extraAuthParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    };
  }
  if (provider === "dropbox") {
    const clientId = env("BIOMNI_CLOUD_DROPBOX_APP_KEY", "DROPBOX_APP_KEY");
    const clientSecret = env("BIOMNI_CLOUD_DROPBOX_APP_SECRET", "DROPBOX_APP_SECRET");
    if (!clientId || !clientSecret) return null;
    return {
      authorizeUrl: "https://www.dropbox.com/oauth2/authorize",
      tokenUrl: "https://api.dropboxapi.com/oauth2/token",
      clientId,
      clientSecret,
      scope: "files.content.read files.metadata.read sharing.read",
      extraAuthParams: { token_access_type: "offline" },
    };
  }
  if (provider === "box") {
    const clientId = env("BIOMNI_CLOUD_BOX_CLIENT_ID", "BOX_CLIENT_ID");
    const clientSecret = env("BIOMNI_CLOUD_BOX_CLIENT_SECRET", "BOX_CLIENT_SECRET");
    if (!clientId || !clientSecret) return null;
    return {
      authorizeUrl: "https://account.box.com/api/oauth2/authorize",
      tokenUrl: "https://api.box.com/oauth2/token",
      clientId,
      clientSecret,
      scope: "root_readonly",
    };
  }
  return null;
}

/** OAuth `state`：绑用户 + provider + 过期时间，回调侧可无状态校验。 */
export function signOAuthState(input: { userId: string; provider: CloudProviderId; expiresAt: number }): string {
  const payload = `${input.userId}|${input.provider}|${input.expiresAt}`;
  const signature = createHmac("sha256", uploadSecret()).update(`cloud-oauth|${payload}`).digest("base64url");
  return Buffer.from(`${payload}|${signature}`).toString("base64url");
}

export function verifyOAuthState(token: string): { userId: string; provider: CloudProviderId } | null {
  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const parts = raw.split("|");
    if (parts.length !== 4) return null;
    const [userId, provider, expRaw, signature] = parts;
    const expiresAt = Number(expRaw);
    if (!userId || !provider || !Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
    const expected = createHmac("sha256", uploadSecret())
      .update(`cloud-oauth|${userId}|${provider}|${expiresAt}`)
      .digest("base64url");
    const given = Buffer.from(signature);
    const want = Buffer.from(expected);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
    return { userId, provider: provider as CloudProviderId };
  } catch {
    return null;
  }
}

export function callbackUrl(req: Request, provider: CloudProviderId): string {
  return `${publicApiBase(req)}/api/cloud-storage/${provider}/callback`;
}

export function buildAuthUrl(input: {
  req: Request;
  userId: string;
  provider: CloudProviderId;
  ttlMs?: number;
}): { auth_url: string } | null {
  const config = oauthConfig(input.provider);
  if (!config) return null;
  const expiresAt = Date.now() + (input.ttlMs ?? 10 * 60 * 1000);
  const state = signOAuthState({ userId: input.userId, provider: input.provider, expiresAt });
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", callbackUrl(input.req, input.provider));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("state", state);
  for (const [key, value] of Object.entries(config.extraAuthParams ?? {})) url.searchParams.set(key, value);
  return { auth_url: url.toString() };
}

/**
 * Picker 配置（上游 `n`）。字段名照抄：`access_token` 是必须项，其余按
 * provider 给。没有连接就没有 token —— 返回 null，路由答 409。
 */
export function pickerConfigFor(provider: CloudProviderId, accessToken: string) {
  if (provider === "google_drive") {
    return {
      access_token: accessToken,
      google_developer_key: env("BIOMNI_CLOUD_GOOGLE_DEVELOPER_KEY", "GOOGLE_DEVELOPER_KEY"),
      google_app_id: env("BIOMNI_CLOUD_GOOGLE_APP_ID", "GOOGLE_APP_ID"),
    };
  }
  if (provider === "dropbox") {
    return { access_token: accessToken, dropbox_app_key: env("BIOMNI_CLOUD_DROPBOX_APP_KEY", "DROPBOX_APP_KEY") };
  }
  if (provider === "box") {
    return { access_token: accessToken };
  }
  return { access_token: accessToken };
}

/**
 * 导入时「把这个 provider 上的这个 file 取回来」。返回 fetch 的 Response，
 * 调用方负责流式落盘。`ref` 是 Picker 给的 `file_id`（Dropbox 的 id 也可）。
 */
export function providerDownloadRequest(
  provider: CloudProviderId,
  ref: string,
  accessToken: string,
): { url: string; init: RequestInit } | null {
  if (!ref || ref.length > 512) return null;
  if (provider === "google_drive") {
    return {
      url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref)}?alt=media&supportsAllDrives=true`,
      init: { method: "GET", headers: { authorization: `Bearer ${accessToken}` } },
    };
  }
  if (provider === "dropbox") {
    return {
      url: "https://content.dropboxapi.com/2/files/download",
      init: {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          // Dropbox 的「参数」是 header，不是 body；body 必须是空的。
          "dropbox-api-arg": JSON.stringify({ path: ref }),
        },
      },
    };
  }
  if (provider === "box") {
    return {
      url: `https://api.box.com/2.0/files/${encodeURIComponent(ref)}/content`,
      init: { method: "GET", headers: { authorization: `Bearer ${accessToken}` } },
    };
  }
  return null;
}

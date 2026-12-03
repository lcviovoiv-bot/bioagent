import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { purgeTelemetryBuffers, readConsent, writeConsent, type TelemetryKind } from "../../_lib/consent";

export const dynamic = "force-dynamic";

/**
 * `GET|PATCH /api/account/privacy/consent` —— 体验改进数据采集的同意开关。
 *
 * 为什么不挂在 `/api/users/me/preferences`：PR #669 已实现该端点，字段是展示类偏好
 * （locale/theme/notifications…）。`improveExperience` 不是展示偏好，它是**合规同意**：
 * 翻转会写同意留痕、关闭时清空待上报缓冲，语义和生命周期都不一样，混在一个 PATCH 里
 * 会让"改个主题"也进同意审计。所以单独一条路径，写在 `api/account/**` 下。
 *
 * 返回体同时给出细粒度 scope：总开关关掉时 scope 一律显示为关（服务端已强制）。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  const consent = await readConsent(userId);
  return settingsJson({ consent });
}

export async function PATCH(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 2048);
    const allowed = new Set(["improveExperience", "scopes"]);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) return settingsJson({ error: "unexpected_fields", keys: unknown }, 400);
    if (typeof body.improveExperience !== "boolean") {
      return settingsJson({ error: "invalid_consent", key: "improveExperience" }, 400);
    }

    let scopes: Partial<Record<TelemetryKind, boolean>> | undefined;
    if (body.scopes !== undefined) {
      if (!body.scopes || typeof body.scopes !== "object" || Array.isArray(body.scopes)) {
        return settingsJson({ error: "invalid_consent", key: "scopes" }, 400);
      }
      const raw = body.scopes as Record<string, unknown>;
      scopes = {};
      for (const key of Object.keys(raw)) {
        if (key !== "conversation" && key !== "feedback") {
          return settingsJson({ error: "invalid_consent", key: `scopes.${key}` }, 400);
        }
        if (typeof raw[key] !== "boolean") return settingsJson({ error: "invalid_consent", key: `scopes.${key}` }, 400);
        scopes[key as TelemetryKind] = raw[key] as boolean;
      }
    }

    const previous = await readConsent(userId);
    const record = await writeConsent(
      userId,
      { improveExperience: body.improveExperience, scopes },
      "api:account/privacy/consent",
    );
    // 关闭同意的那一刻必须把已暂存但未上报的数据清掉：只停采集不清缓冲，
    // 等于"答应不采了但手里还攥着之前采的"。
    const purged = previous.improveExperience && !record.improveExperience ? await purgeTelemetryBuffers(userId) : 0;
    return settingsJson({ consent: record, purged });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "consent_unavailable" }, 503);
  }
}

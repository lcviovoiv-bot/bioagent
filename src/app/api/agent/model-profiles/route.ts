import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { buildFeatures } from "@/lib/flags";
import {
  MODEL_PROFILE_IDS,
  MODEL_PROFILE_LABELS,
  defaultModelProfile,
  type ModelProfileOption,
} from "@/lib/models";

export const dynamic = "force-dynamic";

/**
 * `GET /api/agent/model-profiles`（对齐上游 `GET /v2/agent/model-profiles`）。
 *
 * 上游 schema（`chunks__3707` @22081）：
 *
 *   `{ profiles?: [{profile_id,label,multimodal}],
 *      default_profile?: string,
 *      custom_models?: [{model_id,label,locked}],
 *      custom_models_gated?: boolean,
 *      disabled_models: Record<string,string> }`
 *
 * 三条实现约定：
 * 1. `disabled_models` 恒存在（默认 `{}`），上游把它当 `regionDenials` 用；
 * 2. `custom_models` 受编译期 `enableCustomModelProfiles` 控制——关掉时返回空数组
 *    而不是省略字段，前端据此隐藏 "Custom" 而不是报错；
 * 3. 响应带 `cache-control: no-store`（上游 `cache:"no-store"`），档位列表不能
 *    被 CDN 缓存，否则运维改完要等缓存过期。
 *
 * `?existing_session=true` 是上游"历史会话打开时取档位"的标记，这里接受但不改变
 * 结果：档位集合与是否历史会话无关。
 */
export type ModelProfilesResponse = {
  profiles: ModelProfileOption[];
  default_profile: string;
  custom_models: Array<{ model_id: string; label: string; locked: boolean }>;
  custom_models_gated: boolean;
  disabled_models: Record<string, string>;
};

const NO_STORE = { "cache-control": "no-store" };

function disabledModels(env: NodeJS.ProcessEnv): Record<string, string> {
  const raw = env.BIOMNI_DISABLED_MODELS?.trim();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [modelId, reason] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof reason === "string" && reason.trim()) out[modelId] = reason.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const features = buildFeatures();
  const profiles: ModelProfileOption[] = MODEL_PROFILE_IDS.map((id) => ({
    profile_id: id,
    label: MODEL_PROFILE_LABELS[id],
    multimodal: id === "standard" ? null : true,
  }));

  const body: ModelProfilesResponse = {
    profiles,
    default_profile: defaultModelProfile(),
    // 自定义模型目录由管理端 override 提供；本部署没有接，且
    // `enableCustomModelProfiles` 关掉时同样返回空数组（隐藏 "Custom" 而非报错）。
    custom_models: [],
    // 编译期 `enableCustomModelProfiles` 关掉时，自定义模型整块不可用——
    // 对前端而言这就是 "gated"，而不是"没有自定义模型"。
    custom_models_gated: features.enableCustomModelProfiles !== true,
    disabled_models: disabledModels(process.env),
  };
  return NextResponse.json(body, { headers: NO_STORE });
}

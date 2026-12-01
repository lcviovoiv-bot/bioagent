import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { dictationLanguagesRequest, dictationLanguagesResponse } from "../_lib/contract";
import { readDictationLanguages, writeDictationLanguages } from "../_lib/languages";

export const dynamic = "force-dynamic";

/**
 * GET /api/dictation/languages
 *
 * 上游：`GET /v2/dictation/languages → {available, single_only, max_languages, languages, chosen}`。
 * 只读用户级偏好；`chosen=false` 表示用户还没选过（前端据此决定是否提示选择）。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    const body = await readDictationLanguages(userId);
    // 出参也过一遍 schema：任何字段漂移在服务端就炸，而不是让前端 zod 静默丢弃。
    return settingsJson(dictationLanguagesResponse.parse(body));
  } catch (error) {
    return settingsJson({ error: error instanceof SettingsHttpError ? error.code : "dictation_languages_unavailable" }, 503);
  }
}

/** PUT /api/dictation/languages — 覆盖用户选择（body 严格 `{languages:string[]}`）。 */
export async function PUT(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 2048);
    const parsed = dictationLanguagesRequest.safeParse(body);
    if (!parsed.success) return settingsJson({ error: "invalid_languages" }, 400);
    const saved = await writeDictationLanguages(userId, parsed.data.languages);
    return settingsJson(dictationLanguagesResponse.parse(saved));
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "dictation_languages_unavailable" }, 503);
  }
}

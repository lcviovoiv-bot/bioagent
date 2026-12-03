import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { dictationSessionRequest, dictationSessionResponse } from "../_lib/contract";
import { DictationError, dictationTtlSeconds, mintDictationSession } from "../_lib/session";
import { primaryDictationLanguage } from "../_lib/languages";
import { allowDictationMint } from "../_lib/limits";

export const dynamic = "force-dynamic";

/**
 * POST /api/dictation/sessions
 *
 * 请求体严格 `{ sample_rate, dictation_id }`（多一个字段即 400），
 * 响应体严格 `{ provider:"aws_transcribe", url:"wss://…", expires_at }`。
 * **本端点不接收任何音频字节**——音频由浏览器直连 `url` 上行
 * （INV-07 §1.1h：上游全站无 upload/chunks/parts 类端点）。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 1024);
    const parsed = dictationSessionRequest.safeParse(body);
    if (!parsed.success) {
      return settingsJson(
        { error: "invalid_dictation_session", details: parsed.error.issues.map((issue) => issue.path.join(".")) },
        400,
      );
    }
    if (!allowDictationMint(userId)) return settingsJson({ error: "dictation_rate_limited" }, 429);

    const languages = await primaryDictationLanguage(userId);
    const session = mintDictationSession({
      sampleRate: parsed.data.sample_rate,
      dictationId: parsed.data.dictation_id,
      languages,
    });
    // 自校验：契约漂移（例如未来误签成 https）必须在这里失败，而不是发到浏览器。
    const verified = dictationSessionResponse.parse(session);
    const response = settingsJson(verified);
    response.headers.set("X-Dictation-TTL", String(dictationTtlSeconds()));
    return response;
  } catch (error) {
    if (error instanceof DictationError) return settingsJson({ error: error.code }, error.status);
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "dictation_session_unavailable" }, 503);
  }
}

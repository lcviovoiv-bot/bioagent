import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { CURRENT_TERMS_VERSION } from "@/lib/legal/terms";
import {
  loadTosAcceptance,
  recordTosAcceptance,
  type TosAcceptanceSnapshot,
} from "@/lib/users/tos";

/**
 * 服务条款接受记录（对齐上游 `GET/POST /v2/users/me/tos`）。
 *
 * 没有 userId 入参：路径就是「我」，读写都只落在会话用户自己的行上。
 * 版本只在 `src/lib/legal/terms.ts` 定义，这里不写字面量。
 *
 * `needsAcceptance` 是**事实**，不是拦截：其它接口不因它 403。要不要在
 * 产品上强制拦截未接受用户，是单独的产品决策（见 W13 报告）。
 */

function payload(snapshot: TosAcceptanceSnapshot) {
  return {
    currentVersion: snapshot.currentVersion,
    acceptedVersion: snapshot.acceptedVersion,
    acceptedAt: snapshot.acceptedAt ? snapshot.acceptedAt.toISOString() : null,
    needsAcceptance: snapshot.needsAcceptance,
  };
}

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  try {
    return NextResponse.json(payload(await loadTosAcceptance(userId)));
  } catch {
    return NextResponse.json({ error: "tos_unavailable" }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();

  // 空 body = 按当前版本接受（客户端不需要自己知道版本号）。
  const body = await req.json().catch(() => undefined);
  let version = CURRENT_TERMS_VERSION;
  if (body !== undefined) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    }
    const raw = (body as Record<string, unknown>).version;
    if (raw !== undefined) {
      if (typeof raw !== "string") {
        return NextResponse.json({ error: "terms_version_invalid" }, { status: 400 });
      }
      version = raw;
    }
  }

  // 版本不认识（旧版回放、客户端缓存了上一版）一律拒绝：安静地记成当前版本
  // 会伪造同意。客户端应重新拉 GET 拿到 currentVersion 再来。
  if (version !== CURRENT_TERMS_VERSION) {
    return NextResponse.json(
      { error: "terms_version_mismatch", currentVersion: CURRENT_TERMS_VERSION },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(payload(await recordTosAcceptance(userId, version)));
  } catch {
    return NextResponse.json({ error: "tos_unavailable" }, { status: 503 });
  }
}

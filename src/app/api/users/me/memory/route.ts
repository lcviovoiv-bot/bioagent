import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import {
  USER_MEMORY_MAX_CHARS,
  loadUserMemory,
  saveUserMemory,
  type UserMemorySnapshot,
} from "@/lib/users/memory";

/**
 * 用户级记忆（对齐上游 `GET/PUT /v2/users/me/memory`）。
 *
 * 没有 userId 入参：路径就是「我」，读写都只落在会话用户自己那一行，天然
 * 隔离。上游请求/响应字段叫 `content`，本平台界面与文档叫 `memory`；两边
 * 都回、两边都收，值相同，避免客户端为字段名分叉。
 */

function payload(snapshot: UserMemorySnapshot) {
  const updatedAt = snapshot.updatedAt ? snapshot.updatedAt.toISOString() : null;
  // `updated_at` 是上游实测的字段名（docs/biomni-rebuild/.../深挖报告_..._Memory实测_20261104.md）；
  // 同时给 camelCase，避免本平台客户端为字段名分叉。
  return { memory: snapshot.memory, content: snapshot.memory, updatedAt, updated_at: updatedAt };
}

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  try {
    return NextResponse.json(payload(await loadUserMemory(userId)));
  } catch {
    return NextResponse.json({ error: "memory_unavailable" }, { status: 503 });
  }
}

export async function PUT(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "memory_required" }, { status: 400 });
  }
  const record = body as Record<string, unknown>;
  // `memory` 是本平台字段，`content` 是上游字段；同时给了就要求一致。
  const primary = record.memory;
  const alias = record.content;
  if (primary !== undefined && alias !== undefined && primary !== alias) {
    return NextResponse.json({ error: "memory_conflict" }, { status: 400 });
  }
  const memory = primary !== undefined ? primary : alias;
  if (typeof memory !== "string") {
    return NextResponse.json({ error: "memory_must_be_string" }, { status: 400 });
  }
  // 不静默截断：超长是客户端的错误，必须让它看见。
  if (memory.length > USER_MEMORY_MAX_CHARS) {
    return NextResponse.json(
      { error: "memory_too_large", limit: USER_MEMORY_MAX_CHARS, length: memory.length },
      { status: 413 },
    );
  }

  try {
    return NextResponse.json(payload(await saveUserMemory(userId, memory)));
  } catch {
    return NextResponse.json({ error: "memory_unavailable" }, { status: 503 });
  }
}

/**
 * 运营治理面的门禁与会话再校验。
 *
 * 沿用仓里既有的 T35 语义，不新造一套鉴权：
 *   - 只读：`requireSuperAdmin`（browser super cookie / ops CLI / super ops session 任一）
 *   - 写入：`requireSuperAdminCredential` 解析出**本次请求实际使用的那个会话**，
 *     再在写事务里 `reauthorizeSuperAdmin` 复核。吊销/过期/降权都必须在事务内失败，
 *     不能在事务外“先查一次就放行”。
 *
 * 只读审计写 `OpsAudit`；审计表不可用时**不阻断读**（治理面读不应该因为审计盘
 * 写失败而整体不可用），但写入必须与审计同事务，审计失败即整体回滚。
 */

import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireSuperAdmin, requireSuperAdminCredential, reauthorizeSuperAdmin, type SuperAdminCredential } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail } from "./http";

export type AdminActor = { id: string; username: string; role: string };

/** 只读门禁。返回 NextResponse 表示已经拒绝，调用方直接 return。 */
export async function adminRead(req: Request, action: string): Promise<{ admin: AdminActor } | NextResponse> {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  // 读审计是尽力而为：只读端点不应因审计写入失败而 5xx。
  try {
    await prisma.opsAudit.create({ data: { adminUserId: gate.admin.id, action, note: "" } });
  } catch {
    /* audit unavailable — read path stays available */
  }
  return { admin: gate.admin };
}

export type AdminWriteGate = {
  admin: { id: string; username: string; role: string; expiresAt?: Date };
  credential: SuperAdminCredential;
};

/** 写入门禁：解析本次请求实际使用的凭据，写入必须在事务里再复核一次。 */
export async function adminWrite(req: Request): Promise<AdminWriteGate | NextResponse> {
  const gate = await requireSuperAdminCredential(req);
  if (gate instanceof NextResponse) return gate;
  return { admin: gate.admin, credential: gate.credential };
}

export class AdminWriteDenied extends Error {
  constructor(readonly reason: "forbidden" | "conflict", readonly detail = "") {
    super(reason);
    this.name = "AdminWriteDenied";
  }
}

/**
 * 在单个事务里完成「复核会话 → 业务写入 → 审计」。
 * 任何一步失败都整体回滚；复核失败抛 `forbidden`，业务 CAS 失败抛 `conflict`。
 */
export async function inAdminWriteTx<T>(
  gate: AdminWriteGate,
  action: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  note = "",
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    if (!(await reauthorizeSuperAdmin(tx, gate.credential))) throw new AdminWriteDenied("forbidden");
    const result = await fn(tx);
    await tx.opsAudit.create({
      data: { adminUserId: gate.credential.adminId, action, note: note.slice(0, 500) },
    });
    // 事务结束前再复核一次：把「复核 → 写入」之间的吊销窗口收窄到一条语句。
    if (!(await reauthorizeSuperAdmin(tx, gate.credential))) throw new AdminWriteDenied("forbidden");
    return result;
  });
}

/** 把写入门禁的异常翻译成统一的 JSON 错误。 */
export function adminWriteError(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "AdminWriteDenied") {
    const reason = (error as AdminWriteDenied).reason;
    return reason === "forbidden" ? fail("forbidden", 403) : fail("conflict", 409);
  }
  if (error && typeof error === "object" && "code" in error) {
    const code = String((error as { code?: unknown }).code ?? "");
    if (code === "P2002") return fail("already_exists", 409);
    if (code === "P2025") return fail("not_found", 404);
    if (code === "P2034") return fail("concurrent_write_retry", 409);
  }
  return fail("admin_write_failed", 503);
}

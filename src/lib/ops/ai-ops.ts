import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { hashSessionToken } from "@/lib/auth";
import { InsufficientBalanceError, opsAdjustAvailable } from "@/lib/billing/wallet";
import { fenFromCredits } from "@/lib/money";

export const OPS_CLI_APPROVAL_TTL_SEC = 60 * 30;

export const SENSITIVE_ACTIONS = new Set(["wallet.adjust", "invoice.fulfill"]);

export type ChangePublic = {
  id: string;
  status: string;
  track: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reason: string;
  proposedById: string;
  approvalExpiresAt: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  result?: unknown;
};

export function publicChange(
  row: {
    id: string;
    status: string;
    track: string;
    action: string;
    resourceType: string;
    resourceId: string;
    reason: string;
    proposedById: string;
    approvalExpiresAt: Date | null;
    appliedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    resultJson?: string;
  },
  opts?: { includeResult?: boolean },
): ChangePublic {
  const out: ChangePublic = {
    id: row.id,
    status: row.status,
    track: row.track,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    reason: row.reason,
    proposedById: row.proposedById,
    approvalExpiresAt: row.approvalExpiresAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  if (opts?.includeResult && row.resultJson) {
    try {
      out.result = JSON.parse(row.resultJson);
    } catch {
      out.result = {};
    }
  }
  return out;
}

function newApprovalToken(): string {
  return randomBytes(32).toString("hex");
}

export function inferTrack(action: string, explicitSensitive?: boolean): "propose" | "sensitive" {
  if (explicitSensitive || SENSITIVE_ACTIONS.has(action)) return "sensitive";
  return "propose";
}

export async function proposeChange(input: {
  proposedById: string;
  action: string;
  payload: Record<string, unknown>;
  reason?: string;
  sensitive?: boolean;
}) {
  const action = input.action.trim();
  if (!action) throw new Error("action_required");

  const track = inferTrack(action, input.sensitive);
  const reason = (input.reason || "").trim();
  if (track === "sensitive" && !reason) {
    throw new Error("sensitive_reason_required");
  }

  const resourceType =
    typeof input.payload.resourceType === "string"
      ? input.payload.resourceType
      : action.includes(".")
        ? action.split(".")[0]
        : "";
  const resourceId =
    typeof input.payload.userId === "string"
      ? input.payload.userId
      : typeof input.payload.invoiceRequestId === "string"
        ? input.payload.invoiceRequestId
        : typeof input.payload.resourceId === "string"
          ? input.payload.resourceId
          : "";

  const row = await prisma.opsChangeRequest.create({
    data: {
      status: "pending",
      track,
      action,
      resourceType,
      resourceId,
      payloadJson: JSON.stringify(input.payload ?? {}),
      reason,
      proposedById: input.proposedById,
    },
  });

  await prisma.opsAudit.create({
    data: {
      adminUserId: input.proposedById,
      action: "ai_ops_propose",
      targetUserId: resourceId.startsWith("user") || resourceType === "wallet" ? resourceId : "",
      note: `${action} · ${row.id}${reason ? ` · ${reason}` : ""}`,
    },
  });

  return row;
}

export async function decideChange(input: {
  changeRequestId: string;
  reviewerId: string;
  decision: "approve" | "reject";
  note?: string;
}) {
  const row = await prisma.opsChangeRequest.findUnique({ where: { id: input.changeRequestId } });
  if (!row) throw new Error("not_found");
  if (row.status !== "pending") throw new Error("not_pending");

  if (input.decision === "reject") {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.opsApproval.create({
        data: {
          changeRequestId: row.id,
          reviewerId: input.reviewerId,
          decision: "reject",
          note: (input.note || "").trim(),
        },
      });
      return tx.opsChangeRequest.update({
        where: { id: row.id },
        data: { status: "rejected" },
      });
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId: input.reviewerId,
        action: "ai_ops_reject",
        note: `${row.action} · ${row.id}`,
      },
    });
    return { change: updated, approvalToken: null as string | null };
  }

  const approvalToken = newApprovalToken();
  const approvalExpiresAt = new Date(Date.now() + OPS_CLI_APPROVAL_TTL_SEC * 1000);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.opsApproval.create({
      data: {
        changeRequestId: row.id,
        reviewerId: input.reviewerId,
        decision: "approve",
        note: (input.note || "").trim(),
      },
    });
    return tx.opsChangeRequest.update({
      where: { id: row.id },
      data: {
        status: "approved",
        approvalTokenHash: hashSessionToken(approvalToken),
        approvalExpiresAt,
      },
    });
  });
  await prisma.opsAudit.create({
    data: {
      adminUserId: input.reviewerId,
      action: "ai_ops_approve",
      note: `${row.action} · ${row.id}`,
    },
  });
  return { change: updated, approvalToken };
}

async function executeAction(
  action: string,
  payload: Record<string, unknown>,
  adminUserId: string,
): Promise<Record<string, unknown>> {
  if (action === "noop.ping") {
    return { ok: true, ping: true };
  }

  if (action === "wallet.adjust") {
    const userId = typeof payload.userId === "string" ? payload.userId : "";
    if (!userId) throw new Error("userId_required");
    let amountFen: number | null = null;
    if (typeof payload.amountFen === "number" && Number.isFinite(payload.amountFen)) {
      amountFen = Math.trunc(payload.amountFen);
    } else if (typeof payload.credits === "number" && Number.isFinite(payload.credits)) {
      amountFen = fenFromCredits(payload.credits);
    }
    if (amountFen === null || amountFen === 0) throw new Error("amount_required");
    const note = typeof payload.note === "string" ? payload.note.trim() : "";
    if (!note) throw new Error("note_required");

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new Error("user_not_found");

    const { wallet, ledger } = await opsAdjustAvailable({
      userId,
      amountFen,
      note: `AI-ops 审批执行：${note}`,
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId,
        action: "ai_ops_apply:wallet.adjust",
        targetUserId: userId,
        note: `${amountFen} fen · ${note}`,
      },
    });
    return { wallet, ledgerId: ledger.id };
  }

  if (action === "invoice.fulfill") {
    const invoiceRequestId =
      typeof payload.invoiceRequestId === "string" ? payload.invoiceRequestId : "";
    const decision = payload.decision === "reject" ? "reject" : payload.decision === "issue" ? "issue" : "";
    if (!invoiceRequestId || !decision) throw new Error("invoice_payload_invalid");

    const inv = await prisma.invoiceRequest.findUnique({ where: { id: invoiceRequestId } });
    if (!inv) throw new Error("invoice_not_found");
    if (inv.status !== "pending") throw new Error("invoice_not_pending");

    const adminNote = typeof payload.adminNote === "string" ? payload.adminNote.trim() : "";
    const invoiceNumber = typeof payload.invoiceNumber === "string" ? payload.invoiceNumber.trim() : "";
    const invoiceUrl = typeof payload.invoiceUrl === "string" ? payload.invoiceUrl.trim() : "";

    const updated = await prisma.invoiceRequest.update({
      where: { id: invoiceRequestId },
      data:
        decision === "issue"
          ? {
              status: "issued",
              invoiceNumber,
              invoiceUrl,
              adminNote,
              issuedAt: new Date(),
            }
          : {
              status: "rejected",
              adminNote: adminNote || "rejected via ai-ops",
            },
    });
    await prisma.opsAudit.create({
      data: {
        adminUserId,
        action: `ai_ops_apply:invoice.${decision}`,
        targetUserId: inv.userId,
        note: invoiceRequestId,
      },
    });
    return { invoiceRequest: { id: updated.id, status: updated.status } };
  }

  throw new Error("unsupported_action");
}

export async function applyChange(input: {
  changeRequestId: string;
  approvalToken: string;
  actorId: string;
}) {
  const row = await prisma.opsChangeRequest.findUnique({ where: { id: input.changeRequestId } });
  if (!row) throw new Error("not_found");
  if (row.status === "applied") throw new Error("already_applied");
  if (row.status !== "approved") throw new Error("not_approved");
  if (!row.approvalTokenHash || !row.approvalExpiresAt) throw new Error("missing_approval_token");
  if (row.approvalExpiresAt.getTime() <= Date.now()) {
    await prisma.opsChangeRequest.update({
      where: { id: row.id },
      data: { status: "expired" },
    });
    throw new Error("approval_expired");
  }
  if (hashSessionToken(input.approvalToken) !== row.approvalTokenHash) {
    throw new Error("invalid_approval_token");
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payloadJson || "{}") as Record<string, unknown>;
  } catch {
    payload = {};
  }

  let result: Record<string, unknown>;
  try {
    result = await executeAction(row.action, payload, input.actorId);
  } catch (e) {
    if (e instanceof InsufficientBalanceError) {
      throw e;
    }
    throw e;
  }

  const updated = await prisma.opsChangeRequest.update({
    where: { id: row.id },
    data: {
      status: "applied",
      appliedAt: new Date(),
      resultJson: JSON.stringify(result),
      approvalTokenHash: null,
      approvalExpiresAt: null,
    },
  });

  return { change: updated, result };
}

export function errorStatus(code: string): number {
  switch (code) {
    case "not_found":
    case "user_not_found":
    case "invoice_not_found":
      return 404;
    case "not_pending":
    case "not_approved":
    case "already_applied":
    case "approval_expired":
    case "invoice_not_pending":
      return 409;
    case "invalid_approval_token":
      return 403;
    case "sensitive_reason_required":
    case "action_required":
    case "userId_required":
    case "amount_required":
    case "note_required":
    case "invoice_payload_invalid":
    case "unsupported_action":
      return 400;
    default:
      return 400;
  }
}

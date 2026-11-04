import { prisma } from "@/lib/db";

/**
 * Best-effort attribution for ops reads that expose customer PII or money
 * state. The row records who read what and when (OpsAudit.createdAt); the note
 * carries identifiers, filters and row counts — never the payload itself.
 *
 * An audit failure must not fail the read: an operator chasing a payment still
 * needs the data when the audit table is unavailable. It is logged loudly so
 * the missing trail is visible instead of silent.
 */
export async function recordOpsRead(input: {
  adminUserId: string;
  action: string;
  targetUserId?: string;
  targetJobId?: string;
  note: string;
  context: Record<string, unknown>;
}): Promise<void> {
  try {
    await prisma.opsAudit.create({
      data: {
        adminUserId: input.adminUserId,
        action: input.action,
        targetUserId: input.targetUserId ?? "",
        targetJobId: input.targetJobId ?? "",
        note: input.note,
      },
    });
  } catch (error) {
    console.error("[ops] audit write failed", {
      ...input.context,
      action: input.action,
      adminId: input.adminUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

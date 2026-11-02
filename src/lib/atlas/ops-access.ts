import { prisma } from "@/lib/db";

export type AtlasCredential = { kind: "cli" | "browser"; tokenHash: string; adminId: string };

/** Revalidate the exact credential selected before file I/O and audit atomically. */
export async function auditAtlasRead(credential: AtlasCredential, status: string) {
  return prisma.$transaction(async tx => {
    const row = credential.kind === "cli"
      ? await tx.opsSession.findUnique({ where: { tokenHash: credential.tokenHash }, include: { admin: true } })
      : await tx.adminSession.findUnique({ where: { tokenHash: credential.tokenHash }, include: { admin: true } });
    if (!row || row.adminUserId !== credential.adminId || row.revokedAt || row.expiresAt.getTime() <= Date.now() || !row.admin.active || row.admin.role !== "super") return false;
    await tx.opsAudit.create({ data: { adminUserId: credential.adminId, action: "atlas.inventory.read", note: `status=${status}` } });
    return true;
  }, { isolationLevel: "Serializable" });
}

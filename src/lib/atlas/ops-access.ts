import { prisma } from "@/lib/db";
import { reauthorizeSuperAdmin, type SuperAdminCredential } from "@/lib/auth";

export type AtlasCredential = SuperAdminCredential;

/** Revalidate the exact credential selected before file I/O and audit atomically. */
export async function auditAtlasRead(credential: AtlasCredential, status: string) {
  return prisma.$transaction(async tx => {
    if (!await reauthorizeSuperAdmin(tx, credential)) return false;
    await tx.opsAudit.create({ data: { adminUserId: credential.adminId, action: "atlas.inventory.read", note: `status=${status}` } });
    return true;
  }, { isolationLevel: "Serializable" });
}

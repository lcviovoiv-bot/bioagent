import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { SettingsHttpError } from "@/lib/settings/http";

const CONTROL = /[\u0000-\u001f\u007f]/;

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_organization");
  const name = value.trim();
  if (name.length < 2 || name.length > 80 || CONTROL.test(name)) {
    throw new SettingsHttpError(400, "invalid_organization");
  }
  return name;
}

function slugBase(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/[^\x00-\x7f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return ascii || "team";
}

async function uniqueSlug(tx: Prisma.TransactionClient, name: string): Promise<string> {
  const base = slugBase(name);
  let slug = base;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await tx.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!existing) return slug;
    slug = `${base}-${randomBytes(2).toString("hex")}`;
  }
  throw new SettingsHttpError(409, "organization_slug_conflict");
}

export async function createTeam(userId: string, input: Record<string, unknown>) {
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== "name") throw new SettingsHttpError(400, "invalid_organization");
  const name = cleanName(input.name);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new SettingsHttpError(404, "user_not_found");
    const slug = await uniqueSlug(tx, name);
    const organization = await tx.organization.create({
      data: { name, slug, ownerUserId: userId, status: "active" },
      select: { id: true, name: true, slug: true },
    });
    await tx.organizationMember.create({
      data: { organizationId: organization.id, userId, role: "owner", status: "active" },
    });
    return { ...organization, role: "org-admin" as const };
  }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 15_000 });
}

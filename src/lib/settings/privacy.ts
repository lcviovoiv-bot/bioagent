import { prisma } from "@/lib/db";
import { SettingsHttpError } from "./http";

export type PrivacySettings = { improveExperience: boolean };

export async function readPrivacySettings(userId: string): Promise<PrivacySettings> {
  const preference = await prisma.userPreference.findUnique({ where: { userId } });
  return { improveExperience: preference?.improveExperience ?? true };
}

export async function savePrivacySettings(
  userId: string,
  input: Record<string, unknown>,
): Promise<PrivacySettings> {
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== "improveExperience" || typeof input.improveExperience !== "boolean") {
    throw new SettingsHttpError(400, "invalid_privacy");
  }
  const improveExperience = input.improveExperience;
  await prisma.userPreference.upsert({
    where: { userId },
    create: { userId, improveExperience },
    update: { improveExperience },
  });
  return { improveExperience };
}

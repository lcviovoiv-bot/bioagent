import { prisma } from "@/lib/db";
import { DEFAULT_RESEARCH_AREA, isResearchArea, RESEARCH_AREAS } from "./research-areas";
import { SettingsHttpError } from "./http";

export type SettingsProfile = {
  firstName: string;
  lastName: string;
  organization: string;
  jobTitle: string;
  scholarUrl: string;
  websiteUrl: string;
  orcid: string;
  researchAreas: string[];
  phone: string;
  email: string;
  avatar: string;
};

const DEFAULT_RESEARCH_AREAS = [DEFAULT_RESEARCH_AREA];
const PROFILE_KEYS = [
  "firstName",
  "lastName",
  "organization",
  "jobTitle",
  "scholarUrl",
  "websiteUrl",
  "orcid",
  "researchAreas",
  "email",
] as const;

function controlChars(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_profile");
  const text = value.trim();
  if (text.length > max || controlChars(text)) throw new SettingsHttpError(400, "invalid_profile");
  return text;
}

function httpUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !controlChars(value);
  } catch {
    return false;
  }
}

function parseAreas(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > RESEARCH_AREAS.length) {
    throw new SettingsHttpError(400, "invalid_profile");
  }
  const seen = new Set<string>();
  for (const area of value) {
    if (!isResearchArea(area) || seen.has(area)) throw new SettingsHttpError(400, "invalid_profile");
    seen.add(area);
  }
  return [...seen];
}

function parseSavedAreas(json: string | null | undefined): string[] {
  if (!json) return [...DEFAULT_RESEARCH_AREAS];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [...DEFAULT_RESEARCH_AREAS];
    const areas = parsed.filter(isResearchArea);
    return areas.length === parsed.length ? areas : [...DEFAULT_RESEARCH_AREAS];
  } catch {
    return [...DEFAULT_RESEARCH_AREAS];
  }
}

export async function readSettingsProfile(userId: string): Promise<SettingsProfile> {
  const [user, saved] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { nickname: true, orgName: true, department: true, phone: true, email: true, avatar: true },
    }),
    prisma.userProfile.findUnique({ where: { userId } }),
  ]);
  if (!user) throw new SettingsHttpError(404, "user_not_found");
  return {
    firstName: saved?.firstName || user.nickname,
    lastName: saved?.lastName || "",
    organization: user.orgName,
    jobTitle: user.department,
    scholarUrl: saved?.scholarUrl || "",
    websiteUrl: saved?.websiteUrl || "",
    orcid: saved?.orcid || "",
    researchAreas: saved ? parseSavedAreas(saved.researchAreasJson) : [...DEFAULT_RESEARCH_AREAS],
    phone: user.phone,
    email: user.email,
    avatar: user.avatar,
  };
}

export async function saveSettingsProfile(
  userId: string,
  input: Record<string, unknown>,
): Promise<SettingsProfile> {
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.some((key) => !(PROFILE_KEYS as readonly string[]).includes(key))) {
    throw new SettingsHttpError(400, "invalid_profile");
  }
  const current = await readSettingsProfile(userId);

  const firstName = input.firstName === undefined ? current.firstName : cleanText(input.firstName, 80);
  const lastName = input.lastName === undefined ? current.lastName : cleanText(input.lastName, 80);
  if (!firstName && !lastName) throw new SettingsHttpError(400, "invalid_profile");

  const organization = input.organization === undefined ? current.organization : cleanText(input.organization, 160);
  const jobTitle = input.jobTitle === undefined ? current.jobTitle : cleanText(input.jobTitle, 120);
  const scholarUrl = input.scholarUrl === undefined ? current.scholarUrl : cleanText(input.scholarUrl, 500);
  const websiteUrl = input.websiteUrl === undefined ? current.websiteUrl : cleanText(input.websiteUrl, 500);
  const orcid = input.orcid === undefined ? current.orcid : cleanText(input.orcid, 19);
  const email = input.email === undefined ? current.email : cleanText(input.email, 254).toLowerCase();
  if (!httpUrl(scholarUrl) || !httpUrl(websiteUrl)) throw new SettingsHttpError(400, "invalid_profile");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SettingsHttpError(400, "invalid_profile");
  if (orcid && !/^\d{4}-\d{4}-\d{4}-[\dX]{4}$/.test(orcid)) throw new SettingsHttpError(400, "invalid_profile");
  const researchAreas = input.researchAreas === undefined ? current.researchAreas : parseAreas(input.researchAreas);

  const nickname = [firstName, lastName].filter(Boolean).join(" ").slice(0, 80);
  await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id: userId },
      data: { nickname, orgName: organization, department: jobTitle, email },
    });
    if (updated.count !== 1) throw new SettingsHttpError(404, "user_not_found");
    await tx.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        firstName,
        lastName,
        scholarUrl,
        websiteUrl,
        orcid,
        researchAreasJson: JSON.stringify(researchAreas),
      },
      update: {
        firstName,
        lastName,
        scholarUrl,
        websiteUrl,
        orcid,
        researchAreasJson: JSON.stringify(researchAreas),
      },
    });
  });
  return readSettingsProfile(userId);
}

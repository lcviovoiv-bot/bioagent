import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { MAX_PROFILES_PER_USER, profileCapabilityCheck, validateModelProfile } from "@/lib/agent/biomni/model-profile";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function view(profile: {
  id: string;
  name: string;
  source: string;
  model: string;
  baseUrl: string;
  temperature: number | null;
  maxTokens: number;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: profile.id,
    name: profile.name,
    source: profile.source,
    model: profile.model,
    baseUrl: profile.baseUrl,
    temperature: profile.temperature,
    maxTokens: profile.maxTokens,
    isDefault: profile.isDefault,
    capability: profileCapabilityCheck({ source: profile.source as never, maxTokens: profile.maxTokens }),
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

/** WP7-a: list the caller's model profiles (with the capability verdict). */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  const profiles = await prisma.modelProfile.findMany({
    where: { userId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }, { id: "asc" }],
    take: MAX_PROFILES_PER_USER,
  });
  return NextResponse.json({ profiles: profiles.map(view) }, { headers });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 8192);
    const parsed = validateModelProfile(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers });
    const total = await prisma.modelProfile.count({ where: { userId } });
    if (total >= MAX_PROFILES_PER_USER) {
      return NextResponse.json({ error: "too_many_profiles" }, { status: 409, headers });
    }
    const isDefault = total === 0 || body.isDefault === true;
    const created = await prisma.$transaction(async (tx) => {
      if (isDefault) await tx.modelProfile.updateMany({ where: { userId }, data: { isDefault: false } });
      return tx.modelProfile.create({
        data: {
          userId,
          name: parsed.value.name,
          source: parsed.value.source,
          model: parsed.value.model,
          baseUrl: parsed.value.baseUrl,
          temperature: parsed.value.temperature,
          maxTokens: parsed.value.maxTokens,
          isDefault,
        },
      });
    });
    return NextResponse.json(view(created), { status: 201, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "model_profiles_unavailable" }, { status: 503, headers });
  }
}

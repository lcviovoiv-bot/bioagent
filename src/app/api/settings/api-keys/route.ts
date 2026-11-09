import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  API_KEY_SCOPES,
  MAX_ACTIVE_KEYS,
  displayPrefix,
  generateApiKey,
  validateKeyName,
} from "@/lib/api-keys/key";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function view(key: {
  id: string;
  name: string;
  prefix: string;
  scopes: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: key.id,
    name: key.name,
    prefix: displayPrefix(key.prefix),
    scopes: key.scopes,
    lastUsedAt: key.lastUsedAt ? key.lastUsedAt.toISOString() : null,
    revokedAt: key.revokedAt ? key.revokedAt.toISOString() : null,
    createdAt: key.createdAt.toISOString(),
  };
}

/** WP7-b: manage the caller's public API keys. The plaintext is never listed. */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  const keys = await prisma.apiKey.findMany({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 });
  return NextResponse.json({ keys: keys.map(view) }, { headers });
}

/** Create one key; the response carries the plaintext exactly once. */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const name = validateKeyName(body.name);
    if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400, headers });
    const active = await prisma.apiKey.count({ where: { userId, revokedAt: null } });
    if (active >= MAX_ACTIVE_KEYS) {
      return NextResponse.json({ error: "too_many_keys" }, { status: 409, headers });
    }
    const generated = generateApiKey();
    const created = await prisma.apiKey.create({
      data: {
        userId,
        name: name.name,
        prefix: generated.prefix,
        keyHash: generated.keyHash,
        scopes: API_KEY_SCOPES.join(" "),
      },
    });
    return NextResponse.json({ key: view(created), plaintext: generated.plaintext }, { status: 201, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "api_keys_unavailable" }, { status: 503, headers });
  }
}

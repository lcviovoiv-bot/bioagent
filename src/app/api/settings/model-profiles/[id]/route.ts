import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Promote one profile to default (clearing the previous default). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    if (body.isDefault !== true) return NextResponse.json({ error: "invalid_body" }, { status: 400, headers });
    const existing = await prisma.modelProfile.findFirst({ where: { id, userId }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    await prisma.$transaction(async (tx) => {
      await tx.modelProfile.updateMany({ where: { userId }, data: { isDefault: false } });
      await tx.modelProfile.update({ where: { id }, data: { isDefault: true } });
    });
    return NextResponse.json({ id, isDefault: true }, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "model_profiles_unavailable" }, { status: 503, headers });
  }
}

/** Delete one profile; if it was the default, promote the oldest remaining one. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    const existing = await prisma.modelProfile.findFirst({ where: { id, userId } });
    if (!existing) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    await prisma.$transaction(async (tx) => {
      await tx.modelProfile.delete({ where: { id } });
      if (existing.isDefault) {
        const next = await tx.modelProfile.findFirst({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
        if (next) await tx.modelProfile.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return NextResponse.json({ deleted: id }, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "model_profiles_unavailable" }, { status: 503, headers });
  }
}

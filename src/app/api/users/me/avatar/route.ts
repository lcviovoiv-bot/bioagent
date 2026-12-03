import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, settingsJson, SettingsHttpError } from "@/lib/settings/http";
import { deleteStateFile, hashedKey, readStateJson, writeStateBytes, writeStateJson } from "@/app/api/account/_lib/server-store";
import {
  AvatarError,
  decodeDataUrl,
  parseCrop,
  verifyCroppedAvatar,
  type AvatarFormat,
} from "../../_lib/avatar";

export const dynamic = "force-dynamic";

type AvatarMeta = { format: AvatarFormat; size: number; updated_at: string };
const metaFile = (userId: string) => ["avatars", `${hashedKey(userId)}.json`];
const blobFile = (userId: string, format: AvatarFormat) => ["avatars", `${hashedKey(userId)}.${format === "png" ? "png" : "jpg"}`];

/**
 * POST /api/users/me/avatar
 *
 * body: `{ data_url, crop: {x,y,size,source_width,source_height} }`
 *
 * 裁剪在浏览器 canvas 里做，但**裁剪结果必须与 crop 参数几何一致**：
 * 真实图必须是 `crop.size × crop.size` 的正方形且落在原图范围内，否则 400。
 * 于是服务端不需要图像编解码器，也不会接受"声称裁过、其实传原图"的请求。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 2 * 1024 * 1024 * 4);
    const allowed = new Set(["data_url", "crop"]);
    if (Object.keys(body).some((key) => !allowed.has(key))) return settingsJson({ error: "unexpected_fields" }, 400);

    const crop = parseCrop(body.crop);
    const image = decodeDataUrl(body.data_url);
    const size = verifyCroppedAvatar(image, crop);

    const previous = await readStateJson<AvatarMeta>(metaFile(userId));
    await writeStateBytes(blobFile(userId, image.format), image.bytes);
    await writeStateJson(metaFile(userId), {
      format: image.format,
      size: size.width,
      updated_at: new Date().toISOString(),
    } satisfies AvatarMeta);
    // 换格式时清掉旧文件，避免两份头像同时存在。
    if (previous && previous.format !== image.format) await deleteStateFile(blobFile(userId, previous.format));

    const version = createHash("sha256").update(image.bytes).digest("hex").slice(0, 12);
    const avatarUrl = `/api/users/avatar/${encodeURIComponent(userId)}?v=${version}`;
    await prisma.user.update({ where: { id: userId }, data: { avatar: avatarUrl } });
    return settingsJson({ avatar: avatarUrl, crop });
  } catch (error) {
    if (error instanceof AvatarError) return settingsJson({ error: error.code }, error.status);
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "avatar_unavailable" }, 503);
  }
}

/** DELETE /api/users/me/avatar — 清空头像并删除已存字节。 */
export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", "private, no-store");
    return userId;
  }
  try {
    assertSameOrigin(req);
    const previous = await readStateJson<AvatarMeta>(metaFile(userId));
    if (previous) {
      await deleteStateFile(blobFile(userId, previous.format));
      await deleteStateFile(metaFile(userId));
    }
    await prisma.user.update({ where: { id: userId }, data: { avatar: "" } });
    return settingsJson({ avatar: "" });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsJson({ error: error.code }, error.status);
    return settingsJson({ error: "avatar_unavailable" }, 503);
  }
}

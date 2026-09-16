import { NextResponse } from "next/server";
import { streamPutLocalObject, verifyUploadToken } from "@/lib/object-store";

export const runtime = "nodejs";

/** Authenticated streaming PUT for CLI sync (local object-store mode). */
export async function PUT(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  const token = url.searchParams.get("token") || req.headers.get("x-upload-token") || "";
  const verified = verifyUploadToken(token);
  if (!verified) return NextResponse.json({ error: "invalid or expired upload token" }, { status: 401 });
  if (key !== verified.objectKey) return NextResponse.json({ error: "key mismatch" }, { status: 400 });
  if (!req.body) return NextResponse.json({ error: "empty body" }, { status: 400 });

  const { objectStoreMode } = await import("@/lib/object-store");
  if (objectStoreMode() !== "local") {
    return NextResponse.json(
      { error: "OBJECT_STORE 已切到 COS/OSS/S3，请用预签名 URL 直传，不要写 blobs/object-store/" },
      { status: 409 },
    );
  }
  try {
    const size = await streamPutLocalObject(key, req.body);
    return NextResponse.json({ ok: true, objectKey: key, sizeBytes: size });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "upload failed" }, { status: 500 });
  }
}

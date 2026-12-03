/**
 * `GET /api/agent/[id]/swarm-workspace/file?key=&expires=&signature=&inline=` —— 签名下载
 * （`swarm-workspace/url` 签出的 URL 的唯一落点，对齐 INV-02 §1 E1-3 的取文件方式）。
 *
 * 这个端点**只**接受"签名 + 未过期"：
 *   - 不读 cookie、不读 Bearer、不做 `requireLinkedUser`。签名的存在本身就是授权，
 *     因为它只可能由 `/swarm-workspace/url` 在通过归属校验后签出；
 *   - 验签先于判过期（`verifyWorkspaceSignature` 注释里写了原因：否则过期但签名错的
 *     请求会被回答 `expired`，等于确认密钥猜对了）；
 *   - `key` 仍要过工作区路径校验 + `realpath` 复核，软链逃逸在这里再挡一次。
 *
 * 为什么要有一个独立的下载路由：上游把文件内容放在临时 URL 后面（签发后才取，
 * E1-3 的 `L()` 返回 `.url`），而不是让 `swarm-workspace` 直接吐字节。这样对象存储 /
 * CDN 可以接管，并且 URL 天然带过期时间。
 */
import { createReadStream } from "node:fs";
import { NextResponse } from "next/server";
import {
  URL_SIGNING_UNAVAILABLE,
  contentDisposition,
  resolveDownloadTarget,
  urlSigningSecret,
  verifyWorkspaceSignature,
  workspaceRoot,
} from "@/lib/agent/swarm/workspace";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** 最小 MIME 表：只覆盖分析产物常见的几类，其余按二进制下载。 */
const MIME: Record<string, string> = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  html: "text/html; charset=utf-8",
  zip: "application/zip",
};

function mimeFor(name: string): string {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return MIME[extension] ?? "application/octet-stream";
}

/** Node 的 `Readable` 直接转 Web `ReadableStream`，不经 `node:stream/web` 的互操作层。 */
function toWebStream(path: string): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(path);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk: Buffer | string) => {
        const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        controller.enqueue(new Uint8Array(bytes));
      });
      nodeStream.on("end", () => controller.close());
      nodeStream.on("error", (error: Error) => controller.error(error));
    },
    cancel() {
      nodeStream.destroy();
    },
  });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });

  const secret = urlSigningSecret();
  if (!secret) {
    console.error("swarm_url_signing_unavailable", { conversationId: id });
    return NextResponse.json({ error: URL_SIGNING_UNAVAILABLE }, { status: 503, headers });
  }

  const search = new URL(req.url).searchParams;
  const key = search.get("key") ?? "";
  const verified = verifyWorkspaceSignature({
    key,
    expires: search.get("expires"),
    signature: search.get("signature"),
    secret,
  });
  if (!verified.ok) {
    // 过期与坏签名都回 403：给 410 会让攻击者能区分"签名对了但过期"。
    return NextResponse.json({ error: verified.code }, { status: 403, headers });
  }

  const target = await resolveDownloadTarget({ root: workspaceRoot(), conversationId: id, key: verified.key });
  if (!target.ok) {
    const status = target.code === "not_found" ? 404 : 400;
    return NextResponse.json({ error: target.code }, { status, headers });
  }

  const inline = search.get("inline") === "true";
  return new NextResponse(toWebStream(target.absolute), {
    headers: {
      ...headers,
      "Content-Type": mimeFor(target.name),
      "Content-Length": String(target.size),
      "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", target.name),
      // 签名 URL 自身带过期，浏览器/中间层都不要二次缓存。
      "X-Content-Type-Options": "nosniff",
    },
  });
}

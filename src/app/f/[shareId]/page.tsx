"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type SharedFile = {
  index: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  madeAt: string | null;
  taskName: string | null;
  projectName: string | null;
  taskLink: { projectId: string; conversationId: string } | null;
  present: boolean;
  downloadUrl: string;
};

type SharedArtifact = {
  shareId: string;
  kind: string;
  audience: string;
  state: "available" | "gone" | "revoked" | "not_shared_with_viewer";
  fileCount: number;
  goneCount: number;
  files: SharedFile[];
  createdAt: string;
};

function humanSize(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/**
 * /f/[shareId] —— 逐文件分享的公开落地页（对齐上游同名路由）。
 *
 * 四种状态都给出人话解释：撤销了说撤销，字节没了说没了，没授权说没授权，
 * 不让用户对着空白页猜。
 */
export default function SharedArtifactPage() {
  const params = useParams<{ shareId: string }>();
  const shareId = params?.shareId ?? "";
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; share?: SharedArtifact; error?: string }>({ status: "loading" });

  useEffect(() => {
    if (!shareId) return;
    let alive = true;
    fetch(`/api/shared/artifacts/${encodeURIComponent(shareId)}`, { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json()) as { share?: SharedArtifact; error?: string };
        if (!res.ok || !body.share) throw new Error(body.error || "share_not_found");
        if (alive) setState({ status: "ready", share: body.share });
      })
      .catch((error: unknown) => {
        if (alive) setState({ status: "error", error: error instanceof Error ? error.message : "share_not_found" });
      });
    return () => {
      alive = false;
    };
  }, [shareId]);

  const share = state.share;
  const unavailable = share
    ? share.state === "revoked" ? "该分享已被撤销。"
      : share.state === "gone" ? "分享里的文件已不存在。"
        : share.state === "not_shared_with_viewer" ? "这份分享没有授权给当前账号。"
          : null
    : null;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-6 py-10">
      {state.status === "loading" ? <p className="text-sm text-muted-foreground">正在加载分享…</p> : null}
      {state.status === "error" ? (
        <div className="rounded-lg border p-6">
          <h1 className="text-lg font-semibold">分享链接不可用</h1>
          <p className="mt-2 text-sm text-muted-foreground">该链接不存在，或创建者已撤销。</p>
        </div>
      ) : null}
      {share && unavailable ? (
        <div className="rounded-lg border p-6">
          <h1 className="text-lg font-semibold">分享不可用</h1>
          <p className="mt-2 text-sm text-muted-foreground">{unavailable}</p>
        </div>
      ) : null}
      {share && !unavailable ? (
        <>
          <header className="mb-8 border-b pb-4">
            <p className="text-xs uppercase tracking-widest text-muted-foreground">BioAgent shared artifact</p>
            <h1 className="mt-1 text-2xl font-semibold">
              {share.fileCount === 1 ? share.files[0]?.name : `${share.fileCount} 个文件`}
            </h1>
            <p className="mt-2 text-xs text-muted-foreground">
              {share.files[0]?.projectName ? <>项目 {share.files[0].projectName} · </> : null}
              {share.goneCount > 0 ? <>{share.goneCount} 个文件已不可用 · </> : null}
              {new Date(share.createdAt).toLocaleString()}
            </p>
          </header>
          <ul className="space-y-3">
            {share.files.map((file) => (
              <li key={file.index} className="flex items-center justify-between rounded-lg border p-4">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {humanSize(file.sizeBytes)}
                    {file.taskName ? <> · 来自 {file.taskName}</> : null}
                    {file.madeAt ? <> · {new Date(file.madeAt).toLocaleDateString()}</> : null}
                  </p>
                </div>
                {file.present ? (
                  <a className="shrink-0 rounded-md border px-3 py-1.5 text-sm hover:bg-muted" href={file.downloadUrl}>
                    下载
                  </a>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">文件已不可用</span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </main>
  );
}

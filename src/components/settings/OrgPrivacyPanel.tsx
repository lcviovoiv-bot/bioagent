"use client";

/**
 * A08 — 隐私面板：自助注销 + 个人数据导出
 *
 * 与后端状态机一一对应：
 *   - 注销：`queued`（冷静期 7 天，可取消）→ `completed`（匿名化完成）；
 *     owner 身份会被 409 拦下，UI 必须解释"先转移组织"而不是显示"失败"。
 *   - 导出：申请后给一次性下载链接（24h 过期），过期后必须重新导出。
 */
import { useCallback, useEffect, useState } from "react";

type Deletion = {
  id: string;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  scheduled_for: string;
  cancelable: boolean;
};
type ExportJob = {
  id: string;
  status: "queued" | "processing" | "completed" | "failed";
  artifact?: { byte_size: number; expires_at: string } | null;
};

async function post<T>(url: string, body?: unknown, method = "POST"): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  return { ok: response.ok, status: response.status, data };
}

export function OrgPrivacyPanel() {
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [exportJob, setExportJob] = useState<ExportJob | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [deletionResponse, exportResponse] = await Promise.all([
      fetch("/api/account/deletion-request", { credentials: "same-origin" }),
      fetch("/api/account/export", { credentials: "same-origin" }),
    ]);
    const deletionData = (await deletionResponse.json().catch(() => ({}))) as { deletion: Deletion | null };
    const exportData = (await exportResponse.json().catch(() => ({}))) as { export: ExportJob | null };
    setDeletion(deletionData.deletion ?? null);
    setExportJob(exportData.export ?? null);
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="space-y-6" data-testid="org-privacy-panel">
      {notice && <p className="text-xs text-emerald-600">{notice}</p>}
      {error && (
        <p data-testid="org-privacy-error" className="text-xs text-destructive">{error}</p>
      )}

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">导出我的数据（PIPL）</h3>
        <p className="text-[11px] text-muted-foreground">
          打包账号资料、偏好、项目/对话索引、任务、反馈与同意记录；下载链接一次性、24 小时后失效。
        </p>
        <button
          type="button"
          className="rounded border px-3 py-1 text-xs"
          onClick={() => {
            setError(null);
            void post<{ export: ExportJob; download_url: string | null }>("/api/account/export").then((result) => {
              if (!result.ok) {
                setError(result.data.error ?? "导出失败");
                return;
              }
              setExportJob(result.data.export);
              setDownloadUrl(result.data.download_url);
              setNotice("导出已生成，链接 24 小时内有效");
            });
          }}
        >
          生成导出包
        </button>
        {exportJob && (
          <p className="text-[11px] text-muted-foreground">
            状态：{exportJob.status}
            {exportJob.artifact ? ` · ${(exportJob.artifact.byte_size / 1024).toFixed(1)} KB · 至 ${new Date(exportJob.artifact.expires_at).toLocaleString("zh-CN")}` : ""}
          </p>
        )}
        {downloadUrl && (
          <a className="text-xs underline" href={downloadUrl} download>
            下载导出文件
          </a>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold">注销账号</h3>
        <p className="text-[11px] text-muted-foreground">
          提交后进入 7 天冷静期，可随时取消；到期后系统匿名化你的个人信息并吊销全部登录会话。
          账单与发票按法定留存要求保留。仍是你所在组织的所有者时无法注销，请先转移所有权。
        </p>
        {deletion ? (
          <div className="space-y-1 rounded border p-2 text-xs" data-testid="org-deletion-status">
            <p>
              状态：{deletion.status} · 计划执行：{new Date(deletion.scheduled_for).toLocaleString("zh-CN")}
            </p>
            {deletion.cancelable && (
              <button
                type="button"
                className="rounded border px-2 py-0.5"
                onClick={() => {
                  void post<{ deletion: Deletion }>("/api/account/deletion-request", undefined, "DELETE").then((result) => {
                    if (!result.ok) setError(result.data.error ?? "取消失败");
                    else { setDeletion(null); setNotice("已取消注销申请"); }
                  });
                }}
              >
                取消注销
              </button>
            )}
          </div>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              setError(null);
              void post<{ job_id: string; scheduled_for: string }>("/api/account/deletion-request", {
                confirmation: confirmText,
                reason,
              }).then((result) => {
                if (!result.ok) {
                  setError(
                    result.data.error === "org_ownership_transfer_required"
                      ? "你仍是某个组织的所有者，请先转移所有权再注销"
                      : result.data.error ?? "提交失败",
                  );
                  return;
                }
                setNotice("注销申请已提交，可在冷静期内取消");
                void load();
              });
            }}
          >
            <input
              className="h-8 w-full rounded border px-2 text-xs"
              placeholder="输入“注销”以确认"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
            />
            <textarea
              className="w-full rounded border px-2 py-1 text-xs"
              rows={2}
              placeholder="注销原因（可选，最多 1000 字）"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <button type="submit" className="rounded bg-destructive px-3 py-1 text-xs text-destructive-foreground">
              提交注销申请
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

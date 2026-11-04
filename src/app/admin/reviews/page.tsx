"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { adminFetch, readJson } from "@/lib/admin/client";
import {
  AdminPageHeader,
  BTN_GHOST,
  BTN_PRIMARY,
  Notice,
  Pill,
  StatusPill,
  formatDateTime,
} from "@/components/admin/ui";

type ReviewRow = {
  id: string;
  status: string;
  track: string;
  action: string;
  reason: string;
  proposedBy: string;
  createdAt: string;
  payloadPreview: Record<string, unknown>;
};

const TRACK_FILTERS = [
  { value: "", label: "全部" },
  { value: "sensitive", label: "敏感" },
  { value: "propose", label: "普通提案" },
] as const;

const TRACK_LABEL: Record<string, string> = {
  sensitive: "敏感 · 批准后可执行",
  propose: "普通提案 · 仅记录",
};

const STATUS_FILTERS = [
  { value: "pending", label: "待审" },
  { value: "approved", label: "已批准" },
  { value: "rejected", label: "已拒绝" },
  { value: "all", label: "全部" },
] as const;

const STATUS_LABEL: Record<string, string> = {
  pending: "待审",
  approved: "已批准",
  rejected: "已拒绝",
  applied: "已执行",
};

export default function AdminReviewsPage() {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastToken, setLastToken] = useState<{ id: string; token: string } | null>(null);
  const [track, setTrack] = useState<string>("");
  const [status, setStatus] = useState<string>("pending");

  const load = useCallback(async () => {
    setError("");
    const query = new URLSearchParams({ status });
    if (track) query.set("track", track);
    try {
      const response = await adminFetch(`/api/ops/ai/reviews?${query.toString()}`);
      const body = await readJson<{ reviews?: ReviewRow[]; error?: string }>(response);
      if (!response.ok) {
        setRows([]);
        setError(body.error ?? "审批队列加载失败。");
        return;
      }
      setRows(Array.isArray(body.reviews) ? body.reviews : []);
    } catch {
      setError("暂时无法连接审批服务。");
    }
  }, [track, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusyId(id);
    setMessage("");
    setLastToken(null);
    try {
      const response = await adminFetch(`/api/ops/ai/reviews/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, note: decision === "approve" ? "ops ui" : "ops ui reject" }),
      });
      const body = await readJson<{ error?: string; approvalToken?: string }>(response);
      if (!response.ok) {
        setError(body.error ?? "操作失败。");
        return;
      }
      if (decision === "approve" && typeof body.approvalToken === "string") {
        setLastToken({ id, token: body.approvalToken });
        setMessage(`已批准 ${id}。请用 CLI apply；approvalToken 仅显示一次，勿发到聊天。`);
      } else {
        setMessage(`已拒绝 ${id}。`);
      }
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <AdminPageHeader
        eyebrow="Operations / AI"
        title="变更审批"
        description="AI-ops 变更审阅队列，含敏感与普通提案。敏感项批准后会生成一次性 approvalToken，须用 CLI 执行 apply；页面不会自动改数据。"
      />

      <div className="mb-5 flex flex-wrap items-center gap-4">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => setStatus(filter.value)}
              className={
                status === filter.value
                  ? "rounded-md bg-primary px-2.5 py-1 text-[11px] text-primary-foreground"
                  : "rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent"
              }
            >
              {filter.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {TRACK_FILTERS.map((filter) => (
            <button
              key={filter.value || "all"}
              type="button"
              onClick={() => setTrack(filter.value)}
              className={
                track === filter.value
                  ? "rounded-md bg-primary px-2.5 py-1 text-[11px] text-primary-foreground"
                  : "rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent"
              }
            >
              {filter.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-muted-foreground">共 {rows.length} 条</span>
      </div>

      {error ? <Notice kind="error" className="mb-4">{error}</Notice> : null}
      {message ? <Notice kind="success" className="mb-4">{message}</Notice> : null}

      {lastToken ? (
        <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-200">
            <ShieldAlert size={14} />
            approvalToken（一次性）
          </div>
          <code className="mt-2 block break-all text-[11px]">{lastToken.token}</code>
          <div className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
            npm run ai-ops -- apply --id {lastToken.id} --token &lt;上方 token&gt;
          </div>
        </div>
      ) : null}

      {rows.length === 0 && !error ? (
        <div className="rounded-xl border border-border bg-card px-5 py-12 text-center text-xs text-muted-foreground">
          {status === "pending" ? "暂无待审变更。" : "该筛选条件下没有记录。"}
        </div>
      ) : null}

      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl border border-border bg-card px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{row.action}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{row.id}</span>
                  {row.track === "sensitive" ? (
                    <Pill tone="warning">{TRACK_LABEL.sensitive}</Pill>
                  ) : (
                    <Pill>{TRACK_LABEL[row.track] || row.track}</Pill>
                  )}
                  <StatusPill status={row.status} label={STATUS_LABEL[row.status] || row.status} />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  提出人 {row.proposedBy} · {formatDateTime(row.createdAt)}
                </div>
                <p className="mt-2 text-xs leading-6">
                  <span className="text-muted-foreground">原因：</span>
                  {row.reason || "（无）"}
                </p>
                <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-muted/60 p-3 text-[10px] leading-5 text-muted-foreground">
                  {JSON.stringify(row.payloadPreview, null, 2)}
                </pre>
              </div>
              <div className="flex shrink-0 gap-2">
                {row.status === "pending" ? (
                  <>
                    <button
                      type="button"
                      disabled={busyId === row.id}
                      onClick={() => void decide(row.id, "approve")}
                      className={BTN_PRIMARY}
                    >
                      <ShieldCheck size={13} /> 批准
                    </button>
                    <button
                      type="button"
                      disabled={busyId === row.id}
                      onClick={() => void decide(row.id, "reject")}
                      className={BTN_GHOST}
                    >
                      拒绝
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-muted-foreground">已处理，不可再审批</span>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

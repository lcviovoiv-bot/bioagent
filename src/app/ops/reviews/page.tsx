"use client";

import { useCallback, useEffect, useState } from "react";
import { OpsPageHeader } from "@/components/ops/ops-shell";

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

/**
 * `sensitive` gates execution (an approvalToken is minted); `propose` is a
 * record of something the self-improvement loop queued for a human to look at.
 * Both are notified, so both have to be visible here.
 */
const TRACK_FILTERS = [
  { value: "", label: "全部" },
  { value: "sensitive", label: "敏感" },
  { value: "propose", label: "普通提案" },
] as const;

const TRACK_LABEL: Record<string, string> = {
  sensitive: "敏感 · 批准后可执行",
  propose: "普通提案 · 仅记录",
};

/**
 * The inbox used to pin `status=pending`, so an approved row vanished the
 * moment it was decided and there was no way to audit what had been approved.
 */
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

export default function OpsReviewsPage() {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [authed, setAuthed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastToken, setLastToken] = useState<{ id: string; token: string } | null>(null);
  /** "" = every track. Filtering to `sensitive` only hid notified `propose` rows. */
  const [track, setTrack] = useState<string>("");
  const [status, setStatus] = useState<string>("pending");

  const load = useCallback(async () => {
    setError("");
    const query = new URLSearchParams({ status });
    if (track) query.set("track", track);
    const res = await fetch(`/api/ops/ai/reviews?${query.toString()}`);
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      setAuthed(false);
      setRows([]);
      setError(typeof json.error === "string" ? json.error : "需要超管会话（先登录 /ops）");
      return;
    }
    if (!res.ok) {
      setError(typeof json.error === "string" ? json.error : "加载失败");
      return;
    }
    setAuthed(true);
    setRows(Array.isArray(json.reviews) ? json.reviews : []);
  }, [track, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusyId(id);
    setMessage("");
    setLastToken(null);
    try {
      const res = await fetch(`/api/ops/ai/reviews/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, note: decision === "approve" ? "ops ui" : "ops ui reject" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "操作失败");
        return;
      }
      if (decision === "approve" && typeof json.approvalToken === "string") {
        setLastToken({ id, token: json.approvalToken });
        setMessage(`已批准 ${id}。请用 CLI apply（approvalToken 仅显示一次，勿发到聊天）。`);
      } else {
        setMessage(`已拒绝 ${id}`);
      }
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <OpsPageHeader
        title="变更审批"
        description="AI-ops 变更审阅队列（含敏感与普通提案）。敏感项批准后须用 approvalToken 执行 apply；不会自动改数据。"
      />

      {!authed ? (
        <p className="text-sm text-muted-foreground">
          请先在{" "}
          <a className="underline" href="/ops">
            /ops
          </a>{" "}
          使用超管账号登录。
        </p>
      ) : null}

      {authed ? (
        <div className="mb-4 space-y-2">
          <div className="flex flex-wrap gap-2">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setStatus(f.value)}
                className={`rounded-md border px-3 py-1.5 text-xs ${
                  status === f.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground hover:border-primary"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {TRACK_FILTERS.map((f) => (
              <button
                key={f.value || "all"}
                type="button"
                onClick={() => setTrack(f.value)}
                className={`rounded-md border px-3 py-1.5 text-xs ${
                  track === f.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-foreground hover:border-primary"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {error ? <p className="mb-4 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {message ? <p className="mb-4 text-sm text-emerald-700 dark:text-emerald-400">{message}</p> : null}

      {lastToken ? (
        <div className="mb-6 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-950 dark:text-amber-100">
          <div className="font-medium">approvalToken（一次性）</div>
          <code className="mt-1 block break-all text-xs">{lastToken.token}</code>
          <div className="mt-2 text-xs text-amber-800 dark:text-amber-300">
            npm run ai-ops -- apply --id {lastToken.id} --token &lt;上方 token&gt;
          </div>
        </div>
      ) : null}

      {authed && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {status === "pending" ? "暂无待审变更。" : "该筛选条件下没有记录。"}
        </p>
      ) : null}

      <ul className="space-y-4">
        {rows.map((row) => (
          <li key={row.id} className="rounded-lg border border-border px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {row.action}{" "}
                  <span className="font-normal text-muted-foreground">· {row.id}</span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  <span
                    className={
                      row.track === "sensitive"
                        ? "mr-2 rounded bg-amber-100 px-1.5 py-0.5 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                        : "mr-2 rounded bg-muted px-1.5 py-0.5"
                    }
                  >
                    {TRACK_LABEL[row.track] || row.track}
                  </span>
                  <span
                    className={
                      row.status === "pending"
                        ? "mr-2 rounded bg-muted px-1.5 py-0.5"
                        : "mr-2 rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
                    }
                  >
                    {STATUS_LABEL[row.status] || row.status}
                  </span>
                  提出人 {row.proposedBy} · {new Date(row.createdAt).toLocaleString()}
                </div>
                <div className="mt-2 text-sm text-foreground">
                  <span className="text-muted-foreground">原因：</span>
                  {row.reason || "（无）"}
                </div>
                <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs text-muted-foreground">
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
                      className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
                    >
                      批准
                    </button>
                    <button
                      type="button"
                      disabled={busyId === row.id}
                      onClick={() => void decide(row.id, "reject")}
                      className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground disabled:opacity-50"
                    >
                      拒绝
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">已处理，不可再审批</span>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

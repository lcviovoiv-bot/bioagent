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

export default function OpsReviewsPage() {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [authed, setAuthed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastToken, setLastToken] = useState<{ id: string; token: string } | null>(null);

  const load = useCallback(async () => {
    setError("");
    const res = await fetch("/api/ops/ai/reviews?status=pending");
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
  }, []);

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
        description="AI-ops 敏感变更审阅队列。批准后须用 approvalToken 执行 apply；不会自动改数据。"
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
        <p className="text-sm text-muted-foreground">暂无待审敏感变更。</p>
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
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { PageNav } from "@/components/page-nav";
import { authHeaders } from "@/lib/client-auth";

type Result = {
  requestId: string;
  status: string;
  submittedAt: string;
  duplicate?: boolean;
};

export default function AccountDeletionPage() {
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/account/deletion-request", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ reason, confirmation }),
      });
      if (res.status === 401) {
        window.location.replace("/login");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as Partial<Result> & { error?: string };
      if (!res.ok || !data.requestId) {
        setError(data.error || `提交失败（HTTP ${res.status}）`);
        return;
      }
      setResult({
        requestId: data.requestId,
        status: data.status || "pending",
        submittedAt: data.submittedAt || new Date().toISOString(),
        duplicate: data.duplicate,
      });
    } catch {
      setError("网络异常，提交失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <PageNav />
        <header className="mt-8">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">账户与数据</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">账户注销与数据删除</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            提交申请后，我们会在核验身份并处理未结任务、费用和法定义务后执行注销。依法必须保留的交易、发票和审计记录不在此列。处理前你的账户仍可正常使用。
          </p>
        </header>

        {result ? (
          <section className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-foreground">申请已提交</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">申请编号</dt>
                <dd className="font-mono text-foreground">{result.requestId}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">状态</dt>
                <dd className="text-foreground">{result.status === "pending" ? "待处理" : result.status}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">提交时间</dt>
                <dd className="text-foreground">{new Date(result.submittedAt).toLocaleString("zh-CN")}</dd>
              </div>
            </dl>
            {result.duplicate && (
              <p className="mt-3 text-xs text-muted-foreground">
                你已有一笔待处理的注销申请，本次未重复创建。
              </p>
            )}
            <p className="mt-4 text-xs text-muted-foreground">
              如需撤回或补充材料，请通过工作台“帮助与反馈”联系管理员，并注明申请编号。
            </p>
            <Link href="/settings?section=profile" className="mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline">
              返回账号信息
            </Link>
          </section>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div>
              <label htmlFor="reason" className="text-sm font-medium text-foreground">
                注销原因（可选）
              </label>
              <textarea
                id="reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                rows={4}
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                placeholder="可说明需要一并删除的项目、数据或产物"
              />
            </div>
            <div>
              <label htmlFor="confirmation" className="text-sm font-medium text-foreground">
                输入“注销”以确认
              </label>
              <input
                id="confirmation"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                autoComplete="off"
              />
            </div>
            {error && (
              <p className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || confirmation.trim() !== "注销"}
              className="rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "提交中…" : "提交注销申请"}
            </button>
            <p className="text-xs leading-5 text-muted-foreground">
              提交即表示你已阅读
              <Link href="/privacy" className="mx-1 text-primary underline-offset-4 hover:underline">
                隐私政策
              </Link>
              和
              <Link href="/terms" className="mx-1 text-primary underline-offset-4 hover:underline">
                服务条款
              </Link>
              。
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

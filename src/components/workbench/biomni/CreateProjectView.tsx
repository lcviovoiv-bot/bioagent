"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authHeaders } from "@/lib/client-auth";

/* 复刻 /projects：Create a 新建项目 */

export function CreateProjectView() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || "创建失败，请稍后重试。");
        setBusy(false);
        return;
      }
      const data = await res.json();
      const id = data?.project?.id || data?.id;
      router.push(id ? `/workbench/projects/${id}` : "/workbench");
    } catch {
      setError("网络异常，请稍后重试。");
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-14 flex-shrink-0 items-center border-b border-border bg-background px-6" />
      <div className="flex-1 overflow-auto">
        <div className="mx-auto max-w-3xl px-8 pb-16 pt-32">
          <div className="mb-8">
            <h1 className="mb-2 text-3xl font-bold">
              Create a <span className="text-primary">新建项目</span>
            </h1>
          </div>

          <div className="rounded-2xl border border-border bg-background p-8 shadow-lg">
            <form onSubmit={submit} className="space-y-8">
              <div className="space-y-8">
                <div className="space-y-3">
                  <label className="block text-lg font-semibold" htmlFor="name">
                    What are you working on?
                  </label>
                  <input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="给项目起个名字"
                    className="flex w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                  />
                </div>

                <div className="space-y-3">
                  <label className="block text-lg font-semibold" htmlFor="description">
                    What are you trying to achieve?
                  </label>
                  <textarea
                    id="description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="描述你的项目、目标、研究对象等..."
                    className="flex min-h-[80px] w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                  />
                </div>
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <div className="flex items-center justify-end gap-3 pt-8">
                <button
                  type="button"
                  onClick={() => router.push("/workbench")}
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !name.trim()}
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

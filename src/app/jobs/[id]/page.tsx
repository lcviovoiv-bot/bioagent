"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { authHeaders } from "@/lib/client-auth";

export default function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [job, setJob] = useState<{ status: string; logTail: string; pipelineId: string } | null>(null);
  useEffect(() => {
    fetch(`/api/jobs/${id}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => setJob(d.job));
  }, [id]);
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <Link href="/" className="text-sm text-sky-400">
        ← 工作台
      </Link>
      <h1 className="mt-4 text-xl">{job?.pipelineId || id}</h1>
      <p className="text-sky-300">{job?.status}</p>
      <pre className="mt-4 whitespace-pre-wrap text-xs text-slate-400">{job?.logTail}</pre>
      <a className="mt-4 inline-block text-sky-400" href={`/api/jobs/${id}/download`}>
        下载交付包
      </a>
    </div>
  );
}

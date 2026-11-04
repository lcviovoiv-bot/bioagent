"use client";
import { useEffect, useState } from "react";
import { ADMIN_SESSION_EXPIRED_EVENT } from "@/lib/admin/client";

type Inventory = { status: "unconfigured" | "invalid" | "structurally_valid"; authorization: "unverified"; availability: "unavailable"; sourceId?: string; selfReportedVersion?: string; fileSha256?: string; citationCount?: number; assertionCount?: number; dimensionCount?: number };
function valid(v: unknown): v is Inventory {
  if (!v || typeof v !== "object") return false;
  const x = v as Record<string, unknown>;
  if (x.authorization !== "unverified" || x.availability !== "unavailable") return false;
  if (x.status === "unconfigured" || x.status === "invalid") return true;
  return x.status === "structurally_valid" && typeof x.sourceId === "string" && typeof x.selfReportedVersion === "string" && typeof x.fileSha256 === "string" && /^[a-f0-9]{64}$/.test(x.fileSha256) && [x.citationCount, x.assertionCount, x.dimensionCount].every(n => Number.isSafeInteger(n) && Number(n) >= 0);
}
export function AtlasInventory() {
  const [data, setData] = useState<Inventory | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/ops/atlas", { cache: "no-store", signal: controller.signal }).then(async r => {
      if (!r.ok) {
        if ((r.status === 401 || r.status === 403) && !controller.signal.aborted) window.dispatchEvent(new Event(ADMIN_SESSION_EXPIRED_EVENT));
        throw new Error(r.status === 401 || r.status === 403 ? "需要平台超级管理员会话。" : "本地检查暂不可用。");
      }
      const body: unknown = await r.json();
      if (!valid(body)) throw new Error("检查结果格式异常。");
      if (!controller.signal.aborted) setData(body);
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "本地检查暂不可用。"); });
    return () => controller.abort();
  }, []);
  return <section className="space-y-3 rounded-xl border p-5"><h2 className="font-semibold">Atlas 本地结构预检</h2>
    <p className="text-sm text-muted-foreground">仅检查固定文件的字节哈希和结构；授权、来源真实性及评分方法均未验证，应用仍未接入。</p>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">检查中…</p> : data.status === "unconfigured" ? <p>未配置本地文件。</p> : data.status === "invalid" ? <p>本地文件或固定哈希校验失败。</p> : <dl className="space-y-1 text-sm"><div>来源标识：{data.sourceId}</div><div>自述版本：{data.selfReportedVersion}</div><div>文件 SHA-256：{data.fileSha256}</div><div>引用记录：{data.citationCount}；断言记录：{data.assertionCount}；维度记录：{data.dimensionCount}</div></dl>}
  </section>;
}

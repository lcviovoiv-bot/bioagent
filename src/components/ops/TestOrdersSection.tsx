"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { TestOrderRow } from "@/components/ops/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const STATUS_LABEL: Record<string, string> = {
  draft: "填写中",
  in_progress: "填写中",
  ready: "填写中",
  quoted: "已报价",
  ordered: "已下单",
  confirmed: "已下单",
};

const STATUS_FILTERS = [
  { key: "all", label: "全部" },
  { key: "filling", label: "填写中" },
  { key: "quoted", label: "已报价" },
  { key: "ordered", label: "已下单" },
] as const;

type StatusFilterKey = (typeof STATUS_FILTERS)[number]["key"];

export function TestOrdersSection() {
  const [items, setItems] = useState<TestOrderRow[]>([]);
  const [status, setStatus] = useState<StatusFilterKey>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((filter: StatusFilterKey) => {
    setLoading(true);
    const qs = filter === "all" ? "" : `?status=${filter}`;
    fetch(`/api/ops/test-orders${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: { items: TestOrderRow[] }) => {
        setItems(data.items || []);
        setError(null);
      })
      .catch(() => setError("测试清单加载失败"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load(status);
  }, [status, load]);

  return (
    <div>
      <SectionHeader
        title="测试清单"
        description="每个检测委托会话即一份测试单。可下载 Markdown 清单（选项答案 + 费用明细 + 合计）。"
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => load(status)} disabled={loading}>
          {loading ? "刷新中…" : "刷新"}
        </Button>
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[8px] bg-[#f5f5f5] p-1"
          role="tablist"
          aria-label="按状态筛选"
        >
          {STATUS_FILTERS.map((f) => {
            const selected = status === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setStatus(f.key)}
                className={cn(
                  "pressable rounded-[7px] px-2.5 py-1.5 text-[12.5px] transition-colors",
                  selected
                    ? "bg-white font-medium text-[#1c1c1e] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-neutral-600 hover:bg-black/[0.04]",
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {!loading && !items.length && (
        <p className="text-sm text-neutral-400">
          {status === "all"
            ? "暂无委托。在客服对话发送「SEM」填写并提交后会出现在这里。"
            : "该状态下暂无委托。"}
        </p>
      )}

      <SettingsGroup title="最近委托">
        {items.map((row) => (
          <SettingsRow
            key={row.id}
            title={`${row.title} · ${STATUS_LABEL[row.status] || row.status}`}
            description={`${row.testCode || row.schemaId} · ${row.total} · ${row.id.slice(0, 10)}…`}
            control={
              <Button
                size="sm"
                className="pressable rounded-full bg-[#007aff]"
                onClick={() => {
                  window.open(row.downloadUrl, "_blank");
                  toast.success("开始下载测试单");
                }}
              >
                下载测试单
              </Button>
            }
          />
        ))}
      </SettingsGroup>
    </div>
  );
}

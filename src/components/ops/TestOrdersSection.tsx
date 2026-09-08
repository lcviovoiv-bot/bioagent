"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { TestOrderRow } from "@/components/ops/types";
import { toast } from "sonner";

const STATUS_LABEL: Record<string, string> = {
  draft: "填写中",
  ready: "待提交",
  quoted: "已报价",
};

export function TestOrdersSection() {
  const [items, setItems] = useState<TestOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function load() {
    setLoading(true);
    fetch("/api/ops/test-orders")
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
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div>
      <SectionHeader
        title="测试清单"
        description="每个检测委托会话即一份测试单。可下载 Markdown 清单（选项答案 + 费用明细 + 合计）。"
      />

      <div className="mb-4">
        <Button variant="secondary" onClick={load} disabled={loading}>
          {loading ? "刷新中…" : "刷新"}
        </Button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {!loading && !items.length && (
        <p className="text-sm text-neutral-400">暂无委托。在客服对话发送「SEM」填写并提交后会出现在这里。</p>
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

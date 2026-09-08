"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Order } from "@/components/ops/types";
import {
  OPS_ORDER_BUCKET_LABEL,
  OPS_ORDER_BUCKETS,
  type OpsOrderBucket,
} from "@/lib/format";
import { cn } from "@/lib/utils";

const BUCKET_FILTERS = [
  { key: "all" as const, label: "全部" },
  ...OPS_ORDER_BUCKETS.map((key) => ({
    key,
    label: OPS_ORDER_BUCKET_LABEL[key],
  })),
];

type BucketFilterKey = (typeof BUCKET_FILTERS)[number]["key"];

function OrderActions({
  order,
  onAct,
}: {
  order: Order;
  onAct: (orderId: string, action: string) => void;
}) {
  if (order.status === "pending_ship") {
    return (
      <Button
        size="sm"
        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
        onClick={() => onAct(order.id, "ship")}
      >
        发货
      </Button>
    );
  }
  if (order.status === "awaiting_sample") {
    return (
      <Button
        size="sm"
        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
        onClick={() => onAct(order.id, "receive_sample")}
      >
        收样并开始检测
      </Button>
    );
  }
  if (order.status === "in_testing") {
    return (
      <Button
        size="sm"
        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
        onClick={() => onAct(order.id, "finish_test")}
      >
        出报告
      </Button>
    );
  }
  return null;
}

export function OrdersSection({
  onAct,
  reloadToken = 0,
}: {
  onAct: (orderId: string, action: string) => void;
  /** Bump after ship/advance so the list refetches. */
  reloadToken?: number;
}) {
  const [bucket, setBucket] = useState<BucketFilterKey>("all");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((filter: BucketFilterKey) => {
    setLoading(true);
    const qs =
      filter === "all" ? "" : `?bucket=${filter as OpsOrderBucket}`;
    fetch(`/api/ops${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: Order[]) => {
        setOrders(Array.isArray(data) ? data : []);
        setError(null);
      })
      .catch(() => setError("订单列表加载失败"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load(bucket);
  }, [bucket, load, reloadToken]);

  const groupTitle =
    bucket === "all" ? "全部订单" : OPS_ORDER_BUCKET_LABEL[bucket];

  return (
    <div>
      <SectionHeader
        title="订单管理"
        description="按付款与履约进度筛选；可发货、收样或推进出报告。"
      />

      <p className="mb-3 text-[12.5px] leading-relaxed text-neutral-500">
        分桶对照：待付款 = pending_pay；已付款 = pending_ship / awaiting_sample（已付未发货或待收样）；已发货 =
        pending_receive / in_testing / report_ready（在途或收样后进行中）；已完成 = completed。商品与检测订单共用同一套分桶。
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => load(bucket)} disabled={loading}>
          {loading ? "刷新中…" : "刷新"}
        </Button>
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[8px] bg-[#f5f5f5] p-1"
          role="tablist"
          aria-label="按履约分桶筛选"
        >
          {BUCKET_FILTERS.map((f) => {
            const selected = bucket === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setBucket(f.key)}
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

      <div className="space-y-6">
        <SettingsGroup title={groupTitle}>
          {!loading && orders.length === 0 ? (
            <SettingsRow
              title={bucket === "all" ? "暂无订单" : "该分桶暂无订单"}
              description="新订单出现后会显示在这里。"
            />
          ) : (
            orders.map((o) => {
              const canAct =
                o.status === "pending_ship" ||
                o.status === "awaiting_sample" ||
                o.status === "in_testing";
              return (
                <SettingsRow
                  key={o.id}
                  title={`${o.id} · ${o.statusLabel}`}
                  description={`${o.kind === "test" ? "检测" : "商品"} · ${o.items.map((i) => i.name).join("、")} · ${o.total}`}
                  control={
                    canAct ? (
                      <div className="flex flex-wrap gap-2">
                        <OrderActions order={o} onAct={onAct} />
                      </div>
                    ) : undefined
                  }
                />
              );
            })
          )}
        </SettingsGroup>
      </div>
    </div>
  );
}

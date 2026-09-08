"use client";

import { Button } from "@/components/ui/button";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Order } from "@/components/ops/types";

export function OrdersSection({
  orders,
  onAct,
}: {
  orders: Order[];
  onAct: (orderId: string, action: string) => void;
}) {
  const pending = orders.filter((o) =>
    ["pending_ship", "awaiting_sample", "in_testing"].includes(o.status),
  );
  const rest = orders.filter((o) => !["pending_ship", "awaiting_sample", "in_testing"].includes(o.status));

  return (
    <div>
      <SectionHeader
        title="履约订单"
        description="把待发货标为已发货，或推进检测收样 / 出报告。"
      />

      <div className="space-y-6">
        <SettingsGroup title="待处理">
          {pending.length === 0 ? (
            <SettingsRow title="暂无待处理订单" description="新订单出现后会显示在这里。" />
          ) : (
            pending.map((o) => (
              <SettingsRow
                key={o.id}
                title={`${o.id} · ${o.statusLabel}`}
                description={`${o.items.map((i) => i.name).join("、")} · ${o.total}`}
                control={
                  <div className="flex flex-wrap gap-2">
                    {o.status === "pending_ship" && (
                      <Button
                        size="sm"
                        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                        onClick={() => onAct(o.id, "ship")}
                      >
                        发货
                      </Button>
                    )}
                    {o.status === "awaiting_sample" && (
                      <Button
                        size="sm"
                        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                        onClick={() => onAct(o.id, "receive_sample")}
                      >
                        收样并开始检测
                      </Button>
                    )}
                    {o.status === "in_testing" && (
                      <Button
                        size="sm"
                        className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                        onClick={() => onAct(o.id, "finish_test")}
                      >
                        出报告
                      </Button>
                    )}
                  </div>
                }
              />
            ))
          )}
        </SettingsGroup>

        {rest.length > 0 && (
          <SettingsGroup title="其他订单">
            {rest.map((o) => (
              <SettingsRow
                key={o.id}
                title={`${o.id} · ${o.statusLabel}`}
                description={`${o.items.map((i) => i.name).join("、")} · ${o.total}`}
              />
            ))}
          </SettingsGroup>
        )}
      </div>
    </div>
  );
}

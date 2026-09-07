export const DEMO_USER_ID = "user-demo";

export function fenToYuan(fen: number) {
  return (fen / 100).toFixed(2);
}

export function yuanLabel(fen: number) {
  return `¥${fenToYuan(fen)}`;
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  pending_pay: "待付款",
  pending_ship: "待发货",
  awaiting_sample: "待收样",
  in_testing: "检测中",
  pending_receive: "待收货",
  report_ready: "待出报告/待确认",
  completed: "已完成",
  cancelled: "已取消",
};

export function mineTabForStatus(status: string, kind: string) {
  if (status === "pending_pay") return "pending_pay";
  if (status === "pending_ship" || status === "awaiting_sample" || status === "in_testing") {
    return "pending_ship";
  }
  if (status === "pending_receive" || status === "report_ready") return "pending_receive";
  if (status === "completed") return "completed";
  return kind;
}

export function displayStatus(order: { status: string; kind: string }) {
  if (order.kind === "test") {
    if (order.status === "pending_ship") return "待收样";
    if (order.status === "in_testing") return "检测中";
    if (order.status === "report_ready") return "报告已出";
  }
  return ORDER_STATUS_LABEL[order.status] ?? order.status;
}

export const AFTER_SALE_POLICY = {
  unopened: "未开封试剂/耗材，收货 7 日内可申请退货，运费到付。",
  opened: "已开封试剂默认不可退（质量问题除外，需提供批次号与照片）。",
  test: "检测服务不走退货，可申请复测或对报告提出异议。",
};

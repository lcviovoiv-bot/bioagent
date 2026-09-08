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

/** Ops 订单管理分桶：待付款 / 已付款 / 已发货 / 已完成 */
export const OPS_ORDER_BUCKETS = [
  "pending_pay",
  "paid",
  "shipped",
  "completed",
] as const;

export type OpsOrderBucket = (typeof OPS_ORDER_BUCKETS)[number];

export const OPS_ORDER_BUCKET_LABEL: Record<OpsOrderBucket, string> = {
  pending_pay: "待付款",
  paid: "已付款",
  shipped: "已发货",
  completed: "已完成",
};

/** Statuses belonging to each ops bucket (product + test kinds). */
export const OPS_ORDER_BUCKET_STATUSES: Record<OpsOrderBucket, readonly string[]> = {
  /** 未支付 */
  pending_pay: ["pending_pay"],
  /** 已付未履约：商品待发货 / 检测待收样 */
  paid: ["pending_ship", "awaiting_sample"],
  /** 已发货或收样后进行中：在途待收、检测中、报告待确认 */
  shipped: ["pending_receive", "in_testing", "report_ready"],
  completed: ["completed"],
};

export function opsOrderBucketForStatus(status: string): OpsOrderBucket | null {
  for (const bucket of OPS_ORDER_BUCKETS) {
    if (OPS_ORDER_BUCKET_STATUSES[bucket].includes(status)) return bucket;
  }
  return null;
}

export function isOpsOrderBucket(value: string): value is OpsOrderBucket {
  return (OPS_ORDER_BUCKETS as readonly string[]).includes(value);
}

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

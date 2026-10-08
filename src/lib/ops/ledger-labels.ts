export const LEDGER_KIND_LABEL: Record<string, string> = {
  recharge: "充值",
  freeze: "冻结",
  settle: "结算",
  forfeit: "熔断",
  release: "释放冻结",
  ops_adjust: "运维调整",
};

export const LEDGER_KINDS = Object.keys(LEDGER_KIND_LABEL);

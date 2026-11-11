/** User-facing configuration diagnostics never include endpoint values or errors from the worker. */
export function a1MissingPathMessage(error: unknown, language: "zh" | "en"): string | undefined {
  if (!(error instanceof Error)) return undefined;
  switch (error.message) {
    case "a1_kernel_configuration_unavailable":
      return language === "zh"
        ? "A1 内核连接未配置。请联系管理员检查内核地址和令牌。已提交的信息会保留。"
        : "The A1 kernel connection is not configured. Ask an administrator to check its endpoint and token. Your submitted information is preserved.";
    case "a1_worker_configuration_unavailable":
      return language === "zh"
        ? "A1 执行服务连接未配置。请联系管理员检查服务地址和令牌。已提交的信息会保留。"
        : "The A1 worker connection is not configured. Ask an administrator to check its endpoint and token. Your submitted information is preserved.";
  }
}

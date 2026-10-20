/**
 * Pure presentation of a checkout intent for the wallet UI.
 * Kept free of provider code so the client bundle does not pull signing logic.
 */

export type CheckoutClientPayload = {
  mode?: string;
  hint?: string;
  payUrl?: string;
  codeUrl?: string;
};

export type CheckoutPresentation = {
  action: "sandbox" | "redirect" | "qr" | "none";
  hint: string;
  payUrl?: string;
  codeUrl?: string;
  /** Live Alipay/WeChat orders must not offer the sandbox credit button. */
  showSandboxConfirm: boolean;
  error?: string;
};

/** Browser navigation target for a cashier. Rejects javascript:, data:, and relative URLs. */
export function isNavigablePayUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

export function presentCheckout(checkout: CheckoutClientPayload | null | undefined): CheckoutPresentation {
  const hint = typeof checkout?.hint === "string" ? checkout.hint : "";
  const mode = checkout?.mode;
  const payUrl = typeof checkout?.payUrl === "string" ? checkout.payUrl.trim() : "";
  const codeUrl = typeof checkout?.codeUrl === "string" ? checkout.codeUrl.trim() : "";
  const navigable = payUrl.length > 0 && isNavigablePayUrl(payUrl);

  if (mode === "sandbox") {
    return { action: "sandbox", hint, showSandboxConfirm: true };
  }

  if (mode === "qr") {
    if (!codeUrl) {
      return {
        action: "none",
        hint,
        showSandboxConfirm: false,
        error: "未收到支付二维码，请重新创建支付单",
      };
    }
    return { action: "qr", hint, codeUrl, showSandboxConfirm: false };
  }

  if (mode === "redirect") {
    if (navigable) {
      return { action: "redirect", hint, payUrl, showSandboxConfirm: false };
    }
    if (payUrl) {
      return {
        action: "none",
        hint,
        showSandboxConfirm: false,
        error: "支付链接无效，无法跳转收银台",
      };
    }
    // JSAPI returns prepayId without a URL. The hint is the only client action.
    return { action: "none", hint, showSandboxConfirm: false };
  }

  if (navigable) {
    return { action: "redirect", hint, payUrl, showSandboxConfirm: false };
  }
  if (codeUrl) {
    return { action: "qr", hint, codeUrl, showSandboxConfirm: false };
  }
  return { action: "none", hint, showSandboxConfirm: false };
}

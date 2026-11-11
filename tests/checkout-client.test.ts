import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toDataURL } from "qrcode";
import { isNavigablePayUrl, presentCheckout } from "../src/lib/payments/checkout-client";

const ALIPAY_HINT = "支付宝：即将跳转支付宝收银台完成支付。";
const WECHAT_HINT = "微信支付：请使用微信扫描二维码完成支付。";
const ALIPAY_PAY_URL = "https://openapi.alipay.com/gateway.do?method=alipay.trade.page.pay&out_trade_no=pay_c17e4c2d9d13";
const WECHAT_CODE_URL = "weixin://wxpay/bizpayurl?pr=abc";

describe("presentCheckout", () => {
  it("sends Alipay page pay to the cashier and hides sandbox confirm", () => {
    const view = presentCheckout({
      mode: "redirect",
      hint: ALIPAY_HINT,
      payUrl: ALIPAY_PAY_URL,
    });
    assert.equal(view.action, "redirect");
    assert.equal(view.payUrl, ALIPAY_PAY_URL);
    assert.equal(view.hint, ALIPAY_HINT);
    assert.equal(view.showSandboxConfirm, false);
    assert.equal(view.codeUrl, undefined);
  });

  it("keeps a WeChat Native codeUrl for a QR and hides sandbox confirm", () => {
    const view = presentCheckout({
      mode: "qr",
      hint: WECHAT_HINT,
      codeUrl: `  ${WECHAT_CODE_URL}  `,
    });
    assert.equal(view.action, "qr");
    assert.equal(view.codeUrl, WECHAT_CODE_URL);
    assert.equal(view.hint, WECHAT_HINT);
    assert.equal(view.showSandboxConfirm, false);
    assert.equal(view.payUrl, undefined);
  });

  it("offers sandbox confirm only for sandbox mode", () => {
    const sandbox = presentCheckout({
      mode: "sandbox",
      hint: "当前为沙箱环境，可点「沙箱确认到账」完成测试入账。",
    });
    assert.equal(sandbox.action, "sandbox");
    assert.equal(sandbox.showSandboxConfirm, true);

    for (const mode of ["redirect", "qr", undefined]) {
      const live = presentCheckout({ mode, hint: "live" });
      assert.equal(live.showSandboxConfirm, false, mode);
    }
  });

  it("treats a navigable payUrl or codeUrl as the action when mode is omitted", () => {
    assert.equal(presentCheckout({ payUrl: ALIPAY_PAY_URL }).action, "redirect");
    assert.equal(presentCheckout({ codeUrl: WECHAT_CODE_URL }).action, "qr");
  });

  it("does not navigate javascript or data URLs", () => {
    assert.equal(isNavigablePayUrl("javascript:alert(1)"), false);
    assert.equal(isNavigablePayUrl("data:text/html,hi"), false);
    assert.equal(isNavigablePayUrl("/wallet"), false);
    const view = presentCheckout({
      mode: "redirect",
      hint: ALIPAY_HINT,
      payUrl: "javascript:alert(1)",
    });
    assert.equal(view.action, "none");
    assert.equal(view.payUrl, undefined);
    assert.equal(view.showSandboxConfirm, false);
    assert.match(view.error || "", /支付链接无效/);
  });

  it("leaves JSAPI prepay (redirect without payUrl) as a hint only", () => {
    const view = presentCheckout({
      mode: "redirect",
      hint: "微信支付：请在微信内完成支付。",
    });
    assert.equal(view.action, "none");
    assert.equal(view.showSandboxConfirm, false);
    assert.equal(view.error, undefined);
  });

  it("reports a qr checkout that arrived without codeUrl", () => {
    const view = presentCheckout({ mode: "qr", hint: WECHAT_HINT });
    assert.equal(view.action, "none");
    assert.equal(view.showSandboxConfirm, false);
    assert.match(view.error || "", /二维码/);
  });
});

describe("wechat codeUrl qr", () => {
  it("encodes a Native codeUrl as a PNG data URL", async () => {
    const url = await toDataURL(WECHAT_CODE_URL, { margin: 1, width: 220, errorCorrectionLevel: "M" });
    assert.match(url, /^data:image\/png;base64,/);
    const png = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const other = await toDataURL("weixin://wxpay/bizpayurl?pr=other", { margin: 1, width: 220 });
    assert.notEqual(url, other);
  });
});

describe("PayPanel checkout wiring", () => {
  it("revalidates the redirect owner and URL, renders the codeUrl, and gates sandbox confirmation", () => {
    const src = readFileSync(join(process.cwd(), "src/components/wallet/PayPanel.tsx"), "utf8");
    assert.match(src, /presentCheckout/);
    assert.match(src, /currentOwner\.current === expectedOwner && current\?\.status === "pending" && restoreCheckout\(current, checkout, expectedOwner\)\?\.payUrl === expectedUrl\) window\.location\.assign\(expectedUrl\)/);
    assert.match(src, /view\.showSandboxConfirm/);
    assert.match(src, /view\.action === "qr"/);
    assert.match(src, /toDataURL/);
    assert.doesNotMatch(src, /setHint\(data\.checkout\?\.hint/);
  });
});

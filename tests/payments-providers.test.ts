/**
 * 支付下单客户端单测。
 *
 * 重点验证「签名正确性」与「失败必须抛错」这两件事 ——
 * 前者错了收不到钱（用户付不了），后者错了账目会出安全事故。
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "crypto";

import {
  buildSignContent,
  createAlipayCheckout,
  normalizePrivateKey,
  notifyUrlFor,
  signAlipayParams,
} from "../src/lib/payments/providers/alipay";
import {
  buildAuthorization,
  createWechatCheckout,
  WechatPayError,
} from "../src/lib/payments/providers/wechat";

let privatePem = "";
let publicPem = "";

before(() => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  publicPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();

  process.env.BIOGENIUS_PUBLIC_URL = "https://biogenius.online";
  process.env.ALIPAY_APP_ID = "2021000000000000";
  process.env.ALIPAY_PRIVATE_KEY = privatePem;
  process.env.WECHAT_PAY_MCHID = "1900000000";
  process.env.WECHAT_PAY_APPID = "wx0000000000000000";
  process.env.WECHAT_PAY_SERIAL = "5157F09EFDC096DE15EBE81A47057A72";
  process.env.WECHAT_PAY_PRIVATE_KEY = privatePem;
});

function verifyRsa256(content: string, signature: string) {
  const verifier = createVerify("RSA-SHA256");
  verifier.update(content, "utf8");
  return verifier.verify(publicPem, signature, "base64");
}

describe("支付宝下单签名", () => {
  it("待签串按 key 升序、排除 sign 与空值", () => {
    const content = buildSignContent({
      c: "3",
      a: "1",
      sign: "should-be-excluded",
      b: "",
    });
    assert.equal(content, "a=1&c=3");
  });

  it("一行粘贴的私钥能被修复成可用 PEM", () => {
    const flat = privatePem.replace(/-----(BEGIN|END)[^-]+-----\n?/g, "").replace(/\n/g, "");
    const repaired = normalizePrivateKey(flat);
    assert.ok(repaired.startsWith("-----BEGIN PRIVATE KEY-----"));
    // 修复后的密钥必须真的能签名
    const sig = signAlipayParams({ app_id: "x", method: "y" }, repaired);
    assert.ok(sig.length > 0);
  });

  it("RSA2 签名可被对应公钥验证通过", () => {
    const params = { app_id: "2021000000000000", method: "alipay.trade.page.pay", biz_content: '{"a":1}' };
    const signature = signAlipayParams(params, privatePem);
    assert.ok(verifyRsa256(buildSignContent(params), signature));
  });

  it("下单返回含必要参数的收银台地址，金额精确到两位小数", () => {
    const result = createAlipayCheckout({
      orderId: "pay_test_1",
      amountFen: 5000,
      subject: "账户充值",
      notifyUrl: notifyUrlFor("alipay"),
      returnUrl: "https://biogenius.online/wallet?paid=1",
      product: "page",
    });

    assert.match(result.payUrl, /^https:\/\/openapi\.alipay\.com\/gateway\.do\?/);
    assert.ok(result.params.sign, "必须携带 sign");
    assert.equal(result.params.method, "alipay.trade.page.pay");
    assert.equal(result.params.sign_type, "RSA2");
    const biz = JSON.parse(result.params.biz_content);
    assert.equal(biz.total_amount, "50.00");
    assert.equal(biz.out_trade_no, "pay_test_1");
    assert.equal(biz.product_code, "FAST_INSTANT_TRADE_PAY");
  });

  it("wap 走手机网站支付的产品码", () => {
    const result = createAlipayCheckout({
      orderId: "pay_test_2",
      amountFen: 100,
      subject: "账户充值",
      notifyUrl: notifyUrlFor("alipay"),
      returnUrl: "https://biogenius.online/wallet?paid=1",
      product: "wap",
    });
    assert.equal(result.params.method, "alipay.trade.wap.pay");
    assert.equal(JSON.parse(result.params.biz_content).product_code, "QUICK_WAP_WAY");
  });

  it("notify 地址必须是公网 HTTPS，缺配置时直接报错", () => {
    const saved = process.env.BIOGENIUS_PUBLIC_URL;
    delete process.env.BIOGENIUS_PUBLIC_URL;
    assert.throws(() => notifyUrlFor("alipay"), /BIOGENIUS_PUBLIC_URL/);
    process.env.BIOGENIUS_PUBLIC_URL = saved;
  });
});

describe("微信支付 V3 下单", () => {
  it("Authorization 头包含全部必填字段且签名可验", () => {
    const body = JSON.stringify({ appid: "wx1", mchid: "19", amount: { total: 100 } });
    const authorization = buildAuthorization({
      method: "POST",
      urlPath: "/v3/pay/transactions/native",
      timestamp: "1700000000",
      nonce: "abcdefg",
      body,
      mchId: "1900000000",
      serialNo: "5157F09EFDC096DE15EBE81A47057A72",
      privateKeyPem: privatePem,
    });

    assert.match(authorization, /^WECHATPAY2-SHA256-RSA2048 /);
    assert.match(authorization, /mchid="1900000000"/);
    assert.match(authorization, /serial_no="5157F09EFDC096DE15EBE81A47057A72"/);

    const signature = /signature="([^"]+)"/.exec(authorization)![1];
    const message = `POST\n/v3/pay/transactions/native\n1700000000\nabcdefg\n${body}\n`;
    assert.ok(verifyRsa256(message, signature), "待签串必须严格为五行且末尾换行");
  });

  it("Native 下单成功时返回 code_url", async () => {
    let capturedAuth = "";
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      capturedAuth = String((init.headers as Record<string, string>).Authorization || "");
      return new Response(JSON.stringify({ code_url: "weixin://wxpay/bizpayurl?pr=abc" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const result = await createWechatCheckout(
      {
        orderId: "pay_test_wx",
        amountFen: 100,
        description: "账户充值",
        notifyUrl: notifyUrlFor("wechat"),
        tradeType: "native",
      },
      fakeFetch,
    );

    assert.equal(result.codeUrl, "weixin://wxpay/bizpayurl?pr=abc");
    assert.ok(capturedAuth.startsWith("WECHATPAY2-SHA256-RSA2048"), "请求必须带 V3 签名头");
  });

  it("配了公钥 ID 时请求带 Wechatpay-Serial，否则不带（平台证书模式）", async () => {
    const capture = async () => {
      let headers: Record<string, string> = {};
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        headers = init.headers as Record<string, string>;
        return new Response(JSON.stringify({ code_url: "weixin://wxpay/bizpayurl?pr=abc" }), { status: 200 });
      }) as unknown as typeof fetch;
      await createWechatCheckout(
        {
          orderId: "pay_test_wx_serial",
          amountFen: 100,
          description: "账户充值",
          notifyUrl: notifyUrlFor("wechat"),
          tradeType: "native",
        },
        fakeFetch,
      );
      return headers;
    };

    const prev = process.env.WECHAT_PAY_PLATFORM_SERIAL;
    try {
      delete process.env.WECHAT_PAY_PLATFORM_SERIAL;
      assert.equal((await capture())["Wechatpay-Serial"], undefined);
      // 应答侧灰度由商户控制：带上公钥 ID，微信才会用公钥签名应答
      process.env.WECHAT_PAY_PLATFORM_SERIAL = "PUB_KEY_ID_0117227880072026101000191903002201";
      assert.equal((await capture())["Wechatpay-Serial"], "PUB_KEY_ID_0117227880072026101000191903002201");
      // 灰度期间允许平台证书序列号与公钥 ID 并列，请求头只取公钥 ID
      process.env.WECHAT_PAY_PLATFORM_SERIAL =
        "4DF076AC5A7D968D4A8B0B9C599A74CB4CF8EE8A,PUB_KEY_ID_0117227880072026101000191903002201";
      assert.equal((await capture())["Wechatpay-Serial"], "PUB_KEY_ID_0117227880072026101000191903002201");
    } finally {
      if (prev === undefined) delete process.env.WECHAT_PAY_PLATFORM_SERIAL;
      else process.env.WECHAT_PAY_PLATFORM_SERIAL = prev;
    }
  });

  it("通道返回错误时必须抛错，绝不静默降级", async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ code: "PARAM_ERROR" }), { status: 400 })) as unknown as typeof fetch;
    await assert.rejects(
      () =>
        createWechatCheckout(
          {
            orderId: "pay_test_fail",
            amountFen: 100,
            description: "账户充值",
            notifyUrl: notifyUrlFor("wechat"),
            tradeType: "native",
          },
          fakeFetch,
        ),
      WechatPayError,
    );
  });

  it("H5 缺用户 IP 时拒绝下单（风控硬性要求）", async () => {
    await assert.rejects(
      () =>
        createWechatCheckout({
          orderId: "pay_test_h5",
          amountFen: 100,
          description: "账户充值",
          notifyUrl: notifyUrlFor("wechat"),
          tradeType: "h5",
        }),
      /终端 IP/,
    );
  });

  it("JSAPI 缺 openid 时拒绝下单", async () => {
    await assert.rejects(
      () =>
        createWechatCheckout({
          orderId: "pay_test_jsapi",
          amountFen: 100,
          description: "账户充值",
          notifyUrl: notifyUrlFor("wechat"),
          tradeType: "jsapi",
        }),
      /openid/,
    );
  });
});

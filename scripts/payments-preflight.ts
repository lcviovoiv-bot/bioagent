/**
 * 支付通道上线预检。
 *
 * 回答一个问题：现在把 LIVE_PAYMENTS 打开，用户是不是真的能付款、并且付款后必定入账？
 *
 * 为什么需要它：liveChannelConfigured() 要求该通道的密钥**全部**存在。缺任意一个，
 * createCheckoutIntent() 会静默退回沙箱（见 src/lib/payments/checkout.ts），用户以为
 * 在付款、后台却没有资金流转 —— 「支付板块建好了但付不了款」多半就是这个原因。
 * 手工核对还容易看漏 PEM 折行问题，这里一并校验。
 *
 * 只读：不打印任何密钥内容，只报告存在性与可解析性。
 *
 * 用法（在 app 目录，默认读 .env）：
 *   npx tsx scripts/payments-preflight.ts
 *   npx tsx scripts/payments-preflight.ts --env /opt/biogenius/biogenius.env
 *   npx tsx scripts/payments-preflight.ts --channel wechat
 */
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  CHANNEL_LABEL,
  CHANNEL_PLAN,
  PAYMENT_CHANNELS,
  liveChannelConfigured,
  type PaymentChannel,
} from "../src/lib/payments/catalog";
import { wrapPem } from "../src/lib/payments/pem";
import { normalizePrivateKey } from "../src/lib/payments/providers/wechat";
import { wechatNotifyKeys } from "../src/lib/payments/wechat-verify";
import { configuredNotifySecret } from "../src/lib/payments/notify-secret";
import { productionRuntime } from "../src/lib/runtime-env";

const failures: string[] = [];
const warnings: string[] = [];

function ok(message: string) {
  console.log(`  OK   ${message}`);
}

function fail(message: string) {
  failures.push(message);
  console.log(`  FAIL ${message}`);
}

function warn(message: string) {
  warnings.push(message);
  console.log(`  WARN ${message}`);
}

function note(message: string) {
  console.log(`  --   ${message}`);
}

/** Minimal KEY=VALUE reader so the script can run against a systemd env file. */
function loadEnvFile(path: string) {
  if (!existsSync(path)) return false;
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(rawLine);
    if (!match) continue;
    const key = match[1];
    if (process.env[key] !== undefined) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

/** 微信回调验签用密钥：公钥模式填 WECHAT_PAY_PUBLIC_KEY，证书模式填 WECHAT_PAY_PLATFORM_CERT。 */
const PRIVATE_PEMS = ["WECHAT_PAY_PRIVATE_KEY", "ALIPAY_PRIVATE_KEY"] as const;
const PUBLIC_PEMS = ["WECHAT_PAY_PLATFORM_CERT", "WECHAT_PAY_PUBLIC_KEY", "ALIPAY_PUBLIC_KEY"] as const;

function describeKey(key: KeyObject) {
  const bits = key.asymmetricKeyDetails?.modulusLength;
  return `${key.asymmetricKeyType ?? "key"}${bits ? ` ${bits} 位` : ""}`;
}

function parsePrivate(raw: string) {
  return createPrivateKey(normalizePrivateKey(raw));
}

function parsePublic(raw: string) {
  try {
    return createPublicKey(wrapPem(raw, "PUBLIC KEY"));
  } catch {
    return createPublicKey(wrapPem(raw, "RSA PUBLIC KEY"));
  }
}

function checkPem() {
  console.log("\n[3] PEM 可解析性（不打印密钥内容）");
  let checked = 0;

  for (const name of PRIVATE_PEMS) {
    const raw = (process.env[name] || "").trim();
    if (!raw) continue;
    checked++;
    try {
      ok(`${name} 可解析为 ${describeKey(parsePrivate(raw))} 私钥`);
    } catch {
      fail(
        `${name} 无法解析为私钥（常见原因：粘贴时夹带空格或字面量 \\n，或只复制了一部分；应只贴密钥体或完整单行 PEM）`,
      );
    }
  }

  for (const name of PUBLIC_PEMS) {
    const raw = (process.env[name] || "").trim();
    if (!raw) continue;
    checked++;
    try {
      ok(`${name} 可解析为 ${describeKey(parsePublic(raw))} 公钥`);
    } catch {
      const hint =
        name === "WECHAT_PAY_PLATFORM_CERT"
          ? "（平台证书必须带 -----BEGIN CERTIFICATE----- 头；若只有证书体，请改用公钥模式或抽公钥）"
          : name === "ALIPAY_PUBLIC_KEY"
            ? "（必须是开放平台回显的支付宝公钥，不是应用公钥）"
            : "（应贴公钥体或完整单行 PEM）";
      fail(`${name} 无法解析为公钥${hint}`);
    }
  }

  if (checked === 0) note("未发现任何 PEM 变量（密钥都没配？先看第 2 节）");
}

function checkChannel(channel: PaymentChannel, explicit: boolean) {
  console.log(`\n[${CHANNEL_LABEL[channel]}] ${channel}`);

  if (channel === "unionpay") {
    const missing = CHANNEL_PLAN.unionpay.envKeys.filter((key) => !process.env[key]);
    if (missing.length === 0) ok("银联入网参数已填");
    else note(`未填：${missing.join(", ")}`);
    if (explicit) {
      fail("云闪付下单未对接：createCheckoutIntent 对该通道返回 501，填了密钥也收不了款");
    } else {
      warn("云闪付下单未对接（返回 501），本次上线请以微信/支付宝为准");
    }
    return;
  }

  if (channel === "wechat" || channel === "wecom") {
    for (const key of CHANNEL_PLAN[channel].envKeys) {
      if (process.env[key]) ok(`${key} 已配置`);
      else fail(`${CHANNEL_LABEL[channel]}：${key} 缺失`);
    }
    const publicKey = process.env.WECHAT_PAY_PUBLIC_KEY;
    const cert = process.env.WECHAT_PAY_PLATFORM_CERT;
    if (publicKey) ok("回调验签密钥 WECHAT_PAY_PUBLIC_KEY 已配置（公钥模式）");
    if (cert) ok("回调验签密钥 WECHAT_PAY_PLATFORM_CERT 已配置（平台证书模式）");
    if (!publicKey && !cert) {
      fail(
        `${CHANNEL_LABEL[channel]}：回调验签密钥缺失（WECHAT_PAY_PUBLIC_KEY 或 WECHAT_PAY_PLATFORM_CERT），缺了不可能入账`,
      );
    } else if (!(publicKey && cert)) {
      warn(
        "只配了一种验签密钥：平台证书 → 公钥切换是按比例灰度的，灰度期间回调可能由平台证书签名、也可能由公钥签名。" +
          "建议两者都配直到「回调使用公钥比例」到 100%，否则灰度中会有一批回调验签失败、付款不入账",
      );
    } else {
      ok("平台证书与公钥都在，灰度期间两种签名的回调都能验");
    }

    const allowlist = (process.env.WECHAT_PAY_PLATFORM_SERIAL || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (allowlist.length > 0) {
      ok(`WECHAT_PAY_PLATFORM_SERIAL 已配置（白名单 ${allowlist.length} 个标识）`);
      if (allowlist.some((value) => value.toUpperCase() === (process.env.WECHAT_PAY_SERIAL || "").toUpperCase())) {
        warn("白名单里出现了 WECHAT_PAY_SERIAL（商户证书序列号）：回调头带的是微信侧标识，两者通常不同");
      }
      if (publicKey && cert && !allowlist.some((value) => value.toUpperCase().startsWith("PUB_KEY_ID_"))) {
        warn("白名单里没有 PUB_KEY_ID_*：公钥签名的回调会被白名单拒掉");
      }
    } else {
      note("未配置 WECHAT_PAY_PLATFORM_SERIAL：只验签名，不校验回调头 serial（可接受）");
    }
    if (publicKey && !(process.env.WECHAT_PAY_PLATFORM_SERIAL || "").toUpperCase().includes("PUB_KEY_ID_")) {
      note(
        "未配公钥 ID：下单请求不会带 Wechatpay-Serial，微信继续用平台证书签名应答，" +
          "「应答使用公钥比例」会停在 0%（不影响回调入账，但商户号无法确认完成切换）",
      );
    }
    if (channel === "wechat") {
      const recognized = wechatNotifyKeys().map((key) => key.id || "（未识别到标识）");
      if (recognized.length > 0) {
        note(`代码识别到的验签密钥标识：${recognized.join("、")}（白名单按归一化后的值比对，冒号/大小写/前导零不影响）`);
      }
    }
  } else {
    for (const key of CHANNEL_PLAN[channel].envKeys) {
      if (process.env[key]) ok(`${key} 已配置`);
      else fail(`${CHANNEL_LABEL[channel]}：${key} 缺失`);
    }
  }

  const configured = liveChannelConfigured(channel);
  if (configured) {
    ok(`liveChannelConfigured(${channel}) = true，下单会走真实收款`);
  } else {
    fail(`${CHANNEL_LABEL[channel]}：liveChannelConfigured=false，下单会静默退回沙箱（用户以为付了钱，后台没有资金流转）`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const envFlag = args.indexOf("--env");
  const envPath = envFlag >= 0 ? args[envFlag + 1] : ".env";
  const channelFlag = args.indexOf("--channel");
  const requested =
    channelFlag >= 0
      ? args[channelFlag + 1]
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean)
      : [];

  console.log("支付通道上线预检（只读，不打印密钥内容）");
  console.log(`环境文件：${existsSync(envPath) ? envPath : `${envPath}（不存在，仅使用进程环境变量）`}`);
  loadEnvFile(envPath);

  const selected = (requested.length ? requested : [...PAYMENT_CHANNELS]) as PaymentChannel[];
  for (const channel of selected) {
    if (!(PAYMENT_CHANNELS as readonly string[]).includes(channel)) {
      console.error(`未知通道：${channel}（可选：${PAYMENT_CHANNELS.join(", ")}）`);
      process.exitCode = 2;
      return;
    }
  }

  console.log("\n[1] 全局开关");
  const live = process.env.LIVE_PAYMENTS === "1";
  if (live) ok("LIVE_PAYMENTS=1");
  else
    fail(
      `LIVE_PAYMENTS=${process.env.LIVE_PAYMENTS || "未设置"}：下单只会拿到沙箱意图，不可能真实收款（密钥齐了之后才打开）`,
    );

  const sandbox = process.env.PAYMENT_SANDBOX;
  const production = productionRuntime();
  if (sandbox === "1") {
    if (production) fail("PAYMENT_SANDBOX=1：生产环境会给钱包记入虚假充值，必须为 0");
    else warn("PAYMENT_SANDBOX=1：沙箱支付会给钱包记入虚假充值，服务器上不要开");
  } else if (sandbox === "0") {
    ok("PAYMENT_SANDBOX=0");
  } else if (production) {
    warn("PAYMENT_SANDBOX 未设置：生产下沙箱默认关闭（fail-closed），可显式写 0 更清晰");
  } else {
    note("PAYMENT_SANDBOX 未设置，非生产环境默认开启沙箱");
  }

  const publicUrl = (process.env.BIOGENIUS_PUBLIC_URL || "").trim();
  if (!publicUrl) {
    fail("BIOGENIUS_PUBLIC_URL 未设置：回调地址无法拼出，支付宝/微信下单会直接报错");
  } else if (!publicUrl.startsWith("https://")) {
    fail(`BIOGENIUS_PUBLIC_URL=${publicUrl}：必须是公网 HTTPS 地址，渠道服务器要能访问回调`);
  } else if (/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(publicUrl)) {
    fail(`BIOGENIUS_PUBLIC_URL=${publicUrl}：渠道服务器无法回调本机地址，必须是对外可访问的域名`);
  } else {
    ok(`BIOGENIUS_PUBLIC_URL=${publicUrl}`);
    note(`回调地址：${publicUrl.replace(/\/$/, "")}/api/payments/notify/{wechat|alipay}`);
  }

  if (configuredNotifySecret()) {
    ok("PAYMENT_NOTIFY_SECRET 已配置");
  } else if (production) {
    fail("PAYMENT_NOTIFY_SECRET 必须是独立的生产密钥");
  } else {
    warn("PAYMENT_NOTIFY_SECRET 未设置：真实通道不依赖它，但沙箱联调/本地验证会用到");
  }

  console.log("\n[2] 通道完整性");
  for (const channel of selected) {
    checkChannel(channel, requested.length > 0);
  }

  checkPem();

  console.log("\n结论");
  if (failures.length === 0) {
    console.log(
      live
        ? "  真实收款通道就绪：LIVE_PAYMENTS 已是 1，重启服务后即可真实收款，随后按 runbook 做 1 元真实验证。"
        : "  真实收款通道就绪：可以设置 LIVE_PAYMENTS=1 并重启服务，随后按 runbook 做 1 元真实验证。",
    );
    if (selected.some((channel) => channel === "wechat" || channel === "alipay")) {
      console.log("  提醒：文档 docs/payments-go-live-runbook.md 第 6 节列了逐项验证步骤。");
    }
  } else {
    console.log(`  尚不可用，共 ${failures.length} 项阻塞：`);
    for (const item of failures) console.log(`   - ${item}`);
    console.log("  阻塞解除前请保持 LIVE_PAYMENTS=0：下单会明确走沙箱，不会出现「付了钱不入账」。");
  }
  if (warnings.length > 0) {
    console.log(`  另有 ${warnings.length} 项警告（不阻塞）。`);
  }
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

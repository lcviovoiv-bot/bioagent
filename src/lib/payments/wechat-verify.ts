/**
 * 微信支付回调验签的密钥选择逻辑。
 *
 * 单独成模块的原因：回调验签需要「平台证书 + 微信支付公钥」并存（切换期间微信按比例
 * 用两种密钥中的任意一种签名），这里的解析与选择逻辑必须能被单测覆盖，而且不能牵扯
 * Prisma 之类的运行时依赖，运维自检脚本也要复用。
 */
import { createVerify, X509Certificate } from "crypto";
import { wrapPem } from "@/lib/payments/pem";

export type WechatPlatformKey = { id: string; pem: string };

/**
 * 密钥标识归一化。商户平台复制出来的序列号可能带冒号、大小写不一致，或者前导零多一个
 * 少一个（DER 里的正数 0B… 在有些地方会显示成 B…）。统一之后再比较，免得因为格式差异
 * 白名单把真实回调拒掉。
 */
export function wechatSerialKey(value: string) {
  const upper = value.replace(/:/g, "").trim().toUpperCase();
  return /^[0-9A-F]+$/.test(upper) ? upper.replace(/^0+/, "") : upper;
}

/** 微信侧密钥标识白名单（可选）。灰度期间平台证书与公钥并存，用逗号分隔即可固定多个。 */
export function wechatSerialAllowlist() {
  return (process.env.WECHAT_PAY_PLATFORM_SERIAL || "")
    .split(",")
    .map((value) => wechatSerialKey(value))
    .filter(Boolean);
}

/** 平台证书自带序列号，直接读证书，省掉一个必须同步维护的环境变量。 */
export function wechatCertSerial(pem: string) {
  try {
    return wechatSerialKey(new X509Certificate(pem).serialNumber);
  } catch {
    return "";
  }
}

/**
 * 回调验签可用的密钥集合。
 *
 * 平台证书 → 公钥模式切换是**按比例灰度**的（微信控制，7 天内从 0.1% 涨到 100%，
 * 见官方《如何从平台证书切换成微信支付公钥》），灰度期间同一商户号的回调可能由平台
 * 证书签名、也可能由微信支付公钥签名，所以两个都配、按回调头的 wechatpay-serial 挑
 * 对应的那把，才能保证任何一刻都验得过。
 *
 * 只配平台证书（尚未开始切换）同样可用。
 */
export function wechatNotifyKeys(): WechatPlatformKey[] {
  const keys: WechatPlatformKey[] = [];
  const publicKey = (process.env.WECHAT_PAY_PUBLIC_KEY || "").trim();
  if (publicKey) {
    const publicKeyId = wechatSerialAllowlist().find((value) => value.startsWith("PUB_KEY_ID_")) || "";
    keys.push({ id: publicKeyId, pem: wrapPem(publicKey, "PUBLIC KEY") });
  }
  const cert = (process.env.WECHAT_PAY_PLATFORM_CERT || "").trim();
  if (cert) {
    // 先归一化成合法 PEM 再读序列号：运维常把证书压成一行（甚至把标签里的空格也删掉）
    const certPem = wrapPem(cert, "PUBLIC KEY");
    keys.push({ id: wechatCertSerial(certPem), pem: certPem });
  }
  return keys;
}

export function verifyWechatSignature(pem: string, message: string, signature: string) {
  const verifier = createVerify("SHA256");
  verifier.update(message, "utf8");
  try {
    return verifier.verify(pem, signature, "base64");
  } catch {
    return false;
  }
}

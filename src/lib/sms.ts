import { createHash, randomInt, timingSafeEqual } from "crypto";
import { createHmac } from "crypto";
import { prisma } from "@/lib/db";
import { DEMO_LOGIN_PHONE, isValidPhone, normalizePhone } from "@/lib/auth";

export type SmsPurpose = "register" | "login" | "reset-password";

export class SmsError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "SmsError";
  }
}

const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

export function smsSandboxEnabled() {
  return process.env.SMS_SANDBOX !== "0";
}

export function smsRequired(purpose: SmsPurpose, phone: string) {
  // Registration and password recovery always prove phone ownership.
  // SMS_REQUIRED gates the SMS-login credential only. Password login does
  // not consult this function.
  if (purpose === "register" || purpose === "reset-password") return true;
  if (process.env.SMS_REQUIRED === "0") return false;
  const normalized = normalizePhone(phone);
  if (purpose === "login" && smsSandboxEnabled() && normalized === DEMO_LOGIN_PHONE) {
    return false;
  }
  return true;
}

export function hashSmsCode(phone: string, purpose: SmsPurpose, code: string) {
  return createHash("sha256").update(`${normalizePhone(phone)}|${purpose}|${code}`).digest("hex");
}

function generateCode() {
  if (smsSandboxEnabled() && process.env.SMS_FIXED_CODE) {
    return process.env.SMS_FIXED_CODE.replace(/\D/g, "").slice(0, 6).padStart(6, "0");
  }
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function smsProviderName() {
  return (process.env.SMS_PROVIDER || "sandbox").toLowerCase();
}

/**
 * True when delivery short-circuits locally instead of reaching an operator.
 * Both the explicit switch and the sandbox provider count: a deployment that
 * sets `SMS_SANDBOX=0` while leaving `SMS_PROVIDER=sandbox` still sends no
 * real SMS, so every caller must report it as sandbox instead of claiming a
 * message was delivered.
 */
export function smsSandboxDelivery() {
  return smsSandboxEnabled() || smsProviderName() === "sandbox";
}

function hmacHex(key: string | Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest("hex");
}

function sha256Hex(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function templateForPurpose(purpose: SmsPurpose) {
  const key =
    purpose === "register"
      ? "SMS_TENCENT_TEMPLATE_REGISTER"
      : purpose === "login"
        ? "SMS_TENCENT_TEMPLATE_LOGIN"
        : "SMS_TENCENT_TEMPLATE_RESET_PASSWORD";
  return process.env[key]?.trim() || "";
}

async function postTencentSms(phone: string, purpose: SmsPurpose, code: string) {
  const secretId = process.env.SMS_TENCENT_SECRET_ID?.trim();
  const secretKey = process.env.SMS_TENCENT_SECRET_KEY?.trim();
  const sdkAppId = process.env.SMS_TENCENT_SDK_APP_ID?.trim();
  const signName = process.env.SMS_TENCENT_SIGN_NAME?.trim();
  const templateId = templateForPurpose(purpose);
  if (!secretId || !secretKey || !sdkAppId || !signName || !templateId) {
    throw new SmsError(
      "腾讯云短信通道未完整配置：需要 SecretId、SecretKey、SDKAppId、签名和各用途模板 ID",
      503,
    );
  }

  const host = "sms.tencentcloudapi.com";
  const service = "sms";
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const payload = JSON.stringify({
    SmsSdkAppId: sdkAppId,
    SignName: signName,
    TemplateId: templateId,
    TemplateParamSet: [code],
    PhoneNumberSet: [`+86${phone}`],
  });
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host}\n`;
  const signedHeaders = "content-type;host";
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeaders,
    sha256Hex(payload),
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    "TC3-HMAC-SHA256",
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const secretDate = createHmac("sha256", `TC3${secretKey}`).update(date).digest();
  const secretService = createHmac("sha256", secretDate).update(service).digest();
  const secretSigning = createHmac("sha256", secretService).update("tc3_request").digest();
  const signature = hmacHex(secretSigning, stringToSign);
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json; charset=utf-8",
      Host: host,
      "X-TC-Action": "SendSms",
      "X-TC-Timestamp": String(timestamp),
      "X-TC-Version": "2021-01-11",
      "X-TC-Region": process.env.SMS_TENCENT_REGION?.trim() || "ap-guangzhou",
    },
    body: payload,
  });
  const result = (await res.json().catch(() => ({}))) as {
    Response?: { Error?: { Code?: string; Message?: string }; SendStatusSet?: Array<{ Code?: string }> };
  };
  const response = result.Response;
  const sendStatus = response?.SendStatusSet?.[0];
  if (!res.ok || response?.Error || sendStatus?.Code !== "Ok") {
    throw new SmsError(
      `腾讯云短信发送失败：${response?.Error?.Message || sendStatus?.Code || `HTTP ${res.status}`}`,
      502,
    );
  }
}

async function deliverCode(phone: string, purpose: SmsPurpose, code: string) {
  const provider = smsProviderName();
  if (smsSandboxDelivery()) {
    if (process.env.SMS_DEBUG === "1") {
      console.info(`[sms:sandbox] ${purpose} ${phone} code=${code}`);
    }
    const webhook = process.env.SMS_WEBHOOK_URL?.trim();
    if (webhook && provider === "webhook") {
      await postSmsWebhook(webhook, phone, purpose, code);
    }
    return;
  }
  if (provider === "webhook") {
    const webhook = process.env.SMS_WEBHOOK_URL?.trim();
    if (!webhook) {
      throw new SmsError("SMS 生产通道未配置：需要 SMS_WEBHOOK_URL", 503);
    }
    await postSmsWebhook(webhook, phone, purpose, code);
    return;
  }
  if (provider === "tencent") {
    await postTencentSms(phone, purpose, code);
    return;
  }
  throw new SmsError(
    `SMS 生产通道未配置：SMS_PROVIDER=${provider} 需要配置腾讯云、webhook，或改用 sandbox。不会假装已发运营商短信。`,
    503,
  );
}

async function postSmsWebhook(url: string, phone: string, purpose: SmsPurpose, code: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sms-secret": process.env.SMS_WEBHOOK_SECRET || "",
    },
    body: JSON.stringify({ phone, purpose, code }),
  });
  if (!res.ok) {
    throw new SmsError("短信网关发送失败", 502);
  }
}

export async function issueSmsCode(input: {
  phone: string;
  purpose: SmsPurpose;
}): Promise<{ expiresAt: Date; retryAfterSec: number; code?: string }> {
  const phone = normalizePhone(input.phone);
  if (!isValidPhone(phone)) throw new SmsError("请填写大陆 11 位手机号");
  const recent = await prisma.smsChallenge.findFirst({
    where: { phone, purpose: input.purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (recent && Date.now() - recent.createdAt.getTime() < RESEND_MS) {
    const retryAfterSec = Math.ceil((RESEND_MS - (Date.now() - recent.createdAt.getTime())) / 1000);
    throw new SmsError(`请 ${retryAfterSec} 秒后再获取验证码`, 429);
  }
  if (input.purpose === "register") {
    const exists = await prisma.user.findFirst({ where: { phone } });
    if (exists) throw new SmsError("该手机号已注册", 409);
  }
  if (input.purpose === "login" || input.purpose === "reset-password") {
    const exists = await prisma.user.findFirst({ where: { phone } });
    if (!exists) throw new SmsError("该手机号未注册", 404);
  }
  const code = generateCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  const challenge = await prisma.smsChallenge.create({
    data: {
      phone,
      purpose: input.purpose,
      codeHash: hashSmsCode(phone, input.purpose, code),
      expiresAt,
    },
  });
  try {
    await deliverCode(phone, input.purpose, code);
  } catch (error) {
    // A failed provider call must not leave a live challenge that blocks the
    // user from retrying for a minute while no code can be delivered.
    await prisma.smsChallenge.delete({ where: { id: challenge.id } });
    throw error;
  }
  return {
    expiresAt,
    retryAfterSec: Math.ceil(RESEND_MS / 1000),
    ...(smsSandboxDelivery() ? { code } : {}),
  };
}

export async function consumeSmsCode(input: {
  phone: string;
  purpose: SmsPurpose;
  code: string;
}) {
  const phone = normalizePhone(input.phone);
  const code = String(input.code || "").replace(/\s/g, "");
  if (!/^\d{4,8}$/.test(code)) throw new SmsError("请填写短信验证码");
  const row = await prisma.smsChallenge.findFirst({
    where: { phone, purpose: input.purpose },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!row || row.consumedAt) throw new SmsError("请先获取验证码");
  if (row.expiresAt.getTime() <= Date.now()) throw new SmsError("验证码已过期");
  if (row.attempts >= MAX_ATTEMPTS) throw new SmsError("验证码尝试次数过多，请重新获取", 429);
  const expected = Buffer.from(row.codeHash);
  const actual = Buffer.from(hashSmsCode(phone, input.purpose, code));
  const ok = expected.length === actual.length && timingSafeEqual(expected, actual);
  await prisma.$transaction(async (tx) => {
    // SQLite takes the write lock on this first statement. Both correct and
    // incorrect attempts are fenced against consumption, expiry and the limit.
    const changed = await tx.smsChallenge.updateMany({
      where: { id: row.id, codeHash: row.codeHash, consumedAt: null, attempts: { lt: MAX_ATTEMPTS }, expiresAt: { gt: new Date() } },
      data: { attempts: { increment: 1 } },
    });
    if (changed.count !== 1) throw new SmsError("验证码已失效，请重新获取");

    // A newer code may have been issued after the initial read. Recheck under
    // the write lock, including consumed challenges so old codes cannot revive.
    const latest = await tx.smsChallenge.findFirst({
      where: { phone, purpose: input.purpose },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (!latest || latest.id !== row.id || latest.consumedAt) throw new SmsError("验证码已失效，请重新获取");
    const acceptedAt = new Date();
    if (latest.expiresAt.getTime() <= acceptedAt.getTime()) throw new SmsError("验证码已过期");
    if (ok) await tx.smsChallenge.update({ where: { id: row.id }, data: { consumedAt: acceptedAt } });
  });
  if (!ok) throw new SmsError("验证码错误");
}

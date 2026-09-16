import { createHash, randomInt, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";
import { DEMO_LOGIN_PHONE, isValidPhone, normalizePhone } from "@/lib/auth";

export type SmsPurpose = "register" | "login";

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

async function deliverCode(phone: string, purpose: SmsPurpose, code: string) {
  const provider = smsProviderName();
  if (provider === "sandbox" || smsSandboxEnabled()) {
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
  throw new SmsError(
    `SMS 生产通道未配置：SMS_PROVIDER=${provider} 需要密钥或改用 sandbox/webhook。不会假装已发运营商短信。`,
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
  if (input.purpose === "login") {
    const exists = await prisma.user.findFirst({ where: { phone } });
    if (!exists) throw new SmsError("该手机号未注册", 404);
  }
  const code = generateCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await prisma.smsChallenge.create({
    data: {
      phone,
      purpose: input.purpose,
      codeHash: hashSmsCode(phone, input.purpose, code),
      expiresAt,
    },
  });
  await deliverCode(phone, input.purpose, code);
  return {
    expiresAt,
    retryAfterSec: Math.ceil(RESEND_MS / 1000),
    ...(smsSandboxEnabled() ? { code } : {}),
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
    where: { phone, purpose: input.purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!row) throw new SmsError("请先获取验证码");
  if (row.expiresAt.getTime() <= Date.now()) throw new SmsError("验证码已过期");
  if (row.attempts >= MAX_ATTEMPTS) throw new SmsError("验证码尝试次数过多，请重新获取", 429);
  const expected = Buffer.from(row.codeHash);
  const actual = Buffer.from(hashSmsCode(phone, input.purpose, code));
  const ok = expected.length === actual.length && timingSafeEqual(expected, actual);
  await prisma.smsChallenge.update({
    where: { id: row.id },
    data: { attempts: { increment: 1 }, consumedAt: ok ? new Date() : undefined },
  });
  if (!ok) throw new SmsError("验证码错误");
}

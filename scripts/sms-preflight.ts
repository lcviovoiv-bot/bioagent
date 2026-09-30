/**
 * Tencent Cloud SMS preflight.
 *
 * Answers one question: is this deployment actually able to deliver a real SMS
 * right now? The app fails closed when the channel is misconfigured, so a
 * half-configured rollout sends nothing and blocks registration, login and
 * password recovery. Run this before (and after) flipping a deployment from the
 * sandbox to the live operator channel.
 *
 * It is read-only unless `--send <phone>` is passed, and it never prints secret
 * values — only whether they are present.
 *
 * Usage (from the app directory, `.env` is read automatically):
 *   npx tsx scripts/sms-preflight.ts
 *   npx tsx scripts/sms-preflight.ts --env /opt/biogenius/app/.env
 *   npx tsx scripts/sms-preflight.ts --send 13800138000
 */
import { createHash, createHmac, randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

type Json = Record<string, unknown>;

const TEMPLATE_KEYS = [
  ["register", "SMS_TENCENT_TEMPLATE_REGISTER"],
  ["login", "SMS_TENCENT_TEMPLATE_LOGIN"],
  ["reset-password", "SMS_TENCENT_TEMPLATE_RESET_PASSWORD"],
] as const;

const failures: string[] = [];

function statusLabel(code: unknown) {
  switch (code) {
    case -1:
      return "无审核结果（国内签名此时通常处于运营商报备中，不可用于发送）";
    case 0:
      return "审核通过";
    case 1:
      return "审核中";
    case 2:
      return "审核不通过";
    default:
      return `未知状态 ${JSON.stringify(code)}`;
  }
}

function ok(message: string) {
  console.log(`  OK   ${message}`);
}

function fail(message: string) {
  failures.push(message);
  console.log(`  FAIL ${message}`);
}

function warn(message: string) {
  console.log(`  WARN ${message}`);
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

function hmac(key: Buffer | string, message: string) {
  return createHmac("sha256", key).update(message).digest();
}

function sha256Hex(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

/** TC3-HMAC-SHA256 request against any Tencent Cloud API 3.0 endpoint. */
async function call(
  service: string,
  action: string,
  version: string,
  payload: Json,
  region: string,
  secretId: string,
  secretKey: string,
): Promise<Json> {
  const host = `${service}.tencentcloudapi.com`;
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const body = JSON.stringify(payload);
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${host}\n`;
  const signedHeaders = "content-type;host";
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeaders,
    sha256Hex(body),
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    "TC3-HMAC-SHA256",
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const secretDate = hmac(`TC3${secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, "tc3_request");
  const signature = createHmac("sha256", secretSigning).update(stringToSign).digest("hex");
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json; charset=utf-8",
      Host: host,
      "X-TC-Action": action,
      "X-TC-Timestamp": String(timestamp),
      "X-TC-Version": version,
      "X-TC-Region": region,
    },
    body,
  });
  const parsed = (await res.json().catch(() => ({}))) as { Response?: Json };
  const response = parsed.Response ?? {};
  const error = response.Error as { Code?: string; Message?: string } | undefined;
  if (!res.ok || error) {
    throw new Error(
      `${service}.${action} 调用失败：${error?.Code || `HTTP ${res.status}`} ${error?.Message || ""}`.trim(),
    );
  }
  return response;
}

function maskPhone(phone: string) {
  return phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : phone;
}

async function main() {
  const args = process.argv.slice(2);
  const envFlag = args.indexOf("--env");
  const envPath = envFlag >= 0 ? args[envFlag + 1] : ".env";
  const sendFlag = args.indexOf("--send");
  const sendTo = sendFlag >= 0 ? (args[sendFlag + 1] || "").replace(/\D/g, "") : "";

  console.log("腾讯云短信通道预检");
  console.log(`环境文件：${existsSync(envPath) ? envPath : `${envPath}（不存在，仅使用进程环境变量）`}`);
  loadEnvFile(envPath);

  const provider = (process.env.SMS_PROVIDER || "sandbox").toLowerCase();
  const sandbox = process.env.SMS_SANDBOX !== "0";
  const region = process.env.SMS_TENCENT_REGION?.trim() || "ap-guangzhou";
  const secretId = process.env.SMS_TENCENT_SECRET_ID?.trim() || "";
  const secretKey = process.env.SMS_TENCENT_SECRET_KEY?.trim() || "";
  const sdkAppId = process.env.SMS_TENCENT_SDK_APP_ID?.trim() || "";
  const signName = process.env.SMS_TENCENT_SIGN_NAME?.trim() || "";
  const templateIds = TEMPLATE_KEYS.map(([purpose, key]) => ({
    purpose,
    key,
    id: process.env[key]?.trim() || "",
  }));

  console.log("\n[1] 部署开关");
  if (provider === "tencent") ok('SMS_PROVIDER="tencent"');
  else fail(`SMS_PROVIDER=${provider}，生产环境应为 tencent`);
  if (sandbox) fail("SMS_SANDBOX=1，短信不会真正下发（注册、登录、找回密码只能使用页面回显的沙箱验证码）");
  else ok("SMS_SANDBOX=0");
  if (provider === "sandbox") fail("SMS_PROVIDER=sandbox 时无论 SMS_SANDBOX 取值都不会真实下发");
  if (region) ok(`地域 ${region}`);

  console.log("\n[2] 凭据完整性（只检查是否存在，不输出内容）");
  for (const [label, value] of [
    ["SMS_TENCENT_SECRET_ID", secretId],
    ["SMS_TENCENT_SECRET_KEY", secretKey],
    ["SMS_TENCENT_SDK_APP_ID", sdkAppId],
    ["SMS_TENCENT_SIGN_NAME", signName],
  ] as const) {
    if (value) ok(`${label} 已配置`);
    else fail(`${label} 缺失`);
  }
  for (const { purpose, key, id } of templateIds) {
    if (id) ok(`${key}=${id}（${purpose}）`);
    else fail(`${key} 缺失（${purpose} 用途无模板）`);
  }
  if (!secretId || !secretKey) {
    report();
    return;
  }

  console.log("\n[3] 凭据与账号");
  try {
    const identity = await call("sts", "GetCallerIdentity", "2018-08-13", {}, region, secretId, secretKey);
    ok(`调用身份有效：类型 ${identity.Type}，主账号 ${identity.AccountId}，子账号 ${identity.UserId}`);
  } catch (error) {
    fail((error as Error).message);
    report();
    return;
  }

  console.log("\n[4] 签名可用性");
  let signUsable = false;
  try {
    const signs = await call(
      "sms",
      "DescribeSmsSignList",
      "2021-01-11",
      { SignIdSet: [], International: 0 },
      region,
      secretId,
      secretKey,
    );
    const list = (signs.DescribeSignListStatusSet as Array<Json>) || [];
    if (!signName) {
      warn("未配置 SMS_TENCENT_SIGN_NAME，跳过签名核对");
    } else {
      const matched = list.find((item) => item.SignName === signName);
      if (!matched) {
        fail(`账号下没有签名「${signName}」，可用签名：${list.map((s) => String(s.SignName)).join("、") || "无"}`);
      } else {
        const label = statusLabel(matched.StatusCode);
        if (matched.StatusCode === 0) {
          signUsable = true;
          ok(`签名「${signName}」（ID ${matched.SignId}）：${label}`);
        } else {
          fail(`签名「${signName}」（ID ${matched.SignId}）：${label}`);
        }
      }
    }
  } catch (error) {
    fail((error as Error).message);
  }

  console.log("\n[5] 模板可用性");
  const requestedIds = templateIds.map((t) => t.id).filter(Boolean);
  let templatesUsable = requestedIds.length === templateIds.length;
  if (requestedIds.length) {
    try {
      const templates = await call(
        "sms",
        "DescribeSmsTemplateList",
        "2021-01-11",
        { TemplateIdSet: requestedIds.map((id) => Number(id)), International: 0 },
        region,
        secretId,
        secretKey,
      );
      const list = (templates.DescribeTemplateStatusSet as Array<Json>) || [];
      for (const { purpose, id } of templateIds) {
        if (!id) continue;
        const matched = list.find((item) => String(item.TemplateId) === id);
        if (!matched) {
          templatesUsable = false;
          fail(`模板 ${id}（${purpose}）在账号下不存在`);
          continue;
        }
        const label = statusLabel(matched.StatusCode);
        if (matched.StatusCode === 0) {
          ok(`模板 ${id}（${purpose}）${matched.TemplateName}：${label}`);
        } else {
          templatesUsable = false;
          fail(`模板 ${id}（${purpose}）${matched.TemplateName}：${label}`);
        }
      }
    } catch (error) {
      templatesUsable = false;
      fail((error as Error).message);
    }
  } else {
    fail("没有可核对的模板 ID");
  }

  const ready = failures.length === 0 && signUsable && templatesUsable;

  if (ready && sendTo) {
    console.log(`\n[6] 真实发送测试到 ${maskPhone(sendTo)}`);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    try {
      const result = await call(
        "sms",
        "SendSms",
        "2021-01-11",
        {
          PhoneNumberSet: [`+86${sendTo}`],
          SmsSdkAppId: sdkAppId,
          SignName: signName,
          TemplateId: templateIds.find((t) => t.purpose === "register")?.id,
          TemplateParamSet: [code],
        },
        region,
        secretId,
        secretKey,
      );
      const status = ((result.SendStatusSet as Array<Json>) || [])[0] || {};
      if (status.Code === "Ok") {
        ok(`下发成功：流水号 ${status.SerialNo}，手机号 ${maskPhone(String(status.PhoneNumber || sendTo))}`);
      } else {
        fail(`下发失败：${status.Code} ${status.Message}`);
      }
    } catch (error) {
      fail((error as Error).message);
    }
  }

  report();

  function report() {
    console.log("\n结论");
    if (failures.length === 0) {
      console.log("  生产短信通道就绪：可以设置 SMS_SANDBOX=0 并重启服务。");
    } else {
      console.log(`  尚不可用，共 ${failures.length} 项阻塞：`);
      for (const item of failures) console.log(`   - ${item}`);
      console.log("  在阻塞解除前请保持 SMS_SANDBOX=1，页面会回显沙箱验证码，用户仍可完成注册与找回密码。");
    }
    process.exitCode = failures.length === 0 ? 0 : 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

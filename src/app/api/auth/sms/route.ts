import { NextResponse } from "next/server";
import { SmsError, issueSmsCode, smsRequired, type SmsPurpose } from "@/lib/sms";

/** Normalise the purpose used by the public SMS policy probe. */
function parsePurpose(raw: string | null): SmsPurpose {
  if (raw === "register" || raw === "reset-password") return raw;
  return "login";
}

/**
 * Policy probe. The login page asks this before rendering, so a password
 * sign-in can hide the SMS row entirely when the deployment does not require a
 * code (sandbox demo account, or SMS_REQUIRED=0). It reports policy only — it
 * never reveals whether a phone is registered, and it never issues a code.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const purpose = parsePurpose(url.searchParams.get("purpose"));
  const phone = url.searchParams.get("phone") || "";
  return NextResponse.json({
    required: smsRequired(purpose, phone),
    sandbox: process.env.SMS_SANDBOX !== "0",
  });
}

export async function POST(req: Request) {
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as { phone?: string; purpose?: string };
  const purpose =
    body.purpose === "login"
      ? "login"
      : body.purpose === "register"
        ? "register"
        : body.purpose === "reset-password"
          ? "reset-password"
          : "";
  if (!purpose) {
    return NextResponse.json({ error: "purpose 须为 register、login 或 reset-password" }, { status: 400 });
  }
  try {
    const issued = await issueSmsCode({ phone: body.phone || "", purpose: purpose as SmsPurpose });
    return NextResponse.json({
      ok: true,
      expiresAt: issued.expiresAt.toISOString(),
      retryAfterSec: issued.retryAfterSec,
      sandbox: process.env.SMS_SANDBOX !== "0",
    });
  } catch (e) {
    if (e instanceof SmsError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}

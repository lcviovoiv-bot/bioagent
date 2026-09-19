import { NextResponse } from "next/server";
import { SmsError, issueSmsCode, type SmsPurpose } from "@/lib/sms";

export async function POST(req: Request) {
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as { phone?: string; purpose?: string };
  const purpose = body.purpose === "login" ? "login" : body.purpose === "register" ? "register" : "";
  if (!purpose) return NextResponse.json({ error: "purpose 须为 register 或 login" }, { status: 400 });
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

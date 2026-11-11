import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookie, createUserSession, productionDemoUser } from "@/lib/auth";
import { newId } from "@/lib/ids";

export const runtime = "nodejs";

type GoogleProfile = { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };

export async function GET(request: NextRequest) {
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://bioagent.cloud";
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return NextResponse.redirect(new URL("/login?google_error=not_configured", origin));

  const state = request.nextUrl.searchParams.get("state") || "";
  const cookieState = request.cookies.get("google_oauth_state")?.value || "";
  if (!state || !cookieState || state !== cookieState) {
    return NextResponse.redirect(new URL("/login?google_error=state", origin));
  }
  const code = request.nextUrl.searchParams.get("code") || "";
  if (!code) return NextResponse.redirect(new URL("/login?google_error=denied", origin));

  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim() || origin + "/api/auth/google/callback";
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  if (!tokenResponse.ok) return NextResponse.redirect(new URL("/login?google_error=exchange", origin));
  const tokens = (await tokenResponse.json().catch(() => ({}))) as { access_token?: string };
  if (!tokens.access_token) return NextResponse.redirect(new URL("/login?google_error=exchange", request.url));

  const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    cache: "no-store",
  });
  if (!profileResponse.ok) return NextResponse.redirect(new URL("/login?google_error=profile", origin));
  const profile = (await profileResponse.json().catch(() => ({}))) as GoogleProfile;
  const email = (profile.email || "").trim().toLowerCase();
  if (!profile.sub || !email || profile.email_verified === false) {
    return NextResponse.redirect(new URL("/login?google_error=email", origin));
  }

  let user = await prisma.user.findFirst({ where: { email } });
  if (user && productionDemoUser(user)) return NextResponse.redirect(new URL("/login?google_error=denied", origin));
  if (!user) {
    user = await prisma.user.create({
      data: {
        id: newId("user"),
        nickname: profile.name?.trim().slice(0, 80) || email.split("@")[0] || "研究者",
        avatar: profile.picture || "",
        orgName: "未填写单位",
        phone: `google:${profile.sub.slice(0, 40)}`,
        email,
        passwordHash: "",
        wallet: { create: { availableFen: 5000, frozenFen: 0 } },
        projects: { create: { name: "默认项目" } },
      },
    });
  }

  const token = await createUserSession(user.id);
  const response = NextResponse.redirect(new URL("/new", origin));
  attachSessionCookie(response, token);
  response.cookies.set("google_oauth_state", "", { maxAge: 0, path: "/" });
  return response;
}

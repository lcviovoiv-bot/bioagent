import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import {
  hashPassword,
  isValidPhone,
  issueToken,
  normalizePhone,
  publicUser,
  verifyPassword,
} from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    nickname?: string;
    phone?: string;
    password?: string;
    orgName?: string;
    department?: string;
    contactName?: string;
  };

  const nickname = (body.nickname || "").trim();
  const phone = normalizePhone(body.phone || "");
  const password = body.password || "";
  const orgName = (body.orgName || "").trim();
  const department = (body.department || "").trim();
  const contactName = (body.contactName || nickname).trim();

  if (!nickname) {
    return NextResponse.json({ error: "请填写昵称" }, { status: 400 });
  }
  if (!isValidPhone(phone)) {
    return NextResponse.json({ error: "请填写正确的 11 位手机号" }, { status: 400 });
  }
  if (password.length < 6) {
    return NextResponse.json({ error: "密码至少 6 位" }, { status: 400 });
  }

  const taken = await prisma.user.findFirst({ where: { phone } });
  if (taken) {
    return NextResponse.json({ error: "该手机号已注册" }, { status: 409 });
  }

  const user = await prisma.user.create({
    data: {
      id: `user-${nanoid(10)}`,
      nickname,
      phone,
      passwordHash: hashPassword(password),
      orgName,
      department,
      contactName: contactName || nickname,
      taxNo: "",
      avatar: "",
    },
  });

  const token = issueToken(user.id);
  return NextResponse.json(
    {
      ok: true,
      token,
      userId: user.id,
      user: publicUser(user),
    },
    { status: 201 },
  );
}

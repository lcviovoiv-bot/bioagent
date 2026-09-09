import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOpsWrite } from "@/lib/ops-auth";

function serializeUserListItem(row: {
  id: string;
  nickname: string;
  orgName: string;
  department: string;
  contactName: string;
  phone: string;
  taxNo: string;
  createdAt: Date;
  _count: { orders: number; addresses: number };
}) {
  return {
    id: row.id,
    nickname: row.nickname,
    orgName: row.orgName,
    department: row.department,
    contactName: row.contactName,
    phone: row.phone,
    taxNo: row.taxNo,
    orderCount: row._count.orders,
    addressCount: row._count.addresses,
    createdAt: row.createdAt,
  };
}

/** List users; optional `q` searches nickname / org / phone / contact / id. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  const takeRaw = Number(req.nextUrl.searchParams.get("limit") || "100");
  const take = Number.isFinite(takeRaw) ? Math.min(Math.max(takeRaw, 1), 200) : 100;

  const where = q
    ? {
        OR: [
          { nickname: { contains: q } },
          { orgName: { contains: q } },
          { phone: { contains: q } },
          { contactName: { contains: q } },
          { department: { contains: q } },
          { id: { contains: q } },
        ],
      }
    : undefined;

  const rows = await prisma.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    include: {
      _count: { select: { orders: true, addresses: true } },
    },
  });

  return NextResponse.json({
    items: rows.map(serializeUserListItem),
    q,
    total: rows.length,
  });
}

type CreateBody = {
  id?: string;
  nickname?: string;
  orgName?: string;
  department?: string;
  contactName?: string;
  phone?: string;
  taxNo?: string;
  avatar?: string;
};

/** Create a user (demo / ops). Accepts PATCH or POST. */
async function createUser(req: NextRequest) {
  const auth = await requireOpsWrite(req, "users");
  if ("error" in auth) return auth.error;

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const nickname = (body.nickname || "").trim();
  if (!nickname) {
    return NextResponse.json({ error: "nickname required" }, { status: 400 });
  }

  const id = (body.id || "").trim() || `user-${Date.now().toString(36)}`;
  const existing = await prisma.user.findUnique({ where: { id } });
  if (existing) {
    return NextResponse.json({ error: "user id already exists" }, { status: 409 });
  }

  const row = await prisma.user.create({
    data: {
      id,
      nickname,
      orgName: (body.orgName || "").trim(),
      department: (body.department || "").trim(),
      contactName: (body.contactName || nickname).trim(),
      phone: (body.phone || "").trim(),
      taxNo: (body.taxNo || "").trim(),
      avatar: (body.avatar || "").trim(),
    },
    include: {
      _count: { select: { orders: true, addresses: true } },
    },
  });

  return NextResponse.json(serializeUserListItem(row), { status: 201 });
}

export async function PATCH(req: NextRequest) {
  return createUser(req);
}

export async function POST(req: NextRequest) {
  return createUser(req);
}

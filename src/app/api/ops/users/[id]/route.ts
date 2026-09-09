import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { displayStatus, yuanLabel } from "@/lib/format";
import { requireOpsWrite } from "@/lib/ops-auth";

function serializeAddress(a: {
  id: string;
  label: string;
  receiver: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
  isDefault: boolean;
  coldChain: boolean;
  hazardNote: string;
}) {
  return {
    id: a.id,
    label: a.label,
    receiver: a.receiver,
    phone: a.phone,
    province: a.province,
    city: a.city,
    district: a.district,
    detail: a.detail,
    isDefault: a.isDefault,
    coldChain: a.coldChain,
    hazardNote: a.hazardNote,
    fullAddress: `${a.province}${a.city}${a.district}${a.detail}`,
  };
}

function serializeOrder(o: {
  id: string;
  kind: string;
  status: string;
  totalFen: number;
  createdAt: Date;
  items: { name: string }[];
}) {
  return {
    id: o.id,
    kind: o.kind,
    status: o.status,
    statusLabel: displayStatus(o),
    total: yuanLabel(o.totalFen),
    totalFen: o.totalFen,
    createdAt: o.createdAt,
    items: o.items.map((i) => ({ name: i.name })),
  };
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      addresses: { orderBy: [{ isDefault: "desc" }, { id: "asc" }] },
      orders: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { items: { select: { name: true }, take: 3 } },
      },
      _count: { select: { orders: true, addresses: true, quotes: true } },
    },
  });

  if (!user) {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: user.id,
    nickname: user.nickname,
    avatar: user.avatar,
    orgName: user.orgName,
    department: user.department,
    contactName: user.contactName,
    phone: user.phone,
    taxNo: user.taxNo,
    createdAt: user.createdAt,
    orderCount: user._count.orders,
    addressCount: user._count.addresses,
    quoteCount: user._count.quotes,
    addresses: user.addresses.map(serializeAddress),
    recentOrders: user.orders.map(serializeOrder),
  });
}

type PatchBody = {
  nickname?: string;
  orgName?: string;
  department?: string;
  contactName?: string;
  phone?: string;
  taxNo?: string;
  avatar?: string;
};

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOpsWrite(req, "users");
  if ("error" in auth) return auth.error;

  const { id } = await ctx.params;
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const data: PatchBody = {};
  if (typeof body.nickname === "string") data.nickname = body.nickname.trim();
  if (typeof body.orgName === "string") data.orgName = body.orgName.trim();
  if (typeof body.department === "string") data.department = body.department.trim();
  if (typeof body.contactName === "string") data.contactName = body.contactName.trim();
  if (typeof body.phone === "string") data.phone = body.phone.trim();
  if (typeof body.taxNo === "string") data.taxNo = body.taxNo.trim();
  if (typeof body.avatar === "string") data.avatar = body.avatar.trim();

  if (data.nickname !== undefined && !data.nickname) {
    return NextResponse.json({ error: "nickname required" }, { status: 400 });
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "no fields to update" }, { status: 400 });
  }

  const user = await prisma.user.update({
    where: { id },
    data,
    include: {
      addresses: { orderBy: [{ isDefault: "desc" }, { id: "asc" }] },
      orders: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { items: { select: { name: true }, take: 3 } },
      },
      _count: { select: { orders: true, addresses: true, quotes: true } },
    },
  });

  return NextResponse.json({
    id: user.id,
    nickname: user.nickname,
    avatar: user.avatar,
    orgName: user.orgName,
    department: user.department,
    contactName: user.contactName,
    phone: user.phone,
    taxNo: user.taxNo,
    createdAt: user.createdAt,
    orderCount: user._count.orders,
    addressCount: user._count.addresses,
    quoteCount: user._count.quotes,
    addresses: user.addresses.map(serializeAddress),
    recentOrders: user.orders.map(serializeOrder),
  });
}

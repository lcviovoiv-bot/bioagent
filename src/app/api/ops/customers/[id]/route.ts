import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { lookupWalletByPhone } from "@/lib/control/billing";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { getCustomerDetail } from "@/lib/ops/customers";
import { recordOpsRead } from "@/lib/ops/read-audit";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const detail = await getCustomerDetail(id);
  if (!detail) return NextResponse.json({ error: "客户不存在" }, { status: 404 });

  if (walletAuthority() === "control") {
    try {
      const remote = await lookupWalletByPhone(detail.user.phone);
      if (remote) {
        detail.user = {
          ...detail.user,
          wallet: detail.user.wallet
            ? {
                ...detail.user.wallet,
                availableFen: remote.wallet.availableFen,
                frozenFen: remote.wallet.frozenFen,
              }
            : {
                id: "",
                userId: detail.user.id,
                availableFen: remote.wallet.availableFen,
                frozenFen: remote.wallet.frozenFen,
                updatedAt: new Date(),
              },
        };
        detail.ledger = remote.ledger.map((row) => ({
          id: row.id,
          userId: detail.user.id,
          billId: null,
          kind: row.kind,
          amountFen: row.amountFen,
          availableAfterFen: row.availableAfterFen,
          frozenAfterFen: row.frozenAfterFen,
          note: row.note,
          createdAt: new Date(row.createdAt),
        }));
      }
    } catch {
      // Read stays on Prisma when the control plane is unreachable. Writes do not.
    }
  }

  // The detail payload carries the customer's phone, wallet, payments and
  // bills. Attribute the read by id and row counts only — the note must not
  // become a second copy of the PII it is auditing.
  await recordOpsRead({
    adminUserId: gate.admin.id,
    action: "ops.customer.read",
    targetUserId: detail.user.id,
    note: `customerId=${id}; ledger=${detail.ledger.length}; payments=${detail.payments.length}; rechargeOrders=${detail.rechargeOrders.length}; bills=${detail.bills.length}; jobs=${detail.recentJobs.length}`,
    context: { customerId: id },
  });

  return NextResponse.json({
    ...detail,
    admin: gate.admin.username,
  });
}

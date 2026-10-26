// 一次性补账脚本：手动入账已确认支付成功但回调未落库的订单。
// 用法：在项目根目录运行，需能访问 prisma/dev.db。
// 严格模拟 notify.ts 的 creditVerifiedNotify 入账语义：
//   1. 校验订单存在且 pending
//   2. rechargeInTx（钱包 availableFen += amountFen + walletLedger + rechargeOrder）
//   3. PaymentOrder.status -> paid, paidAt, providerOrderId, note
import { prisma } from "../src/lib/db";
import { rechargeInTx } from "../src/lib/billing/wallet";

const ORDER_ID = process.env.ORDER_ID || "";
const PROVIDER_ORDER_ID = process.env.PROVIDER_ORDER_ID || ""; // 微信 transaction_id

async function main() {
  if (!ORDER_ID) throw new Error("缺少 ORDER_ID");
  if (!PROVIDER_ORDER_ID) throw new Error("缺少 PROVIDER_ORDER_ID（微信 transaction_id）");

  const order = await prisma.paymentOrder.findUnique({ where: { id: ORDER_ID } });
  if (!order) throw new Error(`订单不存在: ${ORDER_ID}`);
  console.log(`订单: ${order.id} userId=${order.userId} amountFen=${order.amountFen} status=${order.status}`);

  if (order.status === "paid") {
    console.log("订单已是 paid，跳过（幂等）");
    return;
  }
  if (order.status !== "pending") {
    throw new Error(`订单状态异常: ${order.status}，拒绝入账`);
  }

  const result = await prisma.$transaction(async (tx) => {
    const wallet = await rechargeInTx(tx, order.userId, order.amountFen, `微信支付 notify 验签入账（人工对账补偿）· 微信支付`);
    const paid = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "paid",
        paidAt: new Date(),
        providerOrderId: PROVIDER_ORDER_ID,
        note: `微信支付 notify 验签入账（人工对账补偿）· 微信支付`,
      },
    });
    return { wallet, paid };
  });

  console.log(`入账成功: wallet.availableFen=${result.wallet.availableFen}`);
  console.log(`订单已置为 paid, providerOrderId=${result.paid.providerOrderId}`);
}

main()
  .then(() => {
    console.log("补账完成");
    process.exit(0);
  })
  .catch((e) => {
    console.error("补账失败:", e.message);
    process.exit(1);
  });

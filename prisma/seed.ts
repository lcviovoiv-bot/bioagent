import { PrismaClient } from "@prisma/client";
import { DEMO_LOGIN_PASSWORD, DEMO_USER_ID, hashPassword } from "../src/lib/auth";

const prisma = new PrismaClient();

async function main() {
  const user = await prisma.user.upsert({
    where: { id: DEMO_USER_ID },
    update: {},
    create: {
      id: DEMO_USER_ID,
      nickname: "林研",
      orgName: "中南大学生命科学学院",
      department: "生物信息学",
      contactName: "林研",
      phone: "13800138000",
      passwordHash: hashPassword(DEMO_LOGIN_PASSWORD),
    },
  });
  await prisma.userWallet.upsert({
    where: { userId: user.id },
    update: { availableFen: 20000, frozenFen: 0 },
    create: { userId: user.id, availableFen: 20000, frozenFen: 0 },
  });
  await prisma.walletLedger.create({
    data: {
      userId: user.id,
      kind: "recharge",
      amountFen: 20000,
      availableAfterFen: 20000,
      frozenAfterFen: 0,
      note: "演示充值 200 积分",
    },
  });
  await prisma.project.create({
    data: { userId: user.id, name: "演示项目 · 小鼠 RNA-Seq" },
  });
  await prisma.adminUser.upsert({
    where: { username: "admin" },
    update: {},
    create: { username: "admin", passwordHash: hashPassword("admin123"), role: "super" },
  });
  console.log("seeded", user.phone, "wallet 200 credits");
}

main()
  .finally(() => prisma.$disconnect());

import { PrismaClient } from "@prisma/client";
import { DEMO_LOGIN_PASSWORD, DEMO_LOGIN_PHONE, DEMO_SEED_AVAILABLE_FEN, DEMO_USER_ID, hashPassword } from "../src/lib/auth";
import { recharge } from "../src/lib/billing/wallet";
import { upsertInvoiceProfile } from "../src/lib/billing/invoice";
import { seedOfficialSkills } from "../src/lib/skills/service";

const prisma = new PrismaClient();

async function main() {
  // 官方技能目录与演示用户无关，必须最先 seed：钱包只读环境下 `recharge`
  // 会抛 PrismaWalletReadOnlyError，把技能 upsert 放在它后面就永远跑不到，
  // 于是站点上「官方技能 0 条」，而 seed 的失败只表现为退出码非 0。
  const officialSkills = await seedOfficialSkills();
  const user = await prisma.user.upsert({
    where: { id: DEMO_USER_ID },
    update: {
      phone: "13800138000",
      passwordHash: hashPassword(DEMO_LOGIN_PASSWORD),
      nickname: "林研",
    },
    create: {
      id: DEMO_USER_ID,
      nickname: "林研",
      orgName: "中南大学生命科学学院",
      department: "生物信息学",
      contactName: "林研",
      phone: DEMO_LOGIN_PHONE,
      passwordHash: hashPassword(DEMO_LOGIN_PASSWORD),
    },
  });
  await prisma.userWallet.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id, availableFen: 0, frozenFen: 0 },
  });
  const rechargeCount = await prisma.rechargeOrder.count({ where: { userId: user.id } });
  if (rechargeCount === 0) {
    try {
      await recharge(user.id, DEMO_SEED_AVAILABLE_FEN, "演示充值 200 积分");
    } catch (error) {
      // 只读钱包（CI / 本地测试库）下这是预期的：演示充值跳过即可，不能让
      // 整个 seed 失败——否则后面的管理员、项目、技能都不会被写入。
      if (!(error instanceof Error) || error.name !== "PrismaWalletReadOnlyError") throw error;
    }
  }
  const profileCount = await prisma.invoiceProfile.count({ where: { userId: user.id } });
  if (profileCount === 0) {
    await upsertInvoiceProfile(user.id, {
      title: "中南大学生命科学学院",
      taxId: "12430000444920070C",
      invoiceType: "vat_normal",
      companyAddress: "湖南省长沙市岳麓区麓山南路932号",
      companyPhone: "0731-88888888",
      bankName: "中国银行长沙岳麓支行",
      bankAccount: "6228480400000000001",
      email: "linyan@csu.edu.cn",
      isDefault: true,
    });
  }
  const projectCount = await prisma.project.count({ where: { userId: user.id } });
  if (projectCount === 0) {
    await prisma.project.create({
      data: { userId: user.id, name: "演示项目 · 小鼠 RNA-Seq" },
    });
  }
  await prisma.adminUser.upsert({
    where: { username: "admin" },
    update: {},
    create: { username: "admin", passwordHash: hashPassword("admin123"), role: "super" },
  });
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: user.id } });
  // 官方技能目录已在 main 开头 upsert（按 (scope, slug)，重复跑计数不变）。
  console.log("seeded", user.phone, "wallet", wallet.availableFen, "fen", "official-skills", officialSkills);
}

main().finally(() => prisma.$disconnect());

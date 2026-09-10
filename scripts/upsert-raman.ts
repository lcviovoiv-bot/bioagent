import { PrismaClient } from "@prisma/client";

const p = new PrismaClient();

async function main() {
  await p.testService.upsert({
    where: { id: "t-raman" },
    create: {
      id: "t-raman",
      code: "TS-RAMAN",
      name: "拉曼光谱（Raman）",
      method: "拉曼光谱；可选表面增强 / mapping",
      sampleReq: "粉末/液体/块体薄膜/纤维/半固体；表面增强需匹配纳米金属",
      turnaroundDays: 5,
      reportType: "谱图与数据点报告",
      priceFen: 18000,
      description: "常规/表面增强/云现场；单点或 mapping。基础价按样，增强与面扫另计。",
    },
    update: {
      code: "TS-RAMAN",
      name: "拉曼光谱（Raman）",
      method: "拉曼光谱；可选表面增强 / mapping",
      sampleReq: "粉末/液体/块体薄膜/纤维/半固体；表面增强需匹配纳米金属",
      turnaroundDays: 5,
      reportType: "谱图与数据点报告",
      priceFen: 18000,
      description: "常规/表面增强/云现场；单点或 mapping。基础价按样，增强与面扫另计。",
    },
  });
  console.log("upserted t-raman");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await p.$disconnect();
  });

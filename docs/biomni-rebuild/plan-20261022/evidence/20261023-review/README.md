# WB212隔离负例

`repro-exact.ts.txt`（复制到临时环境时去掉.txt）和`setup.sql`只针对合成临时SQLite。源码取GitHub contents API pinned `c81c64582d7f20763271546df2461717fc306ee5:src/lib/organizations/usage.ts`，导出为`usage-exact-pinned.ts`，SHA256为63593920629ba98b8e2bb675dce60c664cd98f788fcbe6114031f489c2f7b396。

在临时目录创建新数据库并执行setup.sql，设置明确DATABASE_URL，再使用已有tsx及应用tsconfig导入精确源码。脚本内路径是本轮隔离环境，复用时必须替换为自己的新临时目录，不指向共享DB。Prisma模型使用现有私有客户端；源码中的@/lib/db仍在首次动态导入前绑定临时URL。

结果exit0：result=accepted，sameReservation=true，Job已更新为cpus999/memMb999999。原始首次预留为1/512。说明仍有缺陷，不能把exit0理解为产品验收成功。数据库与node_modules不入库；无实际计算/资金。

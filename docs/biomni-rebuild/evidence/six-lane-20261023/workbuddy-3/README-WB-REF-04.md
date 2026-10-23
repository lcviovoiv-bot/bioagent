# WorkBuddy-3 续作证据：WB-REF-04 修参考库 API 测试继承数据库混用（跨库外键错误）

本目录记录 WB-REF-04 的实现与自测证据。上一轮（WB-REF-03，见同目录 `README.md`）交付了管理 API 白名单安全投影；本轮修复一个被 35 号复审复现的必修缺陷：`tests/reference-admin-api.test.ts` 在**预设绝对哨兵 DATABASE_URL** 下，`before` 里的 `createAdminSession` 报**跨库外键错误**，导致正常 API 断言根本没有执行。

## 根因

测试文件顶部**静态 import** `app prisma/auth/routes`（`@prisma/client` → `src/lib/db` → `src/lib/auth` → 两条 route），而临时 `DATABASE_URL` 是在这些 import **之后**才赋值的。因此：

- `src/lib/db` 的模块顶层代码先执行，`prisma` 单例在构造时固化了**外部预设 DATABASE_URL（哨兵库）**；
- `before` 里 `prisma db push` 与 `new PrismaClient()` 用的是**临时库**（此时 `process.env.DATABASE_URL` 已是临时值）；
- `createAdminSession` 走的是 `prisma` 单例（哨兵库），`adminSession.adminUserId` 引用的是临时库里才存在的 `AdminUser`，在哨兵库中不存在 → **外键约束违反**。

## 修复

`tests/reference-admin-api.test.ts` 改为：**先绑定绝对临时 DATABASE_URL，再动态 import 整个单例依赖链**，让 app prisma、auth、route handler 与 seed 全部指向同一个临时库：

```ts
const dbPath = join(mkdtempSync(join(tmpdir(), "biogenius-ref-admin-db-")), "admin.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl; // 先绑定临时库

// before() 内动态 import 单例链：
const prismaClient = await import("@prisma/client");
const db = await import("../src/lib/db");
const auth = await import("../src/lib/auth");
const listRoute = await import("../src/app/api/ops/references/route");
const detailRoute = await import("../src/app/api/ops/references/[resourceId]/route");
```

其余不变：仍使用仓库内现有 Prisma CLI（`node_modules/prisma/build/index.js db push --skip-generate`，不隐式下载引擎），合成 fixture 不访问真实参考库。

## 改动文件清单（严格在文件锁内）

- `tests/reference-admin-api.test.ts` — 测试隔离核心修复（静态 import → 动态 import，先绑定临时库）。
- `src/lib/references/registry.ts` — `referenceErrorStatus` 补齐 8 个 preflight 错误码的穷尽映射：
  - `invalid_scope` / `invalid_binding` / `duplicate_binding` → 400
  - `scope_mismatch` / `compatibility_mismatch` / `index_mismatch` / `assembly_mismatch` / `accelerator_mismatch` → 409
- `tests/reference-registry.test.ts` — ① 状态映射用例补 8 个新 code 断言；② 新增生产消费者回归用例：`validateReferenceVersion`（preflight / Nextflow / registry 共享生产路径）返回**原始完整 manifest**（含 `source.uri` / `files` / `ownerScope` / `index` / `compatibleTools`），只有 admin 投影 `projectReferenceManifest` 剥离这些敏感字段。
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-3/README-WB-REF-04.md` — 本证据文件。

未改动：`src/app/api/ops/references/route.ts`、`src/app/api/ops/references/[resourceId]/route.ts`（复审确认无误，本轮无改动），未重写 registry 生产校验，未下载任何资源。

## 修复前（复现，仅作对照，已还原）

用 `git show HEAD:tests/reference-admin-api.test.ts` 取回修复前版本，在**合法预设绝对哨兵库**（用现有 Prisma CLI `db push` 出真实 schema）下实跑：

```
# Foreign key constraint violated: `foreign key`
failureType: 'hookFailed'
exit code: 1
```

哨兵库文件 SHA256 前后一致（失败 INSERT 回滚，未落盘），证明缺陷以 `before` 钩子报错、测试被取消的形式复现。

## 修复后（哨兵字节不变证明）

在**合法预设绝对哨兵 DATABASE_URL**（`file:<绝对路径>/sentinel.db`，内含哨兵表）下实跑，哨兵文件前后字节/内容不变：

| 项 | 修复前 | 修复后 |
|----|--------|--------|
| 哨兵库字节数 | 8192（未变） | 8192（未变） |
| 哨兵库 SHA256 | `313e464c…`（未变） | `313e464c…`（未变） |
| 测试退出码 | 1（hookFailed，外键错误） | 0 |
| 测试结果 | 0/24（未进入断言） | 24/24 通过 |

结论：修复后测试**完全不再触碰哨兵库**，继承数据库保持不变。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/reference-registry.test.ts tests/reference-admin-api.test.ts
```

- `tests/reference-registry.test.ts`：**10/10** 通过（原 9 个 + 新增 1 个生产消费者回归）
- `tests/reference-admin-api.test.ts`：**14/14** 通过
- 合计：**24/24** 通过，exit code **0**

类型检查：

```
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

exit code **0**，无类型错误。

## 未验证项（诚实登记）

- 10 类目录仍全部保持 `unverified`：只有显式 manifest 与真实字节/校验和验证能证明某个版本有限可用；`listReferenceInventory` 绝不伪造 versions / checksum / tool 验证状态。
- 合成 fixture / symlink 负例与实际真实资源严格区分，二者不可混计——本轮未访问、未扫描、未下载任何真实参考库。
- 未改 HPC 调度、schema、auth、CI、package.json；未安装依赖；未调用收费模型；未写生产库；未推送、未建 PR、未合并（按要求只提交到分支）。
- 遗留观察（不在本次文件锁内）：`tests/biomni-admin.test.ts` 也使用「顶部静态 import prisma/auth + 之后设临时 DATABASE_URL」的同类写法，若在预设 DATABASE_URL 下运行存在同样的潜在跨库风险，建议后续单独任务处理。

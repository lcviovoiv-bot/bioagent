# WorkBuddy-3 — WB-REF-04

参考库API数据库隔离与兼容回归。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-reference-governance-20261023`
- base: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 继续 PR #224，patch_start_sha: `e2c3680a4dc922f43a90cc82d02421a2352d453d`，不新建重复PR。

## 独占文件

- `src/lib/references/registry.ts`
- `src/app/api/ops/references/route.ts`
- `src/app/api/ops/references/[resourceId]/route.ts`
- `tests/reference-registry.test.ts`
- `tests/reference-admin-api.test.ts`
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-3/`

## 必做与验收

1. 继续主控补开的#224，从e2c3680追加。保留manifest白名单、路径不回传、诚实unverified；不重写registry生产校验或下载任何资源。
2. 必修tests/reference-admin-api.test.ts：现在静态import prisma/auth/route后才设临时DATABASE_URL。主控在预设绝对哨兵库下实跑before发生adminSession外键错误；改为先绑定绝对临时库，再动态import整个单例依赖树。
3. 实跑有效预设哨兵DATABASE_URL，测试前后文件字节/内容不变；不只在无环境时跑过。引用API、用户session和seed必须同一临时库。使用现有Prisma CLI，不隐式下载。
4. 加真实生产消费者回归：Nextflow/preflight/registry调用原manifest shape保持，只有admin输出投影；API资源错误稳定code/status，无原始error.message和内部路径。八个当前不可达preflight code可补穷尽映射，但不能把它当唯一修复。
5. 10类目录都保留unverified，只有显式manifest与真实字节校验能证明该版本有限可用。合成fixture/symlink负例和实际资源不可混计。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。

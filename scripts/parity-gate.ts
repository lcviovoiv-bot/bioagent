/**
 * 双站对齐的本地门禁。
 *
 * 为什么不是一行 `tsx --test tests/*.test.ts`：全量套件在基线上本来就有既有
 * 失败（与本次对齐无关），拿它做门禁只会把人训练成忽略红灯。这里钉住的是
 * 20261121 这一轮新增/修好的每一条契约，文件名逐个列出 —— 少一个文件就报错，
 * 不允许门禁静默缩水。
 *
 * 用法：
 *   npm run check:parity            # 跑全部
 *   npm run check:parity -- --list  # 只打印清单
 *   npm run check:parity -- anchors # 只跑文件名含 anchors 的
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/** W1–W9 落地的验收测试。顺序 = 分组顺序，出问题时按组定位。 */
const GROUPS: { name: string; files: string[] }[] = [
  {
    name: "anchors（8 条复算锚点）",
    files: [
      "tests/anchors/a1-km.test.ts",
      "tests/anchors/a2-mae.test.ts",
      "tests/anchors/a3-bayes.test.ts",
      "tests/anchors/a4-sample-size.test.ts",
      "tests/anchors/a5-slope.test.ts",
      "tests/anchors/a6-rows.test.ts",
      "tests/anchors/a7-group-mean.test.ts",
      "tests/anchors/a8-narrative.test.ts",
    ],
  },
  {
    name: "kernel / 产物发布",
    files: [
      "tests/artifact-publish.test.ts",
      "tests/runs-manifest.test.ts",
      "tests/files-archive-path.test.ts",
      "tests/stage-tabular.test.ts",
      "tests/table-decode.test.ts",
      // CH-1：结构列嗅探 + 单元格渲染契约（无渲染器时退化为文本）。
      "tests/chem-structure-columns.test.ts",
      "tests/upload-preserve-bytes.test.ts",
      "tests/uploads.test.ts",
    ],
  },
  {
    name: "呈现层 / 失败与配额",
    files: [
      "tests/run-failure-notice.test.tsx",
      "tests/chat-file-links.test.tsx",
      "tests/research-run-pane-downloads.test.tsx",
      "tests/overlays-search.test.tsx",
      "tests/whats-new-context.test.tsx",
      "tests/notes-markdown.test.tsx",
      "tests/layout-prefs.test.ts",
      "tests/figure-caption.test.ts",
    ],
  },
  {
    name: "项目 / 输入卡",
    files: [
      "tests/projects-create.test.ts",
      "tests/composer-atomic-mention.test.ts",
      "tests/profile.test.ts",
    ],
  },
  {
    name: "协作 / 分享 / 溯源（B1–B5）",
    files: [
      "tests/files-cross-project-move.test.ts",
      "tests/files-directory.test.ts",
      // W9：目录级打包下载（权限逐条判定、超限拒绝而非截断）。
      "tests/folder-archive.test.ts",
      // W12：目录重命名（有界同步；超过 500 行显式拒绝，不做半棵子树）。
      "tests/folder-rename.test.ts",
      // W11：文件搜索端点（口径与会话搜索一致、权限逐条判定）。
      "tests/files-search.test.ts",
      "tests/artifact-share.test.ts",
      "tests/project-access.test.ts",
      "tests/member-task-visibility.test.ts",
      "tests/conversation-move-guard.test.ts",
      "tests/files-provenance.test.ts",
      "tests/workspace-config-migration.test.ts",
      "tests/conversation-notes.test.ts",
      "tests/file-download-boundary.test.ts",
      "tests/project-sharing-ui.test.ts",
      // W6：写入路径必须尊重显式项目作用域（上传/会话/数据集），未指定才落默认项目。
      "tests/project-scope-write.test.ts",
      "tests/trace-download.test.ts",
    ],
  },
  {
    name: "技能目录",
    files: [
      "tests/skills-crud.test.ts",
      "tests/skills-scope.test.ts",
      "tests/skills-parity.test.ts",
      "tests/skills-search-rank.test.ts",
    ],
  },
  {
    name: "设置 / Atlas / 诊断",
    files: [
      "tests/settings-personalization.test.ts",
      "tests/atlas-target-availability.test.ts",
      "tests/model-diagnostics.test.ts",
      "tests/error-registry.test.ts",
      "tests/public-api-limits.test.ts",
      "tests/agent-data-tools.test.ts",
      // W4 只读可见性面：flags 回显 / queue status / 自己的会话搜索（对齐上游 /v2 只读端点）。
      "tests/read-surface-endpoints.test.ts",
      // W10 用户级记忆：GET/PUT /api/users/me/memory + 真注入系统提示（可关闭）。
      "tests/user-memory.test.ts",
      // W13 服务条款接受记录：GET/POST /api/users/me/tos（版本化、幂等、按用户隔离）。
      "tests/user-tos.test.ts",
    ],
  },
  {
    name: "Swarm 编排（S0–S3）",
    files: [
      // 计划语言：与上游 zod 契约逐字对齐（count/under/builds_on/next/repeat_if）。
      "tests/swarm-plan.test.ts",
      // 轮次判定：repeat_if 只做机械求值，散文不重复。
      "tests/swarm-schedule.test.ts",
      // S1a 三表：DDL 与 schema 逐列等价、唯一键真拦、级联删除。
      "tests/swarm-schema.test.ts",
      // S1 会话契约：四字段 + 只读 child-tree（成员即会话）。
      "tests/conversation-swarm.test.ts",
      // S2 执行器：扇出、CAS 认领、租约回收、收轮。
      "tests/swarm-pump.test.ts",
      // S3 收轮：选优、跨轮 prior_best、预算闸顺序。
      "tests/swarm-select.test.ts",
      // 批准闸与运行入口。
      "tests/swarm-run.test.ts",
      // S5 锦标赛：批评回流与比较账本（Idea/Comparison 两表随代码上产线）。
      "tests/swarm-tournament.test.ts",
      // S4 黑板 + 汇总报告：具名实体跨支连接、报告只引已落库的成员答案。
      "tests/swarm-report.test.ts",
      // S6 UI 面：开关闸、steering、Agents/Results 面板的只读契约。
      "tests/swarm-ui-contract.test.ts",
    ],
  },
];

const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith("--")) ?? null;
const listOnly = args.includes("--list");

const selected = GROUPS.filter((g) => !only || g.name.includes(only) || g.files.some((f) => f.includes(only)));
const missing = selected.flatMap((g) => g.files.filter((f) => !existsSync(resolve(f))));

if (missing.length > 0) {
  console.error("门禁清单里的文件不存在，拒绝把缺口当成通过：");
  for (const file of missing) console.error(`  - ${file}`);
  process.exit(2);
}

const files = selected.flatMap((g) => g.files);

if (listOnly) {
  for (const group of selected) {
    console.log(`# ${group.name}`);
    for (const file of group.files) console.log(`  ${file}`);
  }
  console.log(`\n共 ${files.length} 个文件`);
  process.exit(0);
}

console.log(`对齐门禁：${files.length} 个测试文件`);
const result = spawnSync(
  process.execPath,
  [
    resolve("node_modules/tsx/dist/cli.mjs"),
    "--import",
    "./scripts/test-env.ts",
    "--test",
    "--test-concurrency=1",
    ...files,
  ],
  {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "test", BIOMNI_TEST_MODE: "1" },
  },
);

process.exit(result.status ?? 1);

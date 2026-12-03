/**
 * A08 测试环境前置（必须在其它 import 之前 import）
 *
 * ESM 的 import 会先于模块体求值，因此"先设环境变量再 import 被测模块"只能靠
 * **import 顺序**：本文件无任何依赖，放在第一行即可保证 `DATABASE_URL`
 * （`src/lib/db` 在模块加载期就 new PrismaClient，缺 URL 会直接抛）与
 * `BIOMNI_STATE_DIR`（本机状态文件根目录，测试写临时目录不污染仓库）都已就位。
 *
 * 注意：这里只准备"能被 import"，不做任何连接——本组测试不碰真实数据库。
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.NODE_ENV ||= "test";
process.env.BIOMNI_TEST_MODE ||= "1";
process.env.BIOMNI_STATE_DIR ||= mkdtempSync(join(tmpdir(), "a08-state-"));
process.env.DATABASE_URL ||= `file:${join(process.env.BIOMNI_STATE_DIR, "unused.db").replaceAll("\\", "/")}`;

export const STATE_DIR = process.env.BIOMNI_STATE_DIR;

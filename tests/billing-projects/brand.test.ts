/**
 * 品牌卫生：公开面不得出现退役命名。
 *
 * 两层：
 *  1. `src/lib/brand.ts` 的自洽性（英文名、中文名、标语互相派生，不能各写一份）；
 *  2. A12 白名单内文件里不得出现退役字面量（BioGenius / zhisheng-yun-suan /
 *     support@phylo.bio / 「官方 Biomni A1」）。
 *
 * 仓库级的公开面扫描由 `scripts/check-public-brand.mjs` 负责（CI 的
 * public-brand job），本测试只钉住 A12 自己动过的那一片，避免与别的 Agent
 * 同时改同一个文件里的字面量。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AGENT_SELF_INTRO,
  PRODUCT_NAME_EN,
  PRODUCT_NAME_ZH,
  SLOGAN_EN,
  SLOGAN_ZH,
  SUPPORT_MAILTO,
  TAGLINE_ZH,
} from "../../src/lib/brand";

const A12_FILES = [
  "src/lib/brand.ts",
  "src/lib/billing/quota.ts",
  "src/lib/billing/price.ts",
  "src/lib/billing/subscription-policy.ts",
  "src/components/billing/upgrade-entry.ts",
  "src/app/api/feedback/route.ts",
  "src/app/api/feedback/nps/route.ts",
  "src/app/api/feedback/_lib/nps.ts",
  "src/app/api/feedback/_lib/store.ts",
  "src/app/api/conversations/route.ts",
  "src/app/api/agent/sessions/_lib/sessions.ts",
  "src/app/api/agent/sessions/_lib/session-state.ts",
];

const RETIRED = [
  { pattern: /BioGenius/i, why: "BioGenius 是退役产品名" },
  { pattern: /zhisheng-yun-suan/i, why: "旧拼音包名，只应出现在 package.json（已登记给 INT）" },
  { pattern: /support@phylo\.bio/i, why: "旧支持邮箱，统一走 SUPPORT_MAILTO" },
  { pattern: /官方\s*Biomni\s*A1/i, why: "把上游项目说成自己的产品，属虚假自我指代" },
];

test("brand constants derive from one another (no second source of truth)", () => {
  assert.equal(PRODUCT_NAME_EN, "BioAgent");
  assert.ok(PRODUCT_NAME_ZH.trim().length > 0);
  assert.equal(SLOGAN_ZH, `${PRODUCT_NAME_ZH}：${TAGLINE_ZH}`, "SLOGAN_ZH must be derived, not retyped");
  assert.match(SLOGAN_ZH, new RegExp(PRODUCT_NAME_ZH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(SLOGAN_EN, /BioAgent/);
  assert.match(AGENT_SELF_INTRO, /BioAgent/);
  assert.equal(SUPPORT_MAILTO, "mailto:bioagent@mail.grokbot.com");
});

test("no retired brand literal in A12-owned files", () => {
  const offenders: string[] = [];
  for (const file of A12_FILES) {
    const text = readFileSync(file, "utf8");
    for (const rule of RETIRED) {
      if (rule.pattern.test(text)) offenders.push(`${file}: ${rule.why}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the public brand check script still exists and targets the retired names", () => {
  const script = readFileSync("scripts/check-public-brand.mjs", "utf8");
  assert.match(script, /BioGenius/);
  assert.match(script, /support@phylo\\\.bio/);
  assert.match(script, /官方\\s\*Biomni\\s\*A1/);
});

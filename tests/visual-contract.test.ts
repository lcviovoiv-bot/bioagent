import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_TOKENS,
  FONT_STACK,
  THEME_MODE,
  parseHsl,
  contrastRatio,
  auditVisualTokens,
  auditFontFallback,
  visualContractDigest,
} from "@/lib/agent/biomni/visual-contract";

test("冻结 token 与第 50 轮抓取逐项一致", () => {
  assert.equal(DESIGN_TOKENS["--background"], "48 24% 96%");
  assert.equal(DESIGN_TOKENS["--foreground"], "30 10% 15%");
  assert.equal(DESIGN_TOKENS["--primary"], "62 74% 67%");
  assert.equal(DESIGN_TOKENS["--radius"], "0.5rem");
  assert.equal(DESIGN_TOKENS["--border"], "0 0% 0%");
  assert.equal(DESIGN_TOKENS["--destructive"], "0 84% 60%");
});

test("单主题事实：暗色未实现（light-only）", () => {
  assert.equal(THEME_MODE, "light-only");
});

test("主色为黄绿色相（hue 62），暖白背景（hue 48），深棕文字（hue 30）", () => {
  const primary = parseHsl(DESIGN_TOKENS["--primary"])!;
  assert.equal(primary.hue, 62);
  const bg = parseHsl(DESIGN_TOKENS["--background"])!;
  assert.equal(bg.hue, 48);
  const fg = parseHsl(DESIGN_TOKENS["--foreground"])!;
  assert.equal(fg.hue, 30);
});

test("parseHsl 拒绝非法 token", () => {
  assert.notEqual(parseHsl("48 24% 96%"), null);
  assert.equal(parseHsl("#ffffff"), null);
  assert.equal(parseHsl("48 24%"), null);
  assert.equal(parseHsl("400 24% 96%"), null);
  assert.equal(parseHsl("48 120% 96%"), null);
});

test("所有冻结 token 均为合法 HSL", () => {
  for (const [key, value] of Object.entries(DESIGN_TOKENS)) {
    if (key === "--radius") continue;
    assert.notEqual(parseHsl(value), null, `${key}=${value}`);
  }
});

test("正文前景/背景对比度 ≥ 4.5:1（WCAG AA）", () => {
  const ratio = contrastRatio(DESIGN_TOKENS["--foreground"], DESIGN_TOKENS["--background"]);
  assert.notEqual(ratio, null);
  assert.ok(ratio! >= 4.5, `实际 ${ratio}`);
});

test("视觉审计无硬错误", () => {
  const audit = auditVisualTokens();
  assert.equal(audit.ok, true, audit.summary);
  assert.equal(audit.issues.filter((i) => i.severity === "error").length, 0);
});

test("字体 fallback 链完整", () => {
  assert.equal(auditFontFallback().ok, true);
  assert.ok(FONT_STACK.sans.includes("system-ui"));
  assert.ok(FONT_STACK.serif.includes("serif"));
});

test("视觉合同摘要稳定", () => {
  assert.equal(visualContractDigest(), visualContractDigest());
  assert.match(visualContractDigest(), /^[a-f0-9]{64}$/);
});

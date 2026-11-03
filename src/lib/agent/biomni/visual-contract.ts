import { createHash } from "node:crypto";

/**
 * T23 — 项目会话文件与视觉交互还原（合同层）
 *
 * 第 50 轮逆向抓取到 Biomni 前端的完整设计 token（HSL 色彩 / radius / 字体）
 * 与组件计算样式。本层把这些「视觉事实」冻结成可测试的合同，供 workbench
 * 组件重建时对齐，覆盖 T23 验收标准里的视觉部分：
 *
 *  - 原 HSL 色彩、间距、按钮、字体 fallback、响应式；
 *  - 单主题事实（抓取显示 dark 主题值与 light 完全相同 → 暗色未实现）；
 *  - token 格式与对比度约束（fail-closed：非 HSL 或对比度不足即告警）。
 *
 * 本层是纯合同层，不渲染 React 组件；真实像素级截图对照属后续前端实现的
 * 验收，这里只做「视觉规范是否自洽、是否与原抓取一致」的判定。
 */

/* ------------------------------------------------------------------ *
 * 冻结的设计 token（来自第 50 轮 _design_tokens.json / _theme_analysis.json）
 * ------------------------------------------------------------------ */

export const VISUAL_TOKEN_SOURCE = "第50轮_前端视觉层CSS/_design_tokens.json";

export const DESIGN_TOKENS = {
  "--background": "48 24% 96%",
  "--foreground": "30 10% 15%",
  "--sidebar-background": "48 20% 92%",
  "--sidebar-foreground": "30 10% 20%",
  "--sidebar-primary": "62 74% 67%",
  "--sidebar-primary-foreground": "30 10% 15%",
  "--sidebar-accent": "48 18% 88%",
  "--sidebar-accent-foreground": "30 10% 20%",
  "--sidebar-border": "48 15% 82%",
  "--sidebar-ring": "62 74% 60%",
  "--primary": "62 74% 67%",
  "--primary-foreground": "0 0% 0%",
  "--primary-text": "55 65% 38%",
  "--link": "55 65% 38%",
  "--link-hover": "55 65% 30%",
  "--accent": "62 50% 88%",
  "--accent-foreground": "30 10% 20%",
  "--ring": "62 74% 55%",
  "--muted": "48 15% 93%",
  "--muted-foreground": "30 10% 35%",
  "--card": "48 24% 96%",
  "--card-foreground": "30 10% 15%",
  "--popover": "48 24% 96%",
  "--popover-foreground": "30 10% 15%",
  "--border": "0 0% 0%",
  "--input": "48 15% 88%",
  "--secondary": "48 12% 94%",
  "--secondary-foreground": "30 10% 20%",
  "--destructive": "0 84% 60%",
  "--destructive-foreground": "0 0% 98%",
  "--radius": "0.5rem",
} as const;

export type DesignTokenKey = keyof typeof DESIGN_TOKENS;

/** 主字体（无衬线）+ 衬线（Klim Signifier）+ fallback 链。 */
export const FONT_STACK = {
  sans: "DieGrotesk, Inter, system-ui, sans-serif",
  serif: "Signifier, Georgia, serif",
} as const;

/** 第 50 轮抓取结论：只有浅色单主题，dark 值 == light 值（暗色未实现）。 */
export const THEME_MODE: "light-only" = "light-only";

/* ------------------------------------------------------------------ *
 * HSL token 校验
 * ------------------------------------------------------------------ */

const HSL_RE = /^(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%$/;

export interface HslParts {
  hue: number;
  saturation: number;
  lightness: number;
}

export function parseHsl(token: string): HslParts | null {
  const m = token.trim().match(HSL_RE);
  if (!m) return null;
  const hue = Number(m[1]);
  const saturation = Number(m[2]);
  const lightness = Number(m[3]);
  if (hue < 0 || hue > 360) return null;
  if (saturation < 0 || saturation > 100) return null;
  if (lightness < 0 || lightness > 100) return null;
  return { hue, saturation, lightness };
}

/** 相对亮度（WCAG 2.x），用于对比度计算。 */
function relativeLuminance({ hue, saturation, lightness }: HslParts): number {
  const s = saturation / 100;
  const l = lightness / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hPrime = hue / 60;
  const x = c * (1 - Math.abs((hPrime % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hPrime < 1) { r = c; g = x; }
  else if (hPrime < 2) { r = x; g = c; }
  else if (hPrime < 3) { g = c; b = x; }
  else if (hPrime < 4) { g = x; b = c; }
  else if (hPrime < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = l - c / 2;
  const lin = (v: number) => {
    const channel = v + m;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: string, b: string): number | null {
  const ha = parseHsl(a);
  const hb = parseHsl(b);
  if (!ha || !hb) return null;
  const la = relativeLuminance(ha);
  const lb = relativeLuminance(hb);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/* ------------------------------------------------------------------ *
 * 视觉规范校验
 * ------------------------------------------------------------------ */

export interface VisualIssue {
  key: string;
  severity: "error" | "warning";
  detail: string;
}

export interface VisualAudit {
  ok: boolean;
  issues: VisualIssue[];
  summary: string;
  digest: string;
}

const WCAG_AA_TEXT = 4.5;
const WCAG_AA_LARGE = 3.0;

/**
 * 校验冻结的 token 集是否自洽：
 *  - 每个 HSL 色彩 token 必须可解析（fail-closed）；
 *  - 前景/背景对比度必须满足 WCAG AA（正文 4.5:1，大字号/装饰可放宽到 3:1）；
 *  - radius 必须是合法 rem 值。
 */
export function auditVisualTokens(): VisualAudit {
  const issues: VisualIssue[] = [];
  for (const [key, value] of Object.entries(DESIGN_TOKENS)) {
    if (key === "--radius") {
      if (!/^\d+(\.\d+)?rem$/.test(value)) issues.push({ key, severity: "error", detail: `radius 非合法 rem：${value}` });
      continue;
    }
    if (parseHsl(value) === null) {
      issues.push({ key, severity: "error", detail: `非合法 HSL token：${value}` });
    }
  }

  // 关键前景/背景对比度
  const pairs: [DesignTokenKey, DesignTokenKey, string][] = [
    ["--foreground", "--background", "正文前景/背景"],
    ["--card-foreground", "--card", "卡片前景/背景"],
    ["--muted-foreground", "--muted", "muted 前景/背景"],
    ["--primary-foreground", "--primary", "主色前景/背景"],
    ["--sidebar-foreground", "--sidebar-background", "侧栏前景/背景"],
  ];
  for (const [fgKey, bgKey, label] of pairs) {
    const ratio = contrastRatio(DESIGN_TOKENS[fgKey], DESIGN_TOKENS[bgKey]);
    if (ratio === null) {
      issues.push({ key: `${fgKey}/${bgKey}`, severity: "error", detail: `${label} 无法计算对比度` });
    } else if (ratio < WCAG_AA_TEXT) {
      issues.push({ key: `${fgKey}/${bgKey}`, severity: "warning", detail: `${label} 对比度 ${ratio.toFixed(2)}:1 低于 WCAG AA 4.5:1` });
    }
  }

  const digest = createHash("sha256")
    .update(JSON.stringify({ tokens: DESIGN_TOKENS, fonts: FONT_STACK, mode: THEME_MODE }))
    .digest("hex");

  const errors = issues.filter((i) => i.severity === "error");
  return {
    ok: errors.length === 0,
    issues,
    summary: errors.length === 0 ? `视觉 token 自洽（对比度告警 ${issues.filter((i) => i.severity === "warning").length} 项）` : `存在 ${errors.length} 项硬错误`,
    digest,
  };
}

/** 字体 fallback 链必须含系统兜底，避免离线缺字体时空屏。 */
export function auditFontFallback(): { ok: boolean; detail: string } {
  if (!FONT_STACK.sans.includes("system-ui") && !FONT_STACK.sans.includes("sans-serif")) {
    return { ok: false, detail: "无衬线字体栈缺少系统兜底" };
  }
  if (!FONT_STACK.serif.includes("serif")) {
    return { ok: false, detail: "衬线字体栈缺少系统兜底" };
  }
  return { ok: true, detail: "字体 fallback 链完整" };
}

export function visualContractDigest(): string {
  return createHash("sha256")
    .update(JSON.stringify({ tokens: DESIGN_TOKENS, fonts: FONT_STACK, mode: THEME_MODE }))
    .digest("hex");
}

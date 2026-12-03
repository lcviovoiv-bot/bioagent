/**
 * 技能目录对齐门禁：本站 101 ↔ Biomni 官方 100。
 *
 * 口径来自 `docs/audits/biomni-bioagent-audit-20261120`：
 * - 同名 99
 * - 别名 1（本站 `bioagent-create-skill` ↔ Biomni `phylo-create-skill`）
 * - 本站独有 1（`literature-preclinical`）
 *
 * 用法：
 *   npx tsx scripts/skills-parity.ts           # 生成 docs/biomni-rebuild/skills-parity.json
 *   npx tsx scripts/skills-parity.ts --check   # 只校验；计数／映射不自洽或产物漂移时退出码 1
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { ALIASES, canonicalSkillSlug, skillDisplayName } from "../src/lib/biomni/skills-i18n";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = join(ROOT, "docs", "biomni-rebuild", "biomni-skills.json");
const OUTPUT_PATH = join(ROOT, "docs", "biomni-rebuild", "skills-parity.json");

/** 冻结的验收口径：本站目录 101、Biomni 官方 100。 */
export const EXPECTED_SITE = 101;
export const EXPECTED_BASELINE = 100;

export interface SiteSkill {
  slug: string;
  legacyId: string;
  name: string;
  category: string;
}

export interface BaselineSkill {
  slug: string;
  category?: string;
}

export interface ParityReport {
  generatedAt: string;
  counts: {
    site: number;
    baseline: number;
    sameName: number;
    aliasOnly: number;
    siteOnly: number;
  };
  sameName: string[];
  aliasOnly: { site: string; biomni: string; note: string }[];
  siteOnly: { name: string; note: string }[];
  baselineOnly: string[];
  invariants: { name: string; ok: boolean; detail: string }[];
}

export function loadSiteSkills(): SiteSkill[] {
  return BIOAGENT_SKILLS.map((meta) => ({
    slug: canonicalSkillSlug(meta.id),
    legacyId: meta.id,
    name: skillDisplayName(meta.id, meta.name),
    category: meta.category,
  }));
}

export function loadBaseline(): { skills: BaselineSkill[]; unavailable: boolean; source?: string } {
  try {
    const raw = JSON.parse(readFileSync(BASELINE_PATH, "utf-8")) as {
      skills?: BaselineSkill[];
      source?: string;
      baseline?: string;
    };
    const skills = Array.isArray(raw.skills) ? raw.skills.filter((s) => typeof s?.slug === "string") : [];
    return { skills, unavailable: skills.length === 0, source: raw.source };
  } catch {
    return { skills: [], unavailable: true };
  }
}

export function buildParity(site: SiteSkill[], baseline: BaselineSkill[]): ParityReport {
  const siteSlugs = site.map((s) => s.slug);
  const baselineSlugs = baseline.map((b) => b.slug);
  const siteSet = new Set(siteSlugs);
  const baselineSet = new Set(baselineSlugs);

  const sameName = siteSlugs.filter((slug) => baselineSet.has(slug)).sort();

  // 别名只在「本站规范名在站内、Biomni 旧名在基准里」时成立。
  const aliasOnly = Object.entries(ALIASES)
    .filter(([legacy, canonical]) => siteSet.has(canonical) && baselineSet.has(legacy) && !siteSet.has(legacy))
    .map(([legacy, canonical]) => ({
      site: canonical,
      biomni: legacy,
      note: `本站规范 slug 为 ${canonical}，Biomni 官方目录沿用旧名 ${legacy}；详情页对旧 slug 做 301。`,
    }));

  const aliasCanonical = new Set(aliasOnly.map((a) => a.site));
  const siteOnly = site
    .filter((s) => !baselineSet.has(s.slug) && !aliasCanonical.has(s.slug))
    .map((s) => ({
      name: s.slug,
      note:
        s.slug === "literature-preclinical"
          ? "本站新增：Biomni 官方技能目录没有 literature-preclinical（临床前文献综合），属于本站补的能力位。"
          : "本站新增：Biomni 官方技能目录无同名项。",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const covered = new Set([...sameName, ...aliasOnly.map((a) => a.biomni)]);
  const baselineOnly = baselineSlugs.filter((slug) => !covered.has(slug)).sort();

  const counts = {
    site: siteSlugs.length,
    baseline: baselineSlugs.length,
    sameName: sameName.length,
    aliasOnly: aliasOnly.length,
    siteOnly: siteOnly.length,
  };

  const dupSite = duplicates(siteSlugs);
  const dupBaseline = duplicates(baselineSlugs);
  const invariants = [
    {
      name: "site 目录条数固定为 101",
      ok: counts.site === EXPECTED_SITE,
      detail: `site=${counts.site}，期望 ${EXPECTED_SITE}`,
    },
    {
      name: "Biomni 基准条数固定为 100",
      ok: counts.baseline === EXPECTED_BASELINE,
      detail: `baseline=${counts.baseline}，期望 ${EXPECTED_BASELINE}`,
    },
    {
      name: "site 无重复 slug",
      ok: dupSite.length === 0,
      detail: dupSite.length ? `重复：${dupSite.join(", ")}` : "无重复",
    },
    {
      name: "baseline 无重复 slug",
      ok: dupBaseline.length === 0,
      detail: dupBaseline.length ? `重复：${dupBaseline.join(", ")}` : "无重复",
    },
    {
      name: "sameName + aliasOnly = baseline（基准无遗漏）",
      ok: counts.sameName + counts.aliasOnly === counts.baseline,
      detail: `${counts.sameName} + ${counts.aliasOnly} = ${counts.sameName + counts.aliasOnly}，baseline=${counts.baseline}，缺口=${baselineOnly.join(", ") || "无"}`,
    },
    {
      name: "sameName + aliasOnly + siteOnly = site（本站无遗漏）",
      ok: counts.sameName + counts.aliasOnly + counts.siteOnly === counts.site,
      detail: `${counts.sameName} + ${counts.aliasOnly} + ${counts.siteOnly} = ${counts.sameName + counts.aliasOnly + counts.siteOnly}，site=${counts.site}`,
    },
  ];

  return {
    generatedAt: new Date().toISOString(),
    counts,
    sameName,
    aliasOnly,
    siteOnly,
    baselineOnly,
    invariants,
  };
}

function duplicates(list: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const item of list) {
    if (seen.has(item)) dup.add(item);
    seen.add(item);
  }
  return [...dup].sort();
}

function stripTimestamp(report: ParityReport): Omit<ParityReport, "generatedAt"> {
  const { generatedAt: _ignored, ...rest } = report;
  return rest;
}

function main() {
  const check = process.argv.includes("--check");
  const site = loadSiteSkills();
  const baselineFile = loadBaseline();

  if (baselineFile.unavailable) {
    // 没有基准文件时只做本站自洽检查，并显式标注 unavailable。
    const siteSlugs = site.map((s) => s.slug);
    const dup = duplicates(siteSlugs);
    const report = {
      generatedAt: new Date().toISOString(),
      baseline: "unavailable",
      counts: { site: siteSlugs.length, baseline: 0, sameName: 0, aliasOnly: 0, siteOnly: siteSlugs.length },
      sameName: [],
      aliasOnly: [],
      siteOnly: site.map((s) => ({ name: s.slug, note: "基准不可用，未比对" })),
      baselineOnly: [],
      invariants: [
        { name: "site 目录条数固定为 101", ok: siteSlugs.length === EXPECTED_SITE, detail: `${siteSlugs.length}` },
        { name: "site 无重复 slug", ok: dup.length === 0, detail: dup.join(", ") || "无重复" },
      ],
    };
    mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    const failed = report.invariants.filter((i) => !i.ok);
    console.error(`[skills-parity] baseline unavailable（${BASELINE_PATH} 缺失或为空），只做了本站自洽检查`);
    for (const fail of failed) console.error(`[skills-parity] FAIL ${fail.name}: ${fail.detail}`);
    if (check && failed.length > 0) process.exit(1);
    return;
  }

  const report = buildParity(site, baselineFile.skills);
  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });

  let drifted: string[] = [];
  if (check) {
    try {
      const previous = JSON.parse(readFileSync(OUTPUT_PATH, "utf-8")) as ParityReport;
      const a = JSON.stringify(stripTimestamp(previous));
      const b = JSON.stringify(stripTimestamp(report));
      if (a !== b) drifted = ["docs/biomni-rebuild/skills-parity.json 与当前目录不一致，请重跑 npm run check:skills-parity 并提交"];
    } catch {
      drifted = ["docs/biomni-rebuild/skills-parity.json 缺失，请先跑 npx tsx scripts/skills-parity.ts"];
    }
  }

  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf-8");

  const failed = report.invariants.filter((i) => !i.ok);
  const lines = [
    `site=${report.counts.site} baseline=${report.counts.baseline} sameName=${report.counts.sameName} aliasOnly=${report.counts.aliasOnly} siteOnly=${report.counts.siteOnly}`,
    ...report.aliasOnly.map((a) => `alias ${a.site} ↔ ${a.biomni}`),
    ...report.siteOnly.map((s) => `siteOnly ${s.name}`),
  ];
  for (const line of lines) console.log(`[skills-parity] ${line}`);
  for (const inv of report.invariants) {
    console.log(`[skills-parity] ${inv.ok ? "ok  " : "FAIL"} ${inv.name} — ${inv.detail}`);
  }
  if (drifted.length) for (const d of drifted) console.error(`[skills-parity] FAIL ${d}`);

  if (check && (failed.length > 0 || drifted.length > 0)) {
    console.error(`[skills-parity] 门禁未通过：${failed.length} 条不变量失败，${drifted.length} 条产物漂移`);
    process.exit(1);
  }
  console.log(`[skills-parity] ${check ? "check 通过" : `已写出 ${OUTPUT_PATH}`}`);
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/skills-parity.ts");
if (invokedDirectly) main();

#!/usr/bin/env node
/**
 * Static coverage report for the captured app data bridge (plan §4 B7).
 *
 * Compares the `app.query` SQL templates shipped in
 * public/bioagent-apps/<app>/index-*.js with the recorded snapshots in
 * public/bioagent-apps/<app>/app-query-data.json, and reports which concrete
 * query states were never recorded. Read-only: it never writes to
 * public/bioagent-apps/** (those bundles are reference artifacts).
 *
 * Method (static analysis, not a live capture):
 * - Each bundle has exactly one `app.query` call wrapper and ships its SQL as
 *   backtick template literals. Atlas: a 1-placeholder dashboard query and a
 *   2-placeholder profile query. MJFF: a parameterless dashboard query and a
 *   1-placeholder profile query.
 * - The bundle substitutes `:'slug'` with a quoted, single-quote-escaped value
 *   before sending (Atlas replaces every occurrence, MJFF only the first).
 * - A recorded row's `sql` is the server-side text with the value already
 *   substituted. Normalizing whitespace and case must reproduce it exactly.
 * - Candidate values come from the recorded payload itself: Atlas disease slugs
 *   (`diseases[].dashboard_profile_parameter`), Atlas profile pages
 *   (`target_page_genes`), MJFF profile pages (`targets[].gene_symbol`).
 *
 * Usage: node scripts/apps-query-coverage.mjs [--json]
 * Exit code 1 means a recorded snapshot no longer matches any bundle SQL
 * template after substitution — the data bridge would serve an error for a
 * captured state.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const APPS = ["atlas", "mjff"];
const SLUG = ":'slug'";

const normalizeSql = (sql) => sql.replace(/\s+/g, " ").trim().toLowerCase();
const quoteSqlString = (value) => `'${value.replaceAll("'", "''")}'`;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/** Backtick literals are how both bundles ship their SQL (no nesting inside). */
function extractSqlTemplates(source) {
  const templates = [];
  for (const match of source.matchAll(/`([^`]+)`/g)) {
    // A template literal's cooked value normalizes CRLF to LF and decodes the
    // escapes the bundle uses (mainly `\\` in regexes); the bundle sends that
    // cooked value, so mirror it here before comparing with recorded SQL.
    const value = match[1]
      .replace(/\r\n?/g, "\n")
      .replace(/\\(.)/g, (_, escaped) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v" }[escaped] ?? escaped));
    if (value.length < 100 || !/\bfrom\b/i.test(value)) continue;
    if (!/^(?:--\s|\s*(?:with|select)\b)/i.test(value)) continue;
    templates.push(value);
  }
  return templates;
}

function documentedDocument(entry) {
  const { columns, rows } = entry.data;
  if (!Array.isArray(rows) || rows.length !== 1 || columns.length !== 1) return null;
  return JSON.parse(rows[0][columns[0]]);
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8"));
}

function bundleSource(app) {
  const dir = join(ROOT, "public", "bioagent-apps", app);
  const name = readdirSync(dir).find((file) => /^index-.*\.js$/.test(file));
  if (!name) throw new Error(`${app}: no index-*.js bundle`);
  return { name, source: readFileSync(join(dir, name), "utf8") };
}

function substitute(template, value, app) {
  const quoted = quoteSqlString(value);
  // Atlas sy() uses replaceAll; MJFF x1() uses replace() i.e. only the first slug.
  return app === "atlas" ? template.replaceAll(SLUG, quoted) : template.replace(SLUG, quoted);
}

const report = [];
const problems = [];

for (const app of APPS) {
  const entries = readJson(join("public", "bioagent-apps", app, "app-query-data.json"));
  const documents = entries.map(documentedDocument);
  const { source, name: bundleName } = bundleSource(app);
  const templates = extractSqlTemplates(source);

  const profileTemplate = templates.find((template) => /^--\s*A target profile/i.test(template) || /target_profiles/i.test(template));
  const dashboardTemplate = templates.find((template) => template !== profileTemplate && template.includes(SLUG))
    ?? templates.find((template) => template !== profileTemplate && !template.includes(SLUG));
  if (!dashboardTemplate || !profileTemplate) problems.push(`${app}: could not identify the dashboard/profile SQL templates`);

  const dashboardDoc = documents[0];
  const candidates = new Map(); // template -> [{ value, sql }]
  if (app === "atlas") {
    const diseases = (dashboardDoc.diseases ?? []).map((disease) =>
      String(disease.dashboard_profile_parameter ?? disease.profile_parameter ?? disease.code).toLowerCase(),
    );
    const genes = dashboardDoc.target_page_genes ?? [];
    candidates.set(dashboardTemplate, diseases.map((value) => ({ value, sql: substitute(dashboardTemplate, value, app) })));
    candidates.set(profileTemplate, genes.map((value) => ({ value, sql: substitute(profileTemplate, value, app) })));
  } else {
    const genes = (dashboardDoc.targets ?? []).map((target) => target.gene_symbol).filter(Boolean);
    candidates.set(dashboardTemplate, [{ value: "(no parameter)", sql: dashboardTemplate }]);
    candidates.set(profileTemplate, genes.map((value) => ({ value, sql: substitute(profileTemplate, value, app) })));
  }

  const matched = new Map([...candidates.keys()].map((template) => [template, []]));
  const unmatched = [];
  for (const [index, entry] of entries.entries()) {
    const want = normalizeSql(entry.sql);
    const hit = [...candidates].find(([, rows]) => rows.some((row) => normalizeSql(row.sql) === want));
    if (!hit) {
      unmatched.push(index);
      continue;
    }
    const [template, rows] = hit;
    const row = rows.find((candidate) => normalizeSql(candidate.sql) === want);
    matched.get(template).push(row.value);
  }
  for (const index of unmatched) problems.push(`${app}: recorded snapshot [${index}] matches no bundle SQL template after substitution`);

  report.push({
    app,
    bundleName,
    bundleSha256: sha256(source),
    snapshotEntries: entries.length,
    templates: [...candidates].map(([template, rows]) => {
      const recorded = matched.get(template);
      return {
        placeholders: (template.match(/:'slug'/g) ?? []).length,
        normalizedSha256: sha256(normalizeSql(template)),
        candidates: rows.length,
        recorded,
        unrecorded: rows.length - recorded.length,
        unrecordedExamples: rows.filter((row) => !recorded.includes(row.value)).slice(0, 10).map((row) => row.value),
      };
    }),
  });
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  let unrecordedTotal = 0;
  let recordedTotal = 0;
  for (const app of report) {
    console.log(`\n=== ${app.app} — ${app.bundleName} (sha256 ${app.bundleSha256.slice(0, 16)}…)`);
    console.log(`recorded snapshots: ${app.snapshotEntries}`);
    for (const template of app.templates) {
      recordedTotal += template.recorded.length;
      unrecordedTotal += template.unrecorded;
      console.log(`  SQL template (${template.placeholders} placeholder(s), normalized sha256 ${template.normalizedSha256.slice(0, 16)}…)`);
      console.log(`    candidates=${template.candidates} recorded=${template.recorded.length} ${JSON.stringify(template.recorded)} unrecorded=${template.unrecorded}`);
      if (template.unrecorded > 0) console.log(`    unrecorded examples: ${template.unrecordedExamples.join(", ")}`);
    }
  }
  console.log(`\nrecorded query states: ${recordedTotal}; unrecorded candidate query states: ${unrecordedTotal}`);
}
if (problems.length > 0) {
  for (const problem of problems) console.error(`ERROR: ${problem}`);
  process.exitCode = 1;
}

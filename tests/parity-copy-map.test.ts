import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * copy-map guard.
 *
 * The reference capture is half-localized, so the same control can be called
 * "All 91" there and "全部 101" here. copy-map.json records those pairs by hand.
 * A hand-written exception list is exactly the kind of thing that quietly turns
 * into "a label in src is enough" again, so every entry has to pay for itself:
 *
 *   1. `ref` must exist in the reference capture of one of its pages.
 *   2. `ours` must exist in our committed runtime capture of one of its pages.
 *   3. the manifest must actually have used it (a row in `partial` naming both).
 *
 * An entry that stops being true fails here instead of silently excusing a row.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const COPY_MAP = join(ROOT, "docs", "biomni-parity", "copy-map.json");
const CAPTURE = join(ROOT, "_ui_capture", "pages");
const EVIDENCE_DIR = join(ROOT, "docs", "biomni-parity", "evidence", "runtime-controls");
const MANIFEST = join(ROOT, "docs", "biomni-parity", "MANIFEST-20261110.json");

type Entry = { ref: string; ours: string; kind?: string; pages?: string[]; why?: string };
type Row = { domain: string; status: string; notes: string; reference: string };

const doc = JSON.parse(readFileSync(COPY_MAP, "utf8")) as { schema: string; entries: Entry[] };
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { rows: Row[] };
const controlRows = manifest.rows.filter((row) => row.domain === "ui.control");

const unescape = (s: string) =>
  s.replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

const attr = (attrs: string, name: string) => {
  const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
  return m ? unescape(m[1]).trim() : "";
};

/** Accessible names the reference capture of a page actually contains. */
function referenceNames(slug: string): Set<string> {
  const file = join(CAPTURE, `${slug}.html`);
  const names = new Set<string>();
  if (!existsSync(file)) return names;
  const html = readFileSync(file, "utf8");
  const re = /<(button|a|input|select|textarea)\b([^>]*)>([\s\S]*?)<\/\1>|<(input|select|textarea)\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = (m[1] || m[4]).toLowerCase();
    const attrs = m[2] || m[5] || "";
    const inner = m[3] || "";
    let name = attr(attrs, "aria-label") || attr(attrs, "title") || attr(attrs, "placeholder") || attr(attrs, "alt");
    if (!name && (tag === "button" || tag === "a")) name = unescape(inner.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (!name && tag === "input") name = attr(attrs, "type") + ":" + attr(attrs, "name");
    if (name) names.add(name);
  }
  return names;
}

/** Accessible names our runtime capture actually rendered, per page slug. */
const oursBySlug = new Map<string, Set<string>>();
for (const name of existsSync(EVIDENCE_DIR) ? readdirSync(EVIDENCE_DIR).filter((n) => n.endsWith(".json")) : []) {
  const file = join(EVIDENCE_DIR, name);
  const evidence = JSON.parse(readFileSync(file, "utf8")) as {
    pages?: Record<string, { slug?: string; error?: string; controls?: { name: string }[] }>;
  };
  for (const [key, page] of Object.entries(evidence.pages || {})) {
    if (page.error) continue;
    const slug = page.slug || key.split("@")[0];
    const set = oursBySlug.get(slug) || new Set<string>();
    for (const control of page.controls || []) set.add(control.name);
    oursBySlug.set(slug, set);
  }
}

describe("copy-map entries are checked against both captures", () => {
  it("declares the schema and stays a list", () => {
    assert.equal(doc.schema, "bioagent.parity-copy-map/v1");
    assert.ok(Array.isArray(doc.entries) && doc.entries.length > 0, "copy-map 为空");
  });

  it("names the reference string in the reference capture", () => {
    for (const entry of doc.entries) {
      const names = new Set<string>();
      for (const slug of entry.pages || []) for (const n of referenceNames(slug)) names.add(n);
      assert.ok(
        names.has(entry.ref),
        `copy-map 条目 "${entry.ref}" 不在其 pages 的参考抓取里，说明它是编的`,
      );
    }
  });

  it("names our string in a committed runtime capture", () => {
    for (const entry of doc.entries) {
      const rendered = (entry.pages || []).some((slug) => oursBySlug.get(slug)?.has(entry.ours));
      assert.ok(
        rendered,
        `copy-map 条目 "${entry.ref}" -> "${entry.ours}" 里的 ours 没有出现在任何运行时证据中`,
      );
    }
  });

  it("records why the copy differs", () => {
    for (const entry of doc.entries) {
      assert.ok(entry.kind, `copy-map 条目 "${entry.ref}" 没有 kind`);
      assert.ok((entry.why || "").length > 8, `copy-map 条目 "${entry.ref}" 没有写清差异原因`);
      assert.notEqual(entry.ref, entry.ours, `copy-map 条目 "${entry.ref}" 映射到自身，没有意义`);
    }
  });

  it("is actually used by a partial row", () => {
    // A stale entry would otherwise keep excusing nothing while looking like an
    // active decision. Every entry has to correspond to a row that says so.
    for (const entry of doc.entries) {
      const used = controlRows.some(
        (row) =>
          row.status === "partial" &&
          row.notes.includes(`renders the same control as "${entry.ours}"`) &&
          row.notes.includes(`"${entry.ref}"`),
      );
      assert.ok(used, `copy-map 条目 "${entry.ref}" 没有任何 partial 行引用它`);
    }
  });
});
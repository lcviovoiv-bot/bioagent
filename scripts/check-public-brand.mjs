import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PATTERN = /BioGenius|biogenius\.online|support@phylo\.bio|官方\s*Biomni\s*A1|official\s+Biomni\s+A1/g;

const PROSE_EXT = new Set([".md", ".txt", ".html"]);
const MARKUP_EXT = new Set([".svg", ".css"]);
const CODE_EXT = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".json"]);

// Why a match may stay:
// - "Biomni" is the upstream open-source project, not a retired product
//   brand. Comparison copy, internal module paths and skill data may name it.
//   Only the false self-designation "official Biomni A1" is blocked above.
// - An identifier that starts with BIOMNI_ is an env name or a header
//   constant, not the public brand.
// - The pipeline id biomni-v1 stays. Chat and billing route on that id.
// - Paths under vendor/ and upstream/ are third-party trees. They are outside
//   these roots. The path check blocks a later root change from pulling them in.
// - Public copy must not name the former registry host. PATTERN still matches
//   that host so a regression fails this check.
// - public/llms.txt lines 23 and 24 are the X account @BiomniDaily.
//   Commit 260a325 kept that account. src/lib/geo/facts.ts stores the same URLs.
// - src/lib/geo/faq.ts line 54 names the unrelated product BiomniAI.
//   The disambiguation sentence names that product too.
// - X-Biomni-Gateway-Token is the value of BIOMNI_GATEWAY_TOKEN_HEADER.
//   The Python gateway compares that exact header.
// - Biomni/1.0 and Biomni-Zhisheng/1.0 are HTTP User-Agent values.
//   Commit 260a325 left those client identifiers.
// - lcviovoiv-bot/Biomni is still the GitHub repository name.

function isSkippedPath(rel) {
  const parts = rel.split("/");
  // public/bioagent-apps/ holds the captured upstream app bundles (Target Atlas,
  // MJFF). They ship byte-for-byte as captured, so they are excluded for the
  // same reason as vendor/ and upstream/.
  if (rel.startsWith("public/bioagent-apps/")) return true;
  return parts.includes("vendor") || parts.includes("upstream") || parts.includes("node_modules");
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = relative(ROOT, path).split("\\").join("/");
    if (isSkippedPath(rel)) continue;
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

function extension(path) {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot);
}

function kindFor(path) {
  const ext = extension(path);
  if (PROSE_EXT.has(ext)) return "prose";
  if (MARKUP_EXT.has(ext)) return "markup";
  if (CODE_EXT.has(ext)) return "code";
  return null;
}

function rangesFor(text, kind) {
  if (kind === "prose") return [[0, text.length]];
  if (kind === "markup") return invert(commentSpans(text), text.length);
  return stringSpans(text);
}

function commentSpans(text) {
  const spans = [];
  const re = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;
  let match;
  while ((match = re.exec(text))) spans.push([match.index, match.index + match[0].length]);
  return spans;
}

function invert(spans, length) {
  const visible = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) visible.push([cursor, start]);
    cursor = end;
  }
  if (cursor < length) visible.push([cursor, length]);
  return visible;
}

function isRegexStart(text, index) {
  let j = index - 1;
  while (j >= 0 && text[j] !== "\n" && /\s/.test(text[j])) j -= 1;
  if (j < 0 || text[j] === "\n") return true;
  if ("([{=,:;!&|?+-*%^~<>".includes(text[j])) return true;
  const tail = text.slice(Math.max(0, j - 6), j + 1);
  return /(?:return|throw|case|typeof|void|await|yield|else|do)$/.test(tail);
}

function consumeRegex(text, index) {
  let i = index + 1;
  let inClass = false;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "\n") return i;
    if (c === "[" && !inClass) {
      inClass = true;
      i += 1;
      continue;
    }
    if (c === "]" && inClass) {
      inClass = false;
      i += 1;
      continue;
    }
    if (c === "/" && !inClass) {
      i += 1;
      while (i < text.length && /[a-z]/i.test(text[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return i;
}

function stringSpans(text) {
  const spans = [];
  const n = text.length;
  let i = 0;

  function scanCode(stopOnBrace) {
    let depth = 0;
    while (i < n) {
      const two = text.slice(i, i + 2);
      if (two === "//") {
        const nl = text.indexOf("\n", i);
        i = nl === -1 ? n : nl + 1;
        continue;
      }
      if (two === "/*") {
        const end = text.indexOf("*/", i + 2);
        i = end === -1 ? n : end + 2;
        continue;
      }
      const c = text[i];
      if (c === "'" || c === '"' || c === "`") {
        consumeString(c);
        continue;
      }
      if (c === "/" && isRegexStart(text, i)) {
        i = consumeRegex(text, i);
        continue;
      }
      if (stopOnBrace && c === "{") {
        depth += 1;
        i += 1;
        continue;
      }
      if (stopOnBrace && c === "}") {
        if (depth === 0) {
          i += 1;
          return;
        }
        depth -= 1;
        i += 1;
        continue;
      }
      i += 1;
    }
  }

  function consumeString(quote) {
    const start = i + 1;
    i += 1;
    if (quote !== "`") {
      while (i < n) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === "\n" || text[i] === quote) break;
        i += 1;
      }
      spans.push([start, i]);
      if (i < n && text[i] === quote) i += 1;
      return;
    }
    let chunk = start;
    while (i < n) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === "`") {
        spans.push([chunk, i]);
        i += 1;
        return;
      }
      if (text.slice(i, i + 2) === "${") {
        spans.push([chunk, i]);
        i += 2;
        scanCode(true);
        chunk = i;
        continue;
      }
      i += 1;
    }
    spans.push([chunk, i]);
  }

  scanCode(false);
  return spans;
}

function tokenAt(text, index) {
  let start = index;
  let end = index;
  while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1])) start -= 1;
  while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end += 1;
  return text.slice(start, end);
}

function lineAt(text, index) {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? text.length : end).replace(/\r$/, "");
}

function allowed(rel, text, index) {
  const token = tokenAt(text, index);
  if (token.startsWith("BIOMNI_")) return true;
  const idStart = text.lastIndexOf("biomni-v1", index);
  if (idStart !== -1 && index >= idStart && index < idStart + "biomni-v1".length) return true;

  const line = lineAt(text, index);
  if (token === "BiomniDaily" && (rel === "public/llms.txt" || rel === "src/lib/geo/facts.ts" || rel === "src/lib/i18n/text-en.ts")) return true;
  if (token === "BiomniAI" && (rel === "src/lib/geo/faq.ts" || rel === "src/lib/geo/facts.ts" || rel === "public/llms.txt")) return true;
  if (token === "Biomni" && text.slice(Math.max(0, index - 2), index) === "X-" && line.includes("X-Biomni-Gateway-Token")) {
    return true;
  }
  if (token === "Biomni" && /^(-Zhisheng)?\/1\.0/.test(text.slice(index + "Biomni".length))) return true;
  if (token === "Biomni" && text.slice(Math.max(0, index - 20), index).endsWith("lcviovoiv-bot/")) return true;
  return false;
}

function collect(path) {
  const rel = relative(ROOT, path).split("\\").join("/");
  const kind = kindFor(path);
  if (!kind) return [];
  const text = readFileSync(path, "utf8");
  const hits = [];
  for (const [start, end] of rangesFor(text, kind)) {
    const slice = text.slice(start, end);
    const re = new RegExp(PATTERN.source, "g");
    let match;
    while ((match = re.exec(slice))) {
      const index = start + match.index;
      if (allowed(rel, text, index)) continue;
      const line = text.slice(0, index).split("\n").length;
      hits.push({ rel, line, snippet: lineAt(text, index).trim() });
    }
  }
  return hits;
}

const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "public")), join(ROOT, "README.md")];
const hits = files.flatMap(collect);

if (hits.length > 0) {
  console.error(
    `Public copy still uses a retired brand or host (${hits.length}). Use PRODUCT_NAME_EN from src/lib/brand.ts and SITE_ORIGIN from src/lib/geo/facts.ts.`,
  );
  for (const hit of hits) console.error(`  ${hit.rel}:${hit.line}: ${hit.snippet}`);
  process.exit(1);
}

console.log(`public brand copy ok (${files.length} files)`);

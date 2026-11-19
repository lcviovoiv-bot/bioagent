import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { decodeHTMLStrict } from "entities";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// One authority, one pattern. This must stay identical to PATTERN in
// scripts/check-public-brand.mjs. Two hand-maintained copies drift, and this
// file had already drifted: "Biomni" was listed twice while "BioGenius" was
// missing, so the guard failed on legitimate upstream attribution and never
// caught the retired product name. A test compares both literals.
//
// "Biomni" is the upstream open-source project, not a retired product brand.
// Comparison copy, internal module paths and skill data may name it. Only the
// false self-designation "official Biomni A1" is blocked, as in the main gate.
const RETIRED = /BioGenius|support@phylo\.bio|官方\s*Biomni\s*A1|official\s+Biomni\s+A1/gi;
// Only exact, reviewed source attribution or protocol values can be exempted.
// Product copy and actual upstream names may share the same source file.
// The list is empty: the aligned pattern above no longer matches bare "biomni",
// so the former biomni-v1 entry for src/components/workbench/ResearchRunPane.tsx
// became a dead entry and was removed. For the same reason the special case for
// `biomniGate={...}` in allowed() was removed instead of kept as dead logic.
const EXEMPTIONS = [];

// Match JSX's line-whitespace rules before combining static sibling chunks.
function renderJsxText(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let lastNonEmpty = 0;
  for (let i = 0; i < lines.length; i++) if (/[^\t ]/.test(lines[i])) lastNonEmpty = i;
  const normalized = lines.map((line, i) => {
    let value = line.replace(/\t/g, " ");
    if (i > 0) value = value.replace(/^ +/, "");
    if (i < lines.length - 1) value = value.replace(/ +$/, "");
    return value && i < lastNonEmpty ? `${value} ` : value;
  }).join("");
  return decodeHTMLStrict(normalized);
}

/** Exemptions are exact on path, context, rendered text and matched token. */
function allowed(exemptions, path, context, text, match) {
  return exemptions.some((entry) => entry.path === path && entry.context === context && entry.text === text && entry.match === match);
}

/** Inspect static JSX copy, not arbitrary code, protocol names or dynamic data. */
export function inspectJsx(source, path, exemptions = EXEMPTIONS) {
  const kind = path.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TSX;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  if (file.parseDiagnostics.length) throw new Error(`Cannot parse ${path}: ${file.parseDiagnostics.length} syntax error(s)`);
  const findings = [];
  function check(node, raw, htmlEncoded, context) {
    const text = (htmlEncoded ? decodeHTMLStrict(raw) : raw).replace(/\s+/g, " ").trim();
    if (!text) return;
    RETIRED.lastIndex = 0;
    let match;
    while ((match = RETIRED.exec(text))) {
      if (allowed(exemptions, path, context, text, match[0])) continue;
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      findings.push({ path, line: line + 1, context, text, match: match[0] });
    }
  }
  function staticString(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isParenthesizedExpression(node)) return staticString(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticString(node.left), right = staticString(node.right);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      for (const span of node.templateSpans) {
        const part = staticString(span.expression);
        if (part === undefined) return undefined;
        value += part + span.literal.text;
      }
      return value;
    }
    return undefined;
  }
  function expressionStrings(node, context) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) check(node, node.text, false, context);
    else if (ts.isTemplateExpression(node)) {
      const combined = staticString(node);
      if (combined !== undefined) check(node, combined, false, context);
      else {
        check(node.head, node.head.text, false, context);
        for (const span of node.templateSpans) {
          expressionStrings(span.expression, context);
          check(span.literal, span.literal.text, false, context);
        }
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const combined = staticString(node);
      if (combined !== undefined) check(node, combined, false, context);
      else ts.forEachChild(node, (child) => expressionStrings(child, context));
    } else ts.forEachChild(node, (child) => expressionStrings(child, context));
  }
  function inspectStaticSequence(node) {
    let parts = [], first;
    const flush = () => {
      if (parts.length > 1) check(first, parts.join(""), false, "text-sequence");
      parts = []; first = undefined;
    };
    for (const child of node.children) {
      let value;
      if (ts.isJsxText(child)) value = renderJsxText(child.text);
      else if (ts.isJsxExpression(child) && child.expression) value = staticString(child.expression);
      else if (ts.isJsxExpression(child) && !child.expression) continue;
      if (value === undefined) { flush(); continue; }
      first ??= child;
      parts.push(value);
    }
    flush();
  }
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) inspectStaticSequence(node);
    if (ts.isJsxText(node)) check(node, node.text, true, "text");
    else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(file).toLowerCase();
      if (ts.isStringLiteral(node.initializer)) {
        check(node, node.initializer.text, true, `attribute:${name}`);
      } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        expressionStrings(node.initializer.expression, `attribute:${name}`);
      }
    } else if (ts.isJsxSpreadAttribute(node) && ts.isObjectLiteralExpression(node.expression)) {
      for (const property of node.expression.properties) {
        if (ts.isPropertyAssignment(property)) expressionStrings(property.initializer, `spread:${property.name.getText(file).toLowerCase()}`);
      }
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      expressionStrings(node.expression, "expression");
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return findings;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "vendor", "upstream"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (entry.isFile() && /\.[jt]sx$/.test(entry.name)) out.push(path);
  }
  return out;
}

export function inspectTree(root) {
  const files = walk(join(root, "src"));
  return { files: files.length, findings: files.flatMap((path) => inspectJsx(readFileSync(path, "utf8"), relative(root, path).split("\\").join("/"))) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_ROOT;
  const { files, findings } = inspectTree(root);
  if (findings.length) {
    for (const item of findings) console.error(`${item.path}:${item.line}: ${item.text}`);
    process.exitCode = 1;
  } else {
    console.log(`public JSX brand copy ok (${files} files)`);
  }
}

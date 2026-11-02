import { unified } from "unified";
import remarkParse from "remark-parse";
import type { Root, RootContent, PhrasingContent } from "mdast";

/** Keep captured upstream source intact; adapt only report-brand prose. */
export const SKILL_BRANDING_NOTICE = "该方法参考来自上游技能资料，原文含 Phylo 品牌措辞；BioAgent 仅调整报告品牌展示，原始资料与许可保持不变。";

const protectedTitle = /\b(?:licen[cs](?:e|es|ing)|copyright|attributions?|references?|citations?)\b/i;
const parser = unified().use(remarkParse);

function plainText(node: Root | RootContent | PhrasingContent): string {
  if ("value" in node && typeof node.value === "string") return node.value;
  return "children" in node ? node.children.map((child) => plainText(child)).join("") : "";
}

export function adaptSkillBranding(source: string): { markdown: string; adapted: boolean } {
  const root = parser.parse(source);
  const edits: { start: number; end: number; value: string }[] = [];
  let protectedHeading: number | undefined;
  function walk(node: Root | RootContent | PhrasingContent): void {
    if (node.type === "heading") {
      if (protectedHeading !== undefined && node.depth <= protectedHeading) protectedHeading = undefined;
      if (protectedTitle.test(plainText(node))) protectedHeading = node.depth;
    }
    if (protectedHeading !== undefined) return;
    if (node.type === "text" && node.position?.start.offset !== undefined && node.position.end.offset !== undefined) {
      const start = node.position.start.offset;
      const end = node.position.end.offset;
      const original = source.slice(start, end);
      const value = original.split(/(https?:\/\/[^\s)]+)/g).map((part, index) => index % 2 ? part : part
        .replace(/\bPhylo-branded\b/gi, "BioAgent-branded")
        .replace(/\bPhylo branding\b/gi, "BioAgent branding")
        .replace(/\bPhylo PDF\b/gi, "BioAgent PDF")
        .replace(/\bPhylo palette\b/gi, "report palette")).join("");
      if (value !== original) edits.push({ start, end, value });
    } else if ("children" in node) {
      for (const child of node.children) walk(child);
    }
  }
  walk(root);
  let markdown = source;
  for (const edit of edits.reverse()) markdown = markdown.slice(0, edit.start) + edit.value + markdown.slice(edit.end);
  return { markdown, adapted: edits.length > 0 };
}

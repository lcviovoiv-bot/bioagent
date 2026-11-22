import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W2 — file names in the answer body are links only when they are real.
 *
 * The regression this pins: a body that says `counts.tsv` must be clickable,
 * while `DESeq2`, `TP53` and `my_counts.tsv.bak` must stay plain text. Lookup
 * only — the map is the turn's own result files, so the body can never invent a
 * download that does not exist. Code samples are never linkified either.
 */

let buildFileLinkMap: typeof import("../src/components/workbench/biomni/task/ChatColumn").buildFileLinkMap;
let createMdComponents: typeof import("../src/components/workbench/biomni/task/ChatColumn").createMdComponents;
let mdComponents: typeof import("../src/components/workbench/biomni/task/ChatColumn").mdComponents;
let ReactMarkdown: typeof import("react-markdown").default;
let remarkGfm: typeof import("remark-gfm").default;
const previous = new Map<string, PropertyDescriptor | undefined>();

before(async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    localStorage: dom.window.localStorage,
  };
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  ({ buildFileLinkMap, createMdComponents, mdComponents } = await import(
    "../src/components/workbench/biomni/task/ChatColumn"
  ));
  ReactMarkdown = (await import("react-markdown")).default;
  remarkGfm = (await import("remark-gfm")).default;
});

after(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function renderMarkdown(markdown: string, links?: Map<string, string>): string {
  return renderToStaticMarkup(
    h(
      ReactMarkdown,
      { components: links ? createMdComponents(links) : mdComponents, remarkPlugins: [remarkGfm] },
      markdown,
    ),
  );
}

const FILES = [
  { name: "counts.tsv", href: "/api/files/u-1/p-1/out/c-1/counts.tsv" },
  { name: "airway_ma_plot.png", relPath: "u-1/p-1/out/c-1/airway_ma_plot.png" },
];

describe("buildFileLinkMap", () => {
  it("keys by exact display name and keeps the canonical href", () => {
    const map = buildFileLinkMap(FILES, "u-1");
    assert.equal(map.get("counts.tsv"), "/api/files/u-1/p-1/out/c-1/counts.tsv");
    assert.equal(map.get("airway_ma_plot.png"), "/api/files/u-1/p-1/out/c-1/airway_ma_plot.png");
  });

  it("skips nameless rows, empty hrefs and duplicates", () => {
    const map = buildFileLinkMap(
      [
        { name: "  ", href: "/api/files/x" },
        { name: "no-href.txt" },
        { name: "dup.txt", href: "/api/files/first" },
        { name: "dup.txt", href: "/api/files/second" },
      ],
      "",
    );
    assert.equal(map.size, 1);
    assert.equal(map.get("dup.txt"), "/api/files/first");
  });

  it("treats a missing list as an empty map", () => {
    assert.equal(buildFileLinkMap(undefined).size, 0);
    assert.equal(buildFileLinkMap(null).size, 0);
  });
});

describe("markdown file links", () => {
  const links = () => buildFileLinkMap(FILES, "u-1");

  it("links a produced file name with a download attribute", () => {
    const html = renderMarkdown("结果见 counts.tsv，请核对。", links());
    assert.ok(html.includes('href="/api/files/u-1/p-1/out/c-1/counts.tsv"'), "href points at the file");
    assert.ok(html.includes('download="counts.tsv"'), "download keeps the real name");
    assert.ok(html.includes('data-file-link="counts.tsv"'));
    assert.ok(html.includes("结果见"), "surrounding prose is preserved");
  });

  it("leaves names that are not this turn's files as plain text", () => {
    const html = renderMarkdown("I used DESeq2 on TP53 counts.", links());
    assert.equal(html.includes("data-file-link"), false, "no link invented for method/gene names");
    assert.ok(html.includes("DESeq2"));
    assert.ok(html.includes("TP53"));
  });

  it("does not match a file name inside a longer filename", () => {
    const html = renderMarkdown("备份 my_counts.tsv.bak 已忽略。", links());
    assert.equal(html.includes("data-file-link"), false, "extension/boundary must be respected");
  });

  it("never linkifies inside code spans or fenced blocks", () => {
    const inline = renderMarkdown("`counts.tsv`", links());
    assert.equal(inline.includes("data-file-link"), false, "inline code stays literal");
    const fenced = renderMarkdown("```\ncounts.tsv\n```", links());
    assert.equal(fenced.includes("data-file-link"), false, "fenced code stays literal");
  });

  it("links every occurrence in a list item", () => {
    const html = renderMarkdown("- counts.tsv\n- airway_ma_plot.png\n", links());
    assert.ok(html.includes('data-file-link="counts.tsv"'));
    assert.ok(html.includes('data-file-link="airway_ma_plot.png"'));
  });

  it("leaves the body untouched when the turn produced no files", () => {
    const html = renderMarkdown("结果见 counts.tsv。", new Map());
    assert.equal(html.includes("data-file-link"), false);
    assert.ok(html.includes("counts.tsv"));
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyPresentation,
  ensureSvgXmlns,
  exportFileName,
  isSvgFileName,
  readPresentation,
  selectionKindForTag,
  translateElement,
} from "../src/lib/biomni/svg-figure-edit";

describe("svg figure export helpers", () => {
  it("detects svg filenames and builds download names", () => {
    assert.equal(isSvgFileName("volcano.svg"), true);
    assert.equal(isSvgFileName("volcano.PNG"), false);
    assert.equal(exportFileName("volcano.svg", "png"), "volcano.png");
    assert.equal(exportFileName("volcano.svg", "svg"), "volcano.svg");
    assert.equal(exportFileName("plot", "png"), "plot.png");
  });

  it("adds xmlns when missing", () => {
    const out = ensureSvgXmlns('<svg viewBox="0 0 10 10"><text>x</text></svg>');
    assert.match(out, /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.equal(ensureSvgXmlns('<svg xmlns="http://www.w3.org/2000/svg"></svg>').includes("xmlns"), true);
  });

  it("classifies editable tags", () => {
    assert.equal(selectionKindForTag("text"), "text");
    assert.equal(selectionKindForTag("tspan"), "text");
    assert.equal(selectionKindForTag("path"), "shape");
    assert.equal(selectionKindForTag("rect"), "shape");
    assert.equal(selectionKindForTag("g"), "other");
  });
});

function fakeSvgElement(tagName: string, attrs: Record<string, string> = {}, text = "") {
  const store = { ...attrs };
  let content = text;
  return {
    tagName,
    namespaceURI: "http://www.w3.org/2000/svg",
    style: { getPropertyValue: () => "", removeProperty: () => undefined },
    getAttribute: (name: string) => store[name] ?? null,
    setAttribute: (name: string, value: string) => {
      store[name] = value;
    },
    removeAttribute: (name: string) => {
      delete store[name];
    },
    get textContent() {
      return content;
    },
    set textContent(value: string) {
      content = value;
    },
  } as unknown as Element;
}

describe("svg presentation mutations", () => {
  it("reads and writes text fill size and shape stroke", () => {
    const text = fakeSvgElement("text", { fill: "#111111", "font-size": "14" }, "hello");
    const rect = fakeSvgElement("rect", { fill: "#eeeeee", stroke: "#222222" });

    const textPres = readPresentation(text);
    assert.equal(textPres.editableText, true);
    assert.equal(textPres.text, "hello");
    assert.equal(textPres.fill, "#111111");
    assert.equal(textPres.fontSize, "14");

    applyPresentation(text, { text: "world", fill: "#ff0000", fontSize: "18" });
    assert.equal(text.textContent, "world");
    assert.equal(text.getAttribute("fill"), "#ff0000");
    assert.equal(text.getAttribute("font-size"), "18");

    applyPresentation(rect, { fill: "#00ff00", stroke: "#0000ff" });
    assert.equal(rect.getAttribute("fill"), "#00ff00");
    assert.equal(rect.getAttribute("stroke"), "#0000ff");
  });

  it("accumulates translate transforms when dragging", () => {
    const text = fakeSvgElement("text", {}, "a");
    translateElement(text, 3, 4);
    assert.equal(text.getAttribute("transform"), "translate(3 4)");
    translateElement(text, 1, 2);
    assert.equal(text.getAttribute("transform"), "translate(4 6)");
  });
});

describe("FilePreview svg download wiring", () => {
  it("keeps the SVG editor and dual download entry points in FilePreview", async () => {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const src = await readFile(join(process.cwd(), "src/components/workbench/biomni/FilePreview.tsx"), "utf8");
    assert.match(src, /SvgFigureEditor/);
    assert.match(src, /panel\.downloadSvg/);
    assert.match(src, /panel\.downloadPng/);
    assert.match(src, /svgMarkupToPngBlob/);
  });
});

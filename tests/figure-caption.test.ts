import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CAPTION_MAX_FONT,
  CAPTION_MIN_FONT,
  FIGURE_CAPTION_MARK,
  captionCharWidth,
  measureCaptionLine,
  planFigureCaption,
  wrapCaption,
} from "../src/lib/plot/figure-caption";

/**
 * 实测报告里的「编辑图注」：点铅笔后侧栏只有一行提示，不选中任何元素就没有
 * 可写控件 —— 图注根本没落点。写入 DOM 的部分要用浏览器 DOM，没法在 node 里
 * 跑；能锁的是「写进哪个位置、给多高、怎么折行」这份排版计划，以及它必须
 * 幂等：同一段文字算两次必须得到同样的行。
 */

describe("caption metrics", () => {
  it("measures CJK wider than latin at the same size", () => {
    assert.ok(captionCharWidth("图", 12) > captionCharWidth("a", 12));
    assert.ok(captionCharWidth("a", 12) > captionCharWidth("i", 12));
  });

  it("measures a line as the sum of its characters", () => {
    assert.equal(measureCaptionLine("", 12), 0);
    const one = measureCaptionLine("A", 12);
    const three = measureCaptionLine("AAA", 12);
    assert.ok(Math.abs(three - one * 3) < 0.01);
  });
});

describe("caption wrapping", () => {
  it("keeps short text on one line", () => {
    assert.deepEqual(wrapCaption("Figure 1.", 400, 12), ["Figure 1."]);
  });

  it("honours hard line breaks", () => {
    assert.deepEqual(wrapCaption("a\nb", 400, 12), ["a", "b"]);
  });

  it("breaks a long latin run at a space instead of mid-word", () => {
    const lines = wrapCaption("alpha beta gamma delta", 70, 12);
    assert.ok(lines.length > 1, "text must wrap");
    for (const line of lines) {
      assert.ok(!/\balph$|\abeta$/.test(line), `must not split a word: ${line}`);
    }
    assert.equal(lines.join(" ").replace(/\s+/g, " "), "alpha beta gamma delta", "no characters are lost");
  });

  it("wraps CJK per character, which is the correct behaviour for chinese", () => {
    const lines = wrapCaption("各组的差异表达基因分布情况", 48, 12);
    assert.ok(lines.length > 1);
    assert.equal(lines.join(""), "各组的差异表达基因分布情况");
  });

  it("never emits empty lines", () => {
    for (const line of wrapCaption("a\n\n\nb", 400, 12)) assert.notEqual(line, "");
  });
});

describe("caption layout plan", () => {
  it("returns null for an empty caption so the caller can restore the viewBox", () => {
    assert.equal(planFigureCaption("", { width: 640, height: 480 }), null);
    assert.equal(planFigureCaption("   \n ", { width: 640, height: 480 }), null);
  });

  it("scales the font with the figure and clamps it", () => {
    assert.equal(planFigureCaption("x", { width: 100, height: 100 })!.fontSize, CAPTION_MIN_FONT);
    assert.equal(planFigureCaption("x", { width: 4000, height: 4000 })!.fontSize, CAPTION_MAX_FONT);
  });

  it("reserves exactly one block height for the caption", () => {
    const plan = planFigureCaption("Figure 1. Volcano plot of DEGs.", { width: 640, height: 480 })!;
    assert.equal(plan.lines.length, 1);
    assert.ok(Math.abs(plan.extraHeight - (plan.lineHeight + plan.pad * 2)) < 0.01);
  });

  it("grows the reserved height when the caption needs more lines", () => {
    const short = planFigureCaption("Figure 1.", { width: 320, height: 240 })!;
    const long = planFigureCaption(
      "Figure 1. Differentially expressed genes between case and control, coloured by log2 fold change and sized by mean normalized counts across three biological replicates.",
      { width: 320, height: 240 },
    )!;
    assert.ok(long.lines.length > short.lines.length);
    assert.ok(long.extraHeight > short.extraHeight);
  });

  it("is deterministic: the same caption always lays out the same way", () => {
    const box = { width: 512, height: 384 };
    const text = "图 1. 各组的差异表达基因分布（n = 3，FDR < 0.05）。";
    assert.deepEqual(planFigureCaption(text, box), planFigureCaption(text, box));
  });

  it("keeps the plan inside the figure width", () => {
    const box = { width: 480, height: 360 };
    const plan = planFigureCaption(
      "A very long caption that certainly has to be wrapped more than once before it fits the figure width.",
      box,
    )!;
    for (const line of plan.lines) {
      assert.ok(measureCaptionLine(line, plan.fontSize) <= box.width, `line overflows: ${line}`);
    }
  });

  it("exposes the marker the DOM writer looks for", () => {
    assert.equal(FIGURE_CAPTION_MARK, "data-bio-figure-caption");
  });
});

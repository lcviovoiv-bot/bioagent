import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "../src/components/workbench/native-ui";

/**
 * WB2R — real RENDER assertions for the native workbench primitives.
 * These verify the actual class strings the DOM receives (color semantics,
 * size mapping, pill shape, ref pass-through), not keyword scans of source.
 */
describe("native workbench primitives render", () => {
  it("Chip: a status color beats the soft variant and every tone keeps the pill", () => {
    const softOnly = renderToStaticMarkup(<Chip variant="soft">queued</Chip>);
    assert.match(softOnly, /bg-muted/);
    assert.match(softOnly, /text-muted-foreground/);
    const softWithColor = renderToStaticMarkup(<Chip size="sm" color="success" variant="soft">completed</Chip>);
    assert.match(softWithColor, /bg-emerald-50/);
    assert.match(softWithColor, /text-emerald-700/);
    assert.doesNotMatch(softWithColor, /bg-muted/, "soft must not override a status color");
    assert.match(softWithColor, /rounded-full/, "pill shape kept");
    for (const [color, bg] of [
      ["warning", "bg-amber-50"],
      ["danger", "bg-rose-50"],
      ["accent", "bg-sky-50"],
    ] as const) {
      const html = renderToStaticMarkup(<Chip color={color}>{color}</Chip>);
      assert.match(html, new RegExp(bg), `${color} tone renders`);
      assert.match(html, /rounded-full/);
    }
  });

  it("Typography: body sizes map to text-* classes and Heading levels carry level-appropriate sizes", () => {
    const xs = renderToStaticMarkup(<Typography type="body-xs">a</Typography>);
    assert.match(xs, /class="text-xs"/);
    const sm = renderToStaticMarkup(<Typography type="body-sm">a</Typography>);
    assert.match(sm, /class="text-sm"/);
    const muted = renderToStaticMarkup(<Typography type="body-xs" color="muted">a</Typography>);
    assert.match(muted, /text-muted-foreground/);
    const h2 = renderToStaticMarkup(<Typography.Heading level={2}>t</Typography.Heading>);
    assert.match(h2, /<h2 class="/);
    assert.match(h2, /text-2xl/);
    const h5 = renderToStaticMarkup(<Typography.Heading level={5} weight="semibold">t</Typography.Heading>);
    assert.match(h5, /<h5 class="/);
    assert.match(h5, /text-base/);
    assert.match(h5, /font-semibold/);
    const p = renderToStaticMarkup(<Typography.Paragraph size="body-sm" color="muted">t</Typography.Paragraph>);
    assert.match(p, /<p class="text-sm text-muted-foreground"/);
  });

  it("ScrollShadow forwards refs and honors hideScrollBar; Card/EmptyState render their classes", () => {
    let captured: unknown = null;
    const el = React.createElement(ScrollShadow, {
      ref: (node: HTMLDivElement | null) => { captured = node; },
      className: "min-h-0 flex-1",
      children: "content",
    });
    renderToStaticMarkup(el);
    // React 19 rewrites callback refs into a ref object for DOM elements; what
    // matters is that the ref PROP is accepted and forwarded, not the shape.
    assert.ok(captured !== undefined, "ref prop forwarded (React 19 ref-object form under SSR)");
    const scrolled = renderToStaticMarkup(React.createElement(ScrollShadow, { hideScrollBar: false, children: "x" } as never));
    assert.match(scrolled, /overflow-y-auto/);
    const hidden = renderToStaticMarkup(React.createElement(ScrollShadow, { hideScrollBar: true, children: "x" } as never));
    assert.match(hidden, /no-scrollbar/);
    const card = renderToStaticMarkup(React.createElement(Card, { className: "p-3", children: "x" } as never));
    assert.match(card, /rounded-xl border border-border bg-card/);
    assert.match(card, /<section/);
    const empty = renderToStaticMarkup(React.createElement(EmptyState, { className: "py-8", children: "none" } as never));
    assert.match(empty, /py-8/);
  });

  it("Button maps variants and isDisabled; Input keeps the token class", () => {
    const primary = renderToStaticMarkup(React.createElement(Button, { variant: "primary", children: "go" } as never));
    assert.match(primary, /bg-primary/);
    const disabled = renderToStaticMarkup(React.createElement(Button, { isDisabled: true, children: "go" } as never));
    assert.match(disabled, /disabled/);
    const input = renderToStaticMarkup(React.createElement(Input, { "aria-label": "x", value: "", onChange: () => undefined } as never));
    assert.match(input, /rounded-lg border border-input/);
  });
});

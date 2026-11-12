import React, { act, createElement as h } from "react";
import { after, before, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Message chrome: Copy / Retry / Like / Dislike handlers on MessageRow.
 * No thumbs API exists yet — like/dislike are local UI toggles only.
 */

let dom: import("jsdom").JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let MessageRow: typeof import("../src/components/workbench/biomni/task/ChatColumn").MessageRow;
let copyMessageContent: typeof import("../src/components/workbench/biomni/task/ChatColumn").copyMessageContent;
const previous = new Map<string, PropertyDescriptor | undefined>();

before(async () => {
  const { JSDOM } = await import("jsdom");
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: globalThis.fetch,
  };
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ MessageRow, copyMessageContent } = await import("../src/components/workbench/biomni/task/ChatColumn"));
});

after(() => {
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function mount(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return {
    host,
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("copyMessageContent", () => {
  it("writes the message body through the Clipboard API", async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text);
        },
      },
    });
    copyMessageContent("hello genome");
    await Promise.resolve();
    assert.deepEqual(writes, ["hello genome"]);
  });

  it("no-ops on empty content without throwing", () => {
    assert.doesNotThrow(() => copyMessageContent(""));
  });
});

describe("MessageRow chrome — last assistant Like/Dislike/Copy", () => {
  it("toggles like/dislike locally and copies content", async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text);
        },
      },
    });

    const { host, unmount } = mount(
      <MessageRow
        message={{ id: "a1", role: "assistant", content: "assistant answer" }}
        isLastAssistant
      />,
    );

    const like = host.querySelector('[data-message-action="like"]') as HTMLButtonElement;
    const dislike = host.querySelector('[data-message-action="dislike"]') as HTMLButtonElement;
    const copy = host.querySelector('[data-message-action="copy"]') as HTMLButtonElement;
    assert.ok(like);
    assert.ok(dislike);
    assert.ok(copy);
    assert.equal(like.getAttribute("aria-pressed"), "false");
    assert.equal(dislike.getAttribute("aria-pressed"), "false");

    await act(async () => {
      like.click();
    });
    assert.equal(like.getAttribute("aria-pressed"), "true");
    assert.equal(like.getAttribute("data-active"), "true");
    assert.equal(dislike.getAttribute("aria-pressed"), "false");

    await act(async () => {
      dislike.click();
    });
    assert.equal(like.getAttribute("aria-pressed"), "false");
    assert.equal(dislike.getAttribute("aria-pressed"), "true");

    await act(async () => {
      dislike.click();
    });
    assert.equal(dislike.getAttribute("aria-pressed"), "false");

    await act(async () => {
      copy.click();
    });
    await Promise.resolve();
    assert.deepEqual(writes, ["assistant answer"]);

    unmount();
  });

  it("hides like/dislike/copy chrome when not the last assistant", () => {
    const { host, unmount } = mount(
      <MessageRow
        message={{ id: "a0", role: "assistant", content: "older" }}
        isLastAssistant={false}
      />,
    );
    assert.equal(host.querySelector('[data-message-action="like"]'), null);
    assert.equal(host.querySelector('[data-message-action="dislike"]'), null);
    assert.equal(host.querySelector('[data-message-action="copy"]'), null);
    unmount();
  });

  it("shows fork-from-here-copying and cut marker while forking", () => {
    const { host, unmount } = mount(
      <MessageRow
        message={{ id: "a1", role: "assistant", content: "assistant answer" }}
        isLastAssistant
        forkingMessageId="a1"
      />,
    );
    const copying = host.querySelector('[data-testid="fork-from-here-copying"]');
    const cut = host.querySelector('[data-testid="fork-cut-marker"]');
    assert.ok(copying);
    assert.equal(copying?.getAttribute("aria-busy"), "true");
    assert.match(copying?.textContent ?? "", /正在复制/);
    assert.ok(cut);
    assert.equal(host.querySelector('[data-testid="fork-from-here"]'), null);
    unmount();
  });
});

describe("MessageRow chrome — user Retry/Copy", () => {
  it("copies user content and invokes onRetry when provided", async () => {
    const writes: string[] = [];
    const retries: number[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text);
        },
      },
    });

    const { host, unmount } = mount(
      <MessageRow
        message={{ id: "u1", role: "user", content: "rerun this query" }}
        onRetry={() => {
          retries.push(1);
        }}
      />,
    );

    const retry = host.querySelector('[data-message-action="retry"]') as HTMLButtonElement;
    const copy = host.querySelector('[data-message-action="copy"]') as HTMLButtonElement;
    assert.ok(retry);
    assert.equal(retry.disabled, false);

    await act(async () => {
      retry.click();
      copy.click();
    });
    await Promise.resolve();
    assert.deepEqual(retries, [1]);
    assert.deepEqual(writes, ["rerun this query"]);
    unmount();
  });

  it("disables Retry when onRetry is omitted", () => {
    const { host, unmount } = mount(
      <MessageRow message={{ id: "u0", role: "user", content: "old" }} />,
    );
    const retry = host.querySelector('[data-message-action="retry"]') as HTMLButtonElement;
    assert.ok(retry);
    assert.equal(retry.disabled, true);
    unmount();
  });
});

describe("MessageRow chrome — SSR static markup", () => {
  test("last assistant row exposes feedback chrome with default aria-pressed=false", () => {
    const html = renderToStaticMarkup(
      h(MessageRow, {
        message: { id: "a-ssr", role: "assistant", content: "markdown body" },
        isLastAssistant: true,
      }),
    );
    assert.match(html, /data-message-action="like"/);
    assert.match(html, /data-message-action="dislike"/);
    assert.match(html, /data-message-action="copy"/);
    assert.match(html, /aria-pressed="false"/);
    assert.match(html, /aria-label="赞"/);
    assert.match(html, /aria-label="踩"/);
  });

  test("user row exposes retry disabled without handler and copy action", () => {
    const html = renderToStaticMarkup(
      h(MessageRow, {
        message: { id: "u-ssr", role: "user", content: "question" },
      }),
    );
    assert.match(html, /data-message-action="retry"/);
    assert.match(html, /data-message-action="copy"/);
    assert.match(html, /\bdisabled=""/);
    assert.match(html, /aria-label="重试"/);
    assert.match(html, /aria-label="复制"/);
  });

  test("non-last assistant omits like/dislike/copy markers in SSR output", () => {
    const html = renderToStaticMarkup(
      h(MessageRow, {
        message: { id: "a-old", role: "assistant", content: "older turn" },
        isLastAssistant: false,
      }),
    );
    assert.doesNotMatch(html, /data-message-action="like"/);
    assert.doesNotMatch(html, /data-message-action="dislike"/);
    assert.doesNotMatch(html, /data-message-action="copy"/);
  });
});

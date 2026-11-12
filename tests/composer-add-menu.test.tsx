import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import type { UploadedFile } from "../src/lib/uploads/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

test("composer menu attaches existing files by ID and opens supported settings", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  const requested: string[] = [];
  const uploadedNames: string[] = [];
  const globals = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  install("window", dom.window);
  for (const key of ["document", "navigator", "Node", "Element", "HTMLElement", "MutationObserver", "CustomEvent", "localStorage"] as const) {
    install(key, dom.window[key]);
  }
  install("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  install("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  install("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  install("IS_REACT_ACT_ENVIRONMENT", true);
  install("fetch", async (href: string, init?: RequestInit) => {
    requested.push(href);
    if (href === "/api/projects") {
      return Response.json({ files: [
        { id: "file-1", name: "sample.csv", kind: "csv", uploadMethod: "chunked" },
        { id: "output", name: "output.csv", kind: "output" },
      ] });
    }
    if (href === "/api/files") {
      const file = (init?.body as FormData).get("file") as File;
      uploadedNames.push(file.name);
      return Response.json({ file: { id: "uploaded-" + file.name, name: file.name } });
    }
    assert.equal(href, "/api/settings/connectors");
    return Response.json({ mcpServers: [{ key: "github", name: "GitHub", enabled: true, connected: true }] });
  });
  t.after(() => {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  });

  const [{ createRoot }, { ComposerAddMenu }, { LocaleProvider }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/ComposerAddMenu"),
    import("../src/lib/i18n"),
  ]);
  const nav: string[] = [];
  const records: UploadedFile[] = [];
  const legacy: string[][] = [];
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);
  const trigger = () => document.querySelector<HTMLButtonElement>('[data-testid="composer-add-trigger"]')!;
  const button = (label: string) => {
    const result = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
    assert.ok(result, label);
    return result;
  };
  const click = async (item: HTMLElement) => act(async () => item.click());
  try {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <LocaleProvider initialLocale="en">
          <ComposerAddMenu
            onAttachFileRecords={(files) => records.push(...files)}
            onAttachFiles={(files) => legacy.push(files)}
            onNavigate={(href) => nav.push(href)}
            size="xs"
          />
        </LocaleProvider>
      </AppRouterContext.Provider>,
    ));
    assert.equal(trigger().ariaLabel, "Add to your message");
    Object.defineProperty(window, "innerWidth", { value: 380, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 420, configurable: true });
    trigger().parentElement!.getBoundingClientRect = () => new dom.window.DOMRect(350, 320, 28, 28);
    await click(trigger());
    const menu = document.querySelector<HTMLElement>('[data-testid="composer-add-menu"]')!;
    assert.equal(menu.parentElement, document.body);
    assert.equal(menu.style.left, "132px");
    assert.equal(menu.style.bottom, "108px");
    assert.equal(menu.style.maxHeight, "304px");
    const labels = () => Array.from(
      document.querySelectorAll('[data-testid="composer-add-menu"] button'), (item) => item.textContent?.trim(),
    );
    assert.deepEqual(labels(), [
      "Upload files", "Upload folder", "Select from uploaded files", "Import from cloud storage",
      "Draw molecule", "ResourcesType#", "SkillsType+", "Connectors", "External integrations", "Alerts",
    ]);
    await click(button("Select from uploaded files"));
    assert.equal(document.querySelector('input[aria-label="output.csv"]'), null);
    await click(document.querySelector<HTMLInputElement>('input[aria-label="sample.csv"]')!);
    await click(button("Add (1)"));
    assert.deepEqual(records, [{ id: "file-1", name: "sample.csv", method: "chunked" }]);
    assert.deepEqual(legacy, []);
    assert.deepEqual(requested, ["/api/projects"]);

    await click(trigger());
    await click(button("Import from cloud storage"));
    await click(document.querySelector<HTMLInputElement>('input[aria-label="sample.csv"]')!);
    await click(button("Add (1)"));
    assert.equal(records.length, 2);
    assert.deepEqual(requested, ["/api/projects", "/api/projects"]);

    await click(trigger());
    await click(button("Connectors"));
    assert.match(document.querySelector('[data-testid="composer-connectors-menu"]')?.textContent ?? "", /GitHubConnected/);
    await click(button("Manage connectors"));
    await click(trigger());
    await click(button("External integrations"));
    await click(trigger());
    await click(button("Alerts"));
    assert.ok(document.querySelector('[data-testid="composer-alerts-menu"]'));
    await click(button("Manage alerts"));
    assert.deepEqual(nav, ["/settings?section=connectors", "/settings?section=integrations", "/settings?section=scheduled"]);

    for (const [item, input, filename] of [
      ["Upload files", "composer-file-input", "upload.csv"],
      ["Upload folder", "composer-folder-input", "nested.csv"],
    ]) {
      await click(trigger());
      await click(button(item));
      const fileInput = document.querySelector<HTMLInputElement>('[data-testid="' + input + '"]')!;
      if (input === "composer-folder-input") assert.ok(fileInput.hasAttribute("webkitdirectory"));
      Object.defineProperty(fileInput, "files", { value: [new File(["example"], filename)] });
      await act(async () => { fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    }
    assert.deepEqual(uploadedNames, ["upload.csv", "nested.csv"]);
    assert.deepEqual(records.slice(2).map(({ id, name, method }) => ({ id, name, method })), [
      { id: "uploaded-upload.csv", name: "upload.csv", method: "direct" },
      { id: "uploaded-nested.csv", name: "nested.csv", method: "direct" },
    ]);

    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <LocaleProvider key="zh" initialLocale="zh">
          <ComposerAddMenu onNavigate={() => {}} />
        </LocaleProvider>
      </AppRouterContext.Provider>,
    ));
    assert.equal(trigger().ariaLabel, "添加到消息");
    await click(trigger());
    assert.deepEqual(labels(), [
      "上传文件", "上传文件夹", "从已上传文件选择", "从云存储导入",
      "绘制分子", "资源输入#", "技能输入+", "连接器", "外部集成", "提醒",
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});


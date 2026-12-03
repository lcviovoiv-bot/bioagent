/**
 * Ketcher 编辑器配置（逐项对齐上游模块 2190，`7726.801e779772179f01.js`）。
 *
 * 上游原样（INV-01 §2.3e）：
 *
 *   var provider = new StandaloneStructServiceProvider();
 *   const hiddenButtons = { recognize:{hidden:true}, miew:{hidden:true},
 *                           help:{hidden:true}, about:{hidden:true}, fullscreen:{hidden:true} };
 *   <Editor staticResourcesUrl="" structServiceProvider={provider}
 *           buttons={hiddenButtons} disableMacromoleculesEditor
 *           errorHandler={e => console.error("[ketcher]", e)}
 *           onInit={async k => { if (initialMolfile !== undefined) await k.setMolecule(initialMolfile);
 *                                onReady(() => k.getMolfile("v2000")); }} />
 *
 * 这些值放在**纯 TS 模块**里而不是 `.tsx` 里，原因有两个：
 *   1. `MoleculeDialog.tsx` 是 `"use client"` + 引 `ketcher-react/dist/index.css`，
 *      Node 下不可导入（既有验收测试 `tests/acceptance-molecule-roundtrip.test.ts`
 *      已把这条咬死），配置若写在组件里就没法单测；
 *   2. 配置是契约（六个隐藏按钮、导出格式、宏分子开关），值得被测试直接断言。
 */

/** 导出格式固定 V2000（上游 `getMolfile("v2000")`）。 */
export const KETCHER_EXPORT_FORMAT = "v2000" as const;

/** 静态资源根：空串 = 走站点根（上游同值）。 */
export const KETCHER_STATIC_RESOURCES_URL = "";

/** 隐藏按钮组：与上游六个键逐字一致。 */
export const KETCHER_HIDDEN_BUTTONS = {
  recognize: { hidden: true },
  miew: { hidden: true },
  help: { hidden: true },
  about: { hidden: true },
  fullscreen: { hidden: true },
} as const;

export type KetcherHiddenButtonKey = keyof typeof KETCHER_HIDDEN_BUTTONS;

/** `<Editor>` 上除 provider / onInit 外的配置项（可整包对比断言）。 */
export const KETCHER_EDITOR_OPTIONS = {
  staticResourcesUrl: KETCHER_STATIC_RESOURCES_URL,
  buttons: KETCHER_HIDDEN_BUTTONS,
  disableMacromoleculesEditor: true,
} as const;

/** 日志前缀：与上游 `[ketcher]` 一致，便于线上排查。 */
export const KETCHER_LOG_PREFIX = "[ketcher]";

/** 弹窗文案（上游原文，不翻译，避免与商业版截图对不上）。 */
export const KETCHER_DIALOG_COPY = {
  descriptionReplaceOrAdd:
    "Change the structure, then save it in place or add it as a new molecule",
  descriptionAdd: "Draw a structure to add to the file",
  titleAdd: "Add molecule",
  saveInPlace: "Save changes",
  saveAsNew: "Add as new molecule",
  keepAll: "Keep all",
  keepHint:
    "Unticked values are left out of the saved molecule, because they may not describe the new structure.",
  keepTitle: "Keep values",
  invalidStructure: "Draw a valid structure first.",
} as const;

/** `Edit molecule <row+1> in '<structureFieldName>'`（行号从 1 开始）。 */
export function ketcherDialogTitle(input: { rowIndex?: number; fieldName?: string }): string {
  if (input.rowIndex === undefined) {
    return input.fieldName ? `Add molecule to '${input.fieldName}'` : KETCHER_DIALOG_COPY.titleAdd;
  }
  const position = input.rowIndex + 1;
  if (!input.fieldName) return `Edit molecule ${position}`;
  return `Edit molecule ${position} in '${input.fieldName}'`;
}

/** Ketcher 实例上本模块用到的最小面。 */
export type KetcherLike = { getMolfile(format?: string): Promise<string> };

/**
 * 取回 V2000 molblock 并做非空校验。
 *
 * `getMolfile` 在画布为空时可能返回空串或只有头部的 molblock —— 两者都不能
 * 落盘。判据放在这里，是为了让「空画布」这件事在**任何**调用方都一致。
 */
export async function readKetcherMolfile(ketcher: KetcherLike): Promise<string | null> {
  const molfile = await ketcher.getMolfile(KETCHER_EXPORT_FORMAT);
  if (typeof molfile !== "string") return null;
  const trimmed = molfile.trim();
  if (!trimmed) return null;
  if (!trimmed.includes("V2000")) return null;
  return trimmed;
}

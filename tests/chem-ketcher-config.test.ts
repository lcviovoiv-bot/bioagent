/**
 * Ketcher standalone 配置与 `.mol` 导出契约（INV-01 D-5 / 模块 2190）。
 *
 * 配置放在纯 TS 模块里就是为了能被这里直接断言：六个隐藏按钮、`v2000`、
 * `disableMacromoleculesEditor`、`staticResourcesUrl:""`、`[ketcher]` 日志前缀。
 * 再加一条源码级断言：`MoleculeDialog.tsx` 必须消费这份配置、必须用
 * `readKetcherMolfile`（即 `getMolfile("v2000")`）导出、且必须保留编排器
 * 既有的 `onAdd` 契约 —— 这三条任何一条被改掉都会静默破坏往返或绘制上传。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  KETCHER_DIALOG_COPY,
  KETCHER_EDITOR_OPTIONS,
  KETCHER_EXPORT_FORMAT,
  KETCHER_HIDDEN_BUTTONS,
  KETCHER_LOG_PREFIX,
  KETCHER_STATIC_RESOURCES_URL,
  ketcherDialogTitle,
  readKetcherMolfile,
} from "../src/lib/chem/ketcher-config";

const MOLFILE = [
  "ethanol",
  "  Mrv 2D",
  "",
  "  3  2  0  0  0  0            999 V2000",
  "   -1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END",
].join("\n");

describe("Ketcher standalone options", () => {
  it("hides exactly the five buttons the commercial build hides", () => {
    assert.deepEqual(Object.keys(KETCHER_HIDDEN_BUTTONS), [
      "recognize",
      "miew",
      "help",
      "about",
      "fullscreen",
    ]);
    for (const button of Object.values(KETCHER_HIDDEN_BUTTONS)) {
      assert.deepEqual(button, { hidden: true });
    }
  });

  it("exports V2000 and disables the macromolecules editor", () => {
    assert.equal(KETCHER_EXPORT_FORMAT, "v2000");
    assert.equal(KETCHER_STATIC_RESOURCES_URL, "");
    assert.deepEqual(KETCHER_EDITOR_OPTIONS, {
      staticResourcesUrl: "",
      buttons: KETCHER_HIDDEN_BUTTONS,
      disableMacromoleculesEditor: true,
    });
    assert.equal(KETCHER_LOG_PREFIX, "[ketcher]");
  });

  it("keeps the upstream dialog copy verbatim", () => {
    assert.equal(KETCHER_DIALOG_COPY.saveInPlace, "Save changes");
    assert.equal(KETCHER_DIALOG_COPY.saveAsNew, "Add as new molecule");
    assert.equal(KETCHER_DIALOG_COPY.keepTitle, "Keep values");
    assert.equal(KETCHER_DIALOG_COPY.keepAll, "Keep all");
    assert.equal(KETCHER_DIALOG_COPY.invalidStructure, "Draw a valid structure first.");
  });
});

describe("dialog title", () => {
  it("numbers the row from 1 and quotes the structure column", () => {
    assert.equal(ketcherDialogTitle({ rowIndex: 0, fieldName: "SMILES" }), "Edit molecule 1 in 'SMILES'");
    assert.equal(ketcherDialogTitle({ rowIndex: 41, fieldName: "structure" }), "Edit molecule 42 in 'structure'");
    assert.equal(ketcherDialogTitle({ rowIndex: 3 }), "Edit molecule 4");
  });

  it("falls back to the add wording when there is no row", () => {
    assert.equal(ketcherDialogTitle({ fieldName: "SMILES" }), "Add molecule to 'SMILES'");
    assert.equal(ketcherDialogTitle({}), "Add molecule");
  });
});

describe("readKetcherMolfile", () => {
  it("requests V2000 explicitly", async () => {
    const asked: (string | undefined)[] = [];
    const molfile = await readKetcherMolfile({
      async getMolfile(format) {
        asked.push(format);
        return MOLFILE;
      },
    });
    assert.equal(molfile, MOLFILE);
    assert.deepEqual(asked, ["v2000"]);
  });

  it("rejects an empty canvas and a non-V2000 payload", async () => {
    assert.equal(await readKetcherMolfile({ getMolfile: async () => "" }), null);
    assert.equal(await readKetcherMolfile({ getMolfile: async () => "   " }), null);
    assert.equal(
      await readKetcherMolfile({ getMolfile: async () => "counts line says V3000 instead" }),
      null,
    );
    assert.equal(
      await readKetcherMolfile({ getMolfile: async () => null as unknown as string }),
      null,
    );
  });
});

describe("MoleculeDialog wiring", () => {
  const source = readFileSync(
    resolve("src/components/workbench/MoleculeDialog.tsx"),
    "utf8",
  );
  /** 注释里可以提到 `getSmiles()`（解释为什么不这么做），代码里不行。 */
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it("consumes the shared config instead of inlining its own", () => {
    assert.match(source, /KETCHER_EDITOR_OPTIONS\.buttons/);
    assert.match(source, /KETCHER_EDITOR_OPTIONS\.disableMacromoleculesEditor/);
    assert.match(source, /KETCHER_EDITOR_OPTIONS\.staticResourcesUrl/);
    assert.match(source, /KETCHER_LOG_PREFIX/);
    assert.doesNotMatch(source, /buttons=\{\{/);
  });

  it("exports through readKetcherMolfile, never through getSmiles()", () => {
    assert.match(code, /readKetcherMolfile\(/);
    assert.doesNotMatch(code, /getSmiles\(/);
  });

  it("keeps the composer contract (`onAdd`) working alongside the edit contract", () => {
    assert.match(source, /onAdd: \(file: File\) => boolean \| Promise<boolean>/);
    assert.match(source, /onSubmit: \(commit: MoleculeCommit\)/);
    assert.match(source, /moleculeFileNameFor/);
  });

  it("restores the snapshot molblock into the canvas on init", () => {
    assert.match(source, /setMolecule\?\.\(snapshot\.molblock\)/);
  });
});

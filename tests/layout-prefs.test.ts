import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PANEL_VISIBILITY,
  LAYOUT_PANEL_ORDER,
  LAYOUT_PREFS_STORAGE_KEY,
  isDefaultVisibility,
  parsePanelVisibility,
  readPanelVisibility,
  serializePanelVisibility,
  writePanelVisibility,
  type PrefStorage,
} from "../src/lib/workbench/layout-prefs";

/**
 * P2-4 `notes-layout-persist`：把「笔记」取消勾选后刷新，四个分区又全回来了 ——
 * 显隐只有内存 state，而拖拽宽度是有 storageKey 的。这里锁住编解码与容错口径，
 * 顺手锁住「存不进去也不能炸」：无痕模式下写 localStorage 会直接抛异常。
 */

function fakeStorage(seed: Record<string, string> = {}): PrefStorage & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

function throwingStorage(): PrefStorage {
  return {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
}

describe("panel visibility codec", () => {
  it("serializes in a fixed key order so the same state is the same bytes", () => {
    assert.equal(
      serializePanelVisibility({ notes: false, todo: true }),
      "todo:1,results:1,compute:1,notes:0,swarm:0",
    );
    // 集群默认关闭：不传就必须写成 0，否则「没提过它」会被读成「用户打开过」。
    assert.equal(
      serializePanelVisibility({ ...DEFAULT_PANEL_VISIBILITY }),
      "todo:1,results:1,compute:1,notes:1,swarm:0",
    );
  });

  it("round-trips every combination", () => {
    for (const todo of [true, false]) {
      for (const results of [true, false]) {
        for (const compute of [true, false]) {
          for (const notes of [true, false]) {
            for (const swarm of [true, false]) {
              const state = { todo, results, compute, notes, swarm };
              assert.deepEqual(parsePanelVisibility(serializePanelVisibility(state)), state);
            }
          }
        }
      }
    }
  });

  it("defaults everything to visible for an empty or missing value", () => {
    assert.deepEqual(parsePanelVisibility(null), DEFAULT_PANEL_VISIBILITY);
    assert.deepEqual(parsePanelVisibility(undefined), DEFAULT_PANEL_VISIBILITY);
    assert.deepEqual(parsePanelVisibility(""), DEFAULT_PANEL_VISIBILITY);
    assert.deepEqual(parsePanelVisibility("   "), DEFAULT_PANEL_VISIBILITY);
  });

  it("ignores unknown keys, junk values and malformed entries", () => {
    const parsed = parsePanelVisibility("todo:1,bogus:0,compute:maybe,no-colon,notes:0");
    assert.equal(parsed.todo, true);
    assert.equal(parsed.compute, true, "invalid flag falls back to default");
    assert.equal(parsed.notes, false);
    assert.equal("bogus" in parsed, false, "unknown panel never leaks into state");
  });

  it("keeps a missing key at its default so a new panel is never silently hidden", () => {
    // 老版本只存过 todo/notes，results 与 compute 是后加的，swarm 是 2026-11-27 加的第五块。
    const parsed = parsePanelVisibility("todo:0,notes:0");
    assert.equal(parsed.todo, false);
    assert.equal(parsed.notes, false);
    assert.equal(parsed.results, true);
    assert.equal(parsed.compute, true);
    assert.equal(parsed.swarm, false, "缺键取默认值，而 swarm 的默认是关");
  });

  it("lets the last duplicate win", () => {
    assert.equal(parsePanelVisibility("notes:0,notes:1").notes, true);
    assert.equal(parsePanelVisibility("notes:1,notes:0").notes, false);
  });

  it("accepts true/false/on/off spellings", () => {
    assert.equal(parsePanelVisibility("notes:false").notes, false);
    assert.equal(parsePanelVisibility("notes:off").notes, false);
    assert.equal(parsePanelVisibility("notes:TRUE").notes, true);
    assert.equal(parsePanelVisibility("notes:on").notes, true);
  });
});

describe("panel visibility storage", () => {
  it("writes under one predictable key and reads it back", () => {
    const storage = fakeStorage();
    assert.equal(writePanelVisibility(storage, { ...DEFAULT_PANEL_VISIBILITY, notes: false }), true);
    assert.equal(
      storage.data[LAYOUT_PREFS_STORAGE_KEY],
      "todo:1,results:1,compute:1,notes:0,swarm:0",
    );
    assert.equal(readPanelVisibility(storage).notes, false);
  });

  it("falls back to all-visible when the stored value is garbage", () => {
    assert.deepEqual(
      readPanelVisibility(fakeStorage({ [LAYOUT_PREFS_STORAGE_KEY]: "%%%" })),
      DEFAULT_PANEL_VISIBILITY,
    );
  });

  it("never throws when storage is unavailable (private mode)", () => {
    assert.deepEqual(readPanelVisibility(throwingStorage()), DEFAULT_PANEL_VISIBILITY);
    assert.equal(writePanelVisibility(throwingStorage(), { notes: false }), false);
    assert.deepEqual(readPanelVisibility(null), DEFAULT_PANEL_VISIBILITY);
    assert.equal(writePanelVisibility(undefined, { notes: false }), false);
  });
});

describe("reset affordance", () => {
  it("knows when the layout is already default", () => {
    assert.equal(isDefaultVisibility(DEFAULT_PANEL_VISIBILITY), true);
    assert.equal(isDefaultVisibility({ ...DEFAULT_PANEL_VISIBILITY, notes: false }), false);
    // 「默认」不再是「全开」：集群默认关，把它打开同样算改过。
    assert.equal(isDefaultVisibility({ ...DEFAULT_PANEL_VISIBILITY, swarm: true }), false);
  });

  it("put the fifth panel in the stack but keep it off by default", () => {
    // 顺序即堆叠顺序：集群排在最后，不会插在「笔记」与输入卡之间改变既有观感。
    assert.deepEqual([...LAYOUT_PANEL_ORDER], ["todo", "results", "compute", "notes", "swarm"]);
    assert.equal(DEFAULT_PANEL_VISIBILITY.swarm, false);
    assert.equal(DEFAULT_PANEL_VISIBILITY.todo, true);
  });
});

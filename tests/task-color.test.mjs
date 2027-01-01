import assert from "node:assert/strict";
import test from "node:test";
import { checkColor, colorRoles, contrast, cssHex, parseHex } from "../src/task-color.ts";

test("folder-preset and custom colours use NextTodo light, dark and glyph roles", () => {
  assert.deepEqual(colorRoles("#e5d513"), { on: "#171d1a", light: "#beb10d", dark: "#e5d513" });
  assert.deepEqual(colorRoles("#123456"), { on: "#ffffff", light: "#123456", dark: "#626b7b" });
  assert.deepEqual(colorRoles("#ffffff"), { on: "#171d1a", light: "#aeaeae", dark: "#ffffff" });
  assert.deepEqual(colorRoles("#080808"), { on: "#ffffff", light: "#080808", dark: "#6a6a6a" });
  assert.equal(parseHex("#A23DE4"), "#a23de4");
  assert.equal(parseHex("blue"), null);
  assert.equal(cssHex("rgb(32, 113, 243)"), "#2071f3");
});

test("check colours inherit the nearest valid folder accent without changing data", () => {
  const folders = [
    { id: "root", parent_id: null, color: "blue" },
    { id: "branch", parent_id: "root", color: null },
    { id: "leaf", parent_id: "branch", color: "purple" },
    { id: "custom", parent_id: "root", color: "#123456" },
    { id: "plain", parent_id: null, color: null },
    { id: "loop-a", parent_id: "loop-b", color: "future-preset" },
    { id: "loop-b", parent_id: "loop-a", color: null },
  ];
  assert.deepEqual(checkColor("branch", folders), { accent: "#2071f3", on: "#ffffff", source: "blue" });
  assert.deepEqual(checkColor("leaf", folders), { accent: "#a23de4", on: "#ffffff", source: "purple" });
  assert.deepEqual(checkColor("custom", folders, { dark: true }), { accent: "#626b7b", on: "#ffffff", source: "#123456" });
  assert.equal(checkColor("plain", folders), null);
  assert.equal(checkColor("missing", folders), null);
  assert.equal(checkColor("loop-a", folders), null);
  assert.equal(contrast("#beb10d", "#171d1a") >= 4.5, true);
  assert.deepEqual(folders[0], { id: "root", parent_id: null, color: "blue" });
});

test("plugin theme palette values override presets and keep readable glyphs", () => {
  const folders = [{ id: "folder", parent_id: null, color: "yellow" }];
  const accent = "#f5f5e0";
  assert.deepEqual(checkColor("folder", folders, { presetColors: new Map([["yellow", accent]]) }),
    { accent, on: "#171d1a", source: "yellow" });
  assert.deepEqual(checkColor("folder", folders, { dark: true, presetColors: new Map([["yellow", "#eecc00"]]) }),
    { accent: "#eecc00", on: "#171d1a", source: "yellow" });
});

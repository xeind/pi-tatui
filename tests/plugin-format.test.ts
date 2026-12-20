import assert from "node:assert/strict";
import { test } from "node:test";
import { PLUGINS, pluginOff, pluginOfPatch, withPlugin } from "../compact-tool-rows/plugin-format.ts";

test("a plugin is off only when the plugins block sets it false; chatAnimations: false still counts", () => {
  assert.equal(pluginOff({}, "board"), false);
  assert.equal(pluginOff({ plugins: { board: true } }, "board"), false);
  assert.equal(pluginOff({ plugins: { board: false } }, "board"), true);
  assert.equal(pluginOff({ chatAnimations: false }, "chatAnimations"), true);
});

test("off writes false, on removes the key, and an empty block goes", () => {
  const off = withPlugin({ motion: "off" }, "board", false);
  assert.deepEqual(off, { motion: "off", plugins: { board: false } });
  assert.deepEqual(withPlugin(off, "board", true), { motion: "off" });
  assert.deepEqual(withPlugin({ chatAnimations: false }, "chatAnimations", true), {});
});

test("every patch belongs to one plugin, and names are unique", () => {
  for (const feature of ["prompt bar", "queued messages", "user bash rows", "compaction line", "thinking line", "fullscreen hover", "code panel", "code copy", "screen fx"] as const) {
    assert.ok(pluginOfPatch(feature), feature);
  }
  assert.equal(new Set(PLUGINS.map((plugin) => plugin.name)).size, PLUGINS.length);
});

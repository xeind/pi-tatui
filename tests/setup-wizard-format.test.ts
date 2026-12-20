import assert from "node:assert/strict";
import { test } from "node:test";
import { initialChoices, themeChoices, wizardSettings } from "../compact-tool-rows/setup-wizard-format.ts";

const PLUGINS = ["board", "confetti", "chatAnimations"];
const quiet = { motion: "reduced", plugins: { confetti: false } };
const themes = new Map<string, Record<string, unknown>>([
  ["default", {}],
  ["quiet", quiet],
]);

test("the wizard opens on the file's theme, motion and plugins", () => {
  assert.deepEqual(initialChoices({ theme: "quiet", motion: "off" }, themes, PLUGINS, "default"), { theme: "quiet", motion: "off", off: ["confetti"] });
  assert.deepEqual(initialChoices({ theme: "nope" }, themes, PLUGINS, "default"), { theme: "default", motion: "full", off: [] });
  assert.deepEqual(initialChoices({ chatAnimations: false }, themes, PLUGINS, "default").off, ["chatAnimations"]);
});

test("landing on a theme takes its motion; the file's plugin switches stay", () => {
  assert.deepEqual(themeChoices({ motion: "off", plugins: { board: false } }, "quiet", quiet, PLUGINS), { theme: "quiet", motion: "reduced", off: ["board", "confetti"] });
});

test("the file keeps its other keys and gets only what differs from the theme", () => {
  const file = { $schema: "old", rows: { tail: true }, motion: "off", plugins: { board: false, other: false } };
  assert.deepEqual(wizardSettings(file, { theme: "quiet", motion: "reduced", off: ["confetti"] }, quiet, PLUGINS, "./s.json"), {
    $schema: "./s.json",
    theme: "quiet",
    rows: { tail: true },
    plugins: { other: false },
  });
  assert.deepEqual(wizardSettings({}, { theme: "quiet", motion: "full", off: ["board"] }, quiet, PLUGINS, "./s.json"), {
    $schema: "./s.json",
    theme: "quiet",
    motion: "full",
    plugins: { board: false, confetti: true },
  });
  assert.deepEqual(wizardSettings({ chatAnimations: false }, { theme: "default", motion: "full", off: [] }, {}, PLUGINS, "./s.json"), { $schema: "./s.json", theme: "default" });
});

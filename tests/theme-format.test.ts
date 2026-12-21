import assert from "node:assert/strict";
import { test } from "node:test";
import { type ThemeEntry, mergeSettings, parseTheme, themedSettings } from "../compact-tool-rows/theme-format.ts";

const quiet: ThemeEntry = { name: "quiet", description: "", source: "built-in", settings: { motion: "reduced", rows: { running: "breathe", tail: true } }, problems: [] };
const find = (name: string) => (name === "quiet" ? quiet : undefined);

test("objects merge at every depth and the upper value wins", () => {
  assert.deepEqual(mergeSettings({ rows: { running: "breathe", tail: true }, motion: "off" }, { rows: { running: "sweep" }, colors: { error: "#000000" } }), {
    rows: { running: "sweep", tail: true },
    motion: "off",
    colors: { error: "#000000" },
  });
  assert.deepEqual(mergeSettings({ colors: { tree: { accent: "text" } } }, { colors: { tree: { muted: "dim" } } }), { colors: { tree: { accent: "text", muted: "dim" } } });
});

test("pi-tatui.json is drawn over the theme it names", () => {
  const { text, theme, problems } = themedSettings(JSON.stringify({ theme: "quiet", rows: { running: "sweep" } }), find);
  assert.deepEqual(JSON.parse(text), { motion: "reduced", rows: { running: "sweep", tail: true }, theme: "quiet" });
  assert.equal(theme, "quiet");
  assert.deepEqual(problems, []);
});

test("a colour the file maps to itself counts as unset: the theme's colour for that token applies", () => {
  const neon: ThemeEntry = { name: "neon", description: "", source: "built-in", settings: { colors: { accent: "#ff2bd6" } }, problems: [] };
  const { text } = themedSettings(JSON.stringify({ theme: "neon", colors: { accent: "accent", text: "text", error: "#C34043" } }), () => neon);
  assert.deepEqual(JSON.parse(text).colors, { accent: "#ff2bd6", error: "#C34043" });
});

test("no theme, an unknown theme or a broken file leaves the text as it was", () => {
  for (const source of ['{"rows":{"tail":true}}', '{"theme":"nope","motion":"off"}', "{ broken"]) assert.equal(themedSettings(source, find).text, source);
  assert.deepEqual(themedSettings('{"theme":"nope"}', find).problems, ['unknown theme "nope", ignored']);
});

test("a theme file is checked against the settings schema, loaders and loaderPack too", () => {
  assert.deepEqual(parseTheme("x", JSON.stringify({ name: "x", description: "d", loaders: "matrix", loaderPack: "calm", motion: "off" }), "user").problems, []);
  const loaders = parseTheme("x", JSON.stringify({ name: "x", description: "d", loaders: "dots", loaderPack: "loud" }), "user").problems;
  assert.ok(loaders.some((problem) => problem.includes('"loaders" must be')));
  assert.ok(loaders.some((problem) => problem.includes('"loaderPack" must be')));
  const bad = parseTheme("x", JSON.stringify({ name: "y", rows: { running: "zoom" }, theme: "quiet" }), "user").problems;
  assert.ok(bad.some((problem) => problem.includes('"name" must be "x"')));
  assert.ok(bad.some((problem) => problem.includes('"description"')));
  assert.ok(bad.some((problem) => problem.includes("another theme")));
  assert.ok(bad.some((problem) => problem.includes('"rows.running" must be')));
});

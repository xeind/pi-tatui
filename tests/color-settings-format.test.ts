import assert from "node:assert/strict";
import { test } from "node:test";
import { parseColorSettings, parseRowSettings, parseScopedColorSettings, withOwnColors } from "../compact-tool-rows/color-settings-format.ts";

test("commands share a row only when the settings ask for it, and a running row sweeps unless told to breathe", () => {
  const quiet = { groupCommands: false, running: "sweep", output: "none", finish: "quiet", tail: false, strip: false, tests: "counts" };
  assert.deepEqual(parseRowSettings("{}"), { rows: quiet, problems: [] });
  assert.deepEqual(parseRowSettings('{"rows": {"groupCommands": true, "running": "breathe", "output": "both", "finish": "full", "tail": true, "strip": true, "tests": "ribbon"}}').rows, {
    tests: "ribbon",
    groupCommands: true,
    running: "breathe",
    output: "both",
    finish: "full",
    tail: true,
    strip: true,
  });
  assert.deepEqual(parseRowSettings('{"rows": {"groupCommands": "yes", "running": "blink", "speed": 2}}'), {
    rows: quiet,
    problems: ['"rows.groupCommands" must be one of true, false', '"rows.running" must be one of "sweep", "breathe"', '"rows.speed" is not a setting'],
  });
});

const TOKENS = ["error", "warning", "accent", "success"];

test("a token is drawn in a hex value or in another token's colour", () => {
  const { colors, problems } = parseColorSettings('{"colors": {"error": "#C34043", "warning": "accent"}}', TOKENS);
  assert.deepEqual(colors, { error: "#C34043", warning: "accent" });
  assert.deepEqual(problems, []);
});

test("a wrong entry is left out and named, and the others still apply", () => {
  const { colors, problems } = parseColorSettings('{"colors": {"error": "red", "failure": "#C34043", "success": "#98BB6C", "warning": 3}}', TOKENS);
  assert.deepEqual(colors, { success: "#98BB6C" });
  assert.deepEqual(problems, ['"error" must be a theme token or "#rrggbb"', '"failure" is not a theme token', '"warning" must be a theme token or "#rrggbb"']);
});

test("a file with no colours, or a broken file, changes nothing", () => {
  assert.deepEqual(parseColorSettings("{}", TOKENS), { colors: {}, problems: [] });
  assert.deepEqual(parseColorSettings("null", TOKENS), { colors: {}, problems: [] });
  assert.deepEqual(parseColorSettings("{", TOKENS), { colors: {}, problems: ["the file is not valid JSON"] });
  assert.deepEqual(parseColorSettings('{"colors": []}', TOKENS), { colors: {}, problems: ['"colors" must be an object'] });
});

test("only colours that change something are kept: a token mapped to itself or to the theme's own value is left out", () => {
  const file = { rows: { tail: true }, colors: { accent: "accent", text: "text", muted: "muted", error: "#C34043", success: "#39ff14", tree: { dim: "dim" }, board: { accent: "#000000" } }, theme: "neon" };
  const neon = { colors: { accent: "#ff2bd6", success: "#39ff14" } };
  assert.deepEqual(withOwnColors(file, neon), { rows: { tail: true }, colors: { error: "#C34043", board: { accent: "#000000" } }, theme: "neon" });
  assert.deepEqual(Object.keys(withOwnColors(file, neon)), ["rows", "colors", "theme"]);
  assert.deepEqual(withOwnColors({ colors: { accent: "accent", tree: { dim: "dim" } }, motion: "off" }, {}), { motion: "off" });
  assert.deepEqual(withOwnColors({ colors: [] }, {}), { colors: [] });
  assert.deepEqual(withOwnColors({ motion: "off" }, neon), { motion: "off" });
});

test("a part's colours apply in that part; the top-level reader leaves them to the scoped one", () => {
  const text = '{"colors": {"error": "#C34043", "tree": {"accent": "#7E9CD8", "success": "warning"}, "waves": {"acent": "#000000", "error": "red"}, "board": 3}}';
  assert.deepEqual(parseColorSettings(text, TOKENS), { colors: { error: "#C34043" }, problems: [] });
  assert.deepEqual(parseScopedColorSettings(text, TOKENS), {
    scopes: { tree: { accent: "#7E9CD8", success: "warning" }, waves: {} },
    problems: ['"waves.acent" is not a theme token', '"waves.error" must be a theme token or "#rrggbb"', '"board" must be an object of theme tokens'],
  });
  assert.deepEqual(parseScopedColorSettings("{", TOKENS), { scopes: {}, problems: [] });
});

test("a setting named like a property every object has is reported, not read", () => {
  assert.deepEqual(parseRowSettings('{"rows":{"toString":1}}').problems, ['"rows.toString" is not a setting']);
});

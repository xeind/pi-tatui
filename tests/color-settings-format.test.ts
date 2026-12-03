import assert from "node:assert/strict";
import { test } from "node:test";
import { parseColorSettings, parseRowSettings } from "../compact-tool-rows/color-settings-format.ts";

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

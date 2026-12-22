import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMotionSettings } from "../compact-tool-rows/motion-format.ts";
import { parseLoaderSettings } from "../compact-tool-rows/matrix-loader-format.ts";
import { parsePhaseSettings } from "../compact-tool-rows/phase-format.ts";
import { parsePlanSettings } from "../compact-tool-rows/plan-format.ts";
import { parseRareSettings } from "../compact-tool-rows/rare-format.ts";
import { parseRowSettings } from "../compact-tool-rows/color-settings-format.ts";
import { parseTimerSettings } from "../compact-tool-rows/time-format.ts";
import { parseTreeSettings } from "../compact-tool-rows/subagent-format.ts";
import { PICKER_SETTINGS, settingName, settingsObject, stepValue, valueOf, withValue } from "../compact-tool-rows/settings-picker-format.ts";

const spec = (name: string) => {
  const found = PICKER_SETTINGS.find((setting) => settingName(setting) === name);
  assert.ok(found, name);
  return found;
};

test("every choice /tatui offers is one the settings readers accept without a problem", () => {
  const parsers: Record<string, (text: string) => { problems: string[] }> = {
    rows: parseRowSettings,
    timer: parseTimerSettings,
    phase: parsePhaseSettings,
    plan: parsePlanSettings,
    tree: parseTreeSettings,
    rare: parseRareSettings,
  };
  for (const setting of PICKER_SETTINGS) {
    if (!setting.section) continue;
    for (const choice of setting.choices) {
      const text = JSON.stringify(withValue({}, setting, choice));
      assert.deepEqual(parsers[setting.section](text).problems, [], `${settingName(setting)} = ${choice}`);
    }
    assert.ok(setting.choices.includes(setting.fallback), `${settingName(setting)}'s default is a choice`);
  }
  for (const choice of spec("motion").choices) assert.deepEqual(parseMotionSettings(JSON.stringify({ motion: choice })), { motion: choice, holdWhenHidden: true, problems: [] });
  assert.deepEqual(parseMotionSettings('{"motion":"slow"}').motion, "full");
  assert.match(parseMotionSettings('{"motion":"slow"}').problems[0], /"motion" must be one of/);
  for (const choice of spec("holdWhenHidden").choices) assert.deepEqual(parseMotionSettings(JSON.stringify({ holdWhenHidden: choice })), { motion: "full", holdWhenHidden: choice, problems: [] });
  assert.deepEqual(parseMotionSettings('{"holdWhenHidden":"no"}').holdWhenHidden, true);
  assert.match(parseMotionSettings('{"holdWhenHidden":"no"}').problems[0], /"holdWhenHidden" must be true or false/);
  for (const choice of spec("loaders").choices) assert.deepEqual(parseLoaderSettings(JSON.stringify({ loaders: choice })), { loaders: choice, pack: "semantic", problems: [] });
  for (const choice of spec("loaderPack").choices) assert.deepEqual(parseLoaderSettings(JSON.stringify({ loaderPack: choice })), { loaders: "matrix", pack: choice, problems: [] });
  assert.equal(PICKER_SETTINGS.length, 27);
});

test("a value shows as written when it is a choice, else as the default", () => {
  assert.equal(valueOf({ rows: { running: "breathe" } }, spec("rows.running")), "breathe");
  assert.equal(valueOf({ rows: { running: "glow" } }, spec("rows.running")), "sweep");
  assert.equal(valueOf({}, spec("patches")), true);
  assert.equal(valueOf({ patches: false }, spec("patches")), false);
});

test("setting one value keeps every other key, known or not", () => {
  const before = { colors: { error: "#C34043" }, rows: { tail: true }, chatAnimations: false };
  const after = withValue(before, spec("rows.running"), "breathe");
  assert.deepEqual(after, { colors: { error: "#C34043" }, rows: { tail: true, running: "breathe" }, chatAnimations: false });
  assert.deepEqual(before.rows, { tail: true });
  assert.deepEqual(withValue({}, spec("patches"), false), { patches: false });
});

test("left and right step through the choices and wrap", () => {
  const running = spec("rows.running");
  assert.equal(stepValue({}, running, 1), "breathe");
  assert.equal(stepValue({}, running, -1), "breathe");
  assert.equal(stepValue({ rows: { running: "breathe" } }, running, 1), "sweep");
});

test("a file that is not a JSON object cannot be edited; no file is an empty object", () => {
  assert.deepEqual(settingsObject(undefined), {});
  assert.equal(settingsObject("{ broken"), undefined);
  assert.equal(settingsObject("[1]"), undefined);
  assert.deepEqual(settingsObject('{"patches":false}'), { patches: false });
});

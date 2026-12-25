// pi-tatui.schema.json, the schema of pi-tatui.json:
//   - the shipped file is the schema the code builds (write_settings_schema.ts writes it);
//   - its theme colour names are pi's theme tokens;
//   - it accepts an empty file, the README's defaults, each preset, and every value /tatui can write;
//   - it rejects a misspelled key, at the top and in a section, and a wrong type or value, and
//     settingsProblems names each in a phrase /tatui-status can show.
// Usage, from this folder: node --import ./register.mjs check_settings_schema.ts
import { readFileSync } from "node:fs";
import { PI_MODULES } from "./pi-release.mjs";
import { SCHEMA_FILE, schemaText } from "./write_settings_schema.ts";
import { THEME_COLOR_NAMES, settingsProblems } from "../../compact-tool-rows/settings-schema.ts";
import { PICKER_SETTINGS, PRESET_NAMES, settingName, withPreset, withValue } from "../../compact-tool-rows/settings-picker-format.ts";

const failures: string[] = [];

// 1. The shipped file.
if (readFileSync(SCHEMA_FILE, "utf8") !== schemaText()) failures.push("pi-tatui.schema.json is stale: run write_settings_schema.ts");

// 2. pi's theme tokens.
const { THEME_TOKENS } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme-tokens.js`);
const piNames = Object.keys(THEME_TOKENS).join(" ");
if (piNames !== THEME_COLOR_NAMES.join(" ")) failures.push(`THEME_COLOR_NAMES differs from pi's THEME_TOKENS: ${piNames}`);

// 3. Accepted.
const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
const defaults = /These are the\s+defaults:\s*```json\n([\s\S]*?)```/.exec(readme)?.[1];
if (!defaults) failures.push("README: no defaults block");
const accepted: [string, unknown][] = [
  ["an empty file", {}],
  ["README defaults", JSON.parse(defaults ?? "{}")],
  ...PRESET_NAMES.map((name): [string, unknown] => [`preset ${name}`, { $schema: "./npm/node_modules/pi-tatui/pi-tatui.schema.json", ...withPreset({}, name) }]),
  ...PICKER_SETTINGS.flatMap((spec) => spec.choices.map((choice): [string, unknown] => [`${settingName(spec)} = ${JSON.stringify(choice)}`, withValue({}, spec, choice)])),
  ["colors", { colors: { error: "#C34043", warning: "accent", accent: "#abcdef" } }],
  ["scoped colors", { colors: { error: "#C34043", waves: { accent: "mdLink" }, tree: { success: "#98BB6C" }, board: {}, finishLine: { error: "warning" }, phase: { warning: "#FFA066" } } }],
  ["reply.bold palette", { reply: { bold: 6 } }],
  ["reply.bold token", { reply: { bold: "mdLink" } }],
  ["another extension's plugin", { plugins: { buildStatus: false } }],
];
for (const [name, value] of accepted) {
  const problems = settingsProblems(JSON.stringify(value));
  if (problems.length) failures.push(`${name} rejected: ${problems.join("; ")}`);
}

// 4. Rejected, each with the phrase that names it.
const rejected: [string, string][] = [
  ['{"motoin":"full"}', 'unknown "motoin"'],
  ['{"rows":{"runing":"sweep"}}', 'unknown "rows.runing"'],
  ['{"rows":{"tail":"yes"}}', '"rows.tail" must be true or false'],
  ['{"patches":0}', '"patches" must be true or false'],
  ['{"chatAnimations":"no"}', '"chatAnimations" must be a boolean'],
  ['{"motion":3}', '"motion" must be one of "full", "reduced", "off"'],
  ['{"timer":"steps"}', '"timer" must be an object'],
  ['{"colors":{"error":"red"}}', '"colors.error" must be a theme token or "#rrggbb"'],
  ['{"colors":{"eror":"#C34043"}}', 'unknown "colors.eror"'],
  ['{"colors":{"tree":{"acent":"#C34043"}}}', 'unknown "colors.tree.acent"'],
  ['{"colors":{"board":3}}', '"colors.board" must be an object of theme tokens'],
  ['{"colors":{"phase":{"warning":"red"}}}', '"colors.phase.warning" must be a theme token or "#rrggbb"'],
  ['{"reply":{"bold":16}}', '"reply.bold" must be a theme token or a palette colour from 0 to 15'],
  ['{"keywords":["a",3]}', '"keywords.1" must be a string'],
  ['{"plugins":{"buildStatus":"no"}}', '"plugins.buildStatus" must be a boolean'],
  ['{"plugins":{"a/b":1}}', '"plugins.a.b" must be a boolean'],
  ["[]", "the file must be a JSON object"],
  ["{", "the file is not valid JSON"],
];
for (const [text, phrase] of rejected) {
  const problems = settingsProblems(text);
  if (problems.length !== 1 || problems[0] !== phrase) failures.push(`${text}: wanted ${JSON.stringify(phrase)}, got ${JSON.stringify(problems)}`);
}
const two = settingsProblems('{"motoin":"full","rows":{"tail":1,"x":2}}');
if (two.length !== 3) failures.push(`three faults gave ${JSON.stringify(two)}`);

if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
console.log(`ok · schema file current; ${accepted.length} settings files accepted (presets, every /tatui value, README defaults); ${rejected.length} faults each named`);

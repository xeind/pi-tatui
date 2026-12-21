// /tatui presets and the terminal lines of /tatui-status, on a fake pi with pi's real theme:
//   - each preset names only real settings and their choices, and the three are told apart;
//   - a preset sets exactly its values: every setting but "patches" to the preset's value, and
//     "patches", unknown keys and other sections kept as they were;
//   - in /tatui, → on the preset line applies a preset at once (motion too); Enter saves exactly its
//     values; a single change after it is kept and the preset line then lights none; Escape gives back
//     the motion in force;
//   - with the cursor on any line, every picker line fits at 8-160 columns;
//   - /tatui-status names the colour depth, TERM, TERM_PROGRAM, braille, motion, preset and the
//     settings file's unknown key, and each
//     of its lines, wrapped as pi wraps a notice, fits at 8-160 columns.
// Usage, from this folder: node --import ./register.mjs check_presets_status.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "presets-status-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.TERM = "xterm-256color";
process.env.TERM_PROGRAM = "ExampleTerminalWithAVeryLongProgramName";
const settingsFile = join(agentDir, "pi-tatui.json");
const start = { patches: false, chatAnimations: false, colors: { error: "#C34043" }, rows: { running: "breathe", unknownKey: 3 }, motion: "off" };
writeFileSync(settingsFile, JSON.stringify(start));

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { default: rows } = await import("../../compact-tool-rows/index.ts");
const { currentMotion } = await import("../../tui-bridge/frame-clock.ts");
const format = await import("../../compact-tool-rows/settings-picker-format.ts");
const { PICKER_SETTINGS, PRESET_CHANGES, PRESET_NAMES, PRESET_SETTINGS, presetOf, presetValue, settingName, valueOf, withPreset } = format;

const failures: string[] = [];
type Spec = (typeof PICKER_SETTINGS)[number];

// 1. Presets name real settings and choices, and no two are the same.
for (const name of PRESET_NAMES) {
  for (const [key, value] of Object.entries(PRESET_CHANGES[name])) {
    const spec = PRESET_SETTINGS.find((s: Spec) => settingName(s) === key);
    if (!spec) failures.push(`${name}: "${key}" is not a setting a preset may set`);
    else if (!spec.choices.includes(value)) failures.push(`${name}: ${key} = ${JSON.stringify(value)} is not one of its choices`);
  }
}
if (PRESET_SETTINGS.some((spec: Spec) => settingName(spec) === "patches")) failures.push("a preset sets patches");
for (const name of PRESET_NAMES) if (presetOf(withPreset({}, name)) !== name) failures.push(`${name} reads back as ${presetOf(withPreset({}, name))}`);

// 2. A preset sets exactly its values.
for (const name of PRESET_NAMES) {
  const next = withPreset(start, name);
  for (const spec of PRESET_SETTINGS) if (valueOf(next, spec) !== presetValue(name, spec)) failures.push(`${name}: ${settingName(spec)} is ${valueOf(next, spec)}, not ${presetValue(name, spec)}`);
  if (next.patches !== false || next.chatAnimations !== false) failures.push(`${name} changed patches or chatAnimations`);
  if (JSON.stringify(next.colors) !== JSON.stringify(start.colors)) failures.push(`${name} changed colors`);
  if ((next.rows as Record<string, unknown>).unknownKey !== 3) failures.push(`${name} dropped an unknown key in rows`);
  const keys = new Set(PRESET_SETTINGS.map((spec: Spec) => spec.section ?? spec.key));
  for (const key of Object.keys(next)) if (!keys.has(key) && !(key in start)) failures.push(`${name} wrote a key it does not own: ${key}`);
}

// 3. Through /tatui.
const KEYS: Record<string, string> = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
const RIGHT = "\x1b[C";
const keybindings = { matches: (data: string, id: string) => KEYS[id] === data };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const handlers = new Map<string, Function[]>();
const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => commands.set(name, command),
  registerTool: () => {},
  registerMessageRenderer: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: () => {},
  appendEntry: () => {},
  getThinkingLevel: () => "medium",
};
const notices: string[] = [];
type Picker = { render(width: number): string[]; handleInput(data: string): void };
let component: Picker | undefined;
// Read through a call: TypeScript keeps `component = undefined` narrowed across the await otherwise.
const openedPicker = (): Picker | undefined => component;
const tui = { requestRender: () => {}, terminal: { rows: 40, columns: 120 } };
const ui = {
  theme,
  setTitle: () => {},
  setWidget: () => {},
  notify: (message: string) => notices.push(message),
  onTerminalInput: () => () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setStatus: () => {},
  custom: (factory: Function) => new Promise((done) => (component = factory(tui, theme, keybindings, done))),
};
const ctx = { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
rows(pi);
for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);
if (currentMotion() !== "off") failures.push(`session start set motion ${currentMotion()}, not the file's off`);

function command(name: string) {
  const found = commands.get(name);
  if (!found) throw new Error(`no /${name} command`);
  return found;
}

/** Open /tatui; `closed` settles when the command ends (wrapped, so awaiting open does not wait for it). */
async function open(): Promise<{ closed: Promise<void>; picker: Picker }> {
  component = undefined;
  const closed = command("tatui").handler("", ctx);
  await sleep(0);
  const picker = openedPicker();
  assert.ok(picker, "/tatui opened nothing");
  return { closed, picker };
}
const read = () => JSON.parse(readFileSync(settingsFile, "utf8"));

// The file matches no preset: → takes Default, → again Quiet, drawn at once.
let { closed, picker } = await open();
picker.handleInput(RIGHT);
picker.handleInput(RIGHT);
if (currentMotion() !== "reduced") failures.push(`Quiet in the picker: motion in force is ${currentMotion()}, not reduced`);
const lines = (width: number) => picker.render(width);
const plainLines = (width: number) => lines(width).map((line) => line.replace(/\x1b\[[0-9;:]*m/g, ""));
if (!plainLines(160).some((line) => /preset\s+Default\s+Quiet\s+Dense/.test(line))) failures.push("/tatui shows no preset line with Default, Quiet and Dense");
// 4. Every line fits, with the cursor on each line.
for (let at = 0; at <= PICKER_SETTINGS.length; at++) {
  for (let width = 8; width <= 160; width++) for (const line of lines(width)) if (visibleWidth(line) > width) failures.push(`cursor on line ${at}, width ${width}: a ${visibleWidth(line)}-column line`);
  picker.handleInput(KEYS["tui.select.down"]);
}
// The cursor went round once, back to the preset line.
picker.handleInput(KEYS["tui.select.cancel"]);
await closed;
if (currentMotion() !== "off") failures.push(`Escape left motion ${currentMotion()}, not the file's off`);
if (JSON.stringify(read()) !== JSON.stringify(start)) failures.push("Escape wrote the settings file");

({ closed, picker } = await open());
picker.handleInput(RIGHT);
picker.handleInput(RIGHT);
picker.handleInput(KEYS["tui.select.confirm"]);
await closed;
const quiet = read();
if (JSON.stringify(quiet) !== JSON.stringify(withPreset(start, "Quiet"))) failures.push(`Enter after Quiet wrote ${JSON.stringify(quiet)}`);
if (presetOf(quiet) !== "Quiet") failures.push("the saved file does not read as Quiet");
if (currentMotion() !== "reduced") failures.push(`after Enter, motion is ${currentMotion()}, not reduced`);

// A single change after the preset is kept; then no preset is lit.
const running = PICKER_SETTINGS.findIndex((spec: Spec) => settingName(spec) === "rows.running");
({ closed, picker } = await open());
for (let i = 0; i < running + 1; i++) picker.handleInput(KEYS["tui.select.down"]);
picker.handleInput(RIGHT);
// The preset line lights no name: none is drawn bold.
const presetLine = lines(160).find((line) => line.includes("preset")) ?? "";
if (presetLine.includes("\x1b[1m")) failures.push("after a single change the preset line still lights a preset");
picker.handleInput(KEYS["tui.select.confirm"]);
await closed;
const changed = read();
const runningSpec = PICKER_SETTINGS[running];
if (valueOf(changed, runningSpec) === valueOf(quiet, runningSpec)) failures.push("a single change after Quiet was not saved");
if (presetOf(changed) !== undefined) failures.push(`after a single change the file reads as ${presetOf(changed)}`);

// 5. /tatui-status.
notices.length = 0;
await command("tatui-status").handler("", ctx);
const status = notices.at(-1) ?? "";
for (const wanted of [/colour depth\s+truecolor/, /TERM\s+xterm-256color/, /TERM_PROGRAM\s+ExampleTerminalWithAVeryLongProgramName/, /braille\s+assumed/, /motion\s+reduced/, /preset\s+none/, /^settings: unknown "rows\.unknownKey"$/m]) {
  if (!wanted.test(status)) failures.push(`/tatui-status lacks ${wanted}`);
}
for (let width = 8; width <= 160; width++) {
  for (const line of new Text(status, 1, 0).render(width)) if (visibleWidth(line) > width) failures.push(`/tatui-status at ${width}: a ${visibleWidth(line)}-column line`);
}

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
rmSync(agentDir, { recursive: true, force: true });
if (failures.length) {
  console.log(failures.slice(0, 20).join("\n"));
  process.exit(1);
}
console.log(`ok · ${PRESET_NAMES.length} presets set exactly their values and keep patches and other keys; /tatui applies, saves and escapes them; picker and /tatui-status lines fit at 8-160`);
process.exit(0);

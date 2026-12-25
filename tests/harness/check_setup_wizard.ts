// /tatui-setup, the setup wizard, on a fake pi with pi's real theme:
//   - at every step (theme, motion, loaders, plugins, save) and every width from 8 to 160, each line leaves
//     the last cell blank for pi's scrollbar, and no style code is cut into visible text;
//   - the sample transcript shows a tool row, a subagent tree with its 2 agents, the board line and
//     a code panel, and a plugin turned off leaves its part out;
//   - moving the cursor over a theme, a motion or a loader style applies it at once, and the
//     sample's working agent row draws differently under matrix and wave (both fit 8-160);
//   - each loader pack applies at once with matrix, and the sample's loaders differ between packs;
//   - Escape writes nothing and gives back the settings in force; Enter on the last step writes
//     exactly the chosen values (with $schema, and every other key kept) and, as the plugins
//     changed, asks pi to reload; of the file's colours only the one that changes something is
//     written, never a token mapped to itself, and the chosen theme's colours apply after it;
//   - saving a file with no colours writes no "colors" key;
//   - after either key the frame clock holds 0 owners.
// Usage, from this folder: node --import ./register.mjs check_setup_wizard.ts
//   With "print" it prints each step at 100 and 44 columns, styles stripped, and checks nothing.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseColor, visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "setup-wizard-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const settingsFile = join(agentDir, "pi-tatui.json");
// Every colour mapped to itself but one, as a real user's file held them.
const start = { rows: { tail: true }, colors: { accent: "accent", text: "text", success: "success", error: "#C34043" } };
const startText = JSON.stringify(start);
writeFileSync(settingsFile, startText);

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { default: rows } = await import("../../compact-tool-rows/index.ts");
const { rowOptions, rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { currentMotion } = await import("../../tui-bridge/frame-clock.ts");
const { listThemes } = await import("../../compact-tool-rows/themes.ts");
const { PLUGINS } = await import("../../compact-tool-rows/plugin-format.ts");
const { loaderPack, loaderStyle } = await import("../../compact-tool-rows/matrix-loaders.ts");

const CLOCK = Symbol.for("pi-animations.frame-clock");
const frameOwners = () => ((globalThis as Record<symbol, { frames: Map<object, unknown> } | undefined>)[CLOCK]?.frames.size ?? 0);
const KEYS: Record<string, string> = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
const keybindings = { matches: (data: string, id: string) => KEYS[id] === data };
const DOWN = KEYS["tui.select.down"];
const ENTER = KEYS["tui.select.confirm"];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");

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
let component: { render(width: number): string[]; handleInput(data: string): void } | undefined;
const tui = { requestRender: () => {}, terminal: { rows: 60, columns: 120 } };
let reloads = 0;
const ui = {
  theme,
  setWidget: () => {},
  notify: (message: string) => notices.push(message),
  onTerminalInput: () => () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setStatus: () => {},
  setTitle: () => {},
  custom: (factory: Function) => new Promise((done) => (component = factory(tui, theme, keybindings, done))),
};
const ctx = { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined }, reload: async () => void reloads++ };
rows(pi);
for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);
const wizard = commands.get("tatui-setup");
if (!wizard) throw new Error("no /tatui-setup command");

const failures: string[] = [];
/** Open /tatui-setup; `closed` settles when the command ends (wrapped, so awaiting open() does not wait for it). */
async function open(): Promise<{ closed: Promise<void> }> {
  component = undefined;
  const closed = wizard!.handler("", ctx);
  await sleep(0);
  if (!component) throw new Error("/tatui-setup opened nothing");
  return { closed };
}
const screen = (width = 120) => component!.render(width).map(plain).join("\n");

/** Move the plugin step's cursor down to `name`. */
function moveToPlugin(name: string): void {
  for (const _plugin of PLUGINS) {
    if (screen().split("\n").some((line) => line.startsWith("›") && line.includes(` ${name} `))) return;
    component!.handleInput(DOWN);
  }
  throw new Error(`/tatui-setup lists no plugin "${name}"`);
}

/** Every line at widths 8-160 leaves the last cell blank and holds no cut style code. */
function checkWidths(step: string): void {
  for (let width = 8; width <= 160; width++) {
    for (const line of component!.render(width)) {
      if (visibleWidth(line) > width - 1) {
        failures.push(`${step}, width ${width}: a ${visibleWidth(line)}-cell line reaches the scrollbar cell: ${plain(line)}`);
        return;
      }
      if (plain(line).includes("\x1b")) {
        failures.push(`${step}, width ${width}: a style code cut into text: ${JSON.stringify(plain(line))}`);
        return;
      }
    }
  }
}

if (process.argv[2] === "print") {
  const { closed } = await open();
  for (const step of ["theme", "motion", "loaders", "plugins", "save"]) {
    for (const width of [100, 44]) console.log(`── ${step} at ${width}\n${screen(width)}`);
    component!.handleInput(step === "plugins" ? ENTER : step === "save" ? KEYS["tui.select.cancel"] : ENTER);
  }
  await closed;
  rmSync(agentDir, { recursive: true });
  process.exit(0);
}

// 1. Escape at the theme step, after the cursor moved: nothing written, the settings in force come back.
let { closed } = await open();
const first = screen();
for (const part of ["pi-tatui setup", "npm test", "subagents run", "review", "tests", "sample", "render(theme)"]) if (!first.includes(part)) failures.push(`the sample does not show "${part}"`);
const themes = listThemes().map((entry: { name: string }) => entry.name);
const quiet = themes.indexOf("quiet");
for (let i = 0; i < quiet; i++) component!.handleInput(DOWN);
if (currentMotion() !== "reduced" || rowOptions().running !== "breathe") failures.push(`moving to quiet did not apply it at once: motion ${currentMotion()}, running ${rowOptions().running}`);
component!.handleInput(KEYS["tui.select.cancel"]);
await closed;
if (readFileSync(settingsFile, "utf8") !== startText) failures.push("Escape changed pi-tatui.json");
if (currentMotion() !== "full" || rowOptions().running !== "sweep") failures.push(`Escape did not give back the settings in force: motion ${currentMotion()}, running ${rowOptions().running}`);
if (frameOwners() !== 0) failures.push(`${frameOwners()} frame owners after Escape`);

// 1b. The loaders step: both styles fit, the working agent's row changes with the style, Escape writes nothing.
({ closed } = await open());
assert.ok(component, "the wizard opened");
const loadersStep = component;
loadersStep.handleInput(ENTER);
loadersStep.handleInput(ENTER);
if (!screen().includes("matrix") || !screen().includes("wave")) failures.push("the loaders step does not list matrix and wave");
/** The sample tree's working agent row (the reviewer), drawn at a fixed clock. */
const fixedNow = Date.now();
const agentRow = (): string | undefined => {
  const now = Date.now;
  Date.now = () => fixedNow;
  try {
    return screen().split("\n").find((line) => line.includes("reviewer"));
  } finally {
    Date.now = now;
  }
};
if (loaderStyle() !== "matrix") failures.push(`the loaders step opened on ${loaderStyle()}, not matrix`);
checkWidths("loaders matrix");
const matrixRow = agentRow();
if (matrixRow === undefined) failures.push("the loaders step's sample shows no working agent row");
if (agentRow() !== matrixRow) failures.push("the agent row is not stable at a fixed clock, so matrix and wave cannot be told apart");
loadersStep.handleInput(DOWN);
if (loaderStyle() !== "wave") failures.push(`moving to wave did not apply it at once: ${loaderStyle()}`);
checkWidths("loaders wave");
const waveRow = agentRow();
if (waveRow === undefined || waveRow === matrixRow) failures.push(`the agent row does not change between matrix and wave: ${JSON.stringify(waveRow)}`);
// 1c. The packs, listed under the styles: each applies at once, with matrix, and the sample's loaders
// (the npm test row, the tree's working agent, the board line) change with it.
const loaderLines = (): string => {
  const now = Date.now;
  Date.now = () => fixedNow;
  try {
    return screen()
      .split("\n")
      .filter((line) => line.includes("npm test") || line.includes("reviewer") || line.includes(" sample "))
      .join("\n");
  } finally {
    Date.now = now;
  }
};
const packLines = new Map<string, string>();
for (const pack of ["semantic", "generative", "calm"]) {
  loadersStep.handleInput(DOWN);
  if (loaderStyle() !== "matrix" || loaderPack() !== pack) failures.push(`moving to the ${pack} pack applied ${loaderStyle()} ${loaderPack()}`);
  checkWidths(`loaders pack ${pack}`);
  const drawn = loaderLines();
  if (drawn.split("\n").length !== 3) failures.push(`the ${pack} sample shows ${drawn.split("\n").length} loader lines, not 3`);
  for (const [other, lines] of packLines) if (lines === drawn) failures.push(`the sample draws the same loaders under ${pack} and ${other}`);
  packLines.set(pack, drawn);
}
loadersStep.handleInput(KEYS["tui.select.cancel"]);
await closed;
if (readFileSync(settingsFile, "utf8") !== startText) failures.push("Escape at the loaders step changed pi-tatui.json");
if (loaderStyle() !== "matrix" || loaderPack() !== "semantic") failures.push(`Escape at the loaders step did not give back matrix and semantic: ${loaderStyle()} ${loaderPack()}`);
if (frameOwners() !== 0) failures.push(`${frameOwners()} frame owners after Escape at the loaders step`);

// 2. Every step fits; choose neon, motion off, wave loaders, confetti and board off; Enter saves exactly that.
({ closed } = await open());
checkWidths("theme");
for (let i = 0; i < themes.indexOf("neon"); i++) component!.handleInput(DOWN);
component!.handleInput(ENTER);
checkWidths("motion");
component!.handleInput(DOWN);
component!.handleInput(DOWN);
if (currentMotion() !== "off") failures.push(`moving to motion off did not apply it at once: ${currentMotion()}`);
component!.handleInput(ENTER);
checkWidths("loaders");
assert.ok(component, "the wizard opened");
const saveRun = component;
saveRun.handleInput(DOWN);
saveRun.handleInput(ENTER);
checkWidths("plugins");
// In a 24-row pane pi keeps its footer under the wizard: seen live, a 23-line wizard lost its hint line.
tui.terminal.rows = 24;
const short = component!.render(80);
if (short.length > 20 || !plain(short[short.length - 1]).includes("esc cancels")) failures.push(`at 24 rows the plugin step draws ${short.length} lines, ending "${plain(short[short.length - 1])}"`);
tui.terminal.rows = 60;
const names = PLUGINS.map((plugin: { name: string }) => plugin.name);
for (const name of ["board", "confetti"]) {
  moveToPlugin(name);
  component!.handleInput(" ");
}
if (screen().includes("sample  ")) failures.push("the board line still shows with the board plugin off");
component!.handleInput(ENTER);
checkWidths("save");
const summary = screen();
if (!summary.includes("neon") || !summary.includes("loaders  wave") || !summary.includes("off: board, confetti")) failures.push(`the summary does not name the choices: ${summary.split("\n").slice(-6).join(" | ")}`);
if (!summary.includes("2 settings of its own")) failures.push("the summary does not say the file's own settings win over the theme");
component!.handleInput(ENTER);
await closed;
const written = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : undefined;
const schema = written?.$schema;
if (typeof schema !== "string" || !existsSync(resolve(agentDir, schema))) failures.push(`$schema ${schema} does not lead to the schema file`);
const wanted = { $schema: schema, theme: "neon", ...start, colors: { error: "#C34043" }, motion: "off", loaders: "wave", plugins: { board: false, confetti: false } };
try {
  assert.deepStrictEqual(written, wanted);
} catch {
  failures.push(`Enter wrote ${JSON.stringify(written)}, not ${JSON.stringify(wanted)}`);
}
if (reloads !== 1) failures.push(`the plugins changed and pi was asked to reload ${reloads} times`);
if (frameOwners() !== 0) failures.push(`${frameOwners()} frame owners after Enter`);
const neonAccent = theme.style("x", { fg: parseColor("#ff2bd6") });
if (rowTheme(theme).fg("accent", "x") !== neonAccent) failures.push(`after the save, accent is not neon's #ff2bd6: ${JSON.stringify(rowTheme(theme).fg("accent", "x"))}`);

// 2b. A plugin turned on and off again is no change: pi is not asked to reload.
reloads = 0;
({ closed } = await open());
for (const _step of ["theme", "motion", "loaders"]) component!.handleInput(ENTER);
moveToPlugin("board");
component!.handleInput(" ");
component!.handleInput(" ");
component!.handleInput(ENTER);
if (screen().includes("pi reloads to apply")) failures.push("a plugin turned on and off again reads as a change");
component!.handleInput(ENTER);
await closed;
if (reloads !== 0) failures.push(`no plugin changed and pi was asked to reload ${reloads} times`);

// 3. A file with no colours: Enter through every step writes no "colors" key.
writeFileSync(settingsFile, JSON.stringify({ rows: { tail: true } }));
({ closed } = await open());
for (const _step of ["theme", "motion", "loaders", "plugins", "save"]) component!.handleInput(ENTER);
await closed;
const plainWrite = JSON.parse(readFileSync(settingsFile, "utf8"));
if ("colors" in plainWrite) failures.push(`saving a file with no colours wrote ${JSON.stringify(plainWrite.colors)}`);
if (names.length < 10) failures.push(`only ${names.length} plugins listed`);

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
rmSync(agentDir, { recursive: true });
if (failures.length) {
  console.log(failures.slice(0, 20).map((failure) => `FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`ok · /tatui-setup: 5 steps fit 8-160 with the scrollbar cell blank and no cut code; the sample shows a row, a 2-agent tree, the board and a code panel; a theme, motion or loader style applies as the cursor moves; the agent row differs between matrix and wave; Escape writes nothing; Enter writes exactly the choices with $schema, only colours that change something, and reloads for plugins; the theme's colours apply after; 0 frame owners after`);
process.exit(0);

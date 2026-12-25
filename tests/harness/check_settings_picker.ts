// /tatui, the settings picker, on a fake pi with pi's real theme:
//   - it lists every setting with its choices, and no line is wider than its width (8-160);
//   - → on a setting draws the new value at once (the row settings in force change);
//   - Escape gives back the session's values and writes nothing;
//   - Enter writes pi-tatui.json with the change and keeps every other key of the file it read,
//     here an older compact-tool-rows.json; of its colours only the one that changes something is
//     written, never a token mapped to itself;
//   - saving a file with no colours writes no "colors" key, and after a save a theme's colours still
//     apply over the identity entries a file held;
//   - a pi-tatui.json that is a link stays one, and the file it points to gets the change;
//   - after either key, the picker's frames stop;
//   - a settings file that is not JSON is never opened for editing.
// Usage, from this folder: node --import ./register.mjs check_settings_picker.ts
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseColor, visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "settings-picker-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
// Every colour mapped to itself but one, as a real user's file held them.
const legacy = { rows: { running: "breathe", tail: true }, colors: { accent: "accent", text: "text", muted: "muted", error: "#C34043" }, chatAnimations: false };
writeFileSync(join(agentDir, "compact-tool-rows.json"), JSON.stringify(legacy));

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
const { default: rows } = await import("../../compact-tool-rows/index.ts");
const { rowOptions, rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { PICKER_SETTINGS, settingName } = await import("../../compact-tool-rows/settings-picker-format.ts");

const KEYS: Record<string, string> = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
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
let renders = 0;
let component: { render(width: number): string[]; handleInput(data: string): void } | undefined;
let customs = 0;
const tui = { requestRender: () => renders++, terminal: { rows: 40, columns: 120 } };
const ui = {
  theme,
  setWidget: () => {},
  notify: (message: string) => notices.push(message),
  onTerminalInput: () => () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setStatus: () => {},
  setTitle: () => {},
  custom: (factory: Function) =>
    new Promise((done) => {
      customs++;
      component = factory(tui, theme, keybindings, done);
    }),
};
const ctx = { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
rows(pi);
for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);

const failures: string[] = [];
const picker = commands.get("tatui");
if (!picker) throw new Error("no /tatui command");
const running = PICKER_SETTINGS.findIndex((spec: { key: string; section?: string }) => settingName(spec) === "rows.running");

/** Open /tatui and move the cursor to rows.running. `closed` settles when the command ends. */
async function open(): Promise<{ closed: Promise<void> }> {
  const closed = picker!.handler("", ctx);
  await sleep(0);
  if (!component) throw new Error("/tatui opened nothing");
  // The preset line comes first, then one line per setting.
  for (let i = 0; i < running + 1; i++) component.handleInput(KEYS["tui.select.down"]);
  return { closed };
}

/** Whether the picker asks for frames after it closed. */
async function framesAfterClose(): Promise<number> {
  const before = renders;
  await sleep(200);
  return renders - before;
}

if (rowOptions().running !== "breathe") failures.push(`the older compact-tool-rows.json was not read: running is ${rowOptions().running}`);

// 1. Every line fits, at every width, and each setting is listed with its choices.
let { closed } = await open();
let widest = 0;
for (let width = 8; width <= 160; width++) {
  const lines = component!.render(width);
  for (const line of lines) if (visibleWidth(line) > width) failures.push(`width ${width}: a ${visibleWidth(line)}-column line`);
  widest = Math.max(widest, lines.length);
}
const text = component!.render(160).join("\n");
for (const name of ["rows.running", "patches", "timer.heat", "phase.style", "rare.retry"]) if (!text.includes(name)) failures.push(`/tatui does not list ${name}`);
if (!/rows\.running\s+.*sweep.*breathe/.test(text.replace(/\x1b\[[0-9;:]*m/g, ""))) failures.push("rows.running does not show its choices");

// 2. → draws at once; Escape gives the old value back and writes nothing.
component!.handleInput("\x1b[C");
if (rowOptions().running !== "sweep") failures.push(`→ did not draw the new value at once: running is ${rowOptions().running}`);
component!.handleInput(KEYS["tui.select.cancel"]);
await closed;
if (rowOptions().running !== "breathe") failures.push(`Escape kept the new value: running is ${rowOptions().running}`);
if (existsSync(join(agentDir, "pi-tatui.json"))) failures.push("Escape wrote pi-tatui.json");
const afterEscape = await framesAfterClose();
if (afterEscape > 0) failures.push(`the picker asked for ${afterEscape} renders after Escape`);

// 3. Enter writes pi-tatui.json with the change and every other key of the file it read.
component = undefined;
({ closed } = await open());
component!.handleInput("\x1b[C");
component!.handleInput(KEYS["tui.select.confirm"]);
await closed;
const written = existsSync(join(agentDir, "pi-tatui.json")) ? JSON.parse(readFileSync(join(agentDir, "pi-tatui.json"), "utf8")) : undefined;
const wanted = { ...legacy, rows: { running: "sweep", tail: true }, colors: { error: "#C34043" } };
if (JSON.stringify(written) !== JSON.stringify(wanted)) failures.push(`Enter wrote ${JSON.stringify(written)}, not ${JSON.stringify(wanted)}`);
if (rowOptions().running !== "sweep") failures.push(`after Enter, running is ${rowOptions().running}`);
if (!notices.some((notice) => notice.includes("saved to"))) failures.push("Enter gave no notice of where it saved");
const afterEnter = await framesAfterClose();
if (afterEnter > 0) failures.push(`the picker asked for ${afterEnter} renders after Enter`);

/** Open /tatui, step rows.running and save; returns the file written. */
async function changeAndSave(): Promise<Record<string, unknown>> {
  component = undefined;
  const { closed } = await open();
  component!.handleInput("\x1b[C");
  component!.handleInput(KEYS["tui.select.confirm"]);
  await closed;
  return JSON.parse(readFileSync(join(agentDir, "pi-tatui.json"), "utf8"));
}

// 3b. A file with no colours: saving writes no "colors" key.
writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ rows: { tail: true } }));
const noColors = await changeAndSave();
if ("colors" in noColors) failures.push(`saving a file with no colours wrote ${JSON.stringify(noColors.colors)}`);

// 3c. A theme's colours still apply after a save over a file that maps its tokens to themselves.
writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ theme: "neon", colors: { accent: "accent", success: "success", text: "text" } }));
const themed = await changeAndSave();
if ("colors" in themed) failures.push(`saving over theme neon wrote ${JSON.stringify(themed.colors)}`);
const neonAccent = theme.style("x", { fg: parseColor("#ff2bd6") });
if (rowTheme(theme).fg("accent", "x") !== neonAccent) failures.push(`after a save, accent is not neon's #ff2bd6: ${JSON.stringify(rowTheme(theme).fg("accent", "x"))}`);

// 3d. A settings file kept elsewhere behind a link: the save goes into that file and the link stays.
const settingsLink = join(agentDir, "pi-tatui.json");
const linkedFile = join(agentDir, "dotfiles-pi-tatui.json");
writeFileSync(linkedFile, JSON.stringify({ rows: { running: "breathe" } }));
rmSync(settingsLink);
symlinkSync(linkedFile, settingsLink);
await changeAndSave();
if (!lstatSync(settingsLink).isSymbolicLink()) failures.push("saving replaced the link pi-tatui.json with a plain file");
if (JSON.parse(readFileSync(linkedFile, "utf8")).rows.running !== "sweep") failures.push("saving through a link did not reach the linked file");

// 4. A file that is not JSON is never opened.
writeFileSync(join(agentDir, "pi-tatui.json"), "{ broken");
const before = customs;
await picker.handler("", ctx);
if (customs !== before) failures.push("/tatui opened a settings file that is not JSON");
if (!notices.some((notice) => notice.includes("is not a JSON object"))) failures.push("no notice for a settings file that is not JSON");

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
rmSync(agentDir, { recursive: true });
if (failures.length) {
  console.log(failures.slice(0, 20).join("\n"));
  process.exit(1);
}
console.log(`ok · /tatui lists ${PICKER_SETTINGS.length} settings in ${widest} lines or fewer, none too wide at 8-160; → draws at once; Escape keeps and writes nothing; Enter saves to pi-tatui.json keeping the older file's other keys and only colours that change something; a theme's colours apply after a save; no frames after either`);
process.exit(0);

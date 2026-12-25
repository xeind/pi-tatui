// Themes, on a fake pi with pi's real theme:
//   - each built-in theme in themes/ passes the settings schema, and a session that names it draws
//     with its values: the settings text every reader reads, the row settings, motion and colours;
//   - a setting written in pi-tatui.json wins over the theme's;
//   - an unknown theme is named in /tatui-status and ignored: the file's own settings still apply;
//   - a user theme in <agent dir>/tatui/themes replaces the built-in of its name, adds its own, and a
//     faulty one is named in /tatui-status;
//   - /tatui theme lists every theme; /tatui theme <name> applies it at once and saves it, keeping
//     every other key; an unknown name writes nothing.
// Usage, from this folder: node --import ./register.mjs check_themes.ts
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "themes-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const settingsFile = join(agentDir, "pi-tatui.json");

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { default: rows } = await import("../../compact-tool-rows/index.ts");
const { rowOptions, rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { currentMotion } = await import("../../tui-bridge/frame-clock.ts");
const { loaderPack, loaderStyle } = await import("../../compact-tool-rows/matrix-loaders.ts");
const { PICKER_SETTINGS, settingName, settingsObject, valueOf } = await import("../../compact-tool-rows/settings-picker-format.ts");
const { listThemes, settingsText } = await import("../../compact-tool-rows/themes.ts");
const { parseTheme } = await import("../../compact-tool-rows/theme-format.ts");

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
const ui = {
  theme,
  setWidget: () => {},
  notify: (message: string) => notices.push(message),
  onTerminalInput: () => () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setStatus: () => {},
  setTitle: () => {},
  custom: () => Promise.resolve(false),
};
const ctx = { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
rows(pi);

const failures: string[] = [];
const start = (settings: object) => {
  writeFileSync(settingsFile, JSON.stringify(settings));
  for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);
};
const inForce = () => settingsObject(settingsText()) ?? {};
const status = async () => {
  notices.length = 0;
  await commands.get("tatui-status")!.handler("", ctx);
  return notices.join("\n");
};
const ink = (token: string) => rowTheme(theme).fg(token as never, "x");

// 1. Each built-in theme passes the schema and applies.
const builtIn = readdirSync(new URL("../../themes/", import.meta.url)).filter((file) => file.endsWith(".json"));
if (builtIn.length < 5) failures.push(`only ${builtIn.length} built-in themes`);
for (const file of builtIn) {
  const name = file.slice(0, -".json".length);
  const entry = parseTheme(name, readFileSync(new URL(`../../themes/${file}`, import.meta.url), "utf8"), "built-in");
  if (entry.problems.length) failures.push(`${name}: ${entry.problems.join("; ")}`);
  if (!entry.description) failures.push(`${name} has no description`);
  start({ theme: name });
  const settings = inForce();
  for (const spec of PICKER_SETTINGS) {
    if (valueOf(settings, spec) !== valueOf(entry.settings, spec)) failures.push(`${name}: ${settingName(spec)} reads ${valueOf(settings, spec)}, the theme sets ${valueOf(entry.settings, spec)}`);
  }
  for (const spec of PICKER_SETTINGS.filter((s: { section?: string }) => s.section === "rows")) {
    const live = (rowOptions() as Record<string, unknown>)[spec.key];
    if (live !== valueOf(entry.settings, spec)) failures.push(`${name}: the rows draw ${settingName(spec)} ${live}, the theme sets ${valueOf(entry.settings, spec)}`);
  }
  if (currentMotion() !== valueOf(entry.settings, { key: "motion", choices: ["full", "reduced", "off"], fallback: "full" })) failures.push(`${name}: motion is ${currentMotion()}`);
  // The tree and the running rows draw a loader by loaderStyle(): the theme must set it, not leave it to the default.
  if (!("loaders" in entry.settings)) failures.push(`${name} does not pick its loaders`);
  if (loaderStyle() !== entry.settings.loaders) failures.push(`${name}: the tree draws ${loaderStyle()} loaders, the theme sets ${entry.settings.loaders}`);
  if (loaderPack() !== (entry.settings.loaderPack ?? "semantic")) failures.push(`${name}: the tree draws the ${loaderPack()} pack, the theme sets ${entry.settings.loaderPack}`);
  const colors = (entry.settings.colors ?? {}) as Record<string, string>;
  for (const [token, value] of Object.entries(colors)) {
    if (ink(token) === theme.fg(token as never, "x")) failures.push(`${name}: ${token} draws as the theme's own, not ${value}`);
  }
  if (!(await status()).includes(`theme: ${name}`)) failures.push(`${name}: /tatui-status does not name it`);
}
const names = new Set(builtIn.map((file) => file.slice(0, -".json".length)));
const sets = new Set(builtIn.map((file) => JSON.stringify(parseTheme("x", readFileSync(new URL(`../../themes/${file}`, import.meta.url), "utf8"), "built-in").settings)));
if (sets.size !== names.size) failures.push("two built-in themes set the same values");

// 2. pi-tatui.json wins over the theme.
start({ theme: "quiet", motion: "full", rows: { running: "sweep" } });
if (currentMotion() !== "full") failures.push(`pi-tatui.json's motion lost to the theme: ${currentMotion()}`);
if (rowOptions().running !== "sweep") failures.push(`pi-tatui.json's rows.running lost to the theme: ${rowOptions().running}`);
if ((inForce().tree as Record<string, unknown> | undefined)?.glyph !== "spinner") failures.push("the theme's own tree.glyph was lost under pi-tatui.json's rows");

// 3. An unknown theme is reported and ignored.
start({ theme: "nope", rows: { running: "breathe" } });
if (rowOptions().running !== "breathe") failures.push(`with an unknown theme, the file's own settings were lost: ${rowOptions().running}`);
if (currentMotion() !== "full") failures.push(`with an unknown theme, motion is ${currentMotion()}`);
if (!(await status()).includes('unknown theme "nope", ignored')) failures.push("/tatui-status does not report the unknown theme");

// 4. User themes.
const userDir = join(agentDir, "tatui", "themes");
mkdirSync(userDir, { recursive: true });
writeFileSync(join(userDir, "neon.json"), JSON.stringify({ name: "neon", description: "mine", motion: "off" }));
writeFileSync(join(userDir, "mine.json"), JSON.stringify({ name: "mine", description: "mine too", rows: { output: "spark" }, loaders: "matrix" }));
writeFileSync(join(userDir, "broken.json"), JSON.stringify({ name: "other", description: "bad", rows: { running: "zoom" }, loaders: "zoom" }));
const listed = listThemes();
if (listed.filter((entry: { name: string }) => entry.name === "neon").length !== 1 || listed.find((entry: { name: string }) => entry.name === "neon")?.source !== "user") failures.push("the user's neon did not replace the built-in");
start({ theme: "neon" });
if (currentMotion() !== "off") failures.push(`the user's neon was not applied: motion ${currentMotion()}`);
start({ theme: "mine" });
if (rowOptions().output !== "spark") failures.push(`the user's own theme was not applied: output ${rowOptions().output}`);
if (inForce().loaders !== "matrix") failures.push("a theme's loaders key did not pass through");
start({ theme: "broken" });
const brokenStatus = await status();
if (!brokenStatus.includes('"name" must be "broken"') || !brokenStatus.includes('"rows.running" must be') || !brokenStatus.includes('"loaders" must be')) failures.push(`/tatui-status does not name the broken theme's faults: ${brokenStatus.split("\n").pop()}`);
writeFileSync(join(userDir, "listed.json"), JSON.stringify({ name: "listed", description: "bad", keywords: [3] }));
start({ theme: "listed" });
const listedStatus = await status();
if (!listedStatus.includes('theme "listed": "keywords.0" must be a string')) failures.push(`/tatui-status does not name the fault in the theme's list: ${listedStatus}`);
mkdirSync(join(userDir, "unreadable.json"));
start({ theme: "unreadable" });
const unreadableStatus = await status();
if (!unreadableStatus.includes('theme "unreadable": the file cannot be read')) failures.push(`/tatui-status does not say the theme file cannot be read: ${unreadableStatus}`);
rmSync(userDir, { recursive: true });

// 5. /tatui theme.
start({ rows: { tail: true }, colors: { error: "#C34043" } });
notices.length = 0;
await commands.get("tatui")!.handler("theme", ctx);
for (const name of names) if (!notices.join("\n").includes(name)) failures.push(`/tatui theme does not list ${name}`);
await commands.get("tatui")!.handler("theme quiet", ctx);
const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
if (JSON.stringify(saved) !== JSON.stringify({ rows: { tail: true }, colors: { error: "#C34043" }, theme: "quiet" })) failures.push(`/tatui theme quiet wrote ${JSON.stringify(saved)}`);
if (currentMotion() !== "reduced" || rowOptions().running !== "breathe") failures.push(`/tatui theme quiet did not apply at once: motion ${currentMotion()}, running ${rowOptions().running}`);
const before = readFileSync(settingsFile, "utf8");
await commands.get("tatui")!.handler("theme bogus", ctx);
if (readFileSync(settingsFile, "utf8") !== before) failures.push("/tatui theme bogus changed the file");

for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
rmSync(agentDir, { recursive: true });
if (failures.length) {
  console.log(failures.slice(0, 20).map((failure) => `FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`ok · ${names.size} built-in themes pass the schema and apply; pi-tatui.json wins; an unknown theme is reported and ignored; user themes replace, add and report faults; /tatui theme lists, switches at once and saves`);
process.exit(0);

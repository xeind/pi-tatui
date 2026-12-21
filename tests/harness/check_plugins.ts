// Plugins, on a fake pi with pi's real theme. With every plugin on, each part is in place; with
// `"plugins": { "<name>": false }` in pi-tatui.json, or in the theme it names, that part is gone
// once pi-tatui loads:
//   - compactRows and subagentTree: pi's own renderer draws bash and subagents calls;
//   - planSteps, chatAnimations: no plan or show_animation tool; sessionDashboard, confetti: no
//     /tatui-session or /confetti; overlays: no screen fx patch (confetti keeps it); phaseLine: no phase line widget when pi waits on a prompt;
//     titleState: no ! in the terminal title then;
//   - a plugin that patches pi: each of its patches is off, named as "plugins.<name>": false;
//   - /tatui-status lists the plugins that are off;
//   - an extension's registerPlugin entry is listed, and its switch reads off when set false.
// board and finishLine are checked by check_subagent_board.ts and check_finish_lines.ts with
// "plugin-off", which drive a live workflow.
// Usage, from this folder: node --import ./register.mjs check_plugins.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "plugins-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const settingsFile = join(agentDir, "pi-tatui.json");

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { default: rows } = await import("../../compact-tool-rows/index.ts");
const { default: userMessageBar } = await import("../../user-message-bar.ts");
const { default: rareStates } = await import("../../rare-states.ts");
const { patchStates } = await import("../../compact-tool-rows/pi-patches.ts");
const { PLUGINS } = await import("../../compact-tool-rows/plugin-format.ts");
const { pluginEnabled, registerPlugin } = await import("../../draw.ts");
const { listPlugins } = await import("../../compact-tool-rows/plugins.ts");

type Loaded = { tools: Set<string>; commands: Set<string>; drawsOwn: (tool: string) => boolean; widgets: Set<string>; titles: string[]; status: () => Promise<string>; shutdown: () => void };

/** Load pi-tatui's extensions on a fake pi, start a session and an agent turn, and say what they registered. */
function load(): Loaded {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const tools = new Set<string>();
  const renderers: Function[] = [];
  const widgets = new Set<string>();
  const titles: string[] = [];
  const notices: string[] = [];
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => commands.set(name, command),
    registerTool: (tool: { name: string }) => tools.add(tool.name),
    registerMessageRenderer: () => {},
    registerEntryRenderer: () => {},
    registerToolRenderer: (fn: Function) => renderers.push(fn),
    appendEntry: () => {},
    getThinkingLevel: () => "medium",
  };
  const ui = {
    theme,
    setWidget: (key: string, content: unknown) => content && widgets.add(key),
    notify: (message: string) => notices.push(message),
    onTerminalInput: () => () => {},
    setWorkingMessage: () => {},
    setWorkingIndicator: () => {},
    setStatus: () => {},
    setTitle: (title: string) => titles.push(title),
  };
  const ctx = { hasUI: true, ui, cwd: agentDir, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
  rows(pi);
  userMessageBar(pi);
  rareStates(pi);
  const fire = (name: string, event: object = {}) => {
    for (const fn of handlers.get(name) ?? []) fn(event, ctx);
  };
  fire("session_start");
  fire("agent_start");
  fire("ui_prompt_start", { title: "Allow?" });
  const INNER = { renderCall: () => ({ render: () => [], invalidate() {} }) };
  return {
    tools,
    commands: new Set(commands.keys()),
    widgets,
    titles,
    drawsOwn: (tool) => renderers.some((fn) => fn(tool, () => INNER) !== INNER),
    status: async () => {
      notices.length = 0;
      await commands.get("tatui-status")!.handler("", ctx);
      return notices.join("\n");
    },
    shutdown: () => fire("session_shutdown"),
  };
}

/** What each plugin's part looks like when it is in place. */
const PRESENT: Record<string, (loaded: Loaded) => boolean> = {
  compactRows: (loaded) => loaded.drawsOwn("bash"),
  subagentTree: (loaded) => loaded.drawsOwn("subagents"),
  planSteps: (loaded) => loaded.tools.has("update_plan"),
  phaseLine: (loaded) => loaded.widgets.has("phase-line"),
  // The turn waits on a prompt, so the last title has the ! mark.
  titleState: (loaded) => / ! /.test(loaded.titles.at(-1) ?? ""),
  chatAnimations: (loaded) => loaded.tools.has("show_animation"),
  // overlays owns the screen layer; confetti is only /confetti, which falls back to a chat entry without it.
  overlays: () => patchStates().get("screen fx")?.state === "held",
  confetti: (loaded) => loaded.commands.has("confetti"),
  sessionDashboard: (loaded) => loaded.commands.has("tatui-session"),
};
const patched = (name: string) => PLUGINS.find((plugin: { name: string }) => plugin.name === name)?.patches ?? [];
const failures: string[] = [];

// 1. All on: every part is in place.
let loaded = load();
for (const plugin of PLUGINS) {
  if (PRESENT[plugin.name] && !PRESENT[plugin.name](loaded)) failures.push(`all on: ${plugin.name} is not in place`);
  for (const feature of patched(plugin.name)) if (patchStates().get(feature)?.state !== "held") failures.push(`all on: the ${feature} patch is ${patchStates().get(feature)?.state}`);
}
if (!(await loaded.status()).includes("plugins: all on")) failures.push("/tatui-status does not say all plugins are on");
loaded.shutdown();

// 2. Each plugin off, alone: its part is gone and every other part stays.
let checked = 0;
for (const plugin of PLUGINS) {
  if (plugin.name === "board" || plugin.name === "finishLine") continue;
  writeFileSync(settingsFile, JSON.stringify({ plugins: { [plugin.name]: false } }));
  loaded = load();
  if (PRESENT[plugin.name]?.(loaded)) failures.push(`${plugin.name} off: its part is still in place`);
  for (const feature of patched(plugin.name)) {
    const state = patchStates().get(feature);
    if (state?.state !== "off" || state.reason !== `"plugins.${plugin.name}": false`) failures.push(`${plugin.name} off: the ${feature} patch is ${state?.state} (${state?.reason})`);
  }
  for (const [other, present] of Object.entries(PRESENT)) if (other !== plugin.name && !present(loaded)) failures.push(`${plugin.name} off: ${other} went too`);
  if (!(await loaded.status()).includes(`plugins: off: ${plugin.name}`)) failures.push(`${plugin.name} off: /tatui-status does not list it`);
  loaded.shutdown();
  checked++;
}

// 3. A theme may turn a plugin off.
mkdirSync(join(agentDir, "tatui", "themes"), { recursive: true });
writeFileSync(join(agentDir, "tatui", "themes", "calm.json"), JSON.stringify({ name: "calm", description: "no dashboard", plugins: { sessionDashboard: false } }));
writeFileSync(settingsFile, JSON.stringify({ theme: "calm" }));
loaded = load();
if (PRESENT.sessionDashboard(loaded)) failures.push("a theme's plugins block did not turn sessionDashboard off");
loaded.shutdown();

// 4. An extension's own plugin.
registerPlugin({ name: "buildStatus", description: "The build status row" });
if (!listPlugins().some((plugin: { name: string }) => plugin.name === "buildStatus")) failures.push("registerPlugin's entry is not listed");
writeFileSync(settingsFile, JSON.stringify({ plugins: { buildStatus: false } }));
if (pluginEnabled("buildStatus")) failures.push("an extension's plugin set false reads as on");

rmSync(agentDir, { recursive: true });
if (failures.length) {
  console.log(failures.slice(0, 20).map((failure) => `FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`ok · ${PLUGINS.length} plugins: each in place when on; ${checked} turned off one at a time remove only their own part (patches named off); a theme can turn one off; /tatui-status lists them; an extension's plugin is listed and read`);
process.exit(0);

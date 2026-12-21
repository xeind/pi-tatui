// The patch layer: pi-tatui's patches of pi's private internals (pi-patches.ts), apart from its core.
//   - PI_TATUI_SAFE=1, or "patches": false in pi-tatui.json, turns the whole layer off:
//     loading pi-tatui and starting a session leaves every patched prototype as pi made it, while the
//     core (tool rows, widgets, commands) still registers;
//   - with the layer on, every patch is in place, and a session shutdown gives pi its methods back
//     (all but the fullscreen input hook, which stays installed and idle by design);
//   - a patch whose pi method throws in our wrapper (as after a pi update: a field renamed, a member
//     gone) returns pi's own result, turns itself off with one notice, and stays off; its wrapper
//     stays on the prototype, so a wrapper another extension put on top keeps working ("throws");
//   - a patch whose target lacks a member it needs is not installed, with one notice ("needs").
// Usage, from this folder: node --import ./register.mjs check_patch_guards.ts
//   With "status" it only loads pi-tatui on the pi the harness runs and prints /tatui-status
//   (check_pi_update.sh reads it).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssistantMessageComponent, BashExecutionComponent, CompactionSummaryMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { Markdown, ProcessTerminal, TruncatedText, TuiAltScreen } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import rows from "../../compact-tool-rows/index.ts";
import userMessageBar from "../../user-message-bar.ts";
import rareStates from "../../rare-states.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
const MODE = process.argv[2];
if (MODE === "throws" || MODE === "needs") {
  process.exit(await (MODE === "throws" ? checkThrows() : checkNeeds()));
}


type Slot = { name: string; proto: Record<string, unknown>; method: string; restored: boolean };
const slot = (name: string, proto: object, method: string, restored = true): Slot => ({ name, proto: proto as Record<string, unknown>, method, restored });
const SLOTS: Slot[] = [
  slot("prompt bar", UserMessageComponent.prototype, "render"),
  slot("queued messages", TruncatedText.prototype, "render"),
  slot("thinking line", AssistantMessageComponent.prototype, "render"),
  slot("code panel", Markdown.prototype, "renderToken"),
  slot("code copy", TuiAltScreen.prototype, "getActiveSelectionText"),
  slot("fullscreen hover", TuiAltScreen.prototype, "handleTerminalInput", false),
  slot("compaction line", CompactionSummaryMessageComponent.prototype, "render"),
  slot("compaction click", CompactionSummaryMessageComponent.prototype, "handleMouse"),
  slot("user bash rows", BashExecutionComponent.prototype, "render"),
  slot("screen fx", Object.getPrototypeOf(TuiAltScreen.prototype), "applyLineResets"),
  slot("screen fx", TuiAltScreen.prototype, "handleViewportInput"),
  slot("screen fx", TuiAltScreen.prototype, "hasActiveSelection"),
  slot("screen fx", TuiAltScreen.prototype, "copyActiveSelectionToClipboard"),
  slot("terminal title", ProcessTerminal.prototype, "setTitle"),
];
const pristine = new Map(SLOTS.map((s) => [s, s.proto[s.method]]));
if (MODE === "status") {
  console.log((await run().status()) ?? "no /tatui-status command");
  process.exit(0);
}

/** Load both extensions on a fake pi, start a session, and report what they patched and registered. */
function run(): { patched: string[]; renderers: number; status: () => Promise<string | undefined>; shutdown: () => string[] } {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  let renderers = 0;
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => commands.set(name, command),
    registerTool: () => {},
    registerMessageRenderer: () => {},
    registerEntryRenderer: () => {},
    registerToolRenderer: () => renderers++,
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
  };
  const ctx = { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
  rows(pi);
  userMessageBar(pi);
  rareStates(pi);
  for (const fn of handlers.get("session_start") ?? []) fn({}, ctx);
  const changed = () => SLOTS.filter((s) => s.proto[s.method] !== pristine.get(s)).map((s) => s.name);
  return {
    patched: changed(),
    renderers,
    /** What /tatui-status says, or undefined when there is no such command. */
    status: async () => {
      const command = commands.get("tatui-status");
      if (!command) return undefined;
      notices.length = 0;
      await command.handler("", ctx);
      return notices.join("\n");
    },
    shutdown: () => {
      for (const fn of handlers.get("session_shutdown") ?? []) fn({}, ctx);
      return SLOTS.filter((s) => s.restored && s.proto[s.method] !== pristine.get(s)).map((s) => s.name);
    },
  };
}

const failures: string[] = [];
const report: string[] = [];

// Off first, on pristine prototypes: the fullscreen hook stays installed once on.
process.env.PI_TATUI_SAFE = "1";
let result = run();
if (result.patched.length) failures.push(`PI_TATUI_SAFE=1 still patched: ${result.patched.join(", ")}`);
if (result.renderers === 0) failures.push("PI_TATUI_SAFE=1 also turned the core off: no tool renderer");
// /tatui-status names every patch and why it is off.
const safeStatus = await result.status();
if (!safeStatus) failures.push("no /tatui-status command");
else if ((safeStatus.match(/off \(PI_TATUI_SAFE=1\)/g) ?? []).length < 8) failures.push(`/tatui-status in safe mode: ${JSON.stringify(safeStatus)}`);
result.shutdown();
report.push(`PI_TATUI_SAFE=1: ${result.patched.length} patched, ${result.renderers} tool renderers`);
delete process.env.PI_TATUI_SAFE;

// "patches": false in pi-tatui.json, and in compact-tool-rows.json, the older name, read only
// while pi-tatui.json is absent.
const home = process.env.PI_CODING_AGENT_DIR;
const SETTINGS_CASES: { files: Record<string, object>; off: boolean }[] = [
  { files: { "pi-tatui.json": { patches: false } }, off: true },
  { files: { "compact-tool-rows.json": { patches: false } }, off: true },
  { files: { "pi-tatui.json": {}, "compact-tool-rows.json": { patches: false } }, off: false },
];
for (const { files, off } of SETTINGS_CASES) {
  const agentDir = mkdtempSync(join(tmpdir(), "patch-guards-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(agentDir, name), JSON.stringify(content));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const label = Object.keys(files).join(" + ");
  result = run();
  if (off && result.patched.length) failures.push(`"patches": false in ${label} still patched: ${result.patched.join(", ")}`);
  if (!off && result.patched.length === 0) failures.push(`${label}: pi-tatui.json did not take precedence over compact-tool-rows.json`);
  if (result.renderers === 0) failures.push(`${label}: the core is off too`);
  result.shutdown();
  report.push(`${label}: ${result.patched.length} patched, ${result.renderers} tool renderers`);
  rmSync(agentDir, { recursive: true });
}
if (home === undefined) delete process.env.PI_CODING_AGENT_DIR;
else process.env.PI_CODING_AGENT_DIR = home;

result = run();
const status = await result.status();
const FEATURES = ["prompt bar", "queued messages", "user bash rows", "compaction line", "thinking line", "fullscreen hover", "code panel", "code copy", "screen fx", "terminal title"];
for (const feature of FEATURES) if (!status?.includes(feature)) failures.push(`/tatui-status does not name the ${feature}`);
if ((status?.match(/ held$/gm) ?? []).length !== FEATURES.length) failures.push(`/tatui-status with the layer on: ${JSON.stringify(status)}`);
if (!/^tui 0\.2\.0: loaded$/m.test(status ?? "")) failures.push(`/tatui-status does not say tui loaded: ${JSON.stringify(status)}`);
if (status) report.push(`/tatui-status lists ${FEATURES.length} patches and tui`);
const missing = SLOTS.map((s) => s.name).filter((name) => !result.patched.includes(name));
if (missing.length) failures.push(`with the layer on, not patched: ${missing.join(", ")}`);
const left = result.shutdown();
if (left.length) failures.push(`after shutdown, still patched: ${left.join(", ")}`);
report.push(`on: ${result.patched.length} of ${SLOTS.length} patched, ${left.length} left after shutdown`);

// The guards, each in a fresh process: the prototypes above can no longer be pristine.
for (const mode of ["throws", "needs"]) {
  const child = spawnSync(process.execPath, ["--import", "./register.mjs", "check_patch_guards.ts", mode], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" });
  const lines = `${child.stdout}${child.stderr}`.trim().split("\n");
  if (child.status !== 0) failures.push(`${mode}: ${lines.slice(-6).join(" | ")}`);
  else report.push(lines.at(-1) ?? mode);
}

for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${report.join("; ")}`);
process.exit(failures.length ? 1 : 0);

/** A ui whose theme can be made to throw, as when a wrapper meets something a pi update changed. */
function breakableUi() {
  const state = { broken: false, notices: [] as string[] };
  const ui = {
    get theme() {
      if (state.broken) throw new Error("theme changed");
      return theme;
    },
    setWidget: () => {},
    notify: (message: string) => state.notices.push(message),
    onTerminalInput: () => () => {},
    setWorkingMessage: () => {},
    setWorkingIndicator: () => {},
    setStatus: () => {},
    setTitle: () => {},
  };
  return { state, ui };
}

function loadOn(ui: object, getSessionName: () => string | undefined = () => undefined) {
  const handlers = new Map<string, Function[]>();
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {}, emit: () => {} },
    registerCommand: () => {},
    registerTool: () => {},
    registerMessageRenderer: () => {},
    registerEntryRenderer: () => {},
    registerToolRenderer: () => {},
    appendEntry: () => {},
    getThinkingLevel: () => "medium",
  };
  rows(pi);
  userMessageBar(pi);
  rareStates(pi);
  for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName } });
}

/** A prototype as a plain record: the check reads and writes its methods by name. */
function slots(proto: object): Record<string, unknown> {
  return proto as Record<string, unknown>;
}

/** A method of `proto`, to call with a `this` of the check's choosing. */
function method(proto: Record<string, unknown>, name: string): (this: unknown, ...args: unknown[]) => unknown {
  return proto[name] as (this: unknown, ...args: unknown[]) => unknown;
}

/** Let queued notices go out. */
function tick(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/** Each patch, made to throw where a pi update would make it throw, falls back to pi's own method. */
async function checkThrows(): Promise<number> {
  // pi's methods, stubbed so each one's own result is known; the wrappers capture these at install.
  const pi = {
    prompt: ["pi prompt"],
    queued: ["pi queued"],
    reply: ["pi reply"],
    compaction: ["pi compaction"],
    bash: ["pi bash"],
    code: ["pi code"],
    copy: "pi copy",
    input: "pi input",
    /** The titles pi's own setTitle wrote. */
    titles: [] as string[],
  };
  const protos = {
    prompt: slots(UserMessageComponent.prototype),
    queued: slots(TruncatedText.prototype),
    reply: slots(AssistantMessageComponent.prototype),
    compaction: slots(CompactionSummaryMessageComponent.prototype),
    bash: slots(BashExecutionComponent.prototype),
    code: slots(Markdown.prototype),
    screen: slots(TuiAltScreen.prototype),
    terminal: slots(ProcessTerminal.prototype),
  };
  protos.prompt.render = () => pi.prompt;
  protos.queued.render = () => pi.queued;
  protos.reply.render = () => pi.reply;
  protos.compaction.render = () => pi.compaction;
  protos.bash.render = () => pi.bash;
  protos.code.renderToken = () => pi.code;
  protos.screen.getActiveSelectionText = () => pi.copy;
  protos.screen.handleTerminalInput = () => pi.input;
  protos.terminal.setTitle = (title: string) => pi.titles.push(title);
  const { state, ui } = breakableUi();
  // The title's patch reads the session's name for pi's own title: a session manager that throws stands for a break there.
  let namesBroken = false;
  loadOn(ui, () => {
    if (namesBroken) throw new Error("session manager changed");
    return undefined;
  });
  const wrapped = {
    prompt: method(protos.prompt, "render"),
    queued: method(protos.queued, "render"),
    reply: method(protos.reply, "render"),
    compaction: method(protos.compaction, "render"),
    bash: method(protos.bash, "render"),
    code: method(protos.code, "renderToken"),
    copy: method(protos.screen, "getActiveSelectionText"),
    input: method(protos.screen, "handleTerminalInput"),
    title: method(protos.terminal, "setTitle"),
  };
  const failed: string[] = [];
  const expect = (name: string, got: unknown, want: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) failed.push(`${name}: got ${JSON.stringify(got)}, want pi's ${JSON.stringify(want)}`);
  };
  // The render wrappers read pi-tatui's theme first: a theme that throws stands for any break in them.
  state.broken = true;
  expect("prompt bar", wrapped.prompt.call({ outputPad: 1 }, 80), pi.prompt);
  expect("queued messages", wrapped.queued.call({ text: "Steering: fix it", paddingX: 0 }, 80), pi.queued);
  expect("thinking line", wrapped.reply.call({ hiddenThinkingLabel: "Thinking..." }, 80), pi.reply);
  state.broken = false;
  // A compaction view whose expanded field pi renamed: the one line must not hide an open summary.
  expect("compaction line", wrapped.compaction.call({ isExpanded: true, message: { tokensBefore: 42_000 } }, 80), pi.compaction);
  state.broken = true;
  state.broken = false;
  // Markdown without its private theme field, as if pi renamed it; a non-shell block reads it to highlight.
  expect("code panel", wrapped.code.call({}, { type: "code", text: "let a = 1", lang: "ts" }, 80, undefined), pi.code);
  // A selection screen without the two members the copy filter reads.
  expect("code copy", wrapped.copy.call({}), pi.copy);
  // A fullscreen hook that throws.
  Reflect.set(protos.screen, Symbol.for("pi-display.fullscreen-input-hook"), () => {
    throw new Error("hook broke");
  });
  expect("fullscreen hover", wrapped.input.call({}, "\x1b[<35;1;1M"), pi.input);
  // A title written while the patch's own code throws: pi writes it once, not again on the fall back.
  namesBroken = true;
  wrapped.title.call({}, "build: running");
  expect("terminal title", pi.titles, ["build: running"]);
  namesBroken = false;
  wrapped.title.call({}, "build: done");
  expect("terminal title, after", pi.titles, ["build: running", "build: done"]);
  // Each stays off: the next call is pi's, though nothing throws any more.
  expect("prompt bar, after", wrapped.prompt.call({ outputPad: 1 }, 80), pi.prompt);
  expect("code panel, after", wrapped.code.call({}, { type: "code", text: "let a = 1", lang: "ts" }, 80, undefined), pi.code);
  // No patch put pi's method back: a wrapper stacked on top would have lost its place.
  if (protos.prompt.render !== wrapped.prompt) failed.push("the prompt bar's wrapper left the prototype");
  if (protos.code.renderToken !== wrapped.code) failed.push("the code panel's wrapper left the prototype");
  await tick();
  // A ! run whose command field pi renamed.
  state.broken = false;
  expect("user bash rows", wrapped.bash.call({ cmd: "ls", status: "running", expanded: false, colorKey: "bashMode" }, 80), pi.bash);
  state.broken = true;
  await tick();
  const features = ["prompt bar", "queued messages", "user bash rows", "thinking line", "compaction line", "code panel", "code copy", "fullscreen hover", "terminal title"];
  for (const feature of features) {
    const sent = state.notices.filter((notice) => notice.includes(feature));
    if (sent.length !== 1) failed.push(`${feature}: ${sent.length} notices, want 1`);
  }
  for (const failure of failed) console.log(`FAIL ${failure}`);
  console.log(`${failed.length ? "FAIL" : "throws ok"}: ${features.length} patches fell back to pi's method with one notice each; ${state.notices.length} notices`);
  return failed.length ? 1 : 0;
}

/** A patch whose target lacks a member it reads is not installed, and says so once. */
async function checkNeeds(): Promise<number> {
  const screen = slots(TuiAltScreen.prototype);
  const copy = screen.getActiveSelectionText;
  delete screen.getSelectionBounds;
  // The compaction view without setExpanded: its click could not open the summary the one line hides.
  const compaction = slots(CompactionSummaryMessageComponent.prototype);
  const [render, click] = [compaction.render, compaction.handleMouse];
  delete compaction.setExpanded;
  const { state, ui } = breakableUi();
  loadOn(ui);
  await tick();
  const failed: string[] = [];
  if (screen.getActiveSelectionText !== copy) failed.push("the copy filter was installed without getSelectionBounds");
  const sent = state.notices.filter((notice) => notice.includes("code copy"));
  if (sent.length !== 1 || !sent[0].includes("getSelectionBounds")) failed.push(`code copy notices: ${JSON.stringify(sent)}`);
  if (compaction.render !== render || compaction.handleMouse !== click) failed.push("the compaction line was installed without setExpanded");
  const folded = state.notices.filter((notice) => notice.includes("compaction line"));
  if (folded.length !== 1 || !folded[0].includes("setExpanded")) failed.push(`compaction line notices: ${JSON.stringify(folded)}`);
  for (const failure of failed) console.log(`FAIL ${failure}`);
  console.log(`${failed.length ? "FAIL" : "needs ok"}: the copy filter stays off without getSelectionBounds and the compaction line without setExpanded, one notice each`);
  return failed.length ? 1 : 0;
}

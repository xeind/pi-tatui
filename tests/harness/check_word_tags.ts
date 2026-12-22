// The word map (word-tags.ts): every word pi-tatui tags on pi's screen stands exactly where its tag
// says. Views are built as pi builds them (pi's ToolExecutionComponent, AssistantMessageComponent,
// the editor) and mounted in pi's real full screen (TuiAltScreen, createChatViewport), scrollbar on:
//   - at every width from 8 to 160, each tag wordTargets() gives has its text in the screen cells at
//     its row and column, and no tag reaches the scrollbar column;
//   - each case shows the kinds it must at 100 columns (a bash row its tool, command and duration);
//   - tagging costs under 0.2 ms per drawn row at p95, best of 3 passes.
// Usage, from this folder: node --import ./register.mjs check_word_tags.ts [print]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Container, Text, TuiAltScreen } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { attachWordMap, wordTargets } from "../../compact-tool-rows/word-tags.ts";
import { type WordKind, type WordTag, lineCells } from "../../compact-tool-rows/word-tags-format.ts";

const PRINT = process.argv.includes("print");
// With pi-tatui's patches off, the code panel patch is off: a reply has no tags at all.
const PATCH_OFF = process.argv.includes("patch-off");
if (PATCH_OFF) process.env.PI_TATUI_SAFE = "1";
const HOUR = 3_600_000;
let clock = 1_000_000_000_000;
Date.now = () => clock;

// A stand-in for the pi-durable-subagents status CLI: one workflow with a finished, a failed, an asking and a working call.
const agentDir = mkdtempSync(join(tmpdir(), "check-word-tags-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
const sealed = (key: string, agent: string, status: string, output: string) => ({ key, gen: 1, callId: key, agent, phase: "sealed", startedAt: clock - 90_000, endedAt: clock - 30_000, tools: 4, result: { status, output } });
const workflow = {
  wid: "wf-words",
  name: "word-map",
  status: "running",
  startedAt: clock - 90_000,
  calls: [
    sealed("panel-note", "implementer", "ok", "Done.\nchecks: pass"),
    sealed("tasks:1", "reviewer", "failed", "broke"),
    { key: "push", gen: 1, callId: "push", agent: "delegate", phase: "running", startedAt: clock - 28_000, tools: 2 },
    { key: "bash-colour", gen: 1, callId: "bash-colour", agent: "worker", phase: "running", startedAt: clock - 60_000, tools: 9 },
  ],
  attention: [{ kind: "question", call: "push", text: "Push to origin?" }],
};
writeFileSync(join(packageDir, "status.mjs"), `console.log(${JSON.stringify(JSON.stringify(workflow))});\n`);
writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ keywords: ["deploy", "日本語"] }));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

// pi's theme draws bold through chalk, which prints no codes off a terminal; pi on a terminal prints them.
const { default: chalk } = await import(`${PI_MODULES}chalk/source/index.js`);
chalk.level = 3;
const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const piModule = await import("@earendil-works/pi-coding-agent");
const { ToolExecutionComponent } = piModule;
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
const { default: compactToolRows } = await import("../../compact-tool-rows/index.ts");

const { installScreenFx } = await import("../../compact-tool-rows/chat-animation/screen-fx.ts");
const { attachScreenLayers, layerRegistry } = await import("../../compact-tool-rows/chat-animation/screen-layer.ts");
const { toggleWordInspector } = await import("../../compact-tool-rows/word-inspector.ts");
const { toast, toastFinished, clearToasts } = await import("../../compact-tool-rows/toasts.ts");
const { finishToast } = await import("../../compact-tool-rows/toast-format.ts");
const { FINISH_ENTRY } = await import("../../compact-tool-rows/subagent-finish.ts");
const { inputBoxNote } = await import("../../compact-tool-rows/word-map.ts");
const { KeybindingsManager } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/core/keybindings.js`);
const { getEditorTheme } = await import(PI_THEME);

const handlers = new Map<string, Function[]>();
const entryRenderers = new Map<string, Function>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
const tools = new Map<string, any>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: () => {},
  registerShortcut: () => {},
  registerFlag: () => {},
  getFlag: () => undefined,
  registerTool: (tool: any) => tools.set(tool.name, tool),
  registerToolRenderer: (fn: any) => resolvers.push(fn),
  registerEntryRenderer: (name: string, fn: Function) => entryRenderers.set(name, fn),
  registerMessageRenderer: () => {},
  appendEntry: () => {},
  sendMessage: () => {},
};
compactToolRows(pi);
const tui: any = { requestRender: () => {}, terminal: { rows: 60 }, mode: "fullscreen" };
/** Widgets above the editor, as pi keeps them: by key, in the dock's status container. */
const widgets = new Map<string, Component>();
const widgetRows = new Container();
const ui: any = {
  theme,
  notify: () => {},
  onTerminalInput: () => () => {},
  setWidget: (key: string, factory?: Function) => {
    const old = widgets.get(key);
    if (old) widgetRows.removeChild(old);
    widgets.delete(key);
    const made = factory?.(tui, theme);
    if (made) {
      widgets.set(key, made);
      widgetRows.addChild(made);
    }
  },
  setStatus: () => {},
  setWorkingMessage: () => {},
  setTitle: () => {},
};
const keybindings = KeybindingsManager.create();
/** Another extension's editor, set before pi-tatui's session starts: it types in capitals. */
class ShoutingEditor extends piModule.CustomEditor {
  handleInput(data: string): void {
    super.handleInput(data.length === 1 ? data.toUpperCase() : data);
  }
}
const failures = new Map<string, string[]>();
const fail = (what: string, why: string) => failures.set(what, [...(failures.get(what) ?? []), why]);
let factoryCalls = 0;
let editorFactory: any = (t: any, th: any, kb: any) => (factoryCalls++, new ShoutingEditor(t, th, kb));
let editor: any = editorFactory(tui, getEditorTheme(), keybindings);
const ctx: any = { hasUI: true, ui, cwd: "/repo", model: { id: "m" }, thinkingLevel: "high", sessionManager: { getBranch: () => [], getEntries: () => [], getSessionName: () => undefined }, getContextUsage: () => ({}) };
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
/**
 * pi keeps its editor, and the prompt history ↑ recalls, across /reload, /new, /resume and /fork, which
 * each start a session: pi-tatui's session start must leave the editor as it found it, never make it
 * again, and never call another extension's factory a second time.
 */
const editorKept = (what: string) => {
  const before = editor;
  const calls = factoryCalls;
  before.addToHistory?.(`earlier prompt ${what}`);
  emit("session_start");
  const after = editor;
  if (after !== before) fail("editor", `${what}: session start replaced the editor (${before?.constructor?.name} → ${after?.constructor?.name})`);
  if (factoryCalls !== calls) fail("editor", `${what}: session start called the other extension's factory ${factoryCalls - calls} more times`);
  after.handleInput("\x1b[A");
  if (after.getText() !== `earlier prompt ${what}`) fail("editor", `${what}: ↑ recalls ${JSON.stringify(after.getText())}, not the earlier prompt`);
  after.setText("");
};
editorKept("another extension's editor");
editorKept("another extension's editor, after /reload");
editorFactory = undefined;
editor = new piModule.CustomEditor(tui, getEditorTheme(), keybindings, { embedWorkingStatus: true });
editorKept("pi's own editor");
editorFactory = (t: any, th: any, kb: any) => (factoryCalls++, new ShoutingEditor(t, th, kb));
editor = editorFactory(tui, getEditorTheme(), keybindings);

const builtIn: Record<string, (cwd: string) => unknown> = {
  bash: piModule.createBashToolDefinition, read: piModule.createReadToolDefinition, edit: piModule.createEditToolDefinition, grep: piModule.createGrepToolDefinition,
};
const definition = (tool: string): any => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => tools.get(tool) ?? builtIn[tool]?.("/repo"))();

let callCount = 0;
type Call = { tool: string; args: object; result?: { text: string; details?: object; isError?: boolean }; expanded?: boolean };
function runCalls(calls: Call[]): any[] {
  const ids = calls.map(() => `call-${++callCount}`);
  emit("message_start", { message: { role: "user", content: [{ type: "text", text: "go" }] } });
  const message = { role: "assistant", content: calls.map((call, i) => ({ type: "toolCall", id: ids[i], name: call.tool, arguments: call.args })) };
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message });
  emit("message_end", { message });
  const views = calls.map((call, i) => new ToolExecutionComponent(call.tool, ids[i], call.args, {}, definition(call.tool), tui, "/repo"));
  for (const [i, call] of calls.entries()) {
    views[i].setArgsComplete();
    emit("tool_execution_start", { toolCallId: ids[i], toolName: call.tool, args: call.args });
    views[i].markExecutionStarted();
    if (!call.result) continue;
    const { text, details, isError = false } = call.result;
    views[i].updateResult({ content: [{ type: "text", text }], details, isError, durationMs: 1_200 }, false);
    emit("tool_execution_end", { toolCallId: ids[i], toolName: call.tool, result: { content: [{ type: "text", text }], details }, isError });
    if (call.expanded) views[i].setExpanded(true);
  }
  return views;
}
const one = (call: Call) => runCalls([call])[0];

const LONG = "the provider closed the connection before the summary arrived, twice, and then once more";
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");

/** A case: the view, and the kinds it must show at 100 columns. */
type Case = { name: string; component: Component; kinds: WordKind[]; also?: Component[] };
const cases: Case[] = [];
const add = (name: string, component: Component, kinds: WordKind[], also?: Component[]) => cases.push({ name, component, kinds, also });

add("bash, done", one({ tool: "bash", args: { command: "npm test -- --runInBand" }, result: { text: "PASS src/a.spec.ts" } }), ["tool", "command", "duration"]);
add("bash, long", one({ tool: "bash", args: { command: `npm test -- --reporter=verbose ${LONG}` }, result: { text: "ok" } }), ["tool", "command", "duration"]);
add("bash, failed", one({ tool: "bash", args: { command: "cat missing.txt" }, result: { text: "cat: missing.txt: No such file\n\nCommand exited with code 1", isError: true } }), ["tool", "command", "exitCode"]);
add("bash, control codes", one({ tool: "bash", args: { command: "echo \x1b[2Jcodes\x1b]52;c;QQ==\x07 here" }, result: { text: "ok" } }), ["tool", "command", "duration"]);
add("read, 日本語 path", one({ tool: "read", args: { path: "/repo/src/日本語/rows.ts" }, result: { text: "export {};" } }), ["tool", "path", "duration"]);
add("edit", one({ tool: "edit", args: { path: "/repo/src/rows.ts", edits: [{ oldText: "a", newText: "b" }] }, result: { text: "Edited", details: { diff: "+1 b\n-1 a" } } }), ["tool", "path"]);
const group = runCalls([
  { tool: "read", args: { path: "/repo/src/one.ts" }, result: { text: "1" } },
  { tool: "read", args: { path: "/repo/src/two.ts" }, result: { text: "2" } },
]);
add("two reads, one row", group[0], ["tool", "duration"], group.slice(1));
const box = one({ tool: "bash", args: { command: "make" }, result: { text: "make: *** [all] Error 2\n\nCommand exited with code 2", isError: true } });
add("bash box, opened", box, ["tool", "command", "exitCode", "duration"]);
add("bash, running", one({ tool: "bash", args: { command: "sleep 30" } }), ["tool", "command"]);
const text = (value: string) => ({ render: () => [value], invalidate() {} });
tools.set("subagents", { name: "subagents", renderCall: () => text("subagents run"), renderResult: () => text("started") });
const tree = one({ tool: "subagents", args: { action: "run", tasks: [{ key: "panel-note", agent: "implementer", task: "Fix the note." }] }, result: { text: "started workflow wf-words", details: { wid: "wf-words" } } });
add("subagent tree", tree, ["agent", "state", "duration"]);
const finish = (record: object) => entryRenderers.get(FINISH_ENTRY)!({ data: record }, {}, theme) as Component;
add("finish line, checks", finish({ key: "panel-note", agent: "implementer", state: "done", ranMs: 250_000, tools: 12, checks: "pass" }), ["agent", "state", "duration", "checks"]);
add("finish line, failed", finish({ key: "日本語-key", agent: "reviewer", state: "failed", ranMs: 4_000 }), ["agent", "state", "duration"]);
const reply = (text: string) => new piModule.AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text }], timestamp: clock } as any, true);
const REPLY = `## Word map\n\nRun \`npm test\` in a **clean tree**, then read [the guide](https://example.dev/guide) and \`a\`.\n\n- a list item with \`日本語\` code\n\n\`\`\`ts\nconst skipped = "code block";\n\`\`\``;
add("reply", reply(REPLY), PATCH_OFF ? [] : ["heading", "code", "bold", "link"]);
if (PATCH_OFF) cases.splice(0, cases.length - 1);

// The tree asks the stand-in CLI for its workflow, then draws its calls.
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
for (let waited = 0; !tree.render(120).some((line: string) => /[├└]/.test(plain(line))); waited += 50) {
  if (waited > 20_000) throw new Error(`the subagent tree never drew its calls: ${JSON.stringify(tree.render(120).map(plain))}`);
  await sleep(50);
}

// The box opens on a click on its row, as a user opens it.
const boxView = Reflect.get(box.selfRenderContainer.children[0], "child");
boxView.render(100);
boxView.handleMouse({ type: "click", button: "left", x: 5, y: 0 });
clock += HOUR;

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 100, rows: 200, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const FILLER = "filler";
const documentRows = new Container();
for (let i = 0; i < 400; i++) documentRows.addChild(new Text(FILLER, 1, 0));
const dock = { pendingMessages: new Container(), status: widgetRows, editor: new Container(), footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);
attachWordMap(fullScreen as never);

let checkedTags = 0;
/** Each tag's text against the cells pi's screen shows at its row and column. */
function checkTags(what: string, width: number, tags: WordTag[]): void {
  const rows = fullScreen.getScreenLines();
  for (const tag of tags) {
    checkedTags++;
    const cells = lineCells(rows[tag.row] ?? "");
    const shown = cells.slice(tag.col, tag.col + tag.width).join("");
    if (shown !== tag.text) fail(what, `at ${width}: ${tag.kind} ${JSON.stringify(tag.text)} at ${tag.row}:${tag.col}, the screen shows ${JSON.stringify(shown)}`);
    // The transcript's last column is pi's scrollbar; the board and toasts are drawn off the transcript.
    if (tag.source !== "board" && tag.col + tag.width > width - 1) fail(what, `at ${width}: ${tag.kind} ${JSON.stringify(tag.text)} reaches the scrollbar column`);
  }
}

for (const { name, component, kinds, also = [] } of cases) {
  documentRows.addChild(component);
  for (const member of also) documentRows.addChild(member);
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const tags = wordTargets();
    checkTags(name, width, tags);
    if (PATCH_OFF && tags.some((tag) => tag.source === "reply")) fail(name, `at ${width}: reply tags with the code panel patch off: ${JSON.stringify(tags.filter((tag) => tag.source === "reply").map((tag) => tag.text))}`);
    if (width === 100) {
      const missing = kinds.filter((kind) => !tags.some((tag) => tag.kind === kind));
      if (missing.length) fail(name, `at 100: no ${missing.join(", ")} tag; tags: ${JSON.stringify(tags.map((tag) => `${tag.kind}:${tag.text}`))}`);
      if (PRINT) console.log(`${name}: ${tags.map((tag) => `${tag.kind}=${JSON.stringify(tag.text)}@${tag.row}:${tag.col}`).join("  ")}`);
    }
  }
  for (const member of [component, ...also]) documentRows.removeChild(member);
}

if (PATCH_OFF) {
  // No screen layer either: /tatui-words prints the kinds and their counts.
  const notes: string[] = [];
  documentRows.addChild(cases[0].component);
  fullScreen.draw();
  toggleWordInspector({ notify: (message: string) => notes.push(message), onTerminalInput: () => () => {} } as any);
  if (!/^words: .*\d.*\(not drawn: /.test(notes[0] ?? "") || layerRegistry().layers.size) fail("inspector", `with no screen layer it said ${JSON.stringify(notes)} and left ${layerRegistry().layers.size} layers`);
  fullScreen.stop();
  emit("session_shutdown");
  rmSync(agentDir, { recursive: true, force: true });
  if (failures.size) {
    for (const [what, lines] of failures) console.log(`FAIL ${what}: ${lines.length} faults, first ${lines[0]}`);
    process.exit(1);
  }
  console.log(`ok · with the code panel patch off, a reply has no tags at widths 8-160 (${checkedTags} tags checked); with no screen layer /tatui-words prints the counts`);
  process.exit(0);
}

// A reply drawn once, as a loaded or resumed session draws it: its words are tagged from that first
// frame, with no second render.
{
  const name = "reply, first frame";
  terminal.columns = 100;
  const fresh = reply("Run `npm test` and read [the guide](https://example.dev).");
  documentRows.addChild(fresh);
  Reflect.set(fullScreen, "contentChanged", true);
  fullScreen.draw();
  const kinds = wordTargets((tag) => tag.source === "reply").map((tag) => tag.kind).join(" ");
  if (kinds !== "code link") fail(name, `after one frame the reply's tags are ${JSON.stringify(kinds)}, not "code link"`);
  documentRows.removeChild(fresh);
}

// A code block before prose: its highlighted keywords are the panel's, not the prose's inline code.
{
  const name = "reply, code block first";
  terminal.columns = 100;
  const later = reply("```ts\nconst skipped = 1;\n```\n\nUse `const` here, and **const** too.");
  documentRows.addChild(later);
  // pi marks its content changed when an entry is added; a frame at the same width reuses no render then.
  Reflect.set(fullScreen, "contentChanged", true);
  fullScreen.draw();
  const rows = fullScreen.getScreenLines().map(plain);
  for (const tag of wordTargets((tag) => tag.source === "reply")) {
    if (!rows[tag.row]?.includes("Use ")) fail(name, `${tag.kind} ${JSON.stringify(tag.text)} tagged on ${JSON.stringify(rows[tag.row]?.trim())}, not the prose`);
  }
  const kinds = wordTargets((tag) => tag.source === "reply").map((tag) => tag.kind).join(" ");
  if (kinds !== "code bold") fail(name, `tags ${JSON.stringify(kinds)}, not "code bold"`);
  // Under 12 columns pi draws the block itself, between rows of ```: no tag stands above its closing fence.
  for (let width = 8; width <= 20; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const shown = fullScreen.getScreenLines().map(plain);
    const fence = shown.findLastIndex((row: string) => row.trimStart().startsWith("```"));
    for (const tag of wordTargets((tag) => tag.source === "reply")) {
      if (tag.row <= fence) fail(name, `at ${width}: ${tag.kind} ${JSON.stringify(tag.text)} tagged on row ${tag.row}, inside the code block that ends on row ${fence}`);
    }
  }
  documentRows.removeChild(later);
}

// A call held at pi's confirm prompt: its row says "Approve?", which is no tool's name.
{
  const name = "awaiting approval";
  terminal.columns = 100;
  const held = one({ tool: "bash", args: { command: "git push origin main" } });
  emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
  documentRows.addChild(held);
  Reflect.set(fullScreen, "contentChanged", true);
  fullScreen.draw();
  const tags = wordTargets((tag) => tag.source === "tool row").map((tag) => `${tag.kind}:${tag.text}`);
  if (tags.some((tag) => tag.endsWith("Approve?"))) fail(name, `tags ${JSON.stringify(tags)}`);
  if (!tags.includes("command:git push origin main")) fail(name, `no command tag: ${JSON.stringify(tags)}`);
  emit("ui_prompt_end", {});
  documentRows.removeChild(held);
}

// Markdown outside a reply (your own message) keeps its words, named for where they are.
{
  const name = "your message";
  terminal.columns = 100;
  const yours = new piModule.UserMessageComponent("please run `npm test`", piModule.getMarkdownTheme(), 1);
  const answer = reply("Ran `npm test`.");
  documentRows.addChild(yours);
  documentRows.addChild(answer);
  Reflect.set(fullScreen, "contentChanged", true);
  fullScreen.draw();
  const sources = wordTargets("code").map((tag) => tag.source).join(" ");
  if (sources !== "your message reply") fail(name, `code tags come from ${JSON.stringify(sources)}, not "your message reply"`);
  documentRows.removeChild(yours);
  documentRows.removeChild(answer);
}

// The input box: whatever editor pi draws is tagged where it is drawn, another extension's (it types
// in capitals) and pi's own alike; typing and the cursor are the editor's own.
{
  const name = "input box";
  if (inputBoxNote() !== undefined) fail(name, `inputBoxNote() says ${JSON.stringify(inputBoxNote())}`);
  const typeAndCheck = (box: any, typed: string) => {
    dock.editor.addChild(box);
    for (const key of "go ") box.handleInput(key);
    box.insertTextAtCursor("deploy @src/app.ts and 日本語");
    if (box.getText() !== `${typed} deploy @src/app.ts and 日本語`) fail(name, `${box.constructor.name}: typing gave ${JSON.stringify(box.getText())}`);
    const cursor = box.getCursor();
    if (cursor.col !== box.getText().length) fail(name, `${box.constructor.name}: the cursor is at ${JSON.stringify(cursor)}, not after the text`);
    let seen: string[] = [];
    for (let width = 8; width <= 160; width++) {
      terminal.columns = width;
      fullScreen.draw();
      const tags = wordTargets((tag) => tag.source === "input box");
      checkTags(name, width, tags);
      if (width === 100) seen = tags.map((tag) => tag.text);
    }
    if (seen.join(" ") !== "deploy @src/app.ts 日本語") fail(name, `${box.constructor.name} at 100: tags ${JSON.stringify(seen)}`);
    dock.editor.removeChild(box);
  };
  typeAndCheck(editor, "GO");
  typeAndCheck(new piModule.CustomEditor(tui, getEditorTheme(), keybindings, { embedWorkingStatus: true }), "go");
}

// Above the editor: the board, while the workflow is live.
{
  const name = "board";
  if (!widgets.size) fail(name, `no widget above the editor; keys: ${[...widgets.keys()].join(", ")}`);
  let seen = new Set<string>();
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const tags = wordTargets((tag) => tag.source === "board");
    checkTags(name, width, tags);
    if (width === 120) seen = new Set(tags.map((tag) => tag.kind));
    if (width === 120 && PRINT) console.log(`board: ${(widgets.get("subagent-board") ?? [...widgets.values()][0])?.render(120).map(plain).join(" | ")}\n  ${tags.map((tag) => `${tag.kind}=${tag.text}`).join("  ")}`);
  }
  for (const kind of ["state", "duration"]) if (!seen.has(kind)) fail(name, `at 120: no ${kind} tag`);
}

// On the screen layer: a finish toast at the top right, over the transcript.
{
  const name = "toast";
  if (!installScreenFx()) fail(name, "the screen fx patch did not install");
  attachScreenLayers({ requestRender: () => {}, theme });
  documentRows.addChild(cases[0].component);
  toastFinished({ key: "panel-note", agent: "implementer", state: "done", ranMs: 250_000, checks: "pass" });
  clock += 1_000;
  let seen = new Set<string>();
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    // The layer is drawn on the frame pi draws: the second frame has the toast's words.
    fullScreen.draw();
    const tags = wordTargets();
    checkTags(name, width, tags);
    if (width === 100) seen = new Set(tags.filter((tag) => tag.source === "toast").map((tag) => tag.kind));
  }
  for (const kind of ["agent", "state", "duration", "checks"]) if (!seen.has(kind)) fail(name, `at 100: no ${kind} tag from the toast`);
  clearToasts();
  documentRows.removeChild(cases[0].component);
}

// While nobody asks, a toast's words cost nothing: sliding in, a finish toast draws with no more
// work than a plain toast with the same title and text.
{
  const name = "toast, unasked";
  const record = { key: "panel-note", agent: "implementer", state: "done" as const, ranMs: 250_000, checks: "pass" as const };
  const segment = Intl.Segmenter.prototype.segment;
  const work = (raise: () => void) => {
    clearToasts();
    terminal.columns = 100;
    fullScreen.draw();
    raise();
    let calls = 0;
    Intl.Segmenter.prototype.segment = function (this: Intl.Segmenter, text: string) {
      calls++;
      return segment.call(this, text);
    };
    for (let frame = 0; frame < 5; frame++) {
      clock += 40;
      fullScreen.draw();
    }
    Intl.Segmenter.prototype.segment = segment;
    clearToasts();
    return calls;
  };
  const plainCalls = work(() => toast(finishToast(record)));
  const finishCalls = work(() => toastFinished(record));
  if (finishCalls > plainCalls) fail(name, `5 sliding frames: ${finishCalls} grapheme passes for a finish toast, ${plainCalls} for a plain one`);
}

// The cost of asking: wordTargets() over a screen of every view at once, per screen row, at p95 of
// widths 8-160; the best of 3 passes, so one slow pass of the machine does not decide.
const BUDGET_MS = 0.2;
let costMs = Infinity;
{
  terminal.rows = 60;
  for (const { component, also = [] } of cases) for (const member of [component, ...also]) documentRows.addChild(member);
  for (let pass = 0; pass < 3; pass++) {
    const perRow: number[] = [];
    for (let width = 8; width <= 160; width++) {
      terminal.columns = width;
      fullScreen.draw();
      const start = performance.now();
      wordTargets();
      perRow.push((performance.now() - start) / terminal.rows);
    }
    perRow.sort((a, b) => a - b);
    costMs = Math.min(costMs, perRow[Math.floor(perRow.length * 0.95)]);
  }
  if (costMs >= BUDGET_MS) fail("cost", `wordTargets() takes ${costMs.toFixed(3)} ms a screen row at p95, over ${BUDGET_MS} ms`);
}

// /tatui-words over the same screen: its marks layer covers every tag's cells and no other cell, at
// the bottom and scrolled up; the text under the marks is still each tag's; esc closes it and leaves
// no layer and no frame owner; the command twice opens and closes it.
let inspected = 0;
{
  const name = "inspector";
  const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, unknown> } | undefined>)[Symbol.for("pi-animations.frame-clock")]?.frames.size ?? 0;
  const keys: ((data: string) => { consume?: boolean } | undefined)[] = [];
  const notes: string[] = [];
  const inspectorUi: any = { notify: (message: string) => notes.push(message), onTerminalInput: (handler: any) => (keys.push(handler), () => keys.splice(keys.indexOf(handler), 1)) };
  const ours = () => [...layerRegistry().layers].filter((entry) => entry.spec.z === 40 || entry.spec.z === 41);
  terminal.columns = 100;
  /** After `frames` frames, the marks cover the tags' cells; after one frame, no mark is off its word. */
  const covered = (at: string, frames = 2) => {
    for (let frame = 0; frame < frames; frame++) fullScreen.draw();
    const tags = wordTargets();
    checkTags(name, terminal.columns, tags);
    const marks = ours().find((entry) => entry.spec.z === 40)?.drawn;
    if (!marks) return fail(name, `${at}: no marks layer drawn`);
    const want = new Set(tags.flatMap((tag) => Array.from({ length: tag.width }, (_, i) => `${tag.row}:${tag.col + i}`)));
    for (let y = 0; y < terminal.rows; y++) {
      for (let x = 0; x < terminal.columns; x++) {
        const cell = `${y}:${x}`;
        const drawn = marks.stage.covers(x - marks.box.x, y - marks.box.y);
        if (frames === 1 && !drawn) continue;
        if (drawn !== want.has(cell)) fail(name, `${at}: cell ${cell} ${drawn ? "marked with no tag" : "of a tag not marked"}`);
      }
    }
    inspected += tags.length;
    if (!tags.length) fail(name, `${at}: no tags on screen`);
  };
  // Running rows and working agents keep their own frame owners; the inspector adds none.
  const owners = clockFrames();
  toggleWordInspector(inspectorUi);
  if (clockFrames() !== owners) fail(name, `open: ${clockFrames()} frame owners, ${owners} before`);
  if (ours().length !== 2) fail(name, `opening made ${ours().length} layers, not the marks and the legend`);
  covered("at the end");
  viewport.transcript.scrollTo(Math.max(0, viewport.transcript.scrollTop - 7), { disableFollow: true });
  covered("scrolled up 7 rows");
  // Three rows above the editor appear: the transcript's box moves, and pi's last layout is a frame behind.
  const banner = new Text("one\ntwo\nthree", 0, 0);
  widgetRows.addChild(banner);
  Reflect.set(fullScreen, "contentChanged", true);
  covered("the frame three rows appear above the editor", 1);
  covered("a frame after that");
  widgetRows.removeChild(banner);
  Reflect.set(fullScreen, "contentChanged", true);
  covered("the frame they go", 1);
  // Only the width changes: no box changes its number of rows, and pi's last layout is still 100 wide.
  terminal.columns = 90;
  Reflect.set(fullScreen, "contentChanged", true);
  covered("the frame the terminal narrows to 90", 1);
  covered("a frame after that");
  terminal.columns = 100;
  Reflect.set(fullScreen, "contentChanged", true);
  covered("back at 100");
  // A word moves, and esc comes before the frame it asked for: closed, it asks pi for nothing more.
  let renders = 0;
  attachScreenLayers({ requestRender: () => void renders++, theme });
  viewport.transcript.scrollTo(Math.max(0, viewport.transcript.scrollTop - 3), { disableFollow: true });
  fullScreen.draw();
  const consumed = keys[0]?.("\x1b");
  const rendersAtClose = renders;
  await new Promise((done) => setTimeout(done, 5));
  if (renders > rendersAtClose) fail(name, `closed, it still asked pi for ${renders - rendersAtClose} frames`);
  attachScreenLayers({ requestRender: () => {}, theme });
  if (!consumed?.consume) fail(name, "esc was not taken");
  fullScreen.draw();
  if (ours().length || keys.length || clockFrames() !== owners) fail(name, `after esc: ${ours().length} layers, ${keys.length} key handlers, ${clockFrames()} frame owners (${owners} before)`);
  toggleWordInspector(inspectorUi);
  toggleWordInspector(inspectorUi);
  if (ours().length || keys.length) fail(name, "the command twice left the inspector open");
  // Opened on a frame whose layout is a step behind, with no tags before it: it asks pi for the next frame.
  let asked = 0;
  attachScreenLayers({ requestRender: () => void asked++, theme });
  const lines = new Text("four\nfive", 0, 0);
  widgetRows.addChild(lines);
  Reflect.set(fullScreen, "contentChanged", true);
  toggleWordInspector(inspectorUi);
  // Adding the layers asks for the frame that draws them; the question is whether that frame asks for one more.
  asked = 0;
  fullScreen.draw();
  const blank = wordTargets().length > 0 && !ours().find((entry) => entry.spec.z === 40)?.drawn?.stage.lines(theme.getColorMode()).some((line: string) => line.trim());
  await new Promise((done) => setTimeout(done, 5));
  if (blank && !asked) fail(name, "opened on a frame a step behind, it showed no words and asked pi for no frame");
  toggleWordInspector(inspectorUi);
  widgetRows.removeChild(lines);
  attachScreenLayers({ requestRender: () => {}, theme });
  if (notes.length) fail(name, `notices: ${JSON.stringify(notes)}`);
}

fullScreen.stop();
emit("session_shutdown");
rmSync(agentDir, { recursive: true, force: true });

if (failures.size > 0) {
  for (const [what, lines] of failures) console.log(`FAIL ${what}: ${lines.length} faults, first ${lines[0]}`);
  process.exit(1);
}
console.log(`ok · ${checkedTags} tags of ${cases.length + 2} views, widths 8-160, stand at their cells and stop short of the scrollbar; ${costMs.toFixed(4)} ms a screen row at p95; /tatui-words marks ${inspected} tags and no other cell, esc closes it`);
process.exit(0);

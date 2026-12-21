// Check that the transcript rows check_scrollbar_cell.ts does not reach keep the last cell of their
// width blank, where pi's full screen draws the transcript scrollbar:
//   - tool rows that draw their own frame (renderShell "self"), each through pi's real
//     ToolExecutionComponent: compact tool rows (index.ts), the plan call (plan-steps.ts), the
//     subagent tree (subagent-tree.ts, its status from a stand-in CLI) and the animation tool
//     (chat-animation/tool.ts);
//   - pi's components that pi-tatui wraps: the compaction line (rare-states.ts), the prompt bar and
//     the user's ! runs (user-message-bar.ts), and a reply with hidden thinking, bold text and a code
//     block (thinking-line.ts, code-panel.ts).
// Each is mounted in pi's transcript viewport, scrollbar "auto" and showing, at every width from 8 to
// 160. On screen, each of its rows must end with the scrollbar glyph in the last column, and the row
// without it must equal what the component drew.
// Usage, from this folder: node --import ./register.mjs check_scrollbar_tool_rows.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

const HOUR = 3_600_000;
let clock = 1_000_000_000_000;
Date.now = () => clock;

// A stand-in for the pi-durable-subagents status CLI, which the subagent tree asks for a workflow's calls.
const agentDir = mkdtempSync(join(tmpdir(), "check-scrollbar-tool-rows-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
const TASK = "Repo: the app (an extension that redraws rows). Fix the naming problems, then run the checks.";
const sealed = (key: string, status: string) => ({ key, gen: 1, callId: key, agent: "implementer", phase: "sealed", startedAt: clock - 90_000, endedAt: clock - 30_000, tools: 4, result: { status, output: "done" } });
const workflow = { wid: "wf-rows", status: "done", startedAt: clock - 90_000, calls: [sealed("finish-line", "ok"), sealed("tasks:1", "failed")] };
writeFileSync(join(packageDir, "status.mjs"), `console.log(${JSON.stringify(JSON.stringify(workflow))});\n`);
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const piModule = await import("@earendil-works/pi-coding-agent");
const { ToolExecutionComponent, CompactionSummaryMessageComponent, UserMessageComponent, AssistantMessageComponent, BashExecutionComponent, getMarkdownTheme } = piModule;
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
const { default: compactToolRows } = await import("../../compact-tool-rows/index.ts");
const { default: rareStates } = await import("../../rare-states.ts");
const { default: userMessageBar } = await import("../../user-message-bar.ts");
const { PLAN_TOOL } = await import("../../compact-tool-rows/plan-format.ts");
const { CHAT_ANIMATION_TOOL } = await import("../../compact-tool-rows/chat-animation/tool.ts");

// Token counts by computed key: the literal form reads as a secret to the repository's redaction.
const BEFORE_KEY = "tokensBefore";
const USED_KEY = "tokens";
const handlers = new Map<string, Function[]>();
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
  registerEntryRenderer: () => {},
  registerMessageRenderer: () => {},
  appendEntry: () => {},
  sendMessage: () => {},
};
compactToolRows(pi);
rareStates(pi);
userMessageBar(pi);
const tui: any = { requestRender: () => {}, terminal: { rows: 60 }, mode: "fullscreen" };
const ui: any = { theme, notify: () => {}, onTerminalInput: () => () => {}, setWidget: (_key: string, factory?: Function) => factory?.(tui, theme), setStatus: () => {}, setWorkingMessage: () => {}, setTitle: () => {} };
const ctx: any = { hasUI: true, ui, cwd: "/repo", model: { id: "m" }, thinkingLevel: "high", sessionManager: { getBranch: () => [], getEntries: () => [], getSessionName: () => undefined }, getContextUsage: () => ({ [USED_KEY]: 11_000 }) };
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start");
// The subagents tool's own renderers, as the pi-durable-subagents package registers them.
const text = (value: string) => ({ render: () => [value], invalidate() {} });
tools.set("subagents", { name: "subagents", renderCall: () => text("subagents run"), renderResult: () => text("started") });

// Pi's definition of a tool as the renderer chain resolves it: pi's own, or the registered one.
const builtIn: Record<string, (cwd: string) => unknown> = {
  bash: piModule.createBashToolDefinition, read: piModule.createReadToolDefinition, edit: piModule.createEditToolDefinition, grep: piModule.createGrepToolDefinition,
};
const definition = (tool: string): any => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => tools.get(tool) ?? builtIn[tool]?.("/repo"))();

let callCount = 0;
type Call = { tool: string; args: object; result?: { text: string; details?: object; isError?: boolean }; expanded?: boolean };
/** Tool calls run as pi runs them, in one assistant message after a user message; returns their components. */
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
const OUTPUT = `PASS src/auth.spec.ts\n${LONG}\n${"x".repeat(200)}`;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");

// Everything below lands an hour before the screen is drawn, so each draws its resting frame,
// except the folding compaction line, which lands as the screen is drawn.
const drawnAt = clock + HOUR;
const cases: [string, string, Component][] = [];
const add = (file: string, name: string, component: Component) => cases.push([file, name, component]);

add("index.ts", "bash, done", one({ tool: "bash", args: { command: `npm test -- --runInBand --reporter=verbose ${LONG}` }, result: { text: OUTPUT } }));
add("index.ts", "bash, short, done", one({ tool: "bash", args: { command: "ls" }, result: { text: "a\nb" } }));
add("index.ts", "bash, failed", one({ tool: "bash", args: { command: `cat ${LONG.replaceAll(" ", "-")}.txt` }, result: { text: "cat: no such file", isError: true } }));
add("index.ts", "bash, expanded", one({ tool: "bash", args: { command: "npm test" }, result: { text: OUTPUT }, expanded: true }));
add("index.ts", "read", one({ tool: "read", args: { path: `/repo/src/${"deeply/nested/".repeat(6)}rows.ts` }, result: { text: "export {};" } }));
add("index.ts", "edit", one({ tool: "edit", args: { path: "/repo/src/rows.ts", edits: [{ oldText: "a", newText: "b\nc" }] }, result: { text: "Edited", details: { diff: "+1 b\n+2 c\n-1 a" } } }));
add("index.ts", "grep", one({ tool: "grep", args: { pattern: LONG, path: "/repo/src" }, result: { text: "src/a.ts:1: x" } }));
const group = runCalls([
  { tool: "read", args: { path: "/repo/src/one.ts" }, result: { text: "1" } },
  { tool: "read", args: { path: "/repo/src/two.ts" }, result: { text: "2" } },
  { tool: "read", args: { path: `/repo/src/${"three".repeat(12)}.ts` }, result: { text: "3" } },
]);
add("index.ts", "three reads, one row", group[0]);
const running = one({ tool: "bash", args: { command: `sleep 30 && ${LONG}` } });
add("plan-steps.ts", "plan call, expanded", one({ tool: PLAN_TOOL, args: { steps: [{ title: `Bump the version ${LONG}`, status: "done" }, { title: "Tag", status: "in_progress" }] }, result: { text: "ok" }, expanded: true }));
add("chat-animation/tool.ts", "progress", one({ tool: CHAT_ANIMATION_TOOL, args: {}, result: { text: "Shown", details: { spec: { kind: "progress", label: "Migrations", done: 3, total: 5 }, landedAt: clock } } }));
add("chat-animation/tool.ts", "card", one({ tool: CHAT_ANIMATION_TOOL, args: {}, result: { text: "Shown", details: { spec: { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }], footer: "shipped 14:02" }, landedAt: clock } } }));
add("chat-animation/tool.ts", "not shown", one({ tool: CHAT_ANIMATION_TOOL, args: {}, result: { text: `show_animation: ${LONG}`, isError: true } }));
const tree = one({ tool: "subagents", args: { action: "run", tasks: [{ key: "finish-line", agent: "implementer", task: TASK }, { agent: "implementer", task: TASK }] }, result: { text: "started workflow wf-rows", details: { wid: "wf-rows" } } });
add("subagent-tree.ts", "finished tree", tree);

const compaction = (before: number) => new CompactionSummaryMessageComponent({ role: "compactionSummary", summary: "S.", timestamp: clock, [BEFORE_KEY]: before } as any);
add("rare-states.ts", "compaction line, at rest", compaction(48_000));
// Its sides start at the edges: drawn the moment the compaction ends.
clock = drawnAt;
emit("session_compact", { compactionEntry: { [BEFORE_KEY]: 96_000 } });
add("rare-states.ts", "compaction line, folding", compaction(96_000));
clock = drawnAt - HOUR;

add("user-message-bar.ts", "prompt bar", new UserMessageComponent(`fix the flaky retry test; ${LONG}`, getMarkdownTheme(), 1));
add("user-message-bar.ts", "prompt bar, unbroken", new UserMessageComponent("y".repeat(300), getMarkdownTheme(), 1));
emit("input");
const sent = new UserMessageComponent("one", getMarkdownTheme(), 1);
sent.render(100);
emit("tool_execution_start", { toolCallId: "turn-1" });
add("user-message-bar.ts", "prompt bar, turn summary", sent);
const bash = (command: string, local: boolean, exit: number) => {
  const run = new BashExecutionComponent(command, tui as never, local, 1);
  run.render(80);
  run.setComplete(exit, false);
  return run;
};
add("user-message-bar.ts", "! run, done", bash(`git status --short ${LONG}`, false, 0));
add("user-message-bar.ts", "!! run, failed", bash("npm test", true, 1));
add("user-message-bar.ts", "! run, short", bash("ls", false, 0));

const reply = (text: string) => new AssistantMessageComponent({ role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text }], timestamp: clock } as any, true);
add("thinking-line.ts", "reply, hidden thinking, bold", reply(`**Done.** ${LONG} ${"z".repeat(120)}`));
add("code-panel.ts", "reply, code block", reply(`Run:\n\n\`\`\`ts\nconst row = "${"w".repeat(150)}";\nexport {};\n\`\`\`\n\nThen \`check\`.`));

// Controls: pi's own drawing of the same components, which leaves the cell blank.
const piOwn = (instance: any, key: string): Component => ({ render: (width) => Object.getPrototypeOf(instance)[Symbol.for(key)].call(instance, width), invalidate() {} });
tools.set("control", { name: "control" });
add("pi (control)", "tool box", one({ tool: "control", args: { note: LONG }, result: { text: OUTPUT } }));
add("pi (control)", "compaction box", piOwn(compaction(48_000), "rare-states:compaction-render"));
add("pi (control)", "user message", piOwn(new UserMessageComponent(`fix the flaky retry test; ${LONG}`, getMarkdownTheme(), 1), "user-message-bar:original-render"));

// The tree asks the stand-in CLI for its workflow, then draws its calls.
for (let waited = 0; !tree.render(120).some((line: string) => /[├└]/.test(plain(line))); waited += 50) {
  if (waited > 20_000) throw new Error(`the subagent tree never drew its calls: ${JSON.stringify(tree.render(120).map(plain))}`);
  await sleep(50);
}
clock = drawnAt;

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 200, kittyProtocolActive: false,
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
// Tall enough for an expanded row at 8 columns, with filler above it so the scrollbar shows.
for (let i = 0; i < 400; i++) documentRows.addChild(new Text(FILLER, 1, 0));
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);

const SCROLLBAR = /[│┃█]$/;
const failures = new Map<string, string[]>();
let checked = 0;
const measure = (file: string, name: string, component: Component, also: Component[] = []) => {
  const what = `${file} · ${name}`;
  const fail = (why: string) => failures.set(what, [...(failures.get(what) ?? []), why]);
  documentRows.addChild(component);
  for (const member of also) documentRows.addChild(member);
  // A case that draws nothing would pass without checking a row.
  if (component.render(80).filter((line) => plain(line).trim()).length === 0) fail("draws nothing at 80");
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const drawn = component.render(width).map(plain);
    const rows = fullScreen.getScreenLines().map(plain);
    const start = rows.findLastIndex((row) => row.startsWith(` ${FILLER}`)) + 1;
    if (start === 0 || start + drawn.length > rows.length) {
      fail(`at ${width}: not all ${drawn.length} rows are on screen`);
      continue;
    }
    for (const [index, line] of drawn.entries()) {
      const row = rows[start + index];
      if (!SCROLLBAR.test(row) || visibleWidth(row) !== width) fail(`at ${width}: no scrollbar at column ${width - 1}: ${JSON.stringify(row)}`);
      else if (row.replace(SCROLLBAR, "").trimEnd() !== line.trimEnd()) fail(`at ${width}: drawn ${JSON.stringify(line)}, shown ${JSON.stringify(row)}`);
      checked++;
    }
  }
  for (const member of [component, ...also]) documentRows.removeChild(member);
};
for (const [file, name, component] of cases) measure(file, name, component, component === group[0] ? group.slice(1) : []);
measure("index.ts", "bash, running", running);
fullScreen.stop();
emit("session_shutdown");
rmSync(agentDir, { recursive: true, force: true });

if (failures.size > 0) {
  for (const [what, lines] of failures) console.log(`FAIL ${what}: ${lines.length} rows, first ${lines[0]}`);
  console.log(`fail · ${[...failures.values()].flat().length} of ${checked} rows reach the scrollbar cell`);
  process.exit(1);
}
console.log(`ok · ${checked} rows of ${cases.length + 1} tool rows and wrapped pi components, widths 8-160, stop short of pi's scrollbar`);
process.exit(0);

// Check registerToolRow from pi-tatui/draw: an extension draws the compact row of its own tool.
// Calls run through pi's real ToolExecutionComponent and pi's full-screen transcript with its
// scrollbar showing (the mount of check_scrollbar_tool_rows.ts):
//   - a registered drawer draws the row of a call that shows alone, running and done, and is told
//     the call's tool, args, status, duration and result;
//   - a drawer that throws, or returns undefined, leaves pi-tatui's own row, the same as with no
//     drawer; a throw warns once for its tool;
//   - a drawer's line that is too wide or has two lines is cut to one line within the width;
//   - a row of several calls keeps pi-tatui's group line;
//   - the unregister function removes the drawer;
//   - at every width from 8 to 160 each row ends before pi's scrollbar cell, and at rest no row
//     holds a frame owner.
// Usage, from this folder: node --import ./register.mjs check_tool_row_override.ts
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

const HOUR = 3_600_000;
let clock = 1_000_000_000_000;
Date.now = () => clock;

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const piModule = await import("@earendil-works/pi-coding-agent");
const { ToolExecutionComponent } = piModule;
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
const { default: compactToolRows } = await import("../../compact-tool-rows/index.ts");
const { registerToolRow } = (await import("pi-tatui/draw")) as typeof import("../../draw.ts");
type ToolRowCall = import("../../draw.ts").ToolRowCall;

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
const tui: any = { requestRender: () => {}, terminal: { rows: 60 }, mode: "fullscreen" };
const notices: string[] = [];
const ui: any = { theme, notify: (message: string) => notices.push(message), onTerminalInput: () => () => {}, setWidget: () => {}, setStatus: () => {}, setWorkingMessage: () => {}, setTitle: () => {} };
const ctx: any = { hasUI: true, ui, cwd: "/repo", model: { id: "m" }, sessionManager: { getBranch: () => [], getEntries: () => [], getSessionName: () => undefined }, getContextUsage: () => undefined };
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start");

// Two extension tools pi-tatui draws as compact rows, with their own (unused) renderers.
const text = (value: string) => ({ render: () => [value], invalidate() {} });
for (const name of ["web_explore", "lsp_hover"]) tools.set(name, { name, renderCall: () => text(name), renderResult: () => text("result") });
const builtIn: Record<string, (cwd: string) => unknown> = { bash: piModule.createBashToolDefinition, read: piModule.createReadToolDefinition };
const definition = (tool: string): any => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => tools.get(tool) ?? builtIn[tool]?.("/repo"))();

let callCount = 0;
type Call = { tool: string; args: object; result?: { text: string; details?: object; isError?: boolean } };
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
  }
  return views;
}
const one = (call: Call) => runCalls([call])[0];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");
/** A row's first line with text on it, without styles. */
const rowText = (view: Component, width = 100) => plain(view.render(width).find((line) => plain(line).trim()) ?? "");

const failures: string[] = [];
const MARK = "◆ searched";
const seen: ToolRowCall[] = [];
const QUERY = { query: "pi tatui schema" };

// 1. A drawer draws its tool's row, running and done, and is told the call.
const unregisterWeb = registerToolRow("web_explore", (call, width, rowTheme) => {
  seen.push(call);
  return rowTheme.fg("accent", `${MARK} ${String(call.args.query)} ${call.status} ${call.durationMs ?? "?"}ms`.slice(0, width));
});
const runningWeb = one({ tool: "web_explore", args: QUERY });
clock += 2_000;
if (!rowText(runningWeb).includes(`${MARK} pi tatui schema running 2000ms`)) failures.push(`running drawn row: ${JSON.stringify(rowText(runningWeb))}`);
const doneWeb = one({ tool: "web_explore", args: QUERY, result: { text: "3 sources", details: { sources: 3 } } });
if (!rowText(doneWeb).includes(`${MARK} pi tatui schema done 1200ms`)) failures.push(`done drawn row: ${JSON.stringify(rowText(doneWeb))}`);
const last = seen.at(-1);
if (last?.status !== "done" || last.durationMs !== 1_200 || (last.result?.details as { sources?: number } | undefined)?.sources !== 3 || last.toolName !== "web_explore") {
  failures.push(`the drawer was told ${JSON.stringify(last)}`);
}

// 2. A throwing drawer and an undefined one leave pi-tatui's own row; the throw warns once.
const ownHover = one({ tool: "lsp_hover", args: { path: "/repo/src/a.ts", line: 3 }, result: { text: "type A" } });
clock += HOUR;
const ownText = rowText(ownHover);
registerToolRow("lsp_hover", () => {
  throw new Error("no hover glyph");
});
const throwing = one({ tool: "lsp_hover", args: { path: "/repo/src/a.ts", line: 3 }, result: { text: "type A" } });
clock += HOUR;
if (rowText(throwing) !== ownText) failures.push(`a throwing drawer drew ${JSON.stringify(rowText(throwing))}, not pi-tatui's ${JSON.stringify(ownText)}`);
rowText(throwing, 90);
const warned = notices.filter((notice) => notice.includes("lsp_hover") && notice.includes("no hover glyph"));
if (warned.length !== 1) failures.push(`a throwing drawer warned ${warned.length} times: ${JSON.stringify(notices)}`);
registerToolRow("lsp_hover", () => undefined);
const passing = one({ tool: "lsp_hover", args: { path: "/repo/src/a.ts", line: 3 }, result: { text: "type A" } });
clock += HOUR;
if (rowText(passing) !== ownText) failures.push(`an undefined drawer drew ${JSON.stringify(rowText(passing))}`);

// 3. Too wide, and two lines: cut to one line within the width.
registerToolRow("read", () => `${"r".repeat(300)}\nsecond line`);
const wide = one({ tool: "read", args: { path: "/repo/README.md" }, result: { text: "x" } });
for (const width of [8, 40, 160]) {
  const lines = wide.render(width).filter((line: string) => plain(line).trim());
  if (lines.length !== 1 || visibleWidth(lines[0]) > width - 1 || plain(lines[0]).includes("second")) failures.push(`a wide drawer at ${width}: ${JSON.stringify(lines.map(plain))}`);
}

// 4. A row of several calls keeps pi-tatui's group line.
const group = runCalls([
  { tool: "web_explore", args: QUERY, result: { text: "a" } },
  { tool: "web_explore", args: { query: "second" }, result: { text: "b" } },
]);
clock += HOUR;
if (rowText(group[0]).includes(MARK)) failures.push(`a row of two calls took the drawer: ${JSON.stringify(rowText(group[0]))}`);

// 5. Unregistered: pi-tatui's own row again.
unregisterWeb();
const after = one({ tool: "web_explore", args: QUERY, result: { text: "a" } });
clock += HOUR;
if (rowText(after).includes(MARK)) failures.push(`after unregister the row is still drawn: ${JSON.stringify(rowText(after))}`);
registerToolRow("web_explore", (call) => `${MARK} ${String(call.args.query)} ${call.status}`);

// 6. Widths 8-160 on pi's full screen with the scrollbar showing.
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
const cases: [string, Component][] = [
  ["drawn, done", one({ tool: "web_explore", args: { query: "q".repeat(300) }, result: { text: "a" } })],
  ["drawn, too wide", wide],
  ["throwing", throwing],
  ["own", ownHover],
];
clock += HOUR;
let checked = 0;
for (const [name, component] of cases) {
  documentRows.addChild(component);
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const drawn = component.render(width).map(plain);
    const rows = fullScreen.getScreenLines().map(plain);
    const start = rows.findLastIndex((row: string) => row.startsWith(` ${FILLER}`)) + 1;
    for (const [index, line] of drawn.entries()) {
      const row = rows[start + index] ?? "";
      if (!SCROLLBAR.test(row) || visibleWidth(row) !== width) failures.push(`${name} at ${width}: no scrollbar at column ${width - 1}: ${JSON.stringify(row)}`);
      else if (row.replace(SCROLLBAR, "").trimEnd() !== line.trimEnd()) failures.push(`${name} at ${width}: drawn ${JSON.stringify(line)}, shown ${JSON.stringify(row)}`);
      checked++;
    }
  }
  documentRows.removeChild(component);
}
fullScreen.stop();

// 7. At rest, no frame owner.
type Clock = { frames: Map<object, unknown> };
const frames = (globalThis as Record<symbol, Clock | undefined>)[Symbol.for("pi-animations.frame-clock")]?.frames;
runningWeb.render(100);
emit("tool_execution_end", { toolCallId: "call-1", toolName: "web_explore", result: { content: [{ type: "text", text: "done" }] }, isError: false });
runningWeb.updateResult({ content: [{ type: "text", text: "done" }], isError: false, durationMs: 2_000 }, false);
clock += HOUR;
for (const [, component] of cases) component.render(100);
runningWeb.render(100);
await new Promise((done) => setTimeout(done, 300));
if ((frames?.size ?? 0) !== 0) failures.push(`at rest: ${frames?.size} frame owners, want 0`);

emit("session_shutdown");
if (failures.length) {
  console.log(failures.slice(0, 20).join("\n"));
  console.log(`fail · ${failures.length} problems`);
  process.exit(1);
}
console.log(`ok · a drawn row replaces a lone call's row, running and done; a throwing or undefined drawer leaves pi-tatui's (one warning); a wide one is cut; groups, unregister; ${checked} rows at widths 8-160 clear of the scrollbar; 0 frame owners at rest`);
process.exit(0);

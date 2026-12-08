// A terminal program that hosts pi-tatui's real tool rows on fake tool events, for Bombadil to fuzz.
// No model and no pi: keys start, finish and fail calls, stream output, and toggle settings; a left
// click goes to the row under it (opening a group or a panel), as in pi's fullscreen mode.
//
// Keys (anything else is ignored):
//   a-l  start a bash call (each letter its own command: long, unicode, chained, git, test, cd …)
//   m-p  start a read / edit / grep / web_explore call
//   q r  start a git merge / git rebase call (j is a git switch)
//   1    finish the oldest running call      2  fail it      3  stream an output line into it
//   s    toggle the running style (sweep / breathe)          g  toggle grouping of commands
//   t    toggle tui-bridge's /tui gallery, a widget drawn with Vercel Labs' tui, above the rows
//   Ctrl+C quits with exit 0.
// The screen: one line per row the views draw, then a footer `rows=N cols=W` on line N (0-based), W the
// width drawn for. A row wider than the terminal wraps and pushes the footer down, which the spec checks.
//
// Usage: node --import ./register.mjs fuzz_rows_host.ts     (Bombadil runs it; see bombadil-rows.spec.ts)
import { initTheme } from "@earendil-works/pi-coding-agent";
import extension from "../../compact-tool-rows/index.ts";
import tuiComparisons from "../../tui-comparisons/index.ts";
import { applyRowSettings, rowTheme } from "../../compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS, type RowSettings } from "../../compact-tool-rows/color-settings-format.ts";
import { homedir } from "node:os";

initTheme("nightingale");
const { theme: piTheme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
const theme = rowTheme(piTheme);

const handlers = new Map<string, Function[]>();
const resolvers: Function[] = [];
const commands = new Map<string, { handler: Function }>();
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: (name: string, spec: { handler: Function }) => commands.set(name, spec),
  registerTool: () => {},
  registerMessageRenderer: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: Function) => resolvers.push(fn),
};
extension(pi as never);
tuiComparisons(pi as never);
// Widgets set through ctx.ui, drawn above the rows. A tui-bridge widget asks for renders itself; the host draws every 40 ms anyway.
const widgets = new Map<string, { render(width: number): readonly string[] }>();
const piTui = { requestRender: () => {} };
const setWidget = (key: string, factory: ((tui: unknown, theme: unknown) => { render(width: number): readonly string[] }) | undefined) => {
  if (factory) widgets.set(key, factory(piTui, piTheme));
  else widgets.delete(key);
};
const ctx = { hasUI: true, ui: { theme: piTheme, onTerminalInput: () => () => {}, setWidget, notify: () => {} }, sessionManager: { getBranch: () => [] } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const settings: RowSettings = { ...DEFAULT_ROW_SETTINGS, groupCommands: true, running: "sweep" };
applyRowSettings(settings);
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

const COMMANDS: Record<string, [string, Record<string, unknown>]> = {
  a: ["bash", { command: "cd /home/dev/projects/storefront-admin-ui && sleep 30 && gh pr checks 412 --watch" }],
  b: ["bash", { command: "echo 日本語のコマンドです 日本語のコマンドです 日本語のコマンドです" }],
  c: ["bash", { command: "git add a.ts && git commit -m \"fix: a subject long enough to be cut at a narrow width\" && git push" }],
  d: ["bash", { command: "node --test pi/packages/pi-tatui/tests/live-format.test.ts", timeout: 60 }],
  // No emoji joined by zero-width joiners (👩‍👩‍👧‍👦): pi-tui measures one as 2 cells, as Ghostty draws it, but
  // Bombadil's terminal draws its parts apart (8 cells), a terminal difference outside pi-tatui.
  e: ["bash", { command: "printf 'a\\tb\\tc\\td'; echo 🎉🎉🎉 done" }],
  f: ["bash", { command: "git pull --rebase origin main" }],
  g: ["bash", { command: "sed -n 150,180p subagent-tree.ts; rg -n 'currentAction|truncateToWidth\\(' subagent-tree.ts" }],
  h: ["bash", { command: "gtimeout 90 node --import ./register.mjs simulate_tree_sessions.ts 2>&1 | grep -E 'ok'" }],
  i: ["bash", { command: "ls -la" }],
  j: ["bash", { command: "git switch -c feat/a-branch-name-that-goes-on-and-on" }],
  k: ["bash", { command: "ééé combining marks éééééé && sleep 1" }],
  l: ["bash", { command: "git status --short && echo --- && git diff --stat" }],
  m: ["read", { path: "/Users/demo/.agents/lab/animation-demos/a-very-long-folder-name/README.md" }],
  n: ["edit", { path: "/tmp/🎉/auth.ts" }],
  o: ["grep", { pattern: "\t日本\t", path: "/tmp" }],
  p: ["web_explore", { query: "pi coding agent extension docs on tool renderers and mouse regions" }],
  q: ["bash", { command: "git merge feat/a-branch-name-that-goes-on-and-on" }],
  r: ["bash", { command: "git rebase main" }],
};
const OUTPUTS = ["Writing objects:  45% (9/20)", "日本語の出力行です日本語の出力行です", "FAIL src/x.test.ts", "ok", "🎉 done", "a\tb\tc"];

type View = { render(width: number): string[]; handleMouse?(event: unknown): unknown };
type Shown = { result: unknown; options: { expanded: boolean; isPartial: boolean }; context: Record<string, unknown> };
type Live = { id: string; tool: string; args: Record<string, unknown>; view: View; context: Record<string, unknown>; output: string[]; shown?: Shown };
const views: Live[] = [];
const running: Live[] = [];
let nextId = 0;
let content: unknown[] = [];

function start(key: string): void {
  const [tool, args] = COMMANDS[key];
  const id = `f${nextId++}`;
  content = [...content, { type: "toolCall", id, name: tool, arguments: args }];
  emit("message_update", { message: { role: "assistant", content } });
  // As pi's ToolExecution: invalidate runs the call renderer again with its last component, then the
  // result renderer with the last result. pi-tatui's frame clock calls it to move a row.
  const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => rerender(live) };
  const live: Live = { id, tool, args, view: resolve(tool).renderCall(args, theme, context), context, output: [] };
  emit("tool_execution_start", { toolCallId: id });
  views.push(live);
  running.push(live);
}

function end(failed: boolean): void {
  const live = running.shift();
  if (!live) return;
  const text = failed ? `${live.output.join("\n")}\nCommand exited with code 1` : live.output.join("\n") || "ok";
  show(live, { result: { content: [{ type: "text", text }], details: live.tool === "edit" ? { diff: "+1 a\n-1 b" } : undefined }, options: { expanded: false, isPartial: false }, context: { ...live.context, isError: failed, durationMs: 1_200 } });
  emit("tool_execution_end", { toolCallId: live.id });
}

function show(live: Live, shown: Shown): void {
  live.shown = shown;
  resolve(live.tool).renderResult(shown.result, shown.options, theme, shown.context);
}

function rerender(live: Live): void {
  live.view = resolve(live.tool).renderCall(live.args, theme, { ...live.context, lastComponent: live.view });
  if (live.shown) resolve(live.tool).renderResult(live.shown.result, live.shown.options, theme, live.shown.context);
}

function stream(): void {
  const live = running[0];
  if (!live) return;
  live.output.push(OUTPUTS[live.output.length % OUTPUTS.length]);
  show(live, { result: { content: [{ type: "text", text: live.output.join("\n") }] }, options: { expanded: false, isPartial: true }, context: { ...live.context } });
}

let lastLines: { live: Live; first: number; count: number }[] = [];

function draw(): void {
  const width = process.stdout.columns || 80;
  const out: string[] = [];
  lastLines = [];
  for (const widget of widgets.values()) out.push(...widget.render(width));
  for (const live of views) {
    const lines = live.view.render(width);
    lastLines.push({ live, first: out.length, count: lines.length });
    out.push(...lines);
  }
  const height = (process.stdout.rows || 40) - 1;
  const shown = out.slice(Math.max(0, out.length - height + 1));
  const offset = out.length - shown.length;
  lastLines = lastLines.map((entry) => ({ ...entry, first: entry.first - offset }));
  process.stdout.write(`\x1b[H\x1b[2J${[...shown.map((line) => `${line}\x1b[0m`), `rows=${shown.length} cols=${width}`].join("\r\n")}`);
}

function click(row: number): void {
  const hit = lastLines.find((entry) => row >= entry.first && row < entry.first + entry.count);
  hit?.live.view.handleMouse?.({ type: "click", button: "left", x: 5, y: row - hit.first });
}

// A crash also goes to a file in full: Bombadil's screen is often too narrow to show its message.
process.on("uncaughtException", async (error) => {
  const { appendFileSync } = await import("node:fs");
  appendFileSync("/tmp/bombadil/host-crash.log", `${new Date().toISOString()} ${error.stack}\n`);
  process.exit(1);
});
process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[?7h\x1b[?1000h\x1b[?1006h");
process.stdin.setRawMode(true);
process.stdin.on("data", (data: Buffer) => {
  const text = data.toString("utf8");
  for (const match of text.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g)) {
    if (match[1] === "0" && match[4] === "M") click(Number(match[3]) - 1);
  }
  for (const char of text.replace(/\x1b\[<[\d;]+[Mm]/g, "").replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, "")) {
    if (char === "\x03") quit();
    else if (COMMANDS[char]) start(char);
    else if (char === "1") end(false);
    else if (char === "2") end(true);
    else if (char === "3") stream();
    else if (char === "s") {
      settings.running = settings.running === "sweep" ? "breathe" : "sweep";
      applyRowSettings({ ...settings });
    } else if (char === "g") {
      settings.groupCommands = !settings.groupCommands;
      applyRowSettings({ ...settings });
    } else if (char === "t") commands.get("tui")?.handler("", ctx);
  }
});
process.stdout.on("resize", draw);
const timer = setInterval(draw, 40);
emit("message_start", { message: { role: "assistant", content: [] } });

function quit(): void {
  clearInterval(timer);
  process.stdout.write("\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l");
  process.exit(0);
}

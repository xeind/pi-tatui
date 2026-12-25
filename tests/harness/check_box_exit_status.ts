// Check: an opened box's bottom border says "running 0:12" while its command runs, with a clock
// that changes only when the second does, then "exit 0 · 2.5s", "exit 2 · 1.1s" or "failed · …"
// once it ends. The title names the tool and nothing else: no status, no time. No line is wider
// than its width, and at every width the status comes first on the border, so a cut takes the rest.
// The line count leaves out what pi adds, and a call that pi ends without a duration still shows its time.
// A real bash row through the extension, in the nightingale theme, on a fake clock every 100 ms.
// Usage, from this folder: node --import ./register.mjs check_box_exit_status.ts [print]
// With print, it also prints the 60-column box at 1.2 s, as it ends, and 2 s later.
import { PI_THEME } from "./pi-release.mjs";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings, rowOptions, rowTheme } from "../../compact-tool-rows/drawing.ts";

// Pi's live theme is not a public export, so it is read from the installed release.
const { theme: piTheme } = await import(PI_THEME);
initTheme("nightingale");
const theme = rowTheme(piTheme);

let clock = 1_000_000;
Date.now = () => clock;
type Handler = (event: unknown, ctx: unknown) => void;
const handlers = new Map<string, Handler[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
extension({
  on: (name: string, fn: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: (tool: string, next: () => unknown) => unknown) => resolvers.push(fn),
  registerShortcut: () => {},
} as never);
const ctx = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
type View = { render(width: number): string[]; handleMouse?(event: unknown): unknown };
type Renderer = { renderCall(args: unknown, theme: unknown, context: unknown): View; renderResult(result: unknown, options: unknown, theme: unknown, context: unknown): View };
const resolve = (tool: string) => resolvers.reduceRight<() => unknown>((next, r) => () => r(tool, next), () => undefined)() as Renderer;
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
/** The text inside a border row: "╰─ exit 0 · 2.5s ─────╯" -> "exit 0 · 2.5s". */
const borderText = (line: string) => plain(line).trim().replace(/^[╭╰]─\s?/, "").replace(/\s?─*[╮╯]$/, "").trim();

/** `lines`: how much the command printed, as the border says it once the command has ended. */
type Ending = { name: string; isError: boolean; output: string; ranMs: number; expect: string; lines?: string };
const ENDINGS: Ending[] = [
  { name: "done", isError: false, output: "built 3 files", ranMs: 2_500, expect: "exit 0 · 2.5s" },
  { name: "silent", isError: false, output: "(no output)", ranMs: 2_500, expect: "exit 0 · 2.5s", lines: "" },
  { name: "one line", isError: true, output: "boom\n\nCommand exited with code 2", ranMs: 1_100, expect: "exit 2 · 1.1s", lines: "1 line" },
  { name: "a child's code", isError: true, output: "npm: child exited with code 1\n\nCommand exited with code 2", ranMs: 1_100, expect: "exit 2 · 1.1s", lines: "1 line" },
  { name: "exit 2", isError: true, output: "FAIL src/a.test.ts\n\nCommand exited with code 2", ranMs: 1_100, expect: "exit 2 · 1.1s" },
  { name: "no code", isError: true, output: "Command timed out after 1 seconds", ranMs: 1_000, expect: "failed · 1.0s" },
];
const WIDTHS = [20, 24, 32, 40, 60, 80, 120, 160, 200];

let content: unknown[] = [];
const problems: string[] = [];
let frames = 0;
for (const ending of ENDINGS) {
  for (const width of WIDTHS) {
    const id = `${ending.name}-${width}`;
    const start = clock;
    const args = { command: "make build" };
    content = [...content, { type: "text", text: "between" }, { type: "toolCall", id, name: "bash", arguments: args }];
    emit("message_update", { message: { role: "assistant", content } });
    const context = { toolCallId: id, expanded: true, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
    const renderer = resolve("bash");
    let view = renderer.renderCall(args, theme, context);
    emit("tool_execution_start", { toolCallId: id });
    const at = (label: string, lines: string[], expect: string) => {
      frames++;
      if (process.argv[2] === "print" && width === 60 && /^(1200 ms|ended \+(0|2000) ms)$/.test(label)) console.log(`${ending.name}, ${label}:\n${lines.join("\n")}\n`);
      for (const line of lines) if (visibleWidth(line) > width) problems.push(`${id} ${label}: a line is ${visibleWidth(line)} wide`);
      const top = lines.find((line) => plain(line).trimStart().startsWith("╭─"));
      const bottom = lines.find((line) => plain(line).trimStart().startsWith("╰─"));
      if (!top || !bottom) return problems.push(`${id} ${label}: no box drawn: ${JSON.stringify(lines.map(plain))}`);
      const title = borderText(top);
      if (/running|done|failed|exit|\d(ms|s)\b/.test(title)) problems.push(`${id} ${label}: the title says more than the tool: ${JSON.stringify(title)}`);
      const said = borderText(bottom);
      // Room inside the border: the box's width less "╰─", "─╯" and a space each side. A cut ends in "…".
      const room = visibleWidth(plain(bottom).trim()) - 6;
      const want = expect.length <= room ? expect : expect.slice(0, Math.max(0, room - 1));
      if (!said.startsWith(want)) problems.push(`${id} ${label}: the bottom border reads ${JSON.stringify(said)}, not ${JSON.stringify(expect)} first`);
    };
    for (let ms = 0; ms < ending.ranMs; ms += 100) {
      clock = start + ms;
      view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
      renderer.renderResult({ content: [{ type: "text", text: "compiling" }] }, { expanded: true, isPartial: true }, theme, context);
      // The box opens on a click on the drawn row, as a reader opens it.
      if (ms === 0) {
        view.render(width);
        view.handleMouse?.({ type: "click", button: "left", y: 0, x: 5 });
      }
      const seconds = Math.floor(ms / 1000);
      at(`${ms} ms`, view.render(width), `running ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
    }
    clock = start + ending.ranMs;
    emit("tool_execution_end", { toolCallId: id, isError: ending.isError });
    view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
    renderer.renderResult({ content: [{ type: "text", text: ending.output }] }, { expanded: true, isPartial: false }, theme, { ...context, isError: ending.isError, durationMs: ending.ranMs });
    const inks: string[] = [];
    for (const after of [0, 400, 2_000]) {
      clock = start + ending.ranMs + after;
      view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
      const lines = view.render(width);
      at(`ended +${after} ms`, lines, ending.expect);
      inks.push(/(\x1b\[[0-9;:]*m)(?:exit|failed)/.exec(lines.join("\n"))?.[1] ?? "");
    }
    const printed = /\d+ lines?/.exec(borderText(view.render(width).findLast((line) => plain(line).trimStart().startsWith("╰─")) ?? ""))?.[0] ?? "";
    if (width >= 60 && ending.lines !== undefined && printed !== ending.lines) problems.push(`${id}: the border says ${JSON.stringify(printed)} were printed, not ${JSON.stringify(ending.lines)}`);
    // The ending lands bright with the finish settle, then rests in its own colour.
    if (width >= 40 && inks[0] === inks[2]) problems.push(`${id}: the ending does not land: ${JSON.stringify(inks)}`);
  }
}
// A call pi ends without a duration, as one refused at a confirm prompt: its row in an opened group shows the time it took.
applyRowSettings({ ...rowOptions(), groupCommands: true });
content = [...content, { type: "text", text: "between" }, ...["p", "q"].map((id) => ({ type: "toolCall", id, name: "bash", arguments: { command: `make ${id}` } }))];
emit("message_update", { message: { role: "assistant", content } });
const inGroup = (id: string) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} });
const [group] = ["p", "q"].map((id) => resolve("bash").renderCall({ command: `make ${id}` }, theme, inGroup(id)));
for (const id of ["p", "q"]) emit("tool_execution_start", { toolCallId: id });
clock += 7_000;
for (const [id, durationMs] of [["p", 7_000], ["q", undefined]] as const) {
  emit("tool_execution_end", { toolCallId: id, isError: id === "q" });
  resolve("bash").renderResult({ content: [{ type: "text", text: "Blocked by user" }] }, { expanded: false, isPartial: false }, theme, { ...inGroup(id), isError: id === "q", durationMs });
}
clock += 3_000;
group.render(100);
group.handleMouse?.({ type: "click", button: "left", y: 0, x: 5 });
const blocked = group.render(100).map(plain).find((line) => line.includes("make q")) ?? "";
if (!/7\.0s\s*$/.test(blocked)) problems.push(`a refused call's row in an opened group shows no time: ${JSON.stringify(blocked)}`);
emit("session_shutdown", {});
if (problems.length) {
  console.log(`FAIL: ${problems.length} problems in ${frames} frames`);
  for (const p of problems.slice(0, 12)) console.log(`  ${p}`);
  process.exit(1);
}
console.log(`ok · ${frames} frames of an opened bash box at widths ${WIDTHS[0]}-${WIDTHS.at(-1)}: "running m:ss" by the second, then exit 0, exit 2 or failed with the time, first on the bottom border; the title names only the tool`);
process.exit(0);

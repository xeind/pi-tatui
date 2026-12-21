// Check: an opened bash box colours the output of a command that prints one file unchanged
// (`cat a.ts`, `head -n 40 src/a.ts`, `tail -20 a.ts`, `sed -n '10,80p' a.py`) as that file's
// code, the way a read box does. `cat -n`, pipes, redirects, `&&` and `;` chains, several files,
// globs and files of no known language keep the plain output colours. No line is wider than its
// width at any width from 8 to 160.
// A real bash row through the extension, in the nightingale theme.
// Usage, from this folder: node --import ./register.mjs check_printed_file_colours.ts [print]
// With print, it also prints each 60-column box.
import { PI_THEME } from "./pi-release.mjs";
import { highlightCode, initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { rowTheme } from "../../compact-tool-rows/drawing.ts";

// Pi's live theme is not a public export, so it is read from the installed release.
const { theme: piTheme } = await import(PI_THEME);
initTheme("nightingale");
const theme = rowTheme(piTheme);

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

const TS = "const answer = 42;";
const PY = "def answer():";
const RS = "fn main() {}";
/** The style highlightCode puts on the first word of `code`: what a coloured box shows before it. */
const keywordInk = (code: string, language: string) => {
  const line = highlightCode(code, language)[0];
  const at = line.indexOf(code.split(" ")[0]);
  return /(\x1b\[[0-9;:]*m)+$/.exec(line.slice(0, at))?.[0] ?? "";
};
const INK = { ts: keywordInk(TS, "typescript"), py: keywordInk(PY, "python"), rs: keywordInk(RS, "rust") };
type Case = { command: string; output: string; ink: string; coloured: boolean };
const CASES: Case[] = [
  { command: "cat src/a.ts", output: TS, ink: INK.ts, coloured: true },
  { command: "head -n 40 src/a.ts", output: TS, ink: INK.ts, coloured: true },
  { command: "head -40 src/a.ts", output: TS, ink: INK.ts, coloured: true },
  { command: "tail -n +5 src/a.ts", output: TS, ink: INK.ts, coloured: true },
  { command: "sed -n '10,80p' a.py", output: PY, ink: INK.py, coloured: true },
  { command: "sed -n '10,$p' a.py", output: PY, ink: INK.py, coloured: true },
  { command: "cat 'src/main.rs'", output: RS, ink: INK.rs, coloured: true },
  { command: "cat -n x.rs", output: RS, ink: INK.rs, coloured: false },
  { command: "cat src/a.ts | head", output: TS, ink: INK.ts, coloured: false },
  { command: "head -n 40 src/a.ts > b.ts", output: TS, ink: INK.ts, coloured: false },
  { command: "cd src && cat a.ts", output: TS, ink: INK.ts, coloured: false },
  { command: "cat a.ts; ls", output: TS, ink: INK.ts, coloured: false },
  { command: "cat a.ts b.ts", output: TS, ink: INK.ts, coloured: false },
  { command: "cat src/*.ts", output: TS, ink: INK.ts, coloured: false },
  { command: "sed 's/a/b/' a.py", output: PY, ink: INK.py, coloured: false },
  { command: "cat notes.unknownext", output: TS, ink: INK.ts, coloured: false },
];
const WIDTHS = Array.from({ length: 153 }, (_, i) => 8 + i);
/** From this width the box is tall and wide enough to show the first output line whole. */
const SHOWN_FROM = 60;

const problems: string[] = [];
let frames = 0;
let content: unknown[] = [];
for (const [index, item] of CASES.entries()) {
  if (!INK.ts || !INK.py || !INK.rs) {
    problems.push(`highlightCode gave no keyword style: ${JSON.stringify(INK)}`);
    break;
  }
  for (const width of WIDTHS) {
    const id = `case-${index}-${width}`;
    const args = { command: item.command };
    content = [...content, { type: "text", text: "between" }, { type: "toolCall", id, name: "bash", arguments: args }];
    emit("message_update", { message: { role: "assistant", content } });
    const context = { toolCallId: id, expanded: true, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
    const renderer = resolve("bash");
    let view = renderer.renderCall(args, theme, context);
    emit("tool_execution_start", { toolCallId: id });
    view.render(width);
    // The box opens on a click on the drawn row, as a reader opens it.
    view.handleMouse?.({ type: "click", button: "left", y: 0, x: 5 });
    emit("tool_execution_end", { toolCallId: id, isError: false });
    view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
    renderer.renderResult({ content: [{ type: "text", text: `${item.output}\n` }] }, { expanded: true, isPartial: false }, theme, { ...context, durationMs: 100 });
    const lines = view.render(width);
    frames++;
    if (process.argv[2] === "print" && width === SHOWN_FROM) console.log(`${item.command}:\n${lines.join("\n")}\n`);
    for (const line of lines) if (visibleWidth(line) > width) problems.push(`${id} ${JSON.stringify(item.command)}: a line is ${visibleWidth(line)} wide`);
    if (width < SHOWN_FROM) continue;
    const joined = lines.join("\n");
    if (!lines.some((line) => plain(line).includes(item.output))) problems.push(`${id} ${JSON.stringify(item.command)}: the output is not in view`);
    const word = item.output.split(" ")[0];
    const coloured = joined.includes(item.ink + word);
    if (coloured !== item.coloured) problems.push(`${id} ${JSON.stringify(item.command)}: the output is ${coloured ? "coloured as code" : "plain"}, want ${item.coloured ? "code" : "plain"}`);
  }
}
emit("session_shutdown", {});
if (problems.length) {
  console.log(`FAIL: ${problems.length} problems in ${frames} frames`);
  for (const p of problems.slice(0, 12)) console.log(`  ${p}`);
  process.exit(1);
}
const shown = CASES.filter((item) => item.coloured).length;
console.log(`ok · ${frames} frames of opened bash boxes at widths ${WIDTHS[0]}-${WIDTHS.at(-1)}: ${shown} single-file cat, head, tail and sed -n commands coloured as code; ${CASES.length - shown} others plain`);
process.exit(0);

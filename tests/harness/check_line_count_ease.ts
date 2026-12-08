// A running command prints three lines on a fake clock, with rows.output set to "count". Its
// "· 3 lines" stays lit while output comes, then eases to dim over 200 ms once LINE_COUNT_LIT_MS has
// passed without output, instead of snapping. Checks the count's colour at 1400 ms (lit), 1600 ms
// (between lit and dim) and from 1750 ms (dim), and that the row keeps its width. Exits 1 on failure.
// Run, from this folder: node --import ./register.mjs check_line_count_ease.ts [--print]
import { homedir } from "node:os";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings, rowOptions } from "../../compact-tool-rows/drawing.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
initTheme("nightingale");
let clock = 11_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");
const WIDTH = 100;

const tick = () => drawFrames((globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames, Date.now());
type View = { render(width: number): string[] };
type Renderer = { renderCall(args: unknown, theme: unknown, context: unknown): View; renderResult(result: unknown, options: unknown, theme: unknown, context: unknown): View };
const handlers = new Map<string, ((event: unknown, ctx: unknown) => void)[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
extension({
  on: (name: string, fn: (event: unknown, ctx: unknown) => void) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: (tool: string, next: () => unknown) => unknown) => resolvers.push(fn),
} as never);
const ctx = { hasUI: true, ui: { onTerminalInput: () => () => {}, setWidget: () => {} }, sessionManager: { getBranch: () => [] } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
applyRowSettings({ ...rowOptions(), output: "count" });
const renderer = resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver("bash", next), () => undefined)() as Renderer;

/** The text colour in force at the first `text` of a line; "absent" when the line lacks it. */
function codesAt(line: string, text: string): string {
  if (!line.includes(text)) return "absent";
  let fg = "default";
  for (const [, code] of line.slice(0, line.indexOf(text)).matchAll(/\x1b\[([0-9;]*)m/g)) {
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      if (params[i] === "38") {
        fg = params.slice(i, i + (params[i + 1] === "2" ? 5 : 3)).join(";");
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (params[i] === "48") i += params[i + 1] === "2" ? 4 : 2;
      else if (params[i] === "39" || params[i] === "0") fg = "default";
    }
  }
  return fg;
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const DIM = codesAt(theme.fg("dim", "x"), "x");

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` · ${detail}`}`);
  if (!ok) failures++;
}

const id = "count";
const args = { command: "make all" };
const content = [{ type: "toolCall", id, name: "bash", arguments: args }];
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content } });
emit("message_end", { message: { role: "assistant", content } });
let view: View | undefined;
let resultView: View | undefined;
const context = (last: unknown) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, durationMs: undefined, lastComponent: last, invalidate: () => {
  view = renderer.renderCall(args, theme, context(view));
} });
view = renderer.renderCall(args, theme, context(view));
emit("tool_execution_start", { toolCallId: id, toolName: "bash", args });
const row = () => (view?.render(WIDTH) ?? []).find((line) => plain(line).includes("make")) ?? "";
const output = ["cc -c a.c", "cc -c b.c", "cc -o app a.o b.o"];
for (let line = 1; line <= output.length; line++) {
  clock += 300;
  resultView = renderer.renderResult({ content: [{ type: "text", text: output.slice(0, line).join("\n") }] }, { expanded: false, isPartial: true }, theme, context(resultView));
  tick();
  row();
}
const lastOutputAt = clock;

const frames: { after: number; line: string }[] = [];
for (let after = 0; after <= 2_000; after += 10) {
  clock = lastOutputAt + after;
  tick();
  frames.push({ after, line: row() });
}
const colourAt = (after: number) => codesAt(frames.find((frame) => frame.after === after)?.line ?? "", "3 lines");
if (print) for (const after of [1400, 1500, 1550, 1600, 1650, 1700, 1750, 1800]) console.log(`${after} ms: ${colourAt(after)}  ${plain(frames.find((frame) => frame.after === after)?.line ?? "")}`);
const lit = colourAt(1_400);
check("count is lit 1400 ms after the last output", lit !== "absent" && lit !== DIM, lit);
check("count is between lit and dim at 1600 ms", ![lit, DIM, "absent"].includes(colourAt(1_600)), colourAt(1_600));
const late = frames.filter(({ after }) => after >= 1_750 && after <= 2_000 && codesAt(frames.find((f) => f.after === after)?.line ?? "", "3 lines") !== DIM);
check("count is dim from 1750 ms", late.length === 0, late.map(({ after }) => `${after}:${colourAt(after)}`).join(" "));
const widths = new Set(frames.filter(({ after }) => after <= 2_000).map(({ line }) => visibleWidth(line)));
check("the row keeps its width", widths.size === 1, [...widths].join(","));

console.log(failures ? `${failures} line count ease checks failed` : "line count ease checks passed");
process.exit(failures ? 1 : 0);

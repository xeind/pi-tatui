// A quick command finishes on a fake clock before it was ever drawn, and the characters of its line
// that land lit (its verb, in the default quiet finish) settle one after another, left to right. Checks, from a frame every 10 ms: at 20 ms more than one character of the
// text is lit; while they settle, a frame shows the first lit character at rest and the last still
// lit; by 300 ms every lit character of the text is at rest; every frame keeps its width. Then times
// the line's render during the settle (p95 under 8 ms). Exits 1 on any failure.
// Run, from this folder: node --import ./register.mjs check_stagger_settle.ts [--print]
import { homedir } from "node:os";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
initTheme("nightingale");
let clock = 9_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");
const WIDTH = 100;
/** The glyph and the space after it; the text starts after these columns. */
const TEXT_FROM = 4;

const tick = () => drawFrames((globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames, Date.now());
type View = { render(width: number): string[]; invalidate(): void };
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
const renderer = resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver("bash", next), () => undefined)() as Renderer;

/** The foreground in force at each visible character of a line. */
function charColours(line: string): string[] {
  const colours: string[] = [];
  let fg = "default";
  for (const [, code, text] of line.matchAll(/\x1b\[([0-9;]*)m|([^\x1b]+)/g)) {
    if (text !== undefined) {
      for (const _ of text) colours.push(fg);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      if (params[i] === "38") {
        fg = params.slice(i, i + (params[i + 1] === "2" ? 5 : 3)).join(";");
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (params[i] === "48") i += params[i + 1] === "2" ? 4 : 2;
      else if (params[i] === "39" || params[i] === "0") fg = "default";
    }
  }
  return colours;
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` · ${detail}`}`);
  if (!ok) failures++;
}

const id = "stagger";
const args = { command: "npm run build --workspace packages/site" };
const content = [{ type: "toolCall", id, name: "bash", arguments: args }];
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content } });
emit("message_end", { message: { role: "assistant", content } });
let result: unknown;
let view: View | undefined;
let resultView: View | undefined;
const context = (last: unknown) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, durationMs: result ? 1200 : undefined, lastComponent: last, invalidate: () => update() });
const update = () => {
  view = renderer.renderCall(args, theme, context(view));
  if (result) resultView = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context(resultView));
};
update();
emit("tool_execution_start", { toolCallId: id, toolName: "bash", args });
const row = () => [...(view?.render(WIDTH) ?? []), ...(resultView?.render(WIDTH) ?? [])].find((line) => plain(line).includes("npm")) ?? "";
// A quick call is never drawn while it runs, so its line lands with its verb lit (default quiet finish).
clock += 400;
result = { content: [{ type: "text", text: "built in 1.2s" }] };
update();
emit("tool_execution_end", { toolCallId: id, isError: false });
const endedAt = clock;

const frames: { after: number; line: string; colours: string[] }[] = [];
for (let after = 0; after <= 800; after += 10) {
  clock = endedAt + after;
  tick();
  const line = row();
  frames.push({ after, line, colours: charColours(line) });
}
const rest = frames[frames.length - 1].colours;
const at = (after: number) => frames.find((frame) => frame.after === after) ?? frames[0];
const litAt = (after: number) => at(after).colours.flatMap((colour, index) => (index >= TEXT_FROM && colour !== rest[index] ? [index] : []));
const lit = litAt(20);
if (print) {
  console.log(`rest:   ${plain(at(800).line)}`);
  for (const after of [20, 60, 100, 140, 180, 220, 260, 300]) console.log(`${String(after).padStart(3)} ms: ${[...plain(at(after).line)].map((char, index) => (litAt(after).includes(index) ? "^" : " ")).join("").trimEnd()}`);
}
check("more than one character of the text lands at 20 ms", lit.length > 1, `${lit.length} lit`);
const drains = frames.some(({ after }) => after > 20 && after < 300 && !litAt(after).includes(lit[0]) && litAt(after).includes(lit[lit.length - 1]));
check("the first lit character rests while the last is still lit", drains, "never seen");
const late = frames.filter(({ after }) => after >= 300 && lit.some((index) => litAt(after).includes(index)));
check("every lit character of the text is at rest by 300 ms", late.length === 0, late.map(({ after }) => after).join(","));
check("every frame keeps its width", new Set(frames.map(({ line }) => visibleWidth(line))).size === 1, [...new Set(frames.map(({ line }) => visibleWidth(line)))].join(","));

const times: number[] = [];
for (let frame = 0; frame < 1_000; frame++) {
  clock = endedAt + (frame % 30) * 10;
  tick();
  view?.invalidate();
  const begin = performance.now();
  view?.render(WIDTH);
  times.push(performance.now() - begin);
}
times.sort((a, b) => a - b);
const p95 = times[Math.floor(times.length * 0.95)];
check(`frame cost p95 ${p95.toFixed(3)} ms < 8 ms`, p95 < 8, `${p95.toFixed(3)} ms`);

console.log(failures ? `${failures} stagger settle checks failed` : "stagger settle checks passed");
process.exit(failures ? 1 : 0);

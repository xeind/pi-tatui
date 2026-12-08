// A command fails on a fake clock: its "└ why" line rises from dim to the error colour in 200 ms
// and then holds. Checks the line's colour at 20 ms (not yet error) and from 250 ms (error), that
// every frame keeps the same rows and widths, and that a failure restored with a session (never seen
// to end) is error from its first frame. Exits 1 on any failure.
// Run, from this folder: node --import ./register.mjs check_failure_arrival.ts [--print]
import { homedir } from "node:os";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

/** One tick of the shared frame clock at the fake time: the redraws pi would get now. */
const tick = () => drawFrames((globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames, Date.now());

const { initTheme, theme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
initTheme("nightingale");
let clock = 7_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");
const WIDTH = 100;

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
const resolve = (tool: string) => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => undefined)() as Renderer;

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
const ERROR = codesAt(theme.fg("error", "x"), "x");

let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` · ${detail}`}`);
  if (!ok) failures++;
}

/** One bash call: returns how to draw it and how to fail it. `live` calls are seen to start. */
function call(id: string, live: boolean) {
  const args = { command: `npm run check-${id}` };
  const content = [{ type: "toolCall", id, name: "bash", arguments: args }];
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message: { role: "assistant", content } });
  emit("message_end", { message: { role: "assistant", content } });
  const renderer = resolve("bash");
  let isError = false;
  let result: unknown;
  let view: View | undefined;
  let resultView: View | undefined;
  const context = (last: unknown) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError, durationMs: result ? 1200 : undefined, lastComponent: last, invalidate: () => update() });
  const update = () => {
    view = renderer.renderCall(args, theme, context(view));
    if (result) resultView = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context(resultView));
  };
  update();
  if (live) emit("tool_execution_start", { toolCallId: id, toolName: "bash", args });
  return {
    fail() {
      result = { content: [{ type: "text", text: `npm ERR! missing script: check-${id}` }] };
      isError = true;
      update();
      emit("tool_execution_end", { toolCallId: id, isError: true });
    },
    draw: () => [...(view?.render(WIDTH) ?? []), ...(resultView?.render(WIDTH) ?? [])],
  };
}

const whyLine = (rows: string[], id = "live") => rows.find((row) => plain(row).includes("└") && plain(row).includes(`check-${id}`)) ?? "";

const first = call("live", true);
{
  const live = first;
  clock += 3_000;
  live.fail();
  const failedAt = clock;
  const shapes = new Set<string>();
  const colours: [number, string][] = [];
  for (let after = 0; after <= 700; after += 10) {
    clock = failedAt + after;
    tick();
    const rows = live.draw();
    shapes.add(rows.map((row) => visibleWidth(row)).join(","));
    colours.push([after, codesAt(whyLine(rows), "└")]);
    if (print && after % 50 === 0) console.log(`${after} ms: ${codesAt(whyLine(rows), "└")} ${plain(whyLine(rows))}`);
  }
  const at = (ms: number) => colours.find(([after]) => after === ms)?.[1] ?? "absent";
  check("why line is there from the first frame", at(0) !== "absent", at(0));
  check("why line is not yet the error colour at 20 ms", at(20) !== ERROR && at(20) !== "absent", at(20));
  check("why line is the error colour from 250 ms", colours.filter(([after]) => after >= 250).every(([, colour]) => colour === ERROR), colours.filter(([after, colour]) => after >= 250 && colour !== ERROR).map(([after, colour]) => `${after}:${colour}`).join(" "));
  check("why line rises through more than two colours", new Set(colours.filter(([after]) => after < 250).map(([, colour]) => colour)).size > 2, [...new Set(colours.map(([, c]) => c))].join(" "));
  check("every frame keeps the same rows and widths", shapes.size === 1, [...shapes].join(" | "));
}

{
  const restored = call("restored", false);
  restored.fail();
  // A call in the same run may be drawn by the run's first view, so both views are searched.
  const colour = codesAt(whyLine([...first.draw(), ...restored.draw()], "restored"), "└");
  check("a failure never seen to end is the error colour at once", colour === ERROR, colour);
}

console.log(failures ? `${failures} failure arrival checks failed` : "failure arrival checks passed");
process.exit(failures ? 1 : 0);

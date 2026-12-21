// "motion" on a busy running row: a command that prints a line every 250 ms, drawn for 10 s on a fake
// clock, once per motion. The shared frame clock's interval is caught, so every tick is counted.
//   - full: the clock ticks every 40 ms and the wave and sweep move (proves the measure sees motion);
//   - reduced: the wave and sweep never move, the clock ticks at most once a second, the timer still changes;
//   - off: the clock never ticks, the wave and sweep never move, and the timer still changes on the
//     redraws pi makes for new output;
//   - reduced and off: a row that ends is drawn finished at once, with no landing.
// Usage, from this folder: node --import ./register.mjs check_motion.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

const agentDir = mkdtempSync(join(tmpdir(), "check-motion-"));
process.env.PI_CODING_AGENT_DIR = agentDir;

// The frame clock's interval runs on the fake clock below, so 10 s take no real time.
type Interval = { fn: () => void; ms: number; next: number };
const intervals = new Set<Interval>();
let clock = 1_800_000_000_000;
Date.now = () => clock;
globalThis.setInterval = ((fn: () => void, ms: number) => {
  const interval = { fn, ms, next: clock + ms };
  intervals.add(interval);
  return interval;
}) as never;
globalThis.clearInterval = ((interval: Interval) => intervals.delete(interval)) as never;

const { default: extension } = await import("../../compact-tool-rows/index.ts");
const { rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { setMotion, FRAME_MS, REDUCED_FRAME_MS } = await import("../../tui-bridge/frame-clock.ts");
const { getThemeByName } = await import(PI_THEME);

const piTheme = getThemeByName("dark");
const theme = rowTheme(piTheme);
const handlers = new Map<string, Function[]>();
const resolvers: Function[] = [];
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerMessageRenderer: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: Function) => resolvers.push(fn),
};
extension(pi as never);
const ctx = { hasUI: true, cwd: "/tmp", ui: { theme: piTheme, onTerminalInput: () => () => {}, setWidget: () => {}, notify: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");
const TIMER = /(\d+m \d{2}s|\d+(?:\.\d)?s)\s*$/;
const WIDTH = 100;
const RUN_MS = 10_000;
const failures: string[] = [];

/**
 * Each visible character of the row before the gap and timer at its right, with the codes in force
 * where it is drawn: what a wave or a sweep changes. Codes that style nothing are not seen.
 */
function motionPart(line: string): string {
  const timer = /\s*(\d+m \d{2}s|\d+(?:\.\d)?s)\s*$/.exec(plain(line));
  const keep = timer ? [...plain(line)].length - [...timer[0]].length : Number.POSITIVE_INFINITY;
  const cells: string[] = [];
  let codes = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07)/)) {
    if (part.startsWith("\x1b")) codes = part === "\x1b[0m" ? "" : codes + part;
    else for (const char of part) if (cells.length < keep) cells.push(`${codes}${char}`);
  }
  return cells.join("|");
}

type Run = { ticks: number; motionChanges: number; timerChanges: number; finishFrames: number };

function run(motion: "full" | "reduced" | "off", index: number): Run {
  setMotion(motion);
  const id = `m${index}`;
  const args = { command: `make build${index}` };
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message: { role: "assistant", content: [{ type: "text", text: id }, { type: "toolCall", id, name: "bash", arguments: args }] } });
  // A tick invalidates the row; pi then draws it. Here the draw is noted and done after the tick.
  let wantsDraw = true;
  const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => (wantsDraw = true) };
  const view: { render(width: number): string[]; invalidate(): void } = resolve("bash").renderCall(args, theme, context);
  emit("tool_execution_start", { toolCallId: id });
  const start = clock;
  const output: string[] = [];
  let ticks = 0;
  const drawn: string[] = [];
  for (let ms = 0; ms <= RUN_MS; ms += 10) {
    clock = start + ms;
    for (const interval of [...intervals]) {
      while (intervals.has(interval) && interval.next <= clock) {
        interval.next += interval.ms;
        ticks++;
        interval.fn();
      }
    }
    if (ms > 0 && ms % 250 === 0) {
      output.push(`compiling unit ${ms / 250}`);
      resolve("bash").renderResult({ content: [{ type: "text", text: output.join("\n") }] }, { expanded: false, isPartial: true }, theme, context);
      // New output: pi draws the row again, whatever the motion.
      wantsDraw = true;
    }
    if (!wantsDraw) continue;
    wantsDraw = false;
    view.invalidate();
    drawn.push(view.render(WIDTH)[0] ?? "");
  }
  const motionChanges = drawn.filter((line, i) => i > 0 && motionPart(line) !== motionPart(drawn[i - 1])).length;
  const timers = drawn.map((line) => TIMER.exec(plain(line))?.[1] ?? "");
  const timerChanges = timers.filter((timer, i) => i > 0 && timer !== timers[i - 1]).length;
  // The end: the row drawn as it lands and 1 s later.
  resolve("bash").renderResult({ content: [{ type: "text", text: output.join("\n") }] }, { expanded: false, isPartial: false }, theme, { ...context, durationMs: RUN_MS });
  emit("tool_execution_end", { toolCallId: id });
  const finish = new Set<string>();
  for (const after of [0, 40, 120, 300, 1_000]) {
    clock = start + RUN_MS + 10 + after;
    view.invalidate();
    finish.add(view.render(WIDTH)[0] ?? "");
  }
  clock = start + RUN_MS + 5_000;
  for (const interval of [...intervals]) interval.fn();
  return { ticks, motionChanges, timerChanges, finishFrames: finish.size };
}

const results = { full: run("full", 0), reduced: run("reduced", 1), off: run("off", 2) };
setMotion("full");
const { full, reduced, off } = results;
if (full.motionChanges < 10) failures.push(`full: the wave and sweep changed only ${full.motionChanges} times, so the measure sees no motion`);
if (full.ticks < RUN_MS / FRAME_MS / 2) failures.push(`full: the clock ticked ${full.ticks} times in 10 s`);
for (const [name, result] of [["reduced", reduced], ["off", off]] as const) {
  if (result.motionChanges !== 0) failures.push(`${name}: the wave or sweep moved ${result.motionChanges} times in 10 s`);
  if (result.timerChanges < 9) failures.push(`${name}: the timer changed only ${result.timerChanges} times in 10 s`);
  if (result.finishFrames !== 1) failures.push(`${name}: the finished row took ${result.finishFrames} different frames in its first second, not 1`);
}
if (reduced.ticks > RUN_MS / REDUCED_FRAME_MS + 1) failures.push(`reduced: the clock ticked ${reduced.ticks} times in 10 s, more than once a second`);
if (off.ticks !== 0) failures.push(`off: the clock ticked ${off.ticks} times in 10 s`);
rmSync(agentDir, { recursive: true, force: true });

console.log(Object.entries(results).map(([name, r]) => `${name}: ${r.ticks} ticks, wave/sweep moved ${r.motionChanges}×, timer changed ${r.timerChanges}×, finish in ${r.finishFrames} frame(s)`).join("\n"));
if (failures.length) {
  console.log(`FAIL: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("ok · reduced and off: 0 wave/sweep frames over 10 s of a busy row while its timer changes; reduced ticks at most 1/s, off never; finished rows land at once");
process.exit(0);

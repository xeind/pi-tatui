// Check T3 (option 2, "only news lands") on a real running row: `npm test` with a usual duration of
// 40 s, on a fake clock, drawn every 10 ms for 90 s at 40, 74 and 120 columns, in the built-in dark
// theme (RGB colours) and system theme (palette colours, a faint grey, the terminal's default colour). A test passes every
// second and two fail, so the counts change while the timer ticks.
//   - The timer is one colour, and it holds still between changes: a tick changes digits, never colour.
//   - It changes colour only at the usual duration (to warning) and at twice it (to error), easing for
//     at most 280 ms, then exactly the theme's colour.
//   - A count that changes lands: its changed digits start in another colour and are back to the
//     count's own colour by 280 ms; the count's other characters never change colour.
//   - The timer's right edge never moves, and no line is wider than its width.
// Usage, from this folder: node --import ./register.mjs check_timer_counts.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PI_THEME } from "./pi-release.mjs";

// pi computes its paths from PI_CODING_AGENT_DIR when its modules load: fixtures first, then imports.
const agentDir = mkdtempSync(join(tmpdir(), "check-timer-counts-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const USUAL_MS = 40_000;
// Each run records its own duration when it ends, so each run gets a command of its own.
const RUNS = 6;
const commandOf = (run: number) => `npm test -- run${run}`;
writeFileSync(join(agentDir, "pi-tatui-durations.json"), JSON.stringify(Object.fromEntries(Array.from({ length: RUNS }, (_, run) => [commandOf(run), [USUAL_MS, USUAL_MS, USUAL_MS]]))));

const { default: extension } = await import("../../compact-tool-rows/index.ts");
const { rowTheme } = await import("../../compact-tool-rows/drawing.ts");
// initTheme and theme from one module, so the theme the rows draw with is the one set up.
const { getThemeByName } = await import(PI_THEME);

const EASE_LIMIT_MS = 280;
const RUN_MS = 90_000;
const failures: { kind: string; message: string }[] = [];
const fail = (kind: string, message: string) => failures.push({ kind, message });

/** The text colour in force at each visible character. */
function inks(line: string): string[] {
  const out: string[] = [];
  let fg = "default";
  let faint = false;
  for (const part of line.split(/(\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07)/)) {
    if (part.startsWith("\x1b]")) continue;
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part)?.[1];
    if (code === undefined) {
      for (const _ of part) out.push(`${fg}${faint ? " faint" : ""}`);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "0" || p === "") (fg = "default"), (faint = false);
      else if (p === "2") faint = true;
      else if (p === "22") faint = false;
      else if (p === "39") fg = "default";
      else if (p === "38") {
        fg = params[i + 1] === "2" ? params.slice(i + 2, i + 5).join(",") : `idx${params[i + 2]}`;
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (p === "48") i += params[i + 1] === "2" ? 4 : 2;
    }
  }
  return out;
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");

let clock = 1_800_000_000_000;
Date.now = () => clock;
let piTheme = getThemeByName("dark");
let theme = rowTheme(piTheme);
const tokenInk = (token: string) => inks(theme.fg(token as never, "x"))[0];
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
const ctx = { hasUI: true, cwd: "/tmp", ui: { get theme() { return piTheme; }, onTerminalInput: () => () => {}, setWidget: () => {}, notify: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

type Frame = { ms: number; line: string };
/** One run of the row, drawn every 10 ms at `width`. */
function record(width: number, run: number): Frame[] {
  const id = `t${run}`;
  const args = { command: commandOf(run) };
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message: { role: "assistant", content: [{ type: "text", text: id }, { type: "toolCall", id, name: "bash", arguments: args }] } });
  const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const view: { render(width: number): string[]; invalidate(): void } = resolve("bash").renderCall(args, theme, context);
  emit("tool_execution_start", { toolCallId: id });
  const start = clock;
  const output: string[] = [];
  const frames: Frame[] = [];
  for (let ms = 0; ms <= RUN_MS; ms += 10) {
    clock = start + ms;
    // A test passes every second; two fail, at 20.5 s and 50.5 s.
    if (ms > 0 && ms % 1_000 === 0) output.push(`✓ test ${ms / 1_000}`);
    if (ms === 20_500 || ms === 50_500) output.push(`✗ test at ${ms} ms`);
    if ((ms > 0 && ms % 1_000 === 0) || ms === 20_500 || ms === 50_500) {
      resolve("bash").renderResult({ content: [{ type: "text", text: output.join("\n") }] }, { expanded: false, isPartial: true }, theme, context);
    }
    view.invalidate();
    frames.push({ ms, line: view.render(width)[0] ?? "" });
  }
  resolve("bash").renderResult({ content: [{ type: "text", text: output.join("\n") }] }, { expanded: false, isPartial: false }, theme, { ...context, durationMs: RUN_MS });
  emit("tool_execution_end", { toolCallId: id });
  return frames;
}

const TIMER = /(\d+m \d{2}s|\d+(?:\.\d)?s)\s*$/;
const COUNTS = /✓ (\d+)  ✗ (\d+)/;
const steps = [USUAL_MS, 2 * USUAL_MS];
let checkedTicks = 0;
let checkedLandings = 0;

for (const [index, [name, width]] of ["dark", "system"].flatMap((name) => [40, 74, 120].map((width) => [name, width] as const)).entries()) {
  piTheme = getThemeByName(name);
  theme = rowTheme(piTheme);
  const restInk = ["dim", "warning", "error"].map(tokenInk);
  const frames = record(width, index);
  const where = (ms: number) => `${name} ${width} cols at ${ms} ms`;
  let rightEdge: number | undefined;
  let previous: { timer: string[]; text: string } | undefined;
  const countsSeen: { ms: number; text: string; at: number; inks: string[] }[] = [];
  for (const { ms, line } of frames) {
    const text = plain(line);
    const ink = inks(line);
    if ([...text].length > width) fail("line too wide", `${where(ms)}: a line of ${[...text].length}`);
    const timer = TIMER.exec(text);
    if (timer) {
      const chars = [...text];
      const end = chars.length - (timer[0].length - timer[1].length);
      const begin = end - [...timer[1]].length;
      if (rightEdge === undefined) rightEdge = end;
      else if (end !== rightEdge) fail("timer moved", `${where(ms)}: the timer's right edge moved from ${rightEdge} to ${end}`);
      const timerInk = ink.slice(begin, end);
      if (new Set(timerInk).size > 1) fail("timer in two colours", `${where(ms)}: the timer has more than one colour: ${[...new Set(timerInk)].join(" / ")}`);
      const since = steps.filter((step) => ms >= step).map((step) => ms - step).pop();
      const tier = steps.filter((step) => ms >= step).length;
      const easing = since !== undefined && since < EASE_LIMIT_MS;
      if (!easing && timerInk[0] !== restInk[tier]) fail(`timer not ${["dim", "warning", "error"][tier]}`, `${where(ms)}: the timer is ${timerInk[0]}, not the theme's ${["dim", "warning", "error"][tier]} ${restInk[tier]}`);
      if (previous && !easing && previous.timer[0] !== timerInk[0]) fail("timer moved between changes", `${where(ms)}: the timer changed colour between changes (${previous.timer[0]} to ${timerInk[0]})`);
      if (previous && previous.text !== timer[1]) checkedTicks++;
      previous = { timer: timerInk, text: timer[1] };
    }
    const counts = COUNTS.exec(text);
    if (counts) {
      const at = [...text.slice(0, counts.index)].length;
      countsSeen.push({ ms, text: counts[0], at, inks: ink.slice(at, at + [...counts[0]].length) });
    }
  }
  // Landings: each change of the counts against the counts 300 ms later, when they have not changed again.
  for (let i = 1; i < countsSeen.length; i++) {
    const [before, now] = [countsSeen[i - 1], countsSeen[i]];
    if (before.text === now.text) continue;
    const rest = countsSeen.find((c) => c.ms >= now.ms + 300);
    if (!rest || rest.text !== now.text) continue;
    const settled = countsSeen.find((c) => c.ms >= now.ms + EASE_LIMIT_MS);
    const old = [...before.text];
    const next = [...now.text];
    let start = 0;
    while (start < old.length && start < next.length && old[start] === next[start]) start++;
    checkedLandings++;
    if (now.inks.slice(start).every((ink, j) => ink === rest.inks[start + j])) fail("count did not land", `${where(now.ms)}: "${before.text}" became "${now.text}" without landing`);
    if (now.inks.slice(0, start).some((ink, j) => ink !== rest.inks[j])) fail("still count characters moved", `${where(now.ms)}: characters of the count that did not change, changed colour`);
    if (settled && settled.inks.some((ink, j) => ink !== rest.inks[j])) fail("count still moving", `${where(now.ms)}: the count still moves after ${EASE_LIMIT_MS} ms`);
  }
}
// Still when idle: the rows' frames run until the last settle ends. On the fake clock it never ends,
// so the clock moves past it; after a few real frames no timer may be left, and the process ends by itself.
clock += 2_000;
await new Promise((done) => setTimeout(done, 200));
const timersLeft = process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
if (timersLeft > 0) fail("timers left", `after the rows finished at 0 ms: ${timersLeft} timer(s) still running`);
rmSync(agentDir, { recursive: true, force: true });

console.log(`${checkedTicks} timer ticks and ${checkedLandings} count changes checked in the dark and system themes at 40, 74 and 120 columns, every 10 ms for 90 s`);
if (failures.length) {
  // One line per theme, width and kind of problem: how many frames, and the first.
  const kinds = new Map<string, { count: number; first: string }>();
  for (const { kind, message } of failures) {
    const key = `${message.replace(/ at \d+ ms:.*/, "")} · ${kind}`;
    const entry = kinds.get(key) ?? { count: 0, first: message };
    entry.count++;
    kinds.set(key, entry);
  }
  console.log(`FAIL: ${failures.length} problems`);
  for (const [key, { count, first }] of kinds) console.log(`  ${String(count).padStart(5)} × ${key}; first: ${first.slice(first.indexOf(" at ") + 4)}`);
  process.exit(1);
}
console.log("ok · the timer holds still between changes, turns warning at the usual duration and error at twice it, and changed counts land");

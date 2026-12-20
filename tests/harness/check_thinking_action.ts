// Check what a working agent's row says while its model thinks (subagent-format.ts currentAction,
// drawn by subagent-tree.ts agentRow and the board in subagent-board.ts):
//   - No tool call in the session yet: the row keeps the task's first line, the board says "working".
//   - A tool call open: "editing drawing.ts".
//   - That call closed and none open: "thinking · last edited drawing.ts"; below 64 columns
//     "thinking · edited drawing.ts". The board's line says the same at 80 and 44 columns.
//   - From 64 columns the row leads with the call's key, which the run gave: "panel-note · …".
//   - A new action lands bright only where it differs from the one before, at a wide and a narrow
//     width: "thinking · last " (or "thinking · ") stays dim.
//   - At every width from 8 to 160 a row and a board line are no wider than the width, with no style
//     code cut in half.
// Time is fake (as in check_subagent_board.ts): Date.now moves 40 ms with each frame drawn by hand.
// The status CLI is a real child process reading a state file.
// Usage, from this folder: node --import ./register.mjs check_thinking_action.ts
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

let clock = 1_000_000_000_000;
Date.now = () => clock;
type Clock = { frames: Map<object, (now: number) => boolean>; timer?: unknown };
const CLOCK = Symbol.for("pi-animations.frame-clock");
const frameClock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });
clearInterval(frameClock.timer as ReturnType<typeof setInterval> | undefined);
const MANUAL = Object.freeze({});
Object.defineProperty(frameClock, "timer", { get: () => MANUAL, set: () => {} });
const childProcess = createRequire(import.meta.url)("node:child_process");
const realExecFile = childProcess.execFile;
let pending = 0;
let answered = () => {};
childProcess.execFile = (...args: any[]) => {
  const callback = args.pop();
  pending++;
  return realExecFile(...args, (...result: unknown[]) => {
    try {
      callback(...result);
    } finally {
      if (--pending === 0) answered();
    }
  });
};
syncBuiltinESMExports();

const agentDir = mkdtempSync(join(tmpdir(), "check-thinking-action-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const stateFile = join(agentDir, "workflows.json");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(
  join(packageDir, "status.mjs"),
  `import { readFileSync } from "node:fs";
const workflow = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"))[process.argv[3]];
if (!workflow) process.exit(1);
console.log(JSON.stringify(workflow));
`,
);
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

const { FRAME_MS, drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { registerSubagentTree } = await import("../../compact-tool-rows/subagent-tree.ts");
const { boardLines } = await import("../../compact-tool-rows/subagent-board.ts");
const { sessionPath } = await import("../../compact-tool-rows/subagent-format.ts");
const { rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { getThemeByName } = await import(PI_THEME);
const piTheme = getThemeByName("dark");
// Text drawn bright (a style with bold set) comes back between reverse-video codes, which take no
// width, so a row is measured and cut as without them and its lit cells can be read back.
const theme = new Proxy(piTheme, {
  get(target, key) {
    if (key === "style") return (text: string, style?: { bold?: boolean }) => (style?.bold ? `\x1b[7m${text}\x1b[27m` : target.style(text, style));
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});

async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the status CLI did not answer (${pending} calls pending)`)), 30_000))),
  ]);
  clearTimeout(timer);
}
async function advance(ms: number, each?: () => boolean | void): Promise<void> {
  await settle();
  for (let moved = 0; moved < ms; moved += FRAME_MS) {
    clock += FRAME_MS;
    const errors = drawFrames(frameClock.frames, clock);
    if (errors.length > 0) throw errors[0];
    await settle();
    if (each?.()) return;
  }
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
/** A row as plain text with its column padding closed up to one space. */
const flat = (line: string) => plain(line).replace(/ +/g, " ");
/** The cells drawn bright in a row: each lit run, in order. */
const lit = (line: string) => [...line.matchAll(/\x1b\[7m([^\x1b]*)\x1b\[27m/g)].map((match) => match[1].trimEnd()).filter(Boolean);

const T0 = clock;
const TASK = "Fix the panel note.\nThen run the checks.";
writeFileSync(
  stateFile,
  JSON.stringify({
    "wf-think": {
      wid: "wf-think",
      name: "bugs",
      status: "running",
      startedAt: T0 - 60_000,
      calls: [{ key: "panel-note", gen: 1, callId: "p1", agent: "worker", phase: "running", startedAt: T0 - 60_000, tools: 3 }],
    },
  }),
);
const session = sessionPath(process.env.DSA_HOME, "wf-think", "panel-note", 1);
mkdirSync(dirname(session), { recursive: true });
const entry = (message: object) => `${JSON.stringify({ type: "message", message })}\n`;
const asked = (id: string, name: string, args: object) => entry({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
const result = (id: string) => entry({ role: "toolResult", toolCallId: id, content: [] });
// 1's session: the model has only written text so far.
writeFileSync(session, entry({ role: "assistant", content: [{ type: "text", text: "Looking at the note." }] }));

const handlers = new Map<string, Function>();
let resolver: any;
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, fn),
  events: { on: () => () => {} },
  registerToolRenderer: (fn: any) => (resolver = fn),
  registerEntryRenderer: () => {},
  appendEntry: () => {},
};
type View = { render(width: number): string[] };
let board: View | undefined;
const tui = { requestRender: () => {}, terminal: { rows: 40 } };
const ui = {
  setWidget: (key: string, content: Function | undefined) => {
    if (key === "subagent-board") board = content ? content(tui, theme) : undefined;
  },
};
registerSubagentTree(pi);
handlers.get("session_start")?.({}, { hasUI: true, ui, sessionManager: { getBranch: () => [] } });
const text = (value: string) => ({ render: () => [value], invalidate() {} });
const renderers = resolver("subagents", () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started wf-think") }));
const context: any = { toolCallId: "t-think", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const view = renderers.renderCall({ action: "run", name: "bugs", tasks: [{ key: "panel-note", agent: "worker", task: TASK }] }, theme, context);
renderers.renderResult({ content: [], details: { wid: "wf-think" } }, { expanded: false, isPartial: false }, theme, context);

/** The agent's row at `width`. */
const row = (width: number): string => {
  const found = view.render(width).find((line: string) => plain(line).includes("worker"));
  assert.ok(found, `an agent row at ${width}: ${JSON.stringify(view.render(width).map(plain))}`);
  return found;
};
const boardLine = (width: number): string => plain((board as View).render(width)[0]);
/** Wait for the row at `width` to say `said`; returns the row on the first frame it does. */
async function until(width: number, said: string): Promise<string> {
  let seen: string | undefined;
  await advance(4_000, () => {
    const line = row(width);
    if (flat(line).includes(said)) seen = line;
    return seen !== undefined;
  });
  assert.ok(seen, `the row at ${width} comes to say ${JSON.stringify(said)}: ${flat(row(width))}`);
  return seen;
}

// 1. Never any tool call: the task's first line, and "working" on the board.
await advance(2_000);
assert.ok(flat(row(120)).includes("worker panel-note · Fix the panel note."), `the task when no tool was ever seen: ${flat(row(120))}`);
assert.ok(!flat(row(120)).includes("thinking"), "no thinking text without a tool call");
assert.ok(boardLine(80).includes("panel-note working"), `the board says working: ${boardLine(80)}`);
console.log(`1 ok · no tool yet: ${flat(row(120)).trim()}`);

// 2. A tool call open.
appendFileSync(session, asked("x1", "edit", { path: "/repo/src/drawing.ts" }));
await until(120, "worker panel-note · editing drawing.ts");
assert.ok(boardLine(80).includes("panel-note editing drawing.ts"), `the board says the open call: ${boardLine(80)}`);
console.log(`2 ok · open call: ${flat(row(120)).trim()}`);

// 3. The call closed and none open: the model is thinking.
appendFileSync(session, result("x1"));
await until(120, "worker panel-note · thinking · last edited drawing.ts");
assert.ok(flat(row(63)).includes("worker thinking · edited drawing.ts"), `a narrow row drops "last" and the key: ${flat(row(63))}`);
// At 64 the row keeps 63 cells, clear of pi's scrollbar: the key leads, the text after "thinking" is cut.
assert.ok(flat(row(64)).includes("worker panel-note · thinking"), `at 64 the row leads with the key: ${flat(row(64))}`);
assert.ok(flat(row(100)).includes("worker panel-note · thinking · last edited"), `a wide row keeps "last": ${flat(row(100))}`);
assert.ok(boardLine(80).includes("panel-note thinking · last edited drawing.ts"), `the board at 80: ${boardLine(80)}`);
assert.ok(boardLine(44).includes("bugs 0/1 thinking · edited drawin"), `the board at 44: ${boardLine(44)}`);
console.log(`3 ok · thinking: ${flat(row(120)).trim()} | 50: ${flat(row(50)).trim()}`);

// 4. Another call runs and closes between two polls: only the changed part lands bright.
appendFileSync(session, asked("x2", "bash", { command: "cd /repo && npm test" }) + result("x2"));
const wide = await until(120, "thinking · last ran npm test");
const narrow = row(50);
assert.deepEqual(lit(wide), ["ran npm test"], `wide: only what differs from "thinking · last edited drawing.ts" lights: ${JSON.stringify(lit(wide))}`);
assert.deepEqual(lit(narrow), ["ran npm test"], `narrow: only what differs from "thinking · edited drawing.ts" lights: ${JSON.stringify(lit(narrow))}`);
await advance(1_000);
assert.deepEqual(lit(row(120)), [], "the landing settles");
// A narrow row sets its own short form against the short form before: "thinking · ran npm test" to
// "thinking · ran npm lint" lights "lin", where the long form before would light most of the row.
appendFileSync(session, asked("x2b", "bash", { command: "npm lint" }) + result("x2b"));
const narrowLint = await until(50, "thinking · ran npm lint");
const wideLint = row(120);
assert.deepEqual(lit(narrowLint), ["lin"], `narrow: ${JSON.stringify(lit(narrowLint))}`);
assert.deepEqual(lit(wideLint), ["lin"], `wide: ${JSON.stringify(lit(wideLint))}`);
await advance(1_000);
console.log(`4 ok · lit wide ${JSON.stringify(lit(wide))}, narrow ${JSON.stringify(lit(narrow))}; then ${JSON.stringify(lit(narrowLint))} at 50 and 120; settled after 1 s`);

// 5. Widths 8-160, for the row and the board in this state and with a long command.
appendFileSync(session, asked("x3", "bash", { command: `npm test -- ${"--grep panel ".repeat(20)}` }) + result("x3"));
await until(120, "thinking · last ran npm test -- --grep");
const drawn = rowTheme(theme);
const item = (action: string) => ({ name: "bugs", state: "working" as const, done: 0, total: 1, key: "panel-note", agent: "worker", tools: 3, action, ranMs: 60_000 });
let checked = 0;
for (let width = 8; width <= 160; width++) {
  const lines = [...view.render(width), ...boardLines([item("thinking · last ran npm test"), item(`thinking · last ran ${"x".repeat(200)}`)], width, drawn)];
  for (const line of lines) {
    assert.ok(visibleWidth(line) <= width, `${JSON.stringify(plain(line))} is ${visibleWidth(line)} wide at ${width}`);
    assert.ok(!plain(line).includes("\x1b"), `a style code is cut at ${width}: ${JSON.stringify(line)}`);
    checked++;
  }
  if (width < 30) continue;
  const said = flat(row(width));
  if (width >= 64) assert.ok(!said.includes("thinking · ran"), `"last" kept at ${width}: ${said}`);
  else assert.ok(!said.includes("thinking · last"), `"last" dropped at ${width}: ${said}`);
}
console.log(`5 ok · ${checked} lines at widths 8-160 fit`);

handlers.get("session_shutdown")?.();
await settle();
rmSync(agentDir, { recursive: true, force: true });
console.log("ok · a thinking agent says its last action (shorter below 64 columns), on the row and the board; the landing lights only what changed; rows fit 8-160");

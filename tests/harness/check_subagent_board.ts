// Check the board above the editor (subagent-board.ts, shown by subagent-tree.ts with ui.setWidget):
//   - It appears once a tracked workflow has a call working, asking or queued, with one line per
//     such workflow: the brief's lines at 120, 80 and 44 columns, the asking one first, in the
//     warning colour, with its question.
//   - At most 3 workflow lines, then `+N more`.
//   - Once nothing is live it is removed, the tree leaves the frame clock, the status CLI is not
//     called again and nothing asks pi for a render.
//   - At every width from 8 to 160 a line is no wider than the width, with no style code cut in half.
//   - The busiest call's key shows only when the call was given it and it is not the workflow's
//     name; a made-up key ("tasks:0") is hidden and the action takes its room.
//   - With the tree off the board still follows a run, and a sample tree is never polled.
// Time is fake (as in check_finish_lines.ts): Date.now moves 40 ms with each frame drawn by hand.
// The status CLI is a real child process reading a state file.
// Usage, from this folder: node --import ./register.mjs check_subagent_board.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

let clock = 1_000_000_000_000;
Date.now = () => clock;
// The shared frame clock never starts a real timer: only advance() draws frames.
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

const agentDir = mkdtempSync(join(tmpdir(), "check-subagent-board-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const stateFile = join(agentDir, "workflows.json");
const log = join(agentDir, "invocations.log");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(log, "");
writeFileSync(
  join(packageDir, "status.mjs"),
  `import { appendFileSync, readFileSync } from "node:fs";
const wid = process.argv[3];
appendFileSync(${JSON.stringify(log)}, wid + "\\n");
const workflow = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"))[wid];
if (!workflow) { console.error("no workflow " + wid); process.exit(1); }
console.log(JSON.stringify(workflow));
`,
);
process.env.PI_CODING_AGENT_DIR = agentDir;
// With "plugin-off", the board plugin is off: a live workflow shows no board.
const PLUGIN_OFF = process.argv[2] === "plugin-off";
if (PLUGIN_OFF) writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ plugins: { board: false } }));
process.env.DSA_HOME = join(agentDir, "dsa");

const { FRAME_MS, drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { registerSubagentTree, sampleTree } = await import("../../compact-tool-rows/subagent-tree.ts");
const { boardLines, BOARD_LINES } = await import("../../compact-tool-rows/subagent-board.ts");
const { sessionPath } = await import("../../compact-tool-rows/subagent-format.ts");
const { formatDuration } = await import("../../compact-tool-rows/format.ts");
const { rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { getThemeByName } = await import(PI_THEME);
const theme = getThemeByName("dark");

const pollCount = () => readFileSync(log, "utf8").split("\n").filter(Boolean).length;
async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the status CLI did not answer (${pending} calls pending)`)), 30_000))),
  ]);
  clearTimeout(timer);
}
async function advance(ms: number): Promise<void> {
  await settle();
  for (let moved = 0; moved < ms; moved += FRAME_MS) {
    clock += FRAME_MS;
    const errors = drawFrames(frameClock.frames, clock);
    if (errors.length > 0) throw errors[0];
    await settle();
  }
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
/** The loader (three cells) moves with the clock; the lines are compared with it as known glyphs. */
const steady = (line: string) => plain(line).replace(/^ [⠀-⣿]{3} /, " ⠿⠿⠿ ");
/** `left` with `right` ending at column `width`. */
const edge = (left: string, right: string, width: number) => left + " ".repeat(width - left.length - right.length) + right;

// The workflows: `bugs` has a working call (editing drawing.ts) and a done one; `release` asks.
const T0 = clock;
type Call = Record<string, unknown>;
type Flow = { wid: string; name?: string; status: string; startedAt: number; endedAt?: number; calls: Call[]; attention?: unknown[] };
const flows: Record<string, Flow> = {
  "wf-bugs": {
    wid: "wf-bugs",
    name: "bugs: panel note, bash colour",
    status: "running",
    startedAt: T0 - 180_000,
    calls: [
      { key: "panel-note", gen: 1, callId: "b1", agent: "implementer", phase: "running", startedAt: T0 - 120_000, tools: 14 },
      { key: "bash-colour", gen: 1, callId: "b2", agent: "implementer", phase: "sealed", startedAt: T0 - 180_000, endedAt: T0 - 130_000, tools: 9, result: { status: "ok" } },
    ],
  },
  // No name in the status reply: the board takes the name the run call gave.
  "wf-release": {
    wid: "wf-release",
    status: "running",
    startedAt: T0 - 28_000,
    calls: [{ key: "push", gen: 1, callId: "r1", agent: "delegate", phase: "running", startedAt: T0 - 28_000, tools: 2 }],
    attention: [{ kind: "question", call: "r1", text: "Push to origin?\nThe branch is ahead by 3." }],
  },
};
const publish = () => writeFileSync(stateFile, JSON.stringify(flows));
publish();
const session = sessionPath(process.env.DSA_HOME, "wf-bugs", "panel-note", 1);
mkdirSync(dirname(session), { recursive: true });
writeFileSync(session, `${JSON.stringify({ message: { role: "assistant", content: [{ type: "toolCall", id: "x1", name: "edit", arguments: { path: "src/drawing.ts" } }] } })}\n`);

// A pi and a UI with the parts the tree uses. The board's widget is kept as pi would draw it.
const BOARD = "subagent-board";
const handlers = new Map<string, Function>();
let resolver: any;
let activity = () => {};
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, fn),
  events: { on: (_channel: string, fn: () => void) => ((activity = fn), () => {}) },
  registerToolRenderer: (fn: any) => (resolver = fn),
  registerEntryRenderer: () => {},
  appendEntry: () => {},
};
type View = { render(width: number): string[] };
let board: View | undefined;
/** The board as last set; read through a call, so an assertion that it was unset does not narrow it for good. */
const shown = (): View => board as View;
const widgetCalls: string[] = [];
let renders = 0;
const tui = { requestRender: () => renders++, terminal: { rows: 40 } };
const ui = {
  setWidget: (key: string, content: Function | undefined) => {
    if (key !== BOARD) return;
    widgetCalls.push(content ? "set" : "clear");
    board = content ? content(tui, theme) : undefined;
  },
};
registerSubagentTree(pi);
handlers.get("session_start")?.({}, { hasUI: true, ui, sessionManager: { getBranch: () => [] } });

const text = (value: string) => ({ render: () => [value], invalidate() {} });
function drawRun(id: string, wid: string, args: Record<string, unknown>) {
  const own = { renderCall: () => text("subagents run"), renderResult: () => text(`started ${wid}`) };
  const renderers = resolver("subagents", () => own);
  const context: any = { args: { action: "run", ...args }, toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const call = renderers.renderCall(context.args, theme, context);
  const result = renderers.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, theme, context);
  return [call, result].flatMap((view) => view.render(80));
}

// 1. Nothing tracked: no board.
assert.equal(board, undefined, "no board before any workflow");
drawRun("t-bugs", "wf-bugs", { tasks: [{ key: "panel-note", agent: "implementer", task: "Fix the panel note." }, { key: "bash-colour", agent: "implementer", task: "Fix the bash colour." }] });
drawRun("t-release", "wf-release", { name: "release-check", task: "Check the release." });
await advance(2_000);
if (PLUGIN_OFF) {
  const polls = pollCount();
  assert.ok(polls > 0, "the live workflows are polled");
  assert.deepEqual(widgetCalls, [], "with the board plugin off, no board is set");
  // The tree off and the board on: the package draws its own call, and the board still follows the workflow.
  handlers.get("session_shutdown")?.();
  writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ plugins: { subagentTree: false } }));
  registerSubagentTree(pi);
  handlers.get("session_start")?.({}, { hasUI: true, ui, sessionManager: { getBranch: () => [] } });
  assert.deepEqual(drawRun("t-alone", "wf-release", { name: "release-check", task: "Check the release." }), ["subagents run", "started wf-release"], "with the tree off, the call draws as the package draws it");
  await advance(2_000);
  assert.ok(board, "with the tree off, the board still shows the live workflow");
  assert.match(plain(shown().render(80)[0]), /release-check  asking/);
  handlers.get("session_shutdown")?.();
  await settle();
  rmSync(agentDir, { recursive: true });
  console.log(`ok · board off: ${polls} polls of live workflows, no board; tree off: the board follows them all the same`);
  process.exit(0);
}
assert.ok(board, "the board appears once a workflow is live");
assert.deepEqual(widgetCalls, ["set"], "the board is set once");

// 2. The brief's lines. The asking workflow comes first: it needs the user.
const ran = (flow: Flow) => formatDuration(clock - flow.startedAt);
const bugs = flows["wf-bugs"];
const release = flows["wf-release"];
const want: Record<number, string[]> = {
  120: [
    edge(' ? release-check                   asking: "Push to origin?"  (↓ to answer)', ran(release), 120),
    edge(" ⠿⠿⠿ bugs: panel note, bash colour   1/2 done   panel-note · implementer editing drawing.ts", `14 calls   ${ran(bugs)}`, 120),
  ],
  80: [edge(' ? release-check  asking: "Push to origin?"', ran(release), 80), edge(" ⠿⠿⠿ bugs: panel note, bash col…  1/2  panel-note editing drawing.ts", ran(bugs), 80)],
  44: [edge(" ? release-check asking", ran(release), 44), edge(" ⠿⠿⠿ bugs 1/2 editing drawing.ts", ran(bugs), 44)],
};
for (const [width, lines] of Object.entries(want)) assert.deepEqual(shown().render(Number(width)).map(steady), lines, `the board at ${width}`);
for (const line of shown().render(80)) console.log(`   ${plain(line)}`);
// The asking line is drawn in the warning colour: its glyph and its question.
const warning = theme.fg("warning", "x").split("x")[0];
const askingLine = shown().render(80)[0];
assert.ok(askingLine.startsWith(` ${warning}?`), "the asking glyph is in the warning colour");
assert.ok(askingLine.includes(`${warning}asking: "Push to origin?"`), "the question is in the warning colour");
console.log("1-2 ok · the board appears when live; brief lines at 120, 80 and 44; the asking line is in the warning colour");

// 3. Live, the board is redrawn on the tree's frames.
const rendersBefore = renders;
await advance(1_000);
assert.ok(renders > rendersBefore, "the board is redrawn while live");

// 4. Cap: five live workflows draw three lines and `+2 more`.
for (const n of [1, 2, 3]) {
  const wid = `wf-extra-${n}`;
  flows[wid] = { wid, name: `extra ${n}`, status: "running", startedAt: clock, calls: [{ key: "only", gen: 1, callId: `e${n}`, agent: "worker", phase: "queued" }] };
}
publish();
for (const n of [1, 2, 3]) drawRun(`t-extra-${n}`, `wf-extra-${n}`, { task: "wait" });
await advance(2_000);
const capped = shown().render(80).map(plain);
assert.equal(capped.length, BOARD_LINES + 1, `three lines and the rest: ${JSON.stringify(capped)}`);
assert.equal(capped.at(-1), " +2 more");
assert.ok(capped[2].startsWith(" ○ extra 1  0/1  only queued"), `a queued workflow says so: ${capped[2]}`);
console.log(`3-4 ok · redrawn while live; five workflows draw ${BOARD_LINES} lines and "+2 more"`);

// 5. Everything ends: the board goes, the tree leaves the frame clock, nothing polls or renders.
for (const flow of Object.values(flows)) {
  flow.endedAt = clock;
  flow.status = "done";
  flow.attention = [];
  for (const call of flow.calls) Object.assign(call, { phase: "sealed", endedAt: clock, result: { status: "ok" } });
}
publish();
await advance(3_000);
assert.equal(board, undefined, "the board is removed once nothing is live");
assert.deepEqual(widgetCalls, ["set", "clear"], "set once, cleared once");
await advance(2_000);
const pollsAtRest = pollCount();
const rendersAtRest = renders;
await advance(10_000);
assert.equal(frameClock.frames.size, 0, `no frame owner left at rest (${frameClock.frames.size})`);
assert.equal(pollCount(), pollsAtRest, "no status call at rest");
assert.equal(renders, rendersAtRest, "no render asked for at rest");
console.log("5 ok · at rest: board removed, 0 frame owners, no poll and no render in 10 s");

// 6. Widths 8-160: no line wider than the width, no style code cut in half.
const drawn = rowTheme(theme);
const item = (over: Record<string, unknown>) => ({ name: "bugs: panel note, bash colour", state: "working", done: 1, total: 2, key: "panel-note", agent: "implementer", tools: 14, action: "editing drawing.ts", ranMs: 192_000, ...over });
const cases = [
  [item({}), item({ state: "asking", action: "Push to origin?" }), item({ state: "queued", action: "queued · after panel-note" })],
  [item({ name: "x".repeat(200), key: "k".repeat(90), agent: "a-very-long-agent-name", tools: 123_456, action: `running ${"npm test ".repeat(30)}`, ranMs: 86_400_000 })],
  [item({ name: "修正:パネル幅の\tメモ", action: "編集中\n drawing.ts 🎨", state: "asking" }), item({ name: "", key: "", agent: "", action: "", tools: 0, ranMs: undefined })],
  Array.from({ length: 12 }, (_, n) => item({ name: `w${n}` })),
];
let checked = 0;
for (const items of cases) {
  for (let width = 8; width <= 160; width++) {
    const lines = boardLines(items as never, width, drawn);
    assert.ok(lines.length <= BOARD_LINES + 1, `at most ${BOARD_LINES} lines and the rest at ${width}`);
    for (const line of lines) {
      assert.ok(visibleWidth(line) <= width, `${JSON.stringify(plain(line))} is ${visibleWidth(line)} wide at ${width}`);
      assert.ok(!plain(line).includes("\x1b"), `a style code is cut at ${width}: ${JSON.stringify(line)}`);
      assert.ok(!/[\t\n]/.test(line), `a tab or line break at ${width}`);
      checked++;
    }
  }
}
console.log(`6 ok · ${checked} lines at widths 8-160 fit`);

// 7. The busiest call's key shows only when the call was given it and the line does not already
// name the workflow by it; a made-up key ("tasks:0") leaves its room to the action.
const ranText = formatDuration(192_000);
const explicitKey = item({});
const defaultKey = item({ key: "tasks:0", agent: "delegate" });
const keyAsName = item({ name: "short-sleep", key: "short-sleep", agent: "delegate", done: 0, total: 1, action: "running sleep 30" });
const keyLines: Record<number, string[]> = {
  120: [
    edge(" ⠿⠿⠿ bugs: panel note, bash colour   1/2 done   panel-note · implementer editing drawing.ts", `14 calls   ${ranText}`, 120),
    edge(" ⠿⠿⠿ bugs: panel note, bash colour   1/2 done   delegate editing drawing.ts", `14 calls   ${ranText}`, 120),
    edge(" ⠿⠿⠿ short-sleep                     0/1 done   delegate running sleep 30", `14 calls   ${ranText}`, 120),
  ],
  80: [
    edge(" ⠿⠿⠿ bugs: panel note, bash col…  1/2  panel-note editing drawing.ts", ranText, 80),
    edge(" ⠿⠿⠿ bugs: panel note, bash col…  1/2  editing drawing.ts", ranText, 80),
    edge(" ⠿⠿⠿ short-sleep  0/1  running sleep 30", ranText, 80),
  ],
  44: [
    edge(" ⠿⠿⠿ bugs 1/2 editing drawing.ts", ranText, 44),
    edge(" ⠿⠿⠿ bugs 1/2 editing drawing.ts", ranText, 44),
    edge(" ⠿⠿⠿ short-sleep 0/1 running sleep 30", ranText, 44),
  ],
};
for (const [width, lines] of Object.entries(keyLines)) {
  assert.deepEqual(boardLines([explicitKey, defaultKey, keyAsName] as never, Number(width), drawn).map(steady), lines, `the keys at ${width}`);
}
let keyChecked = 0;
for (let width = 8; width <= 160; width++) {
  const [explicitLine, defaultLine, nameLine] = boardLines([explicitKey, defaultKey, keyAsName] as never, width, drawn).map(plain);
  if (width >= 64) assert.ok(explicitLine.includes("panel-note"), `an explicit key shows at ${width}: ${explicitLine}`);
  assert.ok(!defaultLine.includes("tasks:"), `a default key is hidden at ${width}: ${defaultLine}`);
  assert.ok(!nameLine.includes("short-sleep") || nameLine.indexOf("short-sleep") === nameLine.lastIndexOf("short-sleep"), `a key equal to the name shows once at ${width}: ${nameLine}`);
  // The freed room goes to the action: a default-key line never cuts its action sooner than the explicit one.
  if (width >= 64) assert.ok(defaultLine.includes("editing drawing.ts") || !explicitLine.includes("editing drawing.ts"), `the action keeps the key's room at ${width}: ${defaultLine}`);
  keyChecked += 3;
}
console.log(`7 ok · keys at 44, 80 and 120; ${keyChecked} lines at widths 8-160: explicit key shown, default key and key equal to the name hidden`);

// 8. The wizard's sample tree is drawn from what it was given: no activity event asks the CLI for it.
const sample = sampleTree({ wid: "sample-wid", status: "running", calls: [] }, theme);
activity();
await advance(3_000);
sample.close();
assert.ok(!readFileSync(log, "utf8").includes("sample-wid"), "the sample workflow is never polled");

handlers.get("session_shutdown")?.();
await settle();
rmSync(agentDir, { recursive: true, force: true });
console.log("ok · the board shows live workflows (asking first, 3 lines then +N more), fits 8-160, and is gone at rest with no frames, polls or renders");

// Check the finish line of the subagent tree (subagent-finish.ts): one transcript entry for each agent
// call seen to end, made with pi.appendEntry and drawn by an entry renderer.
//   - A call that moves to done or failed gets exactly one entry: not again on later polls, on tree
//     redraws, on a restore of the session (prune, then the tree drawn again), or after a reload
//     (a fresh instance of the tree module).
//   - A call already over when first seen gets none.
//   - The checks token shows only when the call's output ends with a `checks: pass|fail` line.
//   - The line matches the brief at 80 and 44 columns, and at every width from 8 to 160 it is one
//     line, no wider than the width, with no style code cut in half.
//   - On pi's full screen, with the transcript scrollbar showing, no finish line reaches the
//     scrollbar column at any width from 8 to 160.
//   - Once the workflow is over, the tree's frame owner leaves the frame clock and the status CLI is
//     not called again; drawing an entry asks for no frame.
// Time is fake (as in simulate_tree_sessions.ts): Date.now is a counter that moves 40 ms with each
// frame the harness draws by hand. The status CLI is a real child process reading a state file.
// Usage, from this folder: node --import ./register.mjs check_finish_lines.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

let clock = 1_000_000_000_000;
Date.now = () => clock;
// The shared frame clock never starts a real timer: a `timer` that always reads as set. Only advance() draws frames.
type Clock = { frames: Map<object, (now: number) => boolean>; timer?: unknown };
const CLOCK = Symbol.for("pi-animations.frame-clock");
const frameClock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });
clearInterval(frameClock.timer as ReturnType<typeof setInterval> | undefined);
const MANUAL = Object.freeze({});
Object.defineProperty(frameClock, "timer", { get: () => MANUAL, set: () => {} });
// Count the status calls in flight, so each frame waits for the replies it started.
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

// The tree finds the CLI through PI_CODING_AGENT_DIR/npm/node_modules/pi-durable-subagents/package.json.
const agentDir = mkdtempSync(join(tmpdir(), "check-finish-lines-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const stateFile = join(agentDir, "workflows.json");
const log = join(agentDir, "invocations.log");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(log, "");
// The CLI answers with the workflow the harness last wrote for that wid, and logs each call.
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
// With "plugin-off", the finishLine plugin is off: a call that ends makes no line.
const PLUGIN_OFF = process.argv[2] === "plugin-off";
if (PLUGIN_OFF) writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ plugins: { finishLine: false } }));

const { FRAME_MS, drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { registerSubagentTree } = await import("../../compact-tool-rows/subagent-tree.ts");
const { FINISH_ENTRY, checksResult, finishLine } = await import("../../compact-tool-rows/subagent-finish.ts");
const { getThemeByName } = await import(PI_THEME);
const theme = getThemeByName("dark");

const pollCount = () => readFileSync(log, "utf8").split("\n").filter(Boolean).length;
const ANSWER_TIMEOUT_MS = 30_000;
async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the status CLI did not answer within ${ANSWER_TIMEOUT_MS} ms (${pending} calls pending)`)), ANSWER_TIMEOUT_MS))),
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

// The workflow: four calls. `early` is over before the tree first sees it.
const T0 = clock;
type Call = Record<string, unknown>;
const calls: Record<string, Call> = {
  "panel-note": { key: "panel-note", gen: 1, callId: "c1", agent: "implementer", phase: "running", startedAt: T0 - 60_000, tools: 20 },
  "bash-colour": { key: "bash-colour", gen: 1, callId: "c2", agent: "implementer", phase: "running", startedAt: T0 - 60_000 },
  plain: { key: "plain", gen: 1, callId: "c3", agent: "delegate", phase: "running", startedAt: T0 - 1_000, tools: 2 },
  early: { key: "early", gen: 1, callId: "c4", agent: "delegate", phase: "sealed", startedAt: T0 - 9_000, endedAt: T0 - 5_000, result: { status: "ok", output: "checks: pass" } },
};
let workflowEnd: number | undefined;
function publish(): void {
  writeFileSync(stateFile, JSON.stringify({ "wf-a": { wid: "wf-a", status: workflowEnd ? "done" : "running", startedAt: T0 - 60_000, endedAt: workflowEnd, calls: Object.values(calls) } }));
}
publish();

type Entry = { type: "custom"; customType: string; data: any; id: string; parentId: null; timestamp: string };
const entries: Entry[] = [];
/** A pi with the parts the tree uses; entries made through it land in `entries`. */
function fakePi() {
  const handlers = new Map<string, Function>();
  const entryRenderers = new Map<string, Function>();
  let resolver: any;
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, fn),
    events: { on: () => () => {} },
    registerToolRenderer: (fn: any) => (resolver = fn),
    registerEntryRenderer: (customType: string, fn: Function) => entryRenderers.set(customType, fn),
    appendEntry: (customType: string, data: unknown) =>
      entries.push({ type: "custom", customType, data, id: `e${entries.length}`, parentId: null, timestamp: new Date(clock).toISOString() }),
  };
  return { pi, handlers, entryRenderers, resolver: () => resolver };
}
const text = (value: string) => ({ render: () => value.split("\n"), invalidate() {} });
/** Draw the `subagents run` call t1 as pi does: its call, then its result naming wf-a. */
function drawRun(resolver: any) {
  const renderers = resolver("subagents", () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started workflow wf-a") }));
  const context: any = { toolCallId: "t1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const view = renderers.renderCall({ action: "run", tasks: Object.keys(calls).map((key) => ({ key, agent: "implementer", task: `Task ${key}.` })) }, theme, context);
  renderers.renderResult({ content: [], details: { wid: "wf-a" } }, { expanded: false, isPartial: false }, theme, context);
  return view;
}
const finishes = () => entries.filter((entry) => entry.customType === FINISH_ENTRY);
const keys = () => finishes().map((entry) => entry.data.key);

// 1. First sight is a baseline: the already-finished `early` gets no line, the working calls none yet.
const first = fakePi();
registerSubagentTree(first.pi);
first.handlers.get("session_start")?.({}, { sessionManager: { getBranch: () => [] } });
let view = drawRun(first.resolver());
await advance(5_000);
assert.ok(pollCount() >= 2, `the live workflow is polled (${pollCount()} calls)`);
assert.deepEqual(keys(), [], "no finish line for a call already over when first seen, nor for working ones");
console.log("1 ok · first sight makes no line; `early`, sealed before it, gets none");

// 2. panel-note ends: one line, with its checks token, on the next poll; none again on later polls or redraws.
Object.assign(calls["panel-note"], { phase: "sealed", endedAt: T0 - 60_000 + 250_000, tools: 31, result: { status: "ok", output: "Fixed the note.\nchecks: pass\n\n  \n" } });
publish();
await advance(2_500);
if (PLUGIN_OFF) {
  assert.deepEqual(keys(), [], "with the finishLine plugin off, a call that ends makes no line");
  rmSync(agentDir, { recursive: true });
  console.log("ok · finishLine off: panel-note ended and made no line");
  process.exit(0);
}
assert.deepEqual(keys(), ["panel-note"], "a call seen to end makes one line");
assert.deepEqual(finishes()[0].data, { key: "panel-note", agent: "implementer", state: "done", ranMs: 250_000, tools: 31, checks: "pass" });
await advance(6_000);
for (let i = 0; i < 20; i++) view.render(80 + (i % 3));
assert.deepEqual(keys(), ["panel-note"], "later polls and redraws make no second line");
console.log(`2 ok · panel-note: one line after ${pollCount()} polls`);

// 3. bash-colour fails with a `checks: fail` report; plain ends with a `checks:` line that is not its last.
Object.assign(calls["bash-colour"], { phase: "sealed", endedAt: T0 - 60_000 + 362_000, result: { status: "error", output: "Colours still wrong.\nchecks: fail" } });
Object.assign(calls.plain, { phase: "sealed", endedAt: T0 + 20_000, result: { status: "ok", output: "checks: pass\nOne more line after it." } });
workflowEnd = T0 + 20_000;
publish();
await advance(2_500);
assert.deepEqual(keys().sort(), ["bash-colour", "panel-note", "plain"], "each call that ends makes one line");
const byKey = (key: string) => finishes().find((entry) => entry.data.key === key)!.data;
assert.equal(byKey("bash-colour").state, "failed");
assert.equal(byKey("bash-colour").checks, "fail", "a `checks: fail` last line shows the token");
assert.equal(byKey("plain").checks, undefined, "a `checks:` line that is not the last shows no token");
console.log("3 ok · bash-colour failed with checks fail; plain has no checks token");

// 4. Idle: with the workflow over, the tree leaves the frame clock and the CLI is not called again.
await advance(4_000);
const pollsAtRest = pollCount();
await advance(10_000);
assert.equal(pollCount(), pollsAtRest, "no status call once the workflow is over");
assert.equal(frameClock.frames.size, 0, `no frame owner left once nothing is live (${frameClock.frames.size})`);
assert.equal(finishes().length, 3, "the rest makes no line");
console.log(`4 ok · idle: 0 frame owners, no poll in 10 s, ${finishes().length} lines`);

// 5. Restore: the session's branch loses the run, then pi draws it again. The tree sees wf-a afresh.
first.handlers.get("session_start")?.({}, { sessionManager: { getBranch: () => [] } });
const pollsBeforeRestore = pollCount();
view = drawRun(first.resolver());
await advance(5_000);
assert.ok(pollCount() > pollsBeforeRestore, "the restored tree fetches wf-a again");
assert.equal(finishes().length, 3, "a restored tree makes no line for calls that ended before");
assert.equal(frameClock.frames.size, 0, "a restored finished tree leaves the frame clock");
console.log("5 ok · restore makes no line");

// 6. Reload: pi loads the extension again, as a fresh module, and draws the run from history.
first.handlers.get("session_shutdown")?.();
// A query makes another URL, so node loads the module again with empty state, as a reload does.
const reloadUrl = new URL("../../compact-tool-rows/subagent-tree.ts?reload", import.meta.url).href;
const reloaded: typeof import("../../compact-tool-rows/subagent-tree.ts") = await import(reloadUrl);
const second = fakePi();
reloaded.registerSubagentTree(second.pi);
second.handlers.get("session_start")?.({}, { sessionManager: { getBranch: () => [] } });
const pollsBeforeReload = pollCount();
drawRun(second.resolver());
await advance(5_000);
assert.ok(pollCount() > pollsBeforeReload, "the reloaded tree fetches wf-a again");
assert.equal(finishes().length, 3, "a reloaded tree makes no line for calls that ended before");
assert.equal(frameClock.frames.size, 0, "a reloaded finished tree leaves the frame clock");
console.log("6 ok · reload makes no line");

// 7. The entries as pi draws them, through the registered renderer: the brief's lines at 80 and 44.
const renderer = second.entryRenderers.get(FINISH_ENTRY);
assert.ok(renderer, "the finish line has an entry renderer");
const draw = (data: object, width: number) => renderer!({ ...finishes()[0], data }, { expanded: false }, theme).render(width) as string[];
const want: [string, number, string][] = [
  ["panel-note", 80, " ✓ panel-note   implementer  done 4m 10s · checks pass · 31 calls"],
  ["bash-colour", 80, " ✗ bash-colour  implementer  failed 6m 02s · checks fail"],
  ["panel-note", 44, " ✓ panel-note done 4m 10s checks pass"],
  ["bash-colour", 44, " ✗ bash-colour failed 6m 02s checks fail"],
  ["plain", 80, " ✓ plain        delegate  done 21s · 2 calls"],
];
for (const [key, width, line] of want) assert.equal(plain(draw(byKey(key), width)[0]), line, `${key} at ${width}`);
const framesBefore = frameClock.frames.size;
for (let i = 0; i < 5; i++) draw(byKey("panel-note"), 80);
assert.equal(frameClock.frames.size, framesBefore, "drawing a finish line asks for no frame");

// 8. Widths 8-160: one line, never wider than the width, no style code cut in half.
const cases = [
  ...["panel-note", "bash-colour", "plain"].map(byKey),
  { key: "x".repeat(70), agent: "a-very-long-agent-name-that-goes-on", state: "failed", ranMs: 3_600_000, tools: 1_234, checks: "fail" },
  { key: "修正-パネル-幅", agent: "実装者", state: "done", checks: "pass" },
  { key: "tasks:0", agent: "command", state: "done", ranMs: 900 },
  // Seen in pi at 46 columns as "… · 1 cal│": the line was exactly 46 wide.
  { key: "tasks:1", agent: "delegate", state: "done", ranMs: 74_000, tools: 1 },
  { key: "k", state: "done" },
];
let drawn = 0;
for (const data of cases) {
  for (let width = 8; width <= 160; width++) {
    const lines = draw(data, width);
    assert.equal(lines.length, 1, `one line at ${width}`);
    assert.ok(visibleWidth(lines[0]) <= width, `${JSON.stringify(plain(lines[0]))} is ${visibleWidth(lines[0])} wide at ${width}`);
    assert.ok(!plain(lines[0]).includes("\x1b"), `a style code is cut at ${width}: ${JSON.stringify(lines[0])}`);
    assert.equal(lines[0], finishLine(data as never, width, theme), "the renderer draws finishLine");
    drawn++;
  }
}
console.log(`7-8 ok · brief lines at 80 and 44; ${drawn} lines at widths 8-160 fit`);

// 8b. The same entries on pi's full screen: pi's transcript viewport, scrollbar "auto" (pi's default),
// scrolled so the scrollbar shows. Pi paints the scrollbar over the last column of the width an entry
// gets, so a finish line that reaches that column loses its last cell.
const { initTheme } = await import(PI_THEME);
const { CustomEntryComponent } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/components/custom-entry.js`);
const { createChatViewport } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js`);
initTheme("dark");
const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 24, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const documentRows = new Container();
for (let i = 0; i < 30; i++) documentRows.addChild(new Text("filler", 1, 0));
const shownEntries = cases.map((data) => new CustomEntryComponent({ ...finishes()[0], data }, renderer, 1));
for (const component of shownEntries) documentRows.addChild(component);
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
// Mounted as pi's interactive mode mounts it (mountInteractiveTui).
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);
const SCROLLBAR = /[│┃█]$/;
let onScreen = 0;
for (let width = 8; width <= 160; width++) {
  terminal.columns = width;
  fullScreen.draw();
  const rows = fullScreen.getScreenLines().map(plain).filter((row) => /^ [✓✗] /.test(row));
  assert.equal(rows.length, cases.length, `every finish line is on screen at ${width}: ${JSON.stringify(rows)}`);
  for (const [index, row] of rows.entries()) {
    assert.ok(SCROLLBAR.test(row) && visibleWidth(row) === width, `the scrollbar is drawn at column ${width - 1}: ${JSON.stringify(row)}`);
    const want = plain(shownEntries[index].render(width).at(-1)).trimEnd();
    assert.equal(row.replace(SCROLLBAR, "").trimEnd(), want, `the finish line stops short of the scrollbar at ${width}`);
    onScreen++;
  }
}
fullScreen.stop();
console.log(`8b ok · ${onScreen} finish lines on pi's full screen at widths 8-160 stop short of the scrollbar`);

// 9. The checks token is read only from the last line with text on it.
assert.equal(checksResult("done\nchecks: pass"), "pass");
assert.equal(checksResult("done\n  checks: fail  \n\n"), "fail");
assert.equal(checksResult("checks: pass\nmore"), undefined);
assert.equal(checksResult("checks: passed"), undefined);
assert.equal(checksResult("CHECKS: PASS"), undefined);
assert.equal(checksResult(""), undefined);
assert.equal(checksResult(undefined), undefined);

second.handlers.get("session_shutdown")?.();
await settle();
rmSync(agentDir, { recursive: true, force: true });
console.log("ok · one finish line per call that ends, none for calls over at first sight, none on poll, redraw, restore or reload; fits 8-160; idle leaves no frame owner");

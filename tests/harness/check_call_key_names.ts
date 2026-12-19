// Check how the subagent tree and the board name a call (subagent-tree.ts agentRow and
// workflowName, subagent-format.ts isExplicitKey and unnamedWorkflow). A key is explicit when the
// run gave it; `tasks:<n>` and `chain:<n>` are the CLI's own names.
//   - A done or failed row with an explicit key leads with the key, then the task's first line,
//     dimmer: "finish-line · Repo: …". A row with a default key keeps the task's first line alone.
//   - A working row with an explicit key leads with the key from 64 columns; at 63 and below it
//     shows the action alone. A working row with a default key never shows its key.
//   - When the action changes, only the changed characters light up: never the key.
//   - At every width from 8 to 160 a row is no wider than the width, with no style code cut in
//     half, and a row that shows the task shows it after its key, or without a key.
//   - A workflow with no name is called by its explicit keys, else "<n> <agent>s" when all calls
//     share one agent, else "<n> calls"; with no calls the board keeps the workflow id.
// Time is fake (as in check_thinking_action.ts): Date.now moves 40 ms with each frame drawn by hand.
// The status CLI is a real child process reading a state file.
// Usage, from this folder: node --import ./register.mjs check_call_key_names.ts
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

const agentDir = mkdtempSync(join(tmpdir(), "check-call-key-names-"));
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
const { isExplicitKey, sessionPath, unnamedWorkflow } = await import("../../compact-tool-rows/subagent-format.ts");
const { getThemeByName } = await import(PI_THEME);
const piTheme = getThemeByName("dark");
// Bright text (a style with bold set) comes back between reverse-video codes and dim text between
// faint codes; neither takes width, so a row is measured as without them and its runs can be read back.
const theme = new Proxy(piTheme, {
  get(target, key) {
    if (key === "style") return (text: string, style?: { bold?: boolean }) => (style?.bold ? `\x1b[7m${text}\x1b[27m` : target.style(text, style));
    if (key === "fg") return (color: string, text: string) => (color === "dim" ? `\x1b[2m${text}\x1b[22m` : target.fg(color, text));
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
const flat = (line: string) => plain(line).replace(/ +/g, " ");
/** The runs of a row between `open` and `close` codes, in order. */
const runs = (line: string, open: string, close: string) =>
  [...line.matchAll(new RegExp(`\\x1b\\[${open}m([^\\x1b]*)\\x1b\\[${close}m`, "g"))].map((match) => match[1].trim()).filter(Boolean);
const lit = (line: string) => runs(line, "7", "27");
const dim = (line: string) => runs(line, "2", "22");

// 1. The board's names for a workflow with no name.
const call = (key: string, agent?: string) => ({ key, gen: 1, callId: key, agent, phase: "running" });
assert.equal(isExplicitKey("finish-line"), true);
assert.equal(isExplicitKey("tasks:3"), false);
assert.equal(isExplicitKey("chain:0"), false);
assert.equal(isExplicitKey("tasks:three"), true);
assert.equal(unnamedWorkflow([call("finish-line", "implementer"), call("tasks:1", "implementer"), call("board", "reviewer")]), "finish-line, board");
assert.equal(unnamedWorkflow([call("tasks:0", "delegate"), call("tasks:1", "delegate")]), "2 delegates");
assert.equal(unnamedWorkflow([call("chain:0", "scout"), call("chain:1", "planner"), call("chain:2", "scout")]), "3 calls");
assert.equal(unnamedWorkflow([call("tasks:0"), call("tasks:1")]), "2 commands");
assert.equal(unnamedWorkflow([call("tasks:0", "delegate")]), "delegate");
assert.equal(unnamedWorkflow([]), undefined);
console.log("1 ok · explicit keys, then <n> <agent>s, then <n> calls; nothing without calls, so the workflow id");

// 2. A workflow of six calls, explicit and default keys in each state, run without a name.
const T0 = clock;
const TASK = "Repo: ~/src/app (an extension that redraws rows). Two naming problems.\nThen run the checks.";
const sealed = (key: string, agent: string, status: string) => ({
  key, gen: 1, callId: key, agent, phase: "sealed", startedAt: T0 - 90_000, endedAt: T0 - 30_000, tools: 4, result: { status, output: "done" },
});
const working = (key: string, agent: string) => ({ key, gen: 1, callId: key, agent, phase: "running", startedAt: T0 - 60_000, tools: 3 });
const KEYS = ["finish-line", "tasks:1", "board", "tasks:3", "wire", "tasks:5"];
writeFileSync(
  stateFile,
  JSON.stringify({
    "wf-keys": {
      wid: "wf-keys",
      status: "running",
      startedAt: T0 - 90_000,
      calls: [
        sealed("finish-line", "implementer", "ok"),
        sealed("tasks:1", "implementer", "ok"),
        sealed("board", "implementer", "failed"),
        sealed("tasks:3", "implementer", "failed"),
        working("wire", "implementer"),
        working("tasks:5", "implementer"),
      ],
    },
    "wf-plain": {
      wid: "wf-plain",
      status: "running",
      startedAt: T0 - 10_000,
      calls: [working("tasks:0", "delegate"), working("tasks:1", "delegate")],
    },
  }),
);
const entry = (message: object) => `${JSON.stringify({ type: "message", message })}\n`;
const asked = (id: string, name: string, args: object) => entry({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
const result = (id: string) => entry({ role: "toolResult", toolCallId: id, content: [] });
const sessions = [sessionPath(process.env.DSA_HOME, "wf-keys", "wire", 1), sessionPath(process.env.DSA_HOME, "wf-keys", "tasks:5", 1)];
for (const session of sessions) {
  mkdirSync(dirname(session), { recursive: true });
  writeFileSync(session, asked("x1", "edit", { path: "/repo/src/rows.ts" }));
}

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
const renderers = resolver("subagents", () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started") }));
const context = (id: string): any => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} });
const keysContext = context("t-keys");
const tasks = KEYS.map((key) => ({ ...(isExplicitKey(key) ? { key } : {}), agent: "implementer", task: TASK }));
const view = renderers.renderCall({ action: "run", tasks }, theme, keysContext);
renderers.renderResult({ content: [], details: { wid: "wf-keys" } }, { expanded: false, isPartial: false }, theme, keysContext);
const plainContext = context("t-plain");
renderers.renderCall({ action: "run", tasks: [{ agent: "delegate", task: "One." }, { agent: "delegate", task: "Two." }] }, theme, plainContext);
renderers.renderResult({ content: [], details: { wid: "wf-plain" } }, { expanded: false, isPartial: false }, theme, plainContext);

/** The six agent rows at `width`, in call order. */
const rows = (width: number): string[] => {
  const found = view.render(width).filter((line: string) => /[├└]/.test(plain(line)));
  assert.equal(found.length, KEYS.length, `six agent rows at ${width}: ${JSON.stringify(view.render(width).map(plain))}`);
  return found;
};
await advance(2_000);

// 3. The board names each workflow from its calls.
const boardText = (board as View).render(120).map(plain);
assert.ok(boardText.some((line) => line.includes(" finish-line, board, wire  ")), `the board names wf-keys by its explicit keys: ${JSON.stringify(boardText)}`);
assert.ok(boardText.some((line) => line.includes(" 2 delegates  ")), `the board names wf-plain by its agent: ${JSON.stringify(boardText)}`);
assert.ok(!boardText.some((line) => line.includes("wf-")), `no workflow id on the board: ${JSON.stringify(boardText)}`);
console.log(`3 ok · board: ${boardText.map((line) => line.trim().replace(/ {2,}/g, "  ")).join(" | ")}`);

// 4. Each row at 120 and at the narrow edge.
const FIRST = "Repo: ~/src/app (an extension";
const at120 = rows(120);
const [doneKey, doneDefault, failedKey, failedDefault, workKey, workDefault] = at120.map(flat);
// The agent column holds nine cells: "implementer" shows as "implemen…".
const AGENT = "implemen…";
assert.ok(doneKey.includes(`${AGENT} finish-line · ${FIRST}`), `done, explicit: ${doneKey}`);
assert.ok(failedKey.includes(`${AGENT} board · ${FIRST}`), `failed, explicit: ${failedKey}`);
assert.ok(doneDefault.includes(`${AGENT} ${FIRST}`) && !doneDefault.includes("tasks:"), `done, default: ${doneDefault}`);
assert.ok(failedDefault.includes(`${AGENT} ${FIRST}`) && !failedDefault.includes("tasks:"), `failed, default: ${failedDefault}`);
assert.ok(workKey.includes(`${AGENT} wire · editing rows.ts`), `working, explicit: ${workKey}`);
assert.ok(workDefault.includes(`${AGENT} editing rows.ts`) && !workDefault.includes("tasks:"), `working, default: ${workDefault}`);
// The key keeps the default ink; the task after it is dimmer.
for (const [index, key] of [[0, "finish-line"], [2, "board"]] as const) {
  assert.ok(!dim(at120[index]).some((run) => run.includes(key)), `the key is not dim: ${JSON.stringify(dim(at120[index]))}`);
  assert.ok(dim(at120[index]).some((run) => run.startsWith("Repo:")), `the task is dim: ${JSON.stringify(dim(at120[index]))}`);
}
assert.ok(!dim(at120[1]).some((run) => run.startsWith("Repo:")), "a default key's task keeps its ink");
assert.ok(flat(rows(64)[4]).includes(`${AGENT} wire ·`), `at 64 the working row leads with the key: ${flat(rows(64)[4])}`);
const narrowWork = flat(rows(63)[4]);
assert.ok(!narrowWork.includes("wire") && narrowWork.includes("editing rows"), `at 63 the working row shows the action alone: ${narrowWork}`);
assert.ok(flat(rows(63)[0]).includes("finish-line ·"), `at 63 a done row keeps its key: ${flat(rows(63)[0])}`);
console.log(`4 ok · 120: ${doneKey.trim()} | ${doneDefault.trim()} | ${workKey.trim()}; 63: ${narrowWork.trim()}`);

// 5. The action changes: only what differs lights, never the key.
appendFileSync(sessions[0], result("x1"));
let wide: string | undefined;
await advance(4_000, () => {
  const line = rows(120)[4];
  if (flat(line).includes("wire · thinking · last edited rows.ts")) wide = line;
  return wide !== undefined;
});
assert.ok(wide, `the row comes to say it is thinking: ${flat(rows(120)[4])}`);
assert.ok(lit(wide).length > 0 && !lit(wide).some((run) => run.includes("wire")), `the action lands, the key does not: ${JSON.stringify(lit(wide))}`);
await advance(1_000);
assert.deepEqual(lit(rows(120)[4]), [], "the landing settles");
appendFileSync(sessions[0], asked("x2", "bash", { command: "git log" }) + result("x2"));
let changed: string | undefined;
await advance(4_000, () => {
  const line = rows(120)[4];
  if (flat(line).includes("thinking · last ran git log")) changed = line;
  return changed !== undefined;
});
assert.ok(changed);
const narrowChanged = rows(50)[4];
// "edited rows.ts" and "ran git log" share no character in place, so the whole new action lights.
assert.deepEqual(lit(changed), ["ran git log"], `wide: only the new action lights: ${JSON.stringify(lit(changed))}`);
assert.deepEqual(lit(narrowChanged), ["ran git log"], `narrow: ${JSON.stringify(lit(narrowChanged))}`);
assert.ok(!dim(changed).some((run) => run.includes("wire")) && !lit(changed).some((run) => run.includes("wire")), "the key neither dims nor lights");
console.log(`5 ok · lit ${JSON.stringify(lit(changed))} at 120 and ${JSON.stringify(lit(narrowChanged))} at 50`);

// 6. Widths 8-160.
let checked = 0;
for (let width = 8; width <= 160; width++) {
  for (const [index, line] of rows(width).entries()) {
    const said = plain(line);
    assert.ok(visibleWidth(line) <= width, `${JSON.stringify(said)} is ${visibleWidth(line)} wide at ${width}`);
    assert.ok(!said.includes("\x1b"), `a style code is cut at ${width}: ${JSON.stringify(line)}`);
    const key = KEYS[index];
    if (!isExplicitKey(key)) assert.ok(!said.includes(key) && !said.includes(" · Repo"), `a default key stays hidden at ${width}: ${said}`);
    else if (said.includes("Repo")) assert.ok(said.includes(`${key} · Repo`), `the task follows the key at ${width}: ${said}`);
    if (key === "wire" && width < 64) assert.ok(!said.includes("wire"), `no key on a narrow working row at ${width}: ${said}`);
    checked++;
  }
}
console.log(`6 ok · ${checked} rows at widths 8-160 fit`);

handlers.get("session_shutdown")?.();
await settle();
rmSync(agentDir, { recursive: true, force: true });
console.log("ok · explicit keys lead done, failed and wide working rows; default keys stay hidden; only the action lands; the board names unnamed workflows by key, agent or count");

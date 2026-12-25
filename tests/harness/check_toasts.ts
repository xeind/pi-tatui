// Toasts (toasts.ts, toast-format.ts; pi-tatui/draw's toast): cards at the top right of pi's screen on
// the screen layer.
//   - timing on a fake clock: a toast slides in for SLIDE_MS on the frame clock, holds still with 0
//     frame owners, fades out on the clock, and is gone at its end with 0 layers and 0 frame owners,
//     the screen pi's own again; a question holds QUESTION_HOLD_MS;
//   - stacking: newest on top, at most 3 cards, "+N more" under them for the rest;
//   - a click on a card's ✕ closes that card and no other; a click on its title closes nothing;
//   - at widths 8-160 and heights 6-50 no toast cell lands in the last column or the bottom 4 rows,
//     no row is wider than the screen, and the newest card's first row shows;
//   - under motion "reduced" and "off" a toast draws its resting card at once, with 0 frame owners,
//     and goes at its end;
//   - each event raises one toast, once: a subagent call that ends (with its checks token), a call
//     that starts asking, a workflow of several calls that ends (one of a single call raises only its
//     call's toast), and a tool call that fails after more than 10 s (none for a quick failure, a
//     success, or a nested call); a baseline poll raises none.
// With "plugins", on the whole of pi-tatui loaded on a fake pi: `"plugins": { "confetti": false }`
// keeps toasts; `"plugins": { "overlays": false }` stops them, toast() says false and /tatui-status
// says the transcript lines show the events; `"plugins": { "toasts": false }` stops the events;
// `"toasts": { "toolFailed": false }` turns that event alone off.
// Usage, from this folder: node --import ./register.mjs check_toasts.ts [plugins]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

const failures: string[] = [];
const fail = (why: string) => failures.push(why);
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
const agentDir = mkdtempSync(join(tmpdir(), "check-toasts-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const settingsFile = join(agentDir, "pi-tatui.json");

if (process.argv[2] === "plugins") {
  const { initTheme, theme } = await import(PI_THEME);
  initTheme("dark");
  const { default: rows } = await import("../../compact-tool-rows/index.ts");
  const { toast } = await import("../../draw.ts");
  const { liveToasts, clearToasts } = await import("../../compact-tool-rows/toasts.ts");
  /** Load pi-tatui on a fake pi under `settings`; returns /tatui-status, whether toast() drew, and the tool-failure toasts. */
  async function load(settings: object): Promise<{ status: string; drew: boolean; slowFailure: number; commands: Set<string> }> {
    writeFileSync(settingsFile, JSON.stringify(settings));
    const handlers = new Map<string, Function[]>();
    const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
    const notices: string[] = [];
    const pi: any = {
      on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
      events: { on: () => () => {}, emit: () => {} },
      registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => commands.set(name, command),
      registerTool: () => {},
      registerMessageRenderer: () => {},
      registerEntryRenderer: () => {},
      registerToolRenderer: () => {},
      appendEntry: () => {},
      getThinkingLevel: () => "medium",
    };
    const ui = { theme, setWidget: () => {}, notify: (message: string) => notices.push(message), onTerminalInput: () => () => {}, setWorkingMessage: () => {}, setWorkingIndicator: () => {}, setStatus: () => {}, setTitle: () => {} };
    const ctx = { hasUI: true, ui, cwd: "/tmp", sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
    const fire = (name: string, event: object = {}) => {
      for (const fn of handlers.get(name) ?? []) fn(event, ctx);
    };
    rows(pi);
    fire("session_start");
    const drew = toast({ title: "probe", text: "drawn?", tone: "info" });
    clearToasts();
    const now = Date.now();
    const realNow = Date.now;
    fire("tool_execution_start", { toolCallId: "slow", toolName: "bash", args: { command: "make test" } });
    Date.now = () => now + 12_000;
    fire("tool_execution_end", { toolCallId: "slow", toolName: "bash", isError: true });
    Date.now = realNow;
    const slowFailure = liveToasts().length;
    clearToasts();
    await commands.get("tatui-status")!.handler("", ctx);
    fire("session_shutdown");
    return { status: notices.join("\n").split("\n").find((line) => line.startsWith("toasts:")) ?? "(no toasts line)", drew, slowFailure, commands: new Set(commands.keys()) };
  }
  const all = await load({});
  if (!all.drew || all.slowFailure !== 1 || all.status !== "toasts: on") fail(`all on: toast() ${all.drew}, slow failure toasts ${all.slowFailure}, "${all.status}"`);
  const noConfetti = await load({ plugins: { confetti: false } });
  if (!noConfetti.drew || noConfetti.slowFailure !== 1 || noConfetti.commands.has("confetti")) fail(`confetti off: toast() ${noConfetti.drew}, slow failure toasts ${noConfetti.slowFailure}, /confetti ${noConfetti.commands.has("confetti")}`);
  const noOverlays = await load({ plugins: { overlays: false } });
  if (noOverlays.drew || noOverlays.slowFailure !== 0) fail(`overlays off: toast() ${noOverlays.drew}, slow failure toasts ${noOverlays.slowFailure}`);
  if (!noOverlays.status.includes("not drawn") || !noOverlays.status.includes("transcript")) fail(`overlays off: /tatui-status says "${noOverlays.status}"`);
  const noToasts = await load({ plugins: { toasts: false } });
  if (noToasts.slowFailure !== 0 || !noToasts.status.startsWith("toasts: off")) fail(`toasts off: slow failure toasts ${noToasts.slowFailure}, "${noToasts.status}"`);
  if (!noToasts.drew) fail("toasts off: an extension's toast() no longer draws; the plugin switches pi-tatui's own events only");
  const noToolFailed = await load({ toasts: { toolFailed: false } });
  if (noToolFailed.slowFailure !== 0 || noToolFailed.status !== "toasts: on, off: toolFailed") fail(`toolFailed off: slow failure toasts ${noToolFailed.slowFailure}, "${noToolFailed.status}"`);
  rmSync(agentDir, { recursive: true });
  if (failures.length) {
    console.log(failures.map((failure) => `FAIL ${failure}`).join("\n"));
    process.exit(1);
  }
  console.log("ok · toasts and plugins: confetti off keeps them, overlays off stops them and /tatui-status says so, toasts off stops the events only, one event can be turned off");
  process.exit(0);
}

let clock = 1_000_000_000_000;
Date.now = () => clock;
// The shared frame clock never starts a real timer: only advance() draws frames.
type Clock = { frames: Map<object, (now: number) => boolean>; timer?: unknown };
const CLOCK = Symbol.for("pi-animations.frame-clock");
const frameClock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });
const MANUAL = Object.freeze({});
Object.defineProperty(frameClock, "timer", { get: () => MANUAL, set: () => {} });
// Timers on the fake clock: advance() runs each when its time comes. The harness's own waits keep the real ones.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
type FakeTimer = { at: number; run: () => void; unref(): FakeTimer };
let timers: FakeTimer[] = [];
(globalThis as any).setTimeout = (run: () => void, ms = 0) => {
  const timer: FakeTimer = { at: clock + ms, run, unref: () => timer };
  timers.push(timer);
  return timer;
};
(globalThis as any).clearTimeout = (timer: unknown) => {
  timers = timers.filter((each) => each !== timer);
};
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

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { FRAME_MS, drawFrames, setMotion } = await import("../../compact-tool-rows/frame-clock.ts");
const { installScreenFx } = await import("../../compact-tool-rows/chat-animation/screen-fx.ts");
const { attachScreenLayers, layerRegistry } = await import("../../compact-tool-rows/chat-animation/screen-layer.ts");
const { toast } = await import("../../draw.ts");
const { clearToasts, liveToasts, registerToasts } = await import("../../compact-tool-rows/toasts.ts");
const { FADE_MS, HOLD_MS, QUESTION_HOLD_MS, SLIDE_MS } = await import("../../compact-tool-rows/toast-format.ts");
const { registerSubagentTree } = await import("../../compact-tool-rows/subagent-tree.ts");

const base = Object.getPrototypeOf(TuiAltScreen.prototype) as { applyLineResets(this: object, lines: string[]): string[] };
const original = base.applyLineResets;
/** pi's own screen, without the layers. */
const own = (lines: string[]) => original.call(Object.create(base), lines);
if (!installScreenFx()) {
  console.log("FAIL the screen fx patch did not install");
  process.exit(1);
}
attachScreenLayers({ requestRender: () => {}, theme });
const blank = (columns: number, rows: number) => Array.from({ length: rows }, (_, y) => `${String(y % 10)}${".".repeat(columns - 1)}`);
const stamp = (columns: number, rows: number) => base.applyLineResets.call(Object.assign(Object.create(base), { terminal: { columns, rows }, overlayStack: [] }), blank(columns, rows));
const shown = (columns = 80, rows = 30) => stamp(columns, rows).map(plain);
const owners = () => frameClock.frames.size;
const layers = () => layerRegistry().layers.size;
/** Every toast seen, by id: what advance() saw on screen between frames. */
const seen = new Map<number, string>();
let questionHold: number | undefined;
const note = () => {
  for (const each of liveToasts()) {
    seen.set(each.id, `${each.tone}|${each.title}|${each.text}`);
    if (each.tone === "warning") questionHold = each.holdMs;
  }
};

async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = realSetTimeout(() => reject(new Error(`the status CLI did not answer (${pending} pending)`)), 30_000))),
  ]);
  realClearTimeout(timer);
}
/** Move the fake clock `ms` forward a frame at a time: due timers, then frames, then the status replies. */
async function advance(ms: number): Promise<void> {
  await settle();
  for (let moved = 0; moved < ms; moved += FRAME_MS) {
    clock += FRAME_MS;
    for (const timer of timers.filter((each) => each.at <= clock)) {
      timers = timers.filter((each) => each !== timer);
      timer.run();
    }
    const errors = drawFrames(frameClock.frames, clock);
    if (errors.length) throw errors[0];
    await settle();
    note();
  }
}
const rowOf = (lines: string[], text: string) => lines.findIndex((line) => line.includes(text));

// 1. Timing: slide in on the clock, hold still, fade on the clock, gone.
{
  if (!toast({ title: "Build", text: "412 passed", tone: "success" })) fail("toast() said it could not draw with the screen fx patch held");
  if (owners() !== 1) fail(`a toast sliding in holds ${owners()} frame owners, want 1`);
  await advance(SLIDE_MS / 2);
  const sliding = shown();
  await advance(SLIDE_MS / 2 + 2 * FRAME_MS);
  const resting = shown();
  const restingRaw = stamp(80, 30);
  if (owners() !== 0) fail(`a toast holding still keeps ${owners()} frame owners`);
  const row = rowOf(resting, "✓ Build");
  if (row !== 1) fail(`the resting card's title is on row ${row}, want 1`);
  // The box ends one column before the scrollbar's: column 77 is its last; the card is 44 wide.
  if (resting[1]?.indexOf("▌") !== 79 - 1 - 44 || resting[1][78] !== "." || resting[1][79] !== ".") fail(`the resting card is not against the right edge: ${JSON.stringify(resting[1])}`);
  if (!resting[2]?.includes("412 passed")) fail(`the card's text is not on its second row: ${JSON.stringify(resting[2])}`);
  if (!(sliding[1].indexOf("▌") > resting[1].indexOf("▌"))) fail(`halfway through its slide the card is not right of where it rests: ${JSON.stringify(sliding[1])}`);
  await advance(HOLD_MS - 4 * FRAME_MS);
  if (owners() !== 0 || stamp(80, 30).join("\n") !== restingRaw.join("\n")) fail("the card changed or ran frames while it held");
  await advance(4 * FRAME_MS + FADE_MS / 2);
  if (owners() !== 1) fail(`a fading toast holds ${owners()} frame owners, want 1`);
  const fading = stamp(80, 30);
  if (fading[1] === restingRaw[1] || !plain(fading[1]).includes("Build")) fail("halfway through its fade the card is drawn as at rest, or gone");
  await advance(FADE_MS / 2 + 2 * FRAME_MS);
  if (liveToasts().length || layers() || owners() || timers.length) fail(`after its end: ${liveToasts().length} toasts, ${layers()} layers, ${owners()} frame owners, ${timers.length} timers`);
  if (stamp(80, 30).join("\n") !== own(blank(80, 30)).join("\n")) fail("after its end the screen is not pi's own");
}

// 2. Stacking: newest on top, three cards, "+2 more".
{
  for (const n of [1, 2, 3, 4, 5]) {
    toast({ title: `toast ${n}`, text: `line ${n}`, tone: "info" });
    await advance(FRAME_MS);
  }
  await advance(SLIDE_MS + FRAME_MS);
  const lines = shown();
  const rows = [5, 4, 3].map((n) => rowOf(lines, `toast ${n}`));
  if (JSON.stringify(rows) !== JSON.stringify([1, 4, 7])) fail(`cards 5, 4, 3 are on rows ${rows}, want 1, 4, 7`);
  if (rowOf(lines, "toast 2") !== -1 || rowOf(lines, "toast 1") !== -1) fail("more than three cards show");
  if (rowOf(lines, "+2 more") !== 10) fail(`"+2 more" is on row ${rowOf(lines, "+2 more")}, want 10`);

  // 3. A click on toast 4's ✕ closes it alone; a click on toast 5's title closes nothing.
  const [entry] = [...layerRegistry().layers];
  const box = entry.drawn!.box;
  const close = lines[4].lastIndexOf("✕");
  const click = (x: number, y: number) => entry.spec.onClick!({ x: x - box.x, y: y - box.y, button: 0 });
  click(lines[1].indexOf("toast 5"), 1);
  if (liveToasts().length !== 5) fail(`a click on a title closed a toast: ${liveToasts().length} left`);
  click(close, 4);
  const titles = liveToasts().map((each) => each.title);
  if (JSON.stringify(titles) !== JSON.stringify(["toast 5", "toast 3", "toast 2", "toast 1"])) fail(`a click on toast 4's ✕ left ${JSON.stringify(titles)}`);
  const after = shown();
  if (rowOf(after, "toast 2") !== 7 || rowOf(after, "+1 more") !== 10) fail("after a close the stack did not move up");
  clearToasts();
  if (layers() || owners() || timers.length) fail(`clearToasts left ${layers()} layers, ${owners()} owners, ${timers.length} timers`);
}

// 3b. A tab, a line break and control codes: one line of plain text that fits the screen.
{
  toast({ title: "Build\tone", text: "make\t\ttest\nnow \x1b[2J\x1b]52;c;aGk=\x07end", tone: "error" });
  await advance(SLIDE_MS + 2 * FRAME_MS);
  const wide = stamp(80, 30).filter((line) => visibleWidth(line) !== 80);
  if (wide.length) fail(`a toast's tab makes a row ${visibleWidth(wide[0])} columns wide on an 80-column screen`);
  const lines = shown();
  if (!lines[1].includes("Build one") || !lines[2].includes("make test now end")) fail(`a toast with a tab and control codes draws ${JSON.stringify(lines.slice(1, 3))}`);
  clearToasts();
}

// 4. Widths 8-160, heights 6-50: never the last column or the bottom 4 rows.
{
  for (const n of [1, 2, 3]) toast({ title: `stacked ${n}`, text: "x", tone: "warning" });
  toast({ title: "a title much longer than any card is wide, so it is cut", text: "日本語のテキスト 🎉 and more words than fit", tone: "error" });
  await advance(SLIDE_MS + 2 * FRAME_MS);
  let bad = 0;
  for (let columns = 8; columns <= 160; columns++) {
    for (let rows = 6; rows <= 50; rows++) {
      const want = own(blank(columns, rows));
      const got = stamp(columns, rows);
      const why =
        got.findIndex((line) => visibleWidth(line) > columns || /\x1b(?!\[[0-9;:]*m|\]8;;)/.test(line) || /\[[0-9;:]*m/.test(plain(line))) >= 0
          ? "a row is too wide, holds a broken code or shows one as text"
          : got.slice(rows - 4).join("\n") !== want.slice(rows - 4).join("\n")
            ? "a toast cell is in the bottom 4 rows"
            : got.some((line) => plain(line).at(-1) !== ".")
              ? "a toast cell is in the last column"
              : !plain(got[1]).includes("▌")
                ? "the newest card does not show"
                : undefined;
      if (why && bad++ < 5) fail(`${columns}x${rows}: ${why}: ${JSON.stringify(got.map(plain).slice(0, 4))}`);
    }
  }
  if (bad > 5) fail(`${bad - 5} more sizes fail`);
  clearToasts();
}

// 5. Motion reduced and off: the resting card at once, no frames, gone at its end.
for (const motion of ["reduced", "off"] as const) {
  setMotion(motion);
  toast({ title: "Still", text: "no motion", tone: "info" });
  const first = shown();
  if (owners() !== 0) fail(`under motion ${motion} a toast holds ${owners()} frame owners`);
  if (first[1]?.indexOf("▌") !== 79 - 1 - 44) fail(`under motion ${motion} the card does not draw at rest at once: ${JSON.stringify(first[1])}`);
  await advance(SLIDE_MS + HOLD_MS + FADE_MS / 2);
  if (owners() !== 0 || shown()[1] !== first[1]) fail(`under motion ${motion} the card fades or runs frames`);
  await advance(FADE_MS);
  if (liveToasts().length || layers() || owners()) fail(`under motion ${motion} the toast is not gone at its end`);
  setMotion("full");
}

// 6. Events, each one toast, once.
// The tree finds the CLI through PI_CODING_AGENT_DIR/npm/node_modules/pi-durable-subagents/package.json.
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const stateFile = join(agentDir, "workflows.json");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(
  join(packageDir, "status.mjs"),
  `import { readFileSync } from "node:fs";
const workflow = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"))[process.argv[3]];
if (!workflow) { console.error("no workflow"); process.exit(1); }
console.log(JSON.stringify(workflow));
`,
);
{
  seen.clear();
  questionHold = undefined;
  const T0 = clock;
  type Call = Record<string, unknown>;
  const flows: Record<string, { calls: Call[]; attention: object[]; endedAt?: number }> = {
    "wf-a": {
      calls: [
        { key: "review", gen: 1, callId: "c1", agent: "reviewer", phase: "running", startedAt: T0 - 30_000 },
        { key: "build", gen: 1, callId: "c2", agent: "worker", phase: "running", startedAt: T0 - 30_000 },
      ],
      attention: [],
    },
    "wf-b": { calls: [{ key: "solo", gen: 1, callId: "c3", agent: "delegate", phase: "running", startedAt: T0 - 5_000 }], attention: [] },
  };
  const publish = () =>
    writeFileSync(stateFile, JSON.stringify(Object.fromEntries(Object.entries(flows).map(([wid, flow]) => [wid, { wid, status: flow.endedAt ? "done" : "running", startedAt: T0 - 30_000, endedAt: flow.endedAt, calls: flow.calls, attention: flow.attention }]))));
  publish();
  const handlers = new Map<string, Function[]>();
  let resolver: any;
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    events: { on: () => () => {} },
    registerToolRenderer: (fn: any) => (resolver = fn),
    registerEntryRenderer: () => {},
    appendEntry: () => {},
  };
  const fire = (name: string, event: object) => {
    for (const fn of handlers.get(name) ?? []) fn(event, { cwd: "/tmp", sessionManager: { getBranch: () => [] } });
  };
  registerSubagentTree(pi);
  registerToasts(pi);
  fire("session_start", {});
  const text = (value: string) => ({ render: () => [value], invalidate() {} });
  for (const [id, wid] of [["t1", "wf-a"], ["t2", "wf-b"]]) {
    const renderers = resolver("subagents", () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started") }));
    const context: any = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
    renderers.renderCall({ action: "run", tasks: flows[wid].calls.map((call) => ({ key: call.key, agent: call.agent, task: "Task." })) }, theme, context);
    renderers.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, theme, context);
  }
  await advance(5_000);
  if (seen.size) fail(`a baseline poll raised toasts: ${[...seen.values()]}`);
  // review asks; build fails; solo ends; then review answers and ends with checks pass; wf-a ends.
  flows["wf-a"].attention = [{ kind: "question", call: "c1", text: "Keep the old API?\nmore" }];
  Object.assign(flows["wf-a"].calls[1], { phase: "sealed", endedAt: T0 + 10_000, result: { status: "error", output: "broke" } });
  Object.assign(flows["wf-b"].calls[0], { phase: "sealed", endedAt: T0 + 10_000, result: { status: "ok", output: "done" } });
  flows["wf-b"].endedAt = T0 + 10_000;
  publish();
  await advance(5_000);
  flows["wf-a"].attention = [];
  Object.assign(flows["wf-a"].calls[0], { phase: "sealed", endedAt: T0 + 20_000, result: { status: "ok", output: "Reviewed.\nchecks: pass" } });
  flows["wf-a"].endedAt = T0 + 20_000;
  publish();
  await advance(10_000);
  // A tool call that fails after 12 s; one that fails after 2 s; one that succeeds after 20 s; a nested one.
  fire("tool_execution_start", { toolCallId: "slow", toolName: "bash", args: { command: "npm test" } });
  fire("tool_execution_start", { toolCallId: "quick", toolName: "bash", args: { command: "false" } });
  fire("tool_execution_start", { toolCallId: "fine", toolName: "read", args: { path: "/tmp/a" } });
  fire("tool_execution_start", { toolCallId: "slow/1", toolName: "bash", args: { command: "inner" }, parentToolCallId: "slow" });
  await advance(2_000);
  fire("tool_execution_end", { toolCallId: "quick", toolName: "bash", isError: true });
  await advance(10_000);
  fire("tool_execution_end", { toolCallId: "slow/1", toolName: "bash", isError: true, parentToolCallId: "slow" });
  fire("tool_execution_end", { toolCallId: "slow", toolName: "bash", isError: true });
  fire("tool_execution_end", { toolCallId: "slow", toolName: "bash", isError: true });
  await advance(8_000);
  fire("tool_execution_end", { toolCallId: "fine", toolName: "read", isError: false });
  note();
  const got = [...seen.values()].sort();
  const want = [
    "error|bash failed after 12s|npm test",
    "error|build  worker|failed 40s",
    "success|review  reviewer|done 50s · checks pass",
    "success|solo  delegate|done 15s",
    "error|workflow review, build ended|1 done · 1 failed · 50s",
    "warning|review  reviewer asks|Keep the old API?",
  ].sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) fail(`the events raised ${JSON.stringify(got, null, 1)}, want ${JSON.stringify(want, null, 1)}`);
  if (questionHold !== QUESTION_HOLD_MS) fail(`the question's toast holds ${questionHold} ms, want ${QUESTION_HOLD_MS}`);
  fire("session_shutdown", {});
  await advance(QUESTION_HOLD_MS);
  if (liveToasts().length || layers() || owners()) fail(`after the session ended: ${liveToasts().length} toasts, ${layers()} layers, ${owners()} frame owners`);
}

rmSync(agentDir, { recursive: true });
if (failures.length) {
  console.log(failures.slice(0, 20).map((failure) => `FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`ok · toasts: slide ${SLIDE_MS} ms, hold ${HOLD_MS} ms (questions ${QUESTION_HOLD_MS}), fade ${FADE_MS} ms on a fake clock, 0 frame owners at rest and after; 3 stacked newest first with +N; ✕ closes one; 8-160 x 6-50 clear of the last column and bottom 4 rows; reduced/off still; 6 events one toast each`);
process.exit(0);

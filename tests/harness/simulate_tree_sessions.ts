// Drive the subagent tree against a fake status CLI: when it polls a workflow and when it stops.
// Usage: node --import ./register.mjs simulate_tree_sessions.ts
// Checks: a workflow whose status call fails is not polled on the timer; a live one is polled
// every 2s until session_start leaves it off the branch; an activity event retries a failed one once;
// a call count that rises lights only its changed digits, and for no longer than 280 ms.
// Time is fake: Date.now is a counter that moves 40 ms with each frame the harness draws by hand,
// so a loaded machine cannot stretch a poll gap. The status CLI is a real child process; each
// frame waits for the replies it started before the next one.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rgbColor } from "@earendil-works/pi-tui";

let clock = 1_000_000_000_000;
Date.now = () => clock;
// The fake CLI reads the fake time from here, so its log and its start times agree with the tree's clock.
process.env.SIMULATE_TREE_NOW = String(clock);
// The shared frame clock starts a real setInterval when its `timer` is unset (`timer ??= setInterval`).
// A timer that always reads as set means it never does: only advance() below draws frames.
type Clock = { frames: Map<object, (now: number) => boolean>; timer?: unknown };
const CLOCK = Symbol.for("pi-animations.frame-clock");
const frameClock: Clock = ((globalThis as Record<symbol, Clock | undefined>)[CLOCK] ??= { frames: new Map(), timer: undefined });
clearInterval(frameClock.timer as ReturnType<typeof setInterval> | undefined);
const MANUAL = Object.freeze({});
Object.defineProperty(frameClock, "timer", { get: () => MANUAL, set: () => {} });
// Count the status calls in flight: the tree's execFile is the module's, rebound here before the tree loads.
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

const { FRAME_MS, drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { DEFAULT_TREE_SETTINGS } = await import("../../compact-tool-rows/subagent-format.ts");
const { applyTreeSettings, registerSubagentTree } = await import("../../compact-tool-rows/subagent-tree.ts");
const { applyLoaderSettings } = await import("../../compact-tool-rows/matrix-loaders.ts");

// The tree finds the CLI through PI_CODING_AGENT_DIR/npm/node_modules/pi-durable-subagents/package.json.
const agentDir = mkdtempSync(join(tmpdir(), "simulate-tree-sessions-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const log = join(agentDir, "invocations.log");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(log, "");
// Every call logs "<fake ms> <wid>". wf-live answers with a running workflow; any other wid fails.
writeFileSync(
  join(packageDir, "status.mjs"),
  `import { appendFileSync, readFileSync } from "node:fs";
const wid = process.argv[3];
const now = Number(process.env.SIMULATE_TREE_NOW);
if (!Number.isFinite(now)) { console.error("SIMULATE_TREE_NOW is not set"); process.exit(2); }
appendFileSync(${JSON.stringify(log)}, \`\${now} \${wid}\\n\`);
if (wid === "wf-mixed") {
  const call = (index, over) => ({ key: "tasks:" + index, gen: 1, callId: "m" + index, agent: "delegate", phase: "running", startedAt: now - 9000, ...over });
  console.log(JSON.stringify({ wid, status: "running", startedAt: now - 9000,
    attention: [{ kind: "question", call: "m3", text: "Keep the v1 columns?" }],
    calls: [
      call(0, { phase: "sealed", endedAt: now - 5000, result: { status: "ok" } }),
      call(1, { phase: "sealed", endedAt: now - 4000, result: { status: "ok" } }),
      call(2, { tools: 3 }),
      call(3, {}),
      call(4, { phase: "queued", startedAt: undefined, queuedFor: { detail: "after writer" } }),
    ] }));
  process.exit(0);
}
if (wid === "wf-long") {
  // Two long-running agents with call counts, as in a real workflow: the row is cut whole at narrow widths.
  const call = (index, tools) => ({ key: "tasks:" + index, gen: 1, callId: "l" + index, agent: "worker", phase: "running", startedAt: now - 107000, tools });
  console.log(JSON.stringify({ wid, status: "running", startedAt: now - 107000, calls: [call(0, 14), call(1, 29)] }));
  process.exit(0);
}
if (wid === "wf-count") {
  // One working agent whose call count rises by one at each poll, from 9: 9, 10, 11, …
  const polls = readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter((line) => line.endsWith(" wf-count")).length;
  console.log(JSON.stringify({ wid, status: "running", startedAt: now - 5000,
    calls: [{ key: "tasks:0", gen: 1, callId: "k0", agent: "worker", phase: "running", startedAt: now - 5000, tools: 8 + polls }] }));
  process.exit(0);
}
if (wid !== "wf-live") { console.error("no workflow " + wid); process.exit(1); }
console.log(JSON.stringify({ wid, status: "running", startedAt: now - 1000,
  calls: [{ key: "tasks:0", gen: 1, callId: "c1", agent: "delegate", phase: "running", startedAt: now - 1000 }] }));
`,
);
process.env.PI_CODING_AGENT_DIR = agentDir;

const calls = (wid: string) => readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith(` ${wid}`)).map((line) => Number(line.split(" ")[0]));
// A safety net only: a status call takes tens of ms; past this the harness fails rather than hangs.
const ANSWER_TIMEOUT_MS = 30_000;
/** Wait, in real time, until every status call in flight has run its callback. */
async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the status CLI did not answer within ${ANSWER_TIMEOUT_MS} ms of real time (${pending} calls pending)`)), ANSWER_TIMEOUT_MS))),
  ]);
  clearTimeout(timer);
}
/** Move the fake clock `ms` forward one frame at a time: draw the frame, wait for the status calls it started, then run `each`. */
async function advance(ms: number, each?: () => void): Promise<void> {
  await settle();
  for (let moved = 0; moved < ms; moved += FRAME_MS) {
    clock += FRAME_MS;
    process.env.SIMULATE_TREE_NOW = String(clock);
    const errors = drawFrames(frameClock.frames, clock);
    if (errors.length > 0) throw errors[0];
    await settle();
    each?.();
  }
}
const strip = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, "");
// With `coded` on, the theme writes real style codes, as pi's does, so a split code shows as text.
let coded = false;
const code = (t: string) => (coded ? `\x1b[38;2;1;2;3m${t}\x1b[39m` : t);
// With `marking` on, text drawn bright (a style with a bold setting) comes back between reverse-video
// codes, which take no width, so the row is measured and cut as without them.
let marking = false;
const LIT = /\x1b\[7m([^\x1b]*)\x1b\[27m/g;
const theme: any = {
  fg: (_c: string, t: string) => code(t),
  bg: (c: string, t: string) => `<${c}>${t}`,
  bold: (t: string) => (coded ? `\x1b[1m${t}\x1b[22m` : t),
  getColorMode: () => "truecolor",
  style: (t: string, style?: { bold?: boolean }) => (marking && style && "bold" in style ? `\x1b[7m${t}\x1b[27m` : code(t)),
  colors: { muted: rgbColor(120, 120, 120), dim: rgbColor(90, 90, 90), accent: rgbColor(0, 200, 255), warning: rgbColor(255, 158, 59), error: rgbColor(232, 36, 36), toolErrorBg: rgbColor(67, 36, 43), success: rgbColor(152, 187, 108), border: rgbColor(88, 88, 88), selectedBg: rgbColor(45, 79, 103), syntaxString: rgbColor(152, 187, 108), syntaxKeyword: rgbColor(149, 127, 184), syntaxType: rgbColor(122, 168, 159), syntaxFunction: rgbColor(126, 156, 216), text: rgbColor(200, 192, 147) },
};
const text = (value: string) => ({ render: () => value.split("\n"), invalidate() {} });

const handlers = new Map<string, Function>();
let activity: Function = () => {};
let resolver: any;
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, fn),
  events: { on: (_channel: string, fn: Function) => ((activity = fn), () => {}) },
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => (resolver = fn),
};
registerSubagentTree(pi);
const renderers = resolver("subagents", () => ({
  renderCall: () => text("subagents run delegate"),
  renderResult: (result: any) => text(`started workflow ${result.details.wid}`),
}));

/** One finished `subagents run` call whose result names `wid`; returns the view it draws (style codes kept when `raw`). */
function startRun(id: string, wid: string, task = "List the files.", raw = false) {
  const context: any = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const view = renderers.renderCall({ action: "run", agent: "delegate", task }, theme, context);
  renderers.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, theme, context);
  const show = () => view.render(100).map((line: string) => (raw ? line : strip(line)));
  return Object.assign(show, { at: (width: number): string[] => view.render(width) });
}

// 1. The status CLI fails: the package's text stays, and the timer does not call the CLI again.
const showMissing = startRun("t1", "wf-missing");
assert.equal(pending, 1, "the tree's status call runs through the harness's execFile");
await advance(5000);
assert.equal(calls("wf-missing").length, 1, "a failed workflow is fetched once, then not polled on the timer");
assert.match(showMissing().join("\n"), /started workflow wf-missing/, "a failed workflow keeps the package's text");
console.log(`1 ok · wf-missing called ${calls("wf-missing").length} time in 5s`);

// 3. An activity event retries the failed workflow once, on the next poll frame (within 2s).
activity({});
const event = clock;
await advance(2500);
assert.equal(calls("wf-missing").length, 2, "an activity event retries a failed workflow");
const wait = calls("wf-missing")[1] - event;
assert.ok(wait > 0 && wait <= 2000, `the retry comes on the next poll frame, at most one poll gap of 2000 ms after the event (got ${wait}ms)`);
await advance(2500);
assert.equal(calls("wf-missing").length, 2, "the retry happens once");
console.log(`3 ok · wf-missing called ${calls("wf-missing").length} times after one activity event`);

// 2. A live workflow is polled every 50 frames (2000 ms), and session_start with an empty branch stops it.
const showLive = startRun("t2", "wf-live");
const liveFrom = clock;
await advance(5000);
const live = calls("wf-live");
assert.ok(live.length >= 3 && live.length <= 4, `a live workflow is polled every 2s (got ${live.length} calls in 5s)`);
assert.equal(live[0], liveFrom, "a new workflow is fetched at once");
const first = live[1] - live[0];
assert.ok(first > 0 && first <= 2000, `the first poll comes on the next poll frame, at most one poll gap of 2000 ms after the fetch (got ${first}ms)`);
const gaps = live.slice(2).map((at, index) => at - live[index + 1]);
for (const gap of gaps) assert.equal(gap, 2000, `polls come exactly one poll gap of 2000 ms apart (got ${gap}ms)`);
const idle = liveFrom + 5000 - live[live.length - 1];
assert.ok(idle < 2000, `no poll is missed at the end of the 5 s (last one ${idle}ms before it)`);
assert.match(showLive().join("\n"), /└─ [⠀-⣿]{3}  delegate  List the files\./, "the live workflow draws as a tree, its working agent with a three-cell loader in the four-cell marker column");
// A task longer than the row is cut with "…"; the shimmer colours it a character at a time, so the cut must leave no style code to split.
// This theme adds no codes of its own, so any code in the line came from the cut.
const showLong = startRun("t2-long", "wf-long", `cd /home/dev/projects/storefront-admin-ui && sleep 30 && gh pr checks 412 --watch ${"x".repeat(80)}`, true);
await advance(2500);
for (const line of showLong()) assert.ok(!line.includes("\x1b"), `no style code in a cut task: ${JSON.stringify(line)}`);
// With real codes, at every width: the row is also cut whole when it is too wide, and no code may split.
coded = true;
const split: string[] = [];
for (let width = 8; width <= 160; width++) {
  for (const line of showLong.at(width)) if (strip(line).includes("\x1b") || strip(line).includes("[0m")) split.push(`${width}: ${JSON.stringify(strip(line))}`);
}
coded = false;
assert.deepEqual(split.slice(0, 3), [], `a style code split in ${split.length} tree lines`);
handlers.get("session_start")?.({}, { sessionManager: { getBranch: () => [] } });
const before = calls("wf-live").length;
await advance(5000);
assert.equal(calls("wf-live").length, before, "session_start with an empty branch stops the polling");
console.log(`2 ok · wf-live called ${live.length} times in 5s, gaps ${gaps.join(", ")}ms; none after session_start`);

// 4. A workflow with every open state: the finished agents share a row, the asking agent has a pill
// with its question under it, the queued one names its blocker, and the folded header maps the agents.
{
  const context: any = { toolCallId: "t3", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const tasks = [0, 1, 2, 3, 4].map((index) => ({ agent: "delegate", task: `Task ${index}.` }));
  const view = renderers.renderCall({ action: "run", tasks }, theme, context);
  renderers.renderResult({ content: [], details: { wid: "wf-mixed" } }, { expanded: false, isPartial: false }, theme, context);
  await advance(1500);
  // A time under 10 s has a tenth ("9.3s"); which one shows depends on when the last poll landed.
  const time = String.raw`\d+(?:\.\d)?s`;
  const show = () => view.render(100).map(strip);
  let lines = show();
  assert.equal(lines.length, 7, "by default every finished agent keeps its own row");
  assert.match(lines[2], /^ ├─ ✓    delegate  Task 1\./, "a finished agent's mark sits in a column as wide as a wave");
  assert.match(lines[3], new RegExp(String.raw`^ ├─ [⠀-⣿]{3}  delegate  Task 2\. +3 calls +${time}$`), "a working agent has a three-cell loader and no heartbeat cell");
  assert.match(lines[6], /^ └─ [⠀-⣿]{3}  delegate  queued · after writer/, "a queued agent has a loader too");
  // "loaders": "wave" gives the four-cell wave and the queued circle back.
  applyLoaderSettings("wave");
  lines = show();
  assert.match(lines[3], new RegExp(String.raw`^ ├─ [⠀-⣿]{4} delegate  Task 2\. +3 calls +${time}$`), "a working agent has a wave and no heartbeat cell");
  assert.match(lines[6], /^ └─ ○    delegate  queued · after writer/);
  applyLoaderSettings("matrix");
  // A phone: the header keeps its count and time, and each agent's time is whole at the right edge.
  const phone = view.render(45).map(strip);
  assert.match(phone[0], new RegExp(String.raw`… +1 asking · 2\/5 done · ${time}$`), "the header's call text gives way to the count and the time");
  assert.match(phone[3], new RegExp(String.raw`^ ├─ [⠀-⣿] delegate  Task 2\..* ${time}$`), "a narrow row has a one-cell spinner, not the wave, and ends in its whole duration");
  assert.doesNotMatch(phone[3], /calls/, "a narrow row drops the call count");
  // The heartbeat tide: six cells of recent beats beside a working agent's text, and none beside the others.
  applyTreeSettings({ ...DEFAULT_TREE_SETTINGS, heartbeat: "tide" });
  lines = show();
  assert.match(lines[3], new RegExp(String.raw`^ ├─ [⠀-⣿]{3}  delegate  Task 2\. +[⣀⣤⣶⣿]{6} +3 calls +${time}$`), "a working agent has a six-cell tide");
  assert.doesNotMatch(lines[2], /[⣀⣤⣶⣿]{6}/, "a finished agent has none");
  for (let width = 20; width <= 160; width++) for (const line of view.render(width)) assert.ok(strip(line).length <= width, `the tide fits ${width} columns`);
  // The rest of this case covers the drawings that settings switch on: the spinner, the heartbeat cell, the shared row.
  applyTreeSettings({ ...DEFAULT_TREE_SETTINGS, foldFinished: true, glyph: "spinner", heartbeat: "cell" });
  lines = show();
  assert.match(lines[1], /^ ├─ ✓ 2 agents done · click to expand$/);
  assert.match(lines[2], new RegExp(String.raw`^ ├─ \S delegate  Task 2\. +▁ +3 calls +${time}$`), "a working agent has a resting heartbeat cell and a call count");
  assert.match(lines[3], /^ ├─  \? asking  delegate  waiting on your answer/);
  assert.match(lines[4], /^ │  └ "Keep the v1 columns\?"$/);
  assert.match(lines[5], /^ └─ ○ delegate  queued · after writer/);
  assert.equal(lines.length, 6);
  view.handleMouse({ type: "click", button: "left", y: 1, x: 8 });
  lines = show();
  assert.equal(lines.length, 7,"a click on the shared row lists the finished agents");
  assert.match(lines[1], /^ ├─ ✓ delegate  Task 0\./);
  view.handleMouse({ type: "click", button: "left", y: 0, x: 3 });
  lines = show();
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(String.raw`▸ subagents run delegate  ✓ ✓ \S \? ○   2\/5 finished · ${time}$`), "the folded header has one spaced glyph for each agent");
  for (const narrow of [20, 40, 69]) for (const line of view.render(narrow)) assert.ok(strip(line).length <= narrow, `fits ${narrow} columns`);
  // Open again, then every width with real codes: rows cut whole at the edge must not split a code.
  view.handleMouse({ type: "click", button: "left", y: 0, x: 3 });
  coded = true;
  const splitRows: string[] = [];
  for (let width = 8; width <= 160; width++) {
    for (const line of view.render(width)) if (strip(line).includes("\x1b") || strip(line).includes("[0m")) splitRows.push(`${width}: ${JSON.stringify(strip(line))}`);
  }
  coded = false;
  assert.deepEqual(splitRows.slice(0, 3), [], `a style code split in ${splitRows.length} tree rows`);
  console.log(`4 ok · ${lines[0].trim()}`);
}

// 5. A call count that rises lands bright for at most 280 ms, and only in the digits that changed:
// 9 to 10 lights both, 10 to 11 only the last.
{
  const showCount = startRun("t5", "wf-count", "Count.");
  marking = true;
  type Seen = { at: number; count: number; lit: string };
  const frames: Seen[] = [];
  // One sample a frame: the view redraws only on a frame or a status reply, and both come before the sample.
  const sample = () => {
    const row = showCount.at(100).find((line: string) => /calls/.test(strip(line))) ?? "";
    const count = Number(/(\d+) calls/.exec(strip(row))?.[1] ?? NaN);
    // Only the count, after the gap of spaces before it: the task may sweep, and the sweep is bright too.
    const note = row.slice(row.lastIndexOf("  ", row.indexOf(" calls")));
    frames.push({ at: clock, count, lit: [...note.matchAll(LIT)].map((m) => m[1]).join("").trim() });
  };
  await settle();
  sample();
  await advance(7_000, sample);
  marking = false;
  // Each landing: the frames of one count that show lit cells.
  const landings = new Map<number, Seen[]>();
  for (const frame of frames) if (frame.lit) landings.set(frame.count, [...(landings.get(frame.count) ?? []), frame]);
  assert.ok(landings.size >= 2, `the count rose and landed at least twice in 7 s (landed ${[...landings.keys()].join(", ") || "never"})`);
  const report: string[] = [];
  for (const [count, lit] of landings) {
    const shown = frames.find((frame) => frame.count === count)?.at ?? lit[0].at;
    const lasted = lit[lit.length - 1].at - shown;
    // From the first frame that shows the new count to the last bright one: under 280 ms. At 600 ms it was 340-360 ms.
    assert.ok(lasted <= 280, `${count - 1} → ${count} calls stayed bright for ${lasted} ms`);
    const before = String(count - 1).padStart(String(count).length);
    const changed = [...String(count)].filter((digit, i) => digit !== before[i]).join("");
    for (const frame of lit) assert.equal(frame.lit, changed, `${count - 1} → ${count}: lit "${frame.lit}", want "${changed}"`);
    report.push(`${count - 1}→${count} lit "${changed}" for ${lasted} ms`);
  }
  console.log(`5 ok · ${report.join(", ")}`);
}

handlers.get("session_shutdown")?.();
rmSync(agentDir, { recursive: true, force: true });
console.log("ok");

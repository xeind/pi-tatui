// Check the dot-matrix loaders (matrix-loaders.ts) alone and in the subagent tree, with pi's dark theme:
//   - every loader, inline (3 cells) and as a badge (4 by 2), draws braille only, exactly its cells
//     wide, with every style code closed;
//   - a tree of 8 working agents fits every width from 8 to 160 and keeps the last cell blank (pi's
//     full screen draws its scrollbar there), with no style code cut in half;
//   - each agent draws the loader its action maps to ("running npm test" is equalizer, "reading x" is
//     radar-sweep), and two agents on one loader draw different frames, seeded by their keys;
//   - under the generative and calm packs each agent draws only a loader of the pack, by its key,
//     and calm plays at half speed;
//   - in reduced and off motion a loader is a still frame, and drawing one adds no frame owner;
//   - an opened agent's panel draws its loader as a badge (4 by 2) beside its first two lines, and
//     none once the agent is done;
//   - once the workflow ends the tree leaves the frame clock: 0 frame owners at rest;
//   - a frame of the 8-agent tree costs under 2 ms at p95 (best of up to 3 passes, as check_dashboard does).
// Time is fake (as in check_subagent_board.ts): Date.now moves 40 ms with each frame drawn by hand.
// Usage, from this folder: node --import ./register.mjs check_matrix_loaders.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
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

const agentDir = mkdtempSync(join(tmpdir(), "check-matrix-loaders-"));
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
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

const { FRAME_MS, drawFrames, setMotion } = await import("../../compact-tool-rows/frame-clock.ts");
const { registerSubagentTree } = await import("../../compact-tool-rows/subagent-tree.ts");
const { sessionPath } = await import("../../compact-tool-rows/subagent-format.ts");
const { rowTheme } = await import("../../compact-tool-rows/drawing.ts");
const { LOADER_CELLS, LOADER_NAMES, PACK_LOADERS, actionLoader, applyLoaderSettings, loaderStyle, loaderText, packedLoader } = await import("../../compact-tool-rows/matrix-loaders.ts");
const { getThemeByName } = await import(PI_THEME);
const theme = getThemeByName("dark");
const treeTheme = rowTheme(theme, "tree");

const failures: string[] = [];
const fail = (text: string) => failures.length < 20 && failures.push(text);
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
const BRAILLE_ONLY = /^[⠀-⣿]*$/;

async function settle(): Promise<void> {
  if (pending === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => (answered = resolve)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`the status CLI did not answer (${pending} calls pending)`)), 30_000))),
  ]);
  clearTimeout(timer);
}
async function advance(ms: number, each?: () => void): Promise<void> {
  await settle();
  for (let moved = 0; moved < ms; moved += FRAME_MS) {
    clock += FRAME_MS;
    const errors = drawFrames(frameClock.frames, clock);
    if (errors.length > 0) throw errors[0];
    await settle();
    each?.();
  }
}

// 1. Each loader alone: braille only, exactly its cells, every style code closed. No frame owner.
if (loaderStyle() !== "matrix") fail(`the default loader style is ${loaderStyle()}, not matrix`);
let cellsDrawn = 0;
for (const motion of ["full", "reduced", "off"] as const) {
  setMotion(motion);
  for (const name of LOADER_NAMES) {
    for (const size of ["inline", "badge"] as const) {
      const { columns, rows } = LOADER_CELLS[size];
      const stills = new Set<string>();
      for (let step = 0; step < 50; step++) {
        const lines = loaderText(name, theme, { now: clock + step * 97, key: "k", size, quiet: step % 2 === 1 });
        if (lines.length !== rows) fail(`${name} ${size} drew ${lines.length} rows, not ${rows}`);
        for (const line of lines) {
          const text = plain(line);
          if (!BRAILLE_ONLY.test(text)) fail(`${name} ${size} drew something not braille: ${JSON.stringify(text)}`);
          if (visibleWidth(line) !== columns) fail(`${name} ${size} is ${visibleWidth(line)} cells wide, not ${columns}`);
          if (!line.endsWith("\x1b[39m")) fail(`${name} ${size} leaves its colour open: ${JSON.stringify(line)}`);
          cellsDrawn += columns;
        }
        if (step % 2 === 0) stills.add(lines.map(plain).join("/"));
      }
      if (motion !== "full" && stills.size !== 1) fail(`${name} ${size} moves in ${motion} motion: ${stills.size} frames`);
    }
  }
}
setMotion("full");
if (frameClock.frames.size !== 0) fail(`drawing loaders added ${frameClock.frames.size} frame owners`);

// 2. A tree of 8 working agents. Each has a session file that says what it does now.
const T0 = clock;
const ACTIONS: Record<string, { name: string; arguments: Record<string, unknown> } | undefined> = {
  "test-runner": { name: "bash", arguments: { command: "npm test" } },
  reader: { name: "read", arguments: { path: "src/drawing.ts" } },
  "sleeper-a": { name: "bash", arguments: { command: "sleep 20" } },
  "sleeper-b": { name: "bash", arguments: { command: "sleep 20" } },
  editor: { name: "edit", arguments: { path: "src/a.ts" } },
  shipper: { name: "bash", arguments: { command: "git push origin main" } },
  "日本語-agent": { name: "grep", arguments: { pattern: "x" } },
  thinker: undefined,
};
const keys = Object.keys(ACTIONS);
const workflow = (status: string) => ({
  "wf-eight": {
    wid: "wf-eight",
    name: "eight agents",
    status,
    startedAt: T0 - 60_000,
    ...(status === "running" ? {} : { endedAt: T0 }),
    calls: keys.map((key, index) => ({
      key,
      gen: 1,
      callId: `c${index}`,
      agent: "delegate",
      phase: status === "running" ? "running" : "sealed",
      startedAt: T0 - 50_000,
      tools: 3,
      ...(status === "running" ? {} : { endedAt: T0, result: { status: "ok" } }),
    })),
  },
});
writeFileSync(stateFile, JSON.stringify(workflow("running")));
for (const [key, tool] of Object.entries(ACTIONS)) {
  if (!tool) continue;
  const file = sessionPath(process.env.DSA_HOME, "wf-eight", key, 1);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ message: { role: "assistant", content: [{ type: "toolCall", id: `x-${key}`, ...tool }] } })}\n`);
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
const ui = { setWidget: () => {} };
registerSubagentTree(pi);
handlers.get("session_start")?.({}, { hasUI: true, ui, sessionManager: { getBranch: () => [] } });
const text = (value: string) => ({ render: () => [value], invalidate() {} });
const renderers = resolver("subagents", () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started wf-eight") }));
const context: any = { toolCallId: "t-eight", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const view = renderers.renderCall({ action: "run", tasks: keys.map((key) => ({ key, agent: "delegate", task: `Task of ${key}.` })) }, theme, context);
renderers.renderResult({ content: [], details: { wid: "wf-eight" } }, { expanded: false, isPartial: false }, theme, context);
await advance(3_000);
// The reader's panel is open from here on: its badge is drawn in every width below.
const readerAt = (view.render(140) as string[]).map(plain).findIndex((line) => line.includes("reader · "));
view.handleMouse({ type: "click", button: "left", x: 12, y: readerAt });
/** The opened panel's badge: the 4 cells before "  Task" and before the task's first line, or undefined. */
const badgeOf = (lines: string[]): string[] | undefined => {
  const at = lines.map(plain).findIndex((line) => /│ [⠀-⣿]{4}  Task/.test(line));
  return at < 0 ? undefined : [0, 1].map((row) => /│ ([⠀-⣿]{4})  /.exec(plain(lines[at + row]))?.[1] ?? "");
};

// 2a. Widths 8 to 160: every line fits and leaves the last cell blank; no style code is cut.
let linesChecked = 0;
for (let width = 8; width <= 160; width++) {
  for (const line of view.render(width) as string[]) {
    linesChecked++;
    if (visibleWidth(line) > width - 1) fail(`at ${width} a line is ${visibleWidth(line)} wide and reaches the scrollbar cell: ${JSON.stringify(plain(line))}`);
    if (plain(line).includes("\x1b")) fail(`at ${width} a style code is cut: ${JSON.stringify(line)}`);
  }
}

// 2b. Each agent's row starts with the loader of its action, drawn as loaderText draws it now.
const rowOf = (lines: string[], key: string) => lines.map(plain).find((line) => line.includes(`${key} · `) || line.includes(`Task of ${key}`)) ?? "";
const cellsOf = (row: string) => /[├└]─ ([⠀-⣿]{3}) /.exec(row)?.[1];
const lines = view.render(140) as string[];
const want: Record<string, string> = { "test-runner": "equalizer", reader: "radar-sweep", editor: "weave", shipper: "commit-rail", "日本語-agent": "scanner", "sleeper-a": "cascade" };
for (const [key, name] of Object.entries(want)) {
  const drawn = cellsOf(rowOf(lines, key));
  const expected = plain(loaderText(name as never, treeTheme, { now: clock, key })[0]);
  if (drawn !== expected) fail(`${key} draws ${drawn}, not ${name} (${expected}): ${rowOf(lines, key)}`);
}
if (actionLoader("running npm test") !== "equalizer") fail("running npm test does not map to equalizer");
// 2b'. The opened panel draws the reader's loader at badge size (4 by 2) beside its first two lines.
const badge = badgeOf(lines);
const wantBadge = loaderText("radar-sweep", treeTheme, { now: clock, key: "reader", size: "badge" }).map(plain);
if (!badge || badge.join("/") !== wantBadge.join("/")) fail(`the reader's panel draws ${badge?.join("/")}, not radar-sweep's badge ${wantBadge.join("/")}`);
// 2c. Two agents on one loader (cascade, for sleep 20) never draw the same frames.
let same = 0;
let frames = 0;
await advance(2_000, () => {
  const now = view.render(140) as string[];
  frames++;
  if (cellsOf(rowOf(now, "sleeper-a")) === cellsOf(rowOf(now, "sleeper-b"))) same++;
});
if (same > frames / 4) fail(`sleeper-a and sleeper-b drew the same cells in ${same} of ${frames} frames`);

// 2d. Packs: generative and calm draw only their own loaders, one per agent by its key, whatever it
// does; calm plays at half speed. Semantic is 2b.
for (const pack of ["generative", "calm"] as const) {
  applyLoaderSettings("matrix", pack);
  const packed = view.render(140) as string[];
  for (const key of keys) {
    const name = packedLoader("equalizer", key);
    if (!PACK_LOADERS[pack].includes(name)) fail(`${pack}: ${key} takes ${name}, not one of ${PACK_LOADERS[pack].join(", ")}`);
    const drawn = cellsOf(rowOf(packed, key));
    const expected = plain(loaderText(name, treeTheme, { now: clock, key })[0]);
    if (drawn !== expected) fail(`${pack}: ${key} draws ${drawn}, not ${name} (${expected})`);
  }
  const paced = plain(loaderText("tide", treeTheme, { now: clock, key: "k" })[0]);
  applyLoaderSettings("matrix", "semantic");
  const slowed = plain(loaderText("tide", treeTheme, { now: clock, key: "k", slow: pack === "calm" ? 2 : 1 })[0]);
  if (paced !== slowed) fail(`${pack} plays tide at the wrong pace: ${paced}, want ${slowed}`);
}
applyLoaderSettings("matrix", "semantic");

// 2e. A call that goes silent, and speaks again, slows and speeds its loader up from the frame it is on.
for (const name of LOADER_NAMES) {
  const at = (now: number, slow: number) => plain(loaderText(name, treeTheme, { now, key: `silent-${name}`, slow }).join("/"));
  if (at(clock, 4) !== at(clock, 1)) fail(`${name} jumps to another frame when it speaks again`);
  const spoke = at(clock + 5_000, 1);
  if (at(clock + 5_000, 4) !== spoke) fail(`${name} jumps to another frame when it goes silent`);
  if (at(clock + 9_000, 4) !== at(clock + 9_000, 1)) fail(`${name} jumps to another frame when it speaks again after 4 s`);
}

// 3. A frame of the 8-agent tree: under 2 ms at p95. A busy machine can slow every frame of one pass;
// a real regression is slow on every pass, so up to 3 passes and the lowest counts.
async function measure(): Promise<number> {
  const times: number[] = [];
  await advance(4_000, () => {
    const start = performance.now();
    view.render(160);
    times.push(performance.now() - start);
  });
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length * 0.95)];
}
let p95 = await measure();
for (let pass = 1; pass < 3 && p95 >= 2; pass++) p95 = Math.min(p95, await measure());
if (p95 >= 2) fail(`a frame of the 8-agent tree costs ${p95.toFixed(2)} ms at p95`);

// 4. Reduced and off motion: the loaders in the tree hold still, and the tree stays the one frame owner.
for (const motion of ["reduced", "off"] as const) {
  setMotion(motion);
  const owners = frameClock.frames.size;
  const before = (view.render(140) as string[]).map(plain).join("\n");
  await advance(1_200);
  const after = (view.render(140) as string[]).map(plain).join("\n");
  const moved = keys.filter((key) => cellsOf(rowOf(before.split("\n"), key)) !== cellsOf(rowOf(after.split("\n"), key)));
  if (moved.length) fail(`in ${motion} motion these loaders moved: ${moved.join(", ")}`);
  if (frameClock.frames.size !== owners) fail(`in ${motion} motion the frame owners went from ${owners} to ${frameClock.frames.size}`);
}
setMotion("full");

// 5. The workflow ends: the tree leaves the frame clock.
writeFileSync(stateFile, JSON.stringify(workflow("done")));
await advance(6_000);
if (frameClock.frames.size !== 0) fail(`${frameClock.frames.size} frame owners at rest`);
if (badgeOf(view.render(140) as string[])) fail("a done agent's panel still draws a badge");

rmSync(agentDir, { recursive: true, force: true });
if (failures.length) {
  for (const failure of failures) console.log(`FAIL ${failure}`);
  process.exit(1);
}
console.log(
  `ok · ${LOADER_NAMES.length} loaders braille-only at inline and badge size (${cellsDrawn} cells), still in reduced and off; 8-agent tree fits 8-160 (${linesChecked} lines), loaders by action, keyed frames differ; frame p95 ${p95.toFixed(2)} ms; 0 frame owners at rest`,
);

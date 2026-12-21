// Check the hover tint: the line under the pointer is drawn on selectedBg from its first cell to its
// last, including the animated cells (matrix loader, wave, shimmer, sweep) that close their own
// colours. A cell that sets its own background (the asking pill) keeps it.
//   - the subagent tree: its header, a working agent (loader), an asking agent (pill), a queued
//     agent and a done agent, with "loaders" matrix and wave, and the working agent's panel open
//     (its badge loader under matrix; the panel's own lines take no hover);
//   - the compact tool rows: a running `npm test` and a running edit (loader or wave, shimmer);
//   - at every width from 8 to 160, at several frames.
// The board above the editor takes no hover, so it is not checked here.
// Time is fake (as in check_matrix_loaders.ts): Date.now moves 40 ms with each frame drawn by hand.
// Usage, from this folder: node --import ./register.mjs check_hover_bg.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

const agentDir = mkdtempSync(join(tmpdir(), "check-hover-bg-"));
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

const { FRAME_MS, drawFrames } = await import("../../compact-tool-rows/frame-clock.ts");
const { hoverLine } = await import("../../compact-tool-rows/drawing.ts");
const { applyLoaderSettings } = await import("../../compact-tool-rows/matrix-loaders.ts");
const { sessionPath } = await import("../../compact-tool-rows/subagent-format.ts");
const { default: extension } = await import("../../compact-tool-rows/index.ts");
const { getThemeByName } = await import(PI_THEME);
const theme = getThemeByName("dark");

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

/**
 * The background each visible cell of `line` is drawn on, as the terminal reads the line's SGR
 * codes: undefined where nothing sets one (the terminal's own background shows), else the code.
 */
function cellBackgrounds(line: string): { char: string; bg: string | undefined }[] {
  const cells: { char: string; bg: string | undefined }[] = [];
  let bg: string | undefined;
  for (let i = 0; i < line.length; ) {
    const osc = /^\x1b\]8;[^\x07]*\x07/.exec(line.slice(i));
    if (osc) {
      i += osc[0].length;
      continue;
    }
    const sgr = /^\x1b\[([0-9;:]*)m/.exec(line.slice(i));
    if (sgr) {
      const params = sgr[1] === "" ? [0] : sgr[1].split(/[;:]/).map(Number);
      for (let p = 0; p < params.length; p++) {
        const code = params[p];
        if (code === 0 || code === 49) bg = undefined;
        else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) bg = String(code);
        else if (code === 48) {
          const length = params[p + 1] === 2 ? 5 : 3;
          bg = params.slice(p, p + length).join(";");
          p += length - 1;
        } else if (code === 38) p += params[p + 1] === 2 ? 4 : 2;
      }
      i += sgr[0].length;
      continue;
    }
    const char = String.fromCodePoint(line.codePointAt(i) ?? 32);
    cells.push({ char, bg });
    i += char.length;
  }
  return cells;
}

const failures: string[] = [];
const fail = (text: string) => failures.length < 20 && failures.push(text);
let cellsChecked = 0;
let linesChecked = 0;
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");

/** Hover each line of `view` that `wanted` picks, at every width, and check its cells. */
function checkView(name: string, view: { render(width: number): string[] }, wanted: (plainLine: string) => boolean): number {
  let hovered = 0;
  for (let width = 8; width <= 160; width++) {
    hoverLine(view, undefined, () => {});
    const unhovered = view.render(width);
    for (let line = 0; line < unhovered.length; line++) {
      if (!wanted(plain(unhovered[line]))) continue;
      hoverLine(view, line, () => {});
      const drawn = view.render(width)[line];
      hoverLine(view, undefined, () => {});
      if (drawn === undefined) continue;
      hovered++;
      linesChecked++;
      const cells = cellBackgrounds(drawn);
      cellsChecked += cells.length;
      const bare = cells.findIndex((cell) => cell.bg === undefined);
      if (bare >= 0) fail(`${name} at ${width}: cell ${bare} ${JSON.stringify(cells[bare].char)} of ${JSON.stringify(plain(drawn))} is off the hover tint`);
    }
  }
  return hovered;
}

// The pi the extension registers with, and the tool renderer chain as pi resolves it.
const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  appendEntry: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
};
extension(pi);
const ctx: any = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, theme, notify: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: any) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const text = (value: string) => ({ render: () => [value], invalidate() {} });
const base = () => ({ renderCall: () => text("subagents run"), renderResult: () => text("started") });
const resolve = (tool: string) => resolvers.reduceRight((next, resolver) => () => resolver(tool, next), base)();

// 1. A tree with one agent in each state that draws a marker.
const T0 = clock;
const calls = [
  { key: "worker", phase: "running" },
  { key: "asker", phase: "running" },
  { key: "waiter", phase: "queued" },
  { key: "finisher", phase: "sealed", endedAt: T0 - 1_000, result: { status: "ok" } },
].map((call, index) => ({ gen: 1, callId: `c${index}`, agent: "delegate", startedAt: T0 - 30_000, tools: 2, ...call }));
writeFileSync(
  stateFile,
  JSON.stringify({ "wf-hover": { wid: "wf-hover", name: "hover", status: "running", startedAt: T0 - 30_000, calls, attention: [{ kind: "question", call: "c1", text: "Push?" }] } }),
);
const session = sessionPath(process.env.DSA_HOME, "wf-hover", "worker", 1);
mkdirSync(dirname(session), { recursive: true });
writeFileSync(session, `${JSON.stringify({ message: { role: "assistant", content: [{ type: "toolCall", id: "x1", name: "bash", arguments: { command: "npm test" } }] } })}\n`);
const tree = resolve("subagents");
const treeContext: any = { toolCallId: "t-tree", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const treeView = tree.renderCall({ action: "run", tasks: calls.map((call) => ({ key: call.key, agent: "delegate", task: `Task of ${call.key}.` })) }, theme, treeContext);
tree.renderResult({ content: [], details: { wid: "wf-hover" } }, { expanded: false, isPartial: false }, theme, treeContext);

// 2. Two running tool rows.
const tools: Record<string, { name: string; args: Record<string, unknown> }> = {
  "r-test": { name: "bash", args: { command: "npm test" } },
  "r-edit": { name: "edit", args: { path: "/tmp/auth.ts" } },
};
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: Object.entries(tools).map(([id, tool]) => ({ type: "toolCall", id, name: tool.name, arguments: tool.args })) } });
const toolViews = Object.entries(tools).map(([id, tool]) => {
  const context: any = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const view = resolve(tool.name).renderCall(tool.args, theme, context);
  emit("tool_execution_start", { toolCallId: id, toolName: tool.name, args: tool.args });
  return { id, view };
});
await advance(2_500);
// The worker's panel is open, with its badge loader under matrix: the rows around it still tint whole.
const workerAt = treeView.render(140).map(plain).findIndex((line: string) => /[├└]─/.test(line) && line.includes("worker · "));
if (workerAt < 0) fail("no worker row to open");
treeView.handleMouse({ type: "click", button: "left", x: 12, y: workerAt });
if (!treeView.render(140).map(plain).some((line: string) => /│ [⠀-⣿]{4}  Task/.test(line))) fail("the worker's opened panel draws no badge");

const treeRow = (line: string) => /[├└]─|subagents run/.test(line);
let hovered = 0;
for (const loaders of ["matrix", "wave"] as const) {
  applyLoaderSettings(loaders);
  for (let frame = 0; frame < 4; frame++) {
    await advance(170);
    hovered += checkView(`tree (${loaders})`, treeView, treeRow);
    for (const { id, view } of toolViews) hovered += checkView(`tool row ${id} (${loaders})`, view, (line) => line.trim().length > 0);
  }
}
applyLoaderSettings("matrix");
if (hovered === 0) fail("no line was hovered");

rmSync(agentDir, { recursive: true, force: true });
if (failures.length) {
  for (const failure of failures) console.log(`FAIL ${failure}`);
  process.exit(1);
}
console.log(`ok · ${linesChecked} hovered lines (tree rows and running tool rows, loaders matrix and wave, 4 frames, widths 8-160): all ${cellsChecked} cells on the hover tint or their own background`);
process.exit(0);

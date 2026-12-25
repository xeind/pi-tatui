// Check "colors" in pi-tatui.json on the views pi-tatui draws, mounted as pi mounts them (the mount of
// check_scrollbar_tool_rows.ts), with pi's dark theme:
//   - a top-level token applies everywhere: a failed tool row's ✗ takes "error";
//   - each part's own colours apply in that part: the running row's wave ("waves"), the subagent tree
//     ("tree"), the board above the editor ("board"), a subagent's finish line ("finishLine") and the
//     waiting row of the phase line ("phase"); the colour lands in the rows' escape codes;
//   - a part's colour wins over the top-level one there, and only there;
//   - anything unset keeps pi's theme: a done tool row's ✓ takes pi's own success code;
//   - a bad entry is ignored, so the row draws what it would without it, and the session-start
//     warning names it, as it names a wrong setting that only the schema checks.
// Usage, from this folder: node --import ./register.mjs check_color_overrides.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseColor, rgbColor } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";

let clock = 1_000_000_000_000;
Date.now = () => clock;

const COLORS = {
  error: "#C34043",
  waves: { accent: "#A1B2C3" },
  tree: { success: "#12B812", error: "#E11D48", acent: "#000000" },
  board: { warning: "#D4A414" },
  finishLine: { success: "#13C913", error: "red" },
  phase: { warning: "#E5B515" },
};
/** Settings no loader reads at session start: only the schema knows they are wrong. */
const WRONG = { toasts: { question: "no" }, motoin: "full" };
const BAD = ['"tree.acent" is not a theme token', '"finishLine.error" must be a theme token or "#rrggbb"', '"toasts.question" must be', 'unknown "motoin"'];

// A stand-in for the pi-durable-subagents status CLI, reading the workflow from a file the check rewrites.
const agentDir = mkdtempSync(join(tmpdir(), "check-color-overrides-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
const stateFile = join(agentDir, "workflow.json");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(join(packageDir, "status.mjs"), `import { readFileSync } from "node:fs";\nconsole.log(readFileSync(${JSON.stringify(stateFile)}, "utf8"));\n`);
const call = (key: string, phase: string, status?: string) => ({
  key, gen: 1, callId: key, agent: "implementer", phase, startedAt: clock - 90_000, tools: 4,
  ...(status ? { endedAt: clock - 1_000, result: { status, output: "done" } } : {}),
});
const workflow = (status: string, calls: object[], attention: object[] = []) =>
  writeFileSync(stateFile, JSON.stringify({ wid: "wf-colours", status, startedAt: clock - 90_000, calls, attention }));
workflow("running", [call("ask-call", "running"), call("pass-call", "running"), call("fail-call", "running")], [{ kind: "question", call: "ask-call", text: "Push to origin?" }]);
// The marks checked here are the waves and the tree's state glyphs, which "loaders": "matrix" replaces.
writeFileSync(join(agentDir, "pi-tatui.json"), JSON.stringify({ colors: COLORS, loaders: "wave", ...WRONG }));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.DSA_HOME = join(agentDir, "dsa");

const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const piModule = await import("@earendil-works/pi-coding-agent");
const { ToolExecutionComponent } = piModule;
const { default: compactToolRows } = await import("../../compact-tool-rows/index.ts");
const { FINISH_ENTRY } = await import("../../compact-tool-rows/subagent-finish.ts");
const { WAITING_RISE_MS, WAITING_SETTLE_MS } = await import("../../compact-tool-rows/phase-format.ts");
const { ownHueRamp } = await import("../../compact-tool-rows/wave-colour.ts");

const handlers = new Map<string, Function[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
const tools = new Map<string, any>();
const entryRenderers = new Map<string, Function>();
const entries: { type: string; data: unknown }[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: () => {},
  registerShortcut: () => {},
  registerFlag: () => {},
  getFlag: () => undefined,
  getThinkingLevel: () => "high",
  registerTool: (tool: any) => tools.set(tool.name, tool),
  registerToolRenderer: (fn: any) => resolvers.push(fn),
  registerEntryRenderer: (type: string, fn: Function) => entryRenderers.set(type, fn),
  registerMessageRenderer: () => {},
  appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
  sendMessage: () => {},
};
compactToolRows(pi);
const tui: any = { requestRender: () => {}, terminal: { rows: 60 }, mode: "fullscreen" };
const widgets = new Map<string, { render(width: number): string[] }>();
const notices: string[] = [];
const ui: any = {
  theme,
  notify: (message: string) => notices.push(message),
  onTerminalInput: () => () => {},
  setWidget: (key: string, factory?: Function) => (factory ? widgets.set(key, factory(tui, theme)) : widgets.delete(key)),
  setStatus: () => {},
  setWorkingMessage: () => {},
  setWorkingIndicator: () => {},
  setTitle: () => {},
};
const ctx: any = { hasUI: true, ui, cwd: "/repo", model: { id: "m" }, thinkingLevel: "high", sessionManager: { getBranch: () => [], getEntries: () => [], getSessionName: () => undefined }, getContextUsage: () => undefined };
const emit = (name: string, event: object = {}) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start");
const text = (value: string) => ({ render: () => [value], invalidate() {} });
tools.set("subagents", { name: "subagents", renderCall: () => text("subagents run"), renderResult: () => text("started") });
const builtIn: Record<string, (cwd: string) => unknown> = { bash: piModule.createBashToolDefinition };
const definition = (tool: string): any => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(tool, next), () => tools.get(tool) ?? builtIn[tool]?.("/repo"))();

let callCount = 0;
/** One tool call run as pi runs it; returns its component. */
function runCall(tool: string, args: object, result?: { text: string; details?: object; isError?: boolean }): any {
  const id = `call-${++callCount}`;
  const message = { role: "assistant", content: [{ type: "toolCall", id, name: tool, arguments: args }] };
  emit("message_start", { message: { role: "user", content: [{ type: "text", text: "go" }] } });
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message });
  emit("message_end", { message });
  const view = new ToolExecutionComponent(tool, id, args, {}, definition(tool), tui, "/repo");
  view.setArgsComplete();
  emit("tool_execution_start", { toolCallId: id, toolName: tool, args });
  view.markExecutionStarted();
  if (result) {
    const { text, details, isError = false } = result;
    view.updateResult({ content: [{ type: "text", text }], details, isError, durationMs: 1_200 }, false);
    emit("tool_execution_end", { toolCallId: id, toolName: tool, result: { content: [{ type: "text", text }], details }, isError });
  }
  return view;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07]*\x07/g, "");
async function until(what: string, ready: () => boolean): Promise<void> {
  for (let waited = 0; !ready(); waited += 50) {
    if (waited > 20_000) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}
/** The code pi's theme writes for a colour, and for one of its own tokens. */
const code = (color: unknown) => theme.style("\0", { fg: color }).split("\0")[0];
const hex = (value: string) => code(parseColor(value));
const own = (token: string) => theme.fg(token, "\0").split("\0")[0];
/** The code just before `glyph` in `line`: the colour it is drawn in. */
const codeBefore = (line: string, glyph: string): string | undefined => {
  const at = line.indexOf(glyph);
  return at < 0 ? undefined : /(\x1b\[[0-9;]*m)+$/.exec(line.slice(0, at))?.[0];
};

const failures: string[] = [];
const expect = (what: string, line: string | undefined, glyph: string, wanted: string) => {
  const drawn = line === undefined ? undefined : codeBefore(line, glyph);
  if (!drawn?.includes(wanted)) failures.push(`${what}: ${glyph} drawn with ${JSON.stringify(drawn)}, wanted ${JSON.stringify(wanted)} in ${JSON.stringify(line)}`);
};
const lineWith = (lines: string[], word: string) => lines.find((line) => plain(line).includes(word));
/** A tool row's line: the first with text on it. */
const rowOf = (view: { render(width: number): string[] }) => view.render(100).find((line) => plain(line).trim());

// 1. The warning at session start names each bad entry, and only those.
const warning = notices.find((notice) => notice.includes("pi-tatui.json")) ?? "";
for (const phrase of BAD) if (!warning.includes(phrase)) failures.push(`the session-start warning lacks ${phrase}: ${JSON.stringify(warning)}`);
if (warning.split(";").length !== BAD.length) failures.push(`the session-start warning names more than the bad entries: ${JSON.stringify(warning)}`);

// 2. Tool rows, drawn an hour after they end, at rest: the top-level error, pi's own success, and the
// waves' accent in the running wave.
const failed = runCall("bash", { command: "false" }, { text: "exit 1", isError: true });
const done = runCall("bash", { command: "true" }, { text: "" });
clock += 3_600_000;
expect("failed tool row", rowOf(failed), "✗", hex(COLORS.error));
expect("done tool row", rowOf(done), "✓", own("success"));
const waveCodes = (base: string) => ownHueRamp([1, 3, 5].map((at) => parseInt(base.slice(at, at + 2), 16)) as [number, number, number]).map(([r, g, b]) => code(rgbColor(r, g, b)));
const running: string = rowOf(runCall("bash", { command: "sleep 30" })) ?? "";
const runningCodes: string[] = running.match(/\x1b\[[0-9;]*m/g) ?? [];
if (!waveCodes(COLORS.waves.accent).some((wanted) => runningCodes.includes(wanted))) failures.push(`running row: no cell of the waves' accent ramp in ${JSON.stringify(running)}`);

// 3. The tree, then the board while the workflow is live.
const tree = runCall("subagents", { action: "run", tasks: [{ key: "ask-call", agent: "implementer", task: "t" }] }, { text: "started workflow wf-colours", details: { wid: "wf-colours" } });
await until("the tree to draw its calls", () => tree.render(120).some((line: string) => plain(line).includes("pass-call")));
await until("the board", () => widgets.has("subagent-board"));
const board = widgets.get("subagent-board")!.render(120);
expect("board, asking", lineWith(board, "asking"), "asking", hex(COLORS.board.warning));

// 4. The calls end: the tree's own success and error, and the finish lines.
clock += 5_000;
workflow("done", [call("ask-call", "sealed", "ok"), call("pass-call", "sealed", "ok"), call("fail-call", "sealed", "failed")]);
await until("the tree to show the ended calls", () => tree.render(120).some((line: string) => plain(line).includes("✗")));
const treeLines = tree.render(120);
expect("tree, done", lineWith(treeLines, "pass-call"), "✓", hex(COLORS.tree.success));
expect("tree, failed", lineWith(treeLines, "fail-call"), "✗", hex(COLORS.tree.error));
await until("the finish lines", () => entries.filter((entry) => entry.type === FINISH_ENTRY).length >= 2);
const finish = (key: string) => {
  const entry = entries.find((e) => e.type === FINISH_ENTRY && (e.data as { key: string }).key === key);
  return entry ? entryRenderers.get(FINISH_ENTRY)!(entry, {}, theme).render(100)[0] : undefined;
};
expect("finish line, done", finish("pass-call"), "✓", hex(COLORS.finishLine.success));
// Its own error is bad and ignored: the top-level error, as without the entry.
expect("finish line, failed", finish("fail-call"), "✗", hex(COLORS.error));

// 5. The phase line's waiting row, once it rests.
emit("ui_prompt_start", { title: "Pick one", kind: "select" });
clock += WAITING_RISE_MS + WAITING_SETTLE_MS + 100;
const waiting = widgets.get("phase-line")?.render(100)[0];
expect("phase line, waiting", waiting, "Waiting for you", hex(COLORS.phase.warning));
emit("ui_prompt_end", {});

emit("session_shutdown");
rmSync(agentDir, { recursive: true, force: true });
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
console.log(`ok · top-level, waves, tree, board, finishLine and phase colours land in the drawn codes; unset tokens keep pi's; ${BAD.length} bad entries ignored and named`);
process.exit(0);

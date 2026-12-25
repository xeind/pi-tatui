// Case A7 of ~/.agents/lab/animation-demos/animation-review-handoff.md: the cost of one full render pass.
// Scene: 300 finished assistant messages (hidden thinking, text, one tool call each) with their 300
// finished tool rows, one subagents row whose workflow has 16 agents, and 10 running tool rows.
// Usage, from this folder: gtimeout 120 node --import ./register.mjs measure_frame_cost.ts [width]
// Prints p50, p95 and max of a pass taken on a fresh animation frame, the same for a pass that hits
// every cache, a breakdown by kind of component, and the share of the thinking-line wrapper.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Container, truncateToWidth } from "@earendil-works/pi-tui";
import { AssistantMessageComponent, getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import extension from "../../compact-tool-rows/index.ts";

const WIDTH = Number(process.argv[2] ?? 120);
const FINISHED = 300;
const AGENTS = 16;
const RUNNING = 10;
const WARMUP_FRAMES = 20;
const FRAMES = 250;
const FRAME_GAP_MS = 45;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const strip = (s: string) => s.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;:]*m/g, "");
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const summary = (values: number[]) =>
  `p50 ${percentile(values, 50).toFixed(2)} ms · p95 ${percentile(values, 95).toFixed(2)} ms · max ${Math.max(...values).toFixed(2)} ms · n ${values.length}`;

// A fake status CLI for the subagent tree, after simulate_tree_sessions.ts: one workflow of 16 agents.
const agentDir = mkdtempSync(join(tmpdir(), "measure-frame-cost-"));
const packageDir = join(agentDir, "npm/node_modules/pi-durable-subagents");
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "pi-durable-subagents", bin: { "pi-durable-subagents": "status.mjs" } }));
writeFileSync(
  join(packageDir, "status.mjs"),
  `const wid = process.argv[3];
const now = Date.now();
const call = (index, over) => ({ key: "tasks:" + index, gen: 1, callId: "s" + index, agent: "delegate", phase: "running", startedAt: now - 60000 + index * 1000, ...over });
const calls = Array.from({ length: ${AGENTS} }, (_, index) =>
  index < 8 ? call(index, { phase: "sealed", endedAt: now - 20000 + index * 1000, result: { status: "ok" } })
  : index === 14 ? call(index, {})
  : index === 15 ? call(index, { phase: "queued", startedAt: undefined, queuedFor: { detail: "after writer" } })
  : call(index, { tools: index }));
console.log(JSON.stringify({ wid, status: "running", startedAt: now - 60000,
  attention: [{ kind: "question", call: "s14", text: "Keep the v1 columns?" }], calls }));
`,
);
// The theme is read from the fixture agent folder, before the empty one takes its place.
initTheme("nightingale");
process.env.PI_CODING_AGENT_DIR = agentDir;
const piTheme = (globalThis as any)[Symbol.for("@earendil-works/pi-coding-agent:theme")];
assert.ok(piTheme?.colors && typeof piTheme.style === "function", "pi's theme is set up");
assert.equal(piTheme.name, "nightingale", "pi falls back to its system theme without a word");

// Timing shims around the thinking-line wrapper. The inner shim goes in before the extension loads,
// so the wrapper takes it as the original; the outer shim goes over the wrapper. Wrapper cost is
// outer time minus inner time, measured in the same calls.
const prototype = AssistantMessageComponent.prototype as any;
const piRender = prototype.render;
let innerMs = 0;
let outerMs = 0;
prototype.render = function (this: unknown, width: number) {
  const start = performance.now();
  const lines = piRender.call(this, width);
  innerMs += performance.now() - start;
  return lines;
};
const innerShim = prototype.render;

const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
};
extension(pi);
const wrapper = prototype.render;
assert.notEqual(wrapper, innerShim, "the thinking line wraps AssistantMessageComponent.render");
prototype.render = function (this: unknown, width: number) {
  const start = performance.now();
  const lines = wrapper.call(this, width);
  outerMs += performance.now() - start;
  return lines;
};

let requestRenders = 0;
const tui = { requestRender: () => requestRenders++ };
const ctx: any = {
  hasUI: true,
  cwd: "/tmp",
  ui: {
    theme: piTheme,
    setTitle: () => {},
    onTerminalInput: () => () => {},
    setWidget: (_name: string, factory?: Function) => factory?.(tui, piTheme),
    notify: (text: string) => console.log(`notify: ${text}`),
  },
  sessionManager: { getBranch: () => [], getSessionName: () => undefined },
};
const emit = (name: string, event: any) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});

const text = (value: string) => ({ render: () => value.split("\n"), invalidate() {} });
const subagentsBase = () => ({
  renderCall: () => text("subagents run"),
  renderResult: (result: any) => text(`started workflow ${result.details.wid}`),
});
const resolve = (tool: string) => resolvers.reduceRight((next, resolver) => () => resolver(tool, next), tool === "subagents" ? subagentsBase : () => undefined)();
// Pi's invalidate reaches the row's view through its shell (ToolExecution → MouseRegion → view):
// the view renderCall returned for this call id is the one whose cache it clears.
const viewsById = new Map<string, any>();
const contextOf = (id: string) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => viewsById.get(id)?.invalidate() });
const remember = (id: string, view: any) => (viewsById.set(id, view), view);
const markdownTheme = getMarkdownTheme();

/** One assistant message: hidden thinking, a sentence, then the tool call. */
function message(id: string, tool: string) {
  const content = [
    { type: "thinking", thinking: `I should look at the file for step ${id} before I change it.` },
    { type: "text", text: `Step ${id}: checking the **current** state of \`src/module-${id}.ts\` first.` },
    { type: "toolCall", id, name: tool, arguments: {} },
  ];
  const assistant = { role: "assistant", content, stopReason: "toolUse" };
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message: assistant });
  emit("message_end", { message: assistant });
  return new AssistantMessageComponent(assistant as any, true, markdownTheme, "Thinking...", 1);
}

const finishedTools = ["bash", "read", "edit"];
const argsOf = (tool: string, index: number) =>
  tool === "bash" ? { command: `rg -n "symbol${index}" src | head -20` } : { path: `/tmp/src/module-${index}.ts` };

const chat = new Container();
const groups = { messages: new Container(), finishedRows: new Container(), tree: new Container(), runningRows: new Container() };
const add = (group: Container, component: any) => {
  chat.addChild(component);
  group.addChild(component);
};

// 300 finished messages, each followed by its finished row, as a resumed session draws them.
for (let index = 0; index < FINISHED; index++) {
  const id = `f${index}`;
  const tool = finishedTools[index % finishedTools.length];
  add(groups.messages, message(id, tool));
  const renderer = resolve(tool);
  const context = contextOf(id);
  add(groups.finishedRows, remember(id, renderer.renderCall(argsOf(tool, index), piTheme, context)));
  const result = tool === "edit" ? { content: [{ type: "text", text: "ok" }], details: { diff: "-old\n+new" } } : { content: [{ type: "text", text: "line 1\nline 2" }] };
  renderer.renderResult(result, { expanded: false, isPartial: false }, piTheme, { ...context, durationMs: 120 });
}

// One subagents row whose workflow has 16 agents.
{
  add(groups.messages, message("tree", "subagents"));
  const renderer = resolve("subagents");
  const context = contextOf("tree");
  const tasks = Array.from({ length: AGENTS }, (_, index) => ({ agent: "delegate", task: `Task ${index}.` }));
  add(groups.tree, remember("tree", renderer.renderCall({ action: "run", tasks }, piTheme, context)));
  renderer.renderResult({ content: [], details: { wid: "wf-sixteen" } }, { expanded: false, isPartial: false }, piTheme, context);
}

// 10 running rows, each in its own message so each draws its own row.
const runningViews: any[] = [];
for (let index = 0; index < RUNNING; index++) {
  const id = `r${index}`;
  add(groups.messages, message(id, "bash"));
  const view = remember(id, resolve("bash").renderCall({ command: `npm test -- --shard ${index}` }, piTheme, contextOf(id)));
  emit("tool_execution_start", { toolCallId: id, toolName: "bash" });
  add(groups.runningRows, view);
  runningViews.push(view);
}

// Wait for the tree's first status poll and for the running rows' timers to appear.
await sleep(2_500);

// The scene is what A7 asks for, and the wrapper takes its working path.
const treeLines = groups.tree.render(WIDTH).map(strip);
const agentRows = treeLines.filter((line) => /^ [├└]─ /.test(line));
assert.equal(agentRows.length, AGENTS, `the tree draws ${AGENTS} agent rows:\n${treeLines.join("\n")}`);
const runningLines = runningViews.map((view) => view.render(WIDTH).map(strip));
for (const lines of runningLines) {
  assert.equal(lines.length, 1, `each running call draws one row: ${JSON.stringify(lines)}`);
  assert.match(lines[0], /^ [⠀-⣿]{3} [a-z]+ +\S/, "a running row starts with a braille wave, then its verb");
}
const finishedLines = groups.finishedRows.render(WIDTH).map(strip);
assert.equal(finishedLines.length, FINISHED, "each finished call draws one row");
const sample = groups.messages.children[0] as any;
const plain = piRender.call(sample, WIDTH).map(strip);
const wrapped = sample.render(WIDTH).map(strip);
assert.ok(plain.some((line: string) => line.trim() === "Thinking..."), "pi draws the hidden-thinking label");
assert.ok(!wrapped.some((line: string) => line.trim() === "Thinking..."), "the wrapper removes the closed label, so it ran its full path");
const chatLines = chat.render(WIDTH).length;
console.log(`scene · width ${WIDTH} · ${chat.children.length} components · ${chatLines} lines`);
console.log(`tree    · ${agentRows.length} agent rows, first: ${agentRows[0].trim()}`);
console.log(`running · ${runningLines[0][0].trim()}`);
console.log(`finished· ${finishedLines[0].trim()}`);

/** One frame: wait for the animation tick, then a full pass, then a pass that should hit every cache. */
async function frame() {
  await sleep(FRAME_GAP_MS);
  innerMs = 0;
  outerMs = 0;
  let start = performance.now();
  chat.render(WIDTH);
  const fresh = performance.now() - start;
  const wrapperMs = outerMs - innerMs;
  const messagesMs = outerMs;
  start = performance.now();
  chat.render(WIDTH);
  const cached = performance.now() - start;
  return { fresh, cached, wrapperMs, messagesMs };
}

for (let index = 0; index < WARMUP_FRAMES; index++) await frame();
const fresh: number[] = [];
const cached: number[] = [];
const wrapperMs: number[] = [];
const messagesMs: number[] = [];
// A row view hands back its cached array until the extension's version moves, so a new array
// means the frame really redrew it.
let lastRunning: unknown;
let lastFinished: unknown;
let runningRedrawn = 0;
let finishedRedrawn = 0;
for (let index = 0; index < FRAMES; index++) {
  const result = await frame();
  fresh.push(result.fresh);
  cached.push(result.cached);
  wrapperMs.push(result.wrapperMs);
  messagesMs.push(result.messagesMs);
  const running = runningViews[0].render(WIDTH);
  const finished = groups.finishedRows.children[0].render(WIDTH);
  if (running !== lastRunning) runningRedrawn++;
  if (finished !== lastFinished) finishedRedrawn++;
  lastRunning = running;
  lastFinished = finished;
}
assert.ok(runningRedrawn >= FRAMES * 0.9, `the running rows redraw on nearly every frame (${runningRedrawn}/${FRAMES})`);

// Breakdown: each kind of component on its own fresh frame.
const parts: Record<string, number[]> = { messages: [], finishedRows: [], tree: [], runningRows: [] };
for (let index = 0; index < FRAMES; index++) {
  await sleep(FRAME_GAP_MS);
  for (const [name, group] of Object.entries(groups)) {
    const start = performance.now();
    group.render(WIDTH);
    parts[name].push(performance.now() - start);
  }
}

// The same transcript without the 300 finished tool rows, for the reading of "300 finished
// messages" that counts the messages alone.
const withoutRows = new Container();
for (const child of chat.children) if (!groups.finishedRows.children.includes(child)) withoutRows.addChild(child);
const withoutRowsMs: number[] = [];
for (let index = 0; index < FRAMES; index++) {
  await sleep(FRAME_GAP_MS);
  const start = performance.now();
  withoutRows.render(WIDTH);
  withoutRowsMs.push(performance.now() - start);
}

// The last call in a row's render: truncateToWidth over a line that already fits (index.ts:805).
const rowLines = groups.finishedRows.render(WIDTH);
const truncateMs: number[] = [];
for (let index = 0; index < FRAMES; index++) {
  const start = performance.now();
  for (const line of rowLines) truncateToWidth(line, WIDTH, "…");
  truncateMs.push(performance.now() - start);
}

const shares = fresh.map((total, index) => wrapperMs[index] / total);
const messageShares = messagesMs.map((total, index) => wrapperMs[index] / total);
console.log(`fresh frame pass  · ${summary(fresh)}`);
console.log(`cached pass       · ${summary(cached)}`);
console.log(`messages (outer)  · ${summary(messagesMs)}`);
console.log(`thinking wrapper  · ${summary(wrapperMs)} · share p50: ${(percentile(shares, 50) * 100).toFixed(1)}% of the fresh pass, ${(percentile(messageShares, 50) * 100).toFixed(1)}% of the messages`);
for (const [name, values] of Object.entries(parts)) console.log(`part ${name.padEnd(13)}· ${summary(values)}`);
console.log(`pass without the finished rows · ${summary(withoutRowsMs)}`);
console.log(`truncateToWidth over ${rowLines.length} finished row lines · ${summary(truncateMs)}`);
console.log(`redrawn on ${runningRedrawn}/${FRAMES} frames: a running row · on ${finishedRedrawn}/${FRAMES}: a finished row · requestRender calls ${requestRenders}`);
console.log(`A7 ${percentile(fresh, 95) < 8 ? "PASS" : "FAIL"} · fresh-frame p95 ${percentile(fresh, 95).toFixed(2)} ms against 8 ms`);

emit("agent_end", {});
prototype.render = wrapper;
emit("session_shutdown", {});
assert.equal(prototype.render, innerShim, "shutdown hands back the method the wrapper took");
prototype.render = piRender;
rmSync(agentDir, { recursive: true, force: true });

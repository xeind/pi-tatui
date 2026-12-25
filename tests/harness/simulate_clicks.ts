// Drive the real extension: one run of five calls, then hover, click, scroll.
import assert from "node:assert/strict";
import { rgbColor, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { settleText, breathe, applyRowSettings } from "../../compact-tool-rows/drawing.ts";
import { SETTLE_STEPS } from "../../compact-tool-rows/format.ts";
import extension from "../../compact-tool-rows/index.ts";

initTheme("nightingale");
const strip = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, "");
const theme: any = {
  fg: (_c: string, t: string) => t,
  bg: (c: string, t: string) => `<${c}>${t}</>`,
  bold: (t: string) => t,
  getColorMode: () => "truecolor",
  style: (t: string) => t,
  colors: { muted: rgbColor(120, 120, 120), dim: rgbColor(90, 90, 90), accent: rgbColor(0, 200, 255), warning: rgbColor(255, 158, 59), error: rgbColor(232, 36, 36), toolErrorBg: rgbColor(67, 36, 43), success: rgbColor(152, 187, 108), border: rgbColor(88, 88, 88), borderMuted: rgbColor(27, 27, 27), text: rgbColor(200, 192, 147), mdLink: rgbColor(124, 208, 191), syntaxKeyword: rgbColor(165, 132, 192) },
};
const colorTag = (c: any) => JSON.stringify(c);
const taggedTheme: any = {
  ...theme,
  style: (t: string, opts?: any) => (opts?.fg ? `<fg:${colorTag(opts.fg)}>${t}</>` : t),
};

const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
// Every listener sees each key in turn, as in pi's TUI; a listener may consume it or pass on new data.
const inputListeners: Function[] = [];
const terminalInput = (data: string) => {
  for (const listener of inputListeners) {
    const result = listener(data);
    if (result?.consume) return;
    if (result?.data !== undefined) data = result.data;
  }
};
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
};
extension(pi);
const ctx: any = {
  hasUI: true,
  cwd: "/tmp",
  ui: { onTerminalInput: (fn: Function) => (inputListeners.push(fn), () => inputListeners.splice(inputListeners.indexOf(fn), 1)), setWidget: () => {}, setTitle: () => {} },
  sessionManager: { getBranch: () => [], getSessionName: () => undefined },
};
const emit = (name: string, event: any) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
// Commands keep one row each and running text sweeps by default; this run covers the grouped row
// and the breathing text, which settings switch on. The entrance and exit checks below assume both.
applyRowSettings({ groupCommands: true, running: "breathe", output: "both", finish: "full", tail: true, strip: true, tests: "ribbon" });

const resolve = (tool: string) => resolvers.reduceRight((next, resolver) => () => resolver(tool, next), () => undefined)();
const tools = { a: "bash", b: "bash", c: "bash", d: "read", e: "edit" } as const;
const inputs: Record<string, any> = {
  a: { command: "ls -la | head" },
  b: { command: "false" },
  c: { command: "seq 1 40" },
  d: { path: "/tmp/notes.txt" },
  e: { path: "/tmp/auth.ts" },
};
type Id = keyof typeof tools;
const views = new Map<string, any>();
let invalidations = 0;
const contexts: Record<string, any> = {};
function call(id: Id) {
  contexts[id] = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => invalidations++ };
  views.set(id, resolve(tools[id]).renderCall(inputs[id], theme, contexts[id]));
}

emit("message_start", { message: { role: "assistant", content: [] } });
const content = (Object.keys(tools) as Id[]).map((id) => ({ type: "toolCall", id, name: tools[id], arguments: {} }));
emit("message_update", { message: { role: "assistant", content } });
for (const id of Object.keys(tools) as Id[]) call(id);
for (const id of Object.keys(tools)) emit("tool_execution_start", { toolCallId: id });

const leader = views.get("a");
const show = () => leader.render(100).map(strip);
console.log(show().join("\n"));
assert.match(show()[0], /^ [⠀-⣿]{3} run    3 commands · seq /, "running calls keep their one word, after a three-cell wave");

const finish = (id: Id, text: string, isError: boolean, details?: unknown) =>
  resolve(tools[id]).renderResult({ content: [{ type: "text", text }], details }, { expanded: false, isPartial: false }, theme, {
    ...contexts[id],
    isError,
    durationMs: 12,
  });
finish("a", "x", false);
finish("b", "(no output)\n\nCommand exited with code 1", true);
finish("c", Array.from({ length: 40 }, (_, i) => String(i + 1)).join("\n"), false);
finish("d", "hello", false);
finish("e", "ok", false, { diff: "-old\n+new" });

let lines = show();
console.log(lines.join("\n"));
assert.equal(views.get("b").render(100).length, 0, "later calls of a run draw nothing");
assert.match(lines[0], /^   ✗ run    3 commands · seq · 1 failed {2,}/, "a group that just failed has no gutter mark, no band, no exit code, and its cross at once (its colour fades in: check_colour_fades.ts); its verb where the running verb was");
assert.match(lines[1], /└ false · exit 1/, "the failed call says why under its group");
// A call that has just ended shows its mark at once; the mark's colour fades from the loader's.
assert.match(lines[2], /✓ read   notes.txt  /);
assert.match(lines[3], /✓ edit   auth.ts \+1 −1 +\d+ms/, "an edit row shows its diff counts and no bar");
assert.equal(lines.length, 4);

const mouse = (type: string, y: number, extra = {}) => leader.handleMouse({ type, button: type === "click" ? "left" : "none", y, x: 5, ...extra });
const lineOf = (text: string) => show().findIndex((l) => l.includes(text));

// Hover highlights the line under the pointer; a raw mouse report that no view claims clears it.
terminalInput("\x1b[<35;6;3M");
mouse("move", 2);
assert.match(show()[2], /^<selectedBg>/);
terminalInput("\x1b[<35;6;30M");
await new Promise((resolve) => setTimeout(resolve, 5));
assert.doesNotMatch(show().join("\n"), /selectedBg/, "the highlight leaves with the pointer");

// The pane losing focus clears it, and so does a pointer that stops reporting.
mouse("move", 2);
assert.match(show()[2], /^<selectedBg>/);
terminalInput("\x1b[O");
await new Promise((resolve) => setTimeout(resolve, 5));
assert.doesNotMatch(show().join("\n"), /selectedBg/, "focus out ends the highlight");
mouse("move", 2);
await new Promise((resolve) => setTimeout(resolve, 1600));
assert.doesNotMatch(show().join("\n"), /selectedBg/, "an idle pointer ends the highlight");

// Click the command group: its three calls are listed. Click one: its panel opens.
assert.deepEqual(mouse("click", 0), { handled: true });
lines = show();
console.log(lines.join("\n"));
assert.match(lines[1], /   ✓ bash   ls \| head/);
assert.equal(lines.length, 7);
mouse("click", lineOf("bash   seq"));
const bodyRows = () => show().filter((l) => l.includes("│")).length;
assert.equal(bodyRows(), 14, "the panel opens at once, at its size");
lines = show();
console.log(lines.join("\n"));
assert.match(lines.join("\n"), /╭─ bash ─/, "the title names the tool");
assert.match(lines.join("\n"), /╰─ exit 0 · .* · 14\/44 · click to open/, "the bottom border says how it ended, then the note");

// The wheel is never taken, so the transcript always scrolls. A click on the panel shows every line.
const panelY = show().findIndex((l) => l.includes("│"));
assert.equal(mouse("wheel", panelY, { wheelDelta: 3 }), undefined);
assert.equal(mouse("wheel", 0, { wheelDelta: 3 }), undefined);
assert.deepEqual(mouse("click", panelY), { handled: true });
assert.equal(bodyRows(), 44);
assert.match(show().join("\n"), /44\/44 · click to fold/);
mouse("click", panelY);
assert.equal(bodyRows(), 14);

// A single-call group opens its panel directly, and takes the panel from the other call.
mouse("click", lineOf("read  "));
await new Promise((resolve) => setTimeout(resolve, 950));
lines = show();
assert.equal(lines.filter((l) => l.includes("╭─")).length, 1, "one panel per run");
assert.match(lines.join("\n"), /╭─ read ─/);
assert.match(lines.join("\n"), /╰─ done/);
assert.match(lines.join("\n"), /│ File \/tmp\/notes.txt +│/, "read input shows as a labelled line");
assert.doesNotMatch(lines.join("\n"), /"path"/, "no raw JSON input");

// Closing the command group lists its calls no more.
mouse("click", 0);
assert.equal(show().filter((l) => l.includes(" bash ")).length, 0);

await new Promise((resolve) => setTimeout(resolve, 500));
assert.doesNotMatch(show().join("\n"), /toolSuccessBg|toolErrorBg/, "the flash ends, and a failed group has no band");
assert.match(show().join("\n"), /^   ✗ run /m, "a failed group has no gutter mark; ✗ marks it");
assert.doesNotMatch(show().join("\n"), /▌/, "▌ belongs to prompts, never to a tool row");

// A pane narrower than a box still gets lines that fit it.
for (const narrow of [30, 18, 6]) {
  for (const line of leader.render(narrow)) {
    // The stub theme marks a background with visible text; a real theme adds no columns.
    const columns = visibleWidth(line.replace(/<\w+Bg>|<\/>/g, ""));
    assert.ok(columns <= narrow, `at width ${narrow} a line is ${columns} wide`);
  }
}

// A call still running when the agent stops was interrupted: it settles as stopped, with no finish band.
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "z", name: "bash", arguments: {} }] } });
contexts.z = { toolCallId: "z", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => invalidations++ };
views.set("z", resolve("bash").renderCall({ command: "sleep 99" }, theme, contexts.z));
emit("tool_execution_start", { toolCallId: "z" });
assert.match(show().join("\n"), /[⠀-⣿] run +sleep 99/);
emit("agent_end", {});
const stoppedLines = show().join("\n");
assert.match(stoppedLines, /■ run +sleep 99 · interrupted/, "an interrupted call has the stop mark and says interrupted; it is not failed");
assert.doesNotMatch(stoppedLines, /toolSuccessBg|toolErrorBg/, "Bug 2: interrupted call must not flash a finish band");

// Bug 3a: green sweep in settleText must enter cleanly (0 green chars at sweep=0) and exit cleanly (0 green chars at sweep=1).
const successTag = `<fg:${colorTag(theme.colors.success)}>`;
const segs = [{ text: "Ran       npm test" }];
const allChanged = [...segs[0].text].map(() => true);
assert.ok(!settleText(segs, allChanged, SETTLE_STEPS, false, taggedTheme, 0).includes(successTag), "Bug 3a: sweep=0 should start off the left edge");
assert.ok(!settleText(segs, allChanged, 0, false, taggedTheme, 1).includes(successTag), "Bug 3a: sweep=1 should exit off the right edge");
// At sweep=0.05 only the very left chars should be green (not 4 chars jumping in at once).
const earlySweep = settleText(segs, allChanged, SETTLE_STEPS, false, taggedTheme, 0.05);
const greenRun = new RegExp(`${successTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^<]+)</>`).exec(earlySweep)?.[1] ?? "";
assert.ok(greenRun.length >= 1 && greenRun.length <= 2, `Bug 3a: sweep should enter gradually, got ${greenRun.length} green chars (${JSON.stringify(greenRun)})`);

// Bug 6: long bash call (>= 10s) whose output arrives only in final renderResult keeps its last output line as summary.
emit("message_start", { message: { role: "user", content: "build" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "long1", name: "bash", arguments: {} }] } });
let longInvalidatedAt = 0;
const longCtx = { toolCallId: "long1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => (longInvalidatedAt = Date.now()) };
const longView = resolve("bash").renderCall({ command: "npm run build" }, theme, longCtx);
emit("tool_execution_start", { toolCallId: "long1" });
const longLandedAt = Date.now();
resolve("bash").renderResult(
  { content: [{ type: "text", text: "compiling...\nbuilt 214 modules" }] },
  { expanded: false, isPartial: false },
  theme,
  { ...longCtx, isError: false, durationMs: 12_000 },
);
assert.match(longView.render(100).map(strip).join("\n"), /built 214 modules/, "Bug 6: long call summary should capture final bash output");

// Bug 1: tick() must invalidate at least once AFTER SETTLE_MS so the resting frame renders (not frozen on last pre-exit tick).
// The view is asked to redraw at or after the moment the settle ends (600 ms after the result), not only before it.
assert.ok(longLandedAt > 0);
await new Promise((r) => setTimeout(r, 800));
assert.ok(longInvalidatedAt >= longLandedAt + 600, `Bug 1: the last redraw came ${longInvalidatedAt - longLandedAt} ms after the result, before the settle ended`);

// Bug 3b: the green pass is still on the line late in the settle, after the brightness has gone (it used to vanish at about 360 ms).
emit("message_start", { message: { role: "user", content: "sweep" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "sweep1", name: "bash", arguments: {} }] } });
const sweepCtx = { toolCallId: "sweep1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const sweepView = resolve("bash").renderCall({ command: "npm test" }, taggedTheme, sweepCtx);
emit("tool_execution_start", { toolCallId: "sweep1" });
resolve("bash").renderResult({ content: [{ type: "text", text: "ok" }] }, { expanded: false, isPartial: false }, taggedTheme, { ...sweepCtx, durationMs: 40 });
await new Promise((r) => setTimeout(r, 430));
// The colour tags count as columns here, so the line is drawn wide enough to hold them.
assert.ok(sweepView.render(4000).join("\n").includes(successTag), "Bug 3b: the green pass must still be crossing the line 430 ms after the result");
// Let every timer stop, so the next check starts with no redraw timer running.
await new Promise((r) => setTimeout(r, 800));

// Bug 5: nested running call is stopped cleanly on agent_end (never left stuck Running).
emit("message_start", { message: { role: "user", content: "nested" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "p1", name: "bash", arguments: {} }] } });
const pCtx = { toolCallId: "p1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => invalidations++ };
const pView = resolve("bash").renderCall({ command: "verify" }, theme, pCtx);
emit("tool_execution_start", { toolCallId: "p1" });
emit("tool_execution_start", { toolCallId: "p1/1", parentToolCallId: "p1", toolName: "bash", args: { command: "pytest" } });
assert.match(pView.render(100).map(strip).join("\n"), /[⠀-⣿] test +pytest/);
emit("agent_end", {});
assert.doesNotMatch(pView.render(100).map(strip).join("\n"), /[⠀-⣿] test +pytest/, "Bug 5: nested call must stop on agent_end");
// Let the stopped calls' settle end and the redraw timer stop, so Bug 4 is checked with no timer running.
await new Promise((r) => setTimeout(r, 800));

// Bug 4: renderCall on a running call starts animation ticks before tool_execution_start, and breathe(elapsed=0) starts at dim.
assert.ok(breathe("Running   ls", 0, taggedTheme, false).includes(`<fg:${colorTag(theme.colors.dim)}>`), "Bug 4: breathe at elapsed=0 starts at dim");
emit("message_start", { message: { role: "user", content: "stream" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "stream1", name: "bash", arguments: {} }] } });
let streamInvalidations = 0;
const streamCtx = { toolCallId: "stream1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => streamInvalidations++ };
resolve("bash").renderCall({ command: "echo hi" }, theme, streamCtx);
await new Promise((r) => setTimeout(r, 100));
assert.ok(streamInvalidations > 0, "Bug 4: renderCall for a running call must start animate() before tool_execution_start");
emit("agent_end", {});

// A running command with a timeout shows a gauge and elapsed over the limit, where a plain timer would be.
emit("message_start", { message: { role: "user", content: "timeout" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "limit1", name: "bash", arguments: {} }] } });
const limitCtx = { toolCallId: "limit1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const limitView = resolve("bash").renderCall({ command: "pytest -q", timeout: 120 }, theme, limitCtx);
emit("tool_execution_start", { toolCallId: "limit1" });
assert.match(limitView.render(100).map(strip)[0], /test +pytest +▁ 0s\/2m$/, "a call with a timeout shows the one-cell gauge and elapsed over the limit");
for (const narrow of [30, 18, 6]) {
  for (const line of limitView.render(narrow)) assert.ok(visibleWidth(line) <= narrow, `at width ${narrow} the timeout line is ${visibleWidth(line)} wide`);
}
// A running command with no timeout keeps the plain timer, which stays hidden for the first second.
emit("message_start", { message: { role: "user", content: "plain" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "plain1", name: "bash", arguments: {} }] } });
const plainCtx = { toolCallId: "plain1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const plainView = resolve("bash").renderCall({ command: "pytest -q" }, theme, plainCtx);
emit("tool_execution_start", { toolCallId: "plain1" });
assert.match(plainView.render(100).map(strip)[0], /test +pytest$/, "no timeout: no gauge, and no timer yet");
emit("agent_end", {});

// A command of several lines names the step that matters most, on its own row and on a nested call's.
emit("message_start", { message: { role: "user", content: "lines" } });
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "lines1", name: "bash", arguments: {} }] } });
const linesCtx = { toolCallId: "lines1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
const linesView = resolve("bash").renderCall({ command: "git status\nrm -rf src" }, theme, linesCtx);
emit("tool_execution_start", { toolCallId: "lines1" });
emit("tool_execution_start", { toolCallId: "lines1/1", parentToolCallId: "lines1", toolName: "bash", args: { command: "git status\nrm -rf lib" } });
assert.match(linesView.render(100).map(strip).join("\n"), /delete +src[^]*delete +lib/, "a command after a line break is on the row");
emit("agent_end", {});

console.log(`ok · ${invalidations} invalidations`);
emit("session_shutdown", {});

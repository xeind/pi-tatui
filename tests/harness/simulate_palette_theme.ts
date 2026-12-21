// A theme as pi's `system` theme builds it when the terminal does not report its colours: state
// colours are palette indices, greys are drawn faint, panels are left to the terminal. pi-tui mixes
// a palette index as xterm's stock colour, so every colour drawn must be one of the theme's own.
import assert from "node:assert/strict";
import { indexedColor, rgbColor } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  blend,
  breathe,
  emphasisColor,
  heatText,
  landingText,
  rowTheme,
  runningText,
  runningTimer,
  settleText,
  settledGlyph,
  shimmer,
  timeoutTimer,
  wideStatusGlyph,
} from "../../compact-tool-rows/drawing.ts";
import { SETTLE_STEPS } from "../../compact-tool-rows/format.ts";
import extension from "../../compact-tool-rows/index.ts";

initTheme("nightingale");

const FAINT = new Set(["dim", "muted", "border", "borderMuted"]);
const colors: Record<string, any> = {
  accent: indexedColor(4),
  success: indexedColor(2),
  error: indexedColor(1),
  warning: indexedColor(3),
  mdLink: indexedColor(6),
  syntaxKeyword: indexedColor(5),
  toolDiffAdded: indexedColor(2),
  toolDiffRemoved: indexedColor(1),
  text: rgbColor(204, 204, 204),
  dim: rgbColor(160, 160, 160),
  muted: rgbColor(170, 170, 170),
  border: rgbColor(150, 150, 150),
  borderMuted: rgbColor(120, 120, 120),
  selectedBg: rgbColor(20, 20, 20),
  toolPendingBg: rgbColor(20, 20, 20),
  toolSuccessBg: rgbColor(20, 20, 20),
  userMessageBg: rgbColor(20, 20, 20),
};
const own = new Set(Object.values(colors).map((c) => JSON.stringify(c)));
const drawn: string[] = [];
const tokens: string[] = [];
const record = (c: any) => (c === undefined ? undefined : (drawn.push(JSON.stringify(c)), c));
const theme: any = {
  colors,
  fg: (token: string, text: string) => (tokens.push(token), record(colors[token]), FAINT.has(token) ? `\x1b[2m${text}\x1b[22m` : text),
  bg: (token: string, text: string) => (record(colors[token]), token.endsWith("Bg") ? `\x1b[49m${text}` : text),
  bold: (text: string) => text,
  style: (text: string, options: any) => (record(options?.fg), record(options?.bg), text),
  appearance: "dark",
  getColorMode: () => "truecolor",
};
const rows = rowTheme(theme);

// The guard itself: a palette index or a faint grey is never mixed; real colours still are.
assert.equal(blend(colors.dim, colors.accent, 0.3), colors.dim, "a faint grey toward a palette index stays the grey");
assert.equal(blend(colors.dim, colors.accent, 0.7), colors.accent, "and past halfway it is the palette index");
assert.equal(blend(colors.text, colors.success, 0.5), colors.success, "a palette index is never mixed");
assert.notEqual(emphasisColor(rows), colors.text, "text that can be mixed still gets its emphasis");
const paletteText: any = { ...theme, colors: { ...colors, text: indexedColor(7) } };
assert.equal(emphasisColor(rowTheme(paletteText)), paletteText.colors.text, "palette-index text is its own emphasis");
const a = rgbColor(10, 20, 30);
const b = rgbColor(110, 120, 130);
assert.deepEqual(blend(a, b, 0.5, "srgb"), rgbColor(60, 70, 80), "two real colours are mixed as before");

// Every drawing helper, through every step of its animation.
const segments = [{ text: "run  ", fg: colors.accent, bold: true }, { text: " npm test" }];
const changed = [..."run   npm test"].map(() => true);
for (let now = 0; now < 4_000; now += 37) {
  breathe("run   npm test", now, rows, false);
  breathe("run   npm test", now, rows, true);
  shimmer("run   npm test", now, rows);
  runningText("run   npm test", now, rows, false);
  runningTimer("1.2s", now, rows);
  timeoutTimer(now, 3, rows);
  heatText("1.2s", now * 40, rows);
}
for (let level = 0; level <= SETTLE_STEPS; level++) {
  for (const sweep of [undefined, 0, 0.3, 0.7, 1]) settleText(segments, changed, level, level % 2 === 0, rows, sweep);
  landingText("auth.ts", level, rows);
  for (const state of ["done", "failed", "running", "waiting", "asking", "stopped"] as const) {
    settledGlyph(state, rows, level, 0);
    settledGlyph(state, rows, level, 0.5);
    wideStatusGlyph(state, rows, false, level, 0.5);
  }
  heatText("1.2s", 90_000, rows, level, 0.5);
}

// The real rows, from running to finished and failed.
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
const ctx: any = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: any) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const resolve = (tool: string) => resolvers.reduceRight((next, resolver) => () => resolver(tool, next), () => undefined)();
const tools: Record<string, string> = { a: "bash", b: "edit", c: "bash" };
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: Object.keys(tools).map((id) => ({ type: "toolCall", id, name: tools[id], arguments: {} })) } });
const contexts: Record<string, any> = {};
const views = new Map<string, any>();
const argsOf = (id: string) => (id === "b" ? { path: "/tmp/auth.ts" } : { command: id === "a" ? "npm test" : "false" });
let piInvalidations = 0;
for (const id of Object.keys(tools)) {
  // Pi's invalidate clears the row's view through its shell (ToolExecution → MouseRegion → view),
  // then runs the call renderer again (ToolExecution.updateDisplay), which may invalidate the leader.
  contexts[id] = {
    toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false,
    invalidate: () => {
      piInvalidations++;
      views.get(id)?.invalidate();
      resolve(tools[id]).renderCall(argsOf(id), theme, { ...contexts[id], lastComponent: views.get(id) });
    },
  };
  views.set(id, resolve(tools[id]).renderCall(argsOf(id), theme, contexts[id]));
  emit("tool_execution_start", { toolCallId: id });
}
const render = () => [...views.values()].forEach((view) => view.render(100));
tokens.length = 0;
const runningDrawn = drawn.length;
piInvalidations = 0;
const runningFrom = Date.now();
const until = runningFrom + 1_500;
while (Date.now() < until) {
  render();
  await new Promise((done) => setTimeout(done, 40));
}
// Three running calls in one run: about one pi invalidate a frame, for the leader, which draws the
// group (measured 1.45). Invalidating every member as well fans out to about 5 a frame.
const runningFrames = (Date.now() - runningFrom) / 40;
assert.ok(piInvalidations <= runningFrames * 2, `one pi invalidate a frame for a run of three (${piInvalidations} in ${Math.round(runningFrames)} frames)`);
// Rows that run and print are in progress: accent, never warning, which means "needs you" or "slow".
assert.ok(!tokens.includes("warning") && !drawn.slice(runningDrawn).includes(JSON.stringify(colors.warning)), "a running row draws nothing in warning");
const finish = (id: string, text: string, isError: boolean, details?: unknown) =>
  resolve(tools[id]).renderResult({ content: [{ type: "text", text }], details }, { expanded: false, isPartial: false }, theme, { ...contexts[id], isError, durationMs: 1_200 });
finish("a", "ok", false);
finish("b", "", false, { diff: "+1 a\n-1 b" });
finish("c", "Command exited with code 1", true);
for (const id of Object.keys(tools)) emit("tool_execution_end", { toolCallId: id });
const settled = Date.now() + 900;
while (Date.now() < settled) {
  render();
  await new Promise((done) => setTimeout(done, 40));
}

// Verbs keep a colour for their kind, so rows scan by kind; no verb is drawn as plain text.
assert.ok(tokens.includes("accent") && tokens.includes("syntaxKeyword"), "run and edit verbs keep their kind colours");

// Text is a real colour, so it may still ease toward its own emphasis. Text here is grey, so
// those mixes have no hue; a mix with any palette index would.
const mixed = [...new Set(drawn.filter((c) => !own.has(c)))].map((c) => JSON.parse(c));
const leaked = mixed.filter((c) => c.kind !== "oklch" || c.c > 1e-6);
assert.deepEqual(leaked, [], `colours mixed from a palette index or a faint grey: ${JSON.stringify(leaked.slice(0, 3))}`);
console.log(`ok · ${drawn.length} colours drawn; ${mixed.length} are text easing to its emphasis, none mixed from a palette index; ${piInvalidations} pi invalidates in ${Math.round(runningFrames)} running frames`);

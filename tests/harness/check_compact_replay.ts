// Compact and replay (chat-animation-tool-brief.md, Next c), checked on a fake clock through the entry
// renderer and the show_animation row:
//   - a tall animation (over 3 rows at rest) holds its full final frame for 4 s after it plays, then
//     folds to one summary line; a short one never folds; one from an hour ago is folded at once;
//   - pi's expanded option (Ctrl+O) shows the full final frame, in entries and in tool rows;
//   - a left click on a folded line unfolds it; a left click on a full animation plays it again, then
//     it holds and folds as before, and the frame clock stops; the wheel and moves are not taken;
//   - /replay plays the newest animation again, and says so when there is none; a row drawn through
//     another extension's copy of the module counts;
//   - the folded line fits every width 8-160.
// Usage, from this folder: node --import ./register.mjs check_compact_replay.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { CHAT_ANIMATION_ENTRY, FOLD_AFTER_MS, registerChatAnimations } from "../../compact-tool-rows/chat-animation/entry.ts";
import { playMs } from "../../compact-tool-rows/chat-animation/draw.ts";
import { registerChatAnimationTool } from "../../compact-tool-rows/chat-animation/tool.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
let clock = 1_000_000_000_000;
Date.now = () => clock;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(clockFrames(), Date.now());

type View = { render(width: number): string[]; invalidate(): void; handleMouse?(event: object): { handled?: boolean } | undefined };
type Renderer = (entry: { customType: string; timestamp: string; data?: unknown }, options: { expanded: boolean }, theme: unknown) => View;
const renderers = new Map<string, Renderer>();
const commands = new Map<string, { handler: (args: string, ctx: unknown) => unknown }>();
let tool: { renderResult(result: object, options: object, theme: unknown, context: object): View } | undefined;
const handlers = new Map<string, Function[]>();
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  registerEntryRenderer: (customType: string, renderer: Renderer) => renderers.set(customType, renderer),
  registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => unknown }) => commands.set(name, command),
  registerTool: (definition: typeof tool) => (tool = definition),
  appendEntry: () => {},
};
const notices: string[] = [];
const ui = { theme, notify: (message: string) => notices.push(message), setWidget: (_key: string, factory?: (tui: object) => unknown) => factory?.({ requestRender: () => {} }) };
registerChatAnimations(pi as never);
registerChatAnimationTool(pi as never);
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const TALL = { kind: "agents", label: "Review", agents: ["scout", "researcher", "reviewer", "verifier", "worker", "oracle"].map((role, i) => ({ role, state: i % 2 ? "done" : "working" })) };
const SHORT = { kind: "progress", label: "Indexing", value: 0.72 };
const click = { type: "click", button: "left", x: 2, y: 0, screenX: 2, screenY: 10 };
const renderer = renderers.get(CHAT_ANIMATION_ENTRY)!;
const viewOf = (spec: object, landed: number, expanded = false) => renderer({ customType: CHAT_ANIMATION_ENTRY, timestamp: new Date(landed).toISOString(), data: { spec } }, { expanded }, theme);
const play = playMs(TALL as never);

// Hold, then fold.
let landed = clock;
const tall = viewOf(TALL, landed);
clock = landed + play;
const full = tall.render(80);
if (full.length <= 3) failures.push(`the tall spec draws only ${full.length} rows`);
clock = landed + play + FOLD_AFTER_MS - 1;
if (tall.render(80).join("\n") !== full.join("\n")) failures.push("the tall animation changed before its 4 s hold ended");
clock = landed + play + FOLD_AFTER_MS;
const folded = tall.render(80);
if (folded.length !== 1 || !plain(folded[0]).includes("agents")) failures.push(`after the hold: ${JSON.stringify(folded.map(plain))}`);
for (let width = 8; width <= 160; width++) for (const line of tall.render(width)) if (visibleWidth(line) > width) failures.push(`folded, width ${width}: ${visibleWidth(line)} columns`);

const short = viewOf(SHORT, landed);
clock = landed + 3_600_000;
const shortRows = short.render(80);
if (shortRows.length !== 1 || plain(shortRows[0]).includes("progress")) failures.push(`the short animation folded: ${JSON.stringify(shortRows.map(plain))}`);
const DASHBOARD = { kind: "dashboard", title: "SESSION", status: { label: "HIGH" }, kpis: [{ label: "CONTEXT", value: 412 }, { label: "COST", value: "$4.82" }], table: { title: "TOOLS", rows: [{ label: "bash", value: 4 }] } };
const dashboardRows = viewOf(DASHBOARD, landed).render(120);
if (dashboardRows.length !== 1 || !plain(dashboardRows[0]).includes('dashboard "SESSION" HIGH')) failures.push(`an hour-old dashboard: ${JSON.stringify(dashboardRows.map(plain))}`);
const restored = viewOf(TALL, landed).render(80);
if (restored.length !== 1) failures.push(`an hour-old tall entry draws ${restored.length} rows`);
const expanded = viewOf(TALL, landed, true).render(80);
if (expanded.join("\n") !== full.join("\n")) failures.push("the expanded option does not show the full final frame");

// Clicks.
for (const other of [{ ...click, type: "wheel", button: "none" }, { ...click, type: "move", button: "none" }, { ...click, button: "right" }]) {
  if (tall.handleMouse?.(other)?.handled) failures.push(`a ${other.type} ${other.button} event was taken`);
}
if (!tall.handleMouse?.(click)?.handled) failures.push("a click on the folded line was not taken");
if (tall.render(80).join("\n") !== full.join("\n")) failures.push(`a click did not unfold: ${tall.render(80).length} rows`);
clock += 3_600_000;
if (tall.render(80).length !== full.length) failures.push("an unfolded animation folded again on its own");
if (!tall.handleMouse?.(click)?.handled) failures.push("a click on the full animation was not taken");
const replayed = new Set<string>();
const from = clock;
for (let ms = 0; ms < play; ms += 40) {
  clock = from + ms;
  tick();
  replayed.add(tall.render(80).join("\n"));
}
if (replayed.size < 3) failures.push(`a click did not replay it: ${replayed.size} frames`);
clock = from + play + FOLD_AFTER_MS + 100;
tick();
tick();
if (clockFrames().size) failures.push(`the frame clock still runs after a replay: ${clockFrames().size}`);
if (tall.render(80).length !== 1) failures.push("a replayed animation did not fold after its hold");

// /replay.
const replay = commands.get("replay");
if (!replay) failures.push("no /replay command");
const older = viewOf(TALL, clock - 3_600_000);
const newest = viewOf(TALL, clock - 1_800_000);
older.render(80);
newest.render(80);
await replay?.handler("", { hasUI: true, ui });
clock += 200;
if (newest.render(80).length <= 1) failures.push("/replay did not play the newest animation");
if (older.render(80).length !== 1) failures.push("/replay played an older animation");

// pi loads each extension with its own copy of the module: a row another extension draws replays too.
{
  const copy = (await import(`${"../../compact-tool-rows/chat-animation/entry.ts"}?copy`)) as typeof import("../../compact-tool-rows/chat-animation/entry.ts");
  if (copy.registerChatAnimations === registerChatAnimations) failures.push("the second copy of entry.ts is the first one");
  const playback: { plays?: number } = {};
  copy.animationView(SHORT, clock - 900_000, theme, () => {}, new Set(), false, playback).render(80);
  await replay?.handler("", { hasUI: true, ui });
  if (playback.plays !== 1) failures.push(`/replay did not play the row another extension drew: ${JSON.stringify(playback)}`);
}

// pi builds a new view whenever a row is invalidated: a tool row's context.invalidate calls renderResult
// again with the same context.state, and an entry is rebuilt on Ctrl+O or a theme change. A click and
// /replay must survive that.
const toolRow = (landedAt: number) => {
  const context = { state: {}, invalidate: () => (view = build()) };
  const build = () => tool!.renderResult({ content: [], details: { spec: TALL, landedAt } }, { expanded: false, isPartial: false }, theme, context);
  let view = build();
  return { render: (width: number) => view.render(width), mouse: (event: object) => view.handleMouse?.(event) };
};
if (tool) {
  const row = toolRow(clock - 3_600_000);
  row.render(80);
  row.mouse(click);
  if (row.render(80).length <= 3) failures.push("a click on a folded tool row did not unfold it once pi rebuilt the row");
  const replayedRow = toolRow(clock - 1_000);
  clock += play + FOLD_AFTER_MS;
  if (replayedRow.render(80).length !== 1) failures.push("the newest tool row did not fold");
  await replay?.handler("", { hasUI: true, ui });
  const rowFrames = new Set<string>();
  const at = clock;
  for (let ms = 0; ms < play; ms += 40) {
    clock = at + ms;
    tick();
    rowFrames.add(replayedRow.render(80).join("\n"));
  }
  if (rowFrames.size < 3) failures.push(`/replay did not play a folded tool row once pi rebuilt it: ${rowFrames.size} frames`);
}
{
  const entry = { customType: CHAT_ANIMATION_ENTRY, timestamp: new Date(clock - 3_600_000).toISOString(), data: { spec: TALL }, id: "rebuilt" };
  const first = renderer(entry, { expanded: false }, theme);
  first.render(80);
  first.handleMouse?.(click);
  if (renderer(entry, { expanded: false }, theme).render(80).length <= 3) failures.push("a click on a folded entry did not survive pi rebuilding it");
}

// Tool rows take the same options.
if (tool) {
  const result = { content: [], details: { spec: TALL, landedAt: clock - 3_600_000 } };
  const context = { invalidate: () => {}, state: {} };
  const row = tool.renderResult(result, { expanded: false, isPartial: false }, theme, context).render(80);
  const open = tool.renderResult(result, { expanded: true, isPartial: false }, theme, context).render(80);
  if (row.length !== 1 || open.length <= 3) failures.push(`show_animation row: ${row.length} rows folded, ${open.length} expanded`);
} else failures.push("show_animation was not registered");

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · tall animations hold ${FOLD_AFTER_MS / 1000} s then fold; Ctrl+O and a click unfold; a click and /replay play again; widths 8-160`);
process.exit(failures.length ? 1 : 0);

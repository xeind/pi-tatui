// /tatui-session (chat-animation/session.ts), from a fixture session built here in pi's in-memory
// SessionManager, through the command as pi calls it:
//   - the spec has the session's numbers: context share, cost (pi's footer total), tool calls and
//     failures, tools by time with per-turn trends, context per reply along the branch, the newest
//     3 events (a failed call, a stopped reply, a compaction);
//   - the entry, mounted as pi mounts it in its transcript viewport with the scrollbar showing, at
//     rest and folded, fits every width 8-160 and keeps the scrollbar cell blank; at 40, 80 and 120
//     columns it shows its header, and its panels stacked at 80 and side by side at 120;
//   - every frame while it plays fits its width, and a frame costs under 2 ms at p95 at 40, 80, 120;
//   - an empty new session, with or without a model, gives a small valid dashboard;
//   - a session of one reply, whose tool call failed, has no chart yet and still shows that failure;
//   - under matrix loaders the header draws a 4 by 2 badge: one faint still frame while no subagent
//     works (0 frame owners), a moving loader while some do (1 owner; still in reduced motion; every
//     width 8-160 clear of the scrollbar cell), the still frame again once they stop, none under wave;
//     a click finds the table rows under the taller header;
//   - folded to one line, also in a view pi rebuilt, or above the window in regular mode, the badge
//     asks for no frames; unfolded while subagents work it moves again, and unfolded after they
//     stopped it draws its still frame.
// Usage, from this folder: node --import ./register.mjs check_session_dashboard.ts
import { deepStrictEqual } from "node:assert";
import { performance } from "node:perf_hooks";
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

// Event times print in local time; the expected ones are written in UTC.
process.env.TZ = "UTC";
const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const { SessionManager } = await import(`${PI_MODULES}@earendil-works/pi-coding-agent/dist/index.js`);
const interactive = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive`;
const { CustomEntryComponent } = await import(`${interactive}/components/custom-entry.js`);
const { createChatViewport } = await import(`${interactive}/chat-viewport.js`);
const { CHAT_ANIMATION_ENTRY, registerChatAnimations } = await import("../../compact-tool-rows/chat-animation/entry.ts");
const { registerSessionDashboard } = await import("../../compact-tool-rows/chat-animation/session.ts");
const { validateSpec } = await import("../../compact-tool-rows/chat-animation/spec.ts");
const { drawAnimation, playMs } = await import("../../compact-tool-rows/chat-animation/draw.ts");
const { tableRowAt } = await import("../../compact-tool-rows/chat-animation/dashboard.ts");
const { countWorkingAgents } = await import("../../compact-tool-rows/agent-activity.ts");
const { applyLoaderSettings } = await import("../../compact-tool-rows/matrix-loaders.ts");
const { drawFrames, setMotion, setScreenModeSource, setScreenSource } = await import("../../compact-tool-rows/frame-clock.ts");

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");

// The fixture: 4 replies, 5 tool results (one failed, one from before pi timed tools), a stopped reply,
// a compaction and a usage entry. Its message times are in 2020, so the compaction (stamped now) is newest.
const T0 = Date.UTC(2020, 0, 1, 13, 0, 0);
const usage = (input: number, output: number, cacheRead: number, cacheWrite: number, cost: number) => ({
  input,
  output,
  cacheRead,
  cacheWrite,
  totalTokens: input + output + cacheRead + cacheWrite,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});
const reply = (at: number, used: ReturnType<typeof usage>, calls: string[], stopReason = "toolUse") => ({
  role: "assistant",
  content: calls.map((name, i) => ({ type: "toolCall", id: `${name}-${at}-${i}`, name, arguments: {} })),
  api: "anthropic-messages",
  provider: "anthropic",
  model: "test-model",
  usage: used,
  stopReason,
  timestamp: at,
});
const result = (at: number, toolName: string, durationMs: number | undefined, isError = false) => ({
  role: "toolResult",
  toolCallId: `${toolName}-${at}`,
  toolName,
  content: [{ type: "text", text: isError ? "exit 1" : "ok" }],
  isError,
  timestamp: at,
  ...(durationMs === undefined ? {} : { durationMs }),
});
const minute = 60_000;
const session = SessionManager.inMemory("/work/demo");
session.appendMessage({ role: "user", content: "start", timestamp: T0 });
session.appendMessage(reply(T0 + 1 * minute, usage(1000, 200, 9000, 1000, 0.05), ["bash"]));
session.appendMessage(result(T0 + 2 * minute, "bash", 4200));
session.appendMessage(reply(T0 + 3 * minute, usage(500, 300, 12000, 500, 0.04), ["read", "bash"]));
session.appendMessage(result(T0 + 4 * minute, "read", 300));
session.appendMessage(result(T0 + 5 * minute, "bash", 1500, true));
session.appendMessage(reply(T0 + 6 * minute, usage(0, 0, 0, 0, 0), [], "aborted"));
const compactionId = session.appendCompaction("summary", null, 13_300, undefined, false, usage(0, 0, 0, 0, 0.02));
session.appendMessage(reply(T0 + 8 * minute, usage(2000, 100, 3000, 0, 0.03), ["edit", "web"]));
session.appendMessage(result(T0 + 9 * minute, "edit", 800));
session.appendMessage(result(T0 + 10 * minute, "web", undefined));
session.appendUsage("cache_warm", "anthropic", "test-model", usage(0, 0, 0, 0, 0.01));
const compactedAt = new Date(session.getEntry(compactionId).timestamp).toTimeString().slice(0, 8);
const startedAt = Date.parse(session.getHeader().timestamp);

const EXPECTED = {
  kind: "dashboard",
  title: "SESSION",
  subtitle: "test-model · 1h 12m",
  badge: "subagents",
  kpis: [
    { label: "CONTEXT", value: "75.0%", sub: "150K of 200K tokens" },
    { label: "COST", value: "$0.150", sub: "this session" },
    { label: "TOOL CALLS", value: 5, sub: "1 failed" },
    { label: "CACHE", value: "60%", sub: "hit rate, last reply" },
  ],
  status: { label: "HIGH", token: "warning" },
  bar: { label: "CONTEXT", parts: [{ label: "used", value: 150, token: "accent" }], max: 200, high: 140, crit: 180, unit: "K" },
  table: {
    title: "TOOLS BY TIME",
    column: "TIME",
    unit: "s",
    highlight: 0,
    inspect: "bash · 2 calls, 1 failed · longest 4.2s",
    rows: [
      { label: "bash", value: 5.7, trend: [4.2, 1.5, 0, 0] },
      { label: "edit", value: 0.8, trend: [0, 0, 0, 0.8] },
      { label: "read", value: 0.3, trend: [0, 0.3, 0, 0] },
    ],
  },
  chart: { title: "CONTEXT · LAST 3 TURNS", values: [11, 13, 5], unit: "K", from: "-3", to: "now" },
  events: [
    { time: "13:05:00", text: "bash failed", token: "error" },
    { time: "13:06:00", text: "reply stopped", token: "muted" },
    { time: compactedAt, text: "compacted from 13K tokens", token: "warning" },
  ],
};

// The command, run as pi runs it: a fake pi that keeps what it registers and appends.
type Handler = (args: string, ctx: object) => Promise<void>;
const commands = new Map<string, Handler>();
const entryRenderers = new Map<string, (...args: any[]) => Component | undefined>();
const appended: { customType: string; data: { spec: any } }[] = [];
const notices: string[] = [];
const pi: any = {
  on: () => {},
  events: { on: () => () => {} },
  registerCommand: (name: string, options: { handler: Handler }) => commands.set(name, options.handler),
  registerEntryRenderer: (customType: string, fn: (...args: any[]) => Component | undefined) => entryRenderers.set(customType, fn),
  appendEntry: (customType: string, data: { spec: any }) => appended.push({ customType, data }),
};
registerChatAnimations(pi);
registerSessionDashboard(pi);
const run = async (manager: unknown, context: unknown, model: { id: string } | undefined) => {
  appended.length = 0;
  await commands.get("tatui-session")?.("", { sessionManager: manager, getContextUsage: () => context, model, ui: { theme, notify: (text: string) => notices.push(text) } });
  if (appended.length !== 1 || appended[0].customType !== CHAT_ANIMATION_ENTRY) failures.push(`/tatui-session appended ${appended.length} entries${notices.length ? `: ${notices.join("; ")}` : ""}`);
  return appended[0]?.data.spec;
};

const realNow = Date.now;
Date.now = () => startedAt + 72 * minute;
const full = await run(session, { tokens: 150_000, contextWindow: 200_000, percent: 75 }, { id: "test-model" });
try {
  deepStrictEqual(full, EXPECTED);
} catch {
  failures.push(`the fixture's spec: ${JSON.stringify(full)}`);
}
if ("errors" in validateSpec(full)) failures.push(`the fixture's spec is refused: ${JSON.stringify(validateSpec(full))}`);

const empty = SessionManager.inMemory("/work/empty");
const bare = await run(empty, { tokens: null, contextWindow: 200_000, percent: null }, { id: "test-model" });
const noModel = await run(empty, undefined, undefined);
for (const [name, spec] of [["empty", bare], ["empty, no model", noModel]] as const) {
  if (!spec || "errors" in validateSpec(spec)) {
    failures.push(`the ${name} session's spec: ${JSON.stringify(spec)}`);
    continue;
  }
  if (spec.kpis.length !== 3 || spec.table || spec.chart || spec.events || spec.bar || spec.status) failures.push(`the ${name} session's spec is not small: ${JSON.stringify(spec)}`);
  const rows = drawAnimation(spec, playMs(spec), 120, theme).map(plain);
  // Two header rows beside the subagents badge, then the 3 rows of figures.
  if (rows.length > 5 || !rows[0].includes("SESSION")) failures.push(`the ${name} session draws ${JSON.stringify(rows)}`);
}
if (noModel?.kpis[0].sub !== "no model" || bare?.kpis[0].value !== "?" || bare?.kpis[1].value !== "$0.000" || bare?.kpis[2].sub !== "none failed")
  failures.push(`the empty session's figures: ${JSON.stringify([bare?.kpis, noModel?.kpis])}`);

{
  const failing = SessionManager.inMemory("/work/failing");
  failing.appendMessage(reply(T0, usage(1000, 200, 9000, 1000, 0.05), ["bash"]));
  failing.appendMessage(result(T0 + minute, "bash", 1200, true));
  const spec = await run(failing, { tokens: 11_200, contextWindow: 200_000, percent: 5.6 }, { id: "test-model" });
  const rows = drawAnimation(spec, playMs(spec), 120, theme).map(plain);
  if (spec.chart || !rows.some((row) => row.includes("13:01:00 ● bash failed"))) failures.push(`one reply with a failed call: chart ${Boolean(spec.chart)}, no failure drawn: ${JSON.stringify(rows.slice(-6))}`);
}

// Each frame while it plays fits its width; the frame cost at 40, 80 and 120 columns.
const play = playMs(full);
for (const t of [0, play / 4, play / 2, (play * 3) / 4]) {
  for (let width = 8; width <= 160; width++) {
    for (const row of drawAnimation(full, t, width, theme)) if (visibleWidth(row) > width) failures.push(`frame at ${t} ms, ${width} columns: ${visibleWidth(row)} columns`);
  }
}
// The fastest of 5 neighbouring frames, 1 ms apart, as check_dashboard.ts: a wait for a core is not the frame's cost.
const costs: number[] = [];
for (const width of [40, 80, 120]) {
  for (let t = 0; t < play; t += 10) {
    let fastest = Number.POSITIVE_INFINITY;
    for (let n = 0; n < 5; n++) {
      const begin = performance.now();
      drawAnimation(full, t + n, width, theme);
      fastest = Math.min(fastest, performance.now() - begin);
    }
    costs.push(fastest);
  }
}
const p95 = [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * 0.95) - 1];
console.log(`session dashboard frame p95 ${p95.toFixed(2)} ms at 40, 80 and 120 columns`);
if (p95 >= 2) failures.push(`a frame costs ${p95.toFixed(2)} ms at p95`);

// The entry at rest in pi's transcript viewport, scrollbar showing (as check_scrollbar_cell.ts).
Date.now = realNow;
const clock = Date.now();
Date.now = () => clock;
const landed = new Date(clock - 3_600_000).toISOString();
const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 80, kittyProtocolActive: false,
  moveBy: () => {}, hideCursor: () => {}, showCursor: () => {}, clearLine: () => {}, clearFromCursor: () => {}, clearScreen: () => {},
  setTitle: () => {}, setProgress: () => {}, setProgramStatus: () => {},
};
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const FILLER = "filler";
const documentRows = new Container();
for (let i = 0; i < 100; i++) documentRows.addChild(new Text(FILLER, 1, 0));
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);
const SCROLLBAR = /[│┃█]$/;
let checked = 0;
for (const [name, spec, expanded] of [["full", full, true], ["full, folded", full, false], ["empty", bare, true]] as const) {
  const component = new CustomEntryComponent({ type: "custom", customType: CHAT_ANIMATION_ENTRY, data: { spec }, id: `e-${name}`, parentId: null, timestamp: landed }, entryRenderers.get(CHAT_ANIMATION_ENTRY), 1);
  component.setExpanded(expanded);
  documentRows.addChild(component);
  const shown = new Map<number, string[]>();
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const drawn = component.render(width).map(plain);
    const rows = fullScreen.getScreenLines().map(plain);
    const start = rows.findLastIndex((row: string) => row.startsWith(` ${FILLER}`)) + 1;
    if (start === 0 || start + drawn.length > rows.length) {
      failures.push(`${name} at ${width}: not all ${drawn.length} rows are on screen`);
      continue;
    }
    shown.set(width, drawn);
    for (const [index, line] of drawn.entries()) {
      const row = rows[start + index];
      if (line.includes("animation not shown") || line.trim() === "animation") failures.push(`${name} at ${width}: ${JSON.stringify(line)}`);
      else if (!SCROLLBAR.test(row) || visibleWidth(row) !== width) failures.push(`${name} at ${width}: no scrollbar at column ${width - 1}: ${JSON.stringify(row)}`);
      else if (row.replace(SCROLLBAR, "").trimEnd() !== line.trimEnd()) failures.push(`${name} at ${width}: drawn ${JSON.stringify(line)}, shown ${JSON.stringify(row)}`);
      checked++;
    }
  }
  documentRows.removeChild(component);
  if (name !== "full") continue;
  const sameRow = (lines: string[] = []) => lines.some((line) => line.includes("TOOLS BY TIME") && line.includes("CONTEXT · LAST 3 TURNS"));
  if (!shown.get(40)?.[1]?.includes("SESSION")) failures.push(`full at 40: ${JSON.stringify(shown.get(40))}`);
  const at80 = shown.get(80) ?? [];
  if (sameRow(at80) || !at80.some((line) => line.includes("TOOLS BY TIME")) || !at80.some((line) => line.includes("compacted from 13K"))) failures.push(`full at 80: ${JSON.stringify(at80)}`);
  const at120 = shown.get(120) ?? [];
  if (!sameRow(at120) || !at120.some((line) => line.includes("75.0%")) || !at120.some((line) => line.includes("HIGH"))) failures.push(`full at 120: ${JSON.stringify(at120)}`);
}
fullScreen.stop();

// The subagents badge beside the header (4 by 2 cells, under matrix loaders), on the shared frame clock
// driven by hand: still and faint while no subagent works, moving while some do, still again after.
{
  let now = clock;
  Date.now = () => now;
  const frames = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> } | undefined>)[Symbol.for("pi-animations.frame-clock")]?.frames ?? new Map();
  const tick = (ms: number) => {
    now += ms;
    const errors = drawFrames(frames, now);
    if (errors.length) throw errors[0];
  };
  let working = 0;
  countWorkingAgents(() => working);
  const renderer = entryRenderers.get(CHAT_ANIMATION_ENTRY);
  const view = renderer?.({ type: "custom", customType: CHAT_ANIMATION_ENTRY, data: { spec: full }, id: "e-badge", parentId: null, timestamp: landed }, { expanded: true }, theme);
  if (!view) throw new Error("no chat animation entry renderer");
  const badgeOf = (lines: readonly string[]) => lines.slice(0, 2).map((line) => /^ ([⠀-⣿]{4}) /.exec(plain(line))?.[1] ?? "").join("/");
  const header = () => view.render(120).slice(0, 2).map(plain);
  const atRest = badgeOf(view.render(120));
  if (atRest.length !== 9 || !header()[1].includes("no subagents working")) failures.push(`at rest the header draws ${JSON.stringify(header())}`);
  tick(400);
  if (badgeOf(view.render(120)) !== atRest) failures.push("with no subagent working the badge moves");
  if (frames.size !== 0) failures.push(`with no subagent working the badge holds ${frames.size} frame owners`);
  working = 2;
  const seen = new Set<string>();
  view.render(120);
  for (let i = 0; i < 40; i++) {
    tick(40);
    seen.add(badgeOf(view.render(120)));
  }
  if (seen.size < 5) failures.push(`while 2 subagents work the badge draws ${seen.size} frames in 40`);
  if (frames.size !== 1) failures.push(`while 2 subagents work the dashboard holds ${frames.size} frame owners, not 1`);
  if (!header()[1].includes("2 subagents working")) failures.push(`while 2 subagents work the header draws ${JSON.stringify(header())}`);
  for (let width = 8; width <= 160; width++) {
    for (const line of view.render(width)) {
      if (visibleWidth(line) > width - 1) failures.push(`working, at ${width}: a ${visibleWidth(line)}-cell line reaches the scrollbar cell`);
      if (plain(line).includes("\x1b")) failures.push(`working, at ${width}: a style code cut into text`);
    }
  }
  // A click on a table row still finds it under the taller header.
  const shown = view.render(120);
  const bashAt = shown.findIndex((line) => plain(line).includes("bash") && !plain(line).includes("INSPECT") && !plain(line).includes("failed"));
  if (tableRowAt(full, 119, theme, 3, bashAt) !== 0) failures.push(`the bash row is drawn at ${bashAt} but tableRowAt finds ${tableRowAt(full, 119, theme, 3, bashAt)} there`);
  setMotion("reduced");
  const reduced = badgeOf(view.render(120));
  tick(400);
  if (badgeOf(view.render(120)) !== reduced) failures.push("in reduced motion the badge moves");
  setMotion("full");
  working = 0;
  tick(40);
  if (frames.size !== 0) failures.push(`once no subagent works the dashboard holds ${frames.size} frame owners`);
  if (badgeOf(view.render(120)) !== atRest) failures.push("once no subagent works the badge does not draw its still frame");
  {
    type Folding = Component & { handleMouse(event: object): unknown };
    const entry = (id: string, at: number) => renderer?.({ type: "custom", customType: CHAT_ANIMATION_ENTRY, data: { spec: full }, id, parentId: null, timestamp: new Date(at).toISOString() }, { expanded: false }, theme) as Folding;
    const click = { type: "click", button: "left", x: 2, y: 0 };
    working = 2;
    const old = entry("e-old", now - 3_600_000);
    if (old.render(120).length !== 1 || frames.size !== 0) failures.push(`an hour-old folded dashboard draws ${old.render(120).length} rows and holds ${frames.size} frame owners while subagents work`);
    const fresh = entry("e-fresh", now - play);
    fresh.render(120);
    if (frames.size !== 1) failures.push(`before it folds the dashboard holds ${frames.size} frame owners, not 1`);
    tick(5_000);
    if (fresh.render(120).length !== 1 || frames.size !== 0) failures.push(`once folded the dashboard draws ${fresh.render(120).length} rows and holds ${frames.size} frame owners`);
    // Ctrl+O and back: pi builds a new view each time, and the last one is folded.
    const rebuilt = (expanded: boolean) => renderer?.({ type: "custom", customType: CHAT_ANIMATION_ENTRY, data: { spec: full }, id: "e-rebuilt", parentId: null, timestamp: new Date(now - 3_600_000).toISOString() }, { expanded }, theme);
    rebuilt(true)?.render(120);
    if (frames.size !== 1) failures.push(`opened with Ctrl+O the dashboard holds ${frames.size} frame owners, not 1`);
    if (rebuilt(false)?.render(120).length !== 1 || frames.size !== 0) failures.push(`folded again with Ctrl+O the dashboard holds ${frames.size} frame owners`);
    fresh.handleMouse(click);
    const again = new Set<string>();
    fresh.render(120);
    for (let i = 0; i < 40; i++) {
      tick(40);
      again.add(badgeOf(fresh.render(120)));
    }
    if (again.size < 5) failures.push(`unfolded while subagents work the badge draws ${again.size} frames in 40`);
    // Above the window in regular mode.
    setScreenModeSource(() => "regular");
    setScreenSource(() => ({ lines: ["another line"], top: 0 }));
    const held = fresh.render(120).join("\n");
    if (frames.size !== 0) failures.push(`above the window the dashboard holds ${frames.size} frame owners`);
    working = 0;
    tick(400);
    if (fresh.render(120).join("\n") !== held) failures.push("above the window the dashboard changed when the subagents stopped");
    setScreenModeSource(() => "fullscreen");
    if (!plain(fresh.render(120)[1]).includes("no subagents working")) failures.push(`back in the window it draws ${JSON.stringify(plain(fresh.render(120)[1]))}`);
    // Folded while they worked, unfolded after they stopped.
    old.handleMouse(click);
    if (!plain(old.render(120)[1] ?? "").includes("no subagents working") || frames.size !== 0) failures.push(`unfolded after the subagents stopped it draws ${JSON.stringify(plain(old.render(120)[1] ?? ""))} and holds ${frames.size} frame owners`);
  }
  applyLoaderSettings("wave");
  if (badgeOf(view.render(120)) !== "/" || !plain(view.render(120)[0]).startsWith(" SESSION")) failures.push(`under wave loaders the header draws ${JSON.stringify(header())}`);
  applyLoaderSettings("matrix");
  countWorkingAgents(() => 0);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · /tatui-session: fixture figures, empty session, ${checked} rows at widths 8-160 clear of the scrollbar; subagents badge still at rest, moving while they work, 0 frame owners after; frame p95 ${p95.toFixed(2)} ms`);
process.exit(failures.length ? 1 : 0);

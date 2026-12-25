// Row selection in a dashboard entry on pi's full screen. The entry is mounted as pi mounts it
// (CustomEntryComponent in pi's transcript viewport, scrollbar showing), and every click is a real
// SGR press and release fed to pi's TuiAltScreen, so pi's own routing carries it to the entry:
//   - an hour-old dashboard is folded; the first click unfolds it;
//   - at 41, 80 and 120 columns a click on each table row highlights that row (the ▎ mark) and
//     rewrites the INSPECT line for it; no other row of the frame changes, nothing replays, and no
//     frame owner is left once the click settles;
//   - the selection is per entry and survives pi rebuilding the entry (Ctrl+O, a theme change);
//   - a row click on a dashboard another extension draws, through its own copy of the module, asks for
//     keyboard focus too;
//   - at every width from 8 to 160, with each row selected that the width draws, every line fits
//     width - 1, holds no broken style code, and the scrollbar cell stays blank on screen.
// Usage, from this folder: node --import ./register.mjs check_dashboard_select.ts
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";
import { inspectRow } from "../../compact-tool-rows/chat-animation/dashboard.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";

let clock = 1_000_000_000_000;
Date.now = () => clock;
const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const interactive = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive`;
const { CustomEntryComponent } = await import(`${interactive}/components/custom-entry.js`);
const { createChatViewport } = await import(`${interactive}/chat-viewport.js`);
const { CHAT_ANIMATION_ENTRY, registerChatAnimations } = await import("../../compact-tool-rows/chat-animation/entry.ts");
const frameMap = () => (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")]!.frames;
const clockFrames = () => (globalThis as Record<symbol, { frames: Map<object, unknown> } | undefined>)[Symbol.for("pi-animations.frame-clock")]?.frames.size ?? 0;

type Renderer = (...args: any[]) => Component | undefined;
const renderers = new Map<string, Renderer>();
const handlers = new Map<string, Function[]>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  registerCommand: () => {},
  registerEntryRenderer: (customType: string, fn: Renderer) => renderers.set(customType, fn),
  appendEntry: () => {},
};
registerChatAnimations(pi);
let renders = 0;
// pi's TUI as the widget factory gets it: the render request is counted, focus is the screen's own.
const tui = {
  requestRender: () => renders++,
  getFocusedComponent: () => fullScreen.getFocusedComponent(),
  setFocus: (component: Component | null) => fullScreen.setFocus(component),
};
const ui: any = { theme, notify: () => {}, setWidget: (_key: string, factory?: Function) => factory?.(tui, theme) };
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui });

// As /tatui-session builds it: five tools with trends, the first highlighted with its own INSPECT line.
const TABLE = {
  title: "TOOLS BY TIME",
  column: "TIME",
  unit: "s",
  highlight: 0,
  inspect: "bash · 14 calls · longest 1m 2s",
  rows: [
    { label: "bash", value: 61.2, trend: [3, 8, 2, 12, 9] },
    { label: "read", value: 12.4, trend: [1, 1, 2, 1, 3] },
    { label: "edit", value: 9.8, trend: [4, 2, 2, 1, 0] },
    { label: "subagents", value: 4.1, trend: [0, 0, 4, 0, 0] },
    { label: "日本語ツール", value: 0.6, trend: [0.2, 0.2, 0.2, 0.2, 0.2] },
  ],
};
const SPEC = {
  kind: "dashboard",
  title: "SESSION",
  subtitle: "claude-opus-5-5 · 1h 12m",
  status: { label: "HIGH", token: "warning" },
  kpis: [{ label: "CONTEXT", value: "74.0%", sub: "148K of 200K tokens" }, { label: "COST", value: "$4.820" }, { label: "TOOL CALLS", value: 61 }],
  bar: { label: "CONTEXT", parts: [{ label: "used", value: 148 }], max: 200, high: 140, crit: 180, unit: "K" },
  table: TABLE,
  chart: { title: "CONTEXT · LAST 6 TURNS", values: [20, 44, 61, 90, 120, 148], unit: "K", from: "-6", to: "now" },
  events: [{ time: "14:02:11", text: "bash failed", token: "error" }],
};
const landed = new Date(clock - 3_600_000).toISOString();
const renderer = renderers.get(CHAT_ANIMATION_ENTRY)!;
const mount = (id: string) => new CustomEntryComponent({ type: "custom", customType: CHAT_ANIMATION_ENTRY, data: { spec: SPEC }, id, parentId: null, timestamp: landed }, renderer, 1);

const terminal: any = {
  start: () => {}, stop: () => {}, drainInput: async () => {}, write: () => {}, columns: 80, rows: 60, kittyProtocolActive: false,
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
/** pi's editor, as far as focus goes: it records the keys it gets. */
const typed: string[] = [];
const editor = Object.assign(new Container(), { handleInput: (data: string) => typed.push(data) });
const dock = { pendingMessages: new Container(), status: new Container(), editor, footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
const other = mount("e0");
const entry = mount("e1");
documentRows.addChild(other);
documentRows.addChild(entry);
// pi's "auto" scrollbar shows only once the content is taller than the viewport, so draw first.
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);
fullScreen.setFocus(editor);
const input = (data: string) => (fullScreen as unknown as { handleTerminalInput(data: string): void }).handleTerminalInput(data);

const STYLE = /\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g;
const plain = (line: string) => line.replace(STYLE, "");
const SCROLLBAR = /[│┃█]$/;
const failures: string[] = [];
const fail = (why: string) => failures.push(why);

/** The screen row where the entry's first row (pi's spacer) sits: below the other entry. */
function entryTop(): number {
  const rows = fullScreen.getScreenLines().map(plain);
  return rows.findLastIndex((row) => row.startsWith(` ${FILLER}`)) + 1 + other.render(terminal.columns).length;
}
/** A left click at row `y`, column `x` of the entry, as the terminal sends it. */
function click(x: number, y: number): void {
  const at = `${x + 1};${entryTop() + y + 1}`;
  input(`\x1b[<0;${at}M`);
  input(`\x1b[<0;${at}m`);
  fullScreen.draw();
}
const rowsOf = (component: Component) => component.render(terminal.columns);
/** The line and column of `label`'s table row: the swatch ■ then the label as the table cuts it. */
function rowOf(lines: readonly string[], label: string): { y: number; x: number } | undefined {
  const hits = lines.flatMap((line, y) => {
    const x = plain(line).indexOf(`■ ${[...label].slice(0, 2).join("")}`);
    return x >= 0 ? [{ y, x }] : [];
  });
  return hits.length === 1 ? hits[0] : undefined;
}
const markedRow = (lines: readonly string[]) => lines.findIndex((line) => plain(line).includes("▎"));
const inspectLine = (lines: readonly string[]) => lines.findIndex((line) => plain(line).includes("INSPECT "));

// Unfold.
terminal.columns = 80;
fullScreen.draw();
if (rowsOf(entry).length > 2) fail(`an hour-old dashboard is not folded: ${rowsOf(entry).length} rows`);
click(3, 1);
if (rowsOf(entry).length <= 2) fail("the first click did not unfold the dashboard");

// Click each row at 41, 80 and 120 columns. At 40 the dashboard draws in 39 and is one line: no rows.
terminal.columns = 40;
fullScreen.draw();
if (rowsOf(entry).length !== 2) fail(`at 40 the dashboard is not one line: ${rowsOf(entry).length - 1} rows`);
for (const width of [41, 80, 120]) {
  terminal.columns = width;
  fullScreen.draw();
  for (const [i, row] of TABLE.rows.entries()) {
    const before = rowsOf(entry);
    const at = rowOf(before, row.label);
    if (!at) {
      fail(`at ${width}: row ${i} (${row.label}) is not drawn once`);
      continue;
    }
    const otherBefore = rowsOf(other).join("\n");
    const rendersBefore = renders;
    click(at.x + 2, at.y);
    const after = rowsOf(entry);
    if (clockFrames() !== 0) fail(`at ${width}, row ${i}: ${clockFrames()} frame owners after the click`);
    if (renders === rendersBefore) fail(`at ${width}, row ${i}: the click asked for no render`);
    if (after.length !== before.length) fail(`at ${width}, row ${i}: ${before.length} rows became ${after.length}`);
    if (markedRow(after) !== at.y) fail(`at ${width}, row ${i}: the mark is on row ${markedRow(after)}, not ${at.y}`);
    const inspect = inspectLine(after);
    const expected = inspectRow(TABLE, i);
    // The text between INSPECT and the table panel's right border.
    const shown = inspect < 0 ? "" : (/INSPECT (.*?)\s*│/.exec(plain(after[inspect]))?.[1] ?? "");
    const cutAt = shown.endsWith("…") ? shown.slice(0, -1) : shown;
    if (!cutAt || !expected.startsWith(cutAt)) fail(`at ${width}, row ${i}: INSPECT shows ${JSON.stringify(shown)}, expected ${JSON.stringify(expected)}`);
    const previous = markedRow(before);
    const allowed = new Set([previous, at.y, inspect]);
    after.forEach((line, y) => {
      if (!allowed.has(y) && line !== before[y]) fail(`at ${width}, row ${i}: row ${y} changed: ${JSON.stringify(plain(line))}`);
    });
    if (rowsOf(other).join("\n") !== otherBefore) fail(`at ${width}, row ${i}: the other entry changed`);
    // Rebuilt as pi rebuilds it on Ctrl+O or a theme change, it keeps the selection.
    entry.invalidate();
    if (markedRow(rowsOf(entry)) !== at.y) fail(`at ${width}, row ${i}: the selection did not survive a rebuild`);
  }
}
if (markedRow(rowsOf(other)) >= 0 && rowsOf(other).length > 2) fail("the other entry unfolded or moved its mark");

// Keys. A row click takes keyboard focus from the editor; ↓ and ↑ move the selection and rewrite
// INSPECT, stopping at the ends; any other key goes back to the editor with focus, Esc without itself.
terminal.columns = 80;
fullScreen.draw();
{
  const first = rowOf(rowsOf(entry), TABLE.rows[0].label)!;
  click(first.x + 2, first.y);
  if (fullScreen.getFocusedComponent() === editor) fail("a row click left keyboard focus on the editor");
  const key = (data: string) => {
    input(data);
    fullScreen.draw();
  };
  for (const [i, row] of TABLE.rows.entries()) {
    if (i > 0) key("\x1b[B");
    const lines = rowsOf(entry);
    if (markedRow(lines) !== rowOf(lines, row.label)?.y) fail(`after ${i} ↓: the mark is not on ${row.label}`);
    if (!plain(lines[inspectLine(lines)] ?? "").includes(row.label)) fail(`after ${i} ↓: INSPECT does not name ${row.label}`);
  }
  key("\x1b[B");
  if (markedRow(rowsOf(entry)) !== rowOf(rowsOf(entry), TABLE.rows.at(-1)!.label)?.y) fail("↓ on the last row moved the mark");
  key("\x1b[A");
  if (markedRow(rowsOf(entry)) !== rowOf(rowsOf(entry), TABLE.rows.at(-2)!.label)?.y) fail("↑ did not move the mark up");
  if (clockFrames() !== 0) fail(`${clockFrames()} frame owners after the arrows`);
  if (typed.length) fail(`the editor got keys while the entry had focus: ${JSON.stringify(typed)}`);
  key("x");
  if (fullScreen.getFocusedComponent() !== editor) fail("a key other than ↑ ↓ did not give focus back to the editor");
  if (typed.join() !== "x") fail(`the editor did not get the key that gave focus back: ${JSON.stringify(typed)}`);
  key("y");
  if (typed.join() !== "x,y") fail(`the editor lost a key once focus was back: ${JSON.stringify(typed)}`);
  click(first.x + 2, first.y);
  key("\x1b");
  if (fullScreen.getFocusedComponent() !== editor || typed.length !== 2) fail("Esc did not hand focus back on its own");
}

// pi loads each extension with its own copy of the module.
{
  const copy = (await import(`${"../../compact-tool-rows/chat-animation/entry.ts"}?copy`)) as typeof import("../../compact-tool-rows/chat-animation/entry.ts");
  if (copy.registerChatAnimations === registerChatAnimations) fail("the second copy of entry.ts is the first one");
  const view = copy.animationView(SPEC, clock - 3_600_000, theme, () => {}, new Set(), true);
  const at = rowOf(view.render(79), TABLE.rows[1].label)!;
  const taken = view.handleMouse?.({ type: "click", button: "left", x: at.x + 2, y: at.y } as never);
  if ((taken as { focus?: boolean } | undefined)?.focus !== true) fail(`a row click on another extension's dashboard returned ${JSON.stringify(taken)}, want focus: true`);
}

// Every width 8-160, with each row selected that the width draws: fits, no broken codes, scrollbar cell blank.
let checked = 0;
for (let width = 8; width <= 160; width++) {
  terminal.columns = width;
  fullScreen.draw();
  for (const row of [undefined, ...TABLE.rows]) {
    if (row) {
      const at = rowOf(rowsOf(entry), row.label);
      if (!at) continue;
      click(at.x + 2, at.y);
    }
    const drawn = rowsOf(entry);
    const screen = fullScreen.getScreenLines().map(plain);
    const top = entryTop();
    drawn.forEach((line, y) => {
      const what = `width ${width}${row ? `, ${row.label} selected` : ""}, row ${y}`;
      if (visibleWidth(line) > width - 1) fail(`${what}: ${visibleWidth(line)} columns`);
      if (plain(line).includes("\x1b")) fail(`${what}: a broken style code`);
      const shown = screen[top + y];
      if (shown === undefined || !SCROLLBAR.test(shown) || visibleWidth(shown) !== width) fail(`${what}: no scrollbar in the last cell: ${JSON.stringify(shown)}`);
      else if (shown.replace(SCROLLBAR, "").trimEnd() !== plain(line).trimEnd()) fail(`${what}: drawn ${JSON.stringify(plain(line))}, shown ${JSON.stringify(shown)}`);
      checked++;
    });
    if (clockFrames() !== 0) fail(`width ${width}: ${clockFrames()} frame owners at rest`);
  }
}

// A click outside the table replays, takes no focus, and leaves no frame owner once played.
terminal.columns = 80;
fullScreen.draw();
click(3, 1);
if (fullScreen.getFocusedComponent() !== editor) fail("a click outside the table took keyboard focus");
if (clockFrames() === 0) fail("a click outside the table did not replay");
clock += 60_000;
drawFrames(frameMap(), clock);
if (clockFrames() !== 0) fail(`${clockFrames()} frame owners once the replay played out`);
fullScreen.stop();
for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});

for (const failure of failures.slice(0, Number(process.env.SHOW_FAILURES ?? 12))) console.log(`FAIL ${failure}`);
console.log(
  `${failures.length ? `FAIL ${failures.length}` : "ok"} · a click on each of ${TABLE.rows.length} table rows at 41, 80, 120 moves the mark and rewrites INSPECT, nothing else changes, 0 frame owners; ↑ ↓ move it, other keys return to the editor; ${checked} rows at widths 8-160 fit and keep the scrollbar cell blank`,
);
process.exit(failures.length ? 1 : 0);

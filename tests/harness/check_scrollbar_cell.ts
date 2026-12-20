// Check that every transcript entry and message this repository draws keeps the last cell of its width
// blank. Pi's full screen draws the transcript scrollbar over that cell, so a row that reaches it loses
// its last character; pi's own rows keep it blank. check_finish_lines.ts (8b) checks the subagent finish
// line the same way; this check covers the other renderers registered with registerEntryRenderer and
// registerMessageRenderer:
//   - rare-states.ts: the model divider, the branch marker and the "Compaction failed" marker;
//   - workflow-summary.ts: the dsa-attention message, as a one-line summary and as a card;
//   - chat-animation/entry.ts: chat animations and the /confetti ribbon, at rest;
//   - examples/draw/orbit-entry.ts, at rest.
// Each is mounted as pi mounts it (CustomEntryComponent or CustomMessageComponent) in pi's transcript
// viewport, scrollbar "auto" and showing, at every width from 8 to 160. On screen, each of its rows
// must end with the scrollbar glyph in the last column, and the row without it must equal what the
// entry drew.
// Usage, from this folder: node --import ./register.mjs check_scrollbar_cell.ts
import { Container, Text, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { PI_MODULES, PI_THEME } from "./pi-release.mjs";

let clock = 1_000_000_000_000;
Date.now = () => clock;
const { initTheme, theme } = await import(PI_THEME);
initTheme("dark");
const interactive = `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive`;
const { CustomEntryComponent } = await import(`${interactive}/components/custom-entry.js`);
const { CustomMessageComponent } = await import(`${interactive}/components/custom-message.js`);
const { createChatViewport } = await import(`${interactive}/chat-viewport.js`);
const { default: rareStates } = await import("../../rare-states.ts");
const { registerWorkflowSummary } = await import("../../compact-tool-rows/workflow-summary.ts");
const { CHAT_ANIMATION_ENTRY, CONFETTI_ENTRY, registerChatAnimations } = await import("../../compact-tool-rows/chat-animation/entry.ts");
const { default: orbitEntry } = await import("../../examples/draw/orbit-entry.ts");

type Renderer = (...args: any[]) => Component | undefined;
const entryRenderers = new Map<string, Renderer>();
const messageRenderers = new Map<string, Renderer>();
const handlers = new Map<string, Function[]>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerEntryRenderer: (customType: string, fn: Renderer) => entryRenderers.set(customType, fn),
  registerMessageRenderer: (customType: string, fn: Renderer) => messageRenderers.set(customType, fn),
  appendEntry: () => {},
};
rareStates(pi);
registerWorkflowSummary(pi);
registerChatAnimations(pi);
orbitEntry(pi);
const ui: any = { theme, notify: () => {}, setWidget: (_key: string, factory?: Function) => factory?.({ requestRender: () => {} }, theme) };
for (const fn of handlers.get("session_start") ?? []) fn({}, { hasUI: true, ui, model: { id: "m" }, thinkingLevel: "high", sessionManager: { getBranch: () => [] } });

// Entries an hour old, so each draws its resting frame.
const landed = new Date(clock - 3_600_000).toISOString();
const entry = (customType: string, data: unknown) => {
  const renderer = entryRenderers.get(customType);
  if (!renderer) throw new Error(`no entry renderer for ${customType}`);
  return () => new CustomEntryComponent({ type: "custom", customType, data, id: "e1", parentId: null, timestamp: landed }, renderer, 1);
};
const attention = (items: object[]) => () =>
  new CustomMessageComponent({ role: "custom", customType: "dsa-attention", content: "", display: true, details: { items }, timestamp: clock }, messageRenderers.get("dsa-attention"));
const LONG = "the provider closed the connection before the summary arrived, twice";
const cases: [string, string, () => Component][] = [
  ["rare-states.ts", "model divider", entry("rare-states:model", { label: "claude-opus-5-5 · high" })],
  ["rare-states.ts", "model divider, long", entry("rare-states:model", { label: LONG })],
  ["rare-states.ts", "branch marker", entry("rare-states:branch", { label: "branched from turn 4 · 2 earlier messages hidden" })],
  ["rare-states.ts", "branch marker, short", entry("rare-states:branch", { label: "turn 1" })],
  ["rare-states.ts", "compaction failed", entry("rare-states:compaction-failed", { label: "aborted" })],
  ["rare-states.ts", "compaction failed, long", entry("rare-states:compaction-failed", { label: LONG })],
  ["workflow-summary.ts", "finished summary", attention([{ kind: "finished", wid: "wf-a", text: `release (wf-a) done: ${LONG}` }])],
  ["workflow-summary.ts", "question card", attention([{ kind: "question", wid: "wf-a", call: "wf-a/panel-note@1", text: `Which colour?\n${LONG}` }])],
  ["chat-animation/entry.ts", "progress", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "progress", label: "Migrations", done: 3, total: 5 } })],
  ["chat-animation/entry.ts", "steps", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "steps", label: "Release", steps: [{ title: "Bump the version", status: "done" }, { title: "Tag and push", status: "active" }] } })],
  ["chat-animation/entry.ts", "git", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "git", op: "push", branch: "main", range: "1413b23..f79512c" } })],
  ["chat-animation/entry.ts", "tests", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "tests", passed: 41, failed: 2, skipped: 3, label: "auth suite" } })],
  ["chat-animation/entry.ts", "card", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }], footer: "shipped 14:02" } })],
  ["chat-animation/entry.ts", "kpi", entry(CHAT_ANIMATION_ENTRY, { spec: { kind: "kpi", columns: [{ label: "Users", value: 1_204 }, { label: "Churn", value: "1.2%" }] } })],
  ["chat-animation/entry.ts", "confetti", entry(CONFETTI_ENTRY, { seed: 42 })],
  ["examples/draw/orbit-entry.ts", "orbit", entry("example.orbit", {})],
];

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
const dock = { pendingMessages: new Container(), status: new Container(), editor: new Container(), footer: new Container() };
const viewport = createChatViewport({ document: documentRows, ...dock, scrollbar: "auto" });
const fullScreen = new Screen(terminal, false);
for (const component of [documentRows, ...Object.values(dock)]) fullScreen.addChild(component);
fullScreen.setLayoutRoot(viewport.root);
fullScreen.start();
fullScreen.draw();
viewport.transcript.setScrollbarActive(true);

const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m|\x1b\]8;;[^\x07]*\x07/g, "");
const SCROLLBAR = /[│┃█]$/;
const failures = new Map<string, string[]>();
let checked = 0;
for (const [file, name, make] of cases) {
  const component = make();
  documentRows.addChild(component);
  for (let width = 8; width <= 160; width++) {
    terminal.columns = width;
    fullScreen.draw();
    const drawn = component.render(width).map(plain);
    const rows = fullScreen.getScreenLines().map(plain);
    const start = rows.findLastIndex((row) => row.startsWith(` ${FILLER}`)) + 1;
    const fail = (why: string) => failures.set(`${file} · ${name}`, [...(failures.get(`${file} · ${name}`) ?? []), `at ${width}: ${why}`]);
    if (start === 0 || start + drawn.length > rows.length) {
      fail(`not all ${drawn.length} rows are on screen`);
      continue;
    }
    for (const [index, line] of drawn.entries()) {
      const row = rows[start + index];
      if (!SCROLLBAR.test(row) || visibleWidth(row) !== width) fail(`no scrollbar at column ${width - 1}: ${JSON.stringify(row)}`);
      else if (row.replace(SCROLLBAR, "").trimEnd() !== line.trimEnd()) fail(`drawn ${JSON.stringify(line)}, shown ${JSON.stringify(row)}`);
      checked++;
    }
  }
  documentRows.removeChild(component);
}
fullScreen.stop();
for (const fn of handlers.get("session_shutdown") ?? []) fn({}, {});

if (failures.size > 0) {
  for (const [what, lines] of failures) console.log(`FAIL ${what}: ${lines.length} rows, first ${lines[0]}`);
  console.log(`fail · ${[...failures.values()].flat().length} of ${checked} rows reach the scrollbar cell`);
  process.exit(1);
}
console.log(`ok · ${checked} rows of ${cases.length} entries and messages, widths 8-160, stop short of pi's scrollbar`);
process.exit(0);

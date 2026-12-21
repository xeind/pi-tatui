// pi's default theme, `system`, draws a code panel. With no colours reported by the terminal, the
// system theme leaves every background to the terminal, so the panel has no tint: rules above and
// below mark it instead. Once the terminal reports a background, the panel is tinted as in any theme.
// Usage, from this folder: gtimeout 30 node --import ./register.mjs check_code_panel_system.ts
import assert from "node:assert/strict";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { PI_THEME } from "./pi-release.mjs";

const { setTerminalColors } = await import(PI_THEME);
const WIDTH = 40;
const TEXT = "Run this:\n\n```python\ndef f():\n    return 1\n```\n\nDone.";
const theme = () => (globalThis as any)[Symbol.for("@earendil-works/pi-coding-agent:theme")];
const opening = (bg: string) => theme().bg(bg, "\u0000").split("\u0000")[0];

const handlers = new Map<string, Function[]>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: () => {},
};
extension(pi);
const ui: any = { get theme() { return theme(); }, setWidget: () => {}, onTerminalInput: () => () => {}, notify: () => {}, setTitle: () => {} };
const emit = (name: string) => handlers.get(name)?.forEach((fn) => fn({}, { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } }));
emit("session_start");
const draw = () => new Markdown(TEXT, 1, 0, getMarkdownTheme()).render(WIDTH);

// No colours reported: the system theme's panels are the terminal's own background.
initTheme("system");
assert.equal(theme().name, "system");
assert.ok(opening("customMessageBg").startsWith("\x1b[49m"), "the system theme with no reported colours has no tint to draw with");
const lines = draw();
const shown = lines.map((line) => stripTerminalSequences(line).trimEnd());
for (const [index, line] of lines.entries()) assert.ok(visibleWidth(line) <= WIDTH, `line ${index} fits (${visibleWidth(line)} > ${WIDTH})`);
assert.ok(!shown.some((line) => line.includes("```")), "no fence is drawn");
const def = shown.indexOf("  def f():");
assert.ok(def > 0, "the def row starts one cell in from the panel's edge");
assert.equal(shown[def + 1], "      return 1", "the body keeps exactly its own indent after the pad");
assert.match(shown[def - 1], /^ ─+ python ─$/, "a rule with the language sits above the code");
assert.match(shown[def + 2], /^ ─+$/, "a rule sits below the code");

// A reported dark background: the system theme defines a tint, and the panel uses it.
setTerminalColors({ background: { r: 0, g: 0, b: 0 }, foreground: { r: 230, g: 230, b: 230 } });
initTheme("system");
const tint = opening("customMessageBg");
assert.ok(!tint.startsWith("\x1b[49m"), "with a reported background the system theme defines a tint");
const tinted = draw();
const tintedShown = tinted.map((line) => stripTerminalSequences(line).trimEnd());
const tintedDef = tintedShown.indexOf("  def f():");
assert.ok(tintedDef > 0 && tinted[tintedDef].includes(tint), "the code rows are tinted");
assert.match(tintedShown[tintedDef - 1], /^ +python$/, "the language sits alone at the right end of the tinted top row");
assert.ok(!tintedShown.some((line) => line.includes("─")), "a tinted panel draws no rules");

emit("session_shutdown");
for (const line of lines) console.log(line);
console.log(`ok · the system theme draws a code panel: rules with no reported colours, a tint with a reported background`);
process.exit(0);

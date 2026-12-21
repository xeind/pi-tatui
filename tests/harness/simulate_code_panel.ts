// Draw a code block through pi's real Markdown with the code panel on, then copy it the way pi's
// fullscreen mode does: real mouse input to pi-tui's TuiAltScreen, which owns selection and copy.
// Usage, from this folder: gtimeout 30 node --import ./register.mjs simulate_code_panel.ts [width]
import assert from "node:assert/strict";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, type Terminal, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";

const WIDTH = Number(process.argv[2] ?? 72);
const COMMAND = `ssh -t cordovan 'sudo ufw status | grep -E "8443|tailscale0"; sudo ufw allow in on tailscale0 to any port 8444 proto tcp'`;
const PYTHON = ["def f():", "    return 1"];
const TEXT = `Run this:\n\n\`\`\`sh\n${COMMAND}\n\`\`\`\n\nThen:\n\n\`\`\`python\n${PYTHON.join("\n")}\n\`\`\`\n\nThe first part shows how 8443 is allowed.`;

initTheme("nightingale");
const theme = (globalThis as any)[Symbol.for("@earendil-works/pi-coding-agent:theme")];
const handlers = new Map<string, Function[]>();
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {}, emit: () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: () => {},
};
const before = (Markdown.prototype as any).renderToken;
// The copy filter relies on these TuiAltScreen methods, which pi-tui does not publish. A pi update
// that renames or drops one must fail here, by name, before a copy quietly keeps the pad.
for (const name of ["getActiveSelectionText", "getSelectionBounds", "getSelectionSourceLine"]) {
  assert.equal(typeof Reflect.get(TuiAltScreen.prototype, name), "function", `pi-tui's TuiAltScreen has no ${name}(): the code panel's copy filter needs it`);
}
const copyBefore = Reflect.get(TuiAltScreen.prototype, "getActiveSelectionText");
extension(pi);
const ui: any = { theme, setWidget: () => {}, onTerminalInput: () => () => {}, notify: () => {}, setTitle: () => {} };
const emit = (name: string) => handlers.get(name)?.forEach((fn) => fn({}, { hasUI: true, cwd: "/tmp", ui, sessionManager: { getBranch: () => [], getSessionName: () => undefined } }));
emit("session_start");

const draw = () => new Markdown(TEXT, 1, 0, getMarkdownTheme()).render(WIDTH);
const lines = draw();
const shown = lines.map((line) => stripTerminalSequences(line).trimEnd());
for (const [index, line] of lines.entries()) assert.ok(visibleWidth(line) <= WIDTH, `line ${index} fits (${visibleWidth(line)} > ${WIDTH})`);
assert.ok(!shown.some((line) => line.includes("```")), "no fence is drawn");

// pi's fullscreen screen with this message, and a mouse. Copies land in `copies`.
let input: (data: string) => void = () => {};
const terminal: Terminal = {
  start: (onInput: (data: string) => void) => (input = onInput),
  stop: () => {},
  drainInput: async () => {},
  write: () => {},
  columns: WIDTH,
  rows: lines.length + 4,
  kittyProtocolActive: false,
  moveBy: () => {},
  hideCursor: () => {},
  showCursor: () => {},
  clearLine: () => {},
  clearFromCursor: () => {},
  clearScreen: () => {},
  setTitle: () => {},
  setProgress: () => {},
  setProgramStatus: () => {},
};
const copies: string[] = [];
/** pi's fullscreen renderer, drawn on demand instead of on its next tick. */
class Screen extends TuiAltScreen {
  draw(): void {
    this.doRender();
  }
}
const screen = new Screen(terminal, false, undefined, { copySelection: (text: string) => (copies.push(text), true) });
screen.addChild(new Markdown(TEXT, 1, 0, getMarkdownTheme()));
screen.start();
screen.draw();
const rows = screen.getScreenLines().map((line) => stripTerminalSequences(line).trimEnd());
/** Press at (x, y), drag to (toX, toY), release; columns and rows from 0. Returns what pi copied. */
const copy = (x: number, y: number, toX = x, toY = y, clicks = 1): string => {
  const at = (button: number, cx: number, cy: number, end: string) => input(`\x1b[<${button};${cx + 1};${cy + 1}${end}`);
  for (let click = 0; click < clicks; click++) {
    at(0, x, y, "M");
    if (toX !== x || toY !== y) at(32, toX, toY, "M");
    at(0, toX, toY, "m");
  }
  screen.draw();
  return copies.at(-1) ?? "";
};
const rowOf = (start: string) => rows.findIndex((line) => line.trim().startsWith(start));

// A wrap breaks at a space, and the copy trims it, so a row break stands where that space was.
const commandStart = rowOf("ssh -t");
const commandEnd = rows.findIndex((line, index) => index > commandStart && line.trim() === "");
const command = copy(0, commandStart, WIDTH - 1, commandEnd - 1);
assert.equal(command.split("\n").join(" "), COMMAND, "the command's rows, dragged from the screen's left edge, copy as the command alone");

// Every way into a row copies exactly its code: no margin, no pad, no added indent.
const defRow = rowOf("def f():");
assert.equal(copy(4, defRow, 4, defRow, 3), "def f():", "a triple-click copies the whole row as its code");
assert.equal(copy(0, defRow, WIDTH - 1, defRow + 1), "def f():\n    return 1", "a drag from the left edge copies the code and its own indent");
assert.equal(copy(2, defRow, WIDTH - 1, defRow + 1), "def f():\n    return 1", "so does a drag from the first character of code");
assert.equal(copy(6, defRow, 8, defRow), "f()", "a drag inside the code copies what it covers");
const textRow = rowOf("Run this:");
assert.equal(copy(0, textRow, WIDTH - 1, textRow), rows[textRow], "a row outside a panel copies as pi copies it");
screen.stop();
// A shell block is coloured part by part: the command word and its option each in their theme colour.
const opening = (color: string) => theme.fg(color, "\u0000").split("\u0000")[0];
assert.ok(lines[commandStart].includes(`${opening("syntaxFunction")}ssh`), "the command word has the function colour");
assert.ok(lines[commandStart].includes(`${opening("syntaxType")}-t`), "the option has the type colour");
// Code starts one cell inside the tint, after pi's 1-column margin: the body keeps its own 4-space indent.
const drawnDef = shown.findIndex((line) => line === "  def f():");
assert.ok(drawnDef > 0, "the def row starts one cell in from the panel's edge");
assert.equal(shown[drawnDef + 1], "      return 1", "the body keeps exactly its own indent after the pad");
// Every row of a panel is tinted: the top row (language), the code rows and the bottom row.
const tinted = (line: string) => line.includes(theme.bg("customMessageBg", "\u0000").split("\u0000")[0]);
assert.ok(tinted(lines[drawnDef - 1]) && tinted(lines[drawnDef]) && tinted(lines[drawnDef + 2]), "the panel's rows are tinted");
assert.match(shown[drawnDef - 1], /^ +python$/, "the language sits alone at the right end of the top row");

emit("session_shutdown");
assert.equal((Markdown.prototype as any).renderToken, before, "shutdown gives pi its own drawing back");
assert.equal(Reflect.get(TuiAltScreen.prototype, "getActiveSelectionText"), copyBefore, "shutdown gives pi its own copy back");
assert.ok(draw().some((line) => stripTerminalSequences(line).includes("```")), "after shutdown pi draws its fences again");

for (const line of lines) console.log(line);
console.log(`ok · ${lines.length} lines at width ${WIDTH}; code starts one cell in; 6 screen copies give exactly the code; pi's drawing and copy restored at shutdown`);
process.exit(0);

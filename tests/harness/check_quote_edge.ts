// A markdown blockquote's left edge is a space with the quote border's colour as background, not
// pi's `│ ` border, so a copy of the screen gives the quote text after plain whitespace. Each
// nesting level gets its own edge. With no usable colour (pi's `system` theme with no reported
// colours) pi's border stays, and at shutdown pi's renderer is back.
// Usage, from this folder: gtimeout 30 node --import ./register.mjs check_quote_edge.ts
import assert from "node:assert/strict";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";

const LONG = "a quoted line long enough that it wraps at most of the widths this check draws";
const TEXT = `Before.\n\n> First quote line.\n> ${LONG}\n>\n> > Nested quote.\n\nAfter.`;
const WORDS = `First quote line. ${LONG} Nested quote.`.split(/\s+/);
const theme = () => (globalThis as any)[Symbol.for("@earendil-works/pi-coding-agent:theme")];
const prototype = Markdown.prototype as any;
const original = prototype.renderToken;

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
const draw = (width: number) => [...new Markdown(TEXT, 1, 0, getMarkdownTheme()).render(width)];
/** The rows between the blank rows after "Before." and before "After.": the quote's own lines, blank ones dropped. */
const quoteRows = (lines: string[]) => {
  const shown = lines.map((line) => stripTerminalSequences(line));
  const first = shown.findIndex((line) => line.trim() === "") + 1;
  const last = shown.findLastIndex((line) => line.trim() === "");
  return lines.slice(first, last).filter((_, i) => shown[first + i].trim() !== "");
};

initTheme("nightingale");
const edgeBg = theme().style(" ", { bg: theme().colors.mdQuoteBorder }).split(" ")[0];
assert.match(edgeBg, /^\x1b\[48;/, "the fixture theme has a quote border colour to draw with");
let checked = 0;
for (let width = 8; width <= 160; width++) {
  const lines = draw(width);
  for (const [index, line] of lines.entries()) assert.ok(visibleWidth(line) <= width, `width ${width}: line ${index} fits (${visibleWidth(line)})`);
  const rows = quoteRows(lines);
  assert.ok(rows.length >= 3, `width ${width}: the quote has rows`);
  const words: string[] = [];
  for (const row of rows) {
    const text = stripTerminalSequences(row);
    assert.ok(!text.includes("│"), `width ${width}: no │ on a quote row: ${JSON.stringify(text)}`);
    assert.match(text, /^ +\S/, `width ${width}: the copy has only leading whitespace before the text`);
    // Pi's margin of one cell, then two cells for each level: the edge, a space with the border
    // colour behind it, and one plain space.
    const depth = (text.length - text.trimStart().length - 1) / 2;
    assert.ok(depth === 1 || depth === 2, `width ${width}: the text sits at a quote level's column: ${JSON.stringify(text)}`);
    assert.equal(row.split(`${edgeBg} `).length - 1, depth, `width ${width}: each level's edge has the background: ${JSON.stringify(row)}`);
    words.push(...text.trim().split(/\s+/));
  }
  assert.deepEqual(words.join(""), WORDS.join(""), `width ${width}: the copied quote text is the quote's own text`);
  checked++;
}

// Nesting: the nested line has two edges, each with the background, at the column pi's borders used.
const wide = quoteRows(draw(80));
const nested = wide.find((row) => stripTerminalSequences(row).includes("Nested"));
assert.ok(nested, "the quote at width 80 has a nested quote row");
assert.equal(nested.split(edgeBg).length - 1, 2, "the nested quote line has an edge for each level");
assert.ok(stripTerminalSequences(nested).startsWith(`${" ".repeat(5)}Nested`), "nested text sits at the column pi's borders gave it");
assert.ok(stripTerminalSequences(wide[0]).startsWith("   First"), "quoted text sits at the column pi's border gave it");

// No usable colour: pi's own border stays.
initTheme("system");
assert.ok(theme().fg("mdQuoteBorder", "x").startsWith("\x1b[39m"), "the system theme with no reported colours leaves the border colour to the terminal");
const plain = quoteRows(draw(60)).map((row) => stripTerminalSequences(row));
assert.ok(plain.every((row) => row.includes("│ ")), "with no usable colour pi's │ border stays");

emit("session_shutdown");
assert.equal(prototype.renderToken, original, "pi's renderer is back at shutdown");
initTheme("nightingale");
assert.ok(quoteRows(draw(60)).some((row) => stripTerminalSequences(row).includes("│ ")), "after shutdown pi draws its own border");
for (const line of wide) console.log(line);
console.log(`ok · quote edges at ${checked} widths: a coloured space, no │, copies as whitespace; pi's border without a colour and after shutdown`);
process.exit(0);

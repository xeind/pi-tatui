// Draw a code block through pi's real Markdown with the code panel on, and check what a mouse copy
// in pi would take from it: each row's text with terminal codes stripped and trailing spaces trimmed.
// Usage, from this folder: gtimeout 30 node --import ./register.mjs simulate_code_panel.ts [width]
import assert from "node:assert/strict";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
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
  registerToolRenderer: () => {},
};
const before = (Markdown.prototype as any).renderToken;
extension(pi);
const ui: any = { theme, setWidget: () => {}, onTerminalInput: () => () => {}, notify: () => {} };
const emit = (name: string) => handlers.get(name)?.forEach((fn) => fn({}, { hasUI: true, ui, sessionManager: { getBranch: () => [] } }));
emit("session_start");

const draw = () => new Markdown(TEXT, 1, 0, getMarkdownTheme()).render(WIDTH);
const lines = draw();
const copied = lines.map((line) => stripTerminalSequences(line).trimEnd());
for (const [index, line] of lines.entries()) assert.ok(visibleWidth(line) <= WIDTH, `line ${index} fits (${visibleWidth(line)} > ${WIDTH})`);
assert.ok(!copied.some((line) => line.includes("```")), "no fence is drawn");

// The command's rows, read back the way a copy reads them, hold the command and nothing else.
const commandStart = copied.findIndex((line) => line.trim().startsWith("ssh -t"));
const commandRows = copied.slice(commandStart, commandStart + Math.ceil(COMMAND.length / (WIDTH - 2)) + 1).filter((line) => line.trim() !== "");
// A wrap breaks at a space, and the copy trims it, so a row break stands where that space was.
assert.equal(commandRows.map((line) => line.slice(1)).join(" "), COMMAND, "the command copies whole, a row break for each wrap");
// A shell block is coloured part by part: the command word and its option each in their theme colour.
const opening = (color: string) => theme.fg(color, "\u0000").split("\u0000")[0];
assert.ok(lines[commandStart].includes(`${opening("syntaxFunction")}ssh`), "the command word has the function colour");
assert.ok(lines[commandStart].includes(`${opening("syntaxType")}-t`), "the option has the type colour");
// Python keeps its own indent and gains none: the second row has 4 spaces after the 1-column margin, not 6.
const defRow = copied.findIndex((line) => line === " def f():");
assert.ok(defRow > 0, "the def row starts at the text column");
assert.equal(copied[defRow + 1], "     return 1", "the body keeps exactly its own indent");
// Every row of a panel is tinted: the top row (language), the code rows and the bottom row.
const tinted = (line: string) => line.includes(theme.bg("customMessageBg", "\u0000").split("\u0000")[0]);
assert.ok(tinted(lines[defRow - 1]) && tinted(lines[defRow]) && tinted(lines[defRow + 2]), "the panel's rows are tinted");
assert.match(copied[defRow - 1], /^ +python$/, "the language sits alone at the right end of the top row");

emit("session_shutdown");
assert.equal((Markdown.prototype as any).renderToken, before, "shutdown gives pi its own drawing back");
assert.ok(draw().some((line) => stripTerminalSequences(line).includes("```")), "after shutdown pi draws its fences again");

for (const line of lines) console.log(line);
console.log(`ok · ${lines.length} lines at width ${WIDTH}; the command and the python copy exactly; pi's drawing restored at shutdown`);
process.exit(0);

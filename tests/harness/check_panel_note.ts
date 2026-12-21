// Check: a panel longer than PANEL_ROWS says on its bottom border what a click does, in plain text:
// "14/N · click to open" while folded, "N/N · click to fold" once open. The note uses no Nerd Font
// glyph. Where the border is too narrow, the hint drops whole and never ends mid-word in a "…", and
// the border keeps its corners and its width. Checked on the boxes the subagent tree draws (boxLines
// with the plain note) and on a real bash panel through the extension, folded and open.
// Usage, from this folder: node --import ./register.mjs check_panel_note.ts [print]
// With print, it also prints the bash panel's bottom border at every width.
import { PI_THEME } from "./pi-release.mjs";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { boxLines, PANEL_ROWS, panelNote, rowTheme } from "../../compact-tool-rows/drawing.ts";

const { theme: piTheme } = await import(PI_THEME);
initTheme("nightingale");
const theme = rowTheme(piTheme);

const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const PRIVATE_USE = /[\u{E000}-\u{F8FF}\u{F0000}-\u{10FFFF}]/u;
const HINTS = ["click to open", "click to fold"];
const problems: string[] = [];
let frames = 0;

/** The box's rows, from "╭─" to "╯": every row as wide as the top edge, the bottom edge whole, the hint whole or absent. */
function checkBox(label: string, lines: string[], width: number, full: boolean, wantHint: boolean) {
  frames++;
  for (const line of lines) if (visibleWidth(line) > width) problems.push(`${label}: a line is ${visibleWidth(line)} wide`);
  const rows = lines.map(plain);
  const top = rows.findIndex((row) => row.trimStart().startsWith("╭─"));
  const end = rows.findIndex((row) => row.trimStart().startsWith("╰─"));
  if (top < 0 || end < 0) return problems.push(`${label}: no box drawn: ${JSON.stringify(rows)}`);
  const boxWidth = visibleWidth(rows[top].trim());
  for (const row of rows.slice(top, end + 1)) {
    if (visibleWidth(row.trim()) !== boxWidth) problems.push(`${label}: a box row is ${visibleWidth(row.trim())} wide, not ${boxWidth}: ${JSON.stringify(row)}`);
  }
  const bottom = rows[end].trim();
  if (process.argv[2] === "print" && label.startsWith("bash")) console.log(`${String(width).padStart(3)} ${full ? "open  " : "folded"} ${bottom}`);
  if (!/^╰─.*─╯$/.test(bottom)) problems.push(`${label}: the bottom border is broken: ${JSON.stringify(bottom)}`);
  if (PRIVATE_USE.test(rows.join(""))) problems.push(`${label}: a Nerd Font glyph is drawn`);
  const hint = HINTS[full ? 1 : 0];
  const said = bottom.includes(hint);
  if (bottom.includes("click") && !said) problems.push(`${label}: the hint is cut: ${JSON.stringify(bottom)}`);
  if (said && !/\d+\/\d+ · click to (open|fold)/.test(bottom)) problems.push(`${label}: the hint is not after the count: ${JSON.stringify(bottom)}`);
  if (wantHint && !said) problems.push(`${label}: the border does not say ${JSON.stringify(hint)}: ${JSON.stringify(bottom)}`);
  const count = /(\d+)\/(\d+)/.exec(bottom);
  if (said && count && (full ? count[1] !== count[2] : Number(count[1]) !== PANEL_ROWS)) problems.push(`${label}: the count reads ${count[0]}`);
}

// The subagent tree's box: boxLines with the plain note, at every width it can be given.
for (const full of [false, true]) {
  const note = panelNote(73, full);
  if (note !== (full ? "73/73 · click to fold" : `${PANEL_ROWS}/73 · click to open`)) problems.push(`panelNote reads ${JSON.stringify(note)}`);
  const body = Array.from({ length: full ? 73 : PANEL_ROWS }, (_, index) => `line ${index + 1}`);
  for (let width = 4; width <= 160; width++) {
    checkBox(`tree ${width} ${full ? "open" : "folded"}`, boxLines("worker · done", body, note, width, theme), width, full, width >= note.length + 6);
  }
}

// A real bash panel with 73 lines of output, through the extension, opened and unfolded by clicks.
let clock = 1_000_000;
Date.now = () => clock;
type Handler = (event: unknown, ctx: unknown) => void;
const handlers = new Map<string, Handler[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
extension({
  on: (name: string, fn: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: (tool: string, next: () => unknown) => unknown) => resolvers.push(fn),
  registerShortcut: () => {},
} as never);
const ctx = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
type View = { render(width: number): string[]; handleMouse?(event: unknown): unknown };
type Renderer = { renderCall(args: unknown, theme: unknown, context: unknown): View; renderResult(result: unknown, options: unknown, theme: unknown, context: unknown): View };
const resolve = (tool: string) => resolvers.reduceRight<() => unknown>((next, r) => () => r(tool, next), () => undefined)() as Renderer;

const output = Array.from({ length: 73 }, (_, index) => `line ${index + 1}`).join("\n");
let content: unknown[] = [];
for (let width = 8; width <= 160; width++) {
  const id = `seq-${width}`;
  const args = { command: "seq 73" };
  content = [...content, { type: "text", text: "between" }, { type: "toolCall", id, name: "bash", arguments: args }];
  emit("message_update", { message: { role: "assistant", content } });
  const context = { toolCallId: id, expanded: true, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const renderer = resolve("bash");
  let view = renderer.renderCall(args, theme, context);
  emit("tool_execution_start", { toolCallId: id });
  clock += 1_200;
  emit("tool_execution_end", { toolCallId: id, isError: false });
  view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
  renderer.renderResult({ content: [{ type: "text", text: output }] }, { expanded: true, isPartial: false }, theme, { ...context, durationMs: 1_200 });
  clock += 2_000;
  view.render(width);
  view.handleMouse?.({ type: "click", button: "left", y: 0, x: 1 });
  clock += 2_000;
  const folded = view.render(width);
  // Room for "exit 0 · 1.2s · 14/75 · click to open" at the widest the status and count reach.
  checkBox(`bash ${width} folded`, folded, width, false, width >= 60);
  const panelY = folded.findIndex((line) => plain(line).includes("╭─"));
  if (panelY < 0) continue;
  view.handleMouse?.({ type: "click", button: "left", y: panelY, x: 6 });
  clock += 2_000;
  checkBox(`bash ${width} open`, view.render(width), width, true, width >= 60);
  view.handleMouse?.({ type: "click", button: "left", y: panelY, x: 6 });
  clock += 2_000;
}
emit("session_shutdown", {});

if (problems.length) {
  console.log(`FAIL: ${problems.length} problems in ${frames} boxes`);
  for (const p of problems.slice(0, 12)) console.log(`  ${p}`);
  process.exit(1);
}
console.log(`ok · ${frames} boxes at widths 4-160 (tree) and 8-160 (bash): the panel note says "click to open" or "click to fold" in plain text, drops the hint whole when narrow, and the border stays whole`);
process.exit(0);

// Check: when a running command prints a new line, only the characters that differ from the line
// before change colour, and the newest line is still from TAIL_CHANGE_MS after it arrived. Text never
// moves: the row left of its tail stays the same while the tail changes, and no line is wider than its
// width. Both places the newest line shows: the row's tail (rows.tail on) and the opened box.
// A real bash row through the extension, in the nightingale theme, on a fake clock every 10 ms.
// Usage, from this folder: node --import ./register.mjs check_live_tail.ts [tail|box]   (default both)
import { PI_THEME } from "./pi-release.mjs";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings, rowTheme } from "../../compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../compact-tool-rows/color-settings-format.ts";
import { TAIL_CHANGE_MS } from "../../compact-tool-rows/live-format.ts";

// Pi's live theme is not a public export, so it is read from the installed release.
const { theme: piTheme } = await import(PI_THEME);
initTheme("nightingale");
const theme = rowTheme(piTheme);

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

/** A drawn line as characters, each with the style codes in force where it is drawn. */
type Cell = { char: string; code: string };
function cells(line: string): Cell[] {
  const out: Cell[] = [];
  let code = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    if (part.startsWith("\x1b[")) code = part === "\x1b[0m" || part === "\x1b[39m" ? "" : code + part;
    else for (const char of part) out.push({ char, code });
  }
  return out;
}
const plain = (line: string) => cells(line).map((cell) => cell.char).join("");

/** The newest output line's cells in a frame: after the tail gap on the row, or the box's last output row. */
function newest(mode: "tail" | "box", lines: string[]): Cell[] | undefined {
  if (mode === "tail") {
    const row = cells(lines[0] ?? "");
    const gap = row.findIndex((cell) => cell.char === "│");
    if (gap < 0) return undefined;
    const tail = row.slice(gap + 2);
    const end = tail.findIndex((cell, i) => cell.char === " " && tail[i + 1]?.char === " ");
    return end < 0 ? tail : tail.slice(0, end);
  }
  const row = [...lines].reverse().find((line) => /compiling|built/.test(plain(line)));
  if (!row) return undefined;
  const all = cells(row);
  const start = plain(row).search(/compiling|built/);
  return all.slice(start, start + plain(row).slice(start).trimEnd().replace(/\s*│$/, "").length);
}

/** The lines the command prints, ms from its start. The second comes 600 ms after the first; the third 50 ms after the second. */
const PRINTS: [number, string][] = [
  [400, "compiling src/auth.ts"],
  [1_000, "compiling src/cart.ts"],
  [1_050, "compiling src/core.ts"],
  [2_000, "built 3 files"],
];

let content: unknown[] = [];
function run(mode: "tail" | "box", width: number): string[] {
  applyRowSettings({ ...DEFAULT_ROW_SETTINGS, tail: mode === "tail" });
  const id = `${mode}-${width}`;
  const start = clock;
  const args = { command: "make build" };
  content = [...content, { type: "text", text: "between" }, { type: "toolCall", id, name: "bash", arguments: args }];
  emit("message_update", { message: { role: "assistant", content } });
  const context = { toolCallId: id, expanded: mode === "box", outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  const renderer = resolve("bash");
  let view = renderer.renderCall(args, theme, context);
  emit("tool_execution_start", { toolCallId: id });
  const problems: string[] = [];
  const frames = new Map<number, { lines: string[]; tail: Cell[] | undefined }>();
  let output = "";
  for (let ms = 0; ms <= 2_600; ms += 10) {
    clock = start + ms;
    output = PRINTS.filter(([at]) => at <= ms).map(([, line]) => line).join("\n");
    // As pi's frame clock does through invalidate: the call renderer runs again with its last
    // component, then the result renderer with the output so far.
    view = renderer.renderCall(args, theme, { ...context, lastComponent: view });
    renderer.renderResult({ content: [{ type: "text", text: output }] }, { expanded: mode === "box", isPartial: true }, theme, { ...context });
    let lines = view.render(width);
    // The box opens on a click on the row, as a reader opens it; it stays open while the call runs.
    if (mode === "box" && ms === 0) {
      view.handleMouse?.({ type: "click", button: "left", y: 0, x: 5 });
      lines = view.render(width);
    }
    for (const line of lines) if (visibleWidth(line) > width) problems.push(`${ms} ms: a line is ${visibleWidth(line)} wide: ${plain(line)}`);
    frames.set(ms, { lines, tail: newest(mode, lines) });
  }
  emit("tool_execution_end", { toolCallId: id, isError: false });

  const tailAt = (ms: number) => frames.get(ms)?.tail;
  const same = (a: Cell[] | undefined, b: Cell[] | undefined) => JSON.stringify(a) === JSON.stringify(b);
  if (!tailAt(500)) return [...problems, `no newest line drawn at 500 ms: ${JSON.stringify(frames.get(500)?.lines.map(plain))}`];
  // 1. Text never moves: on the row, everything left of the tail (past the running glyph) stays the same.
  if (mode === "tail") {
    let left: string | undefined;
    for (const [ms, frame] of frames) {
      const row = plain(frame.lines[0] ?? "");
      if (!row.includes("│")) continue;
      const before = row.split("│")[0].replace(/^\s*\S+/, "");
      if (left !== undefined && before !== left) problems.push(`${ms} ms: the row left of the tail moved: ${JSON.stringify(left)} -> ${JSON.stringify(before)}`);
      left = before;
    }
  }
  // 2. Still from TAIL_CHANGE_MS after each line, until the next one.
  PRINTS.forEach(([at], i) => {
    const until = Math.min(PRINTS[i + 1]?.[0] ?? 2_600, at + 900);
    const rest = tailAt(at + TAIL_CHANGE_MS + 10);
    for (let ms = at + TAIL_CHANGE_MS + 10; ms < until; ms += 10) if (!same(tailAt(ms), rest)) problems.push(`${ms} ms: the newest line still changes ${ms - at} ms after it came`);
  });
  // 3. Only the characters that differ change. auth -> cart, 600 ms apart: the shared characters keep
  // their resting codes through the change, and the changed ones do move.
  // At a width where the timer takes the tail's room (41 columns, from 1 s on), the row has no tail to check.
  if (!tailAt(1_000)) {
    skipped.push(`${mode} ${width}`);
    return problems;
  }
  const restBefore = tailAt(990) ?? [];
  const restAfter = tailAt(1_040) && tailAt(1_000 + TAIL_CHANGE_MS + 10);
  let moved = false;
  for (let ms = 1_000; ms < 1_050; ms += 10) {
    const tail = tailAt(ms) ?? [];
    tail.forEach((cell, i) => {
      const shared = PRINTS[0][1][i] === PRINTS[1][1][i];
      if (shared && cell.code !== restBefore[i]?.code) problems.push(`${ms} ms: the shared character ${JSON.stringify(cell.char)} at ${i} changed colour`);
      if (!shared && cell.code !== restBefore[i]?.code) moved = true;
    });
  }
  if (!moved) problems.push("between 1000 and 1050 ms the changed characters never moved");
  if (!restAfter) problems.push("no newest line after the change");
  return problems;
}

const skipped: string[] = [];
const modes = (process.argv[2] ? [process.argv[2]] : ["tail", "box"]) as ("tail" | "box")[];
const all: string[] = [];
// 41: the narrowest pane where the tail shows before the timer takes its room; the row leaves pi's scrollbar cell blank.
for (const mode of modes) for (const width of [41, 74, 120]) all.push(...run(mode, width).map((p) => `${mode} ${width}: ${p}`));
// The extension's frame clock and timers stop at session shutdown; the harnesses exit by hand, as pi does.
emit("session_shutdown", {});
if (all.length) {
  console.log(`FAIL: ${all.length} problems`);
  for (const p of all.slice(0, 12)) console.log(`  ${p}`);
  process.exit(1);
}
console.log(`ok · a new output line changes only its differing characters and is still ${TAIL_CHANGE_MS} ms after it arrives, in the row's tail and the opened box, at 41, 74 and 120 columns${skipped.length ? ` (no tail to change at ${skipped.join(", ")}: the timer takes its room)` : ""}`);
process.exit(0);

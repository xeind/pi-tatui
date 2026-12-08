// Check: when a running row's text changes ("2 commands" to "3 commands"), only the characters that
// changed start bold in the emphasis colour and ease to the sweep's ink within 280 ms; every other
// character keeps the sweep's ink, and the line keeps its width while it eases.
// The clock is frozen, so each frame is compared with shimmer() at the same moment, character by character.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_running_text_change.ts
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings, rowTheme, shimmer } from "../../compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../compact-tool-rows/color-settings-format.ts";

initTheme("nightingale");
const { theme: piTheme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
const theme = rowTheme(piTheme);

let clock = 1_000_000;
Date.now = () => clock;

const handlers = new Map<string, Function[]>();
const resolvers: Function[] = [];
const pi = { on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]), events: { on: () => () => {} }, registerCommand: () => {}, registerTool: () => {}, registerMessageRenderer: () => {}, registerEntryRenderer: () => {}, registerToolRenderer: (f: Function) => resolvers.push(f) };
extension(pi as never);
const ctx = { hasUI: true, ui: { theme: piTheme, onTerminalInput: () => () => {}, setWidget: () => {}, notify: () => {} }, sessionManager: { getBranch: () => [] } };
const emit = (n: string, e: unknown) => handlers.get(n)?.forEach((f) => f(e, ctx));
emit("session_start", {});
applyRowSettings({ ...DEFAULT_ROW_SETTINGS, groupCommands: true, running: "sweep" });
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

const WIDTH = 100;
const content: unknown[] = [];
const views: { render(width: number): string[]; invalidate(): void }[] = [];
function start(id: string): void {
  const args = { command: "sleep 30" };
  content.push({ type: "toolCall", id, name: "bash", arguments: args });
  emit("message_update", { message: { role: "assistant", content: [...content] } });
  const context = { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  views.push(resolve("bash").renderCall(args, theme, context));
  emit("tool_execution_start", { toolCallId: id });
}
emit("message_start", { message: { role: "assistant", content: [] } });

/** Each visible character of a styled line with the foreground and boldness it is drawn in. */
function inks(line: string): { char: string; ink: string }[] {
  let fg = "default";
  let bold = false;
  const out: { char: string; ink: string }[] = [];
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part);
    if (!code) {
      for (const char of part) out.push({ char, ink: `${fg}${bold ? " bold" : ""}` });
      continue;
    }
    const params = code[1] === "" ? ["0"] : code[1].split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "0") (fg = "default"), (bold = false);
      else if (p === "1") bold = true;
      else if (p === "22") bold = false;
      else if (p === "39") fg = "default";
      else if (p === "38" && params[i + 1] === "2") (fg = params.slice(i + 2, i + 5).join(",")), (i += 4);
      else if (p === "38" && params[i + 1] === "5") (fg = `p${params[i + 2]}`), (i += 2);
      else if (/^3[0-7]$|^9[0-7]$/.test(p)) fg = `p${p}`;
    }
  }
  return out;
}

const plain = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, "");
/** The group row (the first view leads the group) and where its text starts. */
function row(width = WIDTH): string {
  // As the frame clock does for a running row: clear its cached lines, then draw.
  views[0].invalidate();
  return views[0].render(width)[0];
}
/** The row's text and the ink shimmer() gives it at this moment, `firstAt` being the group's first frame. */
function compare(line: string, firstAt: number): { text: string; drawn: string[]; swept: string[] } {
  const all = inks(line);
  const at = plain(line).indexOf("run ");
  // The verb and summary end at their "…" when cut, else where the gap before the right-edge zone starts.
  const text = /^run {4}[^…]*?(?:…|(?= {2,})|$)/.exec(plain(line).slice(at))?.[0] ?? "";
  const drawn = all.slice(at, at + [...text].length).map((c) => c.ink);
  const swept = inks(shimmer(text, Math.max(0, clock - (firstAt + 200)), theme)).map((c) => c.ink);
  return { text, drawn, swept };
}

start("a");
start("b");
const firstAt = clock;
row();
clock += 1_000; // past the new row's 200 ms rise
const before = row();
const beforeText = compare(before, firstAt).text;
assert.match(beforeText, /^run {4}2 commands/, beforeText);

start("c");
const frames: { ms: number; line: string }[] = [];
for (const ms of [0, 70, 140, 280, 300]) {
  clock = firstAt + 1_000 + ms;
  frames.push({ ms, line: row() });
}
const report: string[] = [];
const widths = new Set(frames.map((f) => visibleWidth(f.line)));
for (const { ms, line } of frames) {
  const { text, drawn, swept } = compare(line, firstAt);
  const lit = drawn.map((ink, i) => ink !== swept[i]);
  const litText = [...text].filter((_, i) => lit[i]).join("");
  report.push(`${String(ms).padStart(3)} ms  lit ${JSON.stringify(litText)}  ${JSON.stringify(text.slice(0, 40))}`);
  if (ms === 0) {
    assert.equal(litText, "3", `at the change only the new digit lights: ${report.at(-1)}`);
    const index = [...text].indexOf("3");
    assert.match(drawn[index], / bold$/, "the changed character starts bold");
  }
  if (ms >= 280) assert.equal(litText, "", `by ${ms} ms the change has eased into the sweep: ${report.at(-1)}`);
}
assert.equal(widths.size, 1, `the line keeps its width while it eases: ${[...widths].join(", ")}`);

// A resize cuts the text at another place: that is not a change, and nothing lights.
clock += 1_000;
row();
const resized = row(32);
const { text: cut, drawn, swept } = compare(resized, firstAt);
assert.ok(cut.endsWith("…"), `the resize cuts the text: ${JSON.stringify(cut)}`);
assert.equal(drawn.filter((ink, i) => ink !== swept[i]).length, 0, "a resize lights nothing");

console.log(report.join("\n"));
console.log(`ok · a running row's change lights only "3" and eases into the sweep by 280 ms; width ${[...widths][0]} throughout`);
process.exit(0);

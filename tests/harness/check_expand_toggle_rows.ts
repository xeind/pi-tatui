// Check: per-row expand toggles (pi's result-region click) leave no member's cached row on screen.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_expand_toggle_rows.ts
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { rgbColor } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";

initTheme("nightingale");
const strip = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, "");
const theme: any = {
  fg: (_c: string, t: string) => t,
  bg: (_c: string, t: string) => t,
  bold: (t: string) => t,
  getColorMode: () => "truecolor",
  style: (t: string) => t,
  colors: { muted: rgbColor(120, 120, 120), dim: rgbColor(90, 90, 90), accent: rgbColor(0, 200, 255), warning: rgbColor(255, 158, 59), error: rgbColor(232, 36, 36), success: rgbColor(152, 187, 108), border: rgbColor(88, 88, 88), borderMuted: rgbColor(27, 27, 27), text: rgbColor(200, 192, 147), mdLink: rgbColor(124, 208, 191), syntaxKeyword: rgbColor(165, 132, 192), toolSuccessBg: rgbColor(20, 20, 20), selectedBg: rgbColor(20, 20, 20) },
};
const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => resolvers.push(fn),
};
extension(pi);
const ctx: any = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (name: string, event: any) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
const resolve = (tool: string) => resolvers.reduceRight((next, resolver) => () => resolver(tool, next), () => undefined)();

// A model of pi's ToolExecutionComponent (tool-execution.js): updateDisplay reruns both renderers
// with the last components; invalidate clears the shell's children, then updateDisplay.
class Exec {
  expanded = false;
  result: any;
  call: any;
  res: any;
  id: string;
  tool: string;
  args: any;
  constructor(id: string, tool: string, args: any) {
    this.id = id;
    this.tool = tool;
    this.args = args;
    this.update();
  }
  context(last: any) {
    return { toolCallId: this.id, expanded: this.expanded, outputPad: 1, cwd: "/tmp", isError: false, durationMs: this.result ? 1200 : undefined, lastComponent: last, invalidate: () => this.invalidate() };
  }
  update() {
    const r = resolve(this.tool);
    this.call = r.renderCall(this.args, theme, this.context(this.call));
    if (this.result) this.res = r.renderResult(this.result, { expanded: this.expanded, isPartial: false }, theme, this.context(this.res));
  }
  invalidate() {
    this.call?.invalidate?.();
    this.res?.invalidate?.();
    this.update();
  }
  setExpanded(e: boolean) {
    this.expanded = e;
    this.update();
  }
  render(w: number): string[] {
    const lines = [...this.call.render(w), ...(this.res ? this.res.render(w) : [])].map(strip);
    return lines.length ? ["", ...lines] : [];
  }
}

const ids = { a: { command: "echo alpha" }, b: { command: "echo bravo" } } as Record<string, any>;
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: Object.keys(ids).map((id) => ({ type: "toolCall", id, name: "bash", arguments: ids[id] })) } });
const execs = Object.keys(ids).map((id) => new Exec(id, "bash", ids[id]));
for (const id of Object.keys(ids)) emit("tool_execution_start", { toolCallId: id });
for (const e of execs) {
  e.result = { content: [{ type: "text", text: `${e.id} output line` }] };
  e.update();
}
for (const id of Object.keys(ids)) emit("tool_execution_end", { toolCallId: id });
emit("agent_end", {});
const screen = () => execs.flatMap((e) => e.render(100));
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const clock = (globalThis as any)[Symbol.for("pi-animations.frame-clock")];
const bravo = (lines: string[]) => lines.filter((l) => l.includes("bravo")).length;
// Wait until the shared clock has stopped: nothing animates any more.
const restFrom = Date.now();
while (clock.timer !== undefined && Date.now() - restFrom < 5000) await sleep(40);
console.log(`clock idle after ${Date.now() - restFrom} ms (frames ${clock.frames.size}, timer ${clock.timer === undefined ? "stopped" : "running"})`);
for (const e of execs) e.setExpanded(true); // ctrl+o
screen();
await sleep(200);
screen();
execs[1].setExpanded(false); // click on b's output
screen();
await sleep(200);
screen();
execs[0].setExpanded(false); // click on a's output
await sleep(500);
const stale = screen();
// Before the fix, b's cached row stayed on screen beside its new one: two bravo rows.
assert.equal(bravo(stale), 1, `a row collapsed by a click is drawn once, at rest:\n${stale.join("\n")}`);
for (const e of execs) e.call.invalidate();
assert.equal(bravo(screen()), 1, "and once with every cache cleared");
console.log("ok · after expand-all and two per-row collapses, each row is drawn once");
process.exit(0);

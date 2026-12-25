// Check: two failed runs of one command fold into one row marked "· x2", and the cached screen
// shows the same as a fresh draw.
// Failed reads count together only when they read the same file.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_repeated_failure_count.ts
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
  isError = false;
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
    return { toolCallId: this.id, expanded: this.expanded, outputPad: 1, cwd: "/tmp", isError: this.isError, durationMs: this.result ? 1200 : undefined, lastComponent: last, invalidate: () => this.invalidate() };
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

// Two calls of one command in separate runs of one message; pi runs them in parallel (agent.js:147).
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const clock = (globalThis as any)[Symbol.for("pi-animations.frame-clock")];
const idle = async () => {
  const from = Date.now();
  while (clock.timer !== undefined && Date.now() - from < 3000) await sleep(40);
  console.log(`idle wait ${Date.now() - from} ms, frames ${clock.frames.size}`);
};
const args = { command: "npm test" };
emit("message_start", { message: { role: "assistant", content: [] } });
const content = [
  { type: "toolCall", id: "a", name: "bash", arguments: args },
  { type: "toolCall", id: "w", name: "web_search", arguments: {} },
  { type: "toolCall", id: "b", name: "bash", arguments: args },
];
emit("message_update", { message: { role: "assistant", content } });
emit("message_end", { message: { role: "assistant", content } });
const execs = ["a", "b"].map((id) => new Exec(id, "bash", args));
for (const id of ["a", "w", "b"]) emit("tool_execution_start", { toolCallId: id });
const screen = () => execs.flatMap((e) => e.render(100));
const fail = (e: Exec) => {
  e.result = { content: [{ type: "text", text: "Command exited with code 1" }] };
  e.isError = true;
  // pi passes isError through the context; the model's context says false, so override here.
  e.update(); // pi: updateResult -> updateDisplay runs renderCall and renderResult
  emit("tool_execution_end", { toolCallId: e.id, isError: true });
};
screen();
fail(execs[1]); // b fails first
screen();
await idle();
screen();
fail(execs[0]); // then a
screen();
await idle();
const cached = screen();
for (const e of execs) e.call.invalidate();
const fresh = screen();
// Before the fix, the cached screen lost the "· x2" that a fresh draw shows.
const counted = (lines: string[]) => lines.filter((line) => /npm test.*· x2/.test(line.replace(/\x1b\[[0-9;:]*m/g, ""))).length;
assert.equal(counted(fresh), 1, `a fresh draw folds the two failures into one row with · x2:\n${fresh.join("\n")}`);
assert.deepEqual(cached, fresh, "the cached screen matches a fresh draw");
// Two failed reads count as repeats only when they read the same file.
const reads = [["r1", "one.ts"], ["r2", "two.ts"], ["r3", "two.ts"]].map(([id, path], at) => {
  const calls = [["r1", "one.ts"], ["r2", "two.ts"], ["r3", "two.ts"]].slice(0, at + 1).flatMap(([callId, file]) => [{ type: "text", text: "next" }, { type: "toolCall", id: callId, name: "read", arguments: { path: file } }]);
  emit("message_update", { message: { role: "assistant", content: [...content, ...calls] } });
  const exec = new Exec(id, "read", { path });
  emit("tool_execution_start", { toolCallId: id });
  exec.result = { content: [{ type: "text", text: `ENOENT: no such file, open '${path}'` }] };
  exec.isError = true;
  exec.update();
  emit("tool_execution_end", { toolCallId: id, isError: true });
  return exec.render(100).find((line) => line.includes("read")) ?? "";
});
assert.doesNotMatch(reads[1], /· x2/, `a failed read of another file is no repeat: ${reads[1]}`);
assert.match(reads[2], /two\.ts.*· x2/, `a second failed read of one file is: ${reads[2]}`);
console.log("ok · two failed runs of one command show once, with · x2, cached or fresh; failed reads of two files are no repeat");
process.exit(0);

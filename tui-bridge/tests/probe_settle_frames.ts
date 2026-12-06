// Record a finishing row frame by frame: pi-display's real rows, one call that ends well and one that
// fails, each rendered every 10 ms from 50 ms before its end to 700 ms after, on a fake clock, so two
// runs give the same frames at the same times. Writes one JSON line per frame to `out`.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/probe_settle_frames.ts <out> [width]
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { initTheme } from "@earendil-works/pi-coding-agent";
import extension from "../../pi-display/compact-tool-rows/index.ts";
import { applyRowSettings, rowTheme } from "../../pi-display/compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../pi-display/compact-tool-rows/color-settings-format.ts";
import { loadTui } from "../paint-frame.ts";

const [out, width = "100"] = process.argv.slice(2);
let clock = 1_800_000_000_000;
Date.now = () => clock;
initTheme("nightingale");
const { theme: piTheme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
const theme = rowTheme(piTheme);
const handlers = new Map<string, Function[]>();
const resolvers: Function[] = [];
const pi = {
  on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerMessageRenderer: () => {},
  registerToolRenderer: (fn: Function) => resolvers.push(fn),
};
extension(pi as never);
const ctx = { hasUI: true, ui: { theme: piTheme, onTerminalInput: () => () => {}, setWidget: () => {}, notify: () => {} }, sessionManager: { getBranch: () => [] } };
const emit = (name: string, event: unknown) => handlers.get(name)?.forEach((fn) => fn(event, ctx));
emit("session_start", {});
applyRowSettings({ ...DEFAULT_ROW_SETTINGS, running: "sweep" });
await loadTui();
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

const frames: string[] = [];
let content: unknown[] = [];
for (const [id, command, failed] of [["s0", "npm run build -- --watch=false", false], ["s1", "git push origin feat/a-branch", true]] as const) {
  const args = { command };
  // Each call in a message of its own, so it is its own row and not part of a group.
  emit("message_start", { message: { role: "assistant", content: [] } });
  content = [{ type: "text", text: id }, { type: "toolCall", id, name: "bash", arguments: args }];
  emit("message_update", { message: { role: "assistant", content } });
  const view: { render(width: number): string[]; invalidate(): void } = resolve("bash").renderCall(args, theme, { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} });
  emit("tool_execution_start", { toolCallId: id });
  view.render(Number(width));
  clock += 2_000;
  const end = clock + 50;
  for (let at = clock; at <= end + 700; at += 10) {
    clock = at;
    if (at === end) {
      resolve("bash").renderResult({ content: [{ type: "text", text: failed ? "error: failed to push\nCommand exited with code 1" : "built" }] }, { expanded: false, isPartial: false }, theme, { toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: failed, durationMs: 3_050 });
      emit("tool_execution_end", { toolCallId: id });
    }
    view.invalidate();
    frames.push(JSON.stringify({ id, ms: at - end, lines: view.render(Number(width)) }));
  }
}
writeFileSync(out, `${frames.join("\n")}\n`);
console.log(`${frames.length} frames written to ${out}`);
process.exit(0);

// Does a running row animate? Hosts pi-display's real rows as the fuzz host does, starts one bash
// call, streams an output line every 0.5 s, and renders the row every 40 ms for 4 s, counting how
// many different frames it draws and whether the band (bold) or the breathe shows.
// `invalidate` is the context's: "noop" as the fuzz host passes it, "wired" as pi does (the row
// forgets its cached lines and is drawn again).
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/probe_row_animation.ts noop|wired
import { initTheme } from "@earendil-works/pi-coding-agent";
import { homedir } from "node:os";
import extension from "../../pi-display/compact-tool-rows/index.ts";
import { applyRowSettings, rowTheme } from "../../pi-display/compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../pi-display/compact-tool-rows/color-settings-format.ts";

const mode = process.argv[2] === "wired" ? "wired" : "noop";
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
const resolve = (tool: string) => resolvers.reduceRight((next: Function, r) => () => r(tool, next), () => undefined)();

const args = { command: "for i in $(seq 20); do echo line $i; sleep 0.5; done" };
const call = { type: "toolCall", id: "p0", name: "bash", arguments: args };
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [call] } });
let view: { render(width: number): string[]; invalidate(): void } | undefined;
const context = { toolCallId: "p0", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => (mode === "wired" ? view?.invalidate() : undefined) };
view = resolve("bash").renderCall(args, theme, context);
emit("tool_execution_start", { toolCallId: "p0" });

const output: string[] = [];
const streamer = setInterval(() => {
  output.push(`line ${output.length + 1}`);
  resolve("bash").renderResult({ content: [{ type: "text", text: output.join("\n") }] }, { expanded: false, isPartial: true }, theme, context);
}, 500);
const frames = new Set<string>();
let bold = 0;
let samples = 0;
const sampler = setInterval(() => {
  const line = view!.render(100)[0] ?? "";
  frames.add(line);
  samples++;
  if (line.includes("\x1b[1m")) bold++;
}, 40);
await new Promise((done) => setTimeout(done, 4_000));
clearInterval(streamer);
clearInterval(sampler);
const plain = [...frames].at(-1)?.replace(/\x1b\[[0-9;]*m/g, "") ?? "";
console.log(`${mode}: ${frames.size} different frames in ${samples} renders over 4 s · band (bold) in ${bold} · last: ${plain.trim().slice(0, 70)}`);
process.exit(0);

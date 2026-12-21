// Check: the rows of an opened group of running commands hold no broken style code.
// The sweep colours a running row one character at a time; a row cut with truncateToWidth carries a
// reset before its "…", which the sweep split into a visible "[0m" ("gh p…[0m", 2026-12-05).
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_open_group_codes.ts
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { rgbColor } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings } from "../../compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../compact-tool-rows/color-settings-format.ts";

initTheme("nightingale");
const c = (r: number, g: number, b: number) => rgbColor(r, g, b);
const colors: any = { muted: c(120, 120, 120), dim: c(90, 90, 90), accent: c(0, 200, 255), warning: c(255, 158, 59), error: c(232, 36, 36), success: c(152, 187, 108), border: c(88, 88, 88), borderMuted: c(27, 27, 27), text: c(200, 192, 147), syntaxKeyword: c(165, 132, 192), syntaxString: c(152, 187, 108), syntaxOperator: c(230, 195, 132), toolSuccessBg: c(20, 20, 20), selectedBg: c(20, 20, 20) };
// Every helper adds real style codes, as pi's theme does, so a split code would show.
const theme: any = {
  colors,
  fg: (_t: string, s: string) => `\x1b[38;5;3m${s}\x1b[39m`,
  bg: (_t: string, s: string) => `\x1b[48;5;3m${s}\x1b[49m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[22m`,
  style: (s: string) => `\x1b[38;2;1;2;3m${s}\x1b[39m`,
  getColorMode: () => "truecolor",
};
const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = { on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]), events: { on: () => () => {} }, registerCommand: () => {}, registerTool: () => {}, registerEntryRenderer: () => {}, registerToolRenderer: (f: any) => resolvers.push(f) };
extension(pi);
const ctx: any = { hasUI: true, cwd: "/tmp", ui: { onTerminalInput: () => () => {}, setWidget: () => {}, setTitle: () => {} }, sessionManager: { getBranch: () => [], getSessionName: () => undefined } };
const emit = (n: string, e: any) => handlers.get(n)?.forEach((f) => f(e, ctx));
emit("session_start", {});
applyRowSettings({ ...DEFAULT_ROW_SETTINGS, groupCommands: true, running: "sweep" });
const resolve = (tool: string) => resolvers.reduceRight((next, r) => () => r(tool, next), () => undefined)();

const commands = ["cd /home/dev/projects/storefront-admin-ui && sleep 30 && gh pr checks 412 --watch", "cd /home/dev/projects/storefront-admin-ui && sleep 31 && gh pr view 238 --json state"];
const content = commands.map((command, i) => ({ type: "toolCall", id: `g${i}`, name: "bash", arguments: { command } }));
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content } });
const views = commands.map((command, i) => {
  const view = resolve("bash").renderCall({ command }, theme, { toolCallId: `g${i}`, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} });
  emit("tool_execution_start", { toolCallId: `g${i}` });
  return view;
});
const leader = views[0];
await new Promise((done) => setTimeout(done, 300));
leader.render(100);
assert.deepEqual(leader.handleMouse({ type: "click", button: "left", y: 0, x: 5 }), { handled: true }, "the group opens on a click");

let checked = 0;
let broken = 0;
for (let width = 8; width <= 160; width++) {
  for (const line of leader.render(width) as string[]) {
    checked++;
    const leftover = line.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\]8;;[^\x07]*\x07/g, "");
    if (leftover.includes("\x1b") || leftover.includes("[0m")) {
      broken++;
      if (broken <= 3) console.log(`width ${width}: ${JSON.stringify(leftover)}`);
    }
  }
}
assert.ok(leader.render(100).length >= 3, "the opened group draws a row for each call");
assert.equal(broken, 0, `${broken} of ${checked} lines hold a broken style code`);
console.log(`ok · ${checked} lines of an opened running group at widths 8-160, no broken style code`);
process.exit(0);

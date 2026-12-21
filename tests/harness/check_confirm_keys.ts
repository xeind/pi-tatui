// Check: while pi's confirm prompt is open, y answers Yes and n answers No; at any other time
// the keys pass through untouched, and the approval row names the keys.
// Usage, from this folder: gtimeout 30 node --import ./register.mjs check_confirm_keys.ts
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { rgbColor } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";

initTheme("nightingale");
const theme: any = {
  colors: new Proxy({}, { get: () => rgbColor(128, 128, 128) }),
  fg: (_t: string, s: string) => s,
  bg: (_t: string, s: string) => s,
  bold: (s: string) => s,
  style: (s: string) => s,
  getColorMode: () => "truecolor",
};
const handlers = new Map<string, Function[]>();
const resolvers: any[] = [];
const pi: any = {
  on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (f: any) => resolvers.push(f),
};
extension(pi);
const keyHandlers: ((data: string) => { consume?: boolean; data?: string } | undefined)[] = [];
const ctx: any = {
  hasUI: true,
  cwd: "/tmp",
  ui: { onTerminalInput: (h: any) => (keyHandlers.push(h), () => keyHandlers.splice(keyHandlers.indexOf(h), 1)), setWidget: () => {}, setTitle: () => {} },
  sessionManager: { getBranch: () => [], getSessionName: () => undefined },
};
const emit = (n: string, e: any) => handlers.get(n)?.forEach((f) => f(e, ctx));
emit("session_start", {});
// What the dialog receives for a key: the data after every listener, as pi's TUI applies them.
const press = (data: string) => keyHandlers.reduce((current, h) => h(current)?.data ?? current, data);
const ESC = "\x1b";

assert.equal(press("y"), "y", "y types normally while no prompt is open");
assert.equal(press("n"), "n", "n types normally while no prompt is open");

emit("ui_prompt_start", { kind: "select", title: "Pick one" });
assert.equal(press("y"), "y", "a select prompt keeps its keys");
emit("ui_prompt_end", { kind: "select" });

emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
assert.equal(press("y"), "\n", "y on Yes confirms");
emit("ui_prompt_end", { kind: "confirm" });

emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
assert.equal(press("n"), ESC, "n answers No through the dialog's cancel");
emit("ui_prompt_end", { kind: "confirm" });

emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
assert.equal(press("j"), "j", "j still moves the selection");
assert.equal(press("y"), "k", "y with No selected moves to Yes, it does not confirm No");
assert.equal(press("y"), "\n", "the second y confirms Yes");
emit("ui_prompt_end", { kind: "confirm" });

emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
assert.equal(press("\x1b[121u"), "\n", "y sent with the kitty keyboard protocol confirms");
emit("ui_prompt_end", { kind: "confirm" });
assert.equal(press("y"), "y", "y types normally once the prompt has closed");

// The approval row shows the keys where the timer would be.
const args = { command: "git push origin main" };
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content: [{ type: "toolCall", id: "p", name: "bash", arguments: args }] } });
const resolve = (tool: string) => resolvers.reduceRight((next, r) => () => r(tool, next), () => undefined)();
const view = resolve("bash").renderCall(args, theme, { toolCallId: "p", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} });
emit("tool_execution_start", { toolCallId: "p" });
emit("ui_prompt_start", { kind: "confirm", title: "Allow git push?" });
const row = view.render(80)[0];
assert.match(row, /▲ Approve\? git push origin main +y allow {2}n deny$/, `approval row: ${JSON.stringify(row)}`);
emit("ui_prompt_end", { kind: "confirm" });

console.log("ok · y and n answer a confirm prompt only, y never confirms No, the row names both keys");
process.exit(0);

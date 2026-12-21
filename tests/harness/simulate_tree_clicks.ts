// Drive the real subagent tree against a real finished workflow: render, click, fold.
// Usage: node --import ./register.mjs simulate_tree_clicks.ts <wid>
// The wid names a finished pi-durable-subagents workflow with two delegate calls.
import assert from "node:assert/strict";
import { rgbColor } from "@earendil-works/pi-tui";
import { registerSubagentTree } from "../../compact-tool-rows/subagent-tree.ts";

const wid = process.argv[2];
if (!wid) {
  console.log("skip: no workflow id given");
  process.exit(0);
}
const strip = (s: string) => s.replace(/\x1b\[[0-9;:]*m/g, "");
const theme: any = {
  fg: (_c: string, t: string) => t,
  bg: (c: string, t: string) => `<${c}>${t}`,
  bold: (t: string) => t,
  getColorMode: () => "truecolor",
  style: (t: string) => t,
  colors: { muted: rgbColor(120, 120, 120), dim: rgbColor(90, 90, 90), accent: rgbColor(0, 200, 255), warning: rgbColor(255, 158, 59), error: rgbColor(232, 36, 36), toolErrorBg: rgbColor(67, 36, 43), success: rgbColor(152, 187, 108), border: rgbColor(88, 88, 88), selectedBg: rgbColor(45, 79, 103), syntaxString: rgbColor(152, 187, 108), syntaxKeyword: rgbColor(149, 127, 184), syntaxType: rgbColor(122, 168, 159), syntaxFunction: rgbColor(126, 156, 216), text: rgbColor(200, 192, 147) },
};
const text = (value: string) => ({ render: () => value.split("\n"), invalidate() {} });

const handlers = new Map<string, Function>();
let resolver: any;
const pi: any = {
  on: (name: string, fn: Function) => handlers.set(name, fn),
  events: { on: () => () => {} },
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: any) => (resolver = fn),
};
registerSubagentTree(pi);
const packageRenderers = {
  renderCall: () => text("subagents run 2 in parallel (delegate×2)"),
  renderResult: () => text(`started workflow ${wid}`),
};
const renderers = resolver("subagents", () => packageRenderers);
assert.equal(resolver("bash", () => undefined), undefined, "other tools are left alone");

const args = {
  action: "run",
  tasks: [
    { agent: "delegate", task: "Run `sleep 45; ls` and report the file names." },
    { agent: "delegate", task: "Run `sleep 20; cat missing-file.txt` and report what happened." },
  ],
};
let invalidations = 0;
const context: any = { toolCallId: "t1", expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => invalidations++ };
const view = renderers.renderCall(args, theme, context);
const show = () => view.render(110).map(strip);

console.log(show().join("\n"));
assert.match(show()[0], /^ [⠀-⣿] subagents run/, "before the result: the call line");

renderers.renderResult({ content: [], details: { wid } }, { expanded: false, isPartial: false }, theme, context);
assert.match(show().join("\n"), /started workflow/, "until the status arrives, the package's text");
await new Promise((resolve) => setTimeout(resolve, 1500));
assert.ok(invalidations > 0, "the fetched status asks for a redraw");

let lines = show();
console.log(lines.join("\n"));
assert.match(lines[0], /▾ subagents run 2 in parallel .* 2 done · \d/);
assert.equal(lines.length, 3);
assert.match(lines[1], /├─ ✓    delegate  Run `sleep 45; ls`/);
assert.match(lines[2], /└─ ✓    delegate  Run `sleep 20; cat missing-file.txt`/);

const click = (y: number) => view.handleMouse({ type: "click", button: "left", y, x: 8 });
assert.deepEqual(click(2), { handled: true });
await new Promise((resolve) => setTimeout(resolve, 950));
lines = show();
console.log(lines.join("\n"));
assert.match(lines[3], /╭─ delegate · done · claude-sonnet-5-5/);
assert.match(lines.join("\n"), /│ Task/);
assert.match(lines.join("\n"), /│ Output/);

view.handleMouse({ type: "move", button: "none", y: 1, x: 8 });
assert.match(show()[1], /^<selectedBg>/, "the agent under the pointer is highlighted");
view.handleMouse({ type: "move", button: "none", y: 4, x: 8 });
assert.doesNotMatch(show().join("\n"), /selectedBg/, "the panel is not");

click(1);
lines = show();
assert.equal(lines.filter((l) => l.includes("╭─")).length, 1, "one panel per run");
assert.match(lines[2], /╭─ delegate/, "the panel moved under the first agent");
click(1);
assert.equal(show().length, 3, "clicking the open agent closes its panel");

click(0);
assert.equal(show().length, 1);
assert.match(show()[0], /▸ subagents run/);
click(0);
assert.equal(show().length, 3);

// Other actions keep the package's text and take no clicks.
const statusContext: any = { ...context, toolCallId: "t2" };
const statusView = renderers.renderCall({ action: "status" }, theme, statusContext);
renderers.renderResult({ content: [], details: { workflows: [] } }, { expanded: false, isPartial: false }, theme, statusContext);
assert.match(statusView.render(110).map(strip).join("\n"), /✓ subagents run[\s\S]*started workflow/);
assert.equal(statusView.handleMouse({ type: "click", button: "left", y: 0, x: 3 }), undefined);

handlers.get("session_shutdown")?.();
console.log("ok");

// Check: the one-line compaction message still opens on a click and on ctrl+o (setExpanded), and closes again.
// Pi's own box toggles through a MouseRegion child; rare-states.ts draws the collapsed message as one line
// without that child, so the click has to reach the component another way.
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_compaction_click.ts
import assert from "node:assert/strict";
import { CompactionSummaryMessageComponent, initTheme } from "@earendil-works/pi-coding-agent";
import rareStates from "../../rare-states.ts";

initTheme("nightingale");
const handlers = new Map<string, Function[]>();
const pi: any = { on: (n: string, f: Function) => handlers.set(n, [...(handlers.get(n) ?? []), f]), registerCommand: () => {}, registerEntryRenderer: () => {}, appendEntry: () => {}, events: { on: () => () => {} } };
rareStates(pi);
const { homedir } = await import("node:os");
const { theme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);
const ui: any = { theme, setWidget: () => {} };
handlers.get("session_start")?.forEach((f) => f({}, { hasUI: true, ui, model: undefined }));

const message: any = { role: "compactionSummary", summary: "The summary.", tokensBefore: 48_041, timestamp: Date.now() };
const view: any = new CompactionSummaryMessageComponent(message);
const plain = () => view.render(80).map((line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\]8;;[^\x07]*\x07/g, ""));

assert.equal(plain().length, 1, "collapsed, the message is one line");
assert.match(plain()[0], /✓ compacted from 48k tok/);
view.setExpanded(true);
assert.ok(plain().some((line: string) => line.includes("The summary.")), "ctrl+o (setExpanded) shows the summary");
view.setExpanded(false);
assert.equal(plain().length, 1, "and closes again");

view.render(80);
const handled = view.handleMouse({ type: "click", button: "left", x: 40, y: 0, width: 80 });
assert.deepEqual(handled, { handled: true }, "a click on the line is handled");
assert.ok(plain().some((line: string) => line.includes("The summary.")), "a click on the line opens the summary");
// Open, it is pi's own box again: its label row (under one row of padding) closes it, as before.
assert.equal(view.handleMouse({ type: "click", button: "left", x: 2, y: 1, width: 80 })?.handled, true, "pi's box handles the closing click");
assert.equal(plain().length, 1, "a click on pi's open box closes it");
assert.equal(view.handleMouse({ type: "click", button: "right", x: 2, y: 0, width: 80 }), undefined, "a right click is left alone");
console.log("ok · the compaction line opens and closes by click and by ctrl+o");
handlers.get("session_shutdown")?.forEach((f) => f({}, {}));
process.exit(0);

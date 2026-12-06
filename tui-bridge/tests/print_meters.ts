// Print /tui-meters on a fake clock at 40, 80 and 120 columns, at a streaming second, a second past
// 60% context and an idle second, then check every width from 8 to 160 over a whole 40 s loop.
// Exits 1 if a line is wider than its width, leaves part of a style code, or shows one as text.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/print_meters.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { registerMeters } from "../meters.ts";

const { initTheme, theme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme("nightingale");

const START = 40 * 1_000_000;
let clock = START;
Date.now = () => clock;

let widget: { render(width: number): readonly string[] } | undefined;
const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
registerMeters({ registerCommand: (name: string, spec: never) => commands.set(name, spec), on: () => {} } as never);
const ctx = {
  ui: {
    setWidget: (_key: string, factory: ((tui: unknown, theme: unknown) => typeof widget) | undefined) => {
      widget = factory?.({ requestRender: () => {} }, theme);
    },
    notify: (message: string) => console.log(`notice: ${message}`),
  },
};
await commands.get("tui-meters")?.handler("", ctx);
if (!widget) throw new Error("no widget");

const SGR = /\x1b\[[0-9;:]*m/g;
const plain = (line: string) => line.replace(SGR, "");
let failed = false;
const check = (lines: readonly string[], width: number, label: string) => {
  for (const line of lines) {
    const problem =
      visibleWidth(line) > width ? `${visibleWidth(line)} columns` : plain(line).includes("\x1b") ? "a split style code" : /\[[0-9;]*m/.test(plain(line)) ? "a style code as text" : "";
    if (problem) (failed = true), console.log(`FAIL ${label} width ${width}: ${problem}: ${JSON.stringify(plain(line))}`);
  }
};

for (const [name, second] of [["streaming, 5 s in", 5], ["past 60%, 9 s in", 9], ["idle, 36 s in", 36]] as const) {
  for (const width of [40, 80, 120]) {
    // A change starts its 250 ms transition on the next frame: draw once, then 300 ms later.
    clock = START + second * 1000 + 500;
    widget.render(width);
    clock += 300;
    const lines = widget.render(width);
    check(lines, width, name);
    console.log(`-- ${name}, ${width} columns`);
    for (const line of lines) console.log(`|${plain(line).padEnd(width)}|`);
  }
}

let rendered = 0;
for (let ms = 0; ms < 40_000; ms += 250) {
  clock = START + ms;
  for (let width = 8; width <= 160; width++) {
    check(widget.render(width), width, `${ms} ms`);
    rendered++;
  }
}
console.log(`${rendered} renders, widths 8-160 over one 40 s loop: ${failed ? "FAIL" : "ok"}`);
await commands.get("tui-meters")?.handler("", ctx);
process.exit(failed ? 1 : 0);

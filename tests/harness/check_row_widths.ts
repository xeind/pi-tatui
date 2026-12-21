// Check: every line a row draws fits its width, also where the layout skips truncateToWidth,
// and no style code is broken into visible text (a shimmer or sweep that colours a truncated
// line one character at a time once printed the "[0m" of truncateToWidth's reset).
// Usage, from this folder: gtimeout 60 node --import ./register.mjs check_row_widths.ts
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { rgbColor, visibleWidth } from "@earendil-works/pi-tui";
import extension from "../../compact-tool-rows/index.ts";
import { applyRowSettings } from "../../compact-tool-rows/drawing.ts";
import { DEFAULT_ROW_SETTINGS } from "../../compact-tool-rows/color-settings-format.ts";

initTheme("nightingale");
const c = (r: number, g: number, b: number) => rgbColor(r, g, b);
const colors: any = { muted: c(120, 120, 120), dim: c(90, 90, 90), accent: c(0, 200, 255), warning: c(255, 158, 59), error: c(232, 36, 36), success: c(152, 187, 108), border: c(88, 88, 88), borderMuted: c(27, 27, 27), text: c(200, 192, 147), mdLink: c(124, 208, 191), syntaxKeyword: c(165, 132, 192), toolSuccessBg: c(20, 20, 20), selectedBg: c(20, 20, 20), toolOutput: c(150, 150, 150) };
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
const mode = process.argv[2] ?? "default";
if (mode === "all") applyRowSettings({ groupCommands: true, running: "breathe", output: "both", finish: "full", tail: true, strip: true, tests: "ribbon" } as any);
// The fuzz host's settings: running groups sweep and show their stage marks at the right edge.
if (mode === "sweep") applyRowSettings({ ...DEFAULT_ROW_SETTINGS, groupCommands: true, running: "sweep" });
const resolve = (tool: string) => resolvers.reduceRight((next, r) => () => r(tool, next), () => undefined)();
const cases: [string, any][] = [
  ["bash", { command: "echo 日本語のコマンドです 日本語のコマンドです 日本語のコマンドです" }],
  ["bash", { command: "echo 👩‍👩‍👧‍👦 🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉" }],
  ["bash", { command: "printf 'a\tb\tc\td\te\tf\tg\th\ti\tj'" }],
  ["bash", { command: "npm test -- --watch=false", timeout: 120 }],
  ["bash", { command: "ééé combining marks éééééé" }],
  ["read", { path: "/tmp/日本語/ファイル名がとても長いファイル.ts" }],
  ["edit", { path: "/tmp/🎉/auth.ts" }],
  ["grep", { pattern: "\t日本\t", path: "/tmp" }],
  ["bash", { command: "git push upstream-日本語-remote-with-a-long-name main" }],
  // Six commands with nothing between them: one group row with six stage marks (Bombadil's noRowWraps, 2026-12-05).
  ["bash", { command: "sed -n 150,180p subagent-tree.ts; rg -n 'currentAction|truncateToWidth\\(' subagent-tree.ts" }],
  ["bash", { command: "gtimeout 90 node --import ./register.mjs simulate_tree_sessions.ts 2>&1 | grep -E 'ok'" }],
  ["bash", { command: "ls -la" }],
  ["bash", { command: "node --test pi/packages/pi-tatui/tests/live-format.test.ts", timeout: 60 }],
  ["bash", { command: "git pull --rebase origin main" }],
  ["bash", { command: "ééé combining marks éééééé && sleep 1" }],
];
const grouped = new Set([9, 10, 11, 12, 13]);
const content: any[] = [];
cases.forEach(([name, args], i) => content.push({ type: "toolCall", id: `c${i}`, name, arguments: args }, ...(grouped.has(i) ? [] : [{ type: "text", text: "between" }])));
emit("message_start", { message: { role: "assistant", content: [] } });
emit("message_update", { message: { role: "assistant", content } });
const views: any[] = [];
const contexts: any[] = [];
cases.forEach(([name, args], i) => {
  contexts[i] = { toolCallId: `c${i}`, expanded: false, outputPad: 1, cwd: "/tmp", isError: false, invalidate: () => {} };
  views[i] = resolve(name).renderCall(args, theme, contexts[i]);
  emit("tool_execution_start", { toolCallId: `c${i}` });
});
const outputs = ["日本語の出力行です日本語の出力行です日本語の出力行です", "🎉🎉🎉 done 🎉🎉🎉", "a\tb\tc\td\te\tf", "FAIL src/x.test.ts\n  ✕ adds\nTests: 1 failed, 3 passed", "ok", "x", "", "日本:1:\t日本", "Writing objects: 100%", "150: const a = 1", "ok", "total 8", "ok", "Already up to date.", "ok"];
let bad = 0;
let broken = 0;
// pi-tui measures a tab as 3 cells, but a terminal moves to the next tab stop (up to 8), so a raw tab
// widens the row past its measured width (Bombadil, 2026-12-05: a find row's "278ms" wrapped to "s").
let tabs = 0;
let checked = 0;
// PRINT_WIDTH=40 prints every row at that width, style codes stripped, to read the layout there.
const printWidth = Number(process.env.PRINT_WIDTH ?? 0);
const check = (label: string) => {
  if (printWidth) {
    console.log(`--- ${label} at ${printWidth} columns`);
    views.forEach((v) => v.render(printWidth).forEach((line: string) => console.log(`|${line.replace(/\x1b\[[0-9;:]*m/g, "")}|`)));
  }
  for (let w = 8; w <= 160; w++) {
    views.forEach((v, i) => {
      for (const line of v.render(w)) {
        checked++;
        if (line.includes("\t")) tabs++;
        const leftover = line.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\]8;;[^\x07]*\x07/g, "");
        if (leftover.includes("\x1b")) {
          broken++;
          if (broken <= 4) console.log(`${label} case ${i} width ${w}: broken style code: ${JSON.stringify(leftover)}`);
        }
        const vw = visibleWidth(line);
        if (vw > w) {
          bad++;
          if (bad <= 8) console.log(`${label} case ${i} width ${w}: line is ${vw} columns: ${JSON.stringify(line.replace(/\x1b\[[0-9;:]*m/g, ""))}`);
        }
      }
    });
  }
};
// Partial output while running.
cases.forEach(([name], i) => resolve(name).renderResult({ content: [{ type: "text", text: outputs[i] }] }, { expanded: false, isPartial: true }, theme, { ...contexts[i] }));
await new Promise((d) => setTimeout(d, 2100));
check("running");
cases.forEach(([name], i) => resolve(name).renderResult({ content: [{ type: "text", text: outputs[i] }], details: name === "edit" ? { diff: "+1 a\n-1 b" } : undefined }, { expanded: false, isPartial: false }, theme, { ...contexts[i], isError: i % 2 === 1, durationMs: 12_000 }));
check("landing");
await new Promise((d) => setTimeout(d, 1000));
check("settled");
assert.equal(broken, 0, `${broken} of ${checked} lines hold a broken style code (${mode})`);
assert.equal(tabs, 0, `${tabs} of ${checked} lines hold a raw tab, which a terminal draws wider than it was measured (${mode})`);
assert.equal(bad, 0, `${bad} of ${checked} lines are wider than their width (${mode})`);
console.log(`ok · ${checked} lines at widths 8-160, none wider than its width (${mode})`);
process.exit(0);

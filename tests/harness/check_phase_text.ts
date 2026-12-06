// Check the phase line's text motion (T4 of lab/animation-demos/tui-text-motion-brief.md) and its tools
// wave. A fake pi steps through thinking, writing, tools (a test, a read beside it, a push, a command
// with no wave of its own), waiting with three reasons, back to tools, and a stop, on a fake clock. Each
// style (swap, glyphs, rail) is drawn every 20 ms at widths 8-160 by this phase-line.ts and by the one
// at git HEAD, and checked:
//   - no line wider than its width, no split style code, no style code shown as text;
//   - the same words as HEAD's in every frame, after the mark: the motion only colours;
//   - before tui has loaded, the same bytes as HEAD's outside the tools phase, whose mark is new;
//   - once tui has loaded, a label eases only its changed words and a reason only its changed characters;
//   - in the tools phase, the mark is the newest running tool's row wave, or the thinking strip.
// Usage, from this folder: node --import ./register.mjs check_phase_text.ts [--print]
// --print shows each change at 80 and 40 columns, 20 ms after it, with ^ under the characters still easing.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { visibleWidth } from "@earendil-works/pi-tui";
import { loadTui } from "../../../tui-bridge/paint-frame.ts";
import { THINKING_WAVES, breathingGlyphs } from "../../compact-tool-rows/breathing-waves.ts";
import { toolWave } from "../../compact-tool-rows/phase-format.ts";
import { waveGlyphs } from "../../compact-tool-rows/wave-format.ts";
import * as current from "../../compact-tool-rows/phase-line.ts";

type PhaseLine = typeof current;
type Line = { render(width: number): string[] };

const ROWS = fileURLToPath(new URL("../../compact-tool-rows/", import.meta.url));
const STYLES = ["swap", "glyphs", "rail"] as const;
/** The thinking level the fake pi reports, so the strip a tool without a wave falls back to. */
const MEDIUM_STRIP = THINKING_WAVES[1];
const STEP_MS = 20;
const END_MS = 4_400;
/** [at ms, what happens, the event or activity it sends]. */
const SCRIPT: [number, string, (send: Send) => void][] = [
  [0, "thinking", (s) => s.event("agent_start")],
  [400, "writing", (s) => s.event("message_update", { assistantMessageEvent: { type: "text_delta" } })],
  [900, "tools: npm test", (s) => s.event("tool_execution_start", { toolCallId: "t1", toolName: "bash", args: { command: "npm test" } })],
  [1_000, "tools: read beside it", (s) => s.event("tool_execution_start", { toolCallId: "t2", toolName: "read", args: { path: "a.ts" } })],
  [1_100, "tools: read ends", (s) => s.event("tool_execution_end", { toolCallId: "t2" })],
  [1_200, "tools: git push", (s) => s.event("tool_execution_start", { toolCallId: "t3", toolName: "bash", args: { command: "git push origin main" } })],
  [1_300, "tools: make, no wave", (s) => s.event("tool_execution_start", { toolCallId: "t4", toolName: "bash", args: { command: "make" } })],
  [1_400, "waiting: Run npm test?", (s) => s.event("ui_prompt_start", { title: "Run npm test?" })],
  [2_000, "reason: Run npm build?", (s) => s.event("ui_prompt_start", { title: "Run npm build?" })],
  [2_600, "reason: subagent asked", (s) => s.activity(1)],
  [3_200, "back to tools", (s) => s.activity(0)],
  [3_800, "stopped", (s) => s.event("agent_settled", { aborted: true })],
];
type Send = { event(name: string, data?: unknown): void; activity(asking: number): void };

// pi's theme module, from the release hooks.mjs resolves pi's packages to.
const { initTheme, theme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme("nightingale");
let clock = 1_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");

// Today's phase-line.ts, from git HEAD, with its imports pointed at this working copy.
const scratch = mkdtempSync(join(tmpdir(), "phase-line-head-"));
const headSource = execFileSync("git", ["show", "HEAD:./phase-line.ts"], { cwd: ROWS, encoding: "utf8" });
writeFileSync(join(scratch, "phase-line.ts"), headSource.replace(/from "\.\/([^"]+)"/g, (_m, file) => `from "${pathToFileURL(join(ROWS, file)).href}"`));
const today = (await import(pathToFileURL(join(scratch, "phase-line.ts")).href)) as PhaseLine;
rmSync(scratch, { recursive: true });

/** Start a phase line module on a fake pi; returns its widget and the way to send it events. */
function start(module: PhaseLine, style: (typeof STYLES)[number]): { line: () => Line | undefined; send: Send; stop: () => void } {
  const handlers = new Map<string, ((event: unknown, ctx: unknown) => void)[]>();
  const listeners: ((data: unknown) => void)[] = [];
  let line: Line | undefined;
  const pi = {
    on: (name: string, handler: (event: unknown, ctx: unknown) => void) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events: { on: (_name: string, listener: (data: unknown) => void) => (listeners.push(listener), () => {}) },
    getThinkingLevel: () => MEDIUM_STRIP.name,
  };
  const ctx = {
    hasUI: true,
    ui: {
      theme,
      setWidget: (_key: string, factory: ((tui: unknown, t: unknown) => Line) | undefined) => {
        line = factory?.({ requestRender: () => {} }, theme);
      },
    },
  };
  module.registerPhaseLine(pi as never);
  const send: Send = {
    event: (name, data = {}) => handlers.get(name)?.forEach((handler) => handler(data, ctx)),
    activity: (asking) => listeners.forEach((listener) => listener({ asking })),
  };
  send.event("session_start");
  module.applyPhaseSettings({ style });
  return { line: () => line, send, stop: () => send.event("session_shutdown") };
}

const SGR = /\x1b\[[0-9;:]*m/g;
const plain = (line: string) => line.replace(SGR, "");
/** The words after the mark (a glyph or a strip), with runs of spaces as one. */
const words = (line: string) => plain(line).replace(/^ [^\p{L}\s]+ /u, " ").replace(/ +/g, " ").trimEnd();
/** Each visible character of `line` with the colour codes in force where it is drawn. */
function inked(line: string): { character: string; ink: string }[] {
  const out: { character: string; ink: string }[] = [];
  let ink = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    if (part.startsWith("\x1b[")) ink = part === "\x1b[0m" || part === "\x1b[39m" ? "" : /^\x1b\[(?:38|3\d)[;m]/.test(part) ? part : ink;
    else for (const character of part) out.push({ character, ink });
  }
  return out;
}
/** ^ under each character whose ink differs from the line at rest. */
const easing = (moving: string, rest: string) => {
  const [a, b] = [inked(moving), inked(rest)];
  return a.map(({ character, ink }, i) => (character !== " " && b[i]?.character === character && b[i].ink !== ink ? "^" : " ")).join("").trimEnd();
};

const failures: string[] = [];
let frames = 0;
let lines = 0;
let marksChecked = 0;

/** Draw one style through both modules; `tuiReady` says which comparison applies. */
function run(style: (typeof STYLES)[number], tuiReady: boolean): void {
  const base = clock;
  const mine = start(current, style);
  const head = start(today, style);
  let next = 0;
  for (let ms = 0; ms <= END_MS; ms += STEP_MS) {
    clock = base + ms;
    while (next < SCRIPT.length && SCRIPT[next][0] <= ms) {
      SCRIPT[next][2](mine.send);
      SCRIPT[next][2](head.send);
      next++;
    }
    frames++;
    for (let width = 8; width <= 160; width++) {
      const ours = mine.line()?.render(width) ?? [];
      const theirs = head.line()?.render(width) ?? [];
      lines += ours.length;
      const where = `${style}${tuiReady ? "" : " (no tui)"} ${ms} ms width ${width}`;
      for (const l of ours) {
        if (visibleWidth(l) > width) failures.push(`${where}: ${visibleWidth(l)} columns: ${plain(l)}`);
        if (plain(l).includes("\x1b")) failures.push(`${where}: a split style code`);
        if (/\[[0-9;]*m/.test(plain(l))) failures.push(`${where}: a style code as text`);
      }
      // In the tools phase the mark is wider than HEAD's, so the words are cut sooner: they must start HEAD's full line.
      const tools = (ms >= 900 && ms < 1_400) || (ms >= 3_200 && ms < 3_800);
      if (tools) {
        const shown = plain(ours[0] ?? "").replace(/^ [^\p{L}\s]+ ?/u, " ").replace(/ +/g, " ").replace(/…$/, "").trimEnd();
        const full = words(head.line()?.render(160)[0] ?? "");
        if (!full.startsWith(shown)) failures.push(`${where}: tools words ${JSON.stringify(shown)} do not start HEAD's ${JSON.stringify(full)}`);
      } else if (ours.map(words).join("\n") !== theirs.map(words).join("\n")) failures.push(`${where}: other words than HEAD's: ${ours.map(plain)} / ${theirs.map(plain)}`);
      if (!tuiReady && !tools && ours.join("\n") !== theirs.join("\n")) failures.push(`${where}: other bytes than HEAD's without tui`);
      if (tools && width >= 20) {
        const mark = plain(ours[0] ?? "").split(" ")[1] ?? "";
        const cells = width < 56 ? 8 : 10;
        const want = toolsMark(ms, cells, clock);
        if (want !== undefined) marksChecked++;
        if (want !== undefined && mark !== want) failures.push(`${where}: tools mark ${mark}, want ${want}`);
      }
    }
  }
  mine.stop();
  head.stop();
}

/** The tools mark at `ms` into the script: the newest running tool's row wave, or the medium thinking strip. */
function toolsMark(ms: number, cells: number, now: number): string | undefined {
  const running: string[] = [];
  for (const [at, what] of SCRIPT) {
    if (at > ms) break;
    if (what.startsWith("tools: ") && what !== "tools: read ends") running.push(what);
    if (what === "tools: read ends") running.splice(running.indexOf("tools: read beside it"), 1);
  }
  const newest = running[running.length - 1];
  const glyphs = (wave: ReturnType<typeof toolWave>) => (wave ? waveGlyphs(wave.shape, cells, now, wave.reverse) : breathingGlyphs(MEDIUM_STRIP, now / 1000, cells));
  const calls: Record<string, [string, Record<string, unknown>]> = {
    "tools: npm test": ["bash", { command: "npm test" }],
    "tools: read beside it": ["read", { path: "a.ts" }],
    "tools: git push": ["bash", { command: "git push origin main" }],
    "tools: make, no wave": ["bash", { command: "make" }],
  };
  if (!newest || ms >= 3_200) return undefined;
  return glyphs(toolWave(...calls[newest])).map(({ glyph }) => glyph).join("");
}

/** At `width` columns, 20 ms after each change: the line, and ^ under what still eases. */
function show(style: (typeof STYLES)[number], width = 80): string[] {
  const out: string[] = [];
  const base = clock;
  const mine = start(current, style);
  let next = 0;
  for (const [at, what] of SCRIPT) {
    clock = base + at;
    while (next < SCRIPT.length && SCRIPT[next][0] <= at) SCRIPT[next++][2](mine.send);
    clock = base + at + 20;
    const moving = mine.line()?.render(width)[0] ?? "";
    // At rest: one waiting-mark pulse (1.8 s) later, so only easing differs; no later event is sent yet.
    clock = base + at + 20 + 1_800;
    const rest = mine.line()?.render(width)[0] ?? "";
    out.push(`${String(at).padStart(5)} ms ${what.padEnd(24)}|${plain(moving)}`, `${" ".repeat(33)}|${easing(moving, rest)}`);
  }
  mine.stop();
  return out;
}

for (const style of STYLES) run(style, false);
if (!(await loadTui())) failures.push("tui did not load: run npm install in pi/packages/tui-bridge");
for (const style of STYLES) run(style, true);

// Once tui has loaded: writing -> tools eases both words of "Running tools"; a reason that keeps
// "Run npm " eases only "build?"; and nothing eases after 300 ms.
const swap = show("swap");
const marks = (label: string) => swap[swap.findIndex((l) => l.includes(label)) + 1] ?? "";
const after = (label: string) => swap[swap.findIndex((l) => l.includes(label))] ?? "";
const easedText = (label: string) => [...after(label).slice(after(label).indexOf("|") + 1)].filter((_, i) => marks(label).slice(34)[i] === "^").join("");
if (easedText("tools: npm test") !== "Runningtools") failures.push(`swap: tools eased "${easedText("tools: npm test")}", want "Runningtools"`);
if (easedText("Run npm build?") !== "build?") failures.push(`swap: the reason eased "${easedText("Run npm build?")}", want "build?"`);
if (print) for (const width of [80, 40]) for (const style of STYLES) console.log(`-- ${style}, ${width} columns\n${show(style, width).join("\n")}`);

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${frames} frames, ${lines} lines at widths 8-160 in 3 styles, before and after tui loads; same words as HEAD's, same bytes without tui outside tools; ${marksChecked} tools marks match the running tool's wave`);
process.exit(failures.length ? 1 : 0);

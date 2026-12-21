// Check the colour fades (colour-fade.ts) where the terminal chooses a colour, on a fake clock, with tui
// loaded. Themes:
//   - pi's `system` theme with no reported colours (16 palette colours, faint greys, the terminal's
//     default text), in truecolor and in 256 colours. Its text, dim and thinkingOff colours in
//     theme.colors are guesses: pi writes them as \x1b[39m, faint or not.
//   - nightingale with dim and accent set to palette indices and its other colours RGB, in 256 colours.
// For the editor border (thinking at level off, writing, tools) and for a tool row's mark and timer
// as a 3 s or a 15 s command ends well, fails or is stopped:
//   - where either end of a fade rests in the terminal's default colour, every frame of the fade
//     draws one of the two ends as the theme draws it, never a guessed 24-bit or 256 code. The border
//     word is read from PHASE_SETTLE_MS on, once its letters no longer ease from emphasis.
//   - in 256 colours no frame holds a 38;2 code.
// Usage, from this folder: node --import ./register.mjs check_fade_terminal_colours.ts
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCapabilityOverrides } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { FADE_MS } from "../../compact-tool-rows/colour-fade.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";
import { PHASE_SETTLE_MS, type BorderState, stateToken } from "../../compact-tool-rows/phase-format.ts";
import { applyPhaseSettings, registerPhaseLine } from "../../compact-tool-rows/phase-line.ts";
import rows from "../../compact-tool-rows/index.ts";
import { loadTui } from "../../tui-bridge/paint-frame.ts";
import { PI_THEME } from "./pi-release.mjs";

const { getThemeByName, initTheme, loadThemeFromPath } = await import(PI_THEME);
initTheme("nightingale");
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};
if (!(await loadTui())) failures.push("tui did not load: run npm install");

const systemTheme = (trueColor: boolean): Theme => {
  setCapabilityOverrides({ trueColor });
  return getThemeByName("system");
};
const folder = mkdtempSync(join(tmpdir(), "check-fade-terminal-colours-"));
const palettePath = join(folder, "palette-greys.json");
const nightingale = JSON.parse(readFileSync(new URL("./fixture-agent/themes/nightingale.json", import.meta.url), "utf8"));
writeFileSync(palettePath, JSON.stringify({ ...nightingale, name: "palette-greys", colors: { ...nightingale.colors, dim: 8, accent: 5 } }));
const THEMES: [string, Theme][] = [
  ["system, truecolor", systemTheme(true)],
  ["system, 256 colours", systemTheme(false)],
  ["palette dim and accent, 256 colours", loadThemeFromPath(palettePath, "256color")],
];
rmSync(folder, { recursive: true, force: true });

let clock = 4_000_000;
Date.now = () => clock;
const FRAMES = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(FRAMES, Date.now());
const at = (ms: number) => {
  clock = ms;
  tick();
};

/** The foreground in force at each visible character: `default` for \x1b[39m, a 38 code otherwise, `+faint` when faint. */
function inks(line: string): string[] {
  const out: string[] = [];
  let fg = "default";
  let faint = false;
  for (const [, code, text] of line.matchAll(/\x1b\[([0-9;]*)m|([^\x1b]+)/g)) {
    if (text !== undefined) {
      for (const _ of text) out.push(faint ? `${fg}+faint` : fg);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "38" || p === "48") {
        const size = params[i + 1] === "2" ? 5 : 3;
        if (p === "38") fg = params.slice(i, i + size).join(";");
        i += size - 1;
      } else if (p === "0" || p === "") (fg = "default"), (faint = false);
      else if (p === "39") fg = "default";
      else if (p === "2") faint = true;
      else if (p === "22") faint = false;
    }
  }
  return out;
}
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const terminalChosen = (ink: string) => ink.startsWith("default");

/**
 * The fade of one element, from `start` (as drawn before the change) to `rest` (as drawn at rest),
 * through `frames`. Where the terminal chooses either end, each frame is one of the two.
 */
function checkFade(label: string, start: string, rest: string, frames: { ms: number; ink: string }[]): void {
  if (!terminalChosen(start) && !terminalChosen(rest)) return;
  const wrong = frames.filter(({ ink }) => ink !== start && ink !== rest);
  expect(wrong.length === 0, `${label}: fades ${start} -> ${rest} through ${wrong.map(({ ms, ink }) => `${ink} at ${ms} ms`).slice(0, 3).join(", ")}`);
}
const STEPS = Array.from({ length: FADE_MS / 20 + 3 }, (_, i) => i * 20);

// --- Editor border, through phase-line.ts on a fake pi ---------------------------------------
type Handler = (event: unknown, ctx: unknown) => void;
const handlers = new Map<string, Handler[]>();
let message = "";
const ui = {
  theme: THEMES[0][1],
  setWidget: () => {},
  setWorkingIndicator: () => {},
  setWorkingMessage: (text?: string) => {
    message = text ?? "";
  },
  setTitle: () => {},
};
const LEVEL = "off";
registerPhaseLine({
  on: (name: string, handler: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
  events: { on: () => () => {} },
  getThinkingLevel: () => LEVEL,
} as never);
const send = (name: string, data: object = {}) => handlers.get(name)?.forEach((handler) => handler(data, { hasUI: true, ui, cwd: "/tmp" }));
const STREAM: Record<Exclude<BorderState, "plan">, string> = { thinking: "thinking_delta", writing: "text_delta", tools: "toolcall_delta" };
const LABEL: Record<Exclude<BorderState, "plan">, string> = { thinking: "Thinking", writing: "Writing", tools: "Running tools" };
const stream = (state: Exclude<BorderState, "plan">) => send("message_update", { assistantMessageEvent: { type: STREAM[state] } });
/** The ink of the border word's first letter, and every code in the border. */
const wordInk = (state: Exclude<BorderState, "plan">) => inks(message)[plain(message).indexOf(LABEL[state])] ?? "none";

const BORDER_CHANGES: [Exclude<BorderState, "plan">, Exclude<BorderState, "plan">][] = [
  ["thinking", "writing"],
  ["writing", "thinking"],
  ["writing", "tools"],
  ["tools", "writing"],
  ["tools", "thinking"],
  ["thinking", "tools"],
];
for (const [name, theme] of THEMES) {
  ui.theme = theme;
  send("session_start");
  applyPhaseSettings({ style: "swap" });
  const only256 = theme.getColorMode() === "256color";
  for (const [from, to] of BORDER_CHANGES) {
    const start = (clock += 10_000);
    send("agent_start");
    stream(from);
    at(start + 1_000);
    const before = wordInk(from);
    const restInk = inks(theme.fg(stateToken(to, LEVEL) as ThemeColor, "x"))[0];
    const change = start + 2_000;
    at(change);
    stream(to);
    const frames: { ms: number; ink: string }[] = [];
    const frames256: number[] = [];
    for (const ms of STEPS) {
      at(change + ms);
      if (only256 && message.includes("\x1b[38;2;")) frames256.push(ms);
      if (ms >= PHASE_SETTLE_MS) frames.push({ ms, ink: wordInk(to) });
    }
    expect(frames256.length === 0, `border ${from} -> ${to}, ${name}: a 38;2 code at ${frames256.slice(0, 3).join(", ")} ms`);
    expect(frames.at(-1)?.ink === restInk, `border ${from} -> ${to}, ${name}: the word rests in ${frames.at(-1)?.ink}, want ${restInk}`);
    checkFade(`border ${from} -> ${to}, ${name}`, before, restInk, frames);
    send("agent_settled", { aborted: false });
  }
}
send("session_shutdown");

// --- Tool rows, through the rows extension --------------------------------------------------
type View = { render(width: number): string[] };
type Renderer = { renderCall(args: unknown, theme: unknown, context: unknown): View; renderResult(result: unknown, options: unknown, theme: unknown, context: unknown): View };
const rowHandlers = new Map<string, Handler[]>();
const resolvers: ((tool: string, next: () => unknown) => unknown)[] = [];
rows({
  on: (name: string, fn: Handler) => rowHandlers.set(name, [...(rowHandlers.get(name) ?? []), fn]),
  events: { on: () => () => {} },
  registerCommand: () => {},
  registerTool: () => {},
  registerEntryRenderer: () => {},
  registerToolRenderer: (fn: (tool: string, next: () => unknown) => unknown) => resolvers.push(fn),
} as never);
const rowCtx = { hasUI: true, ui: { onTerminalInput: () => () => {}, setWidget: () => {} }, sessionManager: { getBranch: () => [] } };
const emit = (name: string, event: unknown) => rowHandlers.get(name)?.forEach((fn) => fn(event, rowCtx));
const renderer = resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver("bash", next), () => undefined)() as Renderer;

const ENDS = { done: "✓", failed: "✗", stopped: "■" } as const;
for (const [name, theme] of THEMES) {
  const only256 = theme.getColorMode() === "256color";
  // 3 s: the running timer is dim; 15 s: it has warmed.
  for (const [end, runMs] of (["done", "failed", "stopped"] as const).flatMap((end) => [3_000, 15_000].map((runMs) => [end, runMs] as const))) {
    const id = `${end}-${runMs}-${name.replace(/\W+/g, "-")}`;
    const args = { command: `make check-${id}` };
    const content = [{ type: "toolCall", id, name: "bash", arguments: args }];
    emit("message_start", { message: { role: "user", content: [{ type: "text", text: "again" }] } });
    emit("message_start", { message: { role: "assistant", content: [] } });
    emit("message_update", { message: { role: "assistant", content } });
    emit("message_end", { message: { role: "assistant", content } });
    let result: unknown;
    let view: View | undefined;
    let resultView: View | undefined;
    const context = (last: unknown) => ({
      toolCallId: id,
      expanded: false,
      outputPad: 1,
      cwd: "/tmp",
      isError: end === "failed" && result !== undefined,
      durationMs: result ? runMs : undefined,
      lastComponent: last,
      invalidate: () => update(),
    });
    const update = () => {
      view = renderer.renderCall(args, theme, context(view));
      if (result) resultView = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context(resultView));
    };
    const line = () => [...(view?.render(100) ?? []), ...(resultView?.render(100) ?? [])].find((l) => plain(l).includes(args.command)) ?? "";
    /** The ink of the mark (the glyph before the verb) and of the timer's last digit. */
    const parts = () => {
      const text = [...plain(line())];
      const codes = inks(line());
      const mark = text.findIndex((character) => character.trim() !== "");
      const glyphAt = text.findIndex((character, i) => i > mark && character === " ") - 1;
      return { glyph: codes[glyphAt] ?? "none", timer: codes[text.findLastIndex((character) => /\d/.test(character))] ?? "none" };
    };
    update();
    emit("tool_execution_start", { toolCallId: id, toolName: "bash", args });
    clock += runMs;
    tick();
    const running = parts();
    if (end === "stopped") emit("agent_end", {});
    else {
      result = { content: [{ type: "text", text: "done" }] };
      update();
      emit("tool_execution_end", { toolCallId: id, isError: end === "failed" });
    }
    const endedAt = clock;
    const frames: { ms: number; glyph: string; timer: string }[] = [];
    const frames256: number[] = [];
    for (const ms of [...STEPS, 800]) {
      at(endedAt + ms);
      if (!plain(line()).includes(ENDS[end])) failures.push(`row ${end} ${runMs} ms, ${name}: no ${ENDS[end]} at ${ms} ms: ${plain(line())}`);
      if (only256 && line().includes("\x1b[38;2;")) frames256.push(ms);
      frames.push({ ms, ...parts() });
    }
    expect(frames256.length === 0, `row ${end} ${runMs} ms, ${name}: a 38;2 code at ${frames256.slice(0, 3).join(", ")} ms`);
    // The mark starts as the loader's accent, as the theme writes accent; the timer as it ran.
    const accentInk = inks(theme.fg("accent", "x"))[0];
    const rest = frames.at(-1)!;
    checkFade(`row ${end} ${runMs} ms mark, ${name}`, accentInk, rest.glyph, frames.map(({ ms, glyph }) => ({ ms, ink: glyph })));
    checkFade(`row ${end} ${runMs} ms timer, ${name}`, running.timer, rest.timer, frames.map(({ ms, timer }) => ({ ms, ink: timer })));
  }
}

for (const failure of failures.slice(0, 16)) console.log(`FAIL ${failure}`);
console.log(
  failures.length
    ? `FAIL ${failures.length}`
    : "ok · fades in the system theme (truecolor, 256 colours) and a palette-grey theme: where the terminal chooses an end, every frame is one of the ends; no 38;2 code in 256 colours",
);
process.exit(failures.length ? 1 : 0);

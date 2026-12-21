// Check the colour fades (colour-fade.ts) on a fake clock, in nightingale, truecolor and 256 colours.
//   - Editor border: on thinking -> writing the wave's ramp is thinking's at 0 ms, the two ramps
//     mixed half and half at 200 ms, and writing's own at 400 ms, where the word rests in the
//     theme's codes. In 256 colours every code of the mixed wave is 38;5;n. A second change 200 ms
//     into a fade starts from the colour shown then, not from the first fade's start.
//   - Tool row: as a 15 s command ends, its ✓ or ✗ is the loader's accent at 0 ms, blend()'s half
//     way to success or error at 200 ms (✗ a mixed colour; success is a palette index, so ✓ steps)
//     and at rest at 400 ms; its timer starts in the running timer's colour, is between at 200 ms
//     and at rest by 400 ms.
//   - A command with a timeout (8 s of 10 s) fades its timer from the timeout timer's colour.
//   - Under reduced motion both land at once: the 0 ms frame is the resting one.
//   - A fade adds no frame owner: one (the phase line's) during a border fade, none once the turn
//     and the rows are still.
// Usage, from this folder: node --import ./register.mjs check_colour_fades.ts
import type { Color } from "@earendil-works/pi-tui";
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { THINKING_WAVES } from "../../compact-tool-rows/breathing-waves.ts";
import { blend, rowTheme, runningTimerColor, waveCellsText, waveInks, wavesTheme } from "../../compact-tool-rows/drawing.ts";
import { type BorderState, stateToken, stateWave, stateWaveToken } from "../../compact-tool-rows/phase-format.ts";
import { stateGlyphs } from "../../compact-tool-rows/state-waves.ts";
import { drawFrames, loopMs, setMotion } from "../../compact-tool-rows/frame-clock.ts";
import { applyPhaseSettings, registerPhaseLine } from "../../compact-tool-rows/phase-line.ts";
import rows from "../../compact-tool-rows/index.ts";
import { PI_THEME } from "./pi-release.mjs";

const { initTheme, theme: piTheme, loadThemeFromPath } = await import(PI_THEME);
initTheme("nightingale");
const NIGHTINGALE = new URL("./fixture-agent/themes/nightingale.json", import.meta.url).pathname;
const TRUECOLOR: Theme = loadThemeFromPath(NIGHTINGALE, "truecolor");
const COLOURS_256: Theme = loadThemeFromPath(NIGHTINGALE, "256color");
const LEVEL = THINKING_WAVES[1].name;

let clock = 2_000_000;
Date.now = () => clock;
const FRAMES = (globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames;
const tick = () => drawFrames(FRAMES, Date.now());
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};

// --- Editor border, through phase-line.ts on a fake pi ---------------------------------------
type Handler = (event: unknown, ctx: unknown) => void;
const handlers = new Map<string, Handler[]>();
let message = "";
const ui = {
  theme: TRUECOLOR,
  setWidget: () => {},
  setWorkingIndicator: () => {},
  setWorkingMessage: (text?: string) => {
    message = text ?? "";
  },
  setTitle: () => {},
};
registerPhaseLine({
  on: (name: string, handler: Handler) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
  events: { on: () => () => {} },
  getThinkingLevel: () => LEVEL,
} as never);
const send = (name: string, data: object = {}) => handlers.get(name)?.forEach((handler) => handler(data, { hasUI: true, ui, cwd: "/tmp" }));
const stream = (type: string) => send("message_update", { assistantMessageEvent: { type } });
const STREAM: Record<Exclude<BorderState, "plan">, string> = { thinking: "thinking_delta", writing: "text_delta", tools: "toolcall_delta" };

const mixRamps = (from: Color[], to: Color[], amount: number) => to.map((color, level) => blend(from[level], color, amount));
/** The border wave of `state` now, with each level in `ramp` (default: the state's own). */
function wave(state: BorderState, ramp?: Color[]): string {
  const cells = stateGlyphs(stateWave(state, LEVEL), loopMs(clock) / 1000).map(({ glyph, level }) => ({ glyph, crest: level }));
  return waveCellsText(cells, rowTheme(ui.theme, "phase"), stateWaveToken(state, LEVEL) as ThemeColor, ramp);
}
const rampOf = (state: BorderState) => waveInks(rowTheme(ui.theme, "phase"), stateWaveToken(state, LEVEL) as ThemeColor)!;
/** Move the fake clock to `at` and draw the frame pi would draw. */
const at = (ms: number) => {
  clock = ms;
  tick();
};
const plainWave = (text: string) => text.split(" ")[0];

function borderRun(theme: Theme, label: string): void {
  ui.theme = theme;
  send("session_start");
  applyPhaseSettings({ style: "swap" });
  const start = (clock += 10_000);
  send("agent_start");
  at(start + 1_000);
  const [thinking, writing, tools] = [rampOf("thinking"), rampOf("writing"), rampOf("tools")];
  expect(!!thinking && !!writing && !!tools, `${label}: a border state has no ramp`);
  // thinking -> writing
  const change = start + 1_000;
  stream(STREAM.writing);
  at(change);
  expect(message.startsWith(`${wave("writing", thinking)} `), `${label}: at 0 ms the wave is not in thinking's ramp`);
  at(change + 200);
  const mid = mixRamps(thinking, writing, 0.5);
  expect(message.startsWith(`${wave("writing", mid)} `), `${label}: at 200 ms the wave is not half way from thinking's ramp to writing's`);
  if (theme === COLOURS_256) {
    const codes = plainWave(message).match(/\x1b\[38;[^m]*m/g) ?? [];
    expect(codes.length > 0 && codes.every((code) => code.startsWith("\x1b[38;5;")), `${label}: the mixed wave has codes other than 38;5;n: ${codes.join(" ")}`);
  }
  expect(FRAMES.size === 1, `${label}: ${FRAMES.size} frame owners during a fade, want 1 (the phase line)`);
  at(change + 400);
  expect(message.startsWith(`${wave("writing")} `), `${label}: at 400 ms the wave is not in writing's own ramp`);
  expect(message.includes(theme.fg(stateToken("writing", LEVEL) as ThemeColor, "Writing")), `${label}: at 400 ms the word is not at rest`);
  // writing -> tools, then thinking 200 ms in: the second fade starts from the colour shown.
  const first = change + 1_000;
  at(first);
  stream(STREAM.tools);
  at(first + 200);
  const shown = mixRamps(writing, tools, 0.5);
  stream(STREAM.thinking);
  at(first + 200);
  expect(message.startsWith(`${wave("thinking", shown)} `), `${label}: a second change does not start from the colour shown`);
  expect(!message.startsWith(`${wave("thinking", writing)} `), `${label}: a second change starts from the first fade's start`);
  at(first + 400);
  expect(message.startsWith(`${wave("thinking", mixRamps(shown, thinking, 0.5))} `), `${label}: 200 ms into the second fade the wave is not half way`);
  at(first + 600);
  expect(message.startsWith(`${wave("thinking")} `), `${label}: the second fade does not end in thinking's ramp`);
  send("agent_settled", { aborted: false });
  at(first + 700);
  expect(FRAMES.size === 0, `${label}: ${FRAMES.size} frame owners once the turn ended`);
}

borderRun(TRUECOLOR, "border, truecolor");
borderRun(COLOURS_256, "border, 256 colours");
setMotion("reduced");
{
  ui.theme = TRUECOLOR;
  send("session_start");
  const start = (clock += 10_000);
  send("agent_start");
  at(start + 1_000);
  stream(STREAM.writing);
  at(start + 1_000);
  expect(message.startsWith(`${wave("writing")} `), "border, reduced: the colour does not land at once");
  send("agent_settled", { aborted: false });
}
setMotion("full");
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
const theme: Theme = piTheme;

/** The foreground code in force at each visible character. */
function charCodes(line: string): string[] {
  const codes: string[] = [];
  let fg = "";
  for (const [, code, text] of line.matchAll(/\x1b\[([0-9;]*)m|([^\x1b]+)/g)) {
    if (text !== undefined) {
      for (const _ of text) codes.push(fg);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const size = params[i + 1] === "2" ? 5 : 3;
      if (params[i] === "38") (fg = params.slice(i, i + size).join(";")), (i += size - 1);
      else if (params[i] === "48") i += size - 1;
      else if (params[i] === "39" || params[i] === "0" || params[i] === "") fg = "";
    }
  }
  return codes;
}
const codeOf = (color: Color) => charCodes(theme.style("x", { fg: color }))[0];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");

/**
 * Run a command for `runMs` to its end, well or failed, with a timeout in seconds or none; returns its
 * row's mark and timer codes at each `after` ms, and at -1 the timer's code just before the end.
 */
function rowRun(id: string, isError = false, timeout?: number, runMs = 15_000): Record<number, { glyph: string; timer: string }> {
  const args = { command: `make check-${id}`, ...(timeout === undefined ? {} : { timeout }) };
  const content = [{ type: "toolCall", id, name: "bash", arguments: args }];
  // A user message between runs, so each command has its own row and is not grouped with the last.
  emit("message_start", { message: { role: "user", content: [{ type: "text", text: "again" }] } });
  emit("message_start", { message: { role: "assistant", content: [] } });
  emit("message_update", { message: { role: "assistant", content } });
  emit("message_end", { message: { role: "assistant", content } });
  let result: unknown;
  let view: View | undefined;
  let resultView: View | undefined;
  const context = (last: unknown) => ({ toolCallId: id, expanded: false, outputPad: 1, cwd: "/tmp", isError: isError && result !== undefined, durationMs: result ? runMs : undefined, lastComponent: last, invalidate: () => update() });
  const update = () => {
    view = renderer.renderCall(args, theme, context(view));
    if (result) resultView = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context(resultView));
  };
  update();
  emit("tool_execution_start", { toolCallId: id, toolName: "bash", args });
  clock += runMs;
  tick();
  const out: Record<number, { glyph: string; timer: string }> = {};
  let endedAt = clock;
  for (const after of [-1, 0, 200, 400, 800]) {
    if (after === 0) {
      result = { content: [{ type: "text", text: "done" }] };
      update();
      emit("tool_execution_end", { toolCallId: id, isError });
      endedAt = clock;
    }
    if (after >= 0) clock = endedAt + after;
    tick();
    const line = [...(view?.render(100) ?? []), ...(resultView?.render(100) ?? [])].find((l) => plain(l).includes(args.command)) ?? "";
    if (!line) failures.push(`row ${id}: no row shows ${args.command} at ${after} ms`);
    const text = [...plain(line)];
    const codes = charCodes(line);
    const timerAt = text.findLastIndex((character) => /\d/.test(character));
    out[after] = { glyph: codes[text.indexOf(isError ? "✗" : "✓")] ?? "none", timer: codes[timerAt] ?? "none" };
  }
  return out;
}

// nightingale writes success as palette index 2, which is never mixed: ✓ steps at half way. Its
// error is RGB, so ✗ passes through a mixed colour.
for (const [label, failed] of [
  ["✓", false],
  ["✗", true],
] as const) {
  const token = failed ? "error" : "success";
  const seen = rowRun(`fade-${token}`, failed);
  const from = wavesTheme(theme).colors.accent;
  const to = theme.colors[token];
  if (failed) expect(seen[200].glyph !== codeOf(from) && seen[200].glyph !== codeOf(to), `row ${label}: at 200 ms ✗ is not a mixed colour`);
  expect(seen[0].glyph === codeOf(from), `row ${label}: at 0 ms ✓ is ${seen[0].glyph}, want the loader's ${codeOf(from)}`);
  expect(seen[200].glyph === codeOf(blend(from, to, 0.5)), `row ${label}: at 200 ms ✓ is ${seen[200].glyph}, want ${codeOf(blend(from, to, 0.5))}`);
  const rest = charCodes(theme.fg(token, "x"))[0];
  expect(seen[400].glyph === rest && seen[800].glyph === rest, `row ${label}: at 400 ms ✓ is ${seen[400].glyph}, want success ${rest}`);
  const timerFrom = codeOf(runningTimerColor(15_000, theme));
  expect(seen[0].timer === timerFrom, `row ${label}: at 0 ms the timer is ${seen[0].timer}, want the running timer's ${timerFrom}`);
  expect(seen[200].timer !== timerFrom && seen[200].timer !== seen[800].timer, `row ${label}: at 200 ms the timer is not between (${seen[200].timer})`);
  expect(seen[400].timer === seen[800].timer, `row ${label}: at 400 ms the timer is ${seen[400].timer}, not at rest ${seen[800].timer}`);
  expect(FRAMES.size === 0, `row ${label}: ${FRAMES.size} frame owners once the row is still`);
}
// A command with a timeout runs with the timeout's timer, warmed by the share used: 8 s of 10 s.
{
  const seen = rowRun("fade-timeout", false, 10, 8_000);
  expect(seen[-1].timer !== seen[800].timer, `row with a timeout: its running timer is already in its resting colour ${seen[800].timer}`);
  expect(seen[0].timer === seen[-1].timer, `row with a timeout: at 0 ms the timer is ${seen[0].timer}, want the timeout timer's ${seen[-1].timer}`);
  expect(seen[400].timer === seen[800].timer, `row with a timeout: at 400 ms the timer is ${seen[400].timer}, not at rest ${seen[800].timer}`);
}
setMotion("reduced");
{
  const seen = rowRun("reduced");
  expect(seen[0].glyph === seen[800].glyph && seen[0].timer === seen[800].timer, "row, reduced: the 0 ms frame is not the resting one");
}
setMotion("full");

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
const count = failures.length;
console.log(
  count
    ? `FAIL ${count}`
    : "ok · border wave at 0/200/400 ms is start/half/end in truecolor and 256 colours, a second change starts from the colour shown, rows fade ✓/✗ and timer over 400 ms, a timeout timer from its own colour, reduced lands at once, no frame owner left",
);
process.exit(count ? 1 : 0);

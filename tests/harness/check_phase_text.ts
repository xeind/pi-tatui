// Check the phase line and the working status it puts on pi's editor border (T4, T4b and T4c of
// lab/animation-demos). A fake pi steps through thinking, writing, tools (a test, a read beside it, a
// push, a make: every one draws the comet), waiting with three reasons, back to tools, a plan step and
// back, and a stop, on a fake clock. The line is drawn every 20 ms at widths 8-160 and checked:
//   - thinking, writing, tools and a plan step draw no row; pi's spinner is hidden and the working
//     message is the state's 6-cell wave, its word and the timer, the wave as stateWave() draws it,
//     in the state's colours once FADE_MS has passed since the colour changed;
//   - while waiting the working message is empty, and after the turn pi's spinner and message are back;
//   - waiting and stopped keep their row: no line wider than its width, no split style code, no style
//     code shown as text, and the same words as the phase-line.ts at git HEAD after the mark. Stopped
//     draws the same bytes as HEAD's before tui loads; waiting's mark is the 6-cell ekg;
//   - once tui has loaded, a word on the border eases only its changed words and a reason only its
//     changed characters;
//   - with the "off" style the border keeps pi's spinner, and a plan step still reaches pi's message.
// A prompt's title draws without its control codes, and the row stays while a prompt or a subagent's question is open.
// Usage, from this folder: node --import ./register.mjs check_phase_text.ts [--print]
// --print shows each change, 20 ms after it: the border's working status, or the row at 80 and 40
// columns, with ^ under the characters still easing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { visibleWidth } from "@earendil-works/pi-tui";
import { loadTui } from "../../tui-bridge/paint-frame.ts";
import { THINKING_WAVES } from "../../compact-tool-rows/breathing-waves.ts";
import { type BorderState, stateToken, stateWave, stateWaveToken } from "../../compact-tool-rows/phase-format.ts";
import { EKG, stateGlyphs } from "../../compact-tool-rows/state-waves.ts";
import { rowTheme, waveCellsText } from "../../compact-tool-rows/drawing.ts";
import { FADE_MS } from "../../compact-tool-rows/colour-fade.ts";
import * as current from "../../compact-tool-rows/phase-line.ts";
import { drawFrames } from "../../compact-tool-rows/frame-clock.ts";
import { PI_THEME } from "./pi-release.mjs";

/** One tick of the shared frame clock, at the fake time: the frames pi would draw now. */
const tick = () => drawFrames((globalThis as Record<symbol, { frames: Map<object, (now: number) => boolean> }>)[Symbol.for("pi-animations.frame-clock")].frames, Date.now());

type PhaseLine = typeof current;
type Line = { render(width: number): string[] };
type Style = "swap" | "off";

const ROWS = fileURLToPath(new URL("../../compact-tool-rows/", import.meta.url));
/** The thinking level the fake pi reports. */
const LEVEL = THINKING_WAVES[1].name;
const PLAN_STEP = "Fix the flaky retry test 2/4";
const STEP_MS = 20;
const END_MS = 4_400;
type Send = { event(name: string, data?: unknown): void; activity(asking: number): void; plan(text: string | undefined): void };
/** [at ms, what happens, the event it sends]. */
const SCRIPT: [number, string, (send: Send) => void][] = [
  [0, "thinking", (s) => s.event("agent_start")],
  [400, "writing", (s) => s.event("message_update", { assistantMessageEvent: { type: "text_delta" } })],
  [900, "tools: npm test", (s) => s.event("tool_execution_start", { toolCallId: "t1", toolName: "bash", args: { command: "npm test" } })],
  [1_000, "tools: read beside it", (s) => s.event("tool_execution_start", { toolCallId: "t2", toolName: "read", args: { path: "a.ts" } })],
  [1_100, "tools: read ends", (s) => s.event("tool_execution_end", { toolCallId: "t2" })],
  [1_200, "tools: git push", (s) => s.event("tool_execution_start", { toolCallId: "t3", toolName: "bash", args: { command: "git push origin main" } })],
  [1_300, "tools: make", (s) => s.event("tool_execution_start", { toolCallId: "t4", toolName: "bash", args: { command: "make" } })],
  [1_400, "waiting: Run npm test?", (s) => s.event("ui_prompt_start", { title: "Run npm test?" })],
  [2_000, "reason: Run npm build?", (s) => s.event("ui_prompt_start", { title: "Run npm build?" })],
  [2_600, "reason: subagent asked", (s) => s.activity(1)],
  [2_900, "the prompt is answered", (s) => s.event("ui_prompt_end")],
  [3_200, "back to tools", (s) => s.activity(0)],
  [3_400, "plan step", (s) => s.plan(PLAN_STEP)],
  [3_600, "plan step ends", (s) => s.plan(undefined)],
  [3_800, "stopped", (s) => s.event("agent_settled", { aborted: true })],
];
/** What the script shows at `ms`: a border state with its word, or a row. */
function expected(ms: number): { state: BorderState; word: string } | "waiting" | "stopped" {
  if (ms >= 3_800) return "stopped";
  if (ms >= 1_400 && ms < 3_200) return "waiting";
  if (ms < 400) return { state: "thinking", word: "Thinking" };
  if (ms < 900) return { state: "writing", word: "Writing" };
  if (ms >= 3_400 && ms < 3_600) return { state: "plan", word: PLAN_STEP };
  return { state: "tools", word: "Running tools" };
}

// pi's theme module, from the release hooks.mjs resolves pi's packages to.
const { initTheme, theme } = await import(
  PI_THEME
);
initTheme("nightingale");
let clock = 1_000_000;
Date.now = () => clock;
const print = process.argv.includes("--print");

// Today's phase-line.ts, from git HEAD, with its other imports pointed at this working copy.
// Its pure partner phase-format.ts and the drawing.ts it draws with come from HEAD too, so a
// change to what drawing.ts exports cannot break HEAD's copy.
/** Whether `dir` sits in a git checkout. A packed or copied tree has no HEAD to compare with. */
function inCheckout(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}
const checkout = inCheckout(ROWS);
const HEAD_FILES = ["phase-line.ts", "phase-format.ts", "drawing.ts"];
/** The file's path at HEAD: here, or the one compact-tool-rows/<name> HEAD has while a move of the package is not yet committed. */
function headPath(name: string): string {
  const here = execFileSync("git", ["ls-tree", "--name-only", "HEAD", `./${name}`], { cwd: ROWS, encoding: "utf8" }).trim();
  if (here !== "") return `HEAD:./${name}`;
  const moved = execFileSync("git", ["ls-tree", "-r", "--name-only", "--full-tree", "HEAD"], { cwd: ROWS, encoding: "utf8" })
    .split("\n")
    .filter((path) => path.endsWith(`/compact-tool-rows/${name}`));
  if (moved.length !== 1) throw new Error(`${name}: not at HEAD here, and ${moved.length} compact-tool-rows copies at HEAD`);
  return `HEAD:${moved[0]}`;
}
async function loadHead(): Promise<PhaseLine> {
  const scratch = mkdtempSync(join(tmpdir(), "phase-line-head-"));
  for (const name of HEAD_FILES) {
    const source = execFileSync("git", ["show", headPath(name)], { cwd: ROWS, encoding: "utf8" });
    writeFileSync(
      join(scratch, name),
      source.replace(/from "(\.\.?\/[^"]+)"/g, (whole, spec: string) =>
        spec.startsWith("./") && HEAD_FILES.includes(spec.slice(2)) ? whole : `from "${pathToFileURL(join(ROWS, spec)).href}"`,
      ),
    );
  }
  const module = (await import(pathToFileURL(join(scratch, "phase-line.ts")).href)) as PhaseLine;
  rmSync(scratch, { recursive: true });
  return module;
}
// Outside a checkout every other assertion still runs; only the comparison with HEAD is skipped.
const today = checkout ? await loadHead() : undefined;

/** pi's working status as the fake ui last set it: hidden spinner or not, and the message. */
type Working = { hidden: boolean; message: string | undefined; calls: number };

/** Start a phase line module on a fake pi; returns its row, its working status and the way to send it events. */
function start(module: PhaseLine, style: Style): { line: () => Line | undefined; working: Working; send: Send; stop: () => void } {
  const handlers = new Map<string, ((event: unknown, ctx: unknown) => void)[]>();
  const listeners: ((data: unknown) => void)[] = [];
  let line: Line | undefined;
  const working: Working = { hidden: false, message: undefined, calls: 0 };
  const pi = {
    on: (name: string, handler: (event: unknown, ctx: unknown) => void) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events: { on: (_name: string, listener: (data: unknown) => void) => (listeners.push(listener), () => {}) },
    getThinkingLevel: () => LEVEL,
  };
  const ctx = {
    hasUI: true,
    ui: {
      theme,
      setWidget: (_key: string, factory: ((tui: unknown, t: unknown) => Line) | undefined) => {
        line = factory?.({ requestRender: () => {} }, theme);
      },
      setWorkingIndicator: (options?: { frames?: string[] }) => {
        working.hidden = options?.frames?.length === 0;
        working.calls++;
      },
      setWorkingMessage: (message?: string) => {
        working.message = message;
        working.calls++;
      },
    },
  };
  module.registerPhaseLine(pi as never);
  const send: Send = {
    event: (name, data = {}) => handlers.get(name)?.forEach((handler) => handler(data, ctx)),
    activity: (asking) => listeners.forEach((listener) => listener({ asking })),
    plan: (text) => ("setPlanStepText" in module ? module.setPlanStepText(text) : undefined),
  };
  send.event("session_start");
  module.applyPhaseSettings({ style });
  return { line: () => line, working, send, stop: () => send.event("session_shutdown") };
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
const codesProblem = (line: string) => (plain(line).includes("\x1b") ? "a split style code" : /\[[0-9;]*m/.test(plain(line)) ? "a style code as text" : "");

const failures: string[] = [];
let frames = 0;
let lines = 0;
let borders = 0;

/** Draw one style through both modules; `tuiReady` says which comparison applies. */
function run(style: Style, tuiReady: boolean): void {
  const base = clock;
  const mine = start(current, style);
  const head = today && start(today, style);
  let next = 0;
  for (let ms = 0; ms <= END_MS; ms += STEP_MS) {
    clock = base + ms;
    while (next < SCRIPT.length && SCRIPT[next][0] <= ms) {
      SCRIPT[next][2](mine.send);
      if (head) SCRIPT[next][2](head.send);
      next++;
    }
    frames++;
    const want = expected(ms);
    const where = `${style}${tuiReady ? "" : " (no tui)"} ${ms} ms`;
    // The phase line's frame tick puts the working status on pi's border; render() is a row redraw.
    tick();
    const message = mine.working.message ?? "";
    if (typeof want === "object") {
      if (mine.line()?.render(80).length) failures.push(`${where}: a row while ${want.state}`);
      if (!mine.working.hidden) failures.push(`${where}: pi's spinner shows while ${want.state}`);
      const glyphs = stateGlyphs(stateWave(want.state, LEVEL), clock / 1000).map(({ glyph }) => glyph).join("");
      const [wave = "", ...rest] = plain(message).split(" ");
      if (wave !== glyphs) failures.push(`${where}: border wave ${wave}, want ${glyphs}`);
      if (!rest.join(" ").startsWith(want.word)) failures.push(`${where}: border word ${JSON.stringify(rest.join(" "))}, want ${want.word}`);
      if (codesProblem(message)) failures.push(`${where}: ${codesProblem(message)} on the border`);
      // Once its colour has faded in (check_colour_fades.ts checks the fade), the wave is the state
      // colour's ramp, cell by cell (check_wave_colours.ts checks the ramp itself).
      const wordChanged = Math.max(...[0, 400, 900, 3_400, 3_600].filter((at) => at <= ms));
      const faded = wordChanged === 0 || ms - wordChanged >= FADE_MS;
      const waveToken = stateWaveToken(want.state, LEVEL) as Parameters<typeof waveCellsText>[2];
      const cells = stateGlyphs(stateWave(want.state, LEVEL), clock / 1000).map(({ glyph, level }) => ({ glyph, crest: level }));
      if (faded && !message.startsWith(waveCellsText(cells, rowTheme(theme), waveToken))) failures.push(`${where}: the border wave is not in the ${waveToken} ramp`);
      // At rest the word has the theme's own codes for its token (text is the terminal's default colour).
      const token = stateToken(want.state, LEVEL) as Parameters<typeof theme.fg>[0];
      if (faded && ms - wordChanged >= 240 && !message.includes(theme.fg(token, want.word))) failures.push(`${where}: the resting word is not in the theme's ${stateToken(want.state, LEVEL)} codes`);
      borders++;
    } else if (want === "waiting" && (mine.working.message !== "" || !mine.working.hidden)) {
      failures.push(`${where}: the border shows ${JSON.stringify(plain(message))} while waiting`);
    } else if (want === "stopped" && (mine.working.hidden || mine.working.message !== undefined)) {
      failures.push(`${where}: pi's spinner and message are not back after the turn`);
    }
    if (typeof want === "object") continue;
    for (let width = 8; width <= 160; width++) {
      const ours = mine.line()?.render(width) ?? [];
      const theirs = head?.line()?.render(width) ?? [];
      lines += ours.length;
      for (const l of ours) {
        if (visibleWidth(l) > width) failures.push(`${where} width ${width}: ${visibleWidth(l)} columns: ${plain(l)}`);
        if (codesProblem(l)) failures.push(`${where} width ${width}: ${codesProblem(l)}`);
      }
      if (want === "waiting") {
        // The ekg is 6 cells where HEAD drew one ▲, so the words are cut sooner: they must start HEAD's full line.
        const shown = plain(ours[0] ?? "").replace(/^ [^\p{L}\s]+ ?/u, " ").replace(/ +/g, " ").replace(/…$/, "").trimEnd();
        if (head && !words(head.line()?.render(160)[0] ?? "").startsWith(shown)) failures.push(`${where} width ${width}: waiting words ${JSON.stringify(shown)}`);
        const mark = plain(ours[0] ?? "").split(" ")[1] ?? "";
        const ekg = stateGlyphs(EKG, clock / 1000).map(({ glyph }) => glyph).join("");
        if (width >= 24 && mark !== ekg) failures.push(`${where} width ${width}: waiting mark ${mark}, want ${ekg}`);
      } else if (head) {
        if (ours.map(words).join("\n") !== theirs.map(words).join("\n")) failures.push(`${where} width ${width}: other words than HEAD's`);
        if (!tuiReady && ours.join("\n") !== theirs.join("\n")) failures.push(`${where} width ${width}: other bytes than HEAD's without tui`);
      }
    }
  }
  mine.stop();
  head?.stop();
}

/** With the "off" style: pi keeps its spinner, and a plan step reaches its message as plain text. */
function runOff(): void {
  const mine = start(current, "off");
  mine.send.event("agent_start");
  mine.send.event("message_update", { assistantMessageEvent: { type: "text_delta" } });
  if (mine.working.hidden || mine.working.message !== undefined) failures.push("off: the border status changed");
  mine.send.plan(PLAN_STEP);
  if (mine.working.message !== PLAN_STEP || mine.working.hidden) failures.push(`off: the plan step reached pi as ${JSON.stringify(mine.working.message)}`);
  mine.send.plan(undefined);
  if (mine.working.message !== undefined) failures.push("off: pi's message is not back after the plan step");
  mine.stop();
}

/** A prompt's title draws as clean text on one row: no control code, line break or tab of its own. */
function runTitle(): void {
  const mine = start(current, "swap");
  mine.send.event("ui_prompt_start", { kind: "confirm", title: "Run\x1b]52;c;QQ==\x07\r\n\tnpm\x1b[2J test?" });
  clock += 2_000;
  const row = plain(mine.line()?.render(80)[0] ?? "");
  if (!row.includes("Run npm test?") || /[\x00-\x1f\x7f-\x9f]/.test(row)) failures.push(`a title with control codes drew ${JSON.stringify(row)}`);
  mine.stop();
}

/** A prompt and a subagent's question can be open together: the row stays, with the reason still open, until neither is. */
function runTwoReasons(): void {
  const mine = start(current, "swap");
  const shows = (what: string, reason: string | undefined) => {
    clock += 2_000;
    const row = plain(mine.line()?.render(80)[0] ?? "");
    if (reason === undefined ? row !== "" : !row.endsWith(`Waiting for you · ${reason}`)) failures.push(`${what}: the row reads ${JSON.stringify(row)}, want ${JSON.stringify(reason ?? "")}`);
  };
  const question = "subagent asked a question";
  mine.send.event("agent_start");
  mine.send.event("tool_execution_start", { toolCallId: "t1", toolName: "bash", args: { command: "make" } });
  mine.send.event("ui_prompt_start", { kind: "confirm", title: "Allow rm?" });
  mine.send.activity(1);
  mine.send.activity(0);
  shows("the subagent's question is answered while the prompt is open", "Allow rm?");
  mine.send.activity(1);
  mine.send.event("ui_prompt_end", { kind: "confirm" });
  shows("the prompt is answered while a subagent asks", question);
  mine.send.event("session_tree");
  shows("/tree while a subagent asks", question);
  mine.send.activity(0);
  shows("neither is open", undefined);
  mine.stop();
}

/** 20 ms after each change: the border's working status, or the row at `width`, and ^ under what still eases. */
function show(style: Style, width = 80): string[] {
  const out: string[] = [];
  const base = clock;
  const mine = start(current, style);
  let next = 0;
  const text = (at: number) => {
    tick();
    return typeof expected(at) === "object" ? `─ ${mine.working.message ?? ""} ─` : (mine.line()?.render(width)[0] ?? "");
  };
  for (const [at, what] of SCRIPT) {
    clock = base + at;
    while (next < SCRIPT.length && SCRIPT[next][0] <= at) SCRIPT[next++][2](mine.send);
    clock = base + at + 20;
    const moving = text(at);
    // At rest: one waiting-mark sweep (1.8 s) later, so only easing differs; no later event is sent yet.
    clock = base + at + 20 + 1_800;
    const rest = text(at);
    out.push(`${String(at).padStart(5)} ms ${what.padEnd(24)}|${plain(moving)}`, `${" ".repeat(33)}|${easing(moving, rest)}`);
  }
  mine.stop();
  return out;
}

run("swap", false);
if (!(await loadTui())) failures.push("tui did not load: run npm install");
run("swap", true);
runOff();
runTitle();
runTwoReasons();

// Once tui has loaded: writing -> tools eases both words of "Running tools" on the border; a reason
// that keeps "Run npm " eases only "build?".
const swap = show("swap");
const marks = (label: string) => swap[swap.findIndex((l) => l.includes(label)) + 1] ?? "";
const after = (label: string) => swap[swap.findIndex((l) => l.includes(label))] ?? "";
const easedText = (label: string) => [...after(label).slice(after(label).indexOf("|") + 1)].filter((_, i) => marks(label).slice(34)[i] === "^").join("");
// The wave's braille cells fade to the new state's ramp as well (check_colour_fades.ts); only the word is compared here.
const easedWord = easedText("tools: npm test").replace(/[⠀-⣿]/g, "");
if (easedWord !== "Runningtools") failures.push(`swap: tools eased "${easedWord}", want "Runningtools"`);
if (easedText("Run npm build?") !== "build?") failures.push(`swap: the reason eased "${easedText("Run npm build?")}", want "build?"`);
if (print) for (const width of [80, 40]) console.log(`-- swap, rows at ${width} columns\n${show("swap", width).join("\n")}`);

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(
  `${failures.length ? `FAIL ${failures.length}` : "ok"} · ${frames} frames, before and after tui loads: ${borders} border statuses with the state's wave and word, ${lines} row lines at widths 8-160 ${checkout ? "with HEAD's words" : "(no git checkout: the HEAD comparison was skipped)"}; the off style leaves pi's spinner`,
);
process.exit(failures.length ? 1 : 0);

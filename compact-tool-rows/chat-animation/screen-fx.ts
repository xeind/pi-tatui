// Full-screen confetti: /confetti over the whole visible screen, with the chat, the tool rows and the
// editor showing through, while the user keeps typing. pi-tui draws overlays as opaque boxes, so this
// wraps the last step both of its screens take on every frame, applyLineResets, on their shared base
// class: while confetti plays it stamps only the covered cells onto the visible rows. A patch of pi's
// internals, through pi-patches.ts ("screen fx"): off with PI_TATUI_SAFE=1 or "patches": false, and a
// throw hands that frame and every later one to pi. playScreenConfetti says false then, and /confetti
// appends its in-chat entry instead.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { FRAME_MS, landsAtOnce, runFrames, stopFrames } from "../frame-clock.ts";
import { type Patched, patchMethod, patchStates } from "../pi-patches.ts";
import { CONFETTI_MS, confettiLayers } from "./particles.ts";
import { Stage } from "./stage.ts";

/** A stretch of covered cells: the column it starts at, the columns it spans, and its styled text. */
export type Run = { x: number; width: number; text: string };
type ApplyLineResets = (this: unknown, lines: string[]) => string[];
/** What the wrapper reads of pi-tui's screen: its terminal's size, and on the alt screen whether it is up. */
type Screen = { terminal: { columns: number; rows: number }; altScreenActive?: boolean };

const ORIGINAL = Symbol.for("pi-tatui.screen-fx");
/** The confetti playing now, if any. */
let playing: { seed: number; start: number; theme: Theme } | undefined;

/** One escape sequence at the sticky index: CSI, OSC or APC (to BEL or ST), or ESC and one character. */
const ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x07\x1b]*(?:\x07|\x1b\\)|[\s\S])/y;
const SGR = /^\x1b\[[0-9;:]*m$/;
const LINK = /^\x1b\]8;[^;]*;([^\x07\x1b]*)/;
const RESET = "\x1b[0m";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** pi-tui's image lines (kitty, iTerm2) start these sequences; isImageLine is not exported. */
const IMAGE_PREFIXES = ["\x1b_G", "\x1b]1337;File="];

/**
 * `line` with each run drawn over its columns, in one pass: the text and escape codes between runs
 * are copied as they are, and after each run the colours, bold and link open at that point are set
 * again, so every column a run leaves keeps its text and its style. A wide glyph a run half covers
 * becomes spaces. Nothing passes `width`; an image line comes back as it was. Runs are left to right
 * and do not overlap, as Stage.runs gives them.
 */
export function stampRow(line: string, runs: readonly Run[], width: number): string {
  if (!runs.length || IMAGE_PREFIXES.some((prefix) => line.includes(prefix))) return line;
  let out = "";
  let column = 0;
  let next = 0;
  /** Where the run being drawn ends, and the style codes and link open in the base line. */
  let coveredTo = -1;
  let styles: string[] = [];
  let link = "";
  let restyle = false;
  const restore = () => {
    if (restyle) out += styles.join("") + link;
    restyle = false;
  };
  const draw = (run: Run) => {
    out += `${link ? "\x1b]8;;\x07" : ""}${RESET}${run.text}${RESET}`;
    coveredTo = run.x + run.width;
    restyle = true;
  };
  const fits = (run: Run) => run.x + run.width <= width;
  let i = 0;
  while (i < line.length && column < width) {
    if (line.charCodeAt(i) === 0x1b) {
      ESCAPE.lastIndex = i;
      const code = ESCAPE.exec(line)?.[0] ?? line[i];
      i += code.length;
      if (SGR.test(code)) styles = code === RESET || code === "\x1b[m" ? [] : [...styles, code];
      else {
        const opened = LINK.exec(code);
        if (opened) link = opened[1] ? code : "";
      }
      if (column >= coveredTo) out += code;
      continue;
    }
    // The text up to the next escape, a grapheme at a time.
    const stop = line.indexOf("\x1b", i);
    const text = line.slice(i, stop < 0 ? line.length : stop);
    i += text.length;
    for (const { segment } of graphemes.segment(text)) {
      const code = segment.charCodeAt(0);
      const span = segment.length === 1 && code >= 0x20 && code < 0x7f ? 1 : visibleWidth(segment);
      if (column + span > width) {
        i = line.length;
        break;
      }
      // A zero-width grapheme (a combining mark a style code cut off from its letter) takes no column:
      // it stays with the glyph before it, or goes when a run covers that glyph.
      if (span === 0) {
        if (column > coveredTo) {
          restore();
          out += segment;
        }
        continue;
      }
      const start = column;
      const end = column + span;
      let drawn = false;
      while (next < runs.length && runs[next].x < end && fits(runs[next])) {
        const run = runs[next++];
        // A wide glyph whose second half lies under the run: its first half shows as a space.
        if (!drawn && run.x > start) {
          restore();
          out += " ".repeat(run.x - start);
        }
        draw(run);
        drawn = true;
      }
      column = end;
      if (end <= coveredTo) continue;
      restore();
      // A wide glyph whose first half lies under a run: its other half shows as a space.
      out += start < coveredTo ? " ".repeat(end - coveredTo) : segment;
    }
  }
  // Runs past the end of the base line, on spaces.
  while (next < runs.length && fits(runs[next])) {
    const run = runs[next++];
    if (run.x < column) continue;
    restore();
    out += " ".repeat(run.x - column);
    draw(run);
    column = run.x + run.width;
  }
  return `${out}${RESET}`;
}

/** pi-tui's applyLineResets, wrapped: confetti over the visible rows while it plays, pi's own result otherwise. */
const wrap = (original: ApplyLineResets): ApplyLineResets =>
  function (this: unknown, lines: string[]): string[] {
    const run = playing;
    const screen = this as Screen;
    // Leaving the alt screen, pi-tui prints the document back into the terminal: never with confetti in it.
    if (!run || screen.altScreenActive === false) return original.call(this, lines);
    const elapsed = Date.now() - run.start;
    if (elapsed >= CONFETTI_MS) return original.call(this, lines);
    const { columns, rows } = screen.terminal;
    const stage = new Stage(columns, rows);
    confettiLayers(stage, run.seed, elapsed, run.theme);
    // The main screen passes its whole document and shows its last `rows` lines; the alt screen passes the screen.
    const top = Math.max(0, lines.length - rows);
    const mode = run.theme.getColorMode();
    const out = lines.slice();
    for (let y = 0; y < rows && top + y < lines.length; y++) {
      const runs = stage.runs(y, mode);
      if (runs.length) out[top + y] = stampRow(lines[top + y], runs, columns);
    }
    return original.call(this, out);
  };

/** Put the wrapper on pi-tui's screen base class, guarded. Undefined when the patch is off or pi lacks the method. */
export function installScreenFx(): Patched<ApplyLineResets> | undefined {
  const base: object | undefined = TuiAltScreen ? Object.getPrototypeOf(TuiAltScreen.prototype) : undefined;
  return patchMethod<ApplyLineResets>("screen fx", base, "applyLineResets", ORIGINAL, wrap);
}

/**
 * Play confetti over the whole screen for CONFETTI_MS, asking `requestRender` for each frame on the
 * shared frame clock and once more after the last, so nothing is left. False, with nothing started,
 * when the "screen fx" patch is not in place: the caller draws the in-chat entry then.
 */
export function playScreenConfetti(seed: number, theme: Theme, requestRender: () => void): boolean {
  // Reduced or no motion: the in-chat entry draws its still caption instead.
  if (landsAtOnce() || patchStates().get("screen fx")?.state !== "held") return false;
  // A second /confetti before the first ends: the new burst replaces the old one on the frame clock.
  if (playing) stopFrames(playing);
  const run = { seed, start: Date.now(), theme };
  playing = run;
  runFrames(run, (now) => {
    requestRender();
    if (playing === run && now - run.start <= CONFETTI_MS + FRAME_MS) return true;
    if (playing === run) playing = undefined;
    return false;
  });
  requestRender();
  return true;
}

/** Stop any confetti now, without a last frame: the session is ending. */
export function stopScreenConfetti(): void {
  if (playing) stopFrames(playing);
  playing = undefined;
}

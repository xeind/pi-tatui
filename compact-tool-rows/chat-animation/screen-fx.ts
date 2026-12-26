// The screen layers' patch (screen-layer.ts): cells over the whole visible screen, with the chat, the
// tool rows and the editor showing through, while the user keeps typing. pi-tui draws overlays as
// opaque boxes, so this wraps the last step both of its screens take on every frame, applyLineResets,
// on their shared base class: while a layer is up it stamps only the covered cells onto the visible
// rows. On the full screen, pi's own input listener runs before any extension's and takes every mouse
// report, so a second wrapper, on TuiAltScreen's handleViewportInput, hands a click on a clickable
// layer's cells to that layer first. Outside a scroll view (the dock: status, widgets, editor, footer)
// pi copies a selection from the rows it last wrote, which hold the layers' cells: the input wrapper
// and two more, on TuiAltScreen's copy key path, have pi read its own rows instead. A patch of pi's internals, through pi-patches.ts ("screen fx"):
// off with PI_TATUI_SAFE=1 or "patches": false, and a throw hands that frame and every later one to
// pi and stops every layer. /confetti is one layer; with the patch off it appends its in-chat entry.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import { FRAME_MS, landsAtOnce, setFocusLost, setTranscriptCovered } from "../frame-clock.ts";
import { HOVER_IDLE_MS } from "../drawing.ts";
import { patchMethod } from "../pi-patches.ts";
import { CONFETTI_MS, confettiLayers } from "./particles.ts";
import { type LayerEntry, type ScreenBox, type ScreenLayerHandle, anchorBox, drawTime, layerRegistry, screenLayer, screenLayerAvailable, stopScreenLayers } from "./screen-layer.ts";
import { Stage } from "./stage.ts";

/** A stretch of covered cells: the column it starts at, the columns it spans, and its styled text. */
export type Run = { x: number; width: number; text: string };
type ApplyLineResets = (this: unknown, lines: string[]) => string[];
type ViewportInput = (this: unknown, data: string) => unknown;
type SelectionRead = (this: unknown, ...args: never[]) => unknown;
/**
 * What the wrapper reads of pi-tui's screen: its terminal's size, on the alt screen whether it is up,
 * and its overlays with the box each took in the frame being drawn (private to pi-tui; absent reads
 * as none).
 */
type Screen = {
  terminal: { columns: number; rows: number };
  altScreenActive?: boolean;
  overlayStack?: { bounds?: { row: number; col: number; width: number; height: number } }[];
  /** TuiAltScreen's layout of the frame before this one: where the transcript's scroll view sits. */
  currentLayout?: { root?: LayoutBox; primaryScrollView?: unknown };
};
/** What the wrapper reads of pi-tui's layout (layout.d.ts, not exported by pi-tui). */
type LayoutBox = { rect?: { x: number; y: number; width: number; height: number }; children?: LayoutBox[]; scrollView?: unknown };

const ORIGINAL = Symbol.for("pi-tatui.screen-fx");
const ORIGINAL_INPUT = Symbol.for("pi-tatui.screen-fx.input");
const ORIGINAL_HAS_SELECTION = Symbol.for("pi-tatui.screen-fx.has-selection");
const ORIGINAL_COPY_SELECTION = Symbol.for("pi-tatui.screen-fx.copy-selection");
/**
 * Each alt screen's rows in the frame it last drew, as pi made them before the layers were stamped
 * on; no entry when no layer drew. pi keeps the stamped rows (previousScreen) to diff the next frame.
 */
const piRows = new WeakMap<object, string[]>();
/** The confetti playing now, if any. */
let confetti: ScreenLayerHandle | undefined;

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

/** The boxes pi's visible overlays took in this frame. */
function overlayBoxes(screen: Screen): ScreenBox[] {
  const stack = Array.isArray(screen.overlayStack) ? screen.overlayStack : [];
  return stack.flatMap(({ bounds: b }) => (b ? [{ x: b.col, y: b.row, columns: b.width, rows: b.height }] : []));
}

const inside = (box: ScreenBox, x: number, y: number) => x >= box.x && x < box.x + box.columns && y >= box.y && y < box.y + box.rows;

/**
 * Whether `overlays` cover every cell of the transcript's box in pi's last layout. False on the
 * main screen, before pi's first full-screen frame, and when the transcript has no box.
 */
export function transcriptCovered(screen: Screen, overlays: readonly ScreenBox[]): boolean {
  if (!overlays.length || !screen.altScreenActive) return false;
  const layout = screen.currentLayout;
  const view = layout?.primaryScrollView;
  if (!layout?.root || !view) return false;
  const find = (box: LayoutBox): LayoutBox | undefined => (box.scrollView === view ? box : box.children?.reduce<LayoutBox | undefined>((hit, child) => hit ?? find(child), undefined));
  const rect = find(layout.root)?.rect;
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    // Walk the row left to right, each step to the far edge of an overlay over the cell reached.
    for (let x = rect.x; x < rect.x + rect.width; ) {
      const reach = Math.max(...overlays.filter((box) => inside(box, x, y)).map((box) => box.x + box.columns));
      if (!(reach > x)) return false;
      x = reach;
    }
  }
  return true;
}

/** The layer's cells for this frame: drawn again unless it is still and nothing about it changed. */
function drawLayer(entry: LayerEntry, box: ScreenBox, now: number, theme: Theme): Stage {
  const at = drawTime(entry, now);
  const still = (entry.spec.movesUntil ?? 0) <= at || at !== now;
  const stage = new Stage(box.columns, box.rows);
  let key: string;
  try {
    key = `${box.x},${box.y},${box.columns},${box.rows},${entry.version},${still ? "still" : at},${entry.spec.redrawKey?.() ?? ""}`;
    if (entry.drawn?.key === key) return entry.drawn.stage;
    entry.spec.draw(stage, at, theme);
  } catch {
    // A broken draw or redrawKey is that layer's own fault: it shows nothing this frame, and the others draw.
    entry.drawn = undefined;
    return new Stage(box.columns, box.rows);
  }
  entry.drawn = { key, box, stage, hidden: [] };
  return stage;
}

/** Every layer flattened onto one screen-sized stage, bottom first; undefined when none drew a cell. */
function composeLayers(screen: Screen, theme: Theme): Stage | undefined {
  const { columns, rows } = screen.terminal;
  const layers = [...layerRegistry().layers].sort((a, b) => (a.spec.z ?? 0) - (b.spec.z ?? 0) || a.seq - b.seq);
  if (!layers.length) return undefined;
  const overlays = overlayBoxes(screen);
  const now = Date.now();
  const stage = new Stage(columns, rows);
  for (const entry of layers) {
    const box = anchorBox(entry.spec.anchor, columns, rows);
    if (!box) {
      entry.drawn = undefined;
      continue;
    }
    const placed = stage.place(drawLayer(entry, box, now, theme), box.x, box.y);
    const hidden = entry.spec.overOverlays ? [] : overlays;
    if (entry.drawn) entry.drawn.hidden = hidden;
    // pi's overlays stay readable: the layer's cells under them go.
    for (const overlay of hidden) {
      for (const layer of placed) {
        for (let y = Math.max(0, overlay.y); y < Math.min(rows, overlay.y + overlay.rows); y++) {
          for (let x = Math.max(0, overlay.x); x < Math.min(columns, overlay.x + overlay.columns); x++) layer.cells[y * columns + x] = undefined;
        }
      }
    }
  }
  return stage;
}

/** pi-tui's applyLineResets, wrapped: the screen layers over the visible rows while any is up, pi's own result otherwise. */
const wrap = (original: ApplyLineResets): ApplyLineResets =>
  function (this: unknown, lines: string[]): string[] {
    const screen = this as Screen;
    const theme = layerRegistry().theme;
    // The frame clock holds while nothing of the transcript shows; reading it must never cost pi the frame.
    try {
      setTranscriptCovered(transcriptCovered(screen, overlayBoxes(screen)));
    } catch {
      setTranscriptCovered(false);
    }
    // Leaving the alt screen, pi-tui prints the document back into the terminal: never with a layer in it.
    piRows.delete(screen);
    if (!layerRegistry().layers.size || !theme || screen.altScreenActive === false) return original.call(this, lines);
    try {
      const stage = composeLayers(screen, theme);
      if (!stage) return original.call(this, lines);
      // pi's own rows, for its copy; pi's applyLineResets changes the array it is given.
      if (screen.altScreenActive) piRows.set(screen, original.call(this, lines.slice()));
      const { columns, rows } = screen.terminal;
      // The main screen passes its whole document and shows its last `rows` lines; the alt screen passes the screen.
      const top = Math.max(0, lines.length - rows);
      const mode = theme.getColorMode();
      const out = lines.slice();
      for (let y = 0; y < rows && top + y < lines.length; y++) {
        const runs = stage.runs(y, mode);
        if (runs.length) out[top + y] = stampRow(lines[top + y], runs, columns);
      }
      return original.call(this, out);
    } catch (error) {
      // pi changed under the patch: every layer stops and its owner hears why, once; patchMethod hands pi its method.
      stopScreenLayers(`pi-tatui's screen fx patch fell back (${(error as Error).message})`);
      throw error;
    }
  };

/** The topmost layer that takes `event` with a drawn cell at screen column `x`, row `y`. */
function layerAt(x: number, y: number, event: "onClick" | "onHover" = "onClick"): LayerEntry | undefined {
  const layers = [...layerRegistry().layers].sort((a, b) => (b.spec.z ?? 0) - (a.spec.z ?? 0) || b.seq - a.seq);
  return layers.find(({ spec, drawn }) => spec[event] && drawn && inside(drawn.box, x, y) && !drawn.hidden.some((o) => inside(o, x, y)) && drawn.stage.covers(x - drawn.box.x, y - drawn.box.y));
}

/** The layer and cell the pointer is on, as last told to that layer's onHover. */
let hovered: { entry: LayerEntry; x: number; y: number } | undefined;

/** Tell the layer under the pointer, and the one it left, where it is now: on `hit`, or on none. */
function hoverOn(hit: LayerEntry | undefined, x = 0, y = 0): void {
  const cell = hit?.drawn ? { x: x - hit.drawn.box.x, y: y - hit.drawn.box.y } : undefined;
  if (hovered && hovered.entry === hit && hovered.x === cell?.x && hovered.y === cell?.y) return;
  const left = hovered?.entry;
  hovered = hit && cell ? { entry: hit, ...cell } : undefined;
  try {
    if (left && left !== hit) left.spec.onHover?.(undefined);
    if (hit && cell) hit.spec.onHover?.(cell);
  } catch {
    // A broken hover handler is that layer's own fault; pi still gets the move.
  }
}

/** What the wrapper uses of pi-tui's own scrollbar hover, private to TuiAltScreen (absent: pi keeps its hover). */
type ScrollbarHover = { scrollbarDrag?: unknown; stopScrollbarHover?(): void; updateScrollbarHover?(x: number, y: number): void };

let leaveCheck: ReturnType<typeof setTimeout> | undefined;

/**
 * End every hover HOVER_IDLE_MS after the last mouse report. The terminal reports nothing when the
 * pointer leaves its pane, and the scrollbar is at the pane's edge, so its label and its thumb would
 * stay hovered. A drag of the thumb goes on: its release is a report of its own.
 */
function endHoverWhenIdle(screen: ScrollbarHover): void {
  clearTimeout(leaveCheck);
  leaveCheck = setTimeout(() => {
    hoverOn(undefined);
    if (!screen.scrollbarDrag) screen.stopScrollbarHover?.();
  }, HOVER_IDLE_MS);
  leaveCheck.unref();
}

/** A layer that took a press also takes its release, so pi never sees half a click. */
let pressed = false;
const SGR_MOUSE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/;
/** The terminal's focus report for losing focus; pi's full screen turns the reports on (CSI ?1004h). */
const FOCUS_OUT = "\x1b[O";

/**
 * Run `read` with pi's own rows of its last frame in place of the stamped ones it keeps
 * (previousScreen, private to pi-tui): what pi selects and copies there is its text, not a layer's.
 */
function withPiRows<T>(screen: unknown, read: () => T): T {
  const slots = screen as { previousScreen?: unknown };
  const own = piRows.get(slots);
  const stamped = slots.previousScreen;
  if (!own || !Array.isArray(stamped) || stamped.length !== own.length) return read();
  slots.previousScreen = own;
  try {
    return read();
  } finally {
    // A frame drawn meanwhile set rows of its own: those stay.
    if (slots.previousScreen === own) slots.previousScreen = stamped;
  }
}

/**
 * pi-tui's full-screen input listener, wrapped: a click on a clickable layer's cells goes to that
 * layer only, and pi selects and copies (on release) from its own rows.
 */
const wrapInput = (original: ViewportInput): ViewportInput =>
  function (this: unknown, data: string): unknown {
    // Focus out slows the frame clock; focus in, or any other input, means the user is here.
    setFocusLost(data === FOCUS_OUT);
    // pi ends its own scrollbar hover on a focus out.
    if (data === FOCUS_OUT) hoverOn(undefined);
    const toPi = () => withPiRows(this, () => original.call(this, data));
    const mouse = SGR_MOUSE.exec(data);
    if (!mouse) return toPi();
    const screen = this as ScrollbarHover;
    endHoverWhenIdle(screen);
    const code = Number(mouse[1]);
    // Bits 2-4 are shift, alt and ctrl; 32 is a move, 64 and up the wheel and extra buttons.
    const button = code & 3;
    if (mouse[4] === "m") {
      if (!pressed) return toPi();
      pressed = false;
      return { consume: true };
    }
    const x = Number(mouse[2]) - 1;
    const y = Number(mouse[3]) - 1;
    // A move with no button held: the layers that take hovers hear it, and so does pi.
    if (code & 32 && !(code & (64 | 128)) && button === 3) hoverOn(layerAt(x, y, "onHover"), x, y);
    if (code & (32 | 64 | 128) || button === 3) return toPi();
    // pi takes a press on its scrollbar only while the bar shows, and it hides once the hover ended.
    screen.updateScrollbarHover?.(x, y);
    const hit = layerAt(x, y);
    if (!hit?.drawn) return toPi();
    let taken = true;
    try {
      taken = hit.spec.onClick?.({ x: x - hit.drawn.box.x, y: y - hit.drawn.box.y, button }) !== false;
    } catch {
      // A broken click handler is that layer's own fault; the click still goes nowhere else.
    }
    // A press the layer turned down is pi's: a drag from there selects text.
    if (!taken) return toPi();
    pressed = true;
    return { consume: true };
  };

/** pi-tui's copy key path (hasActiveSelection, copyActiveSelectionToClipboard), wrapped: it reads pi's own rows. */
const wrapSelectionRead = (original: SelectionRead): SelectionRead =>
  function (this: unknown, ...args: never[]): unknown {
    return withPiRows(this, () => original.apply(this, args));
  };

/**
 * Put the wrappers on pi-tui's screens, guarded: the drawing one on their base class, the click one on
 * TuiAltScreen when pi has its handleViewportInput. Undefined when the patch is off or pi lacks applyLineResets.
 */
export function installScreenFx(): { restore(): void } | undefined {
  const base: object | undefined = TuiAltScreen ? Object.getPrototypeOf(TuiAltScreen.prototype) : undefined;
  const drawing = patchMethod<ApplyLineResets>("screen fx", base, "applyLineResets", ORIGINAL, wrap);
  if (!drawing) return undefined;
  // Without pi's viewport listener the layers still draw; they only take no clicks.
  const proto: object | undefined = TuiAltScreen?.prototype;
  const input = proto && typeof Reflect.get(proto, "handleViewportInput") === "function" ? patchMethod<ViewportInput>("screen fx", proto, "handleViewportInput", ORIGINAL_INPUT, wrapInput) : undefined;
  layerRegistry().clicks = input !== undefined;
  // Without pi's copy key path the layers still draw; that copy off a scroll view may hold their cells.
  const reads = [
    ["hasActiveSelection", ORIGINAL_HAS_SELECTION],
    ["copyActiveSelectionToClipboard", ORIGINAL_COPY_SELECTION],
  ] as const;
  const selection = reads.map(([method, key]) => (proto && typeof Reflect.get(proto, method) === "function" ? patchMethod<SelectionRead>("screen fx", proto, method, key, wrapSelectionRead) : undefined));
  return {
    restore() {
      pressed = false;
      clearTimeout(leaveCheck);
      hovered = undefined;
      setFocusLost(false);
      setTranscriptCovered(false);
      layerRegistry().clicks = false;
      for (const read of selection) read?.restore();
      input?.restore();
      drawing.restore();
    },
  };
}

/**
 * Play confetti over the whole screen for CONFETTI_MS, as one screen layer: frames on the shared frame
 * clock while it plays and one more after the last, so nothing is left. False, with nothing started,
 * when no layer can draw: the caller draws the in-chat entry then.
 */
export function playScreenConfetti(seed: number): boolean {
  // Reduced or no motion: the in-chat entry draws its still caption instead.
  if (landsAtOnce() || !screenLayerAvailable()) return false;
  // A second /confetti before the first ends: the new burst replaces the old one.
  confetti?.remove();
  const start = Date.now();
  const layer = screenLayer({
    anchor: { at: "screen" },
    z: 1000,
    overOverlays: true,
    movesUntil: start + CONFETTI_MS + FRAME_MS + 1,
    draw(stage, now, theme) {
      if (now - start < CONFETTI_MS) confettiLayers(stage, seed, now - start, theme);
      // Played out: it leaves the registry after this render, which draws it empty.
      else queueMicrotask(() => confetti === layer && stopScreenConfetti());
    },
  });
  confetti = layer;
  return layer.active;
}

/** Take the confetti off now, without a last frame: the session is ending. */
export function stopScreenConfetti(): void {
  confetti?.remove();
  confetti = undefined;
}

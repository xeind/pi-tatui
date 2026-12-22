// The scrollbar map: marks in pi's transcript scrollbar column where the transcript holds a failed
// tool call, a question from a subagent, a finished subagent call, a file edit, a message of yours or
// a compaction, each in its kind's colour, scaled to the scrollbar's height. A click on a mark
// scrolls its entry to the top of the transcript; the pointer on a mark shows a one-line label.
//
// It is one still screen layer (screen-layer.ts), so it draws only where the "screen fx" patch
// holds. Pi has no API for where its transcript is on the screen or what it holds row by row, so the
// map reads three private members of pi-tui, by name, each checked before use (PRIVATE_READS):
// TuiAltScreen.currentLayout (the last frame's layout: the transcript's screen box and its scroll
// view), Container.childLines (the rows each child drew last, so nothing is drawn twice) and
// MouseRegion.child (the component a tool row wraps). Pi's public ScrollView getters give the scroll
// offset and the viewport's height, and its public scrollTo() does the scrolling. A missing member
// turns the map off with one notice and a /tatui-status line that names it.
import { CompactionSummaryMessageComponent, UserMessageComponent, VERSION, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Component, Container, MouseRegion, ScrollView, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type ScreenLayerHandle, screenLayer } from "./chat-animation/screen-layer.ts";
import { MARK_GLYPH, MARK_TOKEN, type MarkKind, type TranscriptMark, type Viewport, markCells, scrollTarget } from "./scrollbar-map-format.ts";
import { pluginEnabled, registerPlugin } from "./plugins.ts";

export const SCROLLBAR_MAP_PLUGIN = { name: "scrollbarMap", description: "Marks in the scrollbar column: errors, questions, finished subagents, edits, your messages; a click scrolls there" };

/** The private members of pi-tui the map reads: the class that has each, and its name. */
export const PRIVATE_READS = [
  { owner: "TuiAltScreen", member: "currentLayout" },
  { owner: "Container", member: "childLines" },
  { owner: "MouseRegion", member: "child" },
] as const;

/** One object of each class in PRIVATE_READS, as the check for a renamed member sees them. */
export type ReadProbes = { TuiAltScreen: object; Container: object; MouseRegion: object };

/** "TuiAltScreen.currentLayout" for the first member `probes` lack, or undefined when pi has them all. */
export function missingRead(probes: ReadProbes): string | undefined {
  const lacking = PRIVATE_READS.find(({ owner, member }) => !(member in probes[owner]));
  return lacking && `${lacking.owner}.${lacking.member}`;
}

// What the map reads of pi-tui's layout (layout.d.ts, not exported by pi-tui).
type Rect = { x: number; y: number; width: number; height: number };
type LayoutBox = { rect: Rect; children: LayoutBox[]; scrollView?: unknown };
type LayoutFrame = { root: LayoutBox; primaryScrollView?: unknown };
/** Container.childLines: the width it last drew at, its children then, and the rows each drew. */
type ChildLines = { width: number; children: readonly unknown[]; parts: readonly (readonly string[])[]; lines: readonly string[] };

/** A mark on row `row` of what a component drew. */
export type RowMark = { kind: MarkKind; row: number };
/**
 * What tells the map a component's marks, read each time the transcript changes: one kind for its
 * first row, or a mark for each row that needs one (a tool row that draws a group of calls).
 */
type Tag = () => MarkKind | readonly RowMark[] | undefined;
const TAGS = Symbol.for("pi-tatui.scrollbar-map.tags");
const tags: WeakMap<object, Tag> = ((globalThis as Record<symbol, WeakMap<object, Tag> | undefined>)[TAGS] ??= new WeakMap());

/**
 * Mark the rows `component` draws in the transcript with what `marks` returns: a tool row's view, a
 * subagent tree, a finish line. Pi's own user messages and compactions are marked without a tag.
 */
export function markComponent(component: object, marks: Tag): void {
  tags.set(component, marks);
}

/** A transcript row with no styles or links, its runs of spaces made one. */
const plain = (line: string) =>
  line
    .replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b_[^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * pi 1.11 keeps Container.childLines as entries (a child's rows, or a nested Container's own
 * childLines) and joins them on joinLines(). Read as ChildLines once per object: pi reuses the
 * object while nothing changed, so the memo below still holds.
 */
type Entry = { kind: "lines"; lines: readonly string[] } | { kind: "nested"; childLines: { joinLines(): readonly string[] } };
type EntryLines = { width: number; children: readonly unknown[]; entries: readonly Entry[]; joinLines(): readonly string[] };
const fromEntries = new WeakMap<object, ChildLines>();

const childLinesOf = (component: unknown): ChildLines | undefined => {
  const value = component && typeof component === "object" ? (Reflect.get(component, "childLines") as (ChildLines & Partial<EntryLines>) | undefined) : undefined;
  if (!value || !Array.isArray(value.children)) return undefined;
  if (Array.isArray(value.parts)) return value.parts.length === value.children.length ? value : undefined;
  if (!Array.isArray(value.entries) || typeof value.joinLines !== "function" || value.entries.length !== value.children.length) return undefined;
  let read = fromEntries.get(value);
  if (!read) {
    const parts = value.entries.map((entry) => (entry.kind === "nested" ? entry.childLines.joinLines() : entry.lines));
    read = { width: value.width, children: value.children, parts, lines: value.joinLines() };
    fromEntries.set(value, read);
  }
  return read;
};

/** Where `part` first lies in `lines` from row `from` on, or undefined. */
function findRows(lines: readonly string[], part: readonly string[], from: number): number | undefined {
  for (let at = Math.max(0, from); at + part.length <= lines.length; at++) {
    if (part.every((line, i) => lines[at + i] === line)) return at;
  }
  return undefined;
}

/**
 * The marks of `component` (on row `row` of `entry`, the rows its transcript entry drew) and of what
 * it holds, a few levels down: its children, each on the row its parent drew it at, and a
 * MouseRegion's child. A component that draws its children its own way (pi's ToolExecutionComponent
 * puts a blank line first) keeps no childLines: a child that keeps them is found by its rows.
 */
function marksIn(component: unknown, row: number, entry: readonly string[], out: RowMark[], depth = 0): void {
  if (!component || typeof component !== "object" || depth > 6) return;
  const tag = tags.get(component)?.();
  if (typeof tag === "string") out.push({ kind: tag, row });
  else if (tag) for (const mark of tag) out.push({ kind: mark.kind, row: row + mark.row });
  if (component instanceof MouseRegion) marksIn(Reflect.get(component, "child"), row, entry, out, depth + 1);
  const children = Reflect.get(component, "children");
  if (!Array.isArray(children)) return;
  const drawn = childLinesOf(component);
  let at = row;
  children.forEach((child, i) => {
    if (drawn && drawn.children[i] === child) {
      marksIn(child, at, entry, out, depth + 1);
      at += drawn.parts[i].length;
      return;
    }
    const own = childLinesOf(child)?.lines;
    const found = own?.length ? findRows(entry, own, at) : undefined;
    marksIn(child, found ?? at, entry, out, depth + 1);
    if (found !== undefined && own) at = found + own.length;
  });
}

function entryMarks(component: unknown, lines: readonly string[]): RowMark[] {
  if (component instanceof UserMessageComponent) return [{ kind: "yours", row: 0 }];
  if (component instanceof CompactionSummaryMessageComponent) return [{ kind: "compaction", row: 0 }];
  const out: RowMark[] = [];
  marksIn(component, 0, lines, out);
  return out;
}

/**
 * The marks in the transcript `document` last drew: plain Containers (pi's header, its chat) are
 * opened, every other child is one entry. Undefined when a Container's rows are not known.
 */
function transcriptMarks(document: unknown): { marks: TranscriptMark[]; rows: number } | undefined {
  const marks: TranscriptMark[] = [];
  const walk = (container: unknown, start: number, width: number | undefined): number | undefined => {
    const drawn = childLinesOf(container);
    if (!drawn || (width !== undefined && drawn.width !== width)) return undefined;
    let row = start;
    for (let i = 0; i < drawn.children.length; i++) {
      const child = drawn.children[i];
      const lines = drawn.parts[i];
      if (child instanceof Container && child.constructor === Container && !(child instanceof ScrollView)) {
        const end = walk(child, row, drawn.width);
        if (end === undefined || end - row !== lines.length) return undefined;
      } else if (lines.length) {
        for (const mark of entryMarks(child, lines)) {
          const at = Math.min(lines.length - 1, Math.max(0, mark.row));
          // The label is the marked row, or the first row below it with text (pi's spacer comes first).
          const label = plain(lines.slice(at).find((line) => plain(line)) ?? "");
          marks.push({ kind: mark.kind, start: row + at, label });
        }
      }
      row += lines.length;
    }
    return row;
  };
  const end = walk(document, 0, undefined);
  return end === undefined ? undefined : { marks, rows: end };
}

/** What the map reads from pi for one frame. */
type Snapshot = { viewport: Viewport; column: number; marks: TranscriptMark[]; scrollView: ScrollView };

/** The screen pi draws on, as the map reads it: the public part, and the private layout by name. */
type Host = { mode?: string; terminal: { columns: number; rows: number }; requestRender(): void };

let host: Host | undefined;
let layer: ScreenLayerHandle | undefined;
let label: ScreenLayerHandle | undefined;
/** Why the map shows nothing now, or undefined while it draws. */
let reason: string | undefined = "pi-tatui has not started a session yet";
/** A renamed member, told once per process. */
let toldMissing = false;
let notify: ((message: string) => void) | undefined;
/** The transcript's marks, kept while the document's rows are the same object. */
let memo: { drawn: ChildLines; marks: TranscriptMark[]; rows: number; gen: number } | undefined;
/** The snapshot of the frame being drawn, and the marks it put on each screen row. */
let current: Snapshot | undefined;
let shown = new Map<number, TranscriptMark>();

/** pi-tui's classes as they are now, for missingRead. */
const PROBES = { Container: new Container(), MouseRegion: new MouseRegion({ render: () => [], invalidate() {} }, () => undefined) };

/** Find the transcript's box in pi's last layout, or say why not. */
function read(tui: Host): Snapshot | string {
  if (tui.mode !== "fullscreen") return "pi is not on its full screen";
  const missing = missingRead({ TuiAltScreen: tui, ...PROBES });
  if (missing) {
    if (!toldMissing) {
      toldMissing = true;
      const to = notify;
      queueMicrotask(() => to?.(`pi-tatui's scrollbar map is off: pi ${VERSION} has no ${missing}.`));
    }
    return `pi ${VERSION} has no ${missing}`;
  }
  const frame = Reflect.get(tui, "currentLayout") as LayoutFrame | undefined;
  if (!frame) return "pi has not drawn its full screen yet";
  const scrollView = frame.primaryScrollView;
  if (!(scrollView instanceof ScrollView)) return "pi's last frame has no transcript scroll view";
  if (scrollView.scrollbar === "hidden") return "pi's scrollbar is set to hidden";
  const find = (box: LayoutBox): LayoutBox | undefined => (box.scrollView === scrollView ? box : box.children?.reduce<LayoutBox | undefined>((hit, child) => hit ?? find(child), undefined));
  const box = find(frame.root);
  if (!box) return "pi's last frame has no box for its transcript";
  const document = scrollView.children[0];
  const drawn = childLinesOf(document);
  if (!drawn) return "pi's transcript has not drawn yet";
  if (memo?.drawn !== drawn) {
    const found = transcriptMarks(document);
    if (!found) return "pi's transcript rows do not add up";
    memo = { drawn, ...found, gen: (memo?.gen ?? 0) + 1 };
  }
  const column = box.rect.x + box.rect.width - 1;
  if (column !== tui.terminal.columns - 1) return "pi's transcript does not reach the last column";
  return {
    viewport: { top: box.rect.y, height: scrollView.viewportHeight, content: memo.rows, scrollTop: scrollView.scrollTop, thumbShown: scrollView.isScrollbarVisible },
    column,
    marks: memo.marks,
    scrollView,
  };
}

let lastKey = "";

/**
 * Read pi for this frame: the key a still layer is drawn again by. The layout read is the frame
 * before this one (pi keeps it once the frame is out), so a read that fails asks pi for one more
 * frame, once per change: the first frame of a session, or of a new width, has no layout to read yet.
 */
function frameKey(): string {
  let got: Snapshot | string;
  try {
    got = host ? read(host) : "pi-tatui has not started a session yet";
  } catch (error) {
    got = `reading pi's transcript threw: ${(error as Error).message}`;
  }
  current = typeof got === "string" ? undefined : got;
  reason = typeof got === "string" ? got : undefined;
  let key: string;
  if (typeof got === "string") key = got;
  else {
    const { top, height, content, scrollTop, thumbShown } = got.viewport;
    key = `${memo?.gen}:${top}:${height}:${content}:${scrollTop}:${thumbShown}:${got.column}`;
  }
  if (key !== lastKey && typeof got === "string") {
    const tui = host;
    setTimeout(() => tui?.requestRender(), 0);
  }
  lastKey = key;
  return key;
}

/** The label beside a mark on screen row `row`, in the columns left of the scrollbar. */
function showLabel(mark: TranscriptMark, row: number): void {
  label?.remove();
  label = screenLayer({
    anchor: { at: "row", row, columns: Math.min(48, visibleWidth(mark.label) + 4) },
    z: 50,
    draw(stage, _now, theme) {
      const ink = { fg: theme.colors.text, bg: theme.colors.selectedBg };
      const layer = stage.layer();
      layer.put(0, 0, " ".repeat(stage.columns), ink);
      layer.put(1, 0, MARK_GLYPH, { fg: theme.colors[MARK_TOKEN[mark.kind]], bg: theme.colors.selectedBg });
      layer.put(3, 0, truncateToWidth(mark.label, Math.max(0, stage.columns - 4), "…"), ink);
    },
  });
}

function hideLabel(): void {
  label?.remove();
  label = undefined;
}

/** Put the map on pi's screen, once a session gives pi-tatui its screen. */
function startMap(): void {
  layer?.remove();
  layer = screenLayer({
    anchor: { at: "scrollbar" },
    z: 10,
    redrawKey: frameKey,
    draw(stage, _now, theme) {
      shown = new Map();
      if (!current) return;
      const cells = markCells(current.marks, current.viewport);
      const ink = stage.layer();
      for (const [offset, mark] of cells) {
        const row = current.viewport.top + offset;
        shown.set(row, mark);
        ink.put(0, row, MARK_GLYPH, { fg: theme.colors[MARK_TOKEN[mark.kind]] });
      }
    },
    onClick({ y, button }) {
      const mark = shown.get(y);
      if (button !== 0 || !mark || !current) return;
      hideLabel();
      current.scrollView.scrollTo(scrollTarget(mark, current.viewport), { disableFollow: true });
    },
    onHover(cell) {
      const mark = cell && shown.get(cell.y);
      if (mark) showLabel(mark, cell.y);
      else hideLabel();
    },
    onStop(why) {
      reason = why;
      hideLabel();
    },
  });
  if (!layer.active) reason = layer.reason;
}

/**
 * /tatui-status's lines on the map: why it draws no marks, or none while it draws (the plugins line
 * names it when it is off). A line more pushed the heading off a 30-row screen at 44 columns.
 */
export function scrollbarMapStatusLines(): string[] {
  if (!pluginEnabled(SCROLLBAR_MAP_PLUGIN.name) || reason === undefined) return [];
  return [`scrollbar map: no marks (${reason})`];
}

/**
 * Attach the map to pi's screen (`tui`, the TUI a widget factory gets), or take it off (undefined).
 * `tell` gets the one notice about a renamed member.
 */
export function attachScrollbarMap(tui: Host | undefined, tell?: (message: string) => void): void {
  host = tui;
  notify = tell;
  memo = undefined;
  current = undefined;
  shown = new Map();
  hideLabel();
  layer?.remove();
  layer = undefined;
  if (tui) startMap();
  else reason = "pi-tatui's session ended";
}

export function registerScrollbarMap(pi: ExtensionAPI): void {
  registerPlugin(SCROLLBAR_MAP_PLUGIN);
  if (!pluginEnabled(SCROLLBAR_MAP_PLUGIN.name)) return;
  pi.on("session_start", (_event, ctx) => {
    // Pi gives an extension its screen only through a widget, so this one draws nothing.
    ctx.ui?.setWidget("scrollbar-map", (tui) => {
      attachScrollbarMap(tui, (message) => ctx.ui.notify(message, "warning"));
      return { render: () => [], invalidate: () => {} } satisfies Component;
    });
  });
  pi.on("session_shutdown", () => attachScrollbarMap(undefined));
}

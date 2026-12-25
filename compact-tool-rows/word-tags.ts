// The word map: which words on pi's screen can take an effect, and where they are. A view tags itself
// once (tagWords) with a function that names the words it drew, from strings it already holds; while
// nobody asks, that costs the view one array of hints a draw. wordTargets() finds each hint's column
// in the view's last lines and places the view on the screen the way the scrollbar map does: pi's
// last layout (TuiAltScreen.currentLayout, private, read by name) gives each box's screen rect, the
// transcript's live scroll offset and Container.childLines (private) give each view's row in it.
// Every tag is checked against the row its parent drew before it is given out; a tag that fails is
// dropped, so a tag's text always stands at its row and column.
//
// The registry lives on globalThis, so an extension's copy of pi-tatui/draw reads the same map.
import { AssistantMessageComponent, CompactionSummaryMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { type Component, Container, MouseRegion, ScrollView } from "@earendil-works/pi-tui";
import { type ScreenLayerSpec, layerRegistry } from "./chat-animation/screen-layer.ts";
import { type LocalWord, type WordFilter, type WordHint, type WordTag, columnOffset, findHints, holdsAt, keepTag, lineCells } from "./word-tags-format.ts";

/** What wordTargets reads of pi's screen: the public part, and the private layout by name. */
export type WordHost = { mode?: string; terminal: { columns: number; rows: number }; requestRender(): void };

type ViewWords = { source: string; hints: (lines: readonly string[]) => readonly WordHint[]; lines?: readonly string[] };
/** Words drawn on a screen layer (a toast): screen cells already, for a screen `columns` x `rows`. */
type ScreenWords = (columns: number, rows: number) => readonly WordTag[];
/** What an input box's words are: its text and the lines it drew. */
type EditorWords = (text: string, lines: readonly string[]) => readonly WordHint[];
type Registry = {
  views: WeakMap<object, ViewWords>;
  screens: Set<ScreenWords>;
  host: WordHost | undefined;
  seeThrough: WeakSet<ScreenLayerSpec["draw"]>;
  editorWords?: EditorWords;
};

const REGISTRY = Symbol.for("pi-tatui.word-tags");
const registry: Registry = ((globalThis as Record<symbol, Registry | undefined>)[REGISTRY] ??= { views: new WeakMap(), screens: new Set(), host: undefined, seeThrough: new WeakSet() });

/** A screen layer, by its draw function, that marks words rather than hides them: the inspector. */
export function marksWords(draw: ScreenLayerSpec["draw"]): void {
  registry.seeThrough.add(draw);
}

/** Whether a screen layer (a toast, a label) covers any cell of `tag`: then pi's word there is hidden. */
function underLayer(tag: WordTag): boolean {
  for (const entry of layerRegistry().layers) {
    const drawn = entry.drawn;
    if (!drawn || registry.seeThrough.has(entry.spec.draw)) continue;
    const { box, stage } = drawn;
    for (let x = tag.col; x < tag.col + tag.width; x++) if (stage.covers(x - box.x, tag.row - box.y)) return true;
  }
  return false;
}

/**
 * Tag `view`'s words: `hints` names them on the lines the view last drew, read only when someone
 * asks. The view's render is wrapped once to keep those lines; tagging it again changes the hints.
 */
export function tagWords(view: Component, source: string, hints: (lines: readonly string[]) => readonly WordHint[]): void {
  const known = registry.views.get(view);
  if (known) {
    known.source = source;
    known.hints = hints;
    return;
  }
  const entry: ViewWords = { source, hints };
  registry.views.set(view, entry);
  const render = view.render;
  view.render = function (this: Component, width: number): readonly string[] {
    const lines = render.call(this, width);
    entry.lines = lines;
    return lines;
  };
}

/**
 * Tag every input box on screen with `words`, or none (undefined). An input box is any component with
 * pi's EditorComponent shape (getText, setText, handleInput): pi's own editor or another extension's,
 * found where it is drawn, so pi-tatui never sets or makes an editor.
 */
export function tagEditors(words: EditorWords | undefined): void {
  registry.editorWords = words;
}

type EditorShape = { getText(): string; setText(text: string): void; handleInput(data: string): void };
const isEditor = (component: object): component is EditorShape =>
  ["getText", "setText", "handleInput"].every((name) => typeof Reflect.get(component, name) === "function");

/** The words `component` tags: its own, or an input box's; undefined for a view with none. */
function wordsOf(component: object): ViewWords | undefined {
  const entry = registry.views.get(component);
  if (entry) return entry;
  const words = registry.editorWords;
  return words && isEditor(component) ? { source: "input box", hints: (lines) => words(component.getText(), lines) } : undefined;
}

/** Tag words a screen layer draws; returns the call that takes them off. */
export function tagScreenWords(words: ScreenWords): () => void {
  registry.screens.add(words);
  return () => registry.screens.delete(words);
}

/** The words `view` drew, on its own lines: for checks, and for a view that is not on pi's screen. */
export function viewWords(view: object): LocalWord[] {
  const entry = registry.views.get(view);
  return entry?.lines ? findHints(entry.lines, entry.hints(entry.lines)) : [];
}

/** Give the word map pi's screen (the TUI a widget factory gets), or take it away. */
export function attachWordMap(host: WordHost | undefined): void {
  registry.host = host;
}

// What the map reads of pi-tui's layout (layout.d.ts, not exported by pi-tui).
type Rect = { x: number; y: number; width: number; height: number };
type LayoutBox = { component: unknown; rect: Rect; clip: Rect; children: LayoutBox[]; lines?: readonly string[]; lineOffset?: number; scrollView?: unknown };
/** A Container's rows of its last render, as the map reads them: each child, and the rows each drew. */
type ChildLines = { width: number; children: readonly unknown[]; parts: readonly (readonly string[])[]; lines: readonly string[] };
/** pi-tui 1.11 keeps a child's rows as an entry: its own lines, or a nested Container's child lines. */
type ChildEntry = { kind: "lines"; lines: readonly string[] } | { kind: "nested"; childLines: { joinLines(): readonly string[] } };
const read = new WeakMap<object, ChildLines>();
const isKnownEntry = (entry: unknown): entry is ChildEntry =>
  !!entry &&
  typeof entry === "object" &&
  (Reflect.get(entry, "kind") === "lines"
    ? Array.isArray(Reflect.get(entry, "lines"))
    : Reflect.get(entry, "kind") === "nested" && typeof Reflect.get(Reflect.get(entry, "childLines") ?? {}, "joinLines") === "function");

/**
 * Container.childLines (private to pi-tui), in either shape pi-tui has given it: `parts` and `lines`
 * (1.10), or `entries` and `joinLines()` (1.11). Undefined in any other.
 */
const childLinesOf = (component: unknown): ChildLines | undefined => {
  const value = component && typeof component === "object" ? (Reflect.get(component, "childLines") as Record<string, unknown> | undefined) : undefined;
  if (!value || typeof value !== "object" || !Array.isArray(value.children)) return undefined;
  const known = read.get(value);
  if (known) return known;
  const children = value.children as unknown[];
  let found: ChildLines | undefined;
  if (Array.isArray(value.parts) && Array.isArray(value.lines) && value.parts.length === children.length) found = value as ChildLines;
  else if (Array.isArray(value.entries) && value.entries.length === children.length && typeof value.joinLines === "function") {
    const entries = value.entries as ChildEntry[];
    // An entry of a kind this does not know: the shape is not read, rather than read wrong.
    if (!entries.every(isKnownEntry)) return undefined;
    const parts = entries.map((entry) => (entry.kind === "lines" ? entry.lines : entry.childLines.joinLines()));
    found = { width: value.width as number, children, parts, lines: (value.joinLines as () => readonly string[]).call(value) };
  }
  if (found) read.set(value, found);
  return found;
};

/** Where `part` first lies in `lines` from row `from` on, or undefined. */
function findRows(lines: readonly string[], part: readonly string[], from: number): number | undefined {
  for (let at = Math.max(0, from); at + part.length <= lines.length; at++) {
    if (part.every((line, i) => lines[at + i] === line)) return at;
  }
  return undefined;
}

/**
 * A box's rows as the screen shows them: its lines, the screen cell of its row 0, the cells it may
 * cover, and the column its tags end before (the transcript's last column is pi's scrollbar).
 */
type Surface = { lines: readonly string[]; x: number; y: number; clip: Rect; right: number };

/**
 * The tags of a view (on row `row` of the surface), once its rows and column there are confirmed.
 * `own` is what the view drew this frame: what its parent kept of it, else what its render returned.
 */
function placeView(entry: ViewWords, own: readonly string[] | undefined, row: number, surface: Surface, out: WordTag[], under: string | undefined): void {
  const source = entry.source === MARKDOWN ? (under ?? MARKDOWN) : entry.source;
  if (!own?.length) return;
  const { lines, clip } = surface;
  // Rows that are off screen are not searched: the view's words there are not targets.
  const top = clip.y - surface.y;
  if (row + own.length <= top || row >= top + clip.height) return;
  const first = own.findIndex((line) => lineCells(line).some((cell) => cell !== " " && cell !== ""));
  if (first < 0) return;
  const outer = lines[row + first];
  const dx = outer === undefined ? undefined : columnOffset(outer, own[first]);
  if (dx === undefined) return;
  let words: LocalWord[];
  try {
    words = findHints(own, entry.hints(own));
  } catch {
    return; // Hints that throw are that view's own fault: it has no tags, and the other views keep theirs.
  }
  const rowCells = new Map<number, string[]>();
  for (const word of words) {
    const y = surface.y + row + word.row;
    const x = surface.x + dx + word.col;
    // The last column is pi's scrollbar: no tag reaches it.
    if (y < clip.y || y >= clip.y + clip.height || x < clip.x || x + word.width > surface.right) continue;
    const line = lines[row + word.row];
    if (line === undefined) continue;
    let cells = rowCells.get(word.row);
    if (!cells) rowCells.set(word.row, (cells = lineCells(line)));
    if (!holdsAt(cells, dx + word.col, word.text)) continue;
    out.push({ kind: word.kind, text: word.text, row: y, col: x, width: word.width, source, ...(word.meta ? { meta: word.meta } : {}) });
  }
}

/** What a Markdown's words are named by the message it is in; "markdown" outside these. */
export const MARKDOWN = "markdown";
const sourceOf = (component: object): string | undefined =>
  component instanceof AssistantMessageComponent
    ? "reply"
    : component instanceof UserMessageComponent
      ? "your message"
      : component instanceof CompactionSummaryMessageComponent
        ? "compaction summary"
        : undefined;

/**
 * The tagged views in `component` (on row `row` of the surface) and in what it holds, a few levels
 * down: a Container's children each on the row it drew them at, a MouseRegion's child, and a child
 * drawn its own way found by its rows (pi's ToolExecutionComponent puts a blank line first).
 */
function walk(component: unknown, row: number, surface: Surface, out: WordTag[], drawnLines?: readonly string[], under?: string, depth = 0): void {
  if (!component || typeof component !== "object" || depth > 8) return;
  under = sourceOf(component) ?? under;
  const entry = wordsOf(component);
  if (entry) placeView(entry, drawnLines ?? entry.lines, row, surface, out, under);
  if (component instanceof MouseRegion) walk(Reflect.get(component, "child"), row, surface, out, drawnLines, under, depth + 1);
  const children = Reflect.get(component, "children");
  if (!Array.isArray(children)) return;
  const drawn = childLinesOf(component);
  let at = row;
  children.forEach((child, i) => {
    if (drawn && drawn.children[i] === child) {
      walk(child, at, surface, out, drawn.parts[i], under, depth + 1);
      at += drawn.parts[i].length;
      return;
    }
    const own = childLinesOf(child)?.lines ?? (child && typeof child === "object" ? registry.views.get(child)?.lines : undefined);
    const found = own?.length ? findRows(surface.lines, own, at) : undefined;
    walk(child, found ?? at, surface, out, found === undefined ? undefined : own, under, depth + 1);
    if (found !== undefined && own) at = found + own.length;
  });
}

/**
 * Every box of pi's last layout that draws rows, as the screen shows them now. Returns false when the
 * layout is a frame behind what its components drew since (pi keeps a frame's layout only once the
 * frame is out, and a screen layer draws inside the frame): a box whose rows changed in number, or a
 * transcript whose height changed, puts every box after it elsewhere.
 */
function surfaces(box: LayoutBox, out: { component: unknown; surface: Surface }[]): boolean {
  if (box.scrollView instanceof ScrollView) {
    if (box.scrollView.viewportHeight !== box.rect.height) return false;
    // The transcript: its rows from the live document and its live scroll offset, so a scroll moves the tags in the same frame.
    const document = box.scrollView.children[0];
    const lines = childLinesOf(document)?.lines ?? box.children[0]?.lines;
    if (lines) out.push({ component: document, surface: { lines, x: box.rect.x, y: box.rect.y - box.scrollView.scrollTop, clip: box.clip, right: Math.min(box.clip.x + box.clip.width, box.rect.x + box.rect.width - 1) } });
    return true;
  }
  if (box.lines) {
    const lines = childLinesOf(box.component)?.lines ?? box.lines;
    if (lines.length !== box.lines.length) return false;
    out.push({ component: box.component, surface: { lines, x: box.rect.x, y: box.rect.y - (box.lineOffset ?? 0), clip: box.clip, right: box.clip.x + box.clip.width } });
    return true;
  }
  return (box.children ?? []).every((child) => surfaces(child, out));
}

/** Whether this pi-tui's Container keeps child lines the map reads: one probe, when the module loads. */
const readsChildLines = (() => {
  // A child and a nested Container: every kind of entry pi-tui gives is read once here.
  const probe = new Container();
  probe.addChild({ render: () => [""], invalidate() {} });
  probe.addChild(new Container());
  probe.render(1);
  return childLinesOf(probe) !== undefined;
})();

/** Why wordTargets finds nothing on pi's screen now, or undefined when it reads it. */
export function wordMapUnavailable(): string | undefined {
  const host = registry.host;
  if (!host) return "pi-tatui has not started a session yet";
  if (host.mode !== "fullscreen") return "pi is not on its full screen";
  if (!("currentLayout" in host)) return "pi has no TuiAltScreen.currentLayout";
  if (!Reflect.get(host, "currentLayout")) return "pi has not drawn its full screen yet";
  if (!readsChildLines) return "pi's Container.childLines has a shape the word map does not read";
  return undefined;
}

/** Whether the last wordTargets() call found pi's layout a frame behind and placed nothing. */
let behind = false;
export const wordMapBehind = (): boolean => behind;

/**
 * The tagged words on pi's screen now, top to bottom and left to right: each with its screen row and
 * column, its text exactly as the cells there show it. `filter` keeps a kind, some kinds, or what a
 * test passes. Empty when pi is not on its full screen (wordMapUnavailable says why).
 */
export function wordTargets(filter?: WordFilter): WordTag[] {
  const host = registry.host;
  behind = false;
  if (!host || wordMapUnavailable()) return [];
  const { columns, rows } = host.terminal;
  const frame = Reflect.get(host, "currentLayout") as { root: LayoutBox };
  const found: { component: unknown; surface: Surface }[] = [];
  // A layout a frame behind places nothing: no tag stands where its word is not.
  behind = !surfaces(frame.root, found);
  if (behind) return [];
  const drawn: WordTag[] = [];
  for (const { component, surface } of found) walk(component, 0, surface, drawn, surface.lines);
  // pi's own words under a toast or a label are hidden: they are not targets.
  const out = drawn.filter((tag) => !underLayer(tag));
  for (const words of registry.screens) {
    try {
      out.push(...words(columns, rows));
    } catch {
      // A layer's broken words are its own: the others still count.
    }
  }
  return out.filter((tag) => keepTag(tag, filter)).sort((a, b) => a.row - b.row || a.col - b.col);
}

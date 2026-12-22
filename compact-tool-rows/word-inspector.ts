// /tatui-words: the word map shown. Every tagged word on pi's screen is drawn again in place,
// underlined in its kind's colour, on one still screen layer; a legend on the top row names each kind
// in its colour with its count. Esc or the command again closes it. The marks are read again on
// every frame pi draws (the layer's redrawKey), so a scroll keeps them on their words. Without the
// screen layer (the overlays plugin off, safe mode) or off pi's full screen, the command prints the
// kinds and their counts instead.
import type { ExtensionAPI, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type ScreenLayerHandle, layerRegistry, screenLayer, screenLayerAvailable } from "./chat-animation/screen-layer.ts";
import type { Stage } from "./chat-animation/stage.ts";
import { pluginEnabled } from "./plugins.ts";
import { inputBoxNote, WORD_MAP_PLUGIN } from "./word-map.ts";
import { KIND_TOKENS, type WordTag, countsText, kindCounts } from "./word-tags-format.ts";
import { marksWords, wordMapBehind, wordMapUnavailable, wordTargets } from "./word-tags.ts";

/** Above toasts (10) and the scrollbar map (10), under the map's hover label (50). */
const MARKS_Z = 40;
const LEGEND_Z = 41;

type Inspector = { marks: ScreenLayerHandle; legend: ScreenLayerHandle; stopKeys: () => void };
let open: Inspector | undefined;
/** The tags the marks were last drawn from, read in redrawKey: one read a frame. */
let shown: WordTag[] = [];
let lastKey = "";
/** Whether the last frame found pi's layout a step behind. */
let wasBehind = false;
/** The one more frame a moved word asks pi for, until it runs. */
let again: ReturnType<typeof setTimeout> | undefined;

function drawMarks(stage: Stage, _now: number, theme: Theme): void {
  const ink = stage.layer();
  for (const tag of shown) ink.put(tag.col, tag.row, tag.text, { fg: theme.colors[KIND_TOKENS[tag.kind]], underline: true });
}
// The marks draw over the words they mark: they never hide one from the map.
marksWords(drawMarks);

/** The tags now, and a key that changes when any moves; a change asks pi for one more frame. */
function marksKey(): string {
  shown = wordTargets();
  const key = shown.map((tag) => `${tag.kind}:${tag.row}:${tag.col}:${tag.text}`).join("|");
  // pi's layout is read from the frame before: a frame whose words moved is drawn once more.
  // A layout a step behind places nothing, which can look like no change: ask once more, once per run of such frames.
  const stale = wordMapBehind();
  if ((key !== lastKey || (stale && !wasBehind)) && !again) {
    again = setTimeout(() => {
      again = undefined;
      layerRegistry().requestRender?.();
    }, 0);
  }
  lastKey = key;
  wasBehind = stale;
  return key;
}

/** The legend on the screen's top row: each kind present, in its colour, with its count. */
function drawLegend(stage: Stage, _now: number, theme: Theme): void {
  const ink = stage.layer();
  const bg = theme.colors.selectedBg;
  ink.put(0, 0, " ".repeat(stage.columns), { bg });
  let x = ink.put(1, 0, "words", { fg: theme.colors.text, bg, bold: true });
  const counts = kindCounts(shown);
  for (const { kind, count } of counts) {
    const label = ` ${kind} ${count}`;
    if (x + 2 + visibleWidth(label) > stage.columns - 6) break;
    x = ink.put(x + 2, 0, "━", { fg: theme.colors[KIND_TOKENS[kind]], bg });
    x = ink.put(x, 0, label, { fg: theme.colors.muted, bg });
  }
  if (!counts.length) x = ink.put(x + 2, 0, truncateToWidth("none on screen", Math.max(0, stage.columns - x - 8), "…"), { fg: theme.colors.dim, bg });
  if (stage.columns - x > 6) ink.put(stage.columns - 5, 0, "esc", { fg: theme.colors.dim, bg });
}

/** Take the inspector off the screen. */
export function closeWordInspector(): void {
  if (!open) return;
  open.stopKeys();
  open.marks.remove();
  open.legend.remove();
  open = undefined;
  shown = [];
  lastKey = "";
  wasBehind = false;
  clearTimeout(again);
  again = undefined;
}

/** Whether /tatui-words is on screen now. */
export const wordInspectorOpen = (): boolean => open !== undefined;

/** /tatui-words: open the inspector, close it when it is open, or print the counts when it cannot draw. */
export function toggleWordInspector(ui: ExtensionUIContext): void {
  if (open) return closeWordInspector();
  const why = wordMapUnavailable() ?? (screenLayerAvailable() ? undefined : "no screen layer (see /tatui-status: screen fx)");
  if (why) {
    // Off the full screen there are no positions; with them and no layer, the counts still say what is there.
    const unplaced = wordMapUnavailable();
    ui.notify(unplaced ? `words: none placed (${unplaced})` : `words: ${countsText(wordTargets())} (not drawn: ${why})`, "info");
    return;
  }
  // A layer stopped by the patch or the session's end takes the other with it.
  const closeOnStop = () => closeWordInspector();
  const marks = screenLayer({ anchor: { at: "screen" }, z: MARKS_Z, redrawKey: marksKey, draw: drawMarks, onStop: closeOnStop });
  const legend = screenLayer({ anchor: { at: "row", row: 0, columns: 10_000, side: "left" }, z: LEGEND_Z, redrawKey: () => lastKey, draw: drawLegend, onStop: closeOnStop });
  const stopKeys = ui.onTerminalInput((data) => {
    if (!matchesKey(data, "escape")) return undefined;
    closeWordInspector();
    return { consume: true };
  });
  open = { marks, legend, stopKeys };
  const note = inputBoxNote();
  if (note) ui.notify(`words: the input box has no tags (${note})`, "info");
}

export function registerWordInspector(pi: ExtensionAPI): void {
  if (!pluginEnabled(WORD_MAP_PLUGIN.name)) return;
  pi.registerCommand("tatui-words", {
    description: "Show the words on screen an effect can take, marked by kind; esc closes",
    handler: async (_args, ctx) => toggleWordInspector(ctx.ui),
  });
  pi.on("session_shutdown", () => closeWordInspector());
}

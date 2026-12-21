// pi-tatui/draw: the drawing kit for pi extension authors. Everything here draws with pi's theme
// colours, fits any width from 8 columns, runs on pi-tatui's shared frame clock and holds still once
// it has played. Examples: examples/draw/ in the repository. For instance, with chatAnimation taken
// from "pi-tatui/draw":
//   chatAnimation(pi, { kind: "card", title: "Release 1.4", rows: [{ label: "Tests", value: "412 passed" }], celebrate: true });

/** Animations as transcript entries, and the component that draws one (for a tool's result row). */
export { CHAT_ANIMATION_ENTRY, FOLD_AFTER_MS, type Playback, animationView, chatAnimation } from "./compact-tool-rows/chat-animation/entry.ts";
/** Specs: what each kind takes, and the check that refuses a bad one with one sentence per field. */
export {
  type CardSpec,
  type ChatAnimationSpec,
  COLOR_TOKENS,
  type ColorToken,
  type DashboardSpec,
  KINDS,
  type KpiSpec,
  type SegmentsSpec,
  validateSpec,
} from "./compact-tool-rows/chat-animation/spec.ts";
/** A spec's rows at a moment, how long it plays, and what it shows in words. */
export { describeAnimation, drawAnimation, playMs } from "./compact-tool-rows/chat-animation/draw.ts";
/** A grid of see-through layers, flattened once into rows pi prints. */
export { type Ink, Layer, Stage } from "./compact-tool-rows/chat-animation/stage.ts";
/** Named clips from 0 to 1, in sequence, in parallel or staggered; every clip is exactly 1 at the end. */
export { type Progress, type Timeline, clip, easeOut, parallel, sequence, spring, springTo, stagger } from "./compact-tool-rows/chat-animation/timeline.ts";
/** Seeded confetti on Stage layers (quadrant paper and braille specks); none from CONFETTI_MS on. */
export {
  CONFETTI_MS,
  type Dot,
  type Pixel,
  confettiDots,
  confettiLayers,
  confettiPixels,
  drawConfetti,
  fxLayer,
  pixelLayer,
} from "./compact-tool-rows/chat-animation/particles.ts";
/** Dashboard primitives: panels with titled rules, a ranked table, a shaded area chart, a full-width bar. */
export {
  type BarData,
  type Box,
  type ChartData,
  type TableData,
  type TableRow,
  areaChart,
  brailleSpark,
  fullBar,
  panelFrame,
  splitGrid,
  tableSpark,
} from "./compact-tool-rows/chat-animation/dashboard.ts";
/** A persistent widget above the editor, drawn on a Stage, on the frame clock only while it moves. */
export { type TuiWidget, type TuiWidgetSpec, tuiWidget } from "./compact-tool-rows/chat-animation/tui-widget.ts";
/** Cells over pi's whole screen (a corner, a row, the scrollbar column), see-through, clickable, on the frame clock only while they move. */
export {
  type LayerClick,
  type ScreenAnchor,
  type ScreenBox,
  type ScreenLayerHandle,
  type ScreenLayerSpec,
  anchorBox,
  screenLayer,
  screenLayerAvailable,
} from "./compact-tool-rows/chat-animation/screen-layer.ts";
/** A toast at the top right of pi's screen: slides in, holds 4 s, fades out, closes on a click on its ✕. False when no screen layer can draw it. */
export { toast } from "./compact-tool-rows/toasts.ts";
export type { ToastSpec, ToastTone } from "./compact-tool-rows/toast-format.ts";
/** The words on pi's screen an effect can take (paths, commands, agents, inline code…), each with its screen cells; and how a view of yours tags its own. */
export { tagWords, wordMapUnavailable, wordTargets } from "./compact-tool-rows/word-tags.ts";
export { WORD_KINDS, type WordFilter, type WordHint, type WordKind, type WordTag } from "./compact-tool-rows/word-tags-format.ts";
/** The shared frame clock: one timer for every animation, stopped when nothing plays. */
export { FRAME_MS, runFrames, stopFrames } from "./tui-bridge/frame-clock.ts";
/** The user's motion setting, "full", "reduced" or "off": draw a still frame under reduced or off. */
export { type Motion, currentMotion } from "./tui-bridge/frame-clock.ts";
export { type ToolRowCall, type ToolRowDrawer, registerToolRow } from "./compact-tool-rows/tool-rows.ts"; // A compact tool row an extension draws.
/** A switch in /tatui-setup's plugin list for an extension's own part, and whether the user left it on. */
export { pluginEnabled, registerPlugin } from "./compact-tool-rows/plugins.ts";
/** Styled glyphs to one row in pi's colour mode, its styles reset at the end. */
export { type Glyph, glyphsToLine } from "./tui-bridge/line.ts";

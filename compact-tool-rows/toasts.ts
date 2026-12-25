// Toasts: cards at the top right of pi's screen, newest on top, at most three and a "+N" line for
// the rest. Each slides in, holds, fades out and goes; a click on its ✕ closes it at once. They
// draw on one screen layer (chat-animation/screen-layer.ts), so without the "screen fx" patch (the
// overlays plugin off, safe mode, a patch pi refused) none draws: the transcript's own lines (finish
// lines, the tree, tool rows) already say what happened.
//
// The layer runs on the frame clock only while a card slides or fades. Between those times it holds
// still, and one timer wakes it at the next change.
import { homedir } from "node:os";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { withoutControlCodes } from "./control-codes.ts";
import { currentMotion } from "../tui-bridge/frame-clock.ts";
import { type ScreenLayerHandle, screenLayer, screenLayerAvailable } from "./chat-animation/screen-layer.ts";
import type { Stage } from "./chat-animation/stage.ts";
import { easeOut } from "./chat-animation/timeline.ts";
import { blend, truncatePlain } from "./drawing.ts";
import { callColumns } from "./format.ts";
import { pluginEnabled } from "./plugins.ts";
import { settingsObject } from "./settings-picker-format.ts";
import { anchorBox } from "./chat-animation/screen-layer.ts";
import { type ToastWord, finishToastWords } from "./word-hints.ts";
import { tagScreenWords } from "./word-tags.ts";
import { type WordTag, findHints } from "./word-tags-format.ts";
import type { FinishRecord } from "./subagent-finish.ts";
import type { AgentState } from "./subagent-format.ts";
import { settingsText } from "./themes.ts";
import {
  CARD_COLUMNS,
  CARD_GAP,
  CARD_ROWS,
  HOLD_MS,
  KEEP_BOTTOM,
  MAX_SHOWN,
  QUESTION_HOLD_MS,
  SLOW_TOOL_MS,
  TONE_GLYPHS,
  TONE_TOKENS,
  TOAST_EVENTS,
  type ToastEvent,
  type ToastSpec,
  finishToast,
  lifeMs,
  questionToast,
  toastBoundaries,
  toastEventOn,
  toastMoving,
  toastPhase,
  toolFailedToast,
  workflowToast,
} from "./toast-format.ts";

type Toast = ToastSpec & { id: number; bornAt: number; holdMs: number; words?: readonly ToastWord[] };
/** Where a card's ✕ was last drawn, in the layer's box, for clicks. */
type CloseMark = { id: number; x: number; y: number };

/** On globalThis: an extension's copy of this module (through pi-tatui/draw) stacks its toasts with pi-tatui's. */
type Registry = {
  toasts: Toast[];
  seq: number;
  layer?: ScreenLayerHandle;
  wake?: ReturnType<typeof setTimeout>;
  marks: CloseMark[];
  /**
   * The cards at rest the stack last drew, for the word map: each card's words, the title and text
   * it showed and its top row in the layer's box. Their columns are found only when the map asks.
   */
  resting?: { words: readonly ToastWord[]; title: string; text: string; top: number }[];
  tagged?: boolean;
};
const REGISTRY = Symbol.for("pi-tatui.toasts");
const registry: Registry = ((globalThis as Record<symbol, Registry | undefined>)[REGISTRY] ??= { toasts: [], seq: 0, marks: [] });

/** The toasts on screen now, newest first, for the check. */
export function liveToasts(): readonly Readonly<Toast>[] {
  return registry.toasts;
}

/** The layer's box: the screen's right side under row 0; the draw cuts the bottom rows off. */
const ANCHOR = { at: "top-right", columns: CARD_COLUMNS, rows: 10_000, inset: { x: 1, y: 1 } } as const;

/** Draw the stack at `now`: cards from the top, newest first, then "+N". */
function drawStack(stage: Stage, now: number, theme: Theme): void {
  // The box reaches the screen's last row, so the screen has stage.rows + the inset rows.
  const rows = stage.rows - KEEP_BOTTOM;
  const width = stage.columns;
  const still = currentMotion() !== "full";
  const layer = stage.layer();
  const bg = theme.colors.selectedBg;
  const marks: CloseMark[] = [];
  const resting: NonNullable<Registry["resting"]> = [];
  const shown = registry.toasts.slice(0, MAX_SHOWN);
  shown.forEach((toast, index) => {
    const top = index * (CARD_ROWS + CARD_GAP);
    const phase = toastPhase(now - toast.bornAt, toast.holdMs);
    if (!phase || top >= rows) return;
    const slid = still ? 1 : easeOut(phase.slid);
    const ink = still ? 1 : phase.ink;
    const shift = Math.round((1 - slid) * width);
    const fade = (token: "text" | "muted" | "dim" | "accent" | "success" | "warning" | "error") => blend(theme.colors[token], bg, 1 - ink);
    const tone = toast.tone ?? "info";
    const edge = { fg: fade(TONE_TOKENS[tone]), bg };
    // ▌ ✓ title                ✕
    // ▌   text
    const close = width >= 8 ? 2 : 0;
    const room = Math.max(0, width - 4 - close);
    // Plain text: Layer.put writes each character to a cell, so a style code would show as text.
    const title = truncatePlain(toast.title, room);
    const text = truncatePlain(toast.text ?? "", room);
    const pad = (shown: string) => " ".repeat(Math.max(0, room - visibleWidth(shown)));
    layer.put(shift, top, "▌", edge);
    layer.put(shift + 1, top, ` ${TONE_GLYPHS[tone]} `, { ...edge, bold: true });
    layer.put(shift + 4, top, title, { fg: fade("text"), bg, bold: true });
    layer.put(shift + 4 + visibleWidth(title), top, pad(title) + (close ? "✕ " : ""), { fg: fade("muted"), bg });
    if (close && shift === 0) marks.push({ id: toast.id, x: width - 2, y: top });
    // A card at rest gives the word map its words; a sliding one is not where it will stay.
    if (shift === 0 && toast.words) resting.push({ words: toast.words, title, text: top + 1 < rows ? text : "", top });
    if (top + 1 >= rows) return;
    layer.put(shift, top + 1, "▌", edge);
    layer.put(shift + 1, top + 1, `   ${text}${pad(text)}${" ".repeat(close)}`, { fg: fade("muted"), bg });
  });
  const more = registry.toasts.length - shown.length;
  const moreRow = shown.length * (CARD_ROWS + CARD_GAP);
  if (more > 0 && moreRow < rows) {
    const label = truncatePlain(` +${more} more `, width);
    layer.put(width - visibleWidth(label), moreRow, label, { fg: theme.colors.dim, bg });
  }
  registry.marks = marks;
  registry.resting = resting;
}

/** The toasts' words on a `columns` x `rows` screen, for the word map. */
function screenWords(columns: number, rows: number): WordTag[] {
  const box = registry.layer?.active ? anchorBox(ANCHOR, columns, rows) : undefined;
  if (!box) return [];
  return (registry.resting ?? []).flatMap(({ words, title, text, top }) =>
    findHints([title, text], words).map((word) => ({
      kind: word.kind,
      text: word.text,
      row: box.y + top + word.row,
      col: box.x + 4 + word.col,
      width: word.width,
      source: "toast",
      ...(word.meta ? { meta: word.meta } : {}),
    })),
  );
}

/**
 * Bring the layer in line with the toasts at `now`: drop the ones gone, take the layer off when none
 * is left, run the frame clock while one slides or fades, and set the timer for the next change.
 */
function sync(now = Date.now()): void {
  clearTimeout(registry.wake);
  registry.wake = undefined;
  registry.toasts = registry.toasts.filter((toast) => now < toast.bornAt + lifeMs(toast.holdMs));
  if (!registry.toasts.length) {
    registry.layer?.remove();
    registry.layer = undefined;
    registry.marks = [];
    return;
  }
  const moving = currentMotion() === "full" ? registry.toasts.filter((toast) => toastMoving(toast.bornAt, toast.holdMs, now)) : [];
  // Until the first change after now that is not a moving card's: those the frames draw.
  const changes = registry.toasts.flatMap((toast) => toastBoundaries(toast.bornAt, toast.holdMs)).filter((at) => at > now);
  const movesUntil = moving.length ? Math.min(...moving.flatMap((toast) => toastBoundaries(toast.bornAt, toast.holdMs).filter((at) => at > now))) : undefined;
  if (registry.layer?.active) registry.layer.update({ movesUntil });
  else {
    registry.layer = screenLayer({
      anchor: ANCHOR,
      z: 10,
      movesUntil,
      draw: drawStack,
      onClick: ({ x, y }) => {
        const mark = registry.marks.find((at) => at.x === x && at.y === y);
        // Off the ✕, the press is pi's: a drag from a card selects the text under it.
        if (!mark) return false;
        closeToast(mark.id);
      },
      onStop: () => {
        // The patch fell back or the session ended: the toasts go with the layer.
        clearTimeout(registry.wake);
        registry.toasts = [];
        registry.marks = [];
        registry.layer = undefined;
      },
    });
  }
  const next = Math.min(...changes);
  if (Number.isFinite(next)) {
    registry.wake = setTimeout(() => sync(), Math.max(0, next - now));
    registry.wake.unref?.();
  }
}

function closeToast(id: number): void {
  registry.toasts = registry.toasts.filter((toast) => toast.id !== id);
  sync();
}

/** `text` as a card's row holds it: no control codes, and a space for each tab and line break. */
const oneLine = (text: string) => withoutControlCodes(text).replace(/\s*[\t\n]\s*/g, " ");

/** Show a toast that holds `holdMs`; false when the screen layer cannot draw it. */
function raise(spec: ToastSpec, holdMs: number, words?: readonly ToastWord[]): boolean {
  if (!screenLayerAvailable()) return false;
  const { tone } = spec;
  const title = oneLine(spec.title);
  const text = spec.text && oneLine(spec.text);
  if (!registry.tagged) registry.tagged = !!tagScreenWords(screenWords);
  registry.toasts.unshift({ title, text, tone, id: registry.seq++, bornAt: Date.now(), holdMs, words });
  sync();
  return registry.layer?.active === true;
}

/**
 * Show a toast at the top right of pi's screen: a glyph by `tone`, `title` and one line of `text`.
 * It slides in, holds 4 s, fades out; a click on its ✕ closes it. Returns false when pi-tatui's
 * screen layer is not available (the overlays plugin off, safe mode): show your own notice then.
 */
export function toast(spec: ToastSpec): boolean {
  return raise(spec, HOLD_MS);
}

/** Take every toast off now: the session is ending. */
export function clearToasts(): void {
  registry.toasts = [];
  sync();
}

/** Which of pi-tatui's events raise a toast, read when it loads; none while the toasts plugin is off. */
let events: Set<ToastEvent> = new Set();

const on = (event: ToastEvent) => events.has(event);

/** A subagent call seen to end. */
export function toastFinished(record: FinishRecord): void {
  if (on("callFinished")) raise(finishToast(record), HOLD_MS, finishToastWords(record));
}

/** A subagent call seen to start asking. */
export function toastQuestion(key: string, agent: string | undefined, question: string): void {
  if (on("question")) raise(questionToast(key, agent, question), QUESTION_HOLD_MS, [{ kind: "agent", text: key, row: 0, meta: { key } }, { kind: "agent", text: agent ?? "command", row: 0, meta: { key } }]);
}

/** A workflow seen to end. */
export function toastWorkflowEnded(name: string, states: AgentState[], ranMs: number | undefined): void {
  if (on("workflowEnded")) raise(workflowToast(name, states, ranMs), HOLD_MS);
}

/** /tatui-status's line on toasts. */
export function toastStatusLine(): string {
  if (!pluginEnabled("toasts")) return `toasts: off ("plugins.toasts": false)`;
  if (!screenLayerAvailable()) return "toasts: not drawn (no screen layer: see screen fx); the transcript lines show the events";
  const off = (Object.keys(TOAST_EVENTS) as ToastEvent[]).filter((event) => !events.has(event));
  return `toasts: on${off.length ? `, off: ${off.join(", ")}` : ""}`;
}

/** Read the switches and raise a toast when a tool call fails after a long run. pi-tatui calls this once. */
export function registerToasts(pi: ExtensionAPI): void {
  const settings = settingsObject(settingsText()) ?? {};
  events = new Set(pluginEnabled("toasts") ? (Object.keys(TOAST_EVENTS) as ToastEvent[]).filter((event) => toastEventOn(settings, event)) : []);
  const started = new Map<string, { toolName: string; args: Record<string, unknown>; at: number }>();
  pi.on("tool_execution_start", (event) => {
    if ((event as { parentToolCallId?: string }).parentToolCallId) return;
    started.set(event.toolCallId, { toolName: event.toolName, args: (event.args ?? {}) as Record<string, unknown>, at: Date.now() });
  });
  pi.on("tool_execution_end", (event, ctx) => {
    const start = started.get(event.toolCallId);
    started.delete(event.toolCallId);
    if (!start || !event.isError || !on("toolFailed")) return;
    const ranMs = Date.now() - start.at;
    if (ranMs <= SLOW_TOOL_MS) return;
    // A command as it was typed; a row's summary names only its verb.
    const { summary, location } = callColumns(start.toolName, start.args, ctx.cwd ?? "", homedir());
    const command = typeof start.args.command === "string" ? start.args.command.trim() : "";
    raise(toolFailedToast(start.toolName, command || [summary, location].filter(Boolean).join(" "), ranMs), HOLD_MS);
  });
  pi.on("session_shutdown", () => {
    started.clear();
    clearToasts();
  });
}

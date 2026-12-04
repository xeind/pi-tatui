// A bar down the left edge of every user message in the accent colour (settling toward border
// once the turn ends), so prompts stand out in the transcript. The message is also drawn compact:
// without the blank row pi puts above and below its text, so a one-line prompt takes one row.
//
// Pi has no hook for how a user message is drawn, so this wraps the render method of its exported
// UserMessageComponent and puts the bar before each line, at the cost of the right padding
// column. If a pi release
// changes that component, the bar is skipped and messages draw as pi draws them.
import { UserMessageComponent } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { TruncatedText, sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { blend, emphasisColor, rowTheme } from "./compact-tool-rows/drawing.ts";
import { FRAME_MS, historyIsStill, runFrames, setScreenModeSource, setScreenSource, stopFrames } from "./compact-tool-rows/frame-clock.ts";
import {
  BAR_SETTLE_MS,
  PROMPT_CLAMP_LINES,
  SEND_FADE_MS,
  barSettleAmount,
  clampPromptRows,
  dropPaddingRows,
  matchQueuedKey,
  overflowChipText,
  queuedLine,
  sendFadeAmount,
} from "./compact-tool-rows/message-format.ts";

const BAR = "▌";
/** Pi's own render method, kept on the prototype so a reload wraps it once, not twice. */
const ORIGINAL = Symbol.for("user-message-bar:original-render");
/** Shell-integration marks pi puts before the first and last line; they stay at the line start. */
const ZONE_MARKS = /^(?:\x1b\]133;[A-C]\x07)+/;
/** The bar of a follow-up message that waits its turn: dashed, so it differs from a sent message by shape. */
const QUEUED_BAR = "╎";
const QUEUED_PULSE_MS = 1_800;
const QUEUED_ORIGINAL =Symbol.for("user-message-bar:original-queued-render");
const STYLE_CODES =/\x1b\[[0-9;:]*m/g;
const WIDGET = "user-message-fade";
/** A message first drawn within this long after the user pressed Enter is the one they sent. */
const SENT_WINDOW_MS = 1_500;

type Render = (this: { outputPad?: number }, width: number) => readonly string[];

function colorKey(color: Color | undefined): string {
  if (!color) return "";
  if (color.kind === "indexed") return `i:${color.index}`;
  if (color.kind === "rgb") return `r:${color.r},${color.g},${color.b}`;
  return `o:${color.l},${color.c},${color.h}`;
}

export default function (pi: ExtensionAPI) {
  const prototype = UserMessageComponent?.prototype as unknown as Record<PropertyKey, unknown> | undefined;
  if (typeof prototype?.render !== "function") return;
  const original = (prototype[ORIGINAL] ?? prototype.render) as Render;
  prototype[ORIGINAL] = original;

  const owner = {};
  let ui: ExtensionContext["ui"] | undefined;
  const drawn = new WeakMap<readonly string[], { paletteKey: string; settled: boolean; expanded: boolean; lines: string[] }>();
  /** When each message's fade began; 0 for a message that does not fade. */
  const firstDrawn = new WeakMap<object, number>();
  /** When each message's turn ended (1 for history messages already settled; undefined while active). */
  const completedAt = new WeakMap<object, number>();
  let activeMessage: object | undefined;
  let expandAllPrompts = true;
  let sentAt = 0;
  let requestRender: (() => void) | undefined;
  let fadeEnds = 0;

  /** When a waiting message was last drawn: its bar pulses, and the message that replaces it fades in. */
  let queuedDrawnAt = 0;

  /** Redraw every frame for the next `ms`: until a fade is over, or while a waiting message stays on screen. */
  const keepDrawing = (ms: number) => {
    fadeEnds = Math.max(fadeEnds, Date.now() + ms);
    runFrames(owner, (at) => {
      requestRender?.();
      return at <= fadeEnds;
    });
  };

  const wrapper = function (this: { outputPad?: number }, width: number): readonly string[] {
    const lines = original.call(this, width);
    const theme = ui?.theme && rowTheme(ui.theme);
    if (!theme || lines.length === 0 || (this.outputPad ?? 0) < 1) return lines;
    const now = Date.now();
    // A message first drawn just after the user sent one is that message: it fades in and stays active.
    // Older ones, drawn from history (or rebuilt while a follow-up waits), start already settled.
    if (!firstDrawn.has(this)) {
      let justSent = false;
      if (now - sentAt < SENT_WINDOW_MS) {
        justSent = true;
        sentAt = 0;
      } else if (now - queuedDrawnAt < SENT_WINDOW_MS) {
        const matched = matchQueuedKey(lines, queuedRows.keys());
        if (matched) {
          justSent = true;
          queuedRows.delete(matched);
        }
      }
      firstDrawn.set(this, justSent ? now : 0);
      if (justSent) {
        if (activeMessage && activeMessage !== this && !completedAt.has(activeMessage)) {
          completedAt.set(activeMessage, now);
          keepDrawing(BAR_SETTLE_MS + 2 * FRAME_MS);
        }
        activeMessage = this;
      } else {
        completedAt.set(this, 1);
      }
    }
    const amount = sendFadeAmount(now - (firstDrawn.get(this) ?? 0));
    const fading = amount < 1;
    const endedAt = completedAt.get(this);
    // Where history must stay still, the bar takes its resting colour from the start: it never changes after the send fade.
    const still = historyIsStill();
    const settle = still ? 1 : endedAt === undefined ? 0 : endedAt === 1 ? 1 : barSettleAmount(now - endedAt);
    const settling = !still && endedAt !== undefined && endedAt !== 1 && settle < 1;
    const { accent, border, userMessageBg, userMessageText, dim } = theme.colors;
    const paletteKey = `${colorKey(accent)}|${colorKey(border)}|${colorKey(userMessageBg)}|${colorKey(userMessageText)}|${colorKey(dim)}`;
    const cached = drawn.get(lines);
    if (
      !fading &&
      !settling &&
      cached &&
      cached.paletteKey === paletteKey &&
      cached.settled === (settle >= 1) &&
      cached.expanded === expandAllPrompts
    ) {
      return cached.lines;
    }
    const activeColor = theme.colors.accent;
    const restingColor = blend(theme.colors.border, activeColor, 0.35, "srgb");
    const color = settle > 0 ? blend(activeColor, restingColor, settle, "srgb") : activeColor;
    const unpadded = dropPaddingRows(lines);
    const { rows, hidden } = expandAllPrompts ? { rows: unpadded, hidden: 0 } : clampPromptRows(unpadded, PROMPT_CLAMP_LINES);
    const chip = overflowChipText(hidden);

    const barred = rows.map((line, index) => {
      const bar = theme.style(BAR, {
        fg: fading ? blend(emphasisColor(theme), color, amount) : color,
        bg: "userMessageBg",
        bold: fading && amount < 0.5,
      });
      const marks = ZONE_MARKS.exec(line)?.[0] ?? "";
      const rest = line.slice(marks.length);
      const isLastWithChip = chip !== "" && index === rows.length - 1;
      const chipPad = isLastWithChip ? ` ${chip} ` : "";
      const bodyLimit = Math.max(4, width - 1 - chipPad.length);
      const rawBody = visibleWidth(rest) > bodyLimit ? sliceByColumn(rest, 0, bodyLimit) : rest;

      if (fading) {
        const plainText = rawBody.replace(STYLE_CODES, "");
        const textColor = blend(theme.colors.userMessageBg, theme.colors.userMessageText, amount, "srgb");
        const body = theme.style(plainText, { fg: textColor, bg: "userMessageBg" });
        if (!isLastWithChip) return marks + bar + body;
        const padSpaces = Math.max(0, bodyLimit - visibleWidth(plainText));
        const fillGap = padSpaces > 0 ? theme.style(" ".repeat(padSpaces), { fg: theme.colors.dim, bg: "userMessageBg" }) : "";
        const chipStyled = theme.style(chipPad, { fg: theme.colors.dim, bg: "userMessageBg" });
        return marks + bar + body + fillGap + chipStyled;
      }

      if (isLastWithChip) {
        const padSpaces = Math.max(0, bodyLimit - visibleWidth(rawBody));
        const fillGap = padSpaces > 0 ? theme.style(" ".repeat(padSpaces), { fg: theme.colors.dim, bg: "userMessageBg" }) : "";
        const chipStyled = theme.style(chipPad, { fg: theme.colors.dim, bg: "userMessageBg" });
        return marks + truncateToWidth(`${bar}${rawBody}\x1b[0m${fillGap}${chipStyled}`, width, "…");
      }

      return marks + bar + rawBody;
    });
    if (fading) {
      const remaining = SEND_FADE_MS - (now - (firstDrawn.get(this) ?? now));
      keepDrawing(Math.max(FRAME_MS, remaining + FRAME_MS));
    } else if (settling && endedAt !== undefined) {
      const remaining = BAR_SETTLE_MS - (now - endedAt);
      keepDrawing(Math.max(FRAME_MS, remaining + FRAME_MS));
    } else {
      drawn.set(lines, { paletteKey, settled: settle >= 1, expanded: expandAllPrompts, lines: barred });
    }
    return barred;
  };
  prototype.render = wrapper;

  // Messages that wait for the agent. Pi draws them as dim text through TruncatedText and has no
  // hook for them, so that component's render is wrapped the same way. A steering message gets a
  // solid bar breathing from border to dim; a follow-up gets a dashed bar; each has its own tag.
  const queuedPrototype = TruncatedText?.prototype as unknown as Record<PropertyKey, unknown> | undefined;
  type QueuedRender = (this: { text?: string; paddingX?: number }, width: number) => string[];
  const queuedOriginal = (queuedPrototype?.[QUEUED_ORIGINAL] ?? queuedPrototype?.render) as QueuedRender | undefined;
  /** When each waiting row first appeared and was last drawn, by kind and text. */
  const queuedRows = new Map<string, { appearedAt: number; drawnAt: number }>();
  const queuedWrapper: QueuedRender = function (width) {
    const theme = ui?.theme && rowTheme(ui.theme);
    const queued = theme && typeof this.text === "string" ? queuedLine(this.text) : undefined;
    if (!theme || !queued) return (queuedOriginal as QueuedRender).call(this, width);
    const pad = " ".repeat(this.paddingX ?? 0);
    const now = Date.now();
    queuedDrawnAt = now;
    // The bar of a waiting message breathes, one slow cycle every QUEUED_PULSE_MS, for as long as it is on screen.
    keepDrawing(4 * FRAME_MS);
    const pulse = (Math.sin((now / QUEUED_PULSE_MS) * 2 * Math.PI) + 1) / 2;
    const { border, dim, text } = theme.colors;
    // The hint under the list is not drawn: the key it names still works.
    if (queued.kind === "hint") return [];
    // Pi rebuilds every row when the list changes, so a row is known by its kind and text, not by its component.
    const key = `${queued.kind}:${queued.body}`;
    for (const [other, row] of queuedRows) if (now - row.drawnAt > SENT_WINDOW_MS) queuedRows.delete(other);
    const row = queuedRows.get(key) ?? { appearedAt: now, drawnAt: now };
    row.drawnAt = now;
    queuedRows.set(key, row);
    // A row that just appeared lands like a sent message: its bar starts in the emphasis colour and its text rises from the fill.
    const amount = sendFadeAmount(now - row.appearedAt);
    const background = theme.colors.userMessageBg;
    const landing = (color: Color) => (amount < 1 ? blend(background, color, amount, "srgb") : color);
    // Drawn as the message it will become: bar, fill and text, with a tag after the fill that says why it waits.
    const steering = queued.kind === "steering";
    const tag = steering ? "steering " : "queued ";
    // The fill runs to the right edge, as a sent message's does, with the tag at its end: rows of any length line up.
    const room = Math.max(8, width - 2 * pad.length - 3 - tag.length);
    const cut = truncateToWidth(queued.body, room, "…");
    const body = cut + " ".repeat(Math.max(0, room - visibleWidth(cut)));
    // While it waits, the bar and the tag breathe together between border and dim/text (no status colour).
    const waiting = steering ? blend(border, dim, 0.25 + 0.75 * pulse, "srgb") : blend(border, text, 0.1 + 0.7 * pulse, "srgb");
    const bar = theme.style(steering ? BAR : QUEUED_BAR, {
      fg: amount < 1 ? blend(emphasisColor(theme), waiting, amount) : waiting,
      bg: "userMessageBg",
      bold: amount < 0.5,
    });
    const fill = theme.style(` ${body} `, { fg: landing(steering ? theme.colors.userMessageText : dim), bg: "userMessageBg" });
    const tagText = theme.style(tag, { fg: landing(waiting), bg: "userMessageBg" });
    return [truncateToWidth(pad + bar + fill + tagText, width, "…")];
  };
  if (queuedPrototype && queuedOriginal) {
    queuedPrototype[QUEUED_ORIGINAL] = queuedOriginal;
    queuedPrototype.render = queuedWrapper;
  }

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    // Pi gives an extension its redraw function only through a widget, so this one draws nothing.
    ui?.setWidget(WIDGET, (tui) => {
      requestRender = () => tui.requestRender();
      setScreenModeSource(() => (tui as { mode?: string }).mode);
      // Pi has no public way to ask which lines are in the window; these two fields of its regular-mode
      // screen say it. Without them a view counts as scrolled away and holds still.
      setScreenSource(() => {
        const screen = tui as { previousLines?: unknown; previousViewportTop?: unknown };
        return Array.isArray(screen.previousLines) && typeof screen.previousViewportTop === "number"
          ? { lines: screen.previousLines as string[], top: screen.previousViewportTop }
          : undefined;
      });
      return { render: () => [], invalidate: () => {} };
    });
  });
  pi.on("input", () => {
    sentAt = Date.now();
  });
  pi.on("agent_settled", () => {
    if (activeMessage && !completedAt.has(activeMessage)) {
      completedAt.set(activeMessage, Date.now());
      activeMessage = undefined;
      keepDrawing(BAR_SETTLE_MS + 2 * FRAME_MS);
    }
  });
  pi.registerCommand("prompt-expand", {
    description: "Toggle between 2-line clamped user prompts and full prompt text",
    handler: async (_args, ctx) => {
      expandAllPrompts = !expandAllPrompts;
      requestRender?.();
      ctx.ui.notify(expandAllPrompts ? "Showing full user prompts." : "Clamping long user prompts to 2 lines.", "info");
    },
  });
  pi.on("session_shutdown", () => {
    stopFrames(owner);
    fadeEnds = 0;
    ui?.setWidget(WIDGET, undefined);
    ui = undefined;
    requestRender = undefined;
    activeMessage = undefined;
    queuedRows.clear();
    // After a reload the newer instance's wrapper is in place; leave it.
    if (queuedPrototype?.render === queuedWrapper) {
      queuedPrototype.render = queuedOriginal;
      delete queuedPrototype[QUEUED_ORIGINAL];
    }
    if (prototype.render !== wrapper) return;
    prototype.render = original;
    delete prototype[ORIGINAL];
  });
}

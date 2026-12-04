// Hides pi's hidden-thinking placeholder ("Thinking...") both while streaming and when finished so
// collapsed thinking takes zero transcript rows and never bounces scroll height. Pressing Ctrl+T
// unhides full thinking blocks directly (pi stops emitting the placeholder label, so this wrapper
// passes them through untouched).
//
// The same wrapper gives bold text in a reply a colour of its own (see emphasis-format.ts).
//
// Pi has no hook for how an assistant message is drawn, so this wraps AssistantMessageComponent.render.
import { AssistantMessageComponent } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ThemeColor } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { indexedColor } from "@earendil-works/pi-tui";
import { COLOR_SETTINGS_PATH, rowTheme } from "./drawing.ts";
import { colorBold, parseReplyBold } from "./emphasis-format.ts";
import { stripClosedThoughtLines } from "./thought-format.ts";

/**
 * The theme token bold text in a reply is drawn in, unless `reply.bold` in compact-tool-rows.json
 * names another token or a terminal palette colour. Never a fixed colour: the theme and the
 * terminal decide what it looks like.
 * A hue sets bold apart without making it brighter; a lift toward white was hard on the eyes.
 */
const BOLD_TOKEN = "mdLink";

const ORIGINAL = Symbol.for("thinking-line:original-render");
/** Colour codes and shell-integration marks: they take no cell on screen. */
const STYLE_CODES = /\x1b\][^\x07]*\x07|\x1b\[[0-9;:]*m/g;

type Message = {
  hiddenThinkingLabel?: string;
};
type Render = (this: Message, width: number) => string[];

export function registerThinkingLine(pi: ExtensionAPI): void {
  const prototype = AssistantMessageComponent?.prototype as unknown as Record<PropertyKey, unknown> | undefined;
  if (typeof prototype?.render !== "function") return;
  const original = (prototype[ORIGINAL] ?? prototype.render) as Render;
  prototype[ORIGINAL] = original;

  /** Cached output keyed by the lines array pi returns, so repeated frames are O(1). */
  const drawnCache = new WeakMap<readonly string[], { label: string; bold: string; lines: string[] }>();

  let ui: ExtensionContext["ui"] | undefined;
  let boldFor: { theme: unknown; code: string } | undefined;
  /** `reply.bold` from the settings file, read at session start. */
  let chosenBold: string | number | undefined;
  /** The colour code that starts bold text in a reply. */
  const boldCode = (): string => {
    const theme = ui?.theme;
    if (!theme) return "";
    if (boldFor?.theme !== theme) {
      const fg = typeof chosenBold === "number" ? indexedColor(chosenBold) : ((chosenBold ?? BOLD_TOKEN) as ThemeColor);
      const styled = rowTheme(theme).style("\0", { fg });
      boldFor = { theme, code: styled.slice(0, styled.indexOf("\0")) };
    }
    return boldFor.code;
  };

  const wrapper: Render = function (width) {
    const lines = original.call(this, width);
    const label = this.hiddenThinkingLabel?.trim() ?? "";
    const bold = boldCode();
    if (!label && !bold) return lines;

    const cached = drawnCache.get(lines);
    if (cached && cached.label === label && cached.bold === bold) return cached.lines;

    const hiddenIndices = new Set<number>();
    if (label) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].replace(STYLE_CODES, "").trim() === label) hiddenIndices.add(i);
      }
    }
    const shown = hiddenIndices.size === 0 ? lines : stripClosedThoughtLines(lines, hiddenIndices);
    const result = bold ? shown.map((line) => colorBold(line, bold)) : shown;
    drawnCache.set(lines, { label, bold, lines: result });
    return result;
  };
  prototype.render = wrapper;

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    boldFor = undefined;
    try {
      chosenBold = parseReplyBold(readFileSync(COLOR_SETTINGS_PATH, "utf8"), ctx.hasUI ? Object.keys(ctx.ui.theme.colors) : []);
    } catch {
      chosenBold = undefined; // No settings file: the theme mix is used.
    }
  });
  pi.on("session_shutdown", () => {
    ui = undefined;
    if (prototype.render !== wrapper) return;
    prototype.render = original;
    delete prototype[ORIGINAL];
  });
}

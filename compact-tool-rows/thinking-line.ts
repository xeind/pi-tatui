// Hides pi's hidden-thinking placeholder ("Thinking...") both while streaming and when finished so
// collapsed thinking takes zero transcript rows and never bounces scroll height. Pressing Ctrl+T
// unhides full thinking blocks directly (pi stops emitting the placeholder label, so this wrapper
// passes them through untouched).
//
// Pi 1.5.0 and newer do the hiding through a public API: an empty label from
// ctx.ui.setHiddenThinkingLabel draws no rows at all (pi's changelog, #11402). Older pi drew blank
// rows for it, so there the wrapper removes the placeholder rows itself.
//
// The same wrapper gives bold text in a reply a colour of its own (see emphasis-format.ts). Pi has
// no hook for that, so this wraps AssistantMessageComponent.render, through the patch layer
// (pi-patches.ts): with the layer off, bold text draws as pi draws it.
import { AssistantMessageComponent, VERSION } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ThemeColor } from "@earendil-works/pi-coding-agent";
import { indexedColor } from "@earendil-works/pi-tui";
import { rowTheme } from "./drawing.ts";
import { settingsText } from "./themes.ts";
import { colorBold, parseReplyBold } from "./emphasis-format.ts";
import { patchMethod, piAtLeast, usePublicHook } from "./pi-patches.ts";
import { stripClosedThoughtLines } from "./thought-format.ts";

/**
 * The theme token bold text in a reply is drawn in, unless `reply.bold` in pi-tatui.json
 * names another token or a terminal palette colour. Never a fixed colour: the theme and the
 * terminal decide what it looks like.
 * A hue sets bold apart without making it brighter; a lift toward white was hard on the eyes.
 */
const BOLD_TOKEN = "mdLink";

const ORIGINAL = Symbol.for("thinking-line:original-render");
/** The first pi whose empty hidden-thinking label leaves no blank rows. */
const EMPTY_LABEL_SINCE = "1.5.0";
/** Colour codes and shell-integration marks: they take no cell on screen. */
const STYLE_CODES = /\x1b\][^\x07]*\x07|\x1b\[[0-9;:]*m/g;

type Message = {
  hiddenThinkingLabel?: string;
};
type Render = (this: Message, width: number) => string[];

export function registerThinkingLine(pi: ExtensionAPI): void {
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

  const wrapper = (original: Render): Render => function (width) {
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
  const patched = patchMethod<Render>("thinking line", AssistantMessageComponent?.prototype, "render", ORIGINAL, wrapper);

  pi.on("session_start", (_event, ctx) => {
    const setLabel = ctx.hasUI ? ctx.ui.setHiddenThinkingLabel : undefined;
    const available = typeof setLabel === "function" && piAtLeast(VERSION, EMPTY_LABEL_SINCE);
    // Part of the job: the patch still colours bold text.
    if (usePublicHook("thinking line", available)) ctx.ui.setHiddenThinkingLabel("");
    if (!patched) return;
    ui = ctx.hasUI ? ctx.ui : undefined;
    boldFor = undefined;
    const text = settingsText();
    // No settings file: bold text takes BOLD_TOKEN.
    chosenBold = text === undefined ? undefined : parseReplyBold(text, ctx.hasUI ? Object.keys(ctx.ui.theme.colors) : []);
  });
  // Pi puts its own label back when a session ends.
  pi.on("session_shutdown", () => {
    ui = undefined;
    patched?.restore();
  });
}

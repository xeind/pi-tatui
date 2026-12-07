// Code blocks in pi's markdown, drawn as a tinted panel instead of ``` fences and an indent.
// Pi-tui's Markdown renders a block in renderToken; this wraps that method for "code" tokens only
// and restores it at shutdown. The layout and why a code row holds nothing but code are in
// code-panel-format.ts.
// A row's code starts one pad cell in. Pi's fullscreen copy takes every selected cell, so the
// copy method of pi-tui's TuiAltScreen is wrapped too: on a panel row it drops the pad and pi's
// margin before it. It relies on three TuiAltScreen methods pi-tui does not publish;
// tests/harness/simulate_code_panel.ts fails by name if one goes.
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, TuiAltScreen, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { codePanelRows, trimPanelPad } from "./code-panel-format.ts";
import { rowTheme } from "./drawing.ts";
import { SHELL_LANGUAGES, shellTokens, type ShellPart } from "./shell-format.ts";

const ORIGINAL = Symbol.for("code-panel:original-render-token");
const ORIGINAL_COPY = Symbol.for("code-panel:original-selection-text");
/** Conceal on: drawn as a blank cell either way, it marks where a panel row's pad is. */
const PAD_MARK = "\x1b[8m";
const PAD = `${PAD_MARK} \x1b[28m`;
/** The tint: pi's background for messages an extension adds, a surface every theme defines. */
const TINT = "customMessageBg";
/** Narrower than this, a panel has no room; pi's own drawing stays. */
const MIN_WIDTH = 12;

type CodeToken = { type: string; text?: string; lang?: string };
type MarkdownTheme = { highlightCode?: (code: string, lang?: string) => string[]; codeBlock: (text: string) => string };
type RenderToken = (this: { theme: MarkdownTheme }, token: CodeToken, width: number, nextTokenType?: string, ...rest: unknown[]) => string[];

type SelectionPoint = { row: number; col: number };
type SelectionScreen = {
  getActiveSelectionText(): string | undefined;
  getSelectionBounds(): { start: SelectionPoint; end: SelectionPoint } | undefined;
  getSelectionSourceLine(point: SelectionPoint): string;
};
type SelectionText = (this: SelectionScreen) => string | undefined;

/** Pi's copy of the selection, with each panel row's pad and the margin before it dropped. */
function withoutPads(original: SelectionText): SelectionText {
  return function (this: SelectionScreen) {
    const text = original.call(this);
    const bounds = text === undefined ? undefined : this.getSelectionBounds();
    if (text === undefined || !bounds) return text;
    return text
      .split("\n")
      .map((copied, index) => {
        const source = this.getSelectionSourceLine({ ...bounds.start, row: bounds.start.row + index });
        const mark = source.indexOf(PAD_MARK);
        return mark < 0 ? copied : trimPanelPad(copied, index === 0 ? bounds.start.col : 0, visibleWidth(source.slice(0, mark)));
      })
      .join("\n");
  };
}

/** The theme's syntax colour for each part of a shell command; plain words keep the text colour. */
const SHELL_COLORS: Record<ShellPart, Parameters<Theme["fg"]>[0]> = {
  command: "syntaxFunction",
  keyword: "syntaxKeyword",
  option: "syntaxType",
  string: "syntaxString",
  variable: "syntaxVariable",
  operator: "syntaxOperator",
  comment: "syntaxComment",
  number: "syntaxNumber",
  text: "text",
};

/** Shell code coloured part by part, one string for each line. A string can span lines, so each line gets its own colour codes. */
function shellLines(code: string, theme: Theme): string[] {
  return shellTokens(code)
    .map((token) => token.text.split("\n").map((piece) => (piece ? theme.fg(SHELL_COLORS[token.part], piece) : "")).join("\n"))
    .join("")
    .split("\n");
}

/** The tint's opening and closing codes, or undefined when the theme leaves it to the terminal (no visible tint). */
function tintCodes(theme: Theme): { open: string; close: string } | undefined {
  const [open, close] = theme.bg(TINT, "\u0000").split("\u0000");
  return open && !open.startsWith("\x1b[49m") ? { open, close: close ?? "" } : undefined;
}

export function registerCodePanel(pi: ExtensionAPI): void {
  const prototype = (Markdown as unknown as { prototype?: Record<PropertyKey, unknown> }).prototype;
  if (typeof prototype?.renderToken !== "function") return;
  const original = (prototype[ORIGINAL] ?? prototype.renderToken) as RenderToken;
  prototype[ORIGINAL] = original;
  let ui: ExtensionContext["ui"] | undefined;

  const wrapper: RenderToken = function (token, width, nextTokenType, ...rest) {
    const theme = token.type === "code" && width >= MIN_WIDTH && ui?.theme ? rowTheme(ui.theme) : undefined;
    const tint = theme && tintCodes(theme);
    if (!theme || !tint) return original.call(this, token, width, nextTokenType, ...rest);
    const text = token.text ?? "";
    const code = SHELL_LANGUAGES.has((token.lang ?? "").trim().toLowerCase())
      ? shellLines(text, theme)
      : this.theme.highlightCode
        ? this.theme.highlightCode(text, token.lang)
        : text.split("\n").map((line) => this.theme.codeBlock(line));
    const rows = codePanelRows(code, token.lang, width, {
      width: visibleWidth,
      wrap: wrapTextWithAnsi,
      // A full reset inside highlighted code would end the tint; it opens again after each one.
      tint: (row) => tint.open + row.replace(/\x1b\[(?:0)?m/g, (reset) => reset + tint.open) + tint.close,
      label: (name) => theme.fg("dim", name),
      pad: PAD,
    });
    // The blank row pi puts after a block, unless a space token follows.
    return nextTokenType && nextTokenType !== "space" ? [...rows, ""] : rows;
  };
  prototype.renderToken = wrapper;

  const screen: object | undefined = TuiAltScreen?.prototype;
  const copy = screen && (Reflect.get(screen, ORIGINAL_COPY) ?? Reflect.get(screen, "getActiveSelectionText"));
  const copyFilter = typeof copy === "function" ? withoutPads(copy) : undefined;
  if (screen && copyFilter) {
    Reflect.set(screen, ORIGINAL_COPY, copy);
    Reflect.set(screen, "getActiveSelectionText", copyFilter);
  }

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
  });
  pi.on("session_shutdown", () => {
    ui = undefined;
    if (screen && copyFilter && Reflect.get(screen, "getActiveSelectionText") === copyFilter) {
      Reflect.set(screen, "getActiveSelectionText", copy);
      Reflect.deleteProperty(screen, ORIGINAL_COPY);
    }
    if (prototype.renderToken !== wrapper) return;
    prototype.renderToken = original;
    delete prototype[ORIGINAL];
  });
}

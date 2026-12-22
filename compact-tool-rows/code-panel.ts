// Code blocks in pi's markdown, drawn as a tinted panel instead of ``` fences and an indent.
// Pi-tui's Markdown renders a block in renderToken; this wraps that method for "code" tokens only
// and restores it at shutdown. The layout and why a code row holds nothing but code are in
// code-panel-format.ts.
// The same wrap draws a blockquote's left edge as a space with a coloured background in place of
// pi's `│ ` border: it looks like a bar but copies as whitespace, and the text keeps its column.
// Pi still draws the quote; only its theme's quoteBorder changes for the call.
// A row's code starts one pad cell in. Pi's fullscreen copy takes every selected cell, so the
// copy method of pi-tui's TuiAltScreen is wrapped too: on a panel row it drops the pad and pi's
// margin before it. It relies on three TuiAltScreen methods pi-tui does not publish;
// tests/harness/simulate_code_panel.ts fails by name if one goes. Both wraps go through the patch
// layer (pi-patches.ts): with the layer off, code blocks and copies are pi's own.
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, TuiAltScreen, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { codePanelRows, trimPanelPad } from "./code-panel-format.ts";
import { rowTheme } from "./drawing.ts";
import { patchMethod, patchStates } from "./pi-patches.ts";
import { SHELL_LANGUAGES, shellTokens, type ShellPart } from "./shell-format.ts";
import { markdownWords } from "./word-hints.ts";
import { MARKDOWN, tagWords } from "./word-tags.ts";
import { type WordHint, findHints, lineCells } from "./word-tags-format.ts";

const ORIGINAL = Symbol.for("code-panel:original-render-token");
const ORIGINAL_COPY = Symbol.for("code-panel:original-selection-text");
/** Conceal on: drawn as a blank cell either way, it marks where a panel row's pad is. */
const PAD_MARK = "\x1b[8m";
const PAD = `${PAD_MARK} \x1b[28m`;
/**
 * The tint: pi's background for messages an extension adds. A theme can leave it to the terminal
 * (pi's `system` theme does when the terminal reports no colours); the panel then has rules instead.
 */
const TINT = "customMessageBg";
/** Narrower than this, a panel has no room; pi's own drawing stays. */
const MIN_WIDTH = 12;
/** Pi's quote border, which the quote edge replaces cell for cell. */
const QUOTE_BORDER = "│ ";
const QUOTE_EDGE = Symbol.for("code-panel:quote-edge");

type CodeToken = { type: string; text?: string; lang?: string };
type MarkdownTheme = {
  highlightCode?: (code: string, lang?: string) => string[];
  codeBlock: (text: string) => string;
  quoteBorder: (text: string) => string;
  [QUOTE_EDGE]?: true;
};
type RenderToken = (this: { theme: MarkdownTheme }, token: CodeToken, width: number, nextTokenType?: string, ...rest: unknown[]) => string[];

type SelectionPoint = { row: number; col: number };
type SelectionScreen = {
  getActiveSelectionText(): string | undefined;
  getSelectionBounds(): { start: SelectionPoint; end: SelectionPoint } | undefined;
  getSelectionSourceLine(point: SelectionPoint): string;
};
type SelectionText = (this: SelectionScreen) => string | undefined;

/**
 * The tokens a Markdown last rendered, for the word map: its private cachedTokens, a WeakRef to
 * `{ source, tokens }` in pi-tui 1.10. None when pi-tui keeps them otherwise: the reply has no tags.
 */
function renderedTokens(markdown: object): Parameters<typeof markdownWords>[0] {
  const cached = Reflect.get(markdown, "cachedTokens") as { deref?: () => { tokens?: unknown } | undefined } | undefined;
  const tokens = typeof cached?.deref === "function" ? cached.deref()?.tokens : undefined;
  return Array.isArray(tokens) ? tokens : [];
}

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

/**
 * The quote edge: a space with the quote border's colour as background, then a plain space. Undefined
 * when the theme leaves that colour to the terminal (pi's `system` theme with no reported colours).
 */
function quoteEdge(theme: Theme): string | undefined {
  return theme.fg("mdQuoteBorder", "\u0000").startsWith("\x1b[39m") ? undefined : `${theme.style(" ", { bg: theme.colors.mdQuoteBorder })} `;
}

/** A code block's rows as a panel `width` wide, in `theme` (pi-tatui's colours already drawn over it). */
export function panelRows(text: string, lang: string | undefined, width: number, theme: Theme, highlight: (code: string, lang?: string) => string[]): string[] {
  const tint = tintCodes(theme);
  const code = SHELL_LANGUAGES.has((lang ?? "").trim().toLowerCase()) ? shellLines(text, theme) : highlight(text, lang);
  return codePanelRows(code, lang, width, {
    width: visibleWidth,
    wrap: wrapTextWithAnsi,
    // A full reset inside highlighted code would end the tint; it opens again after each one.
    tint: tint ? (row) => tint.open + row.replace(/\x1b\[(?:0)?m/g, (reset) => reset + tint.open) + tint.close : (row) => row,
    label: (name) => theme.fg("dim", name),
    pad: PAD,
    rule: tint ? undefined : (text) => theme.fg("mdCodeBlockBorder", text),
  });
}

/**
 * `words`, in flowing text, found in `lines` with each code panel's rows (its padded rows, and the
 * label or rule row above and the row below them) left out: a highlighted keyword in a panel is not
 * the prose's inline code. Under MIN_WIDTH pi draws the block itself, between rows of ```: those
 * rows are left out too. Each comes back on its row and from its column.
 */
function proseWords(lines: readonly string[], words: readonly WordHint[]): WordHint[] {
  const panel = lines.map((line) => line.includes(PAD_MARK));
  let fenced = false;
  const block = lines.map((line) => {
    const fence = lineCells(line).join("").trimStart().startsWith("```");
    const inside = fenced || fence;
    if (fence) fenced = !fenced;
    return inside;
  });
  const masked = lines.map((line, row) => (block[row] || panel[row] || panel[row - 1] || panel[row + 1] ? "" : line));
  return findHints(masked, words).map((word) => ({ ...word, from: word.col }));
}

/** The Markdowns already tagged for the word map. */
const tagged = new WeakSet<object>();

export function registerCodePanel(pi: ExtensionAPI): void {
  let ui: ExtensionContext["ui"] | undefined;

  const wrapper = (original: RenderToken): RenderToken => function (token, width, nextTokenType, ...rest) {
    // The word map reads a reply's inline code, bold text, links and headings only while this patch holds.
    // Once per Markdown: renderToken runs for every block, and the tags are read only when asked.
    const markdown = this as unknown as Component;
    if (!tagged.has(markdown)) {
      tagged.add(markdown);
      tagWords(markdown, MARKDOWN, (lines) => (patchStates().get("code panel")?.state === "held" ? proseWords(lines, markdownWords(renderedTokens(markdown))) : []));
    }
    if (token.type === "blockquote" && ui?.theme && !this.theme[QUOTE_EDGE]) {
      const edge = quoteEdge(rowTheme(ui.theme));
      if (!edge) return original.call(this, token, width, nextTokenType, ...rest);
      // Nested quotes render through this method again; they find the edge theme already set.
      const own = this.theme;
      this.theme = { ...own, quoteBorder: (text) => (text === QUOTE_BORDER ? edge : own.quoteBorder(text)), [QUOTE_EDGE]: true };
      try {
        return original.call(this, token, width, nextTokenType, ...rest);
      } finally {
        this.theme = own;
      }
    }
    const theme = token.type === "code" && width >= MIN_WIDTH && ui?.theme ? rowTheme(ui.theme) : undefined;
    if (!theme) return original.call(this, token, width, nextTokenType, ...rest);
    const highlight = this.theme.highlightCode?.bind(this.theme) ?? ((text: string) => text.split("\n").map((line) => this.theme.codeBlock(line)));
    const rows = panelRows(token.text ?? "", token.lang, width, theme, highlight);
    // The blank row pi puts after a block, unless a space token follows.
    return nextTokenType && nextTokenType !== "space" ? [...rows, ""] : rows;
  };
  const panel = patchMethod<RenderToken>("code panel", Markdown?.prototype, "renderToken", ORIGINAL, wrapper);

  const copy = patchMethod<SelectionText>("code copy", TuiAltScreen?.prototype, "getActiveSelectionText", ORIGINAL_COPY, withoutPads, [
    "getSelectionBounds",
    "getSelectionSourceLine",
  ]);

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
  });
  pi.on("session_shutdown", () => {
    ui = undefined;
    copy?.restore();
    panel?.restore();
  });
}

// Code blocks in pi's markdown, drawn as a tinted panel instead of ``` fences and an indent.
// Pi-tui's Markdown renders a block in renderToken; this wraps that method for "code" tokens only
// and restores it at shutdown. The layout and why a code row holds nothing but code are in
// code-panel-format.ts.
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { codePanelRows } from "./code-panel-format.ts";
import { rowTheme } from "./drawing.ts";
import { SHELL_LANGUAGES, shellTokens, type ShellPart } from "./shell-format.ts";

const ORIGINAL = Symbol.for("code-panel:original-render-token");
/** The tint: pi's background for messages an extension adds, a surface every theme defines. */
const TINT = "customMessageBg";
/** Narrower than this, a panel has no room; pi's own drawing stays. */
const MIN_WIDTH = 12;

type CodeToken = { type: string; text?: string; lang?: string };
type MarkdownTheme = { highlightCode?: (code: string, lang?: string) => string[]; codeBlock: (text: string) => string };
type RenderToken = (this: { theme: MarkdownTheme }, token: CodeToken, width: number, nextTokenType?: string, ...rest: unknown[]) => string[];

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
    });
    // The blank row pi puts after a block, unless a space token follows.
    return nextTokenType && nextTokenType !== "space" ? [...rows, ""] : rows;
  };
  prototype.renderToken = wrapper;

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
  });
  pi.on("session_shutdown", () => {
    ui = undefined;
    if (prototype.renderToken !== wrapper) return;
    prototype.renderToken = original;
    delete prototype[ORIGINAL];
  });
}

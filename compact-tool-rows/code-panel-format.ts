// The layout of a code block drawn as a tinted panel. A mouse copy in pi takes each selected row
// as text with trailing spaces trimmed, so a code row holds its code and nothing else: no fence,
// no indent, no glyph. The panel's tint marks the block, or with a theme that has no tint, a rule
// above and below it; code-panel.ts drops the pad from copies.

/** How the panel measures, wraps and paints. The extension passes pi-tui's ANSI-aware functions. */
export type PanelTools = {
  width: (text: string) => number;
  wrap: (text: string, width: number) => string[];
  /** The tint over a whole row. */
  tint: (row: string) => string;
  /** The dim style of the language label. */
  label: (text: string) => string;
  pad: string;
  /** For a theme with no tint: the style of a rule drawn across the top and bottom rows to mark the block. */
  rule?: (text: string) => string;
};

/** A row at the panel's width, tinted to its right edge. */
function filled(text: string, width: number, tools: PanelTools): string {
  return tools.tint(text + " ".repeat(Math.max(0, width - tools.width(text))));
}

/**
 * The panel's rows, each exactly `width` columns: a top row with the language at its right end,
 * one row for each code line (a long line wraps at the panel's edge), and an empty bottom row.
 * With `rule`, the top and bottom rows are rules instead, the language set into the top one.
 */
export function codePanelRows(code: readonly string[], language: string | undefined, width: number, tools: PanelTools): string[] {
  const name = (language ?? "").trim();
  const { rule } = tools;
  const label = name && tools.width(name) + (rule ? 4 : 2) <= width ? name : "";
  const top = rule
    ? label
      ? `${rule("─".repeat(width - tools.width(label) - 3))} ${tools.label(label)} ${rule("─")}`
      : rule("─".repeat(width))
    : label
      ? `${" ".repeat(width - tools.width(label) - 1)}${tools.label(label)} `
      : "";
  const bottom = rule ? rule("─".repeat(width)) : "";
  const body = code.flatMap((line) => (line === "" ? [""] : tools.wrap(line, width - 1)));
  return [filled(top, width, tools), ...body.map((line) => filled(tools.pad + line, width, tools)), filled(bottom, width, tools)];
}

/** A copied row without the blank cells from column `from` through the pad at column `pad`. */
export function trimPanelPad(copied: string, from: number, pad: number): string {
  const blank = pad + 1 - from;
  return blank > 0 && copied.slice(0, blank).trim() === "" ? copied.slice(blank) : copied;
}

// The layout of a code block drawn as a tinted panel. A mouse copy in pi takes each selected row
// as text with trailing spaces trimmed, so a code row holds its code and nothing else: no fence,
// no indent, no glyph. The panel's tint marks the block; code-panel.ts drops the pad from copies.

/** How the panel measures, wraps and paints. The extension passes pi-tui's ANSI-aware functions. */
export type PanelTools = {
  width: (text: string) => number;
  wrap: (text: string, width: number) => string[];
  /** The tint over a whole row. */
  tint: (row: string) => string;
  /** The dim style of the language label. */
  label: (text: string) => string;
  pad: string;
};

/** A row at the panel's width, tinted to its right edge. */
function filled(text: string, width: number, tools: PanelTools): string {
  return tools.tint(text + " ".repeat(Math.max(0, width - tools.width(text))));
}

/**
 * The panel's rows, each exactly `width` columns: a top row with the language at its right end,
 * one row for each code line (a long line wraps at the panel's edge), and an empty bottom row.
 */
export function codePanelRows(code: readonly string[], language: string | undefined, width: number, tools: PanelTools): string[] {
  const name = (language ?? "").trim();
  const label = name && tools.width(name) + 2 <= width ? name : "";
  const top = label ? `${" ".repeat(width - tools.width(label) - 1)}${tools.label(label)} ` : "";
  const body = code.flatMap((line) => (line === "" ? [""] : tools.wrap(line, width - 1)));
  return [filled(top, width, tools), ...body.map((line) => filled(tools.pad + line, width, tools)), filled("", width, tools)];
}

/** A copied row without the blank cells from column `from` through the pad at column `pad`. */
export function trimPanelPad(copied: string, from: number, pad: number): string {
  const blank = pad + 1 - from;
  return blank > 0 && copied.slice(0, blank).trim() === "" ? copied.slice(blank) : copied;
}

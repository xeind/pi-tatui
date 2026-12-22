// The board above the editor: one line for each workflow of the subagent tree that is still live,
// so the work stays in view once the transcript has scrolled past its tree. The tree builds the
// items from its own polls; this file only draws them.
//
// 120 |  ⠤ bugs: panel note, bash colour   1/2 done   panel-note · implementer editing drawing.ts   14 calls   3m 12s
//  80 |  ⠤ bugs: panel note, bash col…  1/2  panel-note editing drawing.ts                3m 12s
//  44 |  ⠤ bugs 1/2 editing drawing.ts        3m 12s
//  80 |  ? release-check  asking: "Push to origin?"                                 40s
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { statusGlyph, truncatePlain } from "./drawing.ts";
import { formatDuration } from "./format.ts";
import { callCount, isExplicitKey, narrowAction } from "./subagent-format.ts";
import { agentLoader, loaderStyle, loaderText, packedLoader } from "./matrix-loaders.ts";

/** One live workflow, as the board draws it. */
export type BoardItem = {
  name: string;
  /** Asking when any call asks, else working when any call works, else queued. */
  state: "working" | "asking" | "queued";
  done: number;
  total: number;
  /** The busiest live call: its key, agent, tool calls, and what it does now (its question, when asking). */
  key: string;
  agent: string;
  tools: number;
  action: string;
  ranMs: number | undefined;
};

/** Workflow lines drawn before the rest are counted on one `+N more` line. */
export const BOARD_LINES = 3;
/** From this width a line names the agent, the call count and "done". */
const WIDE_WIDTH = 100;
/** From this width a line names the busiest call's own key (not tasks:N, nor the workflow's name) and the asking question. */
const MEDIUM_WIDTH = 64;
const WIDE_NAME = 30;
const MEDIUM_NAME = 27;
const NARROW_NAME = 16;

/** `left` with `right` at the right edge of `width`; `left` is cut short to make room. */
function atRightEdge(left: string, right: string, width: number): string {
  const room = width - visibleWidth(right) - 1;
  if (room < 1) return truncateToWidth(left, width, "…");
  const cut = visibleWidth(left) <= room ? left : truncateToWidth(left, room, "…");
  return `${cut}${" ".repeat(Math.max(1, width - visibleWidth(cut) - visibleWidth(right)))}${right}`;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function glyphOf(item: BoardItem, place: number, theme: Theme): string {
  if (item.state === "asking") return statusGlyph("asking", theme);
  if (item.state === "queued") return statusGlyph("waiting", theme);
  // The busiest call's loader: what it does now, or its own by its key.
  if (loaderStyle() === "matrix") return loaderText(packedLoader(agentLoader("working", item.action, item.key), item.key), theme, { now: Date.now(), key: item.key })[0];
  return statusGlyph("running", theme, place);
}

/** The workflow's name as its board line at `width` shows it, before anything else on the line. */
export function boardName(name: string, width: number): string {
  const one = oneLine(name);
  if (width >= WIDE_WIDTH) return truncatePlain(one, WIDE_NAME, true);
  if (width >= MEDIUM_WIDTH) return truncatePlain(one, MEDIUM_NAME);
  // A narrow pane keeps the name up to its first colon: "bugs: panel note" is "bugs".
  return truncatePlain(one.split(":")[0].trim() || one, NARROW_NAME);
}

/** Whether a board line at `width` names the busiest call's agent (wide), its key (wide and medium), or neither. */
export const boardShows = (width: number): { agent: boolean; key: boolean } => ({ agent: width >= WIDE_WIDTH, key: width >= MEDIUM_WIDTH });

/** One workflow's line at `width`; `place` is its place on the board, so spinners side by side move apart. */
export function boardLine(given: BoardItem, place: number, width: number, theme: Theme): string {
  // Names, questions and commands come from outside: a tab or a line break would break the line.
  const item = { ...given, name: oneLine(given.name), key: oneLine(given.key), agent: oneLine(given.agent), action: oneLine(given.action) };
  const glyph = glyphOf(item, place, theme);
  const time = theme.fg("dim", formatDuration(item.ranMs));
  const asking = item.state === "asking";
  // A key the CLI made up ("tasks:0") or the name again says nothing: the action takes its room.
  const key = isExplicitKey(item.key) && item.key !== item.name ? item.key : "";
  let left: string;
  let right = time;
  if (width >= WIDE_WIDTH) {
    const name = boardName(item.name, width);
    left = asking
      ? ` ${glyph} ${name}  ${theme.fg("warning", `asking: "${item.action}"`)}${theme.fg("dim", "  (↓ to answer)")}`
      : ` ${glyph} ${name}  ${theme.fg("muted", `${item.done}/${item.total} done`)}   ${key}${theme.fg("dim", key ? ` · ${item.agent}` : item.agent)} ${item.action}`;
    if (!asking && item.tools > 0) right = `${theme.fg("dim", callCount(item.tools))}   ${time}`;
  } else if (width >= MEDIUM_WIDTH) {
    const name = boardName(item.name, width);
    left = asking
      ? ` ${glyph} ${name}  ${theme.fg("warning", `asking: "${item.action}"`)}`
      : ` ${glyph} ${name}  ${theme.fg("muted", `${item.done}/${item.total}`)}  ${key ? `${key} ` : ""}${theme.fg("dim", item.action)}`;
  } else {
    const name = boardName(item.name, width);
    left = asking ? ` ${glyph} ${name} ${theme.fg("warning", "asking")}` : ` ${glyph} ${name} ${theme.fg("muted", `${item.done}/${item.total}`)} ${theme.fg("dim", narrowAction(item.action))}`;
  }
  return atRightEdge(left, right, width);
}

/** The board at `width`: at most BOARD_LINES workflow lines, then `+N more` for the rest. */
export function boardLines(items: BoardItem[], width: number, theme: Theme): string[] {
  const shown = items.length > BOARD_LINES ? items.slice(0, BOARD_LINES) : items;
  const lines = shown.map((item, place) => boardLine(item, place, width, theme));
  if (items.length > shown.length) lines.push(truncateToWidth(theme.fg("dim", ` +${items.length - shown.length} more`), width, "…"));
  return lines;
}
